// System rows of the owner's Drop and Reopen (the lead's requirements of 2026-11-30, E and F; the user
// confirmed E's shared-session and could-not-stop rules the same day), the withdrawn owner writes (A 2)
// and Fishball's guide (G). One booted DSH with the fake core; see USE-CASES.md (TBO-*).
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CODE, FAKE_CORE, FIXTURE, MS_PER_SECOND, NTW, OWNER, ROUTE, ROUTINE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAKE_TEXT, codePoints } from './system/constants.mjs'
import { inProgressUnattached, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { OP_FAILURES, activityHas, assertDropNotice, assertStopThenRelease, bodyOf, closeAnswer, closedTask, drop, dropAnswer, openTask, refusedRoute, reopen, reopenBodyOf, sessionOps, unchanged } from './system/owner.mjs'
import { failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner')
const OPEN = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview])
const CLOSED = Object.freeze([STATUS.done, STATUS.dropped])
const { released, stopped, detached, failed: couldNotStop } = OWNER.outcome
const wakesNaming = async (tb, id, from) => (await tb.noticesOf(id, from)).filter((n) => n.wake === true)
const heldNaming = async (tb, id, from) => (await tb.noticesOf(id, from)).filter((n) => n.wake !== true)

// ================================================================= E: Drop — refusals (EP, BVA)
const BAD_DROP_BODIES = Object.freeze([
  ['body null', () => null, undefined],
  ['body an array', () => [], undefined],
  ['body a string', () => 'fbtest', undefined],
  ['taskId missing', (b) => ({ expectedVersion: b.expectedVersion }), OWNER.field.taskId],
  ['taskId a number', (b) => ({ ...b, taskId: 42 }), OWNER.field.taskId],
  ['expectedVersion missing', (b) => ({ taskId: b.taskId }), OWNER.field.expectedVersion],
  ['expectedVersion 1.5', (b) => ({ ...b, expectedVersion: 1.5 }), OWNER.field.expectedVersion],
  ['expectedVersion "1"', (b) => ({ ...b, expectedVersion: String(b.expectedVersion) }), OWNER.field.expectedVersion],
  ['expectedVersion MAX_SAFE_INTEGER + 1', (b) => ({ ...b, expectedVersion: Number.MAX_SAFE_INTEGER + 1 }), OWNER.field.expectedVersion],
  ['expectedVersion null', (b) => ({ ...b, expectedVersion: null }), OWNER.field.expectedVersion],
])
// B (the user, 2026-11-30): a reopen body always carries a valid instruction here, so each row tests its own field.
for (const [route, call, bodyFor, extra] of [['drop', drop, bodyOf, {}], ['reopen', reopen, reopenBodyOf, { instruction: OWNER.instruction('refused') }]]) {
  for (const [label, make, field] of BAD_DROP_BODIES) {
    row(world, route === 'drop' ? 'TBO-EP-01' : 'TBO-EP-11', label, 'POST ' + route + ' with ' + label + ' is 400 invalid-input' + (field ? ' (field ' + field + ' when named)' : '') + '; nothing changes', async (tb) => {
      const id = route === 'drop' ? await tb.addOne(FIXTURE.title(route + ' bad')) : await closedTask(tb, route + ' bad', STATUS.done)
      const before = await tb.read()
      refusedRoute(await call(tb, make(await bodyFor(tb, id))), ROUTE.status.badRequest, CODE.invalidInput, field)
      await unchanged(tb, before, id)
    })
  }
  // BVA around the task's version: a safe integer that differs is stale (0, -1, v - 1, v + 1, MAX_SAFE_INTEGER).
  for (const [label, at] of [['version - 1', (v) => v - 1], ['version + 1', (v) => v + 1], ['0', () => 0], ['-1', () => -1], ['MAX_SAFE_INTEGER', () => Number.MAX_SAFE_INTEGER]]) {
    row(world, route === 'drop' ? 'TBO-BVA-01' : 'TBO-BVA-11', label, 'POST ' + route + ' with expectedVersion ' + label + ' (a safe integer ≠ the version) is 409 stale; nothing changes', async (tb) => {
      const id = route === 'drop' ? await openTask(tb, route + ' stale', STATUS.blocked) : await closedTask(tb, route + ' stale', STATUS.done)
      const before = await tb.read()
      const { version } = before.tasks.find((t) => t.id === id)
      refusedRoute(await call(tb, { taskId: id, expectedVersion: at(version), ...extra }), ROUTE.status.conflict, CODE.stale)
      await unchanged(tb, before, id)
    })
  }
  row(world, route === 'drop' ? 'TBO-EP-02' : 'TBO-EP-12', 'unknown task', 'POST ' + route + ' of an unknown task id is 404 not-found', async (tb) => {
    const before = await tb.read()
    refusedRoute(await call(tb, { taskId: FIXTURE.oldId(999), expectedVersion: 1, ...extra }), ROUTE.status.notFound, CODE.notFound)
    await unchanged(tb, before)
  })
}
for (const status of CLOSED) {
  row(world, 'TBO-EP-03', status, 'POST drop of a ' + status + ' task is 409 STATUS_TRANSITION_NOT_ALLOWED; nothing changes, no session touched', async (tb) => {
    const id = await closedTask(tb, 'drop closed', status)
    const before = await tb.read()
    const mark = await tb.call('coreBridgeCount')
    refusedRoute(await drop(tb, await bodyOf(tb, id)), ROUTE.status.conflict, CODE.notAllowed)
    await unchanged(tb, before, id)
    assert.deepEqual(await sessionOps(tb, mark), [], 'no session_stop / session_release')
  })
}

