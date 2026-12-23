/**
 * LOOP (./owner-answer/loop.mjs has the rule) when a turn lasts longer than the wake queue's quiet window, as real turns do (the live
 * run of 24d678ca3, item 4: the reminders never stopped). A notice that comes while a turn runs then waits for its end, so the next
 * reminder and the judgement of the last one meet at every turn's end; the first one already waits behind the brief's own turn. The
 * numbers are those of short turns: three completed reminders that changed nothing, the manager told once, then nobody runs.
 *
 * Techniques: DT (what the session does x manager), BVA (all turns long; long and short in turn), state transitions (a restart, a
 * failed or cut turn, the owner's words or a change of the task between or during the turns), as in the short LOOP suites.
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { connect, connected, json, workerTarget } from './ps1-worker/fixture.mjs'
import { board, boot, call, carrying, createProject, createTask, history, idle, next, quiet, restart, when } from './owner-answer/harness.mjs'
import { LOOP, WAYS, countsOf, heardBy, rowOf, runsOut, standsStill, waysOf } from './owner-answer/loop.mjs'

const OPTIONS = Object.freeze({ timeout: 560_000 })
const TASKS = 'session-fishball-task-'
/** Core's quiet window here is one second. */
const LONG = 2_500
const SHORT = 1
const ALTERNATING = Object.freeze({ 'long, short, long, short': [LONG, SHORT], 'short, long, short, long': [SHORT, LONG] })
let h
let main
let fake
let target
let project
before(async () => {
  ({ h, main } = await boot())
  fake = await workerTarget('fbtest-idle-loop-long')
  target = await connect(h, fake)
  project = await createProject()
  await quiet(main, project.session)
}, OPTIONS)
after(async () => { await h?.stop(); await fake?.stop().catch(() => {}) })

const slow = (ms, prefix = TASKS) => h.call('oaSlow', { prefix, ms })
const managers = () => [['Project', project.session], ['Default', main]]
/** Every row's numbers: `turns` in all, `reminders`, its manager told once. */
async function assertRows(t, rows, expected) {
  for (const { name, manager, task } of rows) await t.test(name, async () => {
    const counts = await countsOf(task)
    const heard = await heardBy(manager, task)
    t.diagnostic(name + ': ' + json({ ...counts, managerTold: heard.length }))
    assert.deepEqual(counts, expected, 'its session')
    assert.equal(heard.length, 1, 'its manager is told once: ' + json(heard))
  })
}
const AS_SHORT = Object.freeze({ turns: 1 + LOOP.reminders, reminders: LOOP.reminders })
/**
 * A task of each manager, its brief read in a long turn; answers the rows. The first reminder's turn begins the moment the brief's ends,
 * so a task is ready here when that one is over too. `then(row)`: done at once for each, before its second reminder comes or ends.
 */
const oneEach = (label, then) => Promise.all(managers().map(async ([who, manager]) => {
  const row = await rowOf(who + ', ' + label, manager)
  return { ...row, ...await then?.(row) }
}))
const between = async ({ task }) => { const { started, ended } = await history(task.session); assert.deepEqual([started, ended], [2, 2], 'harness: the first reminder is over, the second not here yet') }
/** Its `turn`-th turn (the brief's is the first) is running. */
const running = (task, turn) => when(async () => { const { started, ended } = await history(task.session); return started === turn && ended === turn - 1 }, 'turn ' + turn + ' runs')

test('LOOP-LONG-DT every turn of the task\'s session is longer than the window, the brief\'s too: ' + WAYS.join(', ') + ', and long and short turns alternating, a Project\'s task and a Default one each: ' + LOOP.reminders + ' reminders, its manager told once, then nobody runs for ' + LOOP.watchMs / 1000 + ' s', OPTIONS, async (t) => {
  const rows = []
  await slow([LONG])
  for (const [who, manager] of managers()) for (const [name, options] of Object.entries(waysOf({ h, fake, target }))) rows.push(await rowOf(who + ', ' + name, manager, options))
  for (const [name, ms] of Object.entries(ALTERNATING)) {
    await slow(ms)
    rows.push(...await oneEach(name))
    // Each session keeps its own alternation when the rule for the others changes.
    for (const { task } of rows.slice(-2)) await slow(ms, task.session)
  }
  await slow([LONG])
  await runsOut(rows, 'long turns')
  await standsStill(rows, 'long turns')
  await assertRows(t, rows, AS_SHORT)
})

