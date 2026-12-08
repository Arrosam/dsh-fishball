// Wake delivery (C §5; PW, the owner, 2026-12-05): standing work wakes after every completed turn, WAKE_GAP_MS apart
// (boundaries: wake-persist), one notice per stop naming every eligible task; held and dropped stops.
import assert from 'node:assert/strict'
import { PLUGIN_ID, SESSION_STATE, STATUS, TURN_END, WAKE_ENTRY, WAKE_GAP_MS } from './system/constants.mjs'
import { assertWakes, inProgressUnattached, row, sessionOf, unlockedBlocked } from './system/cases.mjs'
import { assertStepEntry, staff, startedTask } from './system/procedures.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-wake')

// PW R1–R3 (the owner's bug report of 2026-12-05): the turn that only handled a board wake is a stop too; TBP3 §0: a
// started procedure task's unstaffed step (v4: in_progress with no session) wakes as its own entry until its session runs.
row(world, 'TBW-ST-01', 'notice-run turns', '(updated, §0, v4) an unattended in_progress task, an unlocked blocked task and a started procedure task whose next step is open with no session (in_progress): the owner turn wakes Fishball with one notice naming all three (each with its entry, the step\'s own); the board-started turn that only handled that wake ends inside the gap, so the board wakes again at the gap with a new key and the same three entries; no third wake without another stop; once that step has a running session, the next stop names the other two only', async (tb) => {
  const prog = await inProgressUnattached(tb, 'chain')
  const blocked = await unlockedBlocked(tb, 'chain blocked')
  const gate = { id: await startedTask(tb, 'chain step', [['A'], ['B']]) }
  gate.task = await tb.task(gate.id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreBudget', { turns: 1 })
  await tb.ownerTurn()
  await tb.wakesUntil(prog, mark, 2)
  await tb.quiet()
  const [prior, title] = [await tb.task(prog), (await tb.task(blocked)).title]
  const wakes = await tb.wakesOf(prog, mark)
  assert.deepEqual([(await tb.call('turnEnds', { sessionId: tb.manager })).length - ends, wakes.map((n) => n.startedTurn)], [2, [true, false]], 'two stops, one wake each: ' + json(wakes.map((n) => n.text)))
  assert.ok(wakes[1].dedupeKey !== wakes[0].dedupeKey && wakes[1].at - wakes[0].at >= WAKE_GAP_MS, 'a new key, the gap apart')
  for (const n of wakes) {
    assert.ok(n.pluginId === PLUGIN_ID && n.text.includes(WAKE_ENTRY.head(prog, prior.title, STATUS.inProgress)) && WAKE_ENTRY.unattended(WAKE_ENTRY.ofTask(n.text, prog).flat().join('\n')), n.text)
    assert.ok(n.text.includes(WAKE_ENTRY.head(blocked, title, STATUS.blocked)), n.text)
    assertStepEntry(n, gate.task, 'B')
  }
  assert.deepEqual(await tb.wakesOf(gate.id, mark), wakes, 'the gate wakes with the same notices, no third')
  const { s } = await staff(tb, gate.id, 'B', { running: true })
  await tb.taskWhen(gate.id, (t) => t.status === STATUS.inProgress && sessionOf(t, s)?.state === SESSION_STATE.running, 'the next step runs')
  await tb.quiet()
  const later = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, prog, later, 1)
  assert.deepEqual((await tb.wakesOf(gate.id, later)).map((n) => n.text), [], 'a staffed running step no longer wakes')
})
// PW R2 d (the lead, 2026-12-05): a manager turn's start drops a held, not yet used stop.
row(world, 'TBW-ST-06', 'new turn drops a held stop', 'an unattended in_progress task: right after a wake, a completed owner turn inside the gap holds its stop; another turn starts inside the gap and ends in error: no wake at the gap end; the next completed owner turn wakes once', async (tb) => {
  const id = await inProgressUnattached(tb, 'dropped stop')
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  const [first] = await assertWakes(tb, id, mark, 1)
  mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.turnNow()
  await tb.failedTurn()
  assert.ok(Date.now() - first.at < WAKE_GAP_MS, 'precondition: inside the gap')
  assert.deepEqual((await tb.call('turnEnds', { sessionId: tb.manager })).slice(ends).map((e) => e.kind), [TURN_END.completed, TURN_END.error])
  await tb.wakeGap()
  await tb.quiet()
  await assertWakes(tb, id, mark, 0)
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 1)
})
// R3 P2 (2026-12-06): a stop still evaluating (slow inventory read) is superseded by the next turn's start like a held one.
row(world, 'R3-P2-stop', 'superseded delayed stop', 'an unattended in_progress task, the gap elapsed: turn A completes while its stop\'s inventory read (sessions_list) is held; turn B then starts and ends in error; the held read let go: no wake; the next completed owner turn (C) wakes once', async (tb) => {
  const id = await inProgressUnattached(tb, 'superseded stop')
  await tb.quiet()
  await tb.wakeGap()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreListHold', { value: true })
  try {
    await tb.turnNow()
    assert.ok(await tb.call('coreListHeld') > 0, 'precondition: turn A\'s stop waits on a held read')
    await tb.failedTurn()
    assert.deepEqual((await tb.call('turnEnds', { sessionId: tb.manager })).slice(ends).map((e) => e.kind), [TURN_END.completed, TURN_END.error])
  } finally { await tb.call('coreListHold', { value: false }) }
  await tb.quiet()
  await assertWakes(tb, id, mark, 0)
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 1)
})