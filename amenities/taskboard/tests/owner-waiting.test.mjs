// System rows of the owner's Drop of a task blocked by an attached session waiting on the owner (R1–R4; C §3.1 rule 0):
// Drop is the owner's own answer, so the waiting lock does not apply; the task is dropped for good, Fishball is woken
// once with the owner-drop notice (L11), and Reopen works as usual.
import assert from 'node:assert/strict'
import { BLOCKED_REASON, CLOSING, CODE, FAKE_CORE, OPEN_STATUSES, OWNER, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAITING } from './system/constants.mjs'
import { inputs, refused, row, setWorker, statusChange } from './system/cases.mjs'
import { OP_FAILURES, activityHas, assertDropNotice, assertStopThenRelease, bodyOf, drop, dropAnswer, ensureTaskSession, refusedRoute, reopen, reopenBodyOf, sessionOps, unchanged } from './system/owner.mjs'
import { ask, blockedByWait, stateIs, waitingFrom, whenBlocked } from './system/waiting.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-waiting')
const { released, failed: couldNotStop } = OWNER.outcome

/** A task that started at `status`, held blocked (waiting_for_owner) by its one attached waiting session `s`; quiet. */
async function waitingTask(tb, status, label) {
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
 * R2 + L11: after relisting each still-managed session waiting and manager stops, every [label, t, mark, relist] stays
 * dropped and has exactly one wake:true owner-drop notice (the successful owner Drop), with no later or extra wake.
 */
async function assertStayDropped(tb, dropped) {
  for (const [, t, , relist] of dropped) if (relist) await ask(tb, t.s)
  await tb.quiet()
  await tb.ownerTurn()
  const check = async (label, t, mark, where) => {
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.sessions.length], [STATUS.dropped, 0], where + ': not forced back to blocked or in_progress: ' + json(after))
    const wakes = await tb.wakesOf(t.id, mark)
    assert.equal(wakes.length, 1, where + ': exactly one waking notice, no later or extra wake: ' + json(wakes.map((n) => [n.wake, n.text])))
    assert.equal(wakes[0].wake, true, where + ': the owner Drop wakes main: ' + json(wakes[0]))
    await assertDropNotice(tb, t, mark, [t.s])
  }
  await inputs(dropped, async (label, t, mark) => check(label, t, mark, 'after the waiting session and manager stop'))
  await tb.ownerTurn()
  await inputs(dropped, async (label, t, mark) => check(label, t, mark, 'after repeated evaluation'))
}
/** Harness: a released session is unlisted, so later listings leave it out. */
const forget = (tb, s) => setWorker(tb, s, { gone: true })

row(world, 'TBOW-EP-01', 'from every open status', '(updated, ST31) R1/R2: a ' + OPEN_STATUSES.join(' / ') + ' task forced blocked by its waiting session (Fishball\'s → awaiting_review refused SESSIONS_WAITING_FOR_OWNER): the owner\'s Drop answers 200, session_stop then session_release (non-empty reason), outcome released; dropped at a higher version, no attachment, no waiting block or wake state; one wake:true OWNER_TEXT.dropNotice; never woken again or forced back afterwards', async (tb) => {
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

// A refused stop or an unreachable target leaves the session managed; the drop closes its binding either way.
const [STOP_REFUSED] = OP_FAILURES
row(world, 'TBOW-DT-01', 'session survives', 'R2: a waiting-blocked task whose session_stop is refused (failed, no release) or whose target is unreachable (W3: unknown, still blocked waiting_for_owner; failed): the drop still commits for good; the session still waits, now unattached, and neither it nor the target coming back forces the task back; one wake:true OWNER_TEXT.dropNotice each, with no later or extra wake', async (tb) => {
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

// ================================================================= R4: Reopen afterwards (ST blocked(waiting) → dropped → in_progress, v4)
row(world, 'TBOW-ST-01', 'drop then reopen', 'R4: blocked by a wait → owner Drop (released, or stop refused: the session still waits, unattached) → owner Reopen: 200 {ok, revision, task} in_progress (v4) at the next version with both owner lines, no active attachment, stays in_progress (not forced blocked by the unattached waiting session), one reopen wake with the in_progress entry', async (tb) => {
  await inputs([['released', {}, false], ['stop refused', STOP_REFUSED[1], true]], async (label, answers, relist) => {
    const t = await waitingTask(tb, STATUS.inProgress, 'drop waiting reopen')
    const own = await ensureTaskSession(tb, t.id)
    await tb.call('coreSessionOps', { sessionId: t.s, answers })
    dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    await (relist ? ask(tb, t.s) : forget(tb, t.s))
    await tb.quiet()
    const dropped = await tb.task(t.id)
    const [mark, queueFrom] = [await tb.noticeMark(), await tb.call('coreTaskQueueCount')]
    const body = await reopenBodyOf(tb, t.id)
    const r = await reopen(tb, body)
    assert.deepEqual([r.status, r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [ROUTE.status.ok, true, 'number', t.id, STATUS.inProgress], r.text)
    await tb.quiet()
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.version, after.sessions.length], [STATUS.inProgress, dropped.version + 1, 0], json(after))
    assert.notEqual(after.blockedReason, BLOCKED_REASON.waitingForOwner, json(after.blockedReason))
    assert.ok(activityHas(after, OWNER.statusLine(STATUS.dropped, STATUS.inProgress)), json(after.activity))
    assert.ok(after.activity.filter((a) => a.kind === OWNER.ownerKind).length >= 2, 'the Drop\'s and the Reopen\'s owner lines: ' + json(after.activity))
    assert.deepEqual((await tb.wakesOf(t.id, mark)).map((n) => n.text), [], 'an own-Session task\'s reopen does not wake main')
    const calls = (await tb.call('coreTaskQueue', { from: queueFrom })).filter((c) => c.taskId === t.id)
    assert.equal(calls.length, 1, 'one instruction fact addressed to the task\'s own Session: ' + json(calls))
    const [event] = calls[0].events
    assert.equal(event.wake, true, 'waking instruction: ' + json(event))
    assert.equal(String(event.summary).split(JSON.stringify(body.instruction)).length - 1, 1, 'the instruction quoted once: ' + event.summary)
    const record = (await tb.call('coreTaskLane', { taskId: t.id })).find((x) => x.key === event.key)
    assert.ok(record, 'the instruction is on the task lane: ' + json(event.key))
    assert.deepEqual(record.target, { kind: FAKE_CORE.wake.taskLane, sessionId: own }, 'addressed to the original task Session: ' + json(record.target))
    assert.equal(record.delivery.generation, 2, 'new generation delivery identity: ' + json(record.delivery))
    assert.equal(record.current, true, 'current on the reopened task: ' + json(record))
  })
})