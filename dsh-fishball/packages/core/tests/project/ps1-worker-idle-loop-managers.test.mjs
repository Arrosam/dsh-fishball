/**
 * WLG-LONG: the wake-loop guard of the managers' own lanes (docs/design/wake-loop-guard) with the real core and the real board, when
 * their turns last longer than the quiet window. A Project's session and main each manage tasks without a session and do nothing about
 * them. As with short turns: one wake; five minutes of back-off after the turn that changed nothing; one strengthened wake; then the
 * board blocks each task on a question card of its own. Every completed turn counts once for each task, also when one notice names
 * three of them; afterwards nobody runs. When the tasks come while the manager's turn runs, their wake waits for its end, which
 * replaces it by that turn's own follow-up; core may have taken the first one already, so both are read: the second was given before
 * the back-off began and does not count.
 *
 * Technique: DT (manager x length of its turns x number of tasks in one notice x whether its turn runs when they come), BVA (just
 * before and after the back-off).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { json } from './ps1-worker/fixture.mjs'
import { BUDGET, board, boot, call, carrying, createProject, history, idle, next, quiet, sleep, taskOf, when } from './owner-answer/harness.mjs'
import { LOOP } from './owner-answer/loop.mjs'

const OPTIONS = Object.freeze({ timeout: 560_000 })
const LENGTHS = Object.freeze({ short: 1, 'longer than the window': 2_500 })
const COUNTS = Object.freeze([1, 3])
const CASES = Object.freeze([{ length: 'short', busy: true }, { length: 'longer than the window', busy: true }, { length: 'longer than the window', busy: false }])
const BACKOFF_MS = 300_000
const EDGE_MS = 20_000
const STRENGTHENED = 'Still waking you'
let h
let main
let project
let aheadMs = 0
before(async () => {
  ({ h, main } = await boot({ taskSessions: false }))
  project = await createProject()
  await quiet(main, project.session)
}, OPTIONS)
after(() => h?.stop())

/** Core and the board read a later time; the board looks at its deadlines after any write. */
async function later(ms) {
  aheadMs += ms
  await h.call('oaClock', { aheadMs })
  await call(main, 'taskboard_memo', { text: next('memo') })
}
/** The manager's follow-up messages that name the task. */
const wakesOf = async (manager, id) => (await carrying(manager, id)).filter((message) => LOOP.word.test(message.text) && message.wakes.length > 0)

for (const [who, managerOf] of [['a Project\'s session', () => project.session], ['main', () => main]]) for (const { length, busy } of CASES) for (const count of COUNTS) test('WLG-LONG-DT ' + who + ', its turns ' + length + ', ' + count + ' task(s) without a session added while ' + (busy ? 'its turn runs' : 'it is idle') + ': counted once, nothing until five minutes have passed' + (busy ? ' (one notice given before may still be read, uncounted)' : '') + ', one strengthened wake, then each blocked on a question card; a turn for each wake', OPTIONS, async (t) => {
  const ms = LENGTHS[length]
  const manager = managerOf()
  await h.call('oaSlow', { prefix: manager, ms: [ms] })
  await quiet(manager)
  if (busy) {
    await h.call('oaOwnerSays', { sessionId: manager, text: next('look'), hold: ms === LENGTHS.short })
    await when(async () => (await history(manager)).live === 'running', 'its turn runs')
  }
  const { started } = await history(manager)
  const { created } = await call(manager, 'taskboard_add', { tasks: Array.from({ length: count }, () => ({ title: next('task'), goal: 'g', criteria: 'c', background: 'b', status: 'in_progress' })) })
  const ids = created.map(({ id }) => id)
  // The wake is ready before that turn ends.
  if (busy && ms === LENGTHS.short) { await sleep(1_500); await h.call('oaRelease', { sessionId: manager }) }
  await idle(manager)
  const all = async (n) => (await Promise.all(ids.map((id) => wakesOf(manager, id)))).every((wakes) => wakes.length >= n)
  const numbers = async () => Promise.all(ids.map(async (id) => (await wakesOf(manager, id)).length))
  await when(() => all(1), 'the first wake')
  await idle(manager)
  await sleep(BUDGET.quietMs)
  await idle(manager)
  const early = await numbers()
  assert.deepEqual(early, ids.map(() => early[0]), 'all of them in the same notices')
  assert.ok(early[0] === 1 || (busy && early[0] === 2), 'one wake each, and at most one given before the back-off: ' + json(early))
  const { wakes } = await board()
  t.diagnostic('after the first: ' + json(ids.map((id) => wakes[id]?.stall?.count ?? 0)))
  assert.deepEqual(ids.map((id) => wakes[id]?.stall?.count ?? 0), ids.map(() => 1), 'counted once each')
  await later(BACKOFF_MS - EDGE_MS - BUDGET.quietMs * 2)
  await sleep(BUDGET.quietMs)
  assert.deepEqual(await numbers(), early, 'nothing before the five minutes are over')
  assert.deepEqual((await Promise.all(ids.map(taskOf))).map(({ status }) => status), ids.map(() => 'in_progress'), 'nor is it blocked')
  await later(EDGE_MS + BUDGET.quietMs * 2)
  await when(() => all(early[0] + 1), 'the strengthened wake')
  await idle(manager)
  await when(async () => (await Promise.all(ids.map(taskOf))).every((task) => task.status === 'blocked'), 'blocked by the board')
  await later(BACKOFF_MS * 4)
  await sleep(BUDGET.quietMs)
  await idle(manager)
  assert.deepEqual(await numbers(), early.map((n) => n + 1), 'one more wake each in all')
  for (const id of ids) {
    const wakesRead = await wakesOf(manager, id)
    assert.deepEqual([wakesRead[0], wakesRead.at(-1)].map(({ text }) => text.includes(STRENGTHENED)), [false, true], 'the one after the back-off is strengthened')
    assert.equal((await taskOf(id)).block.hook.kind, 'userFeedback', 'on a question card')
  }
  const turns = (await history(manager)).started - started
  t.diagnostic(who + ', ' + length + (busy ? ', running' : ', idle') + ', ' + count + ' task(s): further turns ' + turns + ', wakes ' + json(await numbers()))
  assert.equal(turns, early[0] + 1, 'one turn for each wake')
  await h.call('oaSlow', { prefix: manager, ms: [] })
})

test('WLG-LONG-ST after all of them nobody runs for ' + LOOP.watchMs / 1000 + ' s', OPTIONS, async () => {
  const turns = async () => Promise.all([main, project.session].map(async (id) => (await history(id)).started))
  await quiet(main, project.session)
  const before_ = await turns()
  await sleep(LOOP.watchMs)
  assert.deepEqual(await turns(), before_)
})
