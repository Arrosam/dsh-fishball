/**
 * RV7-T1 / T2, real core and real board, black box. The owner's rule (card question-f916811e, 2026-12-24, "不改，出错就丢掉"; keeps the
 * decision of 2026-11-14): when a turn ends in an error, the messages that were part of it are dropped, also when the model never
 * read them. None is read later, neither from the copy DSH gives back to its inbox nor from one queued anew; nothing is ever read
 * twice. A message no failed turn had taken stays queued and is read once. A lost request is still open: core's reminder of
 * undecided requests names it, and its session answers it, sent once; a settled, retired or replaced offer is not answerable. An
 * answer that went back to its card is read only when the owner sends it again, once.
 *
 * A session's turns fail here in two ways: DSH does not know its model (it fails before the message is in the history, and DSH
 * gives the message back to its inbox), or the model does not support the chosen effort (DSH keeps no copy). After the model is
 * back the owner says a word, twice, and nothing dropped is read in either turn. Every message with the words counts (`reads`).
 * ("Go on" facts: ./ps1-worker-project-start.test.mjs RV6-S5.)
 *
 * Techniques: DT (how it fails x what came first x whose session), state transitions (model away -> arrives, fails -> back ->
 * nothing read -> answered / sent again).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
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
  // Main takes DSH's default model up at its first turn; what is chosen for it afterwards stands.
  await h.call('oaOwnerSays', { sessionId: main, text: next('hello') })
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
/** How a session's turns fail: what is chosen for it, and DSH's error code of such a turn (undefined: any). */
const AWAY = Object.freeze({
  'a model DSH does not know': { choose: (good) => ({ provider: good.provider, model: 'fbtest-no-such-model' }) },
  'an effort the model does not support': { choose: (good) => ({ provider: good.provider, model: good.model, reasoningEffort: 'fbtest-no-such-effort' }), code: 'UNSUPPORTED_REASONING_EFFORT' },
})
const UNKNOWN = 'a model DSH does not know'
/** The turns of `session` fail (`way`) from now on; answers what brings its model back: the owner then says a word, twice. */
async function takeModel(session, way = UNKNOWN) {
  const good = await h.call('oaModel', { sessionId: session })
  await h.call('oaSelectModel', { sessionId: session, ...AWAY[way].choose(good) })
  return async () => {
    await h.call('oaSelectModel', { sessionId: session, ...good })
    for (let i = 0; i < 2; i += 1) {
      const words = next('the owner says')
      await h.call('oaOwnerSays', { sessionId: session, text: words })
      await when(async () => (await carrying(session, words)).length > 0, 'the owner\'s words are read')
      await sleep(2_000)
      await idle(session)
    }
  }
}
/** `act` runs while the turns of the idle `session` fail. */
async function away(session, act, way) {
  await quiet(session)
  const back = await takeModel(session, way)
  await act()
  await back()
}
/** `act` makes a turn of `session` end in an error; any board change follows, as in real use. */
async function fails(session, act, where, way = UNKNOWN) {
  const { ended } = await history(session)
  await act()
  await when(async () => (await history(session)).ended > ended, where + ': its turn fails')
  const { ends } = await history(session)
  assert.equal(ends.at(-1).kind, 'error', 'harness: ' + where + ': ' + json(ends.at(-1)))
  if (AWAY[way].code) assert.equal(ends.at(-1).code, AWAY[way].code, 'harness: ' + where)
  await sleep(1_500)
  await call(main, 'taskboard_memo', { text: next('memo') })
  await idle(session)
}
const request = (worker, type = E.permission, more = {}) => offerEvent(fake, type, { worker, approvalId: requestId('away'), ...more })
const readTimes = async (session, event) => (await admitted(h, session, event.eventId)).length
const ANSWERS = Object.freeze({
  [E.permission]: (event, worker) => [RAW.approvalAnswer, { sessionId: worker, approvalId: event.payload.approvalId, offerId: event.payload.offerId, answer: { decision: 'allow', risk: 'low', reason: 'fbtest' } }],
  [E.question]: (event, worker) => [RAW.questionAnswer, { sessionId: worker, questionId: event.payload.approvalId, offerId: event.payload.offerId, answers: [{ id: 'fbtest-q', selected: [], custom: 'fbtest' }] }],
})
/**
 * How many messages of the session hold the words, whatever else they are. The words of a return and the code of a failure also stand
 * in every later status line of the board (`last report (...)`, `leadFailure`), which is its state now and not that message:
 * those are counted by the event's own record, or by the sentence only the message has.
 */
const reads = async (session, words) => (await carrying(session, words)).length
/** Messages in which the board tells a manager of that return (the words outside a status line). */
const returnTold = async (session, { payload: { finalMessage: { text } } }) => (await carrying(session, text)).filter((one) => one.text.replaceAll(/last report \([^)]*\) "[^"]*"/g, '').includes(text)).length
/** X still lists the request as open, so core's reminder can name it. */
const stillOpen = (worker, ...events) => fake.box.requests.set(worker, events.map((event) => event.payload))
/** Core's reminder of undecided requests names `event` to `session`. */
const remindedOf = (session, event) => when(async () => (await h.call('w03Deliveries', { sessionId: session })).deliveries.some((one) => one.all.some((item) => item.origin === WAKE_ORIGIN.pendingRequest && (item.text || one.text).includes(event.payload.approvalId))), 'reminded of ' + event.payload.approvalId)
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

/** What comes for a task's session, by name, each in a failing turn of its own (a return need not wake, so it comes with the question). */
function arrivalsFor(task, worker) {
  const [permission, question, result] = [request(worker), request(worker, E.question), resultEvent(fake, { worker })]
  const [message, addition] = [next('the manager says'), next('one more requirement')]
  return {
    events: [permission, question, result],
    words: { 'the manager\'s message': message, 'the added requirement': addition },
    'the manager\'s message': () => call(project.session, 'taskboard_task', { action: 'message', taskId: task.id, text: message }),
    'an added requirement': () => call(project.session, 'taskboard_append', { id: task.id, text: addition }),
    'a worker\'s request': async () => fake.enqueue(permission),
    'a worker\'s question and return': async () => fake.enqueue(result, question),
  }
}
const KINDS = Object.freeze(['the manager\'s message', 'an added requirement', 'a worker\'s request', 'a worker\'s question and return'])
for (const way of Object.keys(AWAY)) for (const first of KINDS.slice(0, 3)) test('RV7-T1-DT a task\'s session, ' + way + ', ' + first + ' comes first: the manager\'s message, the added requirement, the worker\'s request, question and return were each in a failed turn: none is ever read; a reminder names the request and the question, and it answers each, sent once', OPTIONS, async () => {
  const task = await ledTask()
  const worker = newWorker()
  await attach(project.session, task.id, worker)
  const arrivals = arrivalsFor(task, worker)
  const { events, words } = arrivals
  stillOpen(worker, ...events.slice(0, 2))
  await away(task.session, async () => {
    for (const kind of [first, ...KINDS.filter((other) => other !== first)]) await fails(task.session, arrivals[kind], kind, way)
  }, way)
  const read = { ...Object.fromEntries(await Promise.all(events.map(async (event) => [event.type, await readTimes(task.session, event)]))), ...Object.fromEntries(await Promise.all(Object.entries(words).map(async ([name, text]) => [name, await reads(task.session, text)]))) }
  assert.deepEqual(read, Object.fromEntries(Object.keys(read).map((name) => [name, 0])), 'none is read')
  for (const event of events.slice(0, 2)) {
    await remindedOf(task.session, event)
    await answeredOnce(task.session, event, worker, task.id, event.type)
  }
  fake.box.requests.delete(worker)
})

for (const way of Object.keys(AWAY)) for (const wordsFirst of [true, false]) test('RV7-T1-DT a Project\'s session, ' + way + ', ' + (wordsFirst ? 'main\'s message' : 'a worker\'s request') + ' comes first: neither main\'s message nor the request, question and return of a worker of its task without a session is ever read', OPTIONS, async () => {
  const { created: [{ id }] } = await call(project.session, 'taskboard_add', { tasks: [{ title: next('task'), ...CARD, status: 'blocked', block: { reason: 'fbtest', hook: { kind: 'time', at: FAR } } }] })
  assert.equal((await taskOf(id)).taskSessionId ?? null, null, 'harness: no session')
  const worker = newWorker()
  await attach(project.session, id, worker)
  const [permission, question, result] = [request(worker), request(worker, E.question), resultEvent(fake, { worker })]
  const message = next('main says')
  const steps = [['message', () => call(main, 'taskboard_project_message', { project: project.id, text: message })], ['request', async () => fake.enqueue(permission)]]
  await away(project.session, async () => {
    for (const [name, act] of wordsFirst ? steps : steps.toReversed()) await fails(project.session, act, name, way)
    await fails(project.session, async () => fake.enqueue(result, question), 'question and return', way)
  }, way)
  assert.deepEqual([await reads(project.session, message), await readTimes(project.session, permission), await readTimes(project.session, question), await returnTold(project.session, result)], [0, 0, 0, 0], 'message, request, question, return')
})

for (const way of Object.keys(AWAY)) test('RV7-T1-DT main, ' + way + ': the request, question and return of a session no task holds are never read; a reminder names the request and the question, and main answers each, sent once', OPTIONS, async () => {
  const worker = newWorker()
  const events = [request(worker), request(worker, E.question), resultEvent(fake, { worker })]
  stillOpen(worker, ...events.slice(0, 2))
  await away(main, async () => {
    await fails(main, async () => fake.enqueue(events[0]), 'the request', way)
    await fails(main, async () => fake.enqueue(events[2], events[1]), 'question and return', way)
  }, way)
  for (const event of events) assert.equal(await readTimes(main, event), 0, event.type)
  for (const event of events.slice(0, 2)) {
    await remindedOf(main, event)
    await answeredOnce(main, event, worker, undefined, event.type)
  }
  fake.box.requests.delete(worker)
})

for (const way of Object.keys(AWAY)) test('RV7-T1-ST the notice of a task session\'s abnormal end reaches its Project in a turn that fails too, ' + way + ': the Project never reads it', OPTIONS, async () => {
  const task = await ledTask()
  const code = next('FBT').replace(/\W+/g, '_')
  await quiet(task.session, project.session)
  await away(project.session, () => fails(project.session, async () => {
    await h.call('queue', { sessionId: task.session, scripts: [[{ fail: code }]] })
    await h.call('oaOwnerSays', { sessionId: task.session, text: next('go on') })
  }, 'the notice', way), way)
  assert.equal(await reads(project.session, 'ended abnormally (error ' + code), 0)
})

/** While a turn of `session` runs, `come` brings what waits for its end; the turn then completes and the next one, which holds all of it, fails. */
async function togetherInAFailedTurn(session, come, way = UNKNOWN) {
  await quiet(session)
  await h.call('oaOwnerSays', { sessionId: session, text: next('look again'), hold: true })
  await when(() => h.call('oaHeld', { sessionId: session }), 'a turn runs')
  await come()
  const back = await takeModel(session, way)
  await fails(session, async () => {
    const { ended } = await history(session)
    await h.call('oaRelease', { sessionId: session })
    await when(async () => (await history(session)).ended > ended + 1, 'the next turn ends')
  }, 'the next turn', way)
  return back
}
const waits = (event) => when(async () => (await h.call('w03Queue')).some((record) => json(record).includes(event.eventId)), 'the event waits')

/** An unknown model fails the owner's turn before core gives it what waits, so the request is no part of that turn; an unsupported effort fails it later. */
const TAKEN = Object.freeze({ [UNKNOWN]: false, 'an effort the model does not support': true })
for (const [way, taken] of Object.entries(TAKEN)) test('RV7-T1-ST a worker\'s request waits and the owner\'s own next turn fails, ' + way + ': ' + (taken ? 'that turn had taken it along: never read' : 'that turn never took it: read once afterwards') + '; answered, sent once', OPTIONS, async () => {
  const task = await ledTask()
  const worker = newWorker()
  await attach(project.session, task.id, worker)
  const event = request(worker)
  stillOpen(worker, event)
  const back = await togetherInAFailedTurn(task.session, async () => {
    fake.enqueue(event)
    await waits(event)
    await h.call('oaOwnerSays', { sessionId: task.session, text: next('my own words') })
  }, way)
  const record = (await h.call('w03Queue')).find((one) => json(one).includes(event.eventId))
  assert.equal(record?.outcome !== undefined, taken, 'harness: ' + (taken ? 'part of' : 'no part of') + ' the failed turn: ' + json(record))
  await back()
  assert.equal(await readTimes(task.session, event), taken ? 0 : 1)
  if (taken) await remindedOf(task.session, event)
  await answeredOnce(task.session, event, worker, task.id, 'the request')
  fake.box.requests.delete(worker)
})

test('RV7-T1-EP control: a worker\'s return that waits while a turn runs which then ends in an error was no part of it: it is read afterwards, once', OPTIONS, async () => {
  const task = await ledTask()
  const worker = newWorker()
  await attach(project.session, task.id, worker)
  await quiet(task.session)
  const event = resultEvent(fake, { worker })
  await h.call('queue', { sessionId: task.session, scripts: [[{ fail: 'QUOTA' }]] })
  await h.call('oaOwnerSays', { sessionId: task.session, text: next('look again'), hold: true })
  await when(() => h.call('oaHeld', { sessionId: task.session }), 'a turn runs')
  fake.enqueue(event)
  await waits(event)
  const { ended } = await history(task.session)
  await h.call('oaRelease', { sessionId: task.session })
  await when(async () => (await history(task.session)).ended > ended, 'it ends')
  assert.equal((await history(task.session)).ends[ended].kind, 'error', 'harness: in an error')
  await when(async () => await readTimes(task.session, event) > 0, 'the return is read')
  await h.call('oaOwnerSays', { sessionId: task.session, text: next('once more') })
  await sleep(3_000)
  await idle(task.session)
  assert.equal(await readTimes(task.session, event), 1, 'once')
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

test('RV7-ROW4 one message held a reminder and a worker\'s request when its turn failed, and the reminder is over since (its manager blocked the task): neither is ever read; the request is named by a reminder and answered', OPTIONS, async () => {
  const task = await ledTask()
  const worker = newWorker()
  await attach(project.session, task.id, worker)
  await quiet(task.session)
  const event = request(worker)
  // The running turn's end brings the next follow-up of the board (the task's report starts the count anew), the request waits for it.
  const back = await togetherInAFailedTurn(task.session, async () => {
    await call(task.session, 'taskboard_report_own', { taskId: task.id, text: next('report') })
    fake.enqueue(event)
    await waits(event)
  })
  // Listed as open from now on only: core's own reminder would otherwise travel in that message too.
  stillOpen(worker, event)
  const all = (await h.call('w03Queue')).filter((record) => record.target?.sessionId === task.session)
  const its = all.find((record) => json(record).includes(event.eventId))
  const together = all.filter((record) => its?.messageId && record.messageId === its.messageId)
  assert.ok(together.some((record) => record.source === 'fishball-taskboard' && record.key.includes(task.id)), 'harness: one message held both: ' + json(together.map(({ source, key }) => [source, key])))
  await call(project.session, 'taskboard_update', { id: task.id, status: 'blocked', block: { reason: 'fbtest', hook: { kind: 'time', at: FAR } } })
  await sleep(1_500)
  const before = await reads(task.session, 'your follow-up')
  await back()
  assert.deepEqual([await readTimes(task.session, event), await reads(task.session, 'your follow-up') - before], [0, 0], 'the request, the reminder')
  await remindedOf(task.session, event)
  await answeredOnce(task.session, event, worker, task.id, 'the request')
  fake.box.requests.delete(worker)
})

for (const [name, withEvent, way] of [['alone', false, UNKNOWN], ['alone', false, 'an effort the model does not support'], ['in one message with a worker\'s request', true, UNKNOWN]]) test('RV7-T1-ST an answer of the owner, ' + name + ', in a turn that fails, ' + way + ': it goes back to its card and is not read when the model is back; sent again it is read once' + (withEvent ? '; the request is not read either, and answerable' : ''), OPTIONS, async () => {
  const task = await ledTask()
  const worker = newWorker()
  await attach(project.session, task.id, worker)
  const event = request(worker)
  const words = next('my answer')
  const asked = next('which one')
  await call(task.session, 'ask_user', { taskId: task.id, context: 'fbtest', questions: [{ id: 'q1', question: asked, options: [{ label: 'One' }, { label: 'Two' }] }] })
  const card = async () => (await frame(h)).cards.find((one) => one.questions?.some(({ question }) => question === asked))
  const send = async () => {
    const { sessionId, cardId } = await card()
    const out = await answerRoute(h, { sessionId, cardId, answers: [{ id: 'q1', selected: ['Two'], custom: words }] })
    assert.equal(out.status, 200, json(out.json))
  }
  if (withEvent) {
    stillOpen(worker, event)
    const back = await togetherInAFailedTurn(task.session, async () => { fake.enqueue(event); await waits(event); await send() }, way)
    await when(card, 'the card is back')
    await back()
    assert.equal(await readTimes(task.session, event), 0, 'the request')
  } else await away(task.session, async () => {
    await fails(task.session, send, 'the answer', way)
    await when(card, 'the card is back')
  }, way)
  assert.equal(await reads(task.session, words), 0, 'not read: the owner has it back')
  await send()
  await when(async () => await reads(task.session, words) > 0, 'sent again')
  await sleep(2_000)
  assert.equal(await reads(task.session, words), 1, 'once')
  if (!withEvent) return
  await remindedOf(task.session, event)
  await answeredOnce(task.session, event, worker, task.id, 'the request')
  fake.box.requests.delete(worker)
})
