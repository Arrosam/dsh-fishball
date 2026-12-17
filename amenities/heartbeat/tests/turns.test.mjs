/**
 * Turn classification and replay. The decision tables (which turn is real, heartbeat or neutral; which
 * pending message the heartbeat's own compaction caused) run against the pure fold of src/turns.js
 * (`foldTurn(state, event)` over `initialTurns()`) with event sequences a real dsh-session Session
 * records (world.mjs SessionLog). One mixed-source case and the restart reconstruction run on the
 * real row (index.js on a Loader, fake clock): the fold's verdicts reach the timer, and the count and
 * anchor are rebuilt from a persisted log.
 *
 * Oracles of the fold: after the turn X under test, `consecutive` is the heartbeat count and
 * `lastEnd` the anchor. Real X → count 0, anchored at X's end; heartbeat X → count + 1, anchored at
 * X's end; neutral X (no step) → both unchanged; warm X (D4 of the wake prompt optimization, the lead 2026-12-08:
 * another plugin's notice, no work message, no tool call, no heartbeat notice) → count unchanged, anchored at X's end.
 * Since D4 a turn of other plugins' notices counts as real only when it made a tool call ('tool/call'), so the
 * HB-CAU rows let X make one: a caused message is as if absent (X a heartbeat turn), an uncaused notice makes it real.
 */
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { COMPACT, DSH, FIXTURE, HEARTBEAT, SOURCE, TURN } from './support/constants.mjs'
import { EDGE_MS, HALF_MS, HeartbeatScenarioHelper, INTERVAL_MS, ONE, QuietScenarioHelper, ROOMY, TWO, config, row, show } from './support/scenario.mjs'
import { openLog } from './support/world.mjs'

const ID = Object.freeze({ d4: 'HB-D4-DT-01', d4Live: 'HB-D4-ST-01', dt: 'HB-DT-01', cauDt: 'HB-CAU-DT', cauBva: 'HB-CAU-BVA', cauSt: 'HB-CAU-ST', bva04: 'HB-BVA-04', bva07: 'HB-BVA-07', st02: 'HB-ST-02' })
const OUTCOME = Object.freeze({ real: 'real', heartbeat: 'heartbeat', neutral: 'neutral', warm: 'warm' })
const TOOL_CALL = FIXTURE.toolName

/** The fold over every record of `log` so far. */
async function folded(log) {
  const { initialTurns, foldTurn } = await importBound(HEARTBEAT.module.turns)
  return log.events().reduce(foldTurn, initialTurns())
}

/**
 * Runs `before(log)`, then the turn X (`sources`, `reason`), and asserts the fold's verdict on X
 * against the state just before it.
 */
async function assertVerdict(t, { before, sources, reason, toolCall, outcome, label }) {
  const log = await openLog(t)
  await before(log)
  const prior = await folded(log)
  const end = log.turn(sources, reason, { toolCall })
  const state = await folded(log)
  const expected = { real: [0, end.seq], heartbeat: [prior.consecutive + 1, end.seq], neutral: [prior.consecutive, prior.lastEnd?.seq], warm: [prior.consecutive, end.seq] }[outcome]
  assert.deepEqual([state.consecutive, state.lastEnd?.seq], expected, `${label} → ${outcome}: [count, anchor seq] was ${show([prior.consecutive, prior.lastEnd?.seq])}`)
}

/** How the message X claims became pending (each writes to the log); caused.test.mjs runs the flows on the row. */
const PENDING = Object.freeze({
  /** Caused: an idle compaction with no command, then the taskboard's next-step splice. */
  caused: (log) => { log.compaction(); log.inject([SOURCE.taskboard]) },
  /** Caused: two messages in the one splice directly after the compaction/end. */
  causedPair: (log) => { log.compaction(); log.inject([SOURCE.taskboard, SOURCE.otherPlugin]) },
  /** The first splice caused, a second consecutive splice not. */
  secondSplice: (log) => { PENDING.caused(log); log.inject([SOURCE.otherPlugin]) },
  /** Not caused: the compaction/end carries another compactionId than the idle start. */
  endMismatch: (log) => { log.compaction({ endCompactionId: COMPACT.idPrefix + FIXTURE.otherCompactionId }); log.inject([SOURCE.taskboard]) },
  /** Not caused: the user's message, injected right after the compaction/end. */
  userSourced: (log) => { log.compaction(); log.inject([SOURCE.user]) },
  /** Not caused: another event (a plugin record) between the compaction/end and the splice. */
  afterEvent: (log) => { log.compaction(); log.record(); log.inject([SOURCE.taskboard]) },
})

// ================================================================================================
// HB-DT-01: turn classification (heartbeat notice × work message × step entered × context-only
// sources × end reason), after [real, heartbeat] (count 1). HB-EP-05: core's event batches.