// ================================================================= E: Drop — the commit (EP over open statuses)
for (const status of OPEN) {
  row(world, 'TBO-EP-04', status, 'POST drop of a ' + status + ' task: 200, the task dropped at version + 1, activity "' + status + ' → dropped" and an owner line, no active attachment', async (tb) => {
    const id = await openTask(tb, 'drop ' + status, status)
    const before = await tb.task(id)
    assert.equal(before.status, status, 'precondition: ' + json(before))
    const r = await drop(tb, { taskId: id, expectedVersion: before.version })
    const outcomes = dropAnswer(r, id)
    assert.equal(outcomes.size, before.sessions.length, 'one session entry per active binding: ' + r.text)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.sessions.length], [STATUS.dropped, before.version + 1, 0], json(after))
    assert.ok(r.json.revision > 0 && (await tb.read()).revision === r.json.revision, 'the answer\'s revision is the board\'s')
    assert.ok(activityHas(after, OWNER.statusLine(status, STATUS.dropped)), 'status line: ' + json(after.activity))
    assert.ok((after.activity ?? []).some((a) => a.kind === OWNER.ownerKind), 'an owner line: ' + json(after.activity))
  })
}
row(world, 'TBO-EP-05', 'subtasks', 'dropping a parent changes none of its subtasks (status, version)', async (tb) => {
  const parent = await tb.addOne(FIXTURE.title('drop parent'))
  const { created } = await tb.ok(TOOL.add, { parentId: parent, tasks: [{ title: FIXTURE.title('drop child') }] })
  const child = await tb.task(created[0].id)
  dropAnswer(await drop(tb, await bodyOf(tb, parent)), parent)
  const after = await tb.task(child.id)
  assert.deepEqual([after.status, after.version], [child.status, child.version], json(after))
})

