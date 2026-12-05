// System rows of the owner's Drop of a task the host holds blocked because an attached session waits on the owner
// (the lead's decision of 2026-11-30, R1–R4; C §2 Session state, §3.1 rule 0 and "The owner's Drop and Reopen",
// §4): Drop is the owner's own answer, so the waiting lock that refuses Fishball's manual changes does not apply;
// the waiting session is stopped then released (or only detached when it serves another open task), the task is
// dropped for good, Fishball gets one wake-less notice, and Reopen works as usual. One booted DSH with the fake
// core; see USE-CASES.md "Drop while a session waits" (TBOW-*).
import assert from 'node:assert/strict'
import { CLOSING, BLOCKED_REASON, CODE, FAKE_CORE, OPEN_STATUSES, OWNER, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { inputs, statusChange, refused, row, setWorker, worker } from './system/cases.mjs'
import { OP_FAILURES, assertDropNotice, assertStopThenRelease, bodyOf, drop, dropAnswer, refusedRoute, reopen, reopenBodyOf, sessionOps, unchanged } from './system/owner.mjs'
import { ask, blockedByWait, stateIs, taskAt, waitingFrom, whenBlocked } from './system/waiting.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-waiting')
const { released, detached, failed: couldNotStop } = OWNER.outcome

/**
 * A task that started at `status`, held blocked (waiting_for_owner) by its one attached session `s` that waits;
 * the manager quiet afterwards. Answers {id, s, bindingId, title, version}.
 */
async function waitingTask(tb, status, label) {
  // Updated, ST31: from todo is an already-waiting session attached to a todo task (a todo task holds no binding).
  const t = await waitingFrom(tb, status, label)
  const blocked = await whenBlocked(tb, t.id, t.s)
  await tb.quiet()
  return { ...t, title: blocked.title, version: (await tb.task(t.id)).version }
}
/**
 * R1: Fishball's manual change of the waiting task is refused SESSIONS_WAITING_FOR_OWNER. Updated, ST31: closing is
 * never locked, so the change is → awaiting_review (its allowed then lists only done, dropped).
 */
async function assertFishballRefused(tb, id) {
  const out = await tb.tool(TOOL.update, statusChange(id, STATUS.awaitingReview))
  refused(out, CODE.waitingForOwner, { taskId: id, from: STATUS.blocked, to: STATUS.awaitingReview })
  assert.deepEqual([...out.allowed].sort(), [...CLOSING].sort(), 'allowed: ' + json(out.allowed))
}
/** R2: the dropped task at a higher version, no active attachment, no waiting block or waiting wake state (read and board view). */
async function assertDroppedForGood(tb, id, version) {
  const read = await tb.task(id)
  const view = (await tb.board()).tasks.find((x) => x.id === id)
  for (const [name, t] of [['read', read], ['board', view]]) {
    assert.equal(t.status, STATUS.dropped, name + ' status: ' + json(t))
    assert.ok(t.version > version, name + ' version rises: ' + json([version, t.version]))
    assert.deepEqual(t.sessions, [], name + ' no active attachment: ' + json(t.sessions))
    assert.notEqual(t.blockedReason, BLOCKED_REASON.waitingForOwner, name + ' blockedReason: ' + json(t.blockedReason))
    assert.notEqual(t.wake?.state, WAITING.wakeState, name + ' wake: ' + json(t.wake))
  }
}
/**
 * R2: afterwards (each session's listing republished when it is still managed, then one manager stop for all) every
 * dropped task stays dropped, is never woken, and its drop's one wake-less notice is the only notice naming it.
 * `dropped`: [label, t, mark, sessionIds, relist] per task; one stop serves them all (each is named on its own).
 */
async function assertStayDropped(tb, dropped) {
  for (const [, t, , , relist] of dropped) if (relist) await ask(tb, t.s)
  await tb.quiet()
  await tb.ownerTurn()
  await inputs(dropped, async (label, t, mark, sessionIds) => {
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.sessions.length], [STATUS.dropped, 0], 'not forced back to blocked or in_progress: ' + json(after))
    assert.deepEqual(await tb.wakesOf(t.id, mark), [], 'the dropped task is never woken')
    await assertDropNotice(tb, t, mark, sessionIds)
  })
}
/** Harness only: a released session is no longer listed (as the fake core does), so later listings leave it out. */
const forget = (tb, s) => setWorker(tb, s, { gone: true })

