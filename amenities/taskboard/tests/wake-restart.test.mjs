// PW R2 (the owner, 2026-12-05, revised by the lead the same day; C §5): at a manager setup (a start or restart of the
// board's host) the manager's last stored turn/end is the settled stop when it completed or was cut by the host (aborted
// with cause disposed, or interrupted), keyed by that turn end. So after a restart that cut a turn, an idle Fishball with
// an in_progress task whose attached session is idle is woken without any new turn, once the session's state is known
// and WAKE_GAP_MS has passed since the last accepted wake; later completed turns wake again (R1). A setup after an error
// turn or the owner's Stop (whose pause outlives the restart) holds no stop, and a reload whose last turn end was already
// used by a wake does not wake again. Technique: ST over one scenario home (start → cut turn → restart → owner turn →
// owner Stop → restart → owner turn → restart → error turn → restart). The real restarts prove how the host's stored turn
// ends are read (cut, Stop, completed-and-used, error); the elapsed-time side of each negative is proven at the scheduler
// seam (wake-persist TBWP-BVA-02, TBWP-ST-03, TBWP-ST-04: nothing at 29 999 ms, at 30 000 ms or after). So a negative row
// here waits only until a held stop would be due (the gap since the last wake before the restart), not a whole gap from
// the setup. No implementation file was read.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { DSH, FAKE_CORE, FIXTURE, SESSION_STATE, STATUS, TARGET, TURN_END, WAIT, WAKE_ENTRY, WAKE_GAP_MS, WAKE_TEXT } from './system/constants.mjs'
import { sessionOf, worker } from './system/cases.mjs'
import { Taskboard, json, worldOptions } from './system/world.mjs'

/** Harness: five boots and the gaps they wait out run inside the first case that reads the scenario. */
const T = { timeout: WAIT.testMs * 4 }
const lastEnd = async (tb, f) => (await tb.call('turnEnds', { sessionId: f.manager })).at(-1) ?? null
/**
 * R2 a: the two stored ends of a turn the host's stop cut. The world's held model request ignores the abort, so the
 * shutdown usually leaves an unfinished turn that DSH marks interrupted at the next start.
 */
const cutTurn = (end) => (end?.kind === TURN_END.aborted && end.cause === TURN_END.disposed) || end?.kind === TURN_END.interrupted

/**
 * A restart on the scenario home: the same manager (core names it from the start), its attached session listed idle
 * before the target connects (C §2: a connected listing without it would release the binding), then the manager setup.
 * Answers the board and the manager's last stored turn end at the setup.
 */
async function restart(boot, f) {
  const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
  await worker(tb, { sessionId: f.session })
  await tb.startManager(f.manager)
  return { tb, end: await lastEnd(tb, f) }
}
/**
 * The wakes naming the task once a stop held by the setup would have woken: R2 defers it at most to WAKE_GAP_MS after
 * the last accepted wake (f.lastWakeAt, recorded before the restart), and an idle Fishball is woken at once after that.
 */
async function wakesWhenDue(tb, f) {
  await tb.quiet()
  await tb.wakeGap(f.lastWakeAt)
  await tb.quiet()
  return tb.wakesOf(f.task)
}
/** Records the newest wake of this boot for the next restart's wakesWhenDue (none: the earlier record stands). */
async function recordLastWake(tb, f) { f.lastWakeAt = Math.max(f.lastWakeAt ?? 0, await tb.lastWakeAt()) }

const restarted = scenario('tb-wake-restart', [
  // Start: an in_progress task attached to an idle session; then a manager turn left running when DSH shuts down.
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions()))
    await tb.startManager()
    f.manager = tb.manager
    f.task = await tb.addOne(FIXTURE.title('restart'))
    f.session = await worker(tb)
    await tb.attach(f.task, f.session, TARGET.a.targetId)
    await tb.quiet()
    f.firstWakes = await tb.wakesOf(f.task)
    await tb.heldTurn()
  },
  // Restart after the cut turn (R2 a): the wake with no new turn, then R1 at the owner's completed turn; the owner's Stop.
  async (boot, f) => {
    const { tb, end } = await restart(boot, f)
    f.cut = { end, ends: await tb.call('turnEnds', { sessionId: f.manager }) }
    ;[f.cut.wake] = await tb.wakesUntil(f.task, 0, 1)
    f.cut.endsAtWake = await tb.call('turnEnds', { sessionId: f.manager })
    f.cut.task = await tb.task(f.task)
    await tb.quiet()
    const mark = await tb.noticeMark()
    await tb.ownerTurn()
    f.turnWakes = await tb.wakesOf(f.task, mark)
    await tb.ownerStop()
    f.pausedBefore = (await tb.read()).paused
    await recordLastWake(tb, f)
  },
  // Restart after the owner's Stop (R2 b): paused, no wake for a whole gap; the owner's own turn clears it and wakes.
  async (boot, f) => {
    const { tb, end } = await restart(boot, f)
    f.stopped = { end, paused: (await tb.read()).paused, wakes: await wakesWhenDue(tb, f) }
    await tb.ownerTurn()
    f.spoken = { paused: (await tb.read()).paused, wakes: await tb.wakesOf(f.task) }
    await recordLastWake(tb, f)
  },
  // Reload after a used stop (R2 c): the last turn end is the completed turn that already woke; then an error turn.
  async (boot, f) => {
    const { tb, end } = await restart(boot, f)
    f.used = { end, wakes: await wakesWhenDue(tb, f) }
    await tb.failedTurn()
  },
  // Restart after an error turn (R2 b): no stop, no wake.
  async (boot, f) => {
    const { tb, end } = await restart(boot, f)
    f.failed = { end, wakes: await wakesWhenDue(tb, f) }
  },
])

