// System wake delivery (C §5; PW: the owner's persistent-wake decision of 2026-12-05): a standing condition wakes again
// after every completed Fishball turn, at least WAKE_GAP_MS after the previous wake (tb.ownerTurn waits out the gap; its
// boundaries are scheduler rows in wake-persist.test.mjs): one notice per stop, the notice-run chain, held and dropped
// stops. Which tasks are eligible (pause, sessions, statuses, todo, folders) is wake-eligibility.test.mjs, its own world
// so the two files' 30 s gaps run side by side. Selective v2 Todo version and merged-stop coverage lives in
// acceptance-task-flow.test.mjs.
import assert from 'node:assert/strict'
import { DSH, FIXTURE, NTW, PLUGIN_ID, SESSION_STATE, STATUS, TARGET, TURN_END, WAKE_ENTRY, WAKE_GAP_MS, WAKE_TEXT } from './system/constants.mjs'
import { assertWakes, inProgressUnattached, inputs, row, sessionOf, unlockedBlocked, worker } from './system/cases.mjs'
import { assertGateEntry, gatedTask, staff } from './system/procedures.mjs'
import { failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-wake')
const entryCount = (text, taskId) => String(text).split(taskId).length - 1


// Updated, NTW: the todo task created beside the in_progress ones is no longer woken (was: woken with the todo text).
// TBW-UC-01 same evaluation (two tasks eligible at one stop share one notice) is the second in_progress task here.
// TBW-ST-01 uncapped (a wake at every distinct ordinary stop) is TBW-ST-06 and R3-P2-stop: each wakes at two owner stops.
row(world, 'TBW-UC-01', 'one notice', '(updated, NTW) a todo task and two in_progress tasks with no attachment created while Fishball is idle: one wake notice names both in_progress tasks, one entry each with the fixed text (in_progress with no attachment) and the entry head, no percent; no wake names the todo one', async (tb) => {
  const todo = await tb.addOne(FIXTURE.title('wake todo'))
  const pair = [await inProgressUnattached(tb, 'pair a'), await inProgressUnattached(tb, 'pair b')]
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const notices = await tb.wakes(mark)
  for (const n of notices) assert.equal(n.pluginId, PLUGIN_ID)
  const both = notices.filter((n) => pair.every((id) => n.text.includes(id)))
  assert.equal(both.length, 1, 'one notice with both: ' + json(notices.map((n) => n.text)))
  const [text] = [both[0].text]
  await inputs(pair.map((id) => [id]), async (id) => {
    assert.equal(entryCount(text, id), 1, 'one entry: ' + text)
    // V3: the entry reads "- Task <id> "<title>" (<status>):" with no percent anywhere.
    assert.ok(text.includes(WAKE_ENTRY.head(id, (await tb.task(id)).title, STATUS.inProgress)), 'the entry head: ' + text)
  })
  assert.ok(text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'in_progress with no attachment: ' + text)
  assert.ok(!text.includes(WAKE_ENTRY.percent), 'no percent: ' + text)
  assert.deepEqual(notices.filter((n) => n.text.includes(todo)).map((n) => n.text), [], 'NTW: no wake names the todo task')
})
// PW R1 a b, R2, R3 (the owner's bug report of 2026-12-05): the turn that only handled a board wake is a stop too. Three
// causes share the two stops and their gaps: unattended in_progress work, an unlocked block and (TBP3 §2.6, Q1; merged
// TBPF-ST-11 and TBPF-ST-15) a procedure step gate, which stops waking once its step's session runs.
row(world, 'TBW-ST-01', 'notice-run turns', '(updated, PW: the reported bug; with TBPF-ST-11, ST-15) an unattended in_progress task, an unlocked blocked task and a gated procedure task: the owner turn wakes Fishball naming all three; the board-started turn that only handled that wake ends inside the gap, so the board wakes again at the gap with a new key and the same three entries; no third wake without another stop; once the gate\'s next step has a running session, the next stop names the other two only', async (tb) => {
  const prog = await inProgressUnattached(tb, 'chain')
  const blocked = await unlockedBlocked(tb, 'chain blocked')
  const gate = await gatedTask(tb, 'chain gate')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreBudget', { turns: 1 })
  await tb.ownerTurn()
  await tb.wakesUntil(prog, mark, 2)
  await tb.quiet()
  const stops = (await tb.call('turnEnds', { sessionId: tb.manager })).length - ends
  assert.equal(stops, 2, 'the owner turn and one board-started turn both settled')
  const [prior, title] = [await tb.task(prog), (await tb.task(blocked)).title]
  const wakes = await tb.wakesOf(prog, mark)
  assert.equal(wakes.length, 2, 'one wake per stop: ' + json(wakes.map((n) => n.text)))
  assert.deepEqual(wakes.map((n) => n.startedTurn), [true, false], 'the first wake started the board turn; the second found no budget')
  assert.notEqual(wakes[1].dedupeKey, wakes[0].dedupeKey, 'a new dedupe key')
  for (const n of wakes) {
    assert.ok(n.text.includes(WAKE_ENTRY.head(prog, prior.title, STATUS.inProgress)) && n.text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'the in_progress entry: ' + n.text)
    assert.ok(n.text.includes(WAKE_ENTRY.head(blocked, title, STATUS.blocked)) && n.text.includes(WAKE_TEXT.blocked), 'the unlocked blocked entry: ' + n.text)
    assertGateEntry(n, gate.id, gate.task)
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
// PW R1 (the owner, 2026-12-05): the chain runs on the woken turns alone. Test data: the fake core starts a turn for the
// first CHAIN.wokenTurns wakes; the wake after them finds no budget, so it is the last stop's wake.
const CHAIN = Object.freeze({ wokenTurns: 2 })
row(world, 'TBW-ST-05', 'woken turns only', 'an in_progress task whose attached session is idle: after one owner turn, every quickly ending woken turn is followed by a new wake (new dedupe key) at least WAKE_GAP_MS after the previous one, with no owner input in between', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('attached chain'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle, 'the attached session is idle')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ownerMessages = async () => (await tb.call('userTexts', { sessionId: tb.manager })).filter((m) => m.kind === DSH.userKind).length
  const owned = await ownerMessages()
  await tb.call('coreBudget', { turns: CHAIN.wokenTurns })
  await tb.ownerTurn()
  for (let count = 2; count <= CHAIN.wokenTurns + 1; count += 1) await tb.wakesUntil(id, mark, count)
  await tb.quiet()
  const wakes = await tb.wakesOf(id, mark)
  assert.deepEqual(wakes.map((n) => n.startedTurn), [...Array(CHAIN.wokenTurns).fill(true), false], 'one wake per stop: ' + json(wakes.map((n) => n.text)))
  assert.equal(await ownerMessages() - owned, 1, 'the owner spoke once, before the chain')
  assert.equal(new Set(wakes.map((n) => n.dedupeKey)).size, wakes.length, 'a new dedupe key per wake')
  for (const [i, n] of wakes.entries()) {
    assert.ok(n.text.includes(WAKE_TEXT.inProgress) && !n.text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'the attached in_progress text: ' + n.text)
    if (i > 0) assert.ok(n.at - wakes[i - 1].at >= WAKE_GAP_MS, 'spaced by the gap: ' + (n.at - wakes[i - 1].at) + ' ms')
  }
})
// PW R2 d (the lead, 2026-12-05): a manager turn's start drops a held, not yet used stop. Contrast: TBW-ST-01 notice-run
// turns (a completed turn inside the gap, no later turn, wakes at the gap).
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
  assert.ok(Date.now() - first.at < WAKE_GAP_MS, 'precondition: both turns ended inside the gap')
  assert.deepEqual((await tb.call('turnEnds', { sessionId: tb.manager })).slice(ends).map((e) => e.kind), [TURN_END.completed, TURN_END.error], 'precondition: completed, then error')
  await tb.wakeGap()
  await tb.quiet()
  await assertWakes(tb, id, mark, 0)
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 1)
})
// R3 (review fishball-taskboard-v2 P2 "Superseded stop can wake after a failed turn", relayed by the lead 2026-12-06):
// a stop whose evaluation is still pending (its inventory refresh is slow) is superseded by the next turn's start like
// a held one; when that turn fails, the late refresh must not bring the old stop back.
row(world, 'R3-P2-stop', 'superseded delayed stop', 'an unattended in_progress task, the gap elapsed: turn A completes while its stop\'s inventory read (sessions_list) is held; turn B then starts and ends in error; the held read let go: no wake; the next completed owner turn (C) wakes once', async (tb) => {
  const id = await inProgressUnattached(tb, 'superseded stop')
  await tb.quiet()
  await tb.wakeGap()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreListHold', { value: true })
  try {
    await tb.turnNow()
    assert.ok(await tb.call('coreListHeld') > 0, 'precondition: turn A\'s stop waits on a held inventory read')
    await tb.failedTurn()
    assert.deepEqual((await tb.call('turnEnds', { sessionId: tb.manager })).slice(ends).map((e) => e.kind), [TURN_END.completed, TURN_END.error], 'precondition: A completed, then B failed')
  } finally {
    await tb.call('coreListHold', { value: false })
  }
  await tb.quiet()
  await assertWakes(tb, id, mark, 0)
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 1)
})
