// Acceptance rows for docs/design/taskboard-v2.md §§2–5, 7–8. Exercise the installed
// plugin through manager tools, owner routes and the existing fake core's public seams.
import assert from 'node:assert/strict'
import test from 'node:test'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { inProgressUnattached, refused, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { APPROVE, CODE, FAKE_CORE, FIXTURE, OWNER, ROUTE, STATUS, TARGET, TOOL, V2 as FIXTURE_V2, WAIT } from './system/constants.mjs'
import { activityHas, bodyOf, refusedRoute, reopen, reopenBodyOf } from './system/owner.mjs'
import { Taskboard, json, sharedWorld, worldOptions } from './system/world.mjs'

const V2 = Object.freeze({
  sendBack: '/api/fishball-taskboard/send-back', feedbackRoute: '/api/fishball-taskboard/feedback',
  unknownHook: 'not-a-hook', hookStale: 'HOOK_STALE', sidebarNotice: 'embed-ui.notify',
  sessionAlreadyBound: 'SESSION_ALREADY_BOUND', dependencyCycle: 'DEPENDENCY_CYCLE', reviewStale: 'REVIEW_STALE',
  dependency: 'dependency', reason: 'Wait for reconciliation',
  review: Object.freeze({ whatToReview: 'Check the reconciliation totals', resultSummary: 'Two discrepancies remain' }),
  feedback: 'Explain the two discrepancies', revisedSummary: 'Discrepancies explained', lifecycleProbe: 'session_lifecycle',
})
const ADDRESS = Object.freeze({
  field: 'boardHost', input: 'https://BOARD.EXAMPLE.test:443/team', canonical: 'https://board.example.test/team',
  unsafe: Object.freeze(['http://board.example.test/team', 'https://test:secret@board.example.test/team', 'https://board.example.test/team#ignored']),
})
const world = sharedWorld('tb-v2-actions')
const statusIs = (status) => (task) => task?.status === status

const blockWith = (id, taskId, reason = V2.reason) => ({ id, status: STATUS.blocked, block: { reason, hook: { kind: V2.dependency, taskId } } })
const change = (tb, id, status) => tb.ok(TOOL.update, { id, status })
const stopNotices = async (tb, mark) => (await tb.notices(mark)).filter((notice) => notice.wake === true)

row(world, 'TBV2-01', 'exclusive root', 'concurrent claims yield one binding; only explicit detach permits rebind', async (tb) => {
  const [a, b] = await Promise.all(['claim A', 'claim B'].map((label) => tb.addOne(FIXTURE.title(label))))
  const sessionId = await worker(tb)
  const claim = (taskId) => tb.tool(TOOL.attach, { taskId, sessionId, target: TARGET.a.targetId })
  const results = await Promise.all([claim(a), claim(b)])
  assert.equal(results.filter((r) => r.ok).length, 1, json(results))
  const [winner, loser] = results[0].ok ? [a, b] : [b, a]
  const { bindingId } = results.find((r) => r.ok)
  refused(results.find((r) => !r.ok), V2.sessionAlreadyBound)
  const winningTask = await tb.task(winner)
  assert.equal(winningTask.status, STATUS.inProgress)
  assert.equal(sessionOf(winningTask, sessionId)?.bindingId, bindingId)
  assert.equal((await tb.task(loser)).status, STATUS.todo)
  assert.equal(sessionOf(await tb.task(loser), sessionId), undefined)

  assert.equal((await tb.attach(winner, sessionId, TARGET.a.targetId)).bindingId, bindingId)
  assert.equal((await tb.task(winner)).version, winningTask.version, 'an identical claim is not an edit')
  await tb.ok(TOOL.detach, { taskId: winner, bindingId })
  const moved = await tb.attach(loser, sessionId, TARGET.a.targetId)
  assert.notEqual(moved.bindingId, bindingId, 'reattach creates a distinct incarnation')
  assert.equal(sessionOf(await tb.task(winner), sessionId), undefined)
  assert.equal(sessionOf(await tb.task(loser), sessionId)?.bindingId, moved.bindingId)
})

row(world, 'TBV2-07', 'park Todo', 'only a valid typed block parks unattached Todo; owner feedback consumes the current hook without launching a worker', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('wait for owner input'))
  const before = await tb.task(id)
  assert.equal(before.status, STATUS.todo)
  assert.deepEqual(before.sessions, [])
  const sessions = await tb.call('sessions')
  const bridgeMark = await tb.call('coreBridgeCount')
  const { reason, hook } = FIXTURE_V2.block
  const input = { id, status: STATUS.blocked }
  for (const [part, args] of [
    ['no block', input],
    ['no reason', { ...input, block: { hook } }],
    ['blank reason', { ...input, block: { reason: OWNER.blank, hook } }],
    ['no hook', { ...input, block: { reason } }],
    ['unknown hook kind', { ...input, block: { reason, hook: { kind: V2.unknownHook } } }],
  ]) {
    refused(await tb.tool(TOOL.update, args), CODE.invalidInput)
    const current = await tb.task(id)
    assert.deepEqual([current.status, current.version, current.block], [STATUS.todo, before.version, undefined], part)
  }

  await tb.ok(TOOL.update, { ...input, block: FIXTURE_V2.block })
  const blocked = await tb.task(id)
  assert.equal(blocked.status, STATUS.blocked)
  assert.ok(blocked.version > before.version)
  assert.deepEqual(blocked.sessions, [])
  assert.equal(blocked.block?.reason, reason)
  assert.equal(blocked.block?.hook.kind, hook.kind)
  const requestId = blocked.block?.hook.requestId
  assert.ok(requestId, 'the owner can reply to the stored request')

  const other = await tb.addOne(FIXTURE.title('different feedback request'))
  await tb.ok(TOOL.update, { id: other, status: STATUS.blocked, block: FIXTURE_V2.block })
  const otherRequestId = (await tb.task(other)).block.hook.requestId
  const reply = (requestId) => tb.post(V2.feedbackRoute, { taskId: id, expectedVersion: blocked.version, requestId, feedback: V2.feedback })
  refusedRoute(await reply(otherRequestId), ROUTE.status.conflict, V2.hookStale)
  const stillBlocked = await tb.task(id)
  assert.deepEqual([stillBlocked.status, stillBlocked.version, stillBlocked.block], [STATUS.blocked, blocked.version, blocked.block])

  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual(await stopNotices(tb, mark), [], 'unresolved blocked tasks do not nudge on a stop')

  mark = await tb.noticeMark()
  const answered = await reply(requestId)
  assert.equal(answered.status, ROUTE.status.ok, answered.text)
  const resolved = await tb.task(id)
  assert.equal(resolved.status, STATUS.todo)
  assert.ok(resolved.version > blocked.version)
  assert.ok(!resolved.block, 'the reply consumes the hook')
  assert.ok(activityHas(resolved, V2.feedback), 'the owner reply is recorded')
  assert.deepEqual(resolved.sessions, [])
  assert.deepEqual(await tb.call('sessions'), sessions, 'no local worker session was created')
  const bridgeCalls = await tb.call('coreBridgeCalls', { from: bridgeMark })
  const nonWorkerOps = [FAKE_CORE.sessionsList, V2.sidebarNotice]
  assert.deepEqual(bridgeCalls.filter(({ op }) => !nonWorkerOps.includes(op)), [], 'no worker operations reached the connector')

  await tb.ownerTurn()
  const notices = await stopNotices(tb, mark)
  assert.equal(notices.length, 1, json(notices))
  assert.ok(notices[0].text.includes(id) && notices[0].text.includes(V2.feedback), 'the nudge carries the explicit owner reply')
  assert.ok(!notices[0].text.includes(other), 'the other blocked task stays quiet')
})

