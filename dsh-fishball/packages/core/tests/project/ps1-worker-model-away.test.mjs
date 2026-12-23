/**
 * RV7-T1 / T2 (the review of 157645dbb), real core and real board, black box: a session's model cannot be used for a while (DSH
 * does not know it), so each turn fails before DSH takes its message into the history. What came meanwhile is read once when the
 * model is back and the owner says a word: a worker's request, question and return, the manager's message, an added requirement;
 * for a task's, a Project's and main's session. The request and the question are answerable then, once; a settled, retired or
 * replaced offer is not. A message that also held a reminder that is over still brings the request (the message stays whole). An answer that went back to its
 * card meanwhile is not read until the owner sends it again, then once. ("Go on" facts: ./ps1-worker-project-start.test.mjs RV6-S5.)
 *
 * Techniques: DT (whose session x what came), state transitions (model away -> arrives, fails -> back -> read -> answered).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { answerRoute, frame } from '../c06/fixture.mjs'
import { admitted, connect, json, nameOf, offerEvent, requestId, resultEvent, retirementEvent, waitTools, workerTarget } from './ps1-worker/fixture.mjs'
import { settlementEvent } from '../w03/fixture.mjs'
import { boot, call, carrying, createProject, history, idle, next, quiet, sleep, taskOf, when } from './owner-answer/harness.mjs'

const RAW = K1.TOOL
const E = K1.EVENT_TYPE
const OPTIONS = Object.freeze({ timeout: 400_000 })
const FAR = '2099-01-01T00:00:00Z'
let h
let main
let fake
let target
let project
before(async () => {
  ({ h, main } = await boot({ taskSessions: false }))
  fake = await workerTarget('fbtest-model-away')
  target = await connect(h, fake)
  project = await createProject()
  await quiet(main, project.session)
}, OPTIONS)
after(async () => { await h?.stop(); await fake?.stop().catch(() => {}) })

function newWorker() {
  const id = 'fbtest-worker-' + next('w').replace(/\W+/g, '-')
  fake.box.workers.add(id)
  return id
}
const CARD = Object.freeze({ goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' })
/** A card of the Project led by its own session, its first turn over. */
async function ledTask() {
  const { created: [{ id }] } = await call(project.session, 'taskboard_add', { tasks: [{ title: next('task'), ...CARD, status: 'in_progress' }] })
  await call(project.session, 'taskboard_task', { action: 'start', taskId: id })
  const { taskSessionId: session } = await taskOf(id)
  await idle(session)
  return { id, session }
}
const attach = (manager, taskId, worker) => call(manager, 'taskboard_attach', { taskId, sessionId: worker, target: target.targetId })
/** DSH does not know the model of `session` from now on; answers what brings it back: the owner then says a word and the session settles. */
async function takeModel(session) {
  const good = await h.call('oaModel', { sessionId: session })
  await h.call('oaSelectModel', { sessionId: session, provider: good.provider, model: 'fbtest-no-such-model' })
  return async () => {
    await h.call('oaSelectModel', { sessionId: session, ...good })
    const words = next('the owner says')
    await h.call('oaOwnerSays', { sessionId: session, text: words })
    await when(async () => (await carrying(session, words)).length > 0, 'the owner\'s words are read')
    await sleep(2_000)
    await idle(session)
  }
}
/** `act` runs while the model of the idle `session` is away. */
async function away(session, act) {
  await quiet(session)
  const back = await takeModel(session)
  await act()
  await back()
}
/** `act` makes a turn of `session` fail; any board change follows, as in real use. */
async function fails(session, act, where) {
  const { ended } = await history(session)
  await act()
  await when(async () => (await history(session)).ended > ended, where + ': its turn fails')
  await sleep(1_500)
  await call(main, 'taskboard_memo', { text: next('memo') })
  await idle(session)
}
/** Each event comes on its own; a return, which need not wake anyone, comes with the question. */
async function arrive(session, [permission, question, result]) {
  await fails(session, async () => fake.enqueue(permission), 'the request')
  await fails(session, async () => fake.enqueue(result, question), 'the return and the question')
}
const request = (worker, type = E.permission, more = {}) => offerEvent(fake, type, { worker, approvalId: requestId('away'), ...more })
const readTimes = async (session, event) => (await admitted(h, session, event.eventId)).length
const ANSWERS = Object.freeze({
  [E.permission]: (event, worker) => [RAW.approvalAnswer, { sessionId: worker, approvalId: event.payload.approvalId, offerId: event.payload.offerId, answer: { decision: 'allow', risk: 'low', reason: 'fbtest' } }],
  [E.question]: (event, worker) => [RAW.questionAnswer, { sessionId: worker, questionId: event.payload.approvalId, offerId: event.payload.offerId, answers: [{ id: 'fbtest-q', selected: [], custom: 'fbtest' }] }],
})
/** `session` answers `event`; answers {value, sent}: the tool's answer and what reached X. */
async function answer(session, event, worker, taskId) {
  const [raw, args] = ANSWERS[event.type](event, worker)
  const name = nameOf(target, raw)
  await waitTools(h, session, [name], 'its answer tool')
  const before = fake.callsOf(raw).length
  const out = await h.call('call', { sessionId: session, name, via: 'native', args: { ...args, ...(taskId ? { taskId } : {}) } })
  return { value: out.value, sent: fake.callsOf(raw).slice(before).map((one) => one.args) }
}
async function answeredOnce(session, event, worker, taskId, where) {
  const { value, sent } = await answer(session, event, worker, taskId)
  assert.equal(value?.ok, true, where + ': ' + json(value))
  assert.equal(sent.length, 1, where + ': sent once')
}

