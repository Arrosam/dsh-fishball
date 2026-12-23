/**
 * WLG-LONG: the wake-loop guard of the managers' own lanes (docs/design/wake-loop-guard) with the real core and the real board, when
 * their turns last longer than the quiet window. A Project's session and main each get three tasks without a session while a turn of
 * theirs runs, and do nothing about them. Every completed turn counts once for each task: one wake; five minutes of back-off; one
 * strengthened wake; then each task is blocked on a question card of its own, and nobody runs. The wake that waited for the first
 * turn's end is replaced by that turn's own follow-up, but core may have taken it already: then both are read, and the second, given
 * before the back-off began, does not count. Only the real core has that order; the variants are the board's fast rows WLG-LONG-01..04
 * (fishball-taskboard wake-loop-guard).
 *
 * Techniques: EP (main, a Project's session, side by side), BVA (just before and after the back-off).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { json } from './ps1-worker/fixture.mjs'
import { board, boot, call, carrying, createProject, history, idle, next, quiet, sleep, taskOf, when } from './owner-answer/harness.mjs'
import { LOOP } from './owner-answer/loop.mjs'

const OPTIONS = Object.freeze({ timeout: 200_000 })
const LONG_MS = 2_500
const TASKS = 3
const BACKOFF_MS = 300_000
const EDGE_MS = 30_000
/** Longer than a turn and a few quiet windows (one second). */
const SETTLE_MS = 5_000
const STRENGTHENED = 'Still waking you'
let h
let main
let lanes
let aheadMs = 0
before(async () => {
  ({ h, main } = await boot({ taskSessions: false }))
  const project = await createProject()
  await quiet(main, project.session)
  lanes = [{ who: 'a Project\'s session', session: project.session }, { who: 'main', session: main }]
}, OPTIONS)
after(() => h?.stop())

/** Core and the board read a later time; the board looks at its deadlines after any write. */
async function later(ms) {
  aheadMs += ms
  await h.call('oaClock', { aheadMs })
  await call(main, 'taskboard_memo', { text: next('memo') })
}
/** The manager's follow-up messages that name the task. */
const wakesOf = async (session, id) => (await carrying(session, id)).filter((message) => LOOP.word.test(message.text) && message.wakes.length > 0)
const eachLane = (fn) => Promise.all(lanes.map(fn))
const numbers = ({ session, ids }) => Promise.all(ids.map(async (id) => (await wakesOf(session, id)).length))
const allRead = (n) => when(async () => (await eachLane(async (lane) => (await numbers(lane)).every((count) => count >= n(lane)))).every(Boolean), 'the wakes are read')
const settled = async () => { await sleep(SETTLE_MS); await eachLane(({ session }) => idle(session)) }

test('WLG-LONG a Project\'s session and main, their turns longer than the quiet window, three tasks each without a session added while a turn runs: counted once, nothing until five minutes have passed (one notice given before may still be read, uncounted), one strengthened wake, then each blocked on a question card; a turn for each wake, then nobody runs', OPTIONS, async (t) => {
  await eachLane(async (lane) => {
    await h.call('oaSlow', { prefix: lane.session, ms: [LONG_MS] })
    await h.call('oaOwnerSays', { sessionId: lane.session, text: next('look') })
    await when(async () => (await history(lane.session)).live === 'running', lane.who + ': its turn runs')
    lane.started = (await history(lane.session)).started
    const { created } = await call(lane.session, 'taskboard_add', { tasks: Array.from({ length: TASKS }, () => ({ title: next('task'), goal: 'g', criteria: 'c', background: 'b', status: 'in_progress' })) })
    lane.ids = created.map(({ id }) => id)
  })
  await allRead(() => 1)
  await settled()
  const { wakes } = await board()
  await eachLane(async (lane) => {
    lane.early = await numbers(lane)
    assert.ok([1, 2].includes(lane.early[0]), lane.who + ': one wake, at most one more given before the back-off: ' + json(lane.early))
    assert.deepEqual(lane.early, lane.ids.map(() => lane.early[0]), lane.who + ': all three in the same notices')
    assert.deepEqual(lane.ids.map((id) => wakes[id]?.stall?.count ?? 0), lane.ids.map(() => 1), lane.who + ': counted once each')
  })
  await later(BACKOFF_MS - EDGE_MS)
  await settled()
  await eachLane(async (lane) => {
    assert.deepEqual(await numbers(lane), lane.early, lane.who + ': nothing before the five minutes are over')
    assert.deepEqual((await Promise.all(lane.ids.map(taskOf))).map(({ status }) => status), lane.ids.map(() => 'in_progress'), lane.who + ': nor blocked')
  })
  await later(EDGE_MS)
  await allRead((lane) => lane.early[0] + 1)
  await when(async () => (await Promise.all(lanes.flatMap(({ ids }) => ids).map(taskOf))).every(({ status }) => status === 'blocked'), 'blocked by the board')
  await later(BACKOFF_MS * 4)
  await settled()
  await settled()
  await eachLane(async (lane) => {
    for (const id of lane.ids) {
      const read = await wakesOf(lane.session, id)
      assert.equal(read.length, lane.early[0] + 1, lane.who + ': one more wake in all')
      assert.deepEqual([read[0], read.at(-1)].map(({ text }) => text.includes(STRENGTHENED)), [false, true], lane.who + ': the one after the back-off is strengthened')
      assert.equal((await taskOf(id)).block.hook.kind, 'userFeedback', lane.who + ': on a question card')
    }
    const turns = (await history(lane.session)).started - lane.started
    t.diagnostic(lane.who + ': wakes ' + (lane.early[0] + 1) + ', turns ' + turns)
    assert.equal(turns, lane.early[0] + 1, lane.who + ': one turn for each wake')
  })
})