caseTest('TBW-RS-01', 'restart after a cut turn', 'the manager\'s last stored turn/end is a cut turn (aborted with cause disposed, or interrupted); after the restart the board wakes the idle manager naming the in_progress task with its idle attached session, with a new dedupe key, no sooner than WAKE_GAP_MS after the last wake before the restart, and with no turn end in between', T, async () => {
  const f = await restarted(); assert.ifError(f.error)
  const { cut } = f
  assert.ok(cutTurn(cut.end), 'precondition: the shutdown cut the manager turn: ' + json(cut.ends))
  assert.ok(cut.wake, 'a wake after the restart')
  assert.deepEqual(cut.endsAtWake, cut.ends, 'no turn ended between the setup and the wake')
  assert.deepEqual([cut.task.status, sessionOf(cut.task, f.session)?.state], [STATUS.inProgress, SESSION_STATE.idle], 'the attached session is known idle: ' + json(cut.task))
  const text = cut.wake.text
  assert.ok(text.includes(WAKE_ENTRY.head(cut.task.id, cut.task.title, STATUS.inProgress)) && text.includes(WAKE_TEXT.inProgress) && !text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'the attached in_progress entry: ' + text)
  assert.ok(!f.firstWakes.some((n) => n.dedupeKey === cut.wake.dedupeKey), 'a new dedupe key: ' + json([cut.wake.dedupeKey, f.firstWakes.map((n) => n.dedupeKey)]))
  const last = f.firstWakes.at(-1)
  if (last) assert.ok(cut.wake.at - last.at >= WAKE_GAP_MS, 'the gap holds across the restart: ' + (cut.wake.at - last.at) + ' ms')
})
caseTest('TBW-RS-02', 'then every completed stop', 'R1 after the restart: the owner\'s completed turn wakes once more, with a new dedupe key, at least WAKE_GAP_MS after the restart wake', T, async () => {
  const f = await restarted(); assert.ifError(f.error)
  assert.equal(f.turnWakes.length, 1, 'one wake at the completed turn: ' + json(f.turnWakes.map((n) => n.text)))
  const [next] = f.turnWakes
  assert.notEqual(next.dedupeKey, f.cut.wake.dedupeKey, 'a new dedupe key')
  assert.ok(next.at - f.cut.wake.at >= WAKE_GAP_MS, 'spaced by the gap: ' + (next.at - f.cut.wake.at) + ' ms')
})
caseTest('TBW-RS-03', 'restart after the owner\'s Stop', 'the last stored turn/end is the owner\'s Stop (aborted, cause user) and its pause outlives the restart: no wake by the time a held stop would be due (WAKE_GAP_MS after the last wake; the elapsed-time boundary: TBWP-ST-04); the owner\'s own turn clears the pause and wakes once', T, async () => {
  const f = await restarted(); assert.ifError(f.error)
  assert.deepEqual([f.stopped.end?.kind, f.stopped.end?.cause], [TURN_END.aborted, DSH.userKind], 'precondition: the owner\'s Stop ended the last turn: ' + json(f.stopped.end))
  assert.ok(f.pausedBefore && f.stopped.paused, 'paused before and after the restart: ' + json([f.pausedBefore, f.stopped.paused]))
  assert.deepEqual(f.stopped.wakes, [], 'no wake while paused')
  assert.equal(f.spoken.paused, null, 'the owner\'s turn clears the pause')
  assert.equal(f.spoken.wakes.length, 1, 'one wake after the owner speaks: ' + json(f.spoken.wakes.map((n) => n.text)))
})
caseTest('TBW-RS-04', 'reload after a used stop', 'a restart whose last stored turn/end is the completed turn that already woke Fishball wakes nothing by the time a held stop would be due (the elapsed-time boundary: TBWP-ST-03)', T, async () => {
  const f = await restarted(); assert.ifError(f.error)
  assert.equal(f.used.end?.kind, TURN_END.completed, 'precondition: the last turn completed: ' + json(f.used.end))
  assert.deepEqual(f.used.wakes, [], 'the used stop wakes no more')
})
caseTest('TBW-RS-05', 'restart after an error turn', 'a restart whose last stored turn/end is an error holds no stop: no wake by the time a held stop would be due (the elapsed-time boundary: TBWP-ST-04)', T, async () => {
  const f = await restarted(); assert.ifError(f.error)
  assert.equal(f.failed.end?.kind, TURN_END.error, 'precondition: the last turn failed: ' + json(f.failed.end))
  assert.deepEqual(f.failed.wakes, [], 'no wake after an error turn')
})