test('RV7-T1-DT a task\'s session: a worker\'s request, question and return, its manager\'s message and an added requirement are each read once after the model is back; it answers the request and the question, each sent once', OPTIONS, async () => {
  const task = await ledTask()
  const worker = newWorker()
  await attach(project.session, task.id, worker)
  const events = [request(worker), request(worker, E.question), resultEvent(fake, { worker })]
  const [message, addition] = [next('the manager says'), next('one more requirement')]
  await away(task.session, async () => {
    await arrive(task.session, events)
    await fails(task.session, () => call(project.session, 'taskboard_task', { action: 'message', taskId: task.id, text: message }), 'message')
    await fails(task.session, () => call(project.session, 'taskboard_append', { id: task.id, text: addition }), 'addition')
    for (const event of events) assert.equal(await readTimes(task.session, event), 0, 'harness: not read yet')
  })
  for (const event of events) assert.equal(await readTimes(task.session, event), 1, event.type)
  for (const words of [message, addition]) assert.equal((await carrying(task.session, words)).filter((one) => one.wakes.length > 0 && !/needs? your follow-up/.test(one.text)).length, 1, words)
  for (const event of events.slice(0, 2)) await answeredOnce(task.session, event, worker, task.id, event.type)
})

test('RV7-T1-DT a Project\'s session: the request, question and return of a worker of its task without a session, and main\'s message, are each read once after the model is back', OPTIONS, async () => {
  const { created: [{ id }] } = await call(project.session, 'taskboard_add', { tasks: [{ title: next('task'), ...CARD, status: 'blocked', block: { reason: 'fbtest', hook: { kind: 'time', at: FAR } } }] })
  assert.equal((await taskOf(id)).taskSessionId ?? null, null, 'harness: no session')
  const worker = newWorker()
  await attach(project.session, id, worker)
  const events = [request(worker), request(worker, E.question), resultEvent(fake, { worker })]
  const message = next('main says')
  await away(project.session, async () => {
    await arrive(project.session, events)
    await fails(project.session, () => call(main, 'taskboard_project_message', { project: project.id, text: message }), 'message')
  })
  for (const event of events.slice(0, 2)) assert.equal(await readTimes(project.session, event), 1, event.type)
  // The board tells a manager of its worker's return in a message of its own.
  assert.equal((await carrying(project.session, events[2].payload.finalMessage.text)).length, 1, 'the return')
  assert.equal((await carrying(project.session, message)).length, 1, 'main\'s message')
})

test('RV7-T1-DT main: the request, question and return of a session no task holds are each read once after the model is back; main answers the request and the question, each sent once', OPTIONS, async () => {
  const worker = newWorker()
  const events = [request(worker), request(worker, E.question), resultEvent(fake, { worker })]
  await away(main, () => arrive(main, events))
  for (const event of events) assert.equal(await readTimes(main, event), 1, event.type)
  for (const event of events.slice(0, 2)) await answeredOnce(main, event, worker, undefined, event.type)
})

