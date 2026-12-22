// B-R2 (review of f08cff6b0, 2026-12-23): what waits unread for a manager while its task is being closed is not lost when that
// close is refused, and a worker's report follows its task to another Project. Black box, from the rules alone, through the
// real core and the real board (./owner-answer/harness.mjs): core withdraws a queued board record that no longer stands, and
// the board must learn of it to tell it again.
// Techniques: EP (failure, give-up, request), state transition (queued -> withdrawn by the close -> close refused -> told).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { json } from '../c06/fixture.mjs'
import { connect } from '../w03/fixture.mjs'
import { BUDGET, board, boot, call, carrying, createProject, idle, next, quiet, sleep, taskOf, when } from './owner-answer/harness.mjs'
import { resultEvent, workerTarget } from './ps1-worker/fixture.mjs'

const OPTIONS = Object.freeze({ timeout: 240_000 })
const DROP = '/api/fishball-taskboard/drop'
const BRIEF = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background', status: 'in_progress' })
const CODE = 'QUOTA'

let h
let main
let fake
let target
/** While set, the target answers no session_stop: a close waits there. */
let stopGate
before(async () => {
  ({ h, main } = await boot({ taskSessions: false }))
  fake = await workerTarget('fbtest-refused-close')
  const answer = fake.onTool
  fake.onTool = async (tool, ...rest) => {
    if (tool === 'session_stop' && stopGate) { stopGate.seen = true; await stopGate.promise }
    return answer(tool, ...rest)
  }
  target = await connect(h, fake)
}, OPTIONS)
after(async () => { stopGate?.resolve(); await h?.stop(); await fake?.stop().catch(() => {}) })

/** The model turn of sessionId is held until the answered release: the session is busy. */
async function busy(sessionId) {
  await h.call('startTurn', { sessionId, holdAt: 1, text: 'fbtest a long turn' })
  await when(() => h.call('oaHeld', { sessionId }), sessionId + ' is busy')
  return () => h.call('oaRelease', { sessionId })
}
/** A task of the manager with one worker on the target; led: with its own session. */
async function createWorked(manager, { led }) {
  const { created: [{ id }] } = await call(manager, 'taskboard_add', { tasks: [{ title: next('task'), ...BRIEF }] })
  if (led) await call(manager, 'taskboard_task', { action: 'start', taskId: id })
  const worker = 'fbtest-worker-' + next('w').replace(/\W+/g, '-')
  fake.box.workers.add(worker)
  await call(manager, 'taskboard_attach', { taskId: id, sessionId: worker, target: target.targetId })
  const { taskSessionId: session } = await taskOf(id)
  if (led) await idle(session)
  return { id, session, worker }
}

/** What waits for main, by the words main must read; an unanswered request is told again, so main may read it up to three times. */
const REQUEST_TELLINGS = 3
const WAITS = Object.freeze({
  'an abnormal end of its session': async (task) => {
    await h.call('queue', { sessionId: task.session, scripts: [[{ fail: CODE }]] })
    await h.call('startTurn', { sessionId: task.session, text: 'fbtest go on' })
    await when(async () => (await board()).wakes[task.id]?.failed !== undefined, 'the failure is recorded')
    return CODE
  },
  'a give-up': async (task) => { const reason = next('reason'); await call(task.session, 'taskboard_give_up_own', { taskId: task.id, reason, progress: 'fbtest progress' }); return reason },
  'a request to main': async (task) => { const question = next('question'); await call(task.session, 'taskboard_ask_project', { taskId: task.id, question }); return question },
})
/** Main's messages that tell it about the task with words; its live board context is no message about it. */
const heard = async (task, words) => (await carrying(main, words)).filter((m) => m.text.includes(task.id) && !m.text.includes('Task Board snapshot'))

for (const [label, arrange] of Object.entries(WAITS)) for (const refused of [true, false]) {
  test('BR2a main is busy while ' + label + ' of a Default task waits; ' + (refused ? 'the owner\'s Drop starts and is refused: main hears it afterwards, once (an unanswered request up to ' + REQUEST_TELLINGS + ' times)' : 'control, nothing closes: the same'), OPTIONS, async () => {
    const task = await createWorked(main, { led: true })
    await quiet(main, task.session)
    const release = await busy(main)
    try {
      const words = await arrange(task)
      await idle(task.session)
      await sleep(1_500)
      if (refused) {
        stopGate = Promise.withResolvers()
        const dropping = h.request(DROP, { method: 'POST', body: { taskId: task.id, expectedVersion: (await taskOf(task.id)).version } })
        await when(() => stopGate.seen, 'the close stops the worker')
        await sleep(1_500)
        // The card changes meanwhile by its own session's report, which deals with nothing: the close is stale.
        const report = await h.call('call', { sessionId: task.session, name: 'taskboard_report_own', via: 'definition', args: { taskId: task.id, text: next('report') } })
        stopGate.resolve()
        const out = await dropping
        stopGate = undefined
        assert.equal(out.json?.ok, false, 'precondition: refused: ' + json({ out: out.json, report }))
        assert.equal((await taskOf(task.id)).status, 'in_progress')
      }
      await release()
      await idle(main)
      await when(async () => (await heard(task, words)).length > 0, 'main hears it')
      await sleep(BUDGET.quietMs)
      await idle(main)
      const got = await heard(task, words)
      const most = label === 'a request to main' ? REQUEST_TELLINGS : 1
      assert.ok(got.length >= 1 && got.length <= most, json(got.map((m) => m.text)))
    } finally { await release() }
  })
}

test('BR2b a worker\'s report of a task without a session, unread by its busy Project A, follows the task to B: B reads it once, A and main never', OPTIONS, async () => {
  const [a, b] = [await createProject(), await createProject()]
  const task = await createWorked(a.session, { led: false })
  await quiet(a.session, b.session)
  const release = await busy(a.session)
  try {
    const text = next('worker report')
    fake.enqueue(resultEvent(fake, { worker: task.worker, text }))
    await when(async () => (await h.call('w03Queue')).some((r) => json(r).includes(text)), 'the report is queued for A')
    await call(a.session, 'taskboard_update', { id: task.id, project_id: b.id })
    await when(async () => (await carrying(b.session, text)).length > 0, 'B reads the report')
    await release()
    await idle(a.session)
    await sleep(BUDGET.quietMs)
    assert.deepEqual([(await carrying(b.session, text)).length, await carrying(a.session, text), await carrying(main, text)], [1, [], []])
  } finally { await release() }
})