// ================================================================= E: Drop — per-binding outcomes (DT)
/** An in_progress task with one attached session `s` (running or idle). */
async function withSession(tb, label, { running = false } = {}) {
  const id = await tb.addOne(FIXTURE.title(label))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  if (running) { await setWorker(tb, s, { running: true }); await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === 'running', 'the session runs') }
  return { id, s, title: (await tb.task(id)).title }
}
for (const running of [false, true]) {
  row(world, 'TBO-DT-01', running ? 'running, ok' : 'idle, ok', 'a ' + (running ? 'running' : 'idle') + ' unshared session: the host calls session_stop then session_release (non-empty reason) on its target; both ok → outcome released; one notice, wake false, names id, title and session', async (tb) => {
    const t = await withSession(tb, 'drop release', { running })
    const [mark, ops] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    assert.equal(outcomes.get(t.s)?.outcome, released, json([...outcomes.values()]))
    assert.equal(outcomes.get(t.s)?.targetId, TARGET.a.targetId)
    assertStopThenRelease(await sessionOps(tb, ops, t.s), t.s)
    assert.equal(sessionOf(await tb.task(t.id), t.s), undefined, 'no active attachment remains')
    await assertDropNotice(tb, t, mark, [t.s])
  })
}
// E 2 (confirmed by the user, 2026-11-30; refined by the lead's review the same day): session_stop not ok → failed
// (release not attempted); stop ok but session_release not ok → stopped. Either way the drop proceeds and detaches.
for (const [label, answers, outcome, ops] of OP_FAILURES) {
  row(world, 'TBO-DT-01', label, 'session_' + label + ': calls ' + ops.join(' then ') + ', outcome ' + outcome + ', the drop still commits (dropped, the binding closed), one notice wake false naming the session', async (tb) => {
    const t = await withSession(tb, 'drop ' + label)
    await tb.call('coreSessionOps', { sessionId: t.s, answers })
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    assert.equal(outcomes.get(t.s)?.outcome, outcome, json([...outcomes.values()]))
    const calls = await sessionOps(tb, from, t.s)
    assert.deepEqual(calls.map((c) => c.op), [...ops], 'the bridge calls: ' + json(calls))
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, sessionOf(after, t.s)], [STATUS.dropped, undefined], json(after))
    await assertDropNotice(tb, t, mark, [t.s])
  })
}
row(world, 'TBO-DT-01', 'target unreachable', 'the session\'s target is not connected (the session unknown): outcome failed, the drop commits, the binding closed', async (tb) => {
  const t = await withSession(tb, 'drop unreachable')
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  await tb.taskWhen(t.id, (x) => sessionOf(x, t.s)?.state === 'unknown', 'the session is unknown')
  const mark = await tb.noticeMark()
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
  assert.equal(outcomes.get(t.s)?.outcome, couldNotStop, json([...outcomes.values()]))
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, sessionOf(after, t.s)], [STATUS.dropped, undefined], json(after))
  await assertDropNotice(tb, t, mark, [t.s])
})
// E 2 "also actively attached to another task that is OPEN → only detached" (confirmed by the user, 2026-11-30).
// Updated, ST31: a todo task can no longer hold a binding (attaching starts it, a reopened task has none), so the
// "shared with todo" column was removed.
for (const otherStatus of [STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview]) {
  row(world, 'TBO-DT-02', 'shared with ' + otherStatus, 'a session also attached to an open (' + otherStatus + ') task: outcome detached, no session_stop / session_release, the other task\'s binding, status and version untouched', async (tb) => {
    const t = await withSession(tb, 'drop shared')
    const other = await tb.addOne(FIXTURE.title('drop shared other'))
    await tb.attach(other, t.s, TARGET.a.targetId)
    if (otherStatus !== STATUS.inProgress) await tb.ok(TOOL.update, { id: other, status: otherStatus })
    const before = await tb.task(other)
    assert.deepEqual([before.status, sessionOf(before, t.s)?.shared], [otherStatus, true], 'precondition: ' + json(before))
    const [mark, ops] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    assert.equal(outcomes.get(t.s)?.outcome, detached, json([...outcomes.values()]))
    assert.deepEqual(await sessionOps(tb, ops, t.s), [], 'a shared session is neither stopped nor released')
    assert.equal(sessionOf(await tb.task(t.id), t.s), undefined, 'detached from the dropped task')
    await tb.quiet()
    const after = await tb.task(other)
    assert.deepEqual([after.status, after.version, sessionOf(after, t.s)?.bindingId], [before.status, before.version, sessionOf(before, t.s).bindingId], 'the other task stays as it was: ' + json(after))
    await assertDropNotice(tb, t, mark, [t.s])
  })
}
// Updated, ST31: the other task's close (done by Fishball) only detached the session (it still served the open task),
// so the dropped task is its only attachment left: stop then release.
row(world, 'TBO-DT-02', 'shared with a closed task only', '(updated, ST31) a session that was also attached to a task Fishball set done (that close only detached it, outcome detached) is not shared any more: the drop stops then releases it, outcome released', async (tb) => {
  const t = await withSession(tb, 'drop closed share')
  const other = await tb.addOne(FIXTURE.title('drop closed share other'))
  await tb.attach(other, t.s, TARGET.a.targetId)
  const closed = closeAnswer(await tb.ok(TOOL.update, { id: other, status: STATUS.done }), other, STATUS.done)
  assert.equal(closed.get(t.s)?.outcome, detached, 'precondition: shared with an open task → detached: ' + json([...closed.values()]))
  assert.deepEqual((await tb.task(other)).sessions, [], 'precondition: the done task keeps no binding')
  const ops = await tb.call('coreBridgeCount')
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
  assert.equal(outcomes.get(t.s)?.outcome, released, json([...outcomes.values()]))
  assertStopThenRelease(await sessionOps(tb, ops, t.s), t.s)
})
row(world, 'TBO-DT-03', 'four bindings', 'one task with four sessions — unshared ok, shared with an open task, stop refused, release refused — answers released / detached / failed / stopped, closes all four, one notice naming all four', async (tb) => {
  const t = await withSession(tb, 'drop mixed')
  const [shared, refusing, unreleased] = [await worker(tb), await worker(tb), await worker(tb)]
  for (const s of [shared, refusing, unreleased]) await tb.attach(t.id, s, TARGET.a.targetId)
  await tb.attach(await tb.addOne(FIXTURE.title('drop mixed other')), shared, TARGET.a.targetId)
  await tb.call('coreSessionOps', { sessionId: refusing, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse } })
  await tb.call('coreSessionOps', { sessionId: unreleased, answers: { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse } })
  const mark = await tb.noticeMark()
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
  assert.deepEqual([t.s, shared, refusing, unreleased].map((s) => outcomes.get(s)?.outcome), [released, detached, couldNotStop, stopped], json([...outcomes.values()]))
  assert.equal((await tb.task(t.id)).sessions.length, 0, 'every active binding closed')
  await assertDropNotice(tb, t, mark, [t.s, shared, refusing, unreleased])
})

// ================================================================= E: Drop — concurrency (the lead's review, 2026-11-30)
/**
 * Starts a drop of `id` and waits until its session_stop is held in flight (fake core `hold`). Answers
 * `{pending}`, the request still in flight: wrapped, because an async function's returned promise would be
 * awaited by the caller and the held drop would never let it go.
 */