test('RV7-T2-DT requests that came while the model was away and were settled, retired or replaced meanwhile: the task\'s answer is refused, nothing sent; the replacing offer is answered', OPTIONS, async () => {
  const task = await ledTask()
  const worker = newWorker()
  await attach(project.session, task.id, worker)
  const [settled, retired, first] = [request(worker), request(worker), request(worker)]
  const second = offerEvent(fake, E.permission, { worker, approvalId: first.payload.approvalId, revision: K1.OFFER_ID.firstRevision + 1 })
  await away(task.session, async () => {
    await fails(task.session, async () => fake.enqueue(settled, retired, first), 'the requests')
    fake.enqueue(settlementEvent(fake, { worker, approvalId: settled.payload.approvalId }), retirementEvent(fake, { worker, retiredEventId: retired.eventId }))
    await fails(task.session, async () => fake.enqueue(second), 'the replacing offer')
  })
  for (const [name, event] of Object.entries({ settled, retired, replaced: first })) {
    const { value, sent } = await answer(task.session, event, worker, task.id)
    assert.deepEqual([value?.ok, sent], [false, []], name + ': ' + json(value))
  }
  await answeredOnce(task.session, second, worker, task.id, 'the replacing offer')
})

test('RV7-ROW4 one message held a reminder and a worker\'s request when its turn failed; the reminder is over since (its manager blocked the task): the request is not lost: read once, then answered', OPTIONS, async () => {
  const task = await ledTask()
  const worker = newWorker()
  await attach(project.session, task.id, worker)
  await quiet(task.session)
  const event = request(worker)
  // Both wait for the end of a running turn: its end brings the next reminder (the task's report starts the count anew).
  await call(task.session, 'taskboard_report_own', { taskId: task.id, text: next('report') })
  await h.call('oaOwnerSays', { sessionId: task.session, text: next('look again'), hold: true })
  await when(() => h.call('oaHeld', { sessionId: task.session }), 'a turn runs')
  fake.enqueue(event)
  const recordsOfTask = async () => (await h.call('w03Queue')).filter((record) => record.target?.sessionId === task.session)
  await when(async () => (await recordsOfTask()).some((record) => json(record).includes(event.eventId)), 'the request waits')
  const back = await takeModel(task.session)
  await fails(task.session, async () => {
    const { ended } = await history(task.session)
    await h.call('oaRelease', { sessionId: task.session })
    await when(async () => (await history(task.session)).ended > ended, 'the running turn ends')
    await when(async () => (await history(task.session)).ended > ended + 1, 'the next one fails')
  }, 'both')
  const all = await recordsOfTask()
  const its = all.find((record) => json(record).includes(event.eventId))
  const together = all.filter((record) => its?.messageId && record.messageId === its.messageId)
  assert.ok(together.some((record) => record.source === 'fishball-taskboard' && record.key.includes(task.id)), 'harness: one message held both: ' + json(together.map(({ source, key }) => [source, key])))
  await call(project.session, 'taskboard_update', { id: task.id, status: 'blocked', block: { reason: 'fbtest', hook: { kind: 'time', at: FAR } } })
  await sleep(1_500)
  await back()
  assert.equal(await readTimes(task.session, event), 1, 'the request')
  await answeredOnce(task.session, event, worker, task.id, 'the request')
})

test('RV7-T1-ST an answer of the owner that went back to its card because the turn failed is not read when the model is back; sent again it is read once', OPTIONS, async () => {
  const task = await ledTask()
  const words = next('my answer')
  const asked = next('which one')
  await call(task.session, 'ask_user', { taskId: task.id, context: 'fbtest', questions: [{ id: 'q1', question: asked, options: [{ label: 'One' }, { label: 'Two' }] }] })
  const card = async () => (await frame(h)).cards.find((one) => one.questions?.some(({ question }) => question === asked))
  const send = async () => {
    const { sessionId, cardId } = await card()
    const out = await answerRoute(h, { sessionId, cardId, answers: [{ id: 'q1', selected: ['Two'], custom: words }] })
    assert.equal(out.status, 200, json(out.json))
  }
  await away(task.session, async () => {
    await fails(task.session, send, 'the answer')
    await when(card, 'the card is back')
  })
  assert.deepEqual(await carrying(task.session, words), [], 'not read: the owner has it back')
  await send()
  await when(async () => (await carrying(task.session, words)).length > 0, 'sent again')
  await sleep(2_000)
  assert.equal((await carrying(task.session, words)).length, 1, 'once')
})