for (const done of [1, 2]) test('LOOP-LONG-BVA a cold restart after ' + done + ' long reminder(s) in vain: ' + LOOP.reminders + ' reminders in all, its manager told once, then nobody runs', OPTIONS, async (t) => {
  await slow([LONG])
  const rows = await oneEach('restarted after ' + done)
  // The host stops while the last of them has just ended.
  for (const { task } of rows) await when(async () => (await history(task.session)).ended >= 1 + done, 'reminder ' + done + ' is over')
  const before_ = await Promise.all(rows.map(({ task }) => history(task.session)))
  ;({ h, main } = await restart())
  target = await connected(h, target.targetId)
  await slow([LONG])
  await runsOut(rows, 'after the restart')
  await standsStill(rows, 'after the restart')
  for (const [i, { name, manager, task }] of rows.entries()) {
    const counts = await countsOf(task)
    // A reminder whose turn the restart cut does not count, and that turn is run on once.
    const cut = before_[i].started - before_[i].ended
    t.diagnostic(name + ': ' + json({ ...counts, cut }))
    assert.deepEqual(counts, { turns: AS_SHORT.turns + 2 * cut, reminders: AS_SHORT.reminders + cut }, name)
    assert.equal((await heardBy(manager, task)).length, 1, name + ': its manager is told once')
  }
})

test('LOOP-LONG-ST a long reminder turn that fails is told to the manager at once and the session waits for it, as with short turns; one that a restart cuts does not count: ' + (LOOP.reminders + 1) + ' reminders in all', OPTIONS, async (t) => {
  await slow([LONG])
  const failing = await oneEach('completes, then fails', async (row) => {
    await between(row)
    // Its next turn: words after a while, then the model's error.
    await h.call('queue', { sessionId: row.task.session, scripts: [[{ text: 'fbtest half an answer', delayMs: LONG }, { fail: 'QUOTA' }]] })
  })
  await runsOut(failing, 'failed')
  await standsStill(failing, 'failed')
  await assertRows(t, failing, { turns: 3, reminders: 2 })
  const cut = await oneEach('completes, then cut', async (row) => {
    await between(row)
    await h.call('oaHoldNext', { sessionId: row.task.session })
  })
  for (const { task } of cut) await when(async () => (await countsOf(task)).turns === 3 && h.call('oaHeld', { sessionId: task.session }), 'the second reminder is held')
  ;({ h, main } = await restart())
  target = await connected(h, target.targetId)
  await slow([LONG])
  await runsOut(cut, 'cut')
  await standsStill(cut, 'cut')
  await assertRows(t, cut, { turns: AS_SHORT.turns + 2, reminders: LOOP.reminders + 1 })
})

const AGAIN = Object.freeze({
  'the owner speaks to it': async (row, words) => h.call('oaOwnerSays', { sessionId: row.task.session, text: words }),
  'its manager changes the task': async (row, words) => call(row.manager, 'taskboard_update', { id: row.task.id, note: words }),
  'it reports progress itself': async (row, words) => call(row.task.session, 'taskboard_report_own', { taskId: row.task.id, text: words }),
})
test('LOOP-LONG-ST ' + Object.keys(AGAIN).join('; or ') + ', during the second long reminder turn: the count starts again: ' + LOOP.reminders + ' reminders follow that turn, then its manager is told once and nobody runs', OPTIONS, async (t) => {
  await slow([LONG])
  const rows = []
  for (const [label, act] of Object.entries(AGAIN)) rows.push(...await oneEach(label, async (row) => {
    await running(row.task, 3)
    // The board knows that this reminder is read only some 100 ms into its turn; a change before that belongs to the time before it.
    await when(async () => (await board()).wakes[row.task.id]?.pendingKey === undefined, 'the reminder is recorded as read')
    const words = next('again')
    await act(row, words)
    const { started, ended } = await history(row.task.session)
    assert.deepEqual([started, ended], [3, 2], 'harness: still in that turn')
    return { words, before: (await countsOf(row.task)).reminders }
  }))
  await runsOut(rows, 'again')
  await standsStill(rows, 'again')
  for (const { name, manager, task, before: seen, words } of rows) await t.test(name, async () => {
    const { reminders } = await countsOf(task)
    const { messages } = await history(task.session)
    const at = messages.findIndex((message) => message.text.includes(words))
    const after_ = name.includes('owner') ? messages.slice(at + 1).filter((message) => LOOP.word.test(message.text)).length : reminders - seen
    t.diagnostic(name + ': ' + json({ before: seen, after: after_, managerTold: (await heardBy(manager, task)).length }))
    assert.equal(after_, LOOP.reminders)
    assert.equal((await heardBy(manager, task)).length, 1)
    assert.ok((await carrying(task.session, words)).length <= 1 || !name.includes('owner'), 'the owner\'s words are read once')
  })
})
