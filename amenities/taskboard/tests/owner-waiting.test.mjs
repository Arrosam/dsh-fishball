// System rows of the owner's Drop of a task the host holds blocked because an attached session waits on the owner
// (the lead's decision of 2026-11-30, R1–R4; C §2 Session state, §3.1 rule 0 and "The owner's Drop and Reopen", §4):
// Drop is the owner's own answer, so the waiting lock that refuses Fishball's manual changes does not apply; the waiting
// session is stopped then released, the task is dropped for good (never woken or forced back), Fishball gets one
// wake-less notice, and Reopen works as usual. One booted DSH with the fake core; see USE-CASES.md "Drop while a session
// waits" (TBOW-*).
import assert from 'node:assert/strict'
import { BLOCKED_REASON, CLOSING, CODE, FAKE_CORE, OPEN_STATUSES, OWNER, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { inputs, refused, row, setWorker, statusChange } from './system/cases.mjs'
import { OP_FAILURES, activityHas, assertDropNotice, assertStopThenRelease, bodyOf, drop, dropAnswer, refusedRoute, reopen, reopenBodyOf, sessionOps, unchanged } from './system/owner.mjs'
import { ask, blockedByWait, stateIs, waitingFrom, whenBlocked } from './system/waiting.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-waiting')
const { released, failed: couldNotStop } = OWNER.outcome

/** A task that started at `status`, held blocked (waiting_for_owner) by its one attached waiting session `s`; quiet. */
async function waitingTask(tb, status, label) {
  // Updated, ST31: from todo is an already-waiting session attached to a todo task (a todo task holds no binding).
  const t = await waitingFrom(tb, status, label)
  const blocked = await whenBlocked(tb, t.id, t.s)
  await tb.quiet()
  return { ...t, title: blocked.title, version: (await tb.task(t.id)).version }
}
/** R1: Fishball's manual → awaiting_review of the waiting task is SESSIONS_WAITING_FOR_OWNER (ST31: allowed [done, dropped]). */
async function assertFishballRefused(tb, id) {
  const out = await tb.tool(TOOL.update, statusChange(id, STATUS.awaitingReview))
  refused(out, CODE.waitingForOwner, { taskId: id, from: STATUS.blocked, to: STATUS.awaitingReview })
  assert.deepEqual([...out.allowed].sort(), [...CLOSING].sort(), 'allowed: ' + json(out.allowed))
}
/** The owner's Drop of `t`: 200 with `outcome` for its session; dropped for good in the read and the board view. */
async function dropWaiting(tb, t, outcome) {
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
  assert.deepEqual([outcomes.get(t.s)?.outcome, outcomes.get(t.s)?.targetId, outcomes.get(t.s)?.bindingId], [outcome, TARGET.a.targetId, t.bindingId], json([...outcomes.values()]))
  for (const [name, x] of [['read', await tb.task(t.id)], ['board', (await tb.board()).tasks.find((y) => y.id === t.id)]]) {
    assert.deepEqual([x.status, x.sessions], [STATUS.dropped, []], name + ': dropped, no active attachment: ' + json(x))
    assert.ok(x.version > t.version, name + ' version rises')
    assert.notEqual(x.blockedReason, BLOCKED_REASON.waitingForOwner, name + ' blockedReason: ' + json(x.blockedReason))
    assert.notEqual(x.wake?.state, WAITING.wakeState, name + ' wake: ' + json(x.wake))
  }
}
/**
 * R2: afterwards (each still-managed session listed waiting again, then one manager stop for all) every dropped task
 * stays dropped, is never woken, and its drop's one wake-less notice is the only notice naming it. `dropped`: [label,
 * t, mark, relist] per task.
 */
async function assertStayDropped(tb, dropped) {
  for (const [, t, , relist] of dropped) if (relist) await ask(tb, t.s)
  await tb.quiet()
  await tb.ownerTurn()
  await inputs(dropped, async (label, t, mark) => {
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.sessions.length], [STATUS.dropped, 0], 'not forced back to blocked or in_progress: ' + json(after))
    assert.deepEqual(await tb.wakesOf(t.id, mark), [], 'the dropped task is never woken')
    await assertDropNotice(tb, t, mark, [t.s])
  })
}
/** Harness only: a released session is no longer listed (as the fake core does), so later listings leave it out. */
const forget = (tb, s) => setWorker(tb, s, { gone: true })

// ================================================================= R2: allowed from any open origin status (EP)
row(world, 'TBOW-EP-01', 'from every open status', '(updated, ST31) R1/R2: a ' + OPEN_STATUSES.join(' / ') + ' task forced blocked by its waiting session (Fishball\'s → awaiting_review refused SESSIONS_WAITING_FOR_OWNER): the owner\'s Drop answers 200, session_stop then session_release (non-empty reason), outcome released; dropped at a higher version, no attachment, no waiting block or wake state; one wake:false notice; never woken or forced back afterwards', async (tb) => {
  const dropped = []
  await inputs(OPEN_STATUSES.map((status) => ['from ' + status, status]), async (label, status) => {
    const t = await waitingTask(tb, status, 'drop waiting ' + status)
    await assertFishballRefused(tb, t.id)
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    await dropWaiting(tb, t, released)
    assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
    await forget(tb, t.s)
    dropped.push([label, t, mark, false])
  })
  await assertStayDropped(tb, dropped)
})