row(world, 'TBV2-02', 'dependency hook', 'typed validation and cycle refusal; only Done consumes the block', async (tb) => {
  const id = await inProgressUnattached(tb, 'blocked dependent')
  const dependency = await inProgressUnattached(tb, 'dependency')
  const before = await tb.task(id)
  for (const input of [{ id, status: STATUS.blocked }, blockWith(id, dependency, OWNER.blank)]) {
    refused(await tb.tool(TOOL.update, input), CODE.invalidInput)
  }
  assert.equal((await tb.task(id)).version, before.version)
  await tb.ok(TOOL.update, blockWith(id, dependency))
  const blocked = await tb.task(id)
  assert.equal(blocked.status, STATUS.blocked)
  assert.ok(blocked.block?.id)
  assert.equal(blocked.block.reason, V2.reason)
  assert.equal(blocked.block.hook.kind, V2.dependency)
  assert.equal(blocked.block.hook.taskId, dependency)
  refused(await tb.tool(TOOL.update, blockWith(dependency, id)), V2.dependencyCycle)
  assert.equal((await tb.task(dependency)).status, STATUS.inProgress)

  await change(tb, dependency, STATUS.dropped)
  await tb.ownerTurn()
  assert.equal((await tb.task(id)).block?.id, blocked.block.id, 'Dropped does not satisfy the hook')
  await change(tb, dependency, STATUS.done)
  const unblocked = await tb.taskWhen(id, statusIs(STATUS.todo), 'Done satisfies the current block')
  assert.ok(!unblocked.block)
  assert.ok(unblocked.version > blocked.version)
  const reply = await reopen(tb, await reopenBodyOf(tb, dependency))
  assert.equal(reply.status, ROUTE.status.ok, reply.text)
  assert.equal((await tb.task(id)).status, STATUS.todo, 'reopening a dependency does not recreate a consumed block')
})