// ================================================================= R2: allowed from any open origin status (EP)
// C (the user, 2026-11-30): a wait never moves a done / dropped task, so only open origins become waiting-blocked
// (the closed origins were removed from this row; a closed task's Drop stays refused, TBO-EP-03).
row(world, 'TBOW-EP-01', 'from every open status', '(updated, ST31) R1/R2: a ' + OPEN_STATUSES.join(' / ') + ' task forced blocked by its waiting session (Fishball\'s → awaiting_review refused SESSIONS_WAITING_FOR_OWNER): the owner\'s Drop answers 200, session_stop then session_release (non-empty reason), outcome released; dropped at a higher version, no attachment, no waiting block or wake state; one wake:false notice; never woken or forced back afterwards', async (tb) => {
  const dropped = []
  await inputs(OPEN_STATUSES.map((status) => ['from ' + status, status]), async (label, status) => {
    const t = await waitingTask(tb, status, 'drop waiting ' + status)
    await assertFishballRefused(tb, t.id)
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    assert.deepEqual([outcomes.size, outcomes.get(t.s)?.outcome, outcomes.get(t.s)?.targetId, outcomes.get(t.s)?.bindingId], [1, released, TARGET.a.targetId, t.bindingId], json([...outcomes.values()]))
    assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
    await assertDroppedForGood(tb, t.id, t.version)
    await forget(tb, t.s)
    dropped.push([label, t, mark, [t.s], false])
  })
  await assertStayDropped(tb, dropped)
})

// ================================================================= R2: the usual outcomes when core refuses (DT)
// The fake core's refused stop / release leaves the session listed and waiting; its binding is closed by the drop,
// so the waiting session no longer holds the dropped task (republished afterwards to prove it).
row(world, 'TBOW-DT-01', 'core refuses', 'R2: a waiting-blocked task per core answer — ' + OP_FAILURES.map(([label, , outcome, ops]) => 'session_' + label + ': ' + ops.join(' then ') + ', ' + outcome).join('; ') + '; target unreachable (W3: unknown, still blocked waiting_for_owner): failed — the drop still commits for good (the session still waits, now unattached; the target back does not force the task back); one wake:false notice each', async (tb) => {
  const dropped = []
  await inputs(OP_FAILURES, async (label, answers, outcome, ops) => {
    const t = await waitingTask(tb, STATUS.inProgress, 'drop waiting ' + label)
    await tb.call('coreSessionOps', { sessionId: t.s, answers })
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    assert.equal(outcomes.get(t.s)?.outcome, outcome, json([...outcomes.values()]))
    assert.deepEqual((await sessionOps(tb, from, t.s)).map((c) => c.op), [...ops], 'the bridge calls')
    await assertDroppedForGood(tb, t.id, t.version)
    dropped.push([label, t, mark, [t.s], true])
  })
  await inputs([['target unreachable']], async (label) => {
    const t = await waitingTask(tb, STATUS.inProgress, 'drop waiting unreachable')
    await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
    await tb.taskWhen(t.id, (x) => blockedByWait(x) && stateIs(t.s, SESSION_STATE.unknown)(x), 'precondition: unknown, still blocked by the wait')
    const mark = await tb.noticeMark()
    const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    assert.equal(outcomes.get(t.s)?.outcome, couldNotStop, json([...outcomes.values()]))
    await assertDroppedForGood(tb, t.id, t.version)
    await tb.call('coreTargets', { targets: [connected(TARGET.a)] })
    dropped.push([label, t, mark, [t.s], true])
  })
  await assertStayDropped(tb, dropped)
})
row(world, 'TBOW-DT-02', 'waiting + running', 'R2: one waiting and one running session on the task: both stopped then released, both released, one wake:false notice naming both', async (tb) => {
  const t = await taskAt(tb, STATUS.inProgress, 'drop waiting and running')
  const r = await worker(tb, { pendingInteraction: false })
  await tb.attach(t.id, r, TARGET.a.targetId)
  await setWorker(tb, r, { running: true, pendingInteraction: false })
  await tb.taskWhen(t.id, stateIs(r, SESSION_STATE.running), 'precondition: the second session runs')
  await ask(tb, t.s)
  const blocked = await whenBlocked(tb, t.id, t.s)
  await tb.quiet()
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
  assert.deepEqual([t.s, r].map((s) => outcomes.get(s)?.outcome), [released, released], json([...outcomes.values()]))
  for (const s of [t.s, r]) assertStopThenRelease(await sessionOps(tb, from, s), s)
  await assertDroppedForGood(tb, t.id, blocked.version)
  for (const s of [t.s, r]) await forget(tb, s)
  await assertStayDropped(tb, [['waiting + running', { ...t, title: blocked.title }, mark, [t.s, r], false]])
})

