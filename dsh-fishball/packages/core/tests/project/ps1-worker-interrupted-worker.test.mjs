/**
 * A worker's turn was cut because its DSH stopped or restarted (the live run of 8b5cfa7e6, item 7), core's and the board's half, real
 * core and real board: Fishball restarts too, as in production, and then the connector's report {outcome 'stopped', stop} arrives.
 * The one who leads that worker reads once that it was interrupted and did not finish: the task's own session, or its Project's when
 * the task has none; main has no turn. That the connector makes this report, once, is shown on a real DSH in
 * dsh-connector tests/wire/interrupted-turns.test.mjs. Technique: DT (who leads the worker x how its turn's end was stored).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { mailboxEvent } from '../w03/fixture.mjs'
import { connect, connected, json, workerTarget } from './ps1-worker/fixture.mjs'
import { BUDGET, boot, call, carrying, createProject, history, idle, next, quiet, restart, sleep, taskOf, when } from './owner-answer/harness.mjs'

const OPTIONS = Object.freeze({ timeout: 300_000 })
/** The connector's words for such a turn (its STOP_TEXT). */
const WORDS = 'the turn was interrupted: its DSH stopped or restarted, and it did not finish; any request it was waiting on is closed'
const CARD = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
let h
let main
let fake
let target
let project
before(async () => {
  ({ h, main } = await boot({ taskSessions: false }))
  fake = await workerTarget('fbtest-interrupted')
  target = await connect(h, fake)
  project = await createProject()
  await quiet(main, project.session)
}, OPTIONS)
after(async () => { await h?.stop(); await fake?.stop().catch(() => {}) })

/** A card of the Project with a worker; `led`: by its own session. Answers {worker, reader}: who is to read of the worker. */
async function worked(led) {
  const { created: [{ id }] } = await call(project.session, 'taskboard_add', { tasks: [{ title: next('task'), ...CARD, status: 'in_progress' }] })
  if (led) await call(project.session, 'taskboard_task', { action: 'start', taskId: id })
  const worker = 'fbtest-worker-' + next('w').replace(/\W+/g, '-')
  fake.box.workers.add(worker)
  await call(project.session, 'taskboard_attach', { taskId: id, sessionId: worker, target: target.targetId })
  const { taskSessionId } = await taskOf(id)
  assert.equal(taskSessionId !== undefined && taskSessionId !== null, led, 'harness: its session')
  return { worker, reader: led ? taskSessionId : project.session }
}
/** Messages that tell it themselves: a status line of the board (\`last report (...) "..."\`) may quote it later as well. */
const told = async (session, mark) => (await carrying(session, mark)).filter(({ text }) => text.replaceAll(/last report \([^)]*\) "[^"]*"/g, '').includes(mark))

for (const [who, led] of [['its task\'s session', true], ['its Project\'s session, for a task without one', false]]) for (const kind of ['aborted', 'interrupted']) test('CUT-CHAIN a worker\'s turn cut by a restart (stop.kind ' + kind + '): after the restart ' + who + ' reads once that it was interrupted and did not finish; main has no turn', OPTIONS, async () => {
  const { worker, reader } = await worked(led)
  await quiet(main, project.session, reader)
  ;({ h, main } = await restart())
  target = await connected(h, target.targetId)
  await quiet(main, project.session, reader)
  const { started } = await history(main)
  const mark = next('cut')
  fake.enqueue(mailboxEvent(fake, K1.EVENT_TYPE.turnFinished, { sourceSessionId: worker, payload: { sessionId: worker, outcome: K1.TURN_OUTCOME.stopped, stop: { kind, message: WORDS + ' ' + mark } } }))
  await when(async () => (await told(reader, mark)).length > 0, 'it is read')
  await sleep(BUDGET.quietMs)
  await idle(reader)
  const messages = await told(reader, mark)
  assert.equal(messages.length, 1, 'once: ' + json(messages))
  assert.ok(messages[0].text.includes(WORDS), messages[0].text)
  assert.ok(messages[0].text.includes(worker), 'names the worker')
  assert.deepEqual(await carrying(main, mark), [], 'never main')
  assert.equal((await history(main)).started, started, 'main has no turn')
})