row(world, 'TBV2-03', 'review decision', 'Send back preserves the idle worker; stale writes cannot decide the new card', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('review'))
  const sessionId = await worker(tb)
  const { bindingId } = await tb.attach(id, sessionId, TARGET.a.targetId)
  const submit = (review = V2.review) => ({ id, status: STATUS.awaitingReview, review })
  refused(await tb.tool(TOOL.update, submit({ ...V2.review, resultSummary: OWNER.blank })), CODE.invalidInput)
  await tb.ok(TOOL.update, submit())
  const current = (await tb.board()).tasks.find((t) => t.id === id)
  assert.equal(current.status, STATUS.awaitingReview)
  assert.ok(current.review?.id)
  for (const [field, value] of Object.entries(V2.review)) assert.equal(current.review[field], value)
  assert.equal((await tb.tool(TOOL.update, { id, status: STATUS.done })).ok, false, 'the coordinator cannot bypass a pending owner decision')

  const decision = await bodyOf(tb, id, { reviewId: current.review.id, feedback: V2.feedback })
  const bridgeMark = await tb.call('coreBridgeCount')
  refusedRoute(await tb.post(V2.sendBack, { ...decision, feedback: OWNER.blank }), ROUTE.status.badRequest, CODE.invalidInput)
  const sentBack = await tb.post(V2.sendBack, decision)
  assert.equal(sentBack.status, ROUTE.status.ok, sentBack.text)
  const rework = await tb.task(id)
  assert.equal(rework.status, STATUS.todo)
  assert.equal(sessionOf(rework, sessionId)?.bindingId, bindingId)
  const bridgeCalls = await tb.call('coreBridgeCalls', { from: bridgeMark })
  assert.deepEqual(bridgeCalls.filter((call) => ![FAKE_CORE.sessionsList, V2.lifecycleProbe].includes(call.op)), [], 'Send back did not perform worker cleanup or start work')

  // Work begins again via a verified fresh attach; the new review has no worker cleanup to fence.
  await tb.ok(TOOL.detach, { taskId: id, bindingId })
  const next = await tb.attach(id, sessionId, TARGET.a.targetId)
  await tb.ok(TOOL.detach, { taskId: id, bindingId: next.bindingId })
  await tb.ok(TOOL.update, submit({ ...V2.review, resultSummary: V2.revisedSummary }))
  const fresh = await tb.task(id)
  assert.ok(fresh.review?.id)
  assert.notEqual(fresh.review.id, current.review.id)
  const approve = (body) => tb.post(APPROVE.route, body)
  const valid = await bodyOf(tb, id, { reviewId: fresh.review.id })
  refusedRoute(await approve({ ...valid, reviewId: current.review.id }), ROUTE.status.conflict, V2.reviewStale)
  refusedRoute(await approve({ ...valid, expectedVersion: current.version }), ROUTE.status.conflict, V2.reviewStale)
  assert.equal((await tb.task(id)).review?.id, fresh.review.id)
  const approved = await approve(valid)
  assert.equal(approved.status, ROUTE.status.ok, approved.text)
  assert.equal((await tb.task(id)).status, STATUS.done)
  assert.equal((await approve(valid)).status, ROUTE.status.conflict, 'an already-decided card cannot be retried')
})