async function heldDrop(tb, id, sessionId) {
  await tb.call('coreSessionOps', { sessionId, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  const pending = drop(tb, await bodyOf(tb, id))
  assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the drop\'s session_stop is in flight')
  return { pending }
}
row(world, 'TBO-ST-02', 'serialized drops', 'two concurrent drops of tasks A and B sharing session S: S gets exactly one session_stop and one session_release, both tasks end dropped, one answer says detached and the other released', async (tb) => {
  const a = await withSession(tb, 'drop race a')
  const b = await tb.addOne(FIXTURE.title('drop race b'))
  await tb.attach(b, a.s, TARGET.a.targetId)
  const from = await tb.call('coreBridgeCount')
  const [ra, rb] = await Promise.all([drop(tb, await bodyOf(tb, a.id)), drop(tb, await bodyOf(tb, b))])
  const outcomes = [dropAnswer(ra, a.id).get(a.s)?.outcome, dropAnswer(rb, b).get(a.s)?.outcome]
  assert.deepEqual([...outcomes].sort(), [detached, released].sort(), 'one detach and one release: ' + json([ra.json, rb.json]))
  assertStopThenRelease(await sessionOps(tb, from, a.s), a.s)
  assert.deepEqual([(await tb.task(a.id)).status, (await tb.task(b)).status], [STATUS.dropped, STATUS.dropped])
})
// The lead's review (d) and (e), 2026-11-30: a change of the task while the drop's stops run. The host may queue
// that change behind the drop (its one write queue), so the case starts it without waiting, lets the held stop
// go after a harness pause, and accepts either serialization, each checked for its own facts.
const PAUSE_MS = WAIT.quietMs
/**
 * Diagnostics only: a timeline of the case's steps and the fake bridge's calls (ms from the start), printed
 * with the row so a hang or an ordering shows which call waited on which. `bounded` answers a step's
 * promise or, after WAIT.untilMs * 3, fails the row with the timeline instead of hanging it.
 */
function timeline(tb) {
  const t0 = Date.now()
  const steps = []
  const mark = (what) => steps.push([Date.now() - t0, what])
  return {
    mark,
    async bounded(what, promise) {
      const out = await Promise.race([promise.then((v) => ({ v })), sleep(WAIT.untilMs * 3).then(() => null)])
      if (out) { mark(what + ' resolved'); return out.v }
      assert.fail(what + ' did not resolve: ' + json(await this.dump()))
    },
    async dump() {
      const calls = (await tb.call('coreBridgeCalls', { from: 0 })).filter((c) => c.at >= t0).map((c) => [c.at - t0, c.op, c.args?.sessionId ?? null])
      return { steps, calls }
    },
  }
}
row(world, 'TBO-ST-03', 'attached meanwhile', 'a session attached while the drop\'s stops run: either the commit closes it and lists it detached, or the attach comes after the commit (the task already dropped, not in the answer)', async (tb) => {
  const t = await withSession(tb, 'drop late attach')
  const late = await worker(tb)
  const line = timeline(tb)
  const { pending } = await heldDrop(tb, t.id, t.s)
  line.mark('stop held')
  const attaching = tb.tool(TOOL.attach, { taskId: t.id, sessionId: late, target: TARGET.a.targetId })
  line.mark('attach started')
  const attachedEarly = await Promise.race([attaching.then(() => true), sleep(PAUSE_MS).then(() => false)])
  line.mark('attach ' + (attachedEarly ? 'answered while the stop was held' : 'still waiting after ' + PAUSE_MS + ' ms'))
  await tb.call('coreSessionOpsRelease')
  line.mark('stop released')
  const r = await line.bounded('drop', pending)
  const attached = await line.bounded('attach', attaching)
  const outcomes = dropAnswer(r, t.id)
  console.log('TBO-ST-03: ' + (outcomes.has(late) ? 'attached before the commit' : 'attached after the commit') + ' ' + json(await line.dump()))
  if (outcomes.has(late)) {
    assert.equal(outcomes.get(late).outcome, detached, json([...outcomes.values()]))
    assert.equal(sessionOf(await tb.task(t.id), late), undefined, 'the late binding is closed')
  } else {
    assert.equal(attached?.from, STATUS.dropped, 'the attach ran after the commit: ' + json(attached))
  }
})
for (const status of CLOSED) {
  row(world, 'TBO-ST-04', 'Fishball closes meanwhile (' + status + ')', 'Fishball sets the task ' + status + ' while the drop\'s stops run: either 409 STATUS_TRANSITION_NOT_ALLOWED with a sessions array, the task keeping ' + status + ' with its bindings closed and one wake:false notice, or Fishball\'s change comes after the drop (no update lost)', async (tb) => {
    const t = await withSession(tb, 'drop overtaken ' + status)
    const mark = await tb.noticeMark()
    const line = timeline(tb)
    const { pending } = await heldDrop(tb, t.id, t.s)
    line.mark('stop held')
    const updating = tb.tool(TOOL.update, { id: t.id, status })
    line.mark('update started')
    const early = await Promise.race([updating.then(() => true), sleep(PAUSE_MS).then(() => false)])
    line.mark('update ' + (early ? 'answered while the stop was held' : 'still waiting after ' + PAUSE_MS + ' ms'))
    await tb.call('coreSessionOpsRelease')
    line.mark('stop released')
    const r = await line.bounded('drop', pending)
    const update = await line.bounded('update', updating)
    const after = await tb.task(t.id)
    console.log('TBO-ST-04 ' + status + ': ' + (r.status === ROUTE.status.conflict ? 'Fishball first (409)' : 'drop first (' + r.status + ')') + ' ' + json(await line.dump()))
    if (r.status === ROUTE.status.conflict) {
      refusedRoute(r, ROUTE.status.conflict, CODE.notAllowed)
      assert.ok(Array.isArray(r.json?.sessions), 'a sessions array: ' + r.text)
      assert.equal(update?.ok, true, 'Fishball\'s change was applied first: ' + json(update))
      assert.deepEqual([after.status, after.sessions.length], [status, 0], json(after))
      await tb.quiet()
      const named = await tb.noticesOf(t.id, mark)
      assert.ok(named.some((n) => n.wake === false), 'a wake:false notice: ' + json(named.map((n) => [n.wake, n.text])))
    } else {
      dropAnswer(r, t.id)
      // dropped → done is allowed (C §3.1 rule 6), dropped → dropped a no-op: Fishball's change is never lost.
      assert.equal(update?.ok, true, 'Fishball\'s change after the drop: ' + json(update))
      assert.equal(after.status, status, json(after))
    }
  })
}

// ================================================================= E: Drop — no wake (ST open → dropped)
row(world, 'TBO-ST-01', 'never wakes', 'a dropped task never wakes Fishball: no wake at the drop, none at a later manager stop', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('drop quiet'))
  await tb.quiet()
  const mark = await tb.noticeMark()
  dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  await tb.quiet()
  await tb.ownerTurn()
  assert.deepEqual(await wakesNaming(tb, id, mark), [], 'no wake naming the dropped task')
})