for (const d of [
  { part: 1, label: 'heartbeat notice, no user message', sources: TURN.heartbeat, outcome: OUTCOME.heartbeat },
  { part: 2, label: 'heartbeat notice and the user\'s message', sources: TURN.mixed, outcome: OUTCOME.real },
  { part: 4, label: 'a step with neither message', sources: TURN.stepOnly, outcome: OUTCOME.real },
  // Updated by D4 (2026-12-08): was real; another plugin's notice without a tool call no longer resets the count.
  { part: 7, label: 'heartbeat notice plus another plugin\'s notice, no tool call', sources: TURN.heartbeatAndOther, outcome: OUTCOME.heartbeat },
  { part: 8, label: 'no step entered (empty turn)', sources: TURN.empty, outcome: OUTCOME.neutral },
  { part: 11, label: 'heartbeat notice, turn aborted', sources: TURN.heartbeat, reason: DSH.endReason.aborted, outcome: OUTCOME.heartbeat },
  { part: 16, label: 'heartbeat notice plus a fishball-event batch', sources: TURN.heartbeatAndEvent, outcome: OUTCOME.real },
  { part: 17, label: 'heartbeat notice plus a schedule reminder', sources: TURN.heartbeatAndSchedule, outcome: OUTCOME.real },
  { part: 18, label: 'heartbeat notice between runtime-context and time-context messages', sources: TURN.heartbeatAndContexts, outcome: OUTCOME.heartbeat },
  { part: 19, label: 'a fishball-event batch alone (HB-EP-05)', sources: TURN.fishballEvent, outcome: OUTCOME.real },
]) {
  row(ID.dt, d.part, `${d.label} → ${d.outcome} turn`, (t) => assertVerdict(t, { ...d, before: (log) => { log.turn(TURN.real); log.turn(TURN.heartbeat) } }))
}
// ================================================================================================
// HB-D4-DT-01: D4 (the lead, 2026-12-08), after [real, heartbeat] (count 1): other plugins' notices (task board wake,
// undecided-request reminder) × heartbeat notice × work message × tool call.

for (const d of [
  { part: 1, label: 'a task board wake alone, no tool call', sources: TURN.boardWake, outcome: OUTCOME.warm },
  { part: 2, label: 'an undecided-request reminder alone, no tool call', sources: TURN.reminderOnly, outcome: OUTCOME.warm },
  { part: 3, label: 'a board wake and a reminder, no tool call', sources: TURN.boardAndReminder, outcome: OUTCOME.warm },
  { part: 4, label: 'a board wake between context messages, no tool call', sources: TURN.boardAndContexts, outcome: OUTCOME.warm },
  { part: 5, label: 'a board wake with a heartbeat notice, no tool call', sources: TURN.heartbeatAndBoard, outcome: OUTCOME.heartbeat },
  { part: 6, label: 'a board wake with a tool call', sources: TURN.boardWake, toolCall: TOOL_CALL, outcome: OUTCOME.real },
  { part: 7, label: 'a reminder with a tool call', sources: TURN.reminderOnly, toolCall: TOOL_CALL, outcome: OUTCOME.real },
  { part: 8, label: 'a board wake with a heartbeat notice and a tool call', sources: TURN.heartbeatAndBoard, toolCall: TOOL_CALL, outcome: OUTCOME.real },
  { part: 9, label: 'a board wake with the user\'s message', sources: TURN.boardAndUser, outcome: OUTCOME.real },
  { part: 10, label: 'a board wake with a fishball-event batch', sources: TURN.boardAndEvent, outcome: OUTCOME.real },
  { part: 11, label: 'a reminder with a schedule reminder', sources: TURN.reminderAndSchedule, outcome: OUTCOME.real },
  { part: 12, label: 'a heartbeat notice alone with a historical tool call (heartbeat_focus)', sources: TURN.heartbeat, toolCall: HEARTBEAT.tool, outcome: OUTCOME.heartbeat },
  { part: 13, label: 'a board wake alone, no tool call, turn aborted', sources: TURN.boardWake, reason: DSH.endReason.aborted, outcome: OUTCOME.warm },
]) {
  row(ID.d4, d.part, `${d.label} → ${d.outcome === OUTCOME.warm ? 'count unchanged, anchored at its end' : d.outcome + ' turn'}`, (t) => assertVerdict(t, { ...d, before: (log) => { log.turn(TURN.real); log.turn(TURN.heartbeat) } }))
}
// On the row (max 1): a wake-only turn at the limit keeps cooling; with a tool call it re-arms.
row(ID.d4Live, 1, 'on the row, max 1: real, its heartbeat turn (count 1 = max), then a board wake with no tool call → still silent; the same with a tool call → a heartbeat one interval later', async (t) => {
  // Silence watched in steps (QuietScenarioHelper): one long tick would drop a due heartbeat as late.
  const s = await QuietScenarioHelper.open(t, config(ONE), { autoTurn: true })
  await s.w.turn(TURN.real)
  await s.expectFire(INTERVAL_MS, 'hb 1 of 1')
  await s.w.turn(TURN.boardWake)
  await s.expectSilent('a wake-only turn does not reset the count')
  await s.w.turn(TURN.boardWake, { toolCall: TOOL_CALL })
  await s.expectFire(INTERVAL_MS, 'a wake turn that called a tool is real')
})
row(ID.d4Live, 2, 'on the row: a board wake with no tool call half an interval after a real turn moves the anchor (it warmed the cache): the heartbeat fires one interval after it', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  await s.w.turn(TURN.boardWake)
  await s.expectFire(INTERVAL_MS, 'anchored at the wake turn')
})

row(ID.dt, 20, 'events core holds but has not delivered (a plugin record, no turn) change neither count nor anchor (HB-EP-05)', async (t) => {
  const log = await openLog(t)
  log.turn(TURN.real)
  log.turn(TURN.heartbeat)
  const prior = await folded(log)
  log.record()
  const state = await folded(log)
  assert.deepEqual([state.consecutive, state.lastEnd], [prior.consecutive, prior.lastEnd])
})

// The one real-session case: the fold's verdict reaches the row's timer.
row(ID.dt, 'live', 'on the row: [heartbeat notice + the user\'s message] half an interval after a real turn resets count and anchor (max 1)', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ONE))
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  await s.w.turn(TURN.mixed)
  await s.expectFire(INTERVAL_MS, 'anchored at the mixed turn')
})
row(ID.dt, 13, 'on the row: an empty turn after the anchor is overdue re-arms nothing', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  await s.w.turn(TURN.real)
  await s.expectFire(INTERVAL_MS, 'the gap\'s heartbeat (no turn follows it)')
  await s.advance(HALF_MS)
  await s.w.turn(TURN.empty)
  await s.expectSilent('anchor still the real turn: overdue')
})

// ================================================================================================
// HB-CAU-DT / HB-CAU-BVA: is the message X claims caused by the heartbeat's own compaction? After a
// real turn, X admits it with the heartbeat notice (or with work): caused → as if absent.

for (const d of [
  { id: ID.cauDt, part: 3, pending: 'caused', sources: TURN.mixed, outcome: OUTCOME.real },
  { id: ID.cauDt, part: 4, pending: 'caused', sources: TURN.heartbeatAndEvent, outcome: OUTCOME.real },
  { id: ID.cauDt, part: 8, pending: 'userSourced', sources: TURN.heartbeat, outcome: OUTCOME.real },
  { id: ID.cauBva, part: 1, pending: 'secondSplice', sources: TURN.heartbeat, outcome: OUTCOME.real },
  { id: ID.cauBva, part: 3, pending: 'afterEvent', sources: TURN.heartbeat, outcome: OUTCOME.real },
  { id: ID.cauBva, part: 4, pending: 'causedPair', sources: TURN.heartbeat, outcome: OUTCOME.heartbeat },
  { id: ID.cauBva, part: 5, pending: 'endMismatch', sources: TURN.heartbeat, outcome: OUTCOME.real },
]) {
  const label = `pending ${d.pending}, admitted with [${d.sources.map((s) => s.pluginId ?? s.kind)}] and a tool call`
  row(d.id, d.part, `${label} → ${d.outcome} turn`, (t) => assertVerdict(t, { ...d, label, toolCall: TOOL_CALL, before: (log) => { log.turn(TURN.real); PENDING[d.pending](log) } }))
}

// HB-CAU-ST: what is caused across turns.
row(ID.cauSt, 7, 'a compaction inside a turn causes nothing: the reminder after it is work in the next turn (which calls a tool, D4)', (t) => assertVerdict(t, {
  label: 'reminder after an in-turn compaction', sources: TURN.heartbeat, toolCall: TOOL_CALL, outcome: OUTCOME.real,
  before: (log) => {
    log.turn(TURN.real)
    const end = log.begin(TURN.heartbeat)
    log.compaction({ inTurn: true })
    log.inject([SOURCE.taskboard])
    end()
  },
}))
row(ID.cauSt, 8, 'caused ids are forgotten after the stepped turn that admitted them: the same message spliced again is work (the turn calls a tool, D4)', (t) => assertVerdict(t, {
  label: 'the caused reminder again', sources: TURN.heartbeat, toolCall: TOOL_CALL, outcome: OUTCOME.real,
  before: (log) => {
    log.turn(TURN.real)
    PENDING.caused(log)
    const reminders = log.pending()[DSH.inbox.nextStep]
    log.turn(TURN.heartbeat)
    log.splice(reminders)
  },
}))
row(ID.cauSt, 9, 'a turn that entered no step forgets nothing: after an empty turn the caused reminder is still as if absent (even with a tool call)', (t) => assertVerdict(t, {
  label: 'caused, an empty turn between', sources: TURN.heartbeat, toolCall: TOOL_CALL, outcome: OUTCOME.heartbeat,
  before: (log) => {
    log.turn(TURN.real)
    PENDING.caused(log)
    log.turn(TURN.empty)
    assert.equal(log.pending()[DSH.inbox.nextStep].length, ONE, 'the empty turn claimed nothing')
  },
}))

// ================================================================================================
// HB-BVA-04 / HB-BVA-07 / HB-ST-02: restart reconstruction from the persisted log.

for (const p of [
  { part: 2, label: 'interval - 1 ms', elapsed: INTERVAL_MS - EDGE_MS, firesAfter: EDGE_MS },
  { part: 3, label: 'exactly interval (remaining 0: overdue)', elapsed: INTERVAL_MS },
]) {
  row(ID.bva04, p.part, `restart ${p.label} after the last turn end: ${p.firesAfter ? 'fires for the remaining time' : 'nothing until the next turn ends'}`, async (t) => {
    const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
    await s.w.turn(TURN.real)
    await s.restart(p.elapsed, config(ROOMY))
    assert.deepEqual(s.previous.notices, [], 'the closed world sent nothing after disposal')
    if (p.firesAfter) return void await s.expectFire(p.firesAfter, 'remaining time')
    await s.expectSilent('overdue: the cache is presumed cold')
    await s.expectEnabled('the next turn re-arms')
  })
}
row(ID.bva07, 2, 'restart with the clock set back half an interval behind the last turn end: fires exactly one interval after arming', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  await s.w.turn(TURN.real)
  await s.restart(-HALF_MS, config(ROOMY))
  await s.expectFire(INTERVAL_MS, 'capped at the interval')
})
for (const h of [
  { part: 1, label: 'real, heartbeat', turns: [TURN.real, TURN.heartbeat], fires: true },
  { part: 4, label: 'real, heartbeat, heartbeat, empty', turns: [TURN.real, TURN.heartbeat, TURN.heartbeat, TURN.empty], fires: false },
]) {
  row(ID.st02, h.part, `restart inside the interval after ${h.label} (max 2): ${h.fires ? 'one more heartbeat' : 'nothing (count at the limit)'}`, async (t) => {
    const s = await HeartbeatScenarioHelper.open(t, config(TWO))
    for (const sources of h.turns) await s.w.turn(sources)
    await s.restart(HALF_MS, config(TWO))
    if (h.fires) return void await s.expectFire(HALF_MS, 'rebuilt count below the limit')
    await s.expectSilent('rebuilt count is at the limit')
    await s.expectEnabled('a real turn resets the rebuilt count')
  })
}
row(ID.st02, 6, 'restart onto a log whose last turn is still open arms nothing until that turn ends', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  await s.w.turn(TURN.real)
  await s.w.beginTurn(TURN.real)
  await s.restart(HALF_MS, config(ROOMY))
  await s.expectSilent('a turn is open')
  await s.w.closeOpenTurn()
  await s.expectFire(INTERVAL_MS, 'armed at the turn end')
})
row(ID.st02, 7, 'X2 create after the row loaded (resume): the count and anchor are rebuilt when the manager comes up', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(TWO))
  await s.w.turn(TURN.real)
  await s.w.turn(TURN.heartbeat)
  await s.restart(0, config(TWO), { managerLive: false })
  assert.equal(s.w.tool(), undefined, 'no manager yet: no tool')
  await s.advance(HALF_MS)
  await s.w.startManager()
  assert.equal(s.w.tool(), undefined, 'no legacy tool on delayed manager arrival')
  await s.expectFire(HALF_MS, 'remaining time from the rebuilt anchor')
})
row(ID.st02, 8, 'a config reload inside the interval re-arms the same gap with the same key', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  const reference = s.w
  await reference.turn(TURN.real)
  await s.advance(HALF_MS)
  // A second process over the same log and home, its row applied mid-gap: the same gap.
  const reloaded = await s.open(config(ROOMY + 1), { seedFrom: reference.snapshot() })
  await reloaded.configure(config(ROOMY))
  await s.advance(HALF_MS)
  assert.equal(reference.notices.length, ONE, 'the reference fired once')
  assert.equal(reloaded.notices.length, ONE, 'the reloaded row fired once, at the same moment')
  assert.equal(reloaded.notices[0].key, reference.notices[0].key, 'same gap → same key')
})
