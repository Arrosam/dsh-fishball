// Wake delivery (C §5; PW, the owner, 2026-12-05): standing work wakes after every completed turn, one notice per stop
// naming every eligible task; held and dropped stops. The wake idle trigger (the owner, 2026-12-10): a stop is evaluated
// when Fishball is idle after its LATEST turn, with no separate board delay (over a real host:
// wake-idle); a turn start withdraws it.
import assert from 'node:assert/strict'
import { PLUGIN_ID, SESSION_STATE, STATUS, TOOL, TURN_END, WAKE_ENTRY } from './system/constants.mjs'
import { assertWakes, inProgressUnattached, row, sessionOf, unlockedBlocked } from './system/cases.mjs'
import { assertStepEntry, staff, startedTask } from './system/procedures.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-wake')

// PW R1–R3 (the owner's bug report of 2026-12-05): the turn that only handled a board wake is a stop too; TBP3 §0: a
// started procedure task's unstaffed step (v4: in_progress with no session) wakes as its own entry until its session runs.
row(world, 'TBW-ST-01', 'notice-run turns', '(updated, §0, v4) an unattended in_progress task, an unlocked blocked task and a started procedure task whose next step is open with no session (in_progress): the owner turn wakes Fishball with one notice naming all three (each with its entry, the step\'s own); (updated, FIX-WAKELOOP) the board-started turn that only took that wake and changed none of them is an ineffective answer: they back off, so no second wake follows it; once that step has a running session and Fishball handled the other two, the next stop names the other two only', async (tb) => {
  const prog = await inProgressUnattached(tb, 'chain')
  const blocked = await unlockedBlocked(tb, 'chain blocked')
  const gate = { id: await startedTask(tb, 'chain step', [['A'], ['B']]) }
  gate.task = await tb.task(gate.id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreBudget', { turns: 1 })
  await tb.ownerTurn()
  await tb.wakesUntil(prog, mark, 1)
  await tb.quiet()
  const [prior, title] = [await tb.task(prog), (await tb.task(blocked)).title]
  const batches = await tb.wakeBatches(mark)
  const naming = (id) => batches.filter((batch) => batch.text.includes(id))
  const wakes = naming(prog)
  // (updated, FIX-WAKELOOP) two stops (the owner's turn and the board-started one) but one wake: the second stop judged
  // the admitted wake ineffective and the three back off (docs/design/wake-loop-guard).
  assert.deepEqual([(await tb.call('turnEnds', { sessionId: tb.manager })).length - ends, wakes.map((n) => n.startedTurn)], [2, [true]], 'two stops, one wake: ' + json(wakes.map((n) => n.text)))
  for (const n of wakes) {
    assert.ok(n.pluginId === PLUGIN_ID && n.text.includes(WAKE_ENTRY.head(prog, prior.title, STATUS.inProgress)) && WAKE_ENTRY.unattended(WAKE_ENTRY.ofTask(n.text, prog).flat().join('\n')), n.text)
    assert.ok(n.text.includes(WAKE_ENTRY.head(blocked, title, STATUS.blocked)), n.text)
    assertStepEntry(n, gate.task, 'B')
  }
  assert.deepEqual(naming(gate.id), wakes, 'the gate wakes with the same notice, no second')
  const { s } = await staff(tb, gate.id, 'B', { running: true })
  await tb.taskWhen(gate.id, (t) => t.status === STATUS.inProgress && sessionOf(t, s)?.state === SESSION_STATE.running, 'the next step runs')
  // (updated, FIX-WAKELOOP) Fishball handles the other two (their notes edited), which ends their backoff.
  for (const id of [prog, blocked]) await tb.ok(TOOL.update, { id, note: 'fbtest handled chain' })
  await tb.quiet()
  const later = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, prog, later, 1)
  assert.deepEqual((await tb.wakesOf(gate.id, later)).map((n) => n.text), [], 'a staffed running step no longer wakes')
})
// PW R2 d (the lead, 2026-12-05): a manager turn's start drops a held, not yet used stop.
row(world, 'TBW-ST-06', 'error turn is no stop', '(updated, wake idle trigger: a completed turn\'s stop is no longer held for a gap, so a turn can only withdraw it while its evaluation is in flight: R3-P2-stop) an unattended in_progress task: after a wake, a turn that ends in error is no stop: no wake once Fishball is idle after it; the next completed owner turn wakes once', async (tb) => {
  const id = await inProgressUnattached(tb, 'dropped stop')
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 1)
  mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.failedTurn()
  assert.deepEqual((await tb.call('turnEnds', { sessionId: tb.manager })).slice(ends).map((e) => e.kind), [TURN_END.error])
  await tb.quiet()
  await assertWakes(tb, id, mark, 0)
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 1)
})
// A failed turn produces no follow-up and cannot revoke an already published one.
row(world, 'R3-P2-stop', 'pending follow-up', 'A publishes without waiting for inventory; failed B adds nothing; completed C replaces A before admission', async (tb) => {
  const id = await inProgressUnattached(tb, 'superseded stop')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreListHold', { value: true })
  try {
    await tb.turnNow()
    await assertWakes(tb, id, mark, 1)
    await tb.failedTurn()
    assert.deepEqual((await tb.call('turnEnds', { sessionId: tb.manager })).slice(ends).map((e) => e.kind), [TURN_END.completed, TURN_END.error])
  } finally { await tb.call('coreListHold', { value: false }) }
  await tb.quiet()
  await assertWakes(tb, id, mark, 1)
  const [first] = await tb.wakesOf(id, mark)
  const afterB = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, id, afterB, 1)
  const [latest] = await tb.wakesOf(id, afterB)
  const input = await tb.boardInput()
  assert.ok(input.keys.includes(latest.dedupeKey) && !input.keys.includes(first.dedupeKey))
  assert.equal(WAKE_ENTRY.ofTask(input.text, id).length, 1)
})