// ================================================================= F: Reopen — refusals
for (const status of OPEN) {
  row(world, 'TBO-EP-13', status, 'POST reopen of an open (' + status + ') task is 409 STATUS_TRANSITION_NOT_ALLOWED; nothing changes', async (tb) => {
    const id = await openTask(tb, 'reopen open', status)
    const before = await tb.read()
    refusedRoute(await reopen(tb, await reopenBodyOf(tb, id)), ROUTE.status.conflict, CODE.notAllowed)
    await unchanged(tb, before, id)
  })
}
// Updated, ST31: Fishball's done while the session runs stops, detaches and releases it; the closed task has no
// session, so Reopen no longer refuses SESSIONS_STILL_RUNNING: it answers 200 todo with no binding.
row(world, 'TBO-DT-11', 'done × running', '(updated, ST31) Fishball sets done while its attached session runs: allowed, the session stopped then released (outcome released), no session left; the owner\'s Reopen then answers 200 todo with no binding (never SESSIONS_STILL_RUNNING)', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('reopen running'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === SESSION_STATE.running, 'the session runs')
  const from = await tb.call('coreBridgeCount')
  const closed = closeAnswer(await tb.tool(TOOL.update, { id, status: STATUS.done }), id, STATUS.done)
  assert.equal(closed.get(s)?.outcome, released, json([...closed.values()]))
  assertStopThenRelease(await sessionOps(tb, from, s), s)
  assert.deepEqual((await tb.task(id)).sessions, [], 'no session on the done task')
  const r = await reopen(tb, await reopenBodyOf(tb, id))
  assert.equal(r.status, ROUTE.status.ok, 'not SESSIONS_STILL_RUNNING: ' + r.text)
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.sessions], [STATUS.todo, []], json(after))
})
const longOf = (n, unit = 'x') => unit.repeat(n)
const INVALID_INSTRUCTIONS = Object.freeze([
  ['501 code points', longOf(OWNER.instructionMax + 1)],
  ['501 emoji (1002 UTF-16 units)', longOf(OWNER.instructionMax + 1, OWNER.emoji)],
  ['a line feed inside', 'fbtest a\nb'],
  ['a carriage return inside', 'fbtest a\rb'],
  ['a number', 42],
])
// B (the user, 2026-11-30): the instruction is required; absent, null, empty or blank is refused like the rows above.
const MISSING_INSTRUCTIONS = Object.freeze([
  ['absent', {}],
  ['null', { instruction: null }],
  ['empty ""', { instruction: '' }],
  ['blank (spaces only)', { instruction: OWNER.blank }],
])
for (const [id, label, extra] of [
  ...INVALID_INSTRUCTIONS.map(([label, instruction]) => ['TBO-BVA-12', 'an instruction of ' + label, { instruction }]),
  ...MISSING_INSTRUCTIONS.map(([label, extra]) => ['TBO-BVA-14', 'the instruction ' + label, extra]),
]) {
  row(world, id, label, 'POST reopen with ' + label + ' is 400 invalid-input field instruction; nothing changes, no wake', async (tb) => {
    const task = await closedTask(tb, 'reopen bad text', STATUS.done)
    await tb.quiet()
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    refusedRoute(await reopen(tb, await bodyOf(tb, task, extra)), ROUTE.status.badRequest, CODE.invalidInput, OWNER.field.instruction)
    await unchanged(tb, before, task)
    await tb.quiet()
    assert.deepEqual(await wakesNaming(tb, task, mark), [], 'a refused reopen wakes nothing')
  })
}

