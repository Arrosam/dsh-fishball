// System rows of ST31 (the user, 2026-11-30: a task entering done or dropped stops, detaches and releases ALL its
// sessions; C §3.1): Fishball's close × session state × core answer, every close touching only its own workers, attach
// to a closed task, a close refused at commit, and R3-P1-1. A closed task moved by hand is status-table TBT-DT-02.
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CLOSE_END, CLOSING, CODE, FAKE_CORE, FIXTURE, OWNER, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { inputs, row, setWorker, statusChange, worker } from './system/cases.mjs'
import { OP_FAILURES, activityHas, approve, approveBodyOf, assertStopThenRelease, bodyOf, closeAnswer, closeRouteAnswer, closedTask, drop, dropAnswer, sessionOps } from './system/owner.mjs'
import { ask, blockedByWait, stateIs, taskAt, whenBlocked } from './system/waiting.mjs'
import { failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-close')
const { released, failed: couldNotStop } = OWNER.outcome

async function heldNotices(tb, id, mark) { await tb.quiet(); return tb.heldOf(id, mark) }
/** ST31: no wake for the close; one wake:false notice naming each of `sessionIds` (the ones not released), or none. */
async function assertCloseNotice(tb, id, mark, sessionIds = []) {
  const named = (await heldNotices(tb, id, mark)).map((n) => String(n.text))
  assert.equal(named.length, sessionIds.length ? 1 : 0, 'notices: ' + json(named))
  for (const s of sessionIds) assert.ok(named[0].includes(s), 'the notice names session ' + s + ': ' + named[0])
  assert.deepEqual(await tb.wakesOf(id, mark), [], 'no wake for a closed task')
}
/** ST31: closed once (version + 1), no session left, the status line logged. */
async function assertClosed(tb, id, before, to) {
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version, after.sessions], [to, before.version + 1, []], 'closed once, no session: ' + json(after))
  assert.ok(activityHas(after, OWNER.statusLine(before.status, to)), 'status line "' + OWNER.statusLine(before.status, to) + '": ' + json(after.activity))
  return after
}
/** ST31: a detach line names each handled session. */
function assertDetachLines(task, sessions) {
  for (const { sessionId, bindingId } of sessions) assert.ok(task.activity.some((a) => [sessionId, bindingId].some((x) => String(a.text ?? '').includes(x))), 'a detach line for ' + sessionId + ': ' + json(task.activity))
}
async function attached(tb, label) {
  const id = await tb.addOne(FIXTURE.title(label))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId }
}
/** Per session state: makes the in_progress task's attached session `t.s` so and waits until the task shows it. */
const TO_STATE = Object.freeze({
  idle: async () => {},
  running: (tb, t) => setWorker(tb, t.s, { running: true, pendingInteraction: false }).then(() => tb.taskWhen(t.id, stateIs(t.s, SESSION_STATE.running))),
  waiting: (tb, t) => ask(tb, t.s).then(() => whenBlocked(tb, t.id, t.s)),
  unknown: (tb, t) => tb.call('coreTargets', { targets: [failed(TARGET.a)] }).then(() => tb.taskWhen(t.id, stateIs(t.s, SESSION_STATE.unknown))),
})
/** ST31 table: [label, state (none: the session detached first), the close's target, the outcome]; unknown last (it disconnects target a). */
const CLOSE_CELLS = Object.freeze([
  ['none', STATUS.dropped, undefined], ['idle', STATUS.done, released], ['running', STATUS.dropped, released],
  ['waiting', STATUS.done, released], ['unknown', STATUS.dropped, couldNotStop],
].map(([state, to, outcome]) => [state + ' → ' + to, state, to, outcome]))

row(world, 'TBC-DT-01', 'close × session state', 'Fishball\'s taskboard_update to done / dropped per session state (' + CLOSE_CELLS.map(([label, , , outcome]) => label + ' ' + (outcome ?? 'sessions []')).join(', ') + '): allowed (no lock code), {ok, revision, task, sessions} with one entry per attached session, the version rises once, no session left, a detach line and the binding ended closed; released: session_stop then session_release and no notice; failed: no release and one wake:false notice naming the session', async (tb) => {
  await inputs(CLOSE_CELLS, async (label, state, to, outcome) => {
    const t = await attached(tb, 'close ' + label)
    if (state === 'none') await tb.ok(TOOL.detach, { taskId: t.id, bindingId: t.bindingId })
    else await TO_STATE[state](tb, t)
    await tb.quiet()
    const before = await tb.task(t.id)
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = closeAnswer(await tb.tool(TOOL.update, { id: t.id, status: to }), t.id, to)
    assert.equal(outcomes.size, outcome ? 1 : 0, 'one entry per attached session: ' + json([...outcomes.values()]))
    const after = await assertClosed(tb, t.id, before, to)
    const ops = await sessionOps(tb, from, t.s)
    if (!outcome) {
      assert.deepEqual(ops, [], 'no session op')
      return assertCloseNotice(tb, t.id, mark)
    }
    const entry = outcomes.get(t.s)
    assert.deepEqual([entry?.outcome, entry?.bindingId, entry?.targetId], [outcome, t.bindingId, TARGET.a.targetId], json(entry))
    assertDetachLines(after, [{ sessionId: t.s, bindingId: t.bindingId }])
    assert.equal((await tb.endedBinding(t.bindingId)).endReason, CLOSE_END.closed, 'endReason closed')
    if (outcome === released) assertStopThenRelease(ops, t.s)
    else assert.ok(!ops.some((c) => c.op === FAKE_CORE.sessionRelease), 'an unreachable session is not released: ' + json(ops))
    await assertCloseNotice(tb, t.id, mark, outcome === released ? [] : [t.s])
  })
})