// ================================================================= R2: the session survives the drop (DT)
// A refused stop leaves the session listed and waiting, an unreachable target leaves it unknown; the drop closes its
// binding either way, so the waiting session no longer holds the dropped task (listed waiting again to prove it).
const [STOP_REFUSED] = OP_FAILURES
row(world, 'TBOW-DT-01', 'session survives', 'R2: a waiting-blocked task whose session_stop is refused (failed, no release) or whose target is unreachable (W3: unknown, still blocked waiting_for_owner; failed): the drop still commits for good; the session still waits, now unattached, and neither it nor the target coming back forces the task back; one wake:false notice each', async (tb) => {
  const dropped = []
  await inputs([['stop refused', STOP_REFUSED[1]], ['target unreachable', null]], async (label, answers) => {
    const t = await waitingTask(tb, STATUS.inProgress, 'drop waiting ' + label)
    if (answers) await tb.call('coreSessionOps', { sessionId: t.s, answers })
    else {
      await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
      await tb.taskWhen(t.id, (x) => blockedByWait(x) && stateIs(t.s, SESSION_STATE.unknown)(x), 'precondition: unknown, still blocked by the wait')
    }
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    await dropWaiting(tb, t, couldNotStop)
    if (answers) assert.deepEqual((await sessionOps(tb, from, t.s)).map((c) => c.op), [...STOP_REFUSED[3]], 'the bridge calls')
    else await tb.call('coreTargets', { targets: [connected(TARGET.a)] })
    dropped.push([label, t, mark, true])
  })
  await assertStayDropped(tb, dropped)
})
// A separate worker's native wait is neither cleared by dropping this task nor by a stale drop of it.
row(world, 'TBOW-DT-03', 'independent wait', 'a drop of a waiting-blocked task with expectedVersion version ± 1 is still 409 stale (nothing changes, no session touched, still blocked by the wait); the drop at its version stops only its worker and leaves another waiting task and its question as they were (still locked for Fishball)', async (tb) => {
  const t = await waitingTask(tb, STATUS.inProgress, 'first wait')
  const other = await waitingTask(tb, STATUS.inProgress, 'second wait')
  await inputs([['version - 1', -1], ['version + 1', 1]], async (label, delta) => {
    const [before, from] = [await tb.read(), await tb.call('coreBridgeCount')]
    refusedRoute(await drop(tb, { taskId: t.id, expectedVersion: t.version + delta }), ROUTE.status.conflict, CODE.stale)
    await unchanged(tb, before, t.id)
    assert.deepEqual(await sessionOps(tb, from), [], 'no session_stop / session_release')
    assert.ok(blockedByWait(await tb.task(t.id)), 'still blocked by the wait')
  })
  const before = await tb.task(other.id)
  const from = await tb.call('coreBridgeCount')
  await dropWaiting(tb, t, released)
  assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
  assert.deepEqual(await sessionOps(tb, from, other.s), [])
  assert.deepEqual(await tb.task(other.id), before)
  await assertFishballRefused(tb, other.id)
})

// ================================================================= R4: Reopen afterwards (ST blocked(waiting) → dropped → todo)
row(world, 'TBOW-ST-01', 'drop then reopen', 'R4: blocked by a wait → owner Drop (released, or stop refused: the session still waits, unattached) → owner Reopen: 200 {ok, revision, task} todo at the next version with both owner lines, no active attachment, stays todo (not forced blocked), one reopen wake with the todo entry', async (tb) => {
  await inputs([['released', {}, false], ['stop refused', STOP_REFUSED[1], true]], async (label, answers, relist) => {
    const t = await waitingTask(tb, STATUS.inProgress, 'drop waiting reopen')
    await tb.call('coreSessionOps', { sessionId: t.s, answers })
    dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    await (relist ? ask(tb, t.s) : forget(tb, t.s))
    await tb.quiet()
    const dropped = await tb.task(t.id)
    const mark = await tb.noticeMark()
    const r = await reopen(tb, await reopenBodyOf(tb, t.id))
    assert.deepEqual([r.status, r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [ROUTE.status.ok, true, 'number', t.id, STATUS.todo], r.text)
    await tb.quiet()
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.version, after.sessions.length], [STATUS.todo, dropped.version + 1, 0], json(after))
    assert.notEqual(after.blockedReason, BLOCKED_REASON.waitingForOwner, json(after.blockedReason))
    assert.ok(activityHas(after, OWNER.statusLine(STATUS.dropped, STATUS.todo)), json(after.activity))
    assert.ok(after.activity.filter((a) => a.kind === OWNER.ownerKind).length >= 2, 'the Drop\'s and the Reopen\'s owner lines: ' + json(after.activity))
    const wakes = await tb.wakesOf(t.id, mark)
    assert.equal(wakes.length, 1, 'one reopen wake: ' + json(wakes.map((n) => n.text)))
    assert.ok(String(wakes[0].text).includes(WAKE_TEXT.todo), 'the todo entry: ' + wakes[0].text)
  })
})