row(world, 'TBV2-06', 'board address', 'owner settings canonicalize an address, reject unsafe values, and restore Automatic', async (tb) => {
  const automatic = (await tb.board()).boardHost
  assert.equal(automatic.configured, null)

  const set = (boardHost) => tb.post(ROUTE.settings, { boardHost })
  const configured = await set(ADDRESS.input)
  assert.equal(configured.status, ROUTE.status.ok, configured.text)
  const before = await tb.board()
  // The deployment prefix is preserved; its trailing separator is not part of this route contract.
  const canonical = new URL(ADDRESS.canonical)
  for (const value of [before.boardHost.configured, before.boardHost.effective]) {
    const actual = new URL(value)
    assert.equal(actual.origin, canonical.origin)
    assert.equal(actual.pathname.replace(/\/$/, ''), canonical.pathname)
  }

  for (const value of ADDRESS.unsafe) {
    refusedRoute(await set(value), ROUTE.status.badRequest, CODE.invalidInput, ADDRESS.field)
  }
  const after = await tb.board()
  assert.deepEqual(after.boardHost, before.boardHost)
  assert.equal(after.revision, before.revision, 'refused addresses did not write settings')

  const reset = await set(null)
  assert.equal(reset.status, ROUTE.status.ok, reset.text)
  assert.deepEqual((await tb.board()).boardHost, automatic)
})

const nudgeScenario = scenario('tb-v2-nudges', [
  async (boot, facts) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    facts.manager = tb.manager
    const mark = await tb.noticeMark()
    const first = await tb.addOne(FIXTURE.title('bootstrap todo'))
    assert.ok(await until(async () => (await stopNotices(tb, mark)).length > 0, WAIT.untilMs, WAIT.pollMs), 'bootstrap idle nudges immediately')
    const late = await tb.addOne(FIXTURE.title('late todo'))
    const active = await tb.addOne(FIXTURE.title('running while coordinator stops'))
    const activeSession = await worker(tb, { running: true })
    await tb.attach(active, activeSession, TARGET.a.targetId)
    // Re-publishing the inventory while idle must not spend another wake in this cycle.
    await setWorker(tb, activeSession, { running: true })
    await tb.board()
    await tb.quiet()

    const ids = [first, late, active]
    const wakeOnlyFor = async (from, due) => {
      const notices = await stopNotices(tb, from)
      assert.equal(notices.length, 1, json(notices))
      const [notice] = notices
      assert.deepEqual(ids.filter((id) => notice.text.includes(id)), [due], notice.text)
      return notice
    }
    await wakeOnlyFor(mark, first)

    // Let a nudge really start a turn. Give the fake room to start a second if the loop regresses.
    await tb.call('coreBudget', { turns: 2 })
    let from = await tb.noticeMark()
    await tb.ownerTurn()
    assert.equal((await wakeOnlyFor(from, late)).startedTurn, true)
    const turns = await tb.call('userMessages', { sessionId: tb.manager, kind: FAKE_CORE.noticeSource.kind })
    assert.equal(turns.messages.length, 1, 'the manager received the nudge in a real turn')

    from = await tb.noticeMark()
    await tb.ownerTurn()
    assert.deepEqual(await stopNotices(tb, from), [], 'another unchanged stop is quiet too')

    from = await tb.noticeMark()
    const renamed = FIXTURE.title('edited todo')
    await tb.ok(TOOL.update, { id: first, title: renamed })
    assert.equal((await tb.task(first)).title, renamed)
    await tb.ownerTurn()
    await wakeOnlyFor(from, first)

    from = await tb.noticeMark()
    const added = await tb.addOne(FIXTURE.title('new todo'))
    ids.push(added)
    await tb.ownerTurn()
    await wakeOnlyFor(from, added)
    facts.todos = [first, late, added]
    await change(tb, active, STATUS.dropped)
  },
  async (boot, { manager, todos }) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: manager } })))
    await tb.startManager(manager)
    const board = await tb.board()
    assert.deepEqual(todos.map((id) => board.tasks.find((task) => task.id === id)?.status), todos.map(() => STATUS.todo))
    await tb.ownerTurn()
    assert.deepEqual(await stopNotices(tb, 0), [], 'restart does not re-arm delivered Todos')
  },
])

test('TBV2-04: only new or edited Todos nudge on a stop, including across restart', { timeout: WAIT.testMs }, async () => {
  assert.ifError((await nudgeScenario()).error)
})