// ================================================================= F: Reopen — the commit and the wake
/** F: the reopen wake notices naming the task since `mark` (after quiet). */
async function reopenWakes(tb, id, mark) { await tb.quiet(); return wakesNaming(tb, id, mark) }
/** F: the entry of the todo wake for `task` inside `text`, and the owner's instruction on a line of its own. */
function assertReopenWake(text, task, instruction) {
  text = String(text)
  assert.ok(text.includes(task.id), 'the wake names the task id: ' + text)
  assert.ok(text.includes(JSON.stringify(task.title)), 'the title JSON-quoted: ' + text)
  assert.ok(text.includes(OWNER.wakeProgress(task.progress)), 'the "' + OWNER.wakeProgress(task.progress) + '" status part: ' + text)
  assert.ok(text.includes(WAKE_TEXT.todo), 'the todo instruction: ' + text)
  // The user's table of 2026-11-30 (later revision): the reopen wake's todo text ends "You may also mark it dropped."
  assert.ok(text.includes(OWNER.reopenWakeEnd), 'the reopen wake says "' + OWNER.reopenWakeEnd + '": ' + text)
  assert.ok(!text.includes(OWNER.oldReopenWakeEnd), 'no longer "' + OWNER.oldReopenWakeEnd + '": ' + text)
  if (instruction === undefined) return
  const quoted = JSON.stringify(instruction)
  const lines = text.split('\n').filter((l) => l.includes(quoted))
  assert.ok(lines.length >= 1, 'the owner\'s instruction JSON-quoted: ' + text)
  assert.ok(lines.some((l) => !l.includes(task.id) && !l.includes(WAKE_TEXT.todo)), 'the instruction on its own line: ' + text)
}
// B (2026-11-30): none / empty / blank moved to TBO-BVA-14 (now refused); every valid row carries its text.
const VALID_INSTRUCTIONS = Object.freeze([
  ['1 code point', 'y', 'y'],
  ['500 code points', longOf(OWNER.instructionMax), longOf(OWNER.instructionMax)],
  ['500 emoji (1000 UTF-16 units)', longOf(OWNER.instructionMax, OWNER.emoji), longOf(OWNER.instructionMax, OWNER.emoji)],
  ['500 code points padded with spaces', '  ' + longOf(OWNER.instructionMax) + '  ', longOf(OWNER.instructionMax)],
  ['quotes and markup', OWNER.hostileInstruction, OWNER.hostileInstruction],
])
for (const [label, instruction, effective] of VALID_INSTRUCTIONS) {
  row(world, 'TBO-BVA-13', label, 'POST reopen of a done task with instruction ' + label + ': 200 {ok, revision, task} todo at version + 1, activity status line and the owner line "reopened by the owner: <instruction>"; one wake with the todo entry and the instruction on its own line', async (tb) => {
    assert.ok(codePoints(effective) <= OWNER.instructionMax, 'test data within the bound')
    const id = await closedTask(tb, 'reopen ' + label, STATUS.done)
    await tb.quiet()
    const before = await tb.task(id)
    const mark = await tb.noticeMark()
    const r = await reopen(tb, await bodyOf(tb, id, { instruction }))
    assert.equal(r.status, ROUTE.status.ok, r.text)
    assert.deepEqual([r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [true, 'number', id, STATUS.todo], r.text)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version], [STATUS.todo, before.version + 1], json(after))
    assert.ok(activityHas(after, OWNER.statusLine(STATUS.done, STATUS.todo)), 'status line: ' + json(after.activity))
    const owner = (after.activity ?? []).filter((a) => a.kind === OWNER.ownerKind)
    assert.ok(owner.length >= 1, 'an owner line: ' + json(after.activity))
    assert.ok(owner.some((a) => String(a.text).includes(OWNER.reopenedLine(effective))), 'the owner line "' + OWNER.reopenedLine('…') + '": ' + json(owner))
    const wakes = await reopenWakes(tb, id, mark)
    assert.equal(wakes.length, 1, 'one reopen wake: ' + json(wakes.map((n) => n.text)))
    assertReopenWake(wakes[0].text, after, effective)
  })
}
row(world, 'TBO-ST-11', 'open → dropped → todo', 'a todo task dropped by the owner and reopened is todo again (version +1 each), its activity holds both owner lines, and Fishball is woken once by the reopen', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('drop then reopen'))
  const v0 = (await tb.task(id)).version
  dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('after drop')
  const r = await reopen(tb, await bodyOf(tb, id, { instruction }))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version], [STATUS.todo, v0 + 2], json(after))
  assert.ok(activityHas(after, OWNER.statusLine(STATUS.dropped, STATUS.todo)), json(after.activity))
  assert.ok((after.activity ?? []).filter((a) => a.kind === OWNER.ownerKind).length >= 2, 'two owner lines: ' + json(after.activity))
  const wakes = await reopenWakes(tb, id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, after, instruction)
})
// Updated, ST31 (C §3.1 Reopen: "status todo with no session attached"): the done task's close detached its idle
// session (endReason closed), and the reopened task starts with no binding.
row(world, 'TBO-EP-14', 'no binding', '(updated, ST31) reopening a done task whose idle session was attached before it closed: todo with no binding (the close ended it with endReason closed; nothing is re-attached)', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('reopen bound'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, { id, status: STATUS.done })
  const r = await reopen(tb, await reopenBodyOf(tb, id))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.sessions], [STATUS.todo, []], json(after))
})
// F: the owner wake passes the routine's gates and counts as a wake of the task.
// Updated, NTW (the user, 2026-12-02): a todo task never wakes, so its routine never holds it; the gate is spent by an
// in_progress task with no attachment (woken when the routine is set), which Fishball then closes (in_progress → done).
for (const [label, gate, reason] of [['daily maximum 1 used', { maxWakesPerDay: ROUTINE.oneADay }, 'daily-limit'], ['1 h interval', { minIntervalSeconds: ROUTINE.hourSeconds }, 'min-interval']]) {
  row(world, 'TBO-DT-12', label, '(updated, NTW: the gate spent while in_progress) a reopened task whose routine (' + label + ') holds ordinary wakes is still woken once by the reopen, and its today.used rises by 1', async (tb) => {
    const id = await inProgressUnattached(tb, 'reopen gated')
    await tb.quiet()
    await tb.ok(TOOL.routine, { taskId: id, ...gate, unlimited: true })
    await tb.quiet()
    assert.equal((await tb.task(id)).wake?.reason, reason, 'precondition: the routine holds the task')
    await tb.ok(TOOL.update, { id, status: STATUS.done })
    await tb.quiet()
    const used = (await tb.task(id)).routine?.today?.used
    assert.equal(typeof used, 'number', 'precondition: routine.today.used')
    const mark = await tb.noticeMark()
    assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
    const wakes = await reopenWakes(tb, id, mark)
    assert.equal(wakes.length, 1, 'the owner wake passes the gate: ' + json(wakes.map((n) => n.text)))
    assertReopenWake(wakes[0].text, await tb.task(id))
    assert.equal((await tb.task(id)).routine?.today?.used, used + 1, 'the reopen wake counts as one wake of the task')
  })
}
// F: the existing delivery rules hold the reopen wake until Fishball may be told, then it is issued once.
row(world, 'TBO-ST-12', 'paused, then Resume', 'after an owner Stop the reopen wake is held (nothing naming the task wakes); Resume releases exactly one wake carrying the instruction', async (tb) => {
  const id = await closedTask(tb, 'reopen paused', STATUS.done)
  await tb.quiet()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('paused')
  assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
  assert.deepEqual(await reopenWakes(tb, id, mark), [], 'no wake while paused')
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  const wakes = await reopenWakes(tb, id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, await tb.task(id), instruction)
})
// Re-baselined by R6 (the user, 2026-11-30): delivery no longer depends on fishballInstance.ui.asks. Fishball idle
// and not owner-paused: the reopen wake is issued at once, whether core offers no ui.asks (as it now does) or an
// older core still lists an open card there.
for (const [label, offered] of [['no ui.asks', false], ['ui.asks with an open card', true]]) {
  row(world, 'TBO-ST-12', label, `idle, not paused, ${label}: exactly one reopen wake carrying the instruction is issued at once`, async (tb) => {
    const id = await closedTask(tb, 'reopen card ' + offered, STATUS.dropped)
    await tb.quiet()
    await tb.call('coreCards', { cards: offered ? [FIXTURE.questionCard(tb.manager)] : [], offered })
    const mark = await tb.noticeMark()
    const instruction = OWNER.instruction('card')
    assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
    const wakes = await reopenWakes(tb, id, mark)
    assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
    assertReopenWake(wakes[0].text, await tb.task(id), instruction)
  })
}
row(world, 'TBO-ST-13', 'one wake per episode', 'the reopen wake is one wake: with no manager turn started, no second wake for the task follows (only the one naming it)', async (tb) => {
  const id = await closedTask(tb, 'reopen once', STATUS.done, { progress: FIXTURE.progress })
  await tb.quiet()
  const mark = await tb.noticeMark()
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.quiet()
  const wakes = await wakesNaming(tb, id, mark)
  assert.equal(wakes.length, 1, 'exactly one wake: ' + json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, await tb.task(id))
  assert.deepEqual((await heldNaming(tb, id, mark)).map((n) => n.text), [], 'and no other notice naming it')
})

// ================================================================= NTW: the reopen wake is the todo task's only wake
// (the user, 2026-12-02: "todo tasks should not wake Fishball"; the owner's Reopen still sends exactly one wake).
const LATER_STOPS = 3
/** NTW: `count` owner turns, each a distinct ordinary manager stop. */
async function laterStops(tb, count) { for (let i = 0; i < count; i += 1) await tb.ownerTurn() }
/** NTW: a done task whose routine (when given) was set while it was todo, closed by legal moves (todo → dropped → done). */
async function doneWithRoutine(tb, label, routine) {
  const id = await tb.addOne(FIXTURE.title(label))
  if (routine) await tb.ok(TOOL.routine, { taskId: id, ...routine })
  await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  await tb.ok(TOOL.update, { id, status: STATUS.done })
  return id
}
// ST × routine: done → (Reopen) todo → manager stops (and a routine timer): one wake in all.
for (const [label, routine] of [
  ['no routine', undefined],
  ['a routine whose gates are open (large daily, unlimited)', { maxWakesPerDay: ROUTINE.largeDaily, unlimited: true }],
  ['a 1 s interval routine (its timer passes)', { minIntervalSeconds: FIXTURE.routineSeconds, unlimited: true }],
]) {
  row(world, 'TBO-NT-01', label, 'NTW: a done task with ' + label + ' reopened: exactly one wake (the instruction, the todo entry) at the reopen, none at ' + LATER_STOPS + ' later manager stops' + (routine ? ' or past the routine\'s timer' : '') + '; the task stays todo with wake.state not-actionable', async (tb) => {
    const id = await doneWithRoutine(tb, 'reopen then stops', routine)
    await tb.quiet()
    const mark = await tb.noticeMark()
    const instruction = OWNER.instruction('stops')
    assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
    const first = await reopenWakes(tb, id, mark)
    assert.equal(first.length, 1, 'the reopen wake: ' + json(first.map((n) => n.text)))
    assertReopenWake(first[0].text, await tb.task(id), instruction)
    if (routine) await sleep(FIXTURE.routineSeconds * MS_PER_SECOND + WAIT.expiryMarginMs)
    await laterStops(tb, LATER_STOPS)
    const all = await wakesNaming(tb, id, mark)
    assert.equal(all.length, 1, 'no wake after the reopen\'s: ' + json(all.map((n) => n.text)))
    const t = await tb.task(id)
    assert.deepEqual([t.status, t.wake?.state], [STATUS.todo, NTW.wakeState.notActionable], json(t.wake))
  })
}
row(world, 'TBO-NT-02', 'debited once', 'NTW: a reopened task under a large daily routine: the reopen wake raises today.used by exactly 1, and later manager stops raise it no more', async (tb) => {
  const id = await doneWithRoutine(tb, 'reopen debit', { maxWakesPerDay: ROUTINE.largeDaily, unlimited: true })
  await tb.quiet()
  const used = (await tb.task(id)).routine?.today?.used
  assert.equal(typeof used, 'number', 'precondition: routine.today.used')
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  await tb.quiet()
  assert.equal((await tb.task(id)).routine?.today?.used, used + 1, 'the reopen wake is debited')
  await laterStops(tb, LATER_STOPS)
  assert.equal((await tb.task(id)).routine?.today?.used, used + 1, 'no later debit')
})
row(world, 'TBO-NT-03', 'closed before delivery', 'NTW: reopened while Fishball is paused (owner Stop), then dropped by the owner before Resume: the reopen wake is retired unsent; Resume and a later stop wake nothing for the task', async (tb) => {
  const id = await closedTask(tb, 'reopen retired', STATUS.done)
  await tb.quiet()
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  await tb.quiet()
  assert.deepEqual(await wakesNaming(tb, id, mark), [], 'held while paused')
  dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.ownerTurn()
  assert.deepEqual((await wakesNaming(tb, id, mark)).map((n) => n.text), [], 'the reopen wake was retired with the close')
})
row(world, 'TBO-NT-04', 'held, then delivered once', 'NTW contrast: reopened while paused and still todo at Resume: exactly one wake carrying the instruction, then none at later stops', async (tb) => {
  const id = await closedTask(tb, 'reopen held once', STATUS.dropped)
  await tb.quiet()
  await tb.ownerStop()
  const mark = await tb.noticeMark()
  const instruction = OWNER.instruction('held once')
  assert.equal((await reopen(tb, await bodyOf(tb, id, { instruction }))).status, ROUTE.status.ok)
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  const wakes = await reopenWakes(tb, id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, await tb.task(id), instruction)
  await laterStops(tb, LATER_STOPS)
  assert.equal((await wakesNaming(tb, id, mark)).length, 1, 'still one wake')
})