// The owner's Drop and Approve share this close (their three-session rows show each outcome).
row(world, 'TBC-DT-02', 'core answers', 'one task with an ok session and one per failing core answer (' + OP_FAILURES.map(([label, , outcome, ops]) => 'session_' + label + ': ' + ops.join(' then ') + ', ' + outcome).join('; ') + ') closed by Fishball: each outcome in one answer after exactly those bridge calls, every binding ended closed, the task still closes once and one wake:false notice names every session that was not released', async (tb) => {
  const t = await attached(tb, 'close mixed')
  const failing = []
  for (const [label, answers, outcome, ops] of OP_FAILURES) {
    const s = await worker(tb)
    const { bindingId } = await tb.attach(t.id, s, TARGET.a.targetId)
    await tb.call('coreSessionOps', { sessionId: s, answers })
    failing.push([label, s, bindingId, outcome, ops])
  }
  await tb.quiet()
  const before = await tb.task(t.id)
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const outcomes = closeAnswer(await tb.tool(TOOL.update, { id: t.id, status: STATUS.done }), t.id, STATUS.done)
  assert.equal(outcomes.get(t.s)?.outcome, released, json([...outcomes.values()]))
  assertDetachLines(await assertClosed(tb, t.id, before, STATUS.done), [...outcomes.values()])
  await inputs(failing, async (label, s, bindingId, outcome, ops) => {
    assert.deepEqual([outcomes.get(s)?.outcome, (await sessionOps(tb, from, s)).map((c) => c.op)], [outcome, [...ops]], 'outcome and bridge calls')
    assert.equal((await tb.endedBinding(bindingId)).endReason, CLOSE_END.closed)
  })
  await assertCloseNotice(tb, t.id, mark, failing.map(([, s]) => s))
})
/** A task's facts apart from the wake bookkeeping a close elsewhere may cause. */
const workFacts = ({ wake: { lastAt: _lastAt, ...wake } = {}, activity = [], ...task }) => ({ ...task, wake, activity: activity.filter(({ kind }) => kind !== 'wake') })
row(world, 'TBC-DT-03', 'own workers only', 'Fishball\'s close, the owner\'s Drop (its binding ends with endReason dropped) and the owner\'s Approve each stop and release their own task\'s worker only: other tasks at in_progress, blocked, awaiting_review and done keep their task and binding, and their workers get no session op', async (tb) => {
  const [closed, dropped, approved] = [await attached(tb, 'closed by Fishball'), await attached(tb, 'dropped by the owner'), await taskAt(tb, STATUS.awaitingReview, 'approved by the owner')]
  const others = []
  for (const status of [STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done]) others.push([status, await taskAt(tb, status, 'different worker')])
  await tb.quiet()
  const before = new Map()
  for (const [, other] of others) before.set(other.id, await tb.task(other.id))
  const from = await tb.call('coreBridgeCount')
  closeAnswer(await tb.tool(TOOL.update, { id: closed.id, status: STATUS.done }), closed.id, STATUS.done)
  dropAnswer(await drop(tb, await bodyOf(tb, dropped.id)), dropped.id)
  closeRouteAnswer(await approve(tb, await approveBodyOf(tb, approved.id)), approved.id, STATUS.done)
  for (const t of [closed, dropped, approved]) assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
  assert.equal((await tb.endedBinding(dropped.bindingId)).endReason, CLOSE_END.dropped, 'the owner\'s Drop ends the binding dropped')
  await inputs(others, async (status, other) => {
    assert.deepEqual(workFacts(await tb.task(other.id)), workFacts(before.get(other.id)), 'other task and binding unchanged')
    assert.deepEqual(await sessionOps(tb, from, other.s), [], 'no cleanup of the other worker')
  })
})

row(world, 'TBC-EP-12', 'closed', 'taskboard_attach of a managed idle session to a done or a dropped task is refused TASK_CLOSED (field taskId when named): no binding, same status, version and revision', async (tb) => {
  await inputs(CLOSING.map((status) => [status]), async (status) => {
    const id = await closedTask(tb, 'attach closed', status)
    const s = await worker(tb)
    const [before, revision] = [await tb.task(id), (await tb.read()).revision]
    const out = await tb.tool(TOOL.attach, { taskId: id, sessionId: s, target: TARGET.a.targetId })
    assert.deepEqual([out?.ok, out?.code], [false, CODE.taskClosed], json(out))
    if (out.field !== undefined) assert.equal(out.field, OWNER.field.taskId, json(out))
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.sessions, (await tb.read()).revision], [status, before.version, [], revision], 'nothing changes: ' + json(after))
  })
})

/**
 * Starts Fishball's → done of `t` with its session's stop held in flight. Answers {pending (wrapped: awaiting it would
 * hang), release()}: release lets it go, and later ops of the session answer ok (a later stop is never held forever).
 */
async function heldClose(tb, t) {
  await tb.call('coreSessionOps', { sessionId: t.s, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  const pending = tb.tool(TOOL.update, statusChange(t.id, STATUS.done))
  assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the close\'s session_stop is in flight')
  const release = async () => { await tb.call('coreSessionOps', { sessionId: t.s, answers: {} }); await tb.call('coreSessionOpsRelease') }
  return { pending, release }
}
row(world, 'TBC-ST-13', 'refused at commit', 'Fishball\'s → done of v while its stop is held, and the owner drops the task meanwhile: either Fishball\'s update is refused (its sessions stay handled: no binding left, a wake:false notice naming the task says so) and the task is dropped, or the drop waits for the close and is refused 409 (the task done); the row logs which', async (tb) => {
  const t = await attached(tb, 'close refused at commit')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const dropBody = await bodyOf(tb, t.id)
  const { pending, release } = await heldClose(tb, t)
  const dropping = drop(tb, dropBody)
  const early = await Promise.race([dropping.then(() => true), sleep(WAIT.quietMs).then(() => false)])
  await release()
  const [update, r] = [await pending, await dropping]
  const after = await tb.task(t.id)
  console.log('TBC-ST-13: ' + json({ dropAnsweredWhileHeld: early, update: { ok: update?.ok, code: update?.code }, drop: r.status, status: after.status }))
  assert.deepEqual(after.sessions, [], 'no binding left either way')
  if (update?.ok === false) {
    assert.deepEqual([after.status, typeof update.code], [STATUS.dropped, 'string'], 'the owner\'s drop won; a refusal code: ' + json(update))
    const named = await heldNotices(tb, t.id, mark)
    assert.ok(named.some((n) => n.wake === false && String(n.text).includes(t.s)), 'a wake:false notice naming the handled session: ' + json(named.map((n) => n.text)))
    return
  }
  closeAnswer(update, t.id, STATUS.done)
  assert.equal(r.status, ROUTE.status.conflict, 'the drop after the close: ' + r.text)
  assert.equal(after.status, STATUS.done)
})
// TBC-ST-12 and R3-P1-1 (review fishball-taskboard-v2 P1-1): a session the close planned and stopped stays in its
// accounting even when Fishball detaches it meanwhile.
row(world, 'R3-P1-1', 'ask and detach during a delayed stop', 'Fishball\'s → done of an in_progress task whose session_stop is held; meanwhile the session asks the owner (the task is not forced blocked) and Fishball detaches it (refused or not); the stop released: the close answers exactly one entry for the session, outcome released, after session_stop then session_release once each; the task done at version + 1 with no session and no blocked line', async (tb) => {
  const t = await attached(tb, 'detach while stopping')
  await tb.quiet()
  const before = await tb.task(t.id)
  const from = await tb.call('coreBridgeCount')
  const { pending, release } = await heldClose(tb, t)
  await ask(tb, t.s)
  await sleep(WAIT.quietMs)
  assert.ok(!blockedByWait(await tb.task(t.id)), 'not forced blocked while closing')
  const detach = await tb.tool(TOOL.detach, { taskId: t.id, bindingId: t.bindingId })
  await release()
  const out = await pending
  closeAnswer(out, t.id, STATUS.done)
  await tb.quiet()
  const entries = out.sessions.filter((s) => s.sessionId === t.s)
  assert.deepEqual(entries.map((s) => [s.bindingId, s.outcome]), [[t.bindingId, released]], 'one outcome for the stopped session (detach answered ' + json(detach) + '): ' + json(out.sessions))
  assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
  const after = await assertClosed(tb, t.id, before, STATUS.done)
  assert.ok(!activityHas(after, OWNER.statusLine(STATUS.inProgress, STATUS.blocked)), 'no blocked line: ' + json(after.activity))
})
