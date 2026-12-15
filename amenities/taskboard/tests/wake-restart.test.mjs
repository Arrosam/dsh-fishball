// PW R2 (the owner, 2026-12-05; C §5): at a manager setup the last stored turn/end is a settled stop when it completed
// or the host cut it; an error or the owner's Stop holds none, a used stop wakes no more. Real restarts prove which stored
// ends count. The wake idle trigger (the owner, 2026-12-10): the setup stop is evaluated as soon as the manager is idle
// after the setup (no fixed wait), so a negative waits only for the world to settle after the setup.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { DSH, FAKE_CORE, FIXTURE, SESSION_STATE, STATUS, TARGET, TURN_END, WAIT, WAKE_ENTRY, OLD_GAP_MS } from './system/constants.mjs'
import { sessionOf, worker } from './system/cases.mjs'
import { Taskboard, json, worldOptions } from './system/world.mjs'

// Harness: five boots and their gaps run inside the first case that reads the scenario.
const T = { timeout: WAIT.testMs * 4 }
const lastEnd = async (tb, f) => (await tb.call('turnEnds', { sessionId: f.manager })).at(-1) ?? null
// R2 a: a cut turn ends aborted (cause disposed) or, as the held model request ignores the abort, interrupted.
const cutTurn = (end) => (end?.kind === TURN_END.aborted && end.cause === TURN_END.disposed) || end?.kind === TURN_END.interrupted

/** A restart: the same manager, its session listed before the target connects (else it is released), the setup. */
async function restart(boot, f) {
  const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
  await worker(tb, { sessionId: f.session })
  await tb.startManager(f.manager)
  return { tb, end: await lastEnd(tb, f) }
}
/** The task's wakes once a setup stop would have come (as soon as the manager is idle after the setup: quiet). */
async function wakesWhenDue(tb, f) {
  await tb.quiet()
  return tb.wakesOf(f.task)
}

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
    const admitted = await tb.boardInput({ hold: true })
    assert.ok(f.firstWakes.some((n) => admitted.keys.includes(n.dedupeKey)), 'the cut turn admitted the task wake')
  },
  // Restart after the cut turn (R2 a): the wake with no new turn; then the owner's Stop.
  async (boot, f) => {
    const { tb, end } = await restart(boot, f)
    f.setupAt = Date.now()
    f.cut = { end, ends: await tb.call('turnEnds', { sessionId: f.manager }) }
    ;[f.cut.wake] = await tb.wakesUntil(f.task, 0, 1)
    await tb.call('coreTargetsNotify')
    await tb.quiet()
    assert.equal((await tb.wakesOf(f.task)).length, 1, 'reevaluation publishes no second recovery')
    const input = await tb.boardInput({ hold: true })
    assert.deepEqual(input.keys, [f.cut.wake.dedupeKey])
    assert.equal(WAKE_ENTRY.ofTask(input.text, f.task).length, 1)
    f.cut.endsAtWake = await tb.call('turnEnds', { sessionId: f.manager })
    f.cut.task = await tb.task(f.task)
    await tb.call('coreTargetsNotify')
    assert.deepEqual(await tb.call('coreInputs'), [input])
    await tb.call('stopTurn', { sessionId: f.manager })
    await tb.quiet()
    assert.equal((await tb.wakesOf(f.task)).length, 1, 'no second recovery after admission')
    f.pausedBefore = (await tb.read()).paused
  },
  // Restart after the owner's Stop (R2 b): paused, no wake once settled; the owner's own turn clears it and wakes.
  async (boot, f) => {
    const { tb, end } = await restart(boot, f)
    f.stopped = { end, paused: (await tb.read()).paused, wakes: await wakesWhenDue(tb, f) }
    await tb.ownerTurn()
    f.spoken = { paused: (await tb.read()).paused, wakes: await tb.wakesOf(f.task) }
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

caseTest('TBW-RS-01', 'restart after a cut turn', 'after a restart whose last turn/end was cut, the board wakes the idle manager with no turn end in between, naming the in_progress task with its known idle session (the attached entry), a new dedupe key, (updated, wake idle trigger) as soon as the manager is idle after the setup (well inside the old ' + OLD_GAP_MS + ' ms gap)', T, async () => {
  const f = await restarted(); assert.ifError(f.error)
  const { cut } = f
  assert.ok(cutTurn(cut.end) && cut.wake, 'precondition: a cut turn: ' + json(cut.ends))
  assert.deepEqual([cut.endsAtWake, cut.task.status, sessionOf(cut.task, f.session)?.state], [cut.ends, STATUS.inProgress, SESSION_STATE.idle])
  const text = cut.wake.text
  // The wake prompt optimization: the attached entry is told by its session line, not by an old instruction sentence.
  const [entry] = WAKE_ENTRY.ofTask(text, cut.task.id)
  assert.ok(text.includes(WAKE_ENTRY.head(cut.task.id, cut.task.title, STATUS.inProgress)) && WAKE_ENTRY.sessionLines(entry ?? []).some((l) => l.includes(f.session)), text)
  assert.ok(!f.firstWakes.some((n) => n.dedupeKey === cut.wake.dedupeKey), 'a new dedupe key')
  assert.ok(cut.wake.at - f.setupAt < OLD_GAP_MS, 'the setup stop waits no fixed gap: ' + (cut.wake.at - f.setupAt) + ' ms after the setup')
})
caseTest('TBW-RS-03', 'restart after the owner\'s Stop', 'the owner\'s Stop (aborted, cause user) ended the last turn and its pause outlives the restart: no wake when a held stop would be due; the owner\'s own turn clears the pause and wakes once', T, async () => {
  const f = await restarted(); assert.ifError(f.error)
  assert.deepEqual([f.stopped.end?.kind, f.stopped.end?.cause, Boolean(f.pausedBefore && f.stopped.paused)], [TURN_END.aborted, DSH.userKind, true], json(f.stopped))
  assert.deepEqual([f.stopped.wakes, f.spoken.paused, f.spoken.wakes.length], [[], null, 1])
})
caseTest('TBW-RS-04', 'used stop, error turn', 'a restart whose last turn/end is the completed turn that already woke, or an error, wakes nothing when a held stop would be due', T, async () => {
  const f = await restarted(); assert.ifError(f.error)
  assert.deepEqual([f.used.end?.kind, f.failed.end?.kind], [TURN_END.completed, TURN_END.error], 'precondition: ' + json([f.used.end, f.failed.end]))
  assert.deepEqual([f.used.wakes, f.failed.wakes], [[], []])
})