// ================================================================= A 2: the withdrawn owner writes
// Updated: the legal change is todo → dropped (todo → blocked is no longer a manual move, the user's table of 2026-11-30).
row(world, 'TBO-EP-21', 'POST board', 'the withdrawn whole-board save (a legal todo → dropped) answers non-2xx and changes nothing', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('save withdrawn'))
  const before = await tb.read()
  const { response } = await tb.save((body) => ({ ...body, tasks: body.tasks.map((t) => (t.id === id ? { ...t, status: STATUS.dropped } : t)) }))
  assert.ok(!ROUTE.success(response.status), 'not a save: ' + response.status + ' ' + response.text)
  await unchanged(tb, before, id)
})
row(world, 'TBO-EP-21', 'POST routine', 'the withdrawn routine route (a valid daily routine) answers non-2xx and sets no routine', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('routine withdrawn'))
  const before = await tb.read()
  const r = await tb.post(ROUTE.routine, { taskId: id, expectedVersion: before.tasks.find((t) => t.id === id).version, routine: { maxWakesPerDay: ROUTINE.oneADay, unlimited: true } })
  assert.ok(!ROUTE.success(r.status), 'not a routine write: ' + r.status + ' ' + r.text)
  await unchanged(tb, before, id)
  assert.equal((await tb.task(id)).routine ?? null, null, 'no routine set')
})
row(world, 'TBO-EP-21', 'GET board ?tz', 'GET board?tz=… is unchanged: the board view with a valid zone stored', async (tb) => {
  assert.equal((await tb.board('?' + ROUTE.tzParam + '=' + encodeURIComponent(FIXTURE.tz))).timeZone, FIXTURE.tz)
})

// ================================================================= G: Fishball's guide
const sectionOf = async (tb, sessionId) => (await tb.call('promptSections', { sessionId })).find((s) => s.name === OWNER.guideSection)
row(world, 'TBO-EP-31', 'manager', 'the manager\'s system prompt has the "fishball-taskboard" section: it names taskboard_read, quotes, id and title, drop and reopen', async (tb) => {
  const section = await sectionOf(tb, tb.manager)
  assert.ok(section, 'no ' + OWNER.guideSection + ' section in the manager\'s system prompt')
  const missing = OWNER.guide.filter(([, pattern]) => !pattern.test(section.text)).map(([what]) => what)
  assert.deepEqual(missing, [], 'the guide: ' + section.text)
})
row(world, 'TBO-EP-31', 'other session', 'another DSH session has no "fishball-taskboard" section', async (tb) => {
  assert.equal(await sectionOf(tb, await tb.session()), undefined)
})
// NTW (the user, 2026-12-02): the guide and taskboard_set_routine's description say a todo task never wakes Fishball.
row(world, 'TBO-EP-32', 'guide', 'NTW: the guide says "' + NTW.guide.wakes + '…" and that a reopen wakes Fishball once ("' + NTW.guide.reopen + '"); the old "' + NTW.guide.oldWakes + '" is gone', async (tb) => {
  const text = (await sectionOf(tb, tb.manager))?.text ?? ''
  assert.ok(text.includes(NTW.guide.wakes), 'the wake line: ' + text)
  assert.ok(text.includes(NTW.guide.reopen), 'the reopen line: ' + text)
  assert.ok(!text.includes(NTW.guide.oldWakes), 'no old wake line: ' + text)
})
row(world, 'TBO-EP-32', 'set_routine description', 'NTW: taskboard_set_routine\'s description says "' + NTW.setRoutine.only + '" and "' + NTW.setRoutine.todo + '"', async (tb) => {
  const description = await tb.call('toolDescription', { sessionId: tb.manager, name: TOOL.routine })
  assert.equal(typeof description, 'string', 'the tool is visible to the manager')
  for (const part of Object.values(NTW.setRoutine)) assert.ok(description.includes(part), 'says "' + part + '": ' + description)
})