// A separate worker's native wait is not cleared by dropping this task.
row(world, 'TBOW-DT-03', 'independent wait', 'dropping one waiting task stops only its worker and leaves the other question active', async (tb) => {
  const t = await waitingTask(tb, STATUS.inProgress, 'first wait')
  const other = await waitingTask(tb, STATUS.inProgress, 'second wait')
  const before = await tb.task(other.id)
  const from = await tb.call('coreBridgeCount')
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
  assert.equal(outcomes.get(t.s)?.outcome, released)
  await assertDroppedForGood(tb, t.id, t.version)
  assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
  assert.deepEqual(await sessionOps(tb, from, other.s), [])
  assert.deepEqual(await tb.task(other.id), before)
  await assertFishballRefused(tb, other.id)
})

// ================================================================= R2: the lock is lifted, the other refusals stay (BVA)
row(world, 'TBOW-BVA-01', 'stale', 'R2: a drop of the waiting-blocked task with expectedVersion version - 1 and version + 1 is still 409 stale: nothing changes, no session touched, still blocked waiting_for_owner', async (tb) => {
  const t = await waitingTask(tb, STATUS.inProgress, 'drop waiting stale')
  await inputs([['version - 1', (v) => v - 1], ['version + 1', (v) => v + 1]], async (label, at) => {
    const before = await tb.read()
    const from = await tb.call('coreBridgeCount')
    refusedRoute(await drop(tb, { taskId: t.id, expectedVersion: at(t.version) }), ROUTE.status.conflict, CODE.stale)
    await unchanged(tb, before, t.id)
    assert.deepEqual(await sessionOps(tb, from), [], 'no session_stop / session_release')
    assert.ok(blockedByWait(await tb.task(t.id)), 'still blocked by the wait')
  })
})

// ================================================================= R4: Reopen afterwards (ST blocked(waiting) → dropped → todo)
for (const [label, answers, relist] of [
  ['released', {}, false],
  ['stop refused (the session still waits, unattached)', { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse }, true],
]) {
  row(world, 'TBOW-ST-01', label, 'R4: blocked by a wait → owner Drop (' + label + ') → owner Reopen: 200 {ok, revision, task} todo at the next version, no active attachment, stays todo (not forced blocked), one reopen wake with the todo entry', async (tb) => {
    const t = await waitingTask(tb, STATUS.inProgress, 'drop waiting reopen')
    await tb.call('coreSessionOps', { sessionId: t.s, answers })
    dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    if (relist) await ask(tb, t.s)
    else await forget(tb, t.s)
    await tb.quiet()
    const dropped = await tb.task(t.id)
    const mark = await tb.noticeMark()
    const r = await reopen(tb, await reopenBodyOf(tb, t.id))
    assert.equal(r.status, ROUTE.status.ok, r.text)
    assert.deepEqual([r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [true, 'number', t.id, STATUS.todo], r.text)
    await tb.quiet()
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.version, after.sessions.length], [STATUS.todo, dropped.version + 1, 0], json(after))
    assert.notEqual(after.blockedReason, BLOCKED_REASON.waitingForOwner, json(after.blockedReason))
    const wakes = await tb.wakesOf(t.id, mark)
    assert.equal(wakes.length, 1, 'one reopen wake: ' + json(wakes.map((n) => n.text)))
    assert.ok(String(wakes[0].text).includes(WAKE_TEXT.todo), 'the todo entry: ' + wakes[0].text)
  })
}