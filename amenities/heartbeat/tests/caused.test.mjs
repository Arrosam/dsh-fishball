/**
 * What the heartbeat's own compaction causes is no activity (the user's requirements of 2026-11-22):
 * R1 a compaction the heartbeat starts is no user or agent activity; R2 it does not move the anchor;
 * R3 it neither resets nor extends the count; R4 a real message or event wake still resets
 * everything. A message is CAUSED when it is in the first next-step agent/inbox/spliced directly after
 * the compaction/end of an idle compaction (turn null, no sourceCommandId, the end's compactionId the
 * start's); the turn admitting it is judged as if it were absent; caused ids are forgotten after the
 * next stepped turn; the status survives a restart. The decision table itself runs on the pure fold
 * (turns.test.mjs HB-CAU-DT/BVA/ST 7–9); here the row: the anchor and count with timers, restarts,
 * and the incident flows with the heartbeat's own compactNow and fishball-taskboard's reaction.
 *
 * Observation: maxConsecutive 1, a real turn ends at T, the turn X under test ends at T + interval/2.
 * Real X → the next heartbeat one interval after X; heartbeat X → count 1 = max, silence (watched in
 * steps, support/scenario.mjs QuietScenarioHelper), then a real turn still re-arms.
 */
import assert from 'node:assert/strict'
import { COMPACT, DSH, FIXTURE, HEARTBEAT, SOURCE, TIME, TURN } from './support/constants.mjs'
import { EDGE_MS, HALF_MS, INTERVAL_MS, IncidentScenarioHelper, ONE, QuietScenarioHelper, THRESHOLD, TWO, config, row, show } from './support/scenario.mjs'

/** The incident's maxConsecutive (3 heartbeats, then cooling). */
const INCIDENT_MAX = 3
const INCIDENT = config(INCIDENT_MAX, TIME.intervalSeconds, THRESHOLD)
const MAX_ONE = config(ONE, TIME.intervalSeconds, THRESHOLD)

/** Writes a caused reminder: an idle compaction with no command, then the taskboard's next-step splice. */
async function causeReminder(w, compaction) {
  await w.compactionRecord(compaction)
  await w.inject([SOURCE.taskboard])
}
/** The pending next-step messages from the taskboard. */
const reminders = (w) => w.pending()[DSH.inbox.nextStep].filter((m) => show(m.source) === show(SOURCE.taskboard))

/** Asserts the turn just ended admitted every message in `messages` (same ids, same sources). */
function assertAdmitted(w, messages, label) {
  const events = w.session.snapshotEvents()
  const admitted = events.slice(events.findLastIndex((e) => e.type === DSH.event.turnStart)).filter((e) => e.type === DSH.event.userMessage).map((e) => e.data)
  for (const message of messages) assert.ok(admitted.some((m) => m.id === message.id && show(m.source) === show(message.source)), `${label}: the turn admitted ${message.id}: ${show(admitted.map((m) => m.source))}`)
}

/** Silence at the limit, then the row still works (a real turn re-arms), so a row deaf to the log cannot pass as "a heartbeat turn". */
async function expectCooling(s, label) {
  await s.expectSilent(label)
  await s.expectEnabled(label + ': the row still works, a real turn re-arms')
}

/** A row over a real turn at T with the clock at T + interval/2. */
async function midGap(t, cfg = config(ONE), options) {
  const s = await QuietScenarioHelper.open(t, cfg, options)
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  return s
}

// ================================================================================================
// HB-CAU-ST: R2/R3 between compaction and turn, and restarts.

row('HB-CAU-ST', 1, 'R2: an idle compaction and its caused reminder mid-gap do not move the anchor (fires at T + interval)', async (t) => {
  const s = await midGap(t)
  await causeReminder(s.w)
  await s.expectFire(HALF_MS, 'anchor still the real turn')
})
row('HB-CAU-ST', 2, 'R3: max 2, hb 1, a caused reminder, hb 2\'s own turn admits it → still a heartbeat turn: count 2 = max, then cool', async (t) => {
  const s = await QuietScenarioHelper.open(t, config(TWO), { autoTurn: true })
  await s.w.turn(TURN.real)
  await s.expectFire(INTERVAL_MS, 'hb 1')
  await s.advance(HALF_MS)
  await causeReminder(s.w)
  const pending = reminders(s.w)
  await s.expectFire(HALF_MS, 'hb 2, anchored at hb 1\'s turn end')
  assertAdmitted(s.w, pending, 'hb 2\'s turn')
  await expectCooling(s, 'count 2 = max: cool')
})
row('HB-CAU-ST', 3, 'restart between the caused splice and the admitting turn: still caused (+ heartbeat notice → heartbeat turn)', async (t) => {
  const s = await midGap(t)
  await causeReminder(s.w)
  await s.restart(0, config(ONE))
  const pending = reminders(s.w)
  assert.equal(pending.length, ONE, 'the reminder is still pending after the restart')
  await s.w.turn(TURN.heartbeat)
  assertAdmitted(s.w, pending, 'after the restart')
  await expectCooling(s, 'rebuilt as caused')
})
row('HB-CAU-ST', 4, 'restart after the admitting turn: the rebuilt count treats [caused + heartbeat notice] as a heartbeat turn (at the limit, nothing)', async (t) => {
  const s = await midGap(t)
  await causeReminder(s.w)
  await s.w.turn(TURN.heartbeat)
  await s.restart(HALF_MS, config(ONE))
  // Real would anchor at that turn's end: a heartbeat half an interval after the restart.
  await expectCooling(s, 'rebuilt count 1 = max')
})
// D4 (2026-12-08): another plugin's notice makes a turn real only with a tool call, so the admitting turn calls one.
row('HB-CAU-ST', 5, 'restart before the admitting turn, reminder after /compact (sourceCommandId): still work → the admitting turn (with a tool call) is real', async (t) => {
  const s = await midGap(t)
  await causeReminder(s.w, { sourceCommandId: FIXTURE.commandId })
  await s.restart(0, config(ONE))
  await s.w.turn(TURN.heartbeat, { toolCall: FIXTURE.toolName })
  await s.expectFire(INTERVAL_MS, '/compact after the restart: a real turn resets count and anchor')
})

// ================================================================================================
// HB-CAU-INT: the incident, with the heartbeat's own compactNow and the taskboard's reaction.

/** Runs the incident up to the injected reminder: real turn, `max` heartbeats, the cooling compaction, the reminder pending directly after it. */
async function upToReminder(s, max = INCIDENT_MAX) {
  await s.w.turn(TURN.real)
  for (let n = 1; n <= max; n++) await s.expectFire(INTERVAL_MS, 'heartbeat ' + n)
  await s.expectCompactions(ONE, 'the cooling compaction')
  assert.ok(await s.lab.until(() => reminders(s.w).length === ONE), 'the taskboard\'s reminder is pending')
  const events = s.w.session.snapshotEvents()
  const end = events.findLastIndex((e) => e.type === COMPACT.event.end)
  assert.equal(events[end + 1]?.type, DSH.event.inboxSpliced, 'the splice follows the compaction/end directly: ' + show(events.slice(end).map((e) => e.type)))
  assert.equal(events[end + 1].data.target, DSH.inbox.nextStep, 'into next-step')
  assert.deepEqual([events[end].data.turn, events[end].data.sourceCommandId], [null, undefined], 'an idle compaction with no command')
  return reminders(s.w)
}
/** After a real turn reset: exactly `INCIDENT_MAX` heartbeats one interval apart, then cooling. */
async function expectFullRun(s, label) {
  for (let n = 1; n <= INCIDENT_MAX; n++) await s.expectFire(INTERVAL_MS, `${label}: heartbeat ${n} of ${INCIDENT_MAX}`)
  await s.expectSilent(label + ': the limit again')
}

row('HB-CAU-INT', 1, 'incident: 3 heartbeats, cooling compaction, taskboard reminder injected; no activity until a meow-memory dream admits it → real turn, 3 more heartbeats', async (t) => {
  const s = await IncidentScenarioHelper.open(t, INCIDENT)
  const pending = await upToReminder(s)
  await s.expectSilent('R1-R3: the compaction and its reminder start nothing')
  await s.w.turn(TURN.meowDream)
  assertAdmitted(s.w, pending, 'the dream turn')
  await expectFullRun(s, 'the dream turn is real')
})
row('HB-CAU-INT', 2, 'incident with a restart before the dream turn: the rebuilt count is at the limit, the reminder pending; the dream turn is real → 3 more heartbeats', async (t) => {
  const s = await IncidentScenarioHelper.open(t, INCIDENT)
  await upToReminder(s)
  await s.restart(HALF_MS, INCIDENT)
  const pending = reminders(s.w)
  assert.equal(pending.length, ONE, 'the reminder is still pending')
  await s.expectSilent('still cooling after the restart')
  await s.expectCompactions(0, 'no second compaction for the same cooling')
  await s.w.turn(TURN.meowDream)
  assertAdmitted(s.w, pending, 'the dream turn')
  await expectFullRun(s, 'the dream turn is real')
})
row('HB-CAU-INT', 5, 'max 1: after the limit\'s compaction, [caused reminder + heartbeat notice] is a heartbeat turn: still cooling, no second compaction', async (t) => {
  const s = await IncidentScenarioHelper.open(t, MAX_ONE)
  await upToReminder(s, ONE)
  await s.w.turn(TURN.heartbeat)
  await s.expectSilent('the caused reminder made nothing real')
  await s.expectCompactions(ONE, 'the same cooling')
  await s.expectEnabled('the row still works, a real turn re-arms')
})
row('HB-CAU-INT', 6, 'max 1: a late timer dropped (count 0) cools and compacts; [caused reminder + heartbeat notice] then counts 1 = max → nothing', async (t) => {
  const s = await IncidentScenarioHelper.open(t, MAX_ONE)
  await s.w.turn(TURN.real)
  // One tick, not the incident's quiet steps: the timer must not fire before the jump.
  await s.lab.tick(INTERVAL_MS - EDGE_MS)
  await s.lab.jump(HEARTBEAT.lateToleranceMs + 2 * EDGE_MS)
  assert.deepEqual(s.w.notices, [], 'the late heartbeat was dropped')
  await s.expectCompactions(ONE, 'the cooling compaction')
  assert.ok(await s.lab.until(() => reminders(s.w).length === ONE), 'the reminder is pending')
  await s.w.turn(TURN.heartbeat)
  await expectCooling(s, 'a heartbeat turn: limit 1 reached')
})
row('HB-CAU-INT', 7, 'a reminder the taskboard splices into next-turn after the heartbeat\'s compaction is work: [it + heartbeat notice] with a tool call is real (D4)', async (t) => {
  const s = new IncidentScenarioHelper(t, { target: DSH.inbox.nextTurn })
  await s.open(MAX_ONE)
  await s.w.turn(TURN.real)
  await s.expectFire(INTERVAL_MS, 'heartbeat 1 of 1')
  await s.expectCompactions(ONE, 'the cooling compaction')
  assert.ok(await s.lab.until(() => s.w.pending()[DSH.inbox.nextTurn].length === ONE), 'the reminder is pending in next-turn')
  await s.w.turn(TURN.heartbeat, { toolCall: FIXTURE.toolName })
  await s.expectFire(INTERVAL_MS, 'a real turn re-arms')
})