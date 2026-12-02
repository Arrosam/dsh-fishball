import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep, until } from 'fishball-test-helpers/wait'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { FORM, batch, batchAnswers, freeBatch, freeAnswers } from 'fishball-test-helpers/manager-question-cards'
import { openHost, openSdk, sdkMissing } from './ptc-host.mjs'

const id = 'MGR-QUESTION'

const HOST = Object.freeze({
  tempPrefix: 'fishball-question-cards-', service: 'fishballInstance', timeout: 30_000,
  callBudget: 3_000, get: 'GET', post: 'POST', userMessage: 'user/message', user: 'user',
  carrierDescription: 'Open a question card without waiting', namespace: 'tools',
  answerPrefix: 'Fishball question card answer: ',
  /**
   * R2 (the lead, 2026-11-29): a readable summary, a blank line, then the envelope as the last line.
   * Merged send (the user, 2026-11-30, G): the envelope is {cards: [{cardId, answers}]} for every accepted
   * request, a legacy one-card {cardId, answers} request included.
   */
  summary: Object.freeze({ answered: 'Answered: ', skipped: 'Skipped: ', arrow: ' → ', join: ', ', blank: '\n\n', line: '\n' }),
  model: { provider: 'question-card-fixture', model: 'scripted' }, reply: 'Answer received.',
})
const LONG = Object.freeze({
  notes: { ...FORM.free, id: 'notes' },
  skipped: { id: 'release-date', question: 'When should the release start?', options: [{ label: 'Today' }] },
})
/** ask_user_withdraw (the user, 2026-11-28: Fishball may withdraw questions it asked). */
const WITHDRAW = Object.freeze({
  tool: 'ask_user_withdraw', unknownCard: 'unknown-card', expired: 'expired', conflict: 409,
  unknownId: 'fbtest-not-on-this-card',
  /** The description's two promises, found in prose. */
  immediate: /\breturns? (?:\w+ )?immediately\b/i,
  // "ask_user cards" or "question cards": since NO-DIRECT-TO-USER part 2 (2026-11-30) they are the only cards, so
  // the description no longer needs to rule out permission cards or managed sessions' questions (`notOthers` withdrawn).
  ownOnly: /\bonly\b[^.]*\b(?:own|Fishball['’]s)\b[^.]*\b(?:question|ask_user) cards?\b/i,
})
export const options = { skip: sdkMissing, timeout: HOST.timeout }
export const textOf = ({ content }) => content.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n')

export async function withWorld(t, scenario) {
  const sdk = await openSdk(t)
  const home = await mkdtemp(join(await realpath(tmpdir()), HOST.tempPrefix))
  t.after(() => rm(home, { recursive: true, force: true }))
  const main = await import('../../src/main/index.js')
  const { assembleContextFor } = await sdk.host('dsh-agent')
  async function boot(run, { ptc = false, scriptedRuntime, modelHook, autoOpen = true } = {}) {
    const routes = new Map()
    const registerFetch = ({ path, methods, fetch }) => {
      const keys = methods.map((method) => method + ' ' + path)
      for (const key of keys) routes.set(key, fetch)
      return () => keys.forEach((key) => routes.delete(key))
    }
    const { ctx, close } = await openHost(sdk, home, { scriptedRuntime, registerFetch })
    let row
    const requests = await captureModel({ ctx, sdk }, modelHook)
    const mount = async () => {
      await row?.dispose()
      row = ctx.plugin(main, { ptc })
      await row.await()
    }
    const ensure = async () => {
      const sessionId = await ctx.get(HOST.service).manager.ensureSession()
      const manager = ctx.agents.get(sessionId)
      assert.ok(manager, 'Fishball must open its manager session')
      return manager
    }
    const reload = async () => { await mount(); return ensure() }
    const request = (method, path, body) => {
      const fetch = routes.get(method + ' ' + path)
      assert.ok(fetch, 'Fishball must register ' + method + ' ' + path)
      const signal = AbortSignal.timeout(HOST.callBudget)
      return fetch(new Request(FORM.origin + path, { method, signal, body: body === undefined ? undefined : JSON.stringify(body) }))
    }
    const withAsksStream = async (run) => {
      const response = await request(HOST.get, SEAM_PAGE_STREAM.route)
      assert.ok(response.ok, 'page stream request was refused')
      const reader = response.body.getReader()
      const next = async (accept = () => true) => {
        // Other public page topics may arrive before the asks snapshot.
        for (;;) {
          const { value, done } = await reader.read()
          assert.ok(!done, 'page stream closed without the expected asks frame')
          const data = new TextDecoder().decode(value).match(/^data: (.+)$/m)?.[1]
          if (data === undefined) continue
          const { topic, frame } = JSON.parse(data)
          if (topic === SEAM_PAGE_STREAM.topic.asks && accept(frame)) return frame
        }
      }
      try { return await run(next) } finally { await reader.cancel() }
    }
    const snapshot = () => withAsksStream((next) => next())
    const answer = (cardId, answers) => request(HOST.post, FORM.answer, { cardId, answers })
    /** F (the user, 2026-11-30): one batch {cards: [{cardId, answers}, …]}; `post` sends any body as is. */
    const answerCards = (cards) => request(HOST.post, FORM.answer, { cards })
    const post = (body) => request(HOST.post, FORM.answer, body)
    try {
      await mount()
      return await run({ ctx, requests, manager: autoOpen ? await ensure() : undefined, reload, snapshot, answer, answerCards, post, withAsksStream })
    } finally { await close() }
  }
  const inspect = (agent) => agent.ctx.systemPrompt.assemble(assembleContextFor(agent))
  await scenario({ sdk, home, boot, inspect })
}

export async function call(agent, name, args) {
  const id = randomUUID()
  const { results } = await agent.ctx.tools.execute({
    agent, signal: AbortSignal.timeout(HOST.callBudget),
    calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
  })
  assert.equal(results[0]?.callId, id)
  return results[0].result
}

export function cardIdOf(out) {
  assert.equal(out.isError, false, textOf(out))
  const value = JSON.parse(textOf(out))
  assert.ok(typeof value.cardId === 'string' && value.cardId.length > 0, 'tool must return a non-empty card id')
  assert.deepEqual(value, { cardId: value.cardId }, 'tool must not return the answer or other fields')
  return value.cardId
}

export function expectPending({ managerSessionId, cards }, sessionId, expected) {
  assert.equal(managerSessionId, sessionId)
  const pending = cards.filter(({ state }) => state === FORM.open)
  assert.equal(pending.length, expected.length, 'unexpected pending card count')
  for (const { cardId, questions } of expected) {
    const card = pending.find((item) => item.cardId === cardId)
    assert.ok(card, 'expected the same pending card id on the wire: ' + cardId)
    assert.equal(card.handle, cardId)
    assert.equal(card.kind, FORM.kind)
    assert.equal(card.sessionId, sessionId)
    assert.deepEqual(card.questions, questions)
  }
}

export const userMessages = (agent) => agent.session.snapshotEvents()
  .filter(({ type, data }) => type === HOST.userMessage && data.source?.kind === HOST.user).map(({ data }) => data)
const userInputs = ({ messages }) => messages.filter(({ role, source }) => role === HOST.user && source?.kind === HOST.user)

async function captureModel({ ctx, sdk }, onRequest = () => {}) {
  const { LlmAdapter } = await sdk.host('dsh-llm')
  const { default: DefaultModel } = await sdk.host('dsh-agent-default-model')
  const requests = []
  const model = { provider: HOST.model.provider, id: HOST.model.model, name: HOST.model.model, inputModalities: ['text'] }
  ctx.llm.registerAdapter([HOST.model.provider], new (class extends LlmAdapter {
    providerInfo(id) { return { id, name: id } }
    async listModels() { return [model] }
    async resolveModel() { return model }
    async prepareCall() { return { model, stream: (request) => this.stream(request) } }
    async *stream(request) {
      requests.push(request)
      await onRequest(request)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: HOST.reply } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })())
  await ctx.plugin(DefaultModel, HOST.model).await()
  return requests
}

/** `answers` reordered to the order of `questions` (the requirement's order for the summary and the envelope). */
const toQuestionOrder = (questions, answers) => questions.flatMap(({ id: qid }) => answers.filter((answer) => answer.id === qid))

/**
 * G (the user, 2026-11-30): the delivered text of ONE accepted request, from its cards in request order
 * (each {questions, cardId, answers}): one summary line per answered question, card after card, each card's
 * in question order ("Answered: <question> → <labels, custom>" or "Skipped: <question>"), joined by "\n";
 * a blank line; then "Fishball question card answer: " + JSON.stringify({cards: [{cardId, answers}]}), each
 * card's answers in question order.
 */
export function combinedText(entries) {
  const { summary } = HOST
  const lines = entries.flatMap(({ questions, answers }) => toQuestionOrder(questions, answers).map(({ id: qid, selected, custom }) => {
    const { question } = questions.find((item) => item.id === qid)
    const parts = [...selected, ...(custom?.trim() ? [custom.trim()] : [])]
    return parts.length ? summary.answered + question + summary.arrow + parts.join(summary.join) : summary.skipped + question
  }))
  return lines.join(summary.line) + summary.blank + HOST.answerPrefix + JSON.stringify(envelopeOf(entries))
}
const envelopeOf = (entries) => ({ cards: entries.map(({ questions, cardId, answers }) => ({ cardId, answers: toQuestionOrder(questions, answers) })) })

/** R2 for one card: the one-card case of G. */
export const answerText = (questions, { cardId, answers }) => combinedText([{ questions, cardId, answers }])

/** The envelope is the last line, still JSON after the prefix, carrying every card; the whole text is exactly G's. */
export function expectCombinedAnswer(message, entries) {
  assert.equal(message?.role, HOST.user)
  assert.equal(message.source?.kind, HOST.user)
  const text = textOf(message)
  const last = text.split(HOST.summary.line).at(-1)
  assert.ok(last.startsWith(HOST.answerPrefix), 'the envelope must be the last line: ' + JSON.stringify(text))
  assert.deepEqual(JSON.parse(last.slice(HOST.answerPrefix.length)), envelopeOf(entries))
  assert.ok(text.includes(HOST.summary.blank + HOST.answerPrefix), 'a blank line must separate the summary from the envelope: ' + JSON.stringify(text))
  assert.equal(text, combinedText(entries), 'the delivered text is the summary, a blank line, then the envelope')
}

/** One card's answer message (a legacy request, or a {cards} request of one card). */
export const expectUserAnswer = (message, { cardId, answers }, questions) => expectCombinedAnswer(message, [{ questions, cardId, answers }])

caseTest(id, '', 'native Fishball offers only its own ask_user; an ordinary DSH session retains its native question tool', options, (t) => withWorld(t, async ({ boot, home, inspect }) => {
  await boot(async ({ ctx, manager, snapshot }) => {
    const { agent: other } = await ctx.agents.create({ meta: { cwd: home } })
    const offered = async (agent) => (await inspect(agent)).tools.map(({ name }) => name)
    const otherTools = await offered(other)
    assert.ok(otherTools.includes(FORM.legacy), 'ordinary DSH sessions must retain ask_user_question')
    assert.ok(!otherTools.includes(FORM.ask), 'ask_user must not leak to ordinary DSH sessions')
    assert.equal((await call(other, FORM.ask, { questions: freeBatch })).isError, true, 'ordinary direct invocation must be refused')
    const fishballTools = await offered(manager)
    assert.ok(fishballTools.includes(FORM.ask), 'native Fishball must advertise ask_user')
    assert.ok(!fishballTools.includes(FORM.legacy), 'Fishball must not advertise the blocking question tool')
    assert.equal((await call(manager, FORM.legacy, { questions: freeBatch })).isError, true, 'Fishball must reject invocation of the legacy tool')
    expectPending(await snapshot(), manager.id, [])
  })
}))

caseTest(id, '', 'PTC ask_user returns a cardId inside the program before any user answer', options, (t) => withWorld(t, async ({ boot, inspect }) => {
  // Run the installed executor and its SDK dispatch, substituting only the process carrier
  // because a sandboxed macOS test cannot always start the Node carrier's nested Seatbelt.
  const program = 'console.log(JSON.stringify(await tools.' + FORM.ask + '(' + JSON.stringify({ questions: freeBatch }) + ')))'
  let sdkValue
  const scriptedRuntime = async ({ program: received, bindings }) => {
    assert.equal(received, program)
    const binding = bindings.find(({ global }) => global === HOST.namespace)
    assert.equal(typeof binding.functions[FORM.legacy], 'undefined', 'PTC must not bind the blocking question tool')
    assert.equal(typeof binding.functions[FORM.ask], 'function', 'PTC should expose tools.ask_user')
    sdkValue = await binding.functions[FORM.ask]({ questions: freeBatch })
    return { logs: [JSON.stringify(sdkValue)] }
  }
  await boot(async ({ ctx, manager, snapshot, answer }) => {
    const { tools } = await inspect(manager)
    assert.ok(tools.some(({ name }) => name === FORM.program), 'manager must offer the program runner')
    assert.ok(!tools.some(({ name }) => name === FORM.legacy), 'manager must not offer the blocking tool directly')
    const out = await call(manager, FORM.program, { code: program, description: HOST.carrierDescription })
    assert.equal(out.isError, false, textOf(out))
    assert.ok(sdkValue?.cardId, 'the program did not get a card id before submission')
    assert.deepEqual(sdkValue, { cardId: sdkValue.cardId })
    expectPending(await snapshot(), manager.id, [{ cardId: sdkValue.cardId, questions: freeBatch }])
    assert.deepEqual(userMessages(manager), [], 'filing a question must not fabricate user input')

    const skip = [{ id: FORM.free.id, selected: [] }]
    const logs = []
    ctx.logger.exporter({ export: ({ name, type, args }) => logs.push({ name, type, args }) })
    const response = await answer(sdkValue.cardId, skip)
    assert.equal(response.ok, true, 'native empty selection means skipped, not malformed: HTTP ' + response.status + ' ' + await response.text() + '\n' + JSON.stringify(logs))
    await manager.whenIdle()
    expectPending(await snapshot(), manager.id, [])
    assert.equal(userMessages(manager).length, 1, 'one normal user message, excluding DSH context events')
    expectUserAnswer(userMessages(manager)[0], { cardId: sdkValue.cardId, answers: skip }, freeBatch)
  }, { ptc: true, scriptedRuntime })
}))

caseTest(id, '', 'native cards survive reload and restart, and settle once through ordinary user input in the original session', options, (t) => withWorld(t, async ({ boot, home }) => {
  const { sessionId, multi, free } = await boot(async ({ manager, reload, snapshot }) => {
    expectPending(await snapshot(), manager.id, [])
    for (const [label, questions] of [['zero questions', []], ['duplicate question ids', [FORM.first, FORM.free]]]) {
      const result = await call(manager, FORM.ask, { questions })
      assert.equal(result.isError, true, label + ' must not file a card: ' + textOf(result))
      expectPending(await snapshot(), manager.id, [])
    }

    const multi = { cardId: cardIdOf(await call(manager, FORM.ask, { questions: batch })), questions: batch }
    const free = { cardId: cardIdOf(await call(manager, FORM.ask, { questions: freeBatch })), questions: freeBatch }
    assert.notEqual(multi.cardId, free.cardId, 'each card keeps an independent id even when a question id is reused')
    assert.deepEqual(userMessages(manager), [], 'no user answered either card before the returns')
    expectPending(await snapshot(), manager.id, [multi, free])
    const reopened = await reload()
    assert.equal(reopened.id, manager.id)
    expectPending(await snapshot(), reopened.id, [multi, free])
    return { sessionId: manager.id, multi, free }
  })

  await boot(async ({ ctx, manager, requests: modelInputs, snapshot, answer, withAsksStream }) => {
    const { agent: other } = await ctx.agents.create({ meta: { cwd: home } })
    const initialUserMessageCount = userMessages(manager).length
    assert.equal(manager.id, sessionId)
    expectPending(await snapshot(), sessionId, [multi, free])

    // Invalid answers leave both cards untouched, so a legacy full batch can still settle one.
    for (const [label, cardId, answers] of [
      ['unknown card', randomUUID(), batchAnswers],
      ['empty answer batch', multi.cardId, []],
      ['duplicate question id', multi.cardId, [batchAnswers[0], batchAnswers[0]]],
      ['answers belong to another card', free.cardId, batchAnswers],
      ['malformed selected field', free.cardId, [{ id: FORM.free.id, selected: FORM.text }]],
    ]) {
      assert.equal((await answer(cardId, answers)).ok, false, label)
      expectPending(await snapshot(), sessionId, [multi, free])
      assert.equal(userMessages(manager).length, initialUserMessageCount, label)
    }

    const freePayload = { cardId: free.cardId, answers: freeAnswers }
    await withAsksStream(async (next) => {
      expectPending(await next(), sessionId, [multi, free])
      assert.equal((await answer(freePayload.cardId, freePayload.answers)).ok, true, 'the later-filed card should settle first')
      const settled = await next(({ cards }) => !cards.some(({ cardId, state }) => cardId === free.cardId && state === FORM.open))
      expectPending(settled, sessionId, [multi])
    })
    await manager.whenIdle()
    assert.equal(userMessages(manager).length, initialUserMessageCount + 1)
    expectUserAnswer(userMessages(manager).at(-1), freePayload, freeBatch)
    assert.equal(modelInputs.length, 1, 'answer must enter the normal manager model turn')
    assert.equal(modelInputs[0].sessionId, sessionId)
    expectUserAnswer(userInputs(modelInputs[0]).at(-1), freePayload, freeBatch)
    assert.deepEqual(userMessages(other), [], 'another session must not receive the answer')

    const multiPayload = { cardId: multi.cardId, answers: batchAnswers }
    assert.equal((await answer(multiPayload.cardId, multiPayload.answers)).ok, true)
    await manager.whenIdle()
    expectPending(await snapshot(), sessionId, [])
    assert.equal(userMessages(manager).length, initialUserMessageCount + 2)
    expectUserAnswer(userMessages(manager).at(-1), multiPayload, batch)
    assert.equal((await answer(multiPayload.cardId, multiPayload.answers)).ok, false, 'settled cards refuse replay')
    assert.equal(userMessages(manager).length, initialUserMessageCount + 2)
  })

  await boot(async ({ manager, snapshot }) => {
    assert.equal(manager.id, sessionId)
    expectPending(await snapshot(), sessionId, [])
    expectUserAnswer(userMessages(manager).at(-2), { cardId: free.cardId, answers: freeAnswers }, freeBatch)
    expectUserAnswer(userMessages(manager).at(-1), { cardId: multi.cardId, answers: batchAnswers }, batch)
  })
}))

caseTest(id, '', 'a four-question batch returns before submission and delivers one user message including the skipped id', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, snapshot, answer }) => {
    const questions = [...batch, LONG.notes, LONG.skipped]
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
    expectPending(await snapshot(), manager.id, [{ cardId, questions }])
    assert.deepEqual(userMessages(manager), [], 'filing the card does not fabricate user input')

    const answers = [...batchAnswers, { id: LONG.notes.id, selected: [], custom: FORM.text }, { id: LONG.skipped.id, selected: [] }]
    const response = await answer(cardId, answers)
    assert.ok(response.ok, 'the complete reply should accept an empty selection for the skipped id')
    await manager.whenIdle()
    expectPending(await snapshot(), manager.id, [])
    assert.equal(userMessages(manager).length, 1, 'the batch must emit one ordinary user message')
    expectUserAnswer(userMessages(manager)[0], { cardId, answers }, questions)
    assert.equal((await answer(cardId, answers)).ok, false, 'the settled batch refuses replay')
    assert.equal(userMessages(manager).length, 1, 'replay must not emit a second user message')
  })
}))

caseTest(id, '', 'singleton submissions reach the manager in order of submission while unanswered questions stay visible', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, requests, snapshot, answer, withAsksStream }) => {
    const questions = [...batch, LONG.notes, LONG.skipped]
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
    const pending = (frame, remaining) => expectPending(frame, manager.id, remaining.length ? [{ cardId, questions: remaining }] : [])
    const notes = { id: LONG.notes.id, selected: [], custom: FORM.text }
    const skip = { id: LONG.skipped.id, selected: [] }
    const accepted = []
    const submit = async (item) => {
      const answers = [item]
      const response = await answer(cardId, answers)
      assert.ok(response.ok, 'singleton answer must be accepted before the rest: HTTP ' + response.status + ' ' + await response.text())
      await manager.whenIdle()
      accepted.push({ cardId, answers })
      assert.equal(userMessages(manager).length, accepted.length, 'each singleton answer delivers one message before the next answer is sent')
      expectUserAnswer(userMessages(manager).at(-1), accepted.at(-1), questions)
    }

    await withAsksStream(async (next) => {
      pending(await next(), questions)
      await submit(notes)
      pending(await next(({ cards }) => !cards.some((card) => card.cardId === cardId && card.questions?.some(({ id }) => id === notes.id))), [...batch, LONG.skipped])
    })
    assert.equal(requests.length, 1, 'the first answer alone wakes the idle manager')
    assert.equal(requests[0].sessionId, manager.id)
    expectUserAnswer(userInputs(requests[0]).at(-1), accepted[0], questions)

    const [first, second] = batchAnswers
    const remaining = [...batch, LONG.skipped]
    for (const [label, answers] of [
      ['same answer replay', [notes]],
      ['conflicting replay', [{ id: notes.id, selected: [] }]],
      ['unknown question id', [{ ...notes, id: randomUUID() }]],
      ['duplicate pending question id', [first, first]],
    ]) {
      await answer(cardId, answers)
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, accepted.length, label + ' must not generate a user message')
      pending(await snapshot(), remaining)
    }

    await submit(skip)
    pending(await snapshot(), batch)
    await submit(second)
    pending(await snapshot(), [FORM.first])
    await submit(first)
    pending(await snapshot(), [])
    assert.equal(requests.length, accepted.length)
  })
}))

// Updated for the final delivery rule (the user, 2026-11-30, R4): the answer is steered like the composer; a steer
// DSH refuses refuses the POST (409 operation-failed) and leaves the question pending, so a sibling still answers.
caseTest(id, '', 'a refused steer leaves that question pending (409 operation-failed) when a sibling is answered', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, answer, snapshot }) => {
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: batch }))
    const [first, second] = batchAnswers
    const steer = t.mock.method(manager, 'steer', () => { throw new Error('Fixture refused steer') })
    try {
      const refused = await answer(cardId, [first])
      assert.equal(refused.ok, false, 'the refused steer must not report success')
      assert.equal(refused.status, 409)
      assert.deepEqual(await refused.json(), { ok: false, code: 'operation-failed' })
      assert.ok(steer.mock.callCount() >= 1, 'the valid answer must have reached the steer')
    } finally { steer.mock.restore() }
    expectPending(await snapshot(), manager.id, [{ cardId, questions: batch }])
    assert.deepEqual(userMessages(manager), [], 'the refused steer did not admit a message')

    const answers = [second]
    const response = await answer(cardId, answers)
    assert.ok(response.ok, 'sibling should still be sent: HTTP ' + response.status + ' ' + await response.text())
    await answersArrived(manager, 1)
    expectPending(await snapshot(), manager.id, [{ cardId, questions: [FORM.first] }])
    assert.equal(userMessages(manager).length, 1, 'only the accepted sibling delivers a message')
    expectUserAnswer(userMessages(manager)[0], { cardId, answers }, batch)

    // R2 retry: the refused answer, sent again, delivers the summary text for that one question.
    const retried = [first]
    assert.ok((await answer(cardId, retried)).ok, 'the refused answer must be accepted on retry')
    await answersArrived(manager, 2)
    assert.equal(userMessages(manager).length, 2)
    expectUserAnswer(userMessages(manager)[1], { cardId, answers: retried }, batch)
  })
}))

// Updated for the final delivery rule (the user, 2026-11-30, R3(c)): DSH empties its queue on restart, so answers
// accepted during a live turn and never admitted come back after a clean restart as returnedAnswers on their card
// (beside the unanswered siblings); nothing is delivered on its own, and re-sending them delivers each once.
const RESTART = [
  { title: 'an answer accepted during a live turn and never admitted comes back after a clean restart as returnedAnswers; its re-send arrives once', questions: freeBatch, submissions: [freeAnswers] },
  { title: 'a queued singleton answer comes back after a clean restart beside its unanswered sibling', questions: batch, submissions: [batchAnswers.slice(1)] },
  { title: 'two queued singleton answers both come back after a clean restart; one re-send delivers both once', questions: [...batch, LONG.notes], submissions: [[batchAnswers[1]], [batchAnswers[0]]] },
]
for (const { title, questions, submissions } of RESTART) {
  caseTest(id, '', title, options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const { sessionId, cardId } = await boot(async ({ manager, requests, answer, snapshot }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
      await busy(sdk, manager, requests)
      for (const answers of submissions) {
        const response = await answer(cardId, answers)
        assert.ok(response.ok, 'live turn should accept the answer: HTTP ' + response.status + ' ' + await response.text())
      }
      assert.deepEqual(answerTexts(manager), [], 'answers must still be unadmitted when shutdown begins')
      void snapshot
      return { sessionId: manager.id, cardId }
    }, { modelHook: holdUntilAbort })

    await boot(async ({ manager, requests, snapshot, answer }) => {
      assert.equal(manager.id, sessionId)
      const returned = submissions.flat()
      // Recovery publishes each send separately, even when both sends belong to the same card.
      const frame = await untilReturned(snapshot, [cardId], (answers) => returned.every(({ id }) => answers.some((answer) => answer.id === id)))
      expectReturned(frame, cardId, questions, returned)
      await sleep(HELD.settleMs)
      await manager.whenIdle()
      assert.deepEqual(answerTexts(manager), [], 'nothing is delivered after the restart on its own')
      assert.equal(answerPrompts(requests).length, 0)
      assert.ok((await answer(cardId, returned)).ok, 'the returned answers can be sent again')
      await answersArrived(manager, 1)
      assert.equal(answerMessages(manager).length, 1)
      expectUserAnswer(answerMessages(manager)[0], { cardId, answers: returned }, questions)
      const rest = questions.filter(({ id: qid }) => !returned.some((item) => item.id === qid))
      expectPending(await snapshot(), sessionId, rest.length ? [{ cardId, questions: rest }] : [])
    })
  }))
}

// ===================================================== ask_user_withdraw (the user, 2026-11-28)
const ids = (questions) => questions.map(({ id }) => id)
const report = (cardId, lists = {}) => ({ ok: true, cardId, withdrawn: [], answered: [], skipped: [], unknown: [], ...lists })
async function withdraw(agent, args) {
  const out = await call(agent, WITHDRAW.tool, args)
  assert.equal(out.isError, false, textOf(out))
  return JSON.parse(textOf(out))
}
/** Withdraw and see the page stream push the shrunk card list (onChange fired). */
async function withdrawLive(withAsksStream, agent, args, remaining) {
  return withAsksStream(async (next) => {
    await next()
    const result = await withdraw(agent, args)
    const pending = remaining.length ? [{ cardId: args.cardId, questions: remaining }] : []
    expectPending(await next(({ cards }) => cards.filter(({ state }) => state === FORM.open).length === pending.length &&
      cards.every((card) => card.cardId !== args.cardId || card.questions.length === remaining.length)), agent.id, pending)
    return result
  })
}
async function expectExpired(answer, cardId, answers) {
  const response = await answer(cardId, answers)
  assert.equal(response.status, WITHDRAW.conflict, 'a late answer for a withdrawn question is refused')
  assert.deepEqual(await response.json(), { ok: false, code: WITHDRAW.expired })
}

caseTest(id, 'withdraw tool', 'ask_user_withdraw is offered to Fishball beside ask_user, never to an ordinary session; it says it returns immediately and touches only Fishball\'s own question cards', options, (t) => withWorld(t, async ({ boot, home, inspect }) => {
  await boot(async ({ ctx, manager }) => {
    const { agent: other } = await ctx.agents.create({ meta: { cwd: home } })
    const fishball = (await inspect(manager)).tools
    const tool = fishball.find(({ name }) => name === WITHDRAW.tool)
    assert.ok(tool, 'Fishball must offer ' + WITHDRAW.tool)
    assert.ok(fishball.some(({ name }) => name === FORM.ask))
    assert.ok(!(await inspect(other)).tools.some(({ name }) => name === WITHDRAW.tool), 'the withdraw tool must not leak to ordinary sessions')
    for (const pattern of [WITHDRAW.immediate, WITHDRAW.ownOnly]) assert.match(tool.description, pattern)
  })
}))

caseTest(id, 'withdraw prompt', 'the PTC manager prompt names ask_user_withdraw in Fishball\'s own guidance', options, (t) => withWorld(t, async ({ boot, inspect }) => {
  await boot(async ({ manager }) => {
    const { sections } = await inspect(manager)
    const prose = sections.filter(({ name }) => !name.startsWith('tools:')).map(({ text }) => text)
    assert.equal(prose.filter((text) => text.includes(WITHDRAW.tool)).length > 0, true, 'no guidance line names ' + WITHDRAW.tool)
  }, { ptc: true, scriptedRuntime: async () => ({ logs: [] }) })
}))

caseTest(id, 'withdraw all', 'omitted questionIds withdraw every pending question: the card leaves the list at once, a repeat is idempotent, nothing reaches the manager, a late answer is expired', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, snapshot, answer, withAsksStream }) => {
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: batch }))
    assert.deepEqual(await withdrawLive(withAsksStream, manager, { cardId }, []), report(cardId, { withdrawn: ids(batch) }))
    assert.deepEqual(await withdraw(manager, { cardId }), report(cardId, { withdrawn: ids(batch) }), 'withdrawing again reports the same ids')
    await expectExpired(answer, cardId, [batchAnswers[0]])
    await manager.whenIdle()
    expectPending(await snapshot(), manager.id, [])
    assert.deepEqual(userMessages(manager), [], 'a withdrawn question never sends an answer message')
  })
}))

caseTest(id, 'withdraw some', 'listed ids are withdrawn once (duplicates count once), ids not on the card are unknown, [] withdraws nothing; the rest still answer normally', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, snapshot, answer, withAsksStream }) => {
    const questions = [...batch, LONG.notes]
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
    assert.deepEqual(await withdraw(manager, { cardId, questionIds: [] }), report(cardId), 'an empty list withdraws nothing')
    expectPending(await snapshot(), manager.id, [{ cardId, questions }])
    const result = await withdrawLive(withAsksStream, manager, { cardId, questionIds: [FORM.first.id, FORM.first.id, WITHDRAW.unknownId] }, [FORM.second, LONG.notes])
    assert.deepEqual(result, report(cardId, { withdrawn: [FORM.first.id], unknown: [WITHDRAW.unknownId] }))
    await expectExpired(answer, cardId, [batchAnswers[0]])
    const sibling = { cardId, answers: [batchAnswers[1]] }
    assert.equal((await answer(cardId, sibling.answers)).ok, true, 'a remaining question still answers')
    await manager.whenIdle()
    expectPending(await snapshot(), manager.id, [{ cardId, questions: [LONG.notes] }])
    assert.equal(userMessages(manager).length, 1, 'only the remaining answer is delivered')
    expectUserAnswer(userMessages(manager)[0], sibling, questions)
  })
}))

caseTest(id, 'withdraw answered and skipped', 'answered and skipped questions stand and are reported, not refused; the rest of the card is withdrawn and it leaves the list', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, snapshot, answer }) => {
    const questions = [...batch, LONG.notes, LONG.skipped]
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
    for (const answers of [[batchAnswers[0]], [{ id: LONG.skipped.id, selected: [] }]]) {
      assert.equal((await answer(cardId, answers)).ok, true)
      await manager.whenIdle()
    }
    const delivered = userMessages(manager).length
    assert.deepEqual(await withdraw(manager, { cardId, questionIds: [FORM.first.id, LONG.skipped.id, FORM.second.id] }),
      report(cardId, { withdrawn: [FORM.second.id], answered: [FORM.first.id], skipped: [LONG.skipped.id] }))
    expectPending(await snapshot(), manager.id, [{ cardId, questions: [LONG.notes] }])
    assert.deepEqual(await withdraw(manager, { cardId }), report(cardId, { withdrawn: [FORM.second.id, LONG.notes.id], answered: [FORM.first.id], skipped: [LONG.skipped.id] }),
      'omitted ids report every question of the card by its state')
    expectPending(await snapshot(), manager.id, [])
    await manager.whenIdle()
    assert.equal(userMessages(manager).length, delivered, 'withdrawing sends nothing to the manager')
  })
}))

caseTest(id, 'withdraw queued answer', 'an answer accepted but not yet delivered counts as answered (a queued skip as skipped)', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const { createUserMessage } = await sdk.host('dsh-llm')
  const holdTurn = async ({ signal }) => { if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })) }
  await boot(async ({ manager, requests, answer }) => {
    const questions = [...batch, LONG.skipped]
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
    manager.steer(createUserMessage({ source: { kind: HOST.user }, content: [{ type: 'text', text: HOST.reply }] }))
    assert.ok(await until(() => requests.length > 0, HOST.callBudget), 'manager did not reach the held model request')
    for (const answers of [[batchAnswers[1]], [{ id: LONG.skipped.id, selected: [] }]]) assert.equal((await answer(cardId, answers)).ok, true)
    assert.deepEqual(await withdraw(manager, { cardId }), report(cardId, { withdrawn: [FORM.first.id], answered: [FORM.second.id], skipped: [LONG.skipped.id] }))
  }, { modelHook: holdTurn })
}))

caseTest(id, 'withdraw unknown card', 'an unknown card id is a refusal, not an error; malformed input is a tool error; nothing changes', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, snapshot }) => {
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: freeBatch }))
    assert.deepEqual(await withdraw(manager, { cardId: randomUUID() }), { ok: false, code: WITHDRAW.unknownCard })
    for (const [label, args] of [
      ['no cardId', {}], ['cardId not a string', { cardId: 1 }], ['questionIds not an array', { cardId, questionIds: FORM.free.id }],
      ['questionIds not strings', { cardId, questionIds: [1] }],
    ]) assert.equal((await call(manager, WITHDRAW.tool, args)).isError, true, label)
    expectPending(await snapshot(), manager.id, [{ cardId, questions: freeBatch }])
  })
}))

caseTest(id, 'withdraw survives restart', 'a withdrawal persists with the card: after a restart the question stays gone, a late answer is expired and its sibling still answers', options, (t) => withWorld(t, async ({ boot }) => {
  const cardId = await boot(async ({ manager }) => {
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: batch }))
    assert.deepEqual(await withdraw(manager, { cardId, questionIds: [FORM.first.id] }), report(cardId, { withdrawn: [FORM.first.id] }))
    return cardId
  })
  await boot(async ({ manager, snapshot, answer }) => {
    expectPending(await snapshot(), manager.id, [{ cardId, questions: [FORM.second] }])
    await expectExpired(answer, cardId, [batchAnswers[0]])
    assert.deepEqual(await withdraw(manager, { cardId, questionIds: [FORM.first.id] }), report(cardId, { withdrawn: [FORM.first.id] }))
    assert.equal((await answer(cardId, [batchAnswers[1]])).ok, true)
    await manager.whenIdle()
    expectPending(await snapshot(), manager.id, [])
    assert.equal(userMessages(manager).length, 1)
    expectUserAnswer(userMessages(manager)[0], { cardId, answers: [batchAnswers[1]] }, batch)
  })
}))

// ===================================================== batched answers (the user, 2026-11-29: R8, R9)
/**
 * R8 black-box rows, from the requirement alone (envelope updated to {cards: [...]} by the merged send,
 * 2026-11-30): one POST {cardId, answers} may carry any non-empty
 * subset of the card's still-pending questions and queues exactly ONE user message (the summary in
 * question order, a blank line, the envelope with the answers in question order); a later send of
 * the rest is accepted. Techniques: BVA over the subset size (1, 2, n-1, n of n = 4), DT over the
 * named questions' states (pending / answered / queued / withdrawn / unknown / duplicate /
 * malformed) -> accepted or the refusal code, ST pending -> partly answered -> answered.
 */
const BATCH = Object.freeze({
  id: 'MGR-QBATCH',
  questions: Object.freeze([...batch, LONG.notes, LONG.skipped]),
  answers: Object.freeze([...batchAnswers, { id: LONG.notes.id, selected: [], custom: FORM.text }, { id: LONG.skipped.id, selected: [] }]),
  code: Object.freeze({ settled: 'already-settled', expired: 'expired', invalid: 'invalid-arguments' }),
  unknownId: 'fbtest-not-a-question-of-this-card',
  /** R9: the old promise, gone; the new ones, found in prose. */
  ownMessage: /\bits own (?:user )?message\b|\banswered independently\b/i,
  together: /\btogether\b|\bone (?:user )?message\b|\bsame (?:user )?message\b/i,
  later: /\blater\b/i,
  skipped: /\bskip/i,
})
/** The answers for `indexes` of BATCH.questions, in the order the indexes are given. */
const answersAt = (indexes) => indexes.map((index) => BATCH.answers[index])
const inQuestionOrder = (answers) => BATCH.questions.flatMap(({ id: qid }) => answers.filter((answer) => answer.id === qid))
const questionsBut = (indexes) => BATCH.questions.filter((_q, index) => !indexes.includes(index))

async function expectRefusal(response, code, label) {
  assert.equal(response.ok, false, label + ': must be refused')
  assert.deepEqual(await response.json(), { ok: false, code }, label)
}

/** Accept `indexes` in one POST; one more user message carrying exactly those, in question order. */
async function sendSubset({ manager, answer }, cardId, indexes, label) {
  const before = userMessages(manager).length
  const response = await answer(cardId, answersAt(indexes))
  assert.ok(response.ok, label + ': HTTP ' + response.status + ' ' + await response.text())
  await manager.whenIdle()
  assert.equal(userMessages(manager).length, before + 1, label + ': exactly one user message per accepted request')
  expectUserAnswer(userMessages(manager).at(-1), { cardId, answers: inQuestionOrder(answersAt(indexes)) }, BATCH.questions)
}

const SUBSETS = [
  ['1 of 4', [2]],
  ['2 of 4, given out of order', [3, 0]],
  ['3 of 4 (neither one nor all)', [1, 3, 0]],
  ['4 of 4 (the legacy full batch), reversed', [3, 2, 1, 0]],
]
for (const [label, indexes] of SUBSETS) {
  caseTest(BATCH.id, 'BVA-01 ' + label, 'a POST naming ' + indexes.length + ' of the 4 pending questions is accepted and queues ONE user message: one summary line per answered question in question order, a blank line, the envelope with those answers in question order; the rest stay pending', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async (world) => {
      const { manager, snapshot } = world
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions: BATCH.questions }))
      await sendSubset(world, cardId, indexes, label)
      const remaining = questionsBut(indexes)
      expectPending(await snapshot(), manager.id, remaining.length ? [{ cardId, questions: remaining }] : [])
    })
  }))
}

caseTest(BATCH.id, 'ST-01 some first, the rest later', 'pending -> two answered in one POST (one message) -> the other two in a later POST (one more message carrying only those two) -> the card leaves the list; a replay of either send is refused already-settled', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async (world) => {
    const { manager, snapshot, answer } = world
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: BATCH.questions }))
    await sendSubset(world, cardId, [1, 3], 'first send')
    expectPending(await snapshot(), manager.id, [{ cardId, questions: questionsBut([1, 3]) }])
    await sendSubset(world, cardId, [2, 0], 'later send')
    expectPending(await snapshot(), manager.id, [])
    assert.equal(userMessages(manager).length, 2)
    for (const indexes of [[1, 3], [0, 2]]) await expectRefusal(await answer(cardId, answersAt(indexes)), BATCH.code.settled, 'replay of ' + indexes)
    await manager.whenIdle()
    assert.equal(userMessages(manager).length, 2, 'a refused replay sends nothing')
  })
}))

caseTest(BATCH.id, 'DT-01 refusals', 'after Q2 is answered and Q4 withdrawn: [Q3,Q2] -> already-settled, [Q3,Q4] -> expired, [Q3,unknown] / [Q3,Q3] / a malformed answer / [] -> invalid-arguments; each refusal changes nothing and sends nothing; [Q3,Q1] is then accepted as one message', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async (world) => {
    const { manager, snapshot, answer } = world
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: BATCH.questions }))
    await sendSubset(world, cardId, [1], 'answer Q2')
    assert.deepEqual(await withdraw(manager, { cardId, questionIds: [LONG.skipped.id] }), report(cardId, { withdrawn: [LONG.skipped.id] }))
    const open = [{ cardId, questions: [FORM.first, LONG.notes] }]
    expectPending(await snapshot(), manager.id, open)
    const delivered = userMessages(manager).length
    for (const [label, answers, code] of [
      ['an answered question beside a pending one', answersAt([2, 1]), BATCH.code.settled],
      ['a withdrawn question beside a pending one', answersAt([2, 3]), BATCH.code.expired],
      ['an unknown question id beside a pending one', [BATCH.answers[2], { id: BATCH.unknownId, selected: [] }], BATCH.code.invalid],
      ['the same pending question twice', answersAt([2, 2]), BATCH.code.invalid],
      ['a malformed answer beside a valid one', [BATCH.answers[0], { id: LONG.notes.id, selected: FORM.text }], BATCH.code.invalid],
      ['no answers', [], BATCH.code.invalid],
    ]) {
      await expectRefusal(await answer(cardId, answers), code, label)
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, delivered, label + ': nothing is sent')
      expectPending(await snapshot(), manager.id, open)
    }
    await sendSubset(world, cardId, [2, 0], 'the remaining pending questions')
    expectPending(await snapshot(), manager.id, [])
  })
}))

caseTest(BATCH.id, 'DT-02 queued', 'while the manager is busy: [Q3,Q1] is queued; the identical retry is a retry (accepted, no second message); [Q1] alone or [Q3,Q2] (naming a queued question) is refused already-settled; [Q4,Q2] is queued too; after the turn exactly two answer messages arrive, in order', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const { createUserMessage } = await sdk.host('dsh-llm')
  const gate = Promise.withResolvers()
  let held = false
  // Only the first model request waits for the gate: the answers stay queued (accepted, not yet delivered).
  const holdFirst = async () => { if (!held) { held = true; await gate.promise } }
  await boot(async ({ manager, requests, answer, snapshot }) => {
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: BATCH.questions }))
    manager.steer(createUserMessage({ source: { kind: HOST.user }, content: [{ type: 'text', text: HOST.reply }] }))
    assert.ok(await until(() => requests.length > 0, HOST.callBudget), 'manager did not reach the held model request')
    const first = answersAt([2, 0])
    for (const label of ['first send', 'identical retry']) {
      const response = await answer(cardId, first)
      assert.ok(response.ok, label + ': HTTP ' + response.status + ' ' + await response.text())
    }
    for (const [label, indexes] of [['a part of the queued reply', [0]], ['a queued question beside a pending one', [2, 1]]]) {
      await expectRefusal(await answer(cardId, answersAt(indexes)), BATCH.code.settled, label)
    }
    const second = answersAt([3, 1])
    assert.ok((await answer(cardId, second)).ok, 'the other two questions are still pending')
    expectPending(await snapshot(), manager.id, [])
    gate.resolve()
    assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length >= 3 }, HOST.timeout), 'the queued answers were not delivered')
    await manager.whenIdle()
    const delivered = userMessages(manager).slice(1)
    assert.equal(delivered.length, 2, 'one message per accepted request; the retry adds none')
    expectUserAnswer(delivered[0], { cardId, answers: inQuestionOrder(first) }, BATCH.questions)
    expectUserAnswer(delivered[1], { cardId, answers: inQuestionOrder(second) }, BATCH.questions)
  }, { modelHook: holdFirst })
}))

caseTest(BATCH.id, 'EP-01 description and persona', 'the ask_user description and Fishball\'s own guidance name the cardId and say answers arrive later, usually together in one message, the rest possibly later; empty selection = skipped; neither says each answer is its own message', options, (t) => withWorld(t, async ({ boot, inspect }) => {
  await boot(async ({ manager }) => {
    const { tools, sections } = await inspect(manager)
    const tool = tools.find(({ name }) => name === FORM.ask)
    assert.ok(tool, 'Fishball must offer ' + FORM.ask)
    const guidance = sections.filter(({ name }) => !name.startsWith('tools:')).flatMap(({ text }) => text.split(HOST.summary.line))
      .filter((line) => line.includes(FORM.ask) && line.includes('cardId'))
    assert.ok(guidance.length > 0, 'no guidance line names ' + FORM.ask + ' and the cardId')
    for (const [label, text] of [['description', tool.description], ['persona', guidance.join(HOST.summary.line)]]) {
      assert.ok(text.includes('cardId'), label + ' must name the cardId: ' + text)
      assert.doesNotMatch(text, BATCH.ownMessage, label + ' still says each answer is its own message')
      for (const pattern of [BATCH.together, BATCH.later, BATCH.skipped]) assert.match(text, pattern, label + ': ' + text)
    }
  })
}))

// ===================================================== merged send (the user, 2026-11-30: F, G, I)
/**
 * Black-box rows from the requirements alone (no implementation file read). POST {cards: [{cardId, answers}, …]}
 * is ONE request: accepted all-or-nothing, and it queues exactly ONE user message for the manager whatever the
 * number of cards (G: every card's summary lines in request order, each card's in question order, a blank
 * line, the envelope {cards: [{cardId, answers}]}). The legacy {cardId, answers} is a one-card batch.
 * Techniques: BVA over the card count (1, 2, 3) and the answered share of each card (some / all); DT over
 * one bad card beside a good one (unknown -> 404 unknown-target, withdrawn -> 409 expired, settled / queued
 * -> 409 already-settled, malformed -> 400 invalid-arguments); EP over the body shape (cards / legacy / neither);
 * ST pending -> queued (exact retry accepted, nothing new) -> delivered -> replay refused, and queued across a
 * restart (recovered once, every card completed). Regression rows B2 / B3 are the user's staging reports.
 */
const MERGED = Object.freeze({
  id: 'MGR-MERGED',
  status: Object.freeze({ unknown: 404, conflict: 409, invalid: 400 }),
  code: Object.freeze({ unknown: 'unknown-target', expired: 'expired', settled: 'already-settled', invalid: 'invalid-arguments' }),
  /** Three cards; B reuses A's first question id ('branch') so grouping by cardId is what tells them apart. */
  specs: Object.freeze([
    Object.freeze({ questions: batch, answers: batchAnswers }),
    Object.freeze({ questions: freeBatch, answers: freeAnswers }),
    Object.freeze({ questions: [LONG.notes, LONG.skipped], answers: [{ id: LONG.notes.id, selected: [], custom: FORM.text }, { id: LONG.skipped.id, selected: [] }] }),
  ]),
  /** I: the old promise, gone; the new ones, found in prose. */
  perCard: /\bone (?:user )?message (?:per|for each|for every) (?:card|cardId)\b|\bper cardId\b|\beach card(?:Id)?\b[^.]*\bits own (?:user )?message\b/i,
  combined: /\b(?:one|a single|single|combined)\b[^.]*\bmessage\b/i,
  everyCard: /\b(?:every|all|each|several)\b[^.]*\bcards?\b|\bcards?\b[^.]*\b(?:every|all|each)\b/i,
  grouped: /\bgroup\w*\b[^.]*\bcardId\b|\bcardId\b[^.]*\bgroup\w*/i,
  questionIds: /\bquestion ids?\b|\bquestion `?id`?s?\b/i,
})
/** File every spec as its own card; returns [{questions, answers, cardId}] in filing order. */
async function fileCards(manager, specs = MERGED.specs) {
  const entries = []
  for (const spec of specs) entries.push({ ...spec, cardId: cardIdOf(await call(manager, FORM.ask, { questions: spec.questions })) })
  return entries
}
/** The request body for `entries` (each answers given in reverse, to show the envelope reorders them). */
const cardsOf = (entries) => entries.map(({ cardId, answers }) => ({ cardId, answers: [...answers].reverse() }))
const pendingOf = (entries) => entries.map(({ cardId, questions }) => ({ cardId, questions }))
async function expectRefused(response, status, code, label) {
  assert.equal(response.status, status, label + ': HTTP status')
  assert.deepEqual(await response.json(), { ok: false, code }, label)
}
/** A quiet pause after delivery, so a second (wrong) message would have arrived. */
const HELD_QUIET_MS = 500
/**
 * Wait until the manager holds `count` user messages and is idle (held replies, 2026-11-30: an accepted reply is
 * handed over only once the manager is idle, so it may arrive after an idle point).
 */
async function delivered(manager, count) {
  assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length >= count }, HOST.timeout), 'expected ' + count + ' user message(s), got ' + userMessages(manager).length)
  await manager.whenIdle()
  await sleep(HELD_QUIET_MS)
  await manager.whenIdle()
}
/** Hold only the first model request, until its turn is aborted; later turns run normally. */
function holdFirstUntilAbort() {
  let first = true
  return async (request) => { if (!first) return; first = false; await holdUntilAbort(request) }
}
const holdUntilAbort = async ({ signal }) => { if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })) }
/** A model hook holding only the first request until `release()`; the manager is busy meanwhile. */
function firstHeld() {
  const gate = Promise.withResolvers()
  let held = false
  return { hook: async () => { if (!held) { held = true; await gate.promise } }, release: () => gate.resolve() }
}
async function busy(sdk, manager, requests) {
  const { createUserMessage } = await sdk.host('dsh-llm')
  manager.steer(createUserMessage({ source: { kind: HOST.user }, content: [{ type: 'text', text: HOST.reply }] }))
  assert.ok(await until(() => requests.length > 0, HOST.callBudget), 'manager did not reach the held model request')
}

for (const count of [1, 2, 3]) {
  caseTest(MERGED.id, 'BVA-01 ' + count + ' card' + (count > 1 ? 's' : '') + ', all answered', 'one POST {cards} naming ' + count + ' fully answered card(s) in reverse filing order is accepted and queues exactly ONE user message: every card\'s summary lines in request order (each in question order), a blank line, the envelope {cards} in request order; every card leaves the list', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, snapshot, answerCards }) => {
      const entries = (await fileCards(manager, MERGED.specs.slice(0, count))).reverse()
      const response = await answerCards(cardsOf(entries))
      assert.ok(response.ok, 'HTTP ' + response.status + ' ' + await response.text())
      await delivered(manager, 1)
      assert.equal(userMessages(manager).length, 1, 'exactly one user message per accepted request')
      expectCombinedAnswer(userMessages(manager)[0], entries)
      expectPending(await snapshot(), manager.id, [])
    })
  }))
}

for (const count of [2, 3]) {
  caseTest(MERGED.id, 'REG-B3 ' + count + ' cards, idle manager', 'regression B3: ' + count + ' open cards all answered in one POST {cards} -> exactly ONE admitted user message containing every card\'s answers (not only the first card\'s); the model turn sees it once', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, requests, snapshot, answerCards }) => {
      const entries = await fileCards(manager, MERGED.specs.slice(0, count))
      assert.ok((await answerCards(cardsOf(entries))).ok)
      await delivered(manager, 1)
      assert.equal(userMessages(manager).length, 1)
      expectCombinedAnswer(userMessages(manager)[0], entries)
      assert.equal(requests.length, 1, 'one manager turn')
      expectCombinedAnswer(userInputs(requests[0]).at(-1), entries)
      expectPending(await snapshot(), manager.id, [])
    })
  }))
  caseTest(MERGED.id, 'REG-B3 ' + count + ' cards, busy manager', 'regression B3 while the manager is running a turn: ' + count + ' cards answered in one POST {cards} are queued; after the turn exactly ONE answer message is admitted, carrying every card', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const held = firstHeld()
    await boot(async ({ manager, requests, snapshot, answerCards }) => {
      const entries = await fileCards(manager, MERGED.specs.slice(0, count))
      await busy(sdk, manager, requests)
      assert.ok((await answerCards(cardsOf(entries))).ok, 'a busy manager still accepts the batch')
      expectPending(await snapshot(), manager.id, [])
      held.release()
      assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length >= 2 }, HOST.timeout), 'the queued answer was not delivered')
      await manager.whenIdle()
      const arrived = userMessages(manager).slice(1)
      assert.equal(arrived.length, 1, 'one admitted message for the whole batch: ' + JSON.stringify(arrived.map(textOf)))
      expectCombinedAnswer(arrived[0], entries)
    }, { modelHook: held.hook })
  }))
}

caseTest(MERGED.id, 'REG-B2 some confirmed', 'regression B2: three cards, a POST {cards} with only the confirmed ones (A\'s second question, C\'s skip; nothing of B) -> exactly one message carrying exactly those; A\'s first question, B and C\'s notes stay pending; they answer later in a second single message', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, snapshot, answerCards }) => {
    const [a, b, c] = await fileCards(manager)
    const partial = [{ ...a, answers: [a.answers[1]] }, { ...c, answers: [c.answers[1]] }]
    assert.ok((await answerCards(cardsOf(partial))).ok)
    await delivered(manager, 1)
    assert.equal(userMessages(manager).length, 1)
    expectCombinedAnswer(userMessages(manager)[0], partial)
    expectPending(await snapshot(), manager.id, [{ cardId: a.cardId, questions: [FORM.first] }, { cardId: b.cardId, questions: b.questions }, { cardId: c.cardId, questions: [LONG.notes] }])
    const rest = [{ ...a, answers: [a.answers[0]] }, b, { ...c, answers: [c.answers[0]] }]
    assert.ok((await answerCards(cardsOf(rest))).ok)
    await delivered(manager, 2)
    assert.equal(userMessages(manager).length, 2, 'the later send is one more message')
    expectCombinedAnswer(userMessages(manager)[1], rest)
    expectPending(await snapshot(), manager.id, [])
  })
}))

caseTest(MERGED.id, 'EP-01 legacy body', 'the legacy {cardId, answers} is a one-card batch: accepted, one message, the same text as {cards: [that card]} (envelope {cards: [...]}); both partitions also refuse a body with neither', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, answer, answerCards, post }) => {
    const [a, b] = await fileCards(manager, MERGED.specs.slice(0, 2))
    assert.ok((await answer(a.cardId, a.answers)).ok)
    assert.ok((await answerCards([{ cardId: b.cardId, answers: b.answers }])).ok)
    await delivered(manager, 2)
    const [legacy, single] = userMessages(manager)
    expectCombinedAnswer(legacy, [a])
    expectCombinedAnswer(single, [b])
    await expectRefused(await post({}), MERGED.status.invalid, MERGED.code.invalid, 'neither cards nor cardId')
    await expectRefused(await post({ answers: a.answers }), MERGED.status.invalid, MERGED.code.invalid, 'answers without cardId')
  })
}))

/** DT: one bad card beside a good one -> the whole batch refused with that card's code; nothing claimed or sent. */
const BAD_BATCHES = [
  ['an unknown card', MERGED.status.unknown, MERGED.code.unknown, ({ a }) => [a, { cardId: randomUUID(), answers: freeAnswers }]],
  ['a withdrawn question', MERGED.status.conflict, MERGED.code.expired, ({ a, b }) => [a, { cardId: b.cardId, answers: [b.answers[0]] }]],
  ['an already answered card', MERGED.status.conflict, MERGED.code.settled, ({ a, settled }) => [a, settled]],
  ['cards empty (BVA 0)', MERGED.status.invalid, MERGED.code.invalid, () => []],
  ['the same cardId twice', MERGED.status.invalid, MERGED.code.invalid, ({ a }) => [{ cardId: a.cardId, answers: [a.answers[0]] }, { cardId: a.cardId, answers: [a.answers[1]] }]],
  ['a card with answers empty', MERGED.status.invalid, MERGED.code.invalid, ({ a, c }) => [a, { cardId: c.cardId, answers: [] }]],
  ['a card without cardId', MERGED.status.invalid, MERGED.code.invalid, ({ a, c }) => [a, { answers: c.answers }]],
  ['an unknown question id', MERGED.status.invalid, MERGED.code.invalid, ({ a, c }) => [a, { cardId: c.cardId, answers: [{ id: BATCH.unknownId, selected: [] }] }]],
  ['a malformed answer', MERGED.status.invalid, MERGED.code.invalid, ({ a, c }) => [a, { cardId: c.cardId, answers: [{ id: LONG.notes.id, selected: FORM.text }] }]],
  ['cards not an array', MERGED.status.invalid, MERGED.code.invalid, ({ a }) => a],
]
caseTest(MERGED.id, 'DT-01 all or nothing', 'a batch with one bad card beside a good one is refused whole (unknown -> 404 unknown-target; withdrawn -> 409 expired; answered -> 409 already-settled; empty / duplicate cardId / empty answers / no cardId / unknown question / malformed / not an array -> 400 invalid-arguments): no card changes, nothing is sent; the good part is then accepted alone', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, snapshot, answer, answerCards }) => {
    const [a, b, c] = await fileCards(manager, [MERGED.specs[0], { questions: batch, answers: batchAnswers }, MERGED.specs[2]])
    const [done] = await fileCards(manager, [MERGED.specs[1]])
    assert.ok((await answer(done.cardId, done.answers)).ok)
    await delivered(manager, 1)
    assert.deepEqual(await withdraw(manager, { cardId: b.cardId, questionIds: [FORM.first.id] }), report(b.cardId, { withdrawn: [FORM.first.id] }))
    const open = [pendingOf([a])[0], { cardId: b.cardId, questions: [FORM.second] }, pendingOf([c])[0]]
    const sent = userMessages(manager).length
    const parts = { a: { cardId: a.cardId, answers: a.answers }, b, c, settled: { cardId: done.cardId, answers: done.answers } }
    for (const [label, status, code, make] of BAD_BATCHES) {
      await expectRefused(await answerCards(make(parts)), status, code, label)
      await manager.whenIdle()
      assert.equal(userMessages(manager).length, sent, label + ': nothing is sent')
      expectPending(await snapshot(), manager.id, open)
    }
    const good = [a, { ...b, answers: [b.answers[1]] }]
    assert.ok((await answerCards(cardsOf(good))).ok, 'nothing was claimed by the refused batches')
    await delivered(manager, sent + 1)
    assert.equal(userMessages(manager).length, sent + 1)
    expectCombinedAnswer(userMessages(manager).at(-1), good)
  })
}))

caseTest(MERGED.id, 'ST-01 queued retry', 'manager busy: {cards: [A, B]} queued; the exact retry is accepted and adds nothing; a part of it ([A] alone) is refused 409 already-settled; after the turn ONE message arrives; a replay after delivery is refused already-settled and sends nothing', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const held = firstHeld()
  await boot(async ({ manager, requests, answerCards }) => {
    const entries = await fileCards(manager, MERGED.specs.slice(0, 2))
    await busy(sdk, manager, requests)
    const body = cardsOf(entries)
    for (const label of ['first send', 'exact retry']) {
      const response = await answerCards(body)
      assert.ok(response.ok, label + ': HTTP ' + response.status + ' ' + await response.text())
    }
    await expectRefused(await answerCards(body.slice(0, 1)), MERGED.status.conflict, MERGED.code.settled, 'a part of the queued batch')
    held.release()
    assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length >= 2 }, HOST.timeout), 'the queued answer was not delivered')
    await manager.whenIdle()
    const arrived = userMessages(manager).slice(1)
    assert.equal(arrived.length, 1, 'the retry added no message')
    expectCombinedAnswer(arrived[0], entries)
    await expectRefused(await answerCards(body), MERGED.status.conflict, MERGED.code.settled, 'replay after delivery')
    await manager.whenIdle()
    assert.equal(userMessages(manager).length, 2)
  }, { modelHook: held.hook })
}))

caseTest(MERGED.id, 'ST-02 withdraw a queued batch', 'manager busy: {cards: [A Q2 answered, C skip]} queued; ask_user_withdraw on A reports Q2 answered and Q1 withdrawn, on C the skip skipped and notes withdrawn; after the turn the ONE queued message still arrives once', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const held = firstHeld()
  await boot(async ({ manager, requests, snapshot, answerCards }) => {
    const [a, c] = await fileCards(manager, [MERGED.specs[0], MERGED.specs[2]])
    await busy(sdk, manager, requests)
    const queued = [{ ...a, answers: [a.answers[1]] }, { ...c, answers: [c.answers[1]] }]
    assert.ok((await answerCards(cardsOf(queued))).ok)
    assert.deepEqual(await withdraw(manager, { cardId: a.cardId }), report(a.cardId, { withdrawn: [FORM.first.id], answered: [FORM.second.id] }))
    assert.deepEqual(await withdraw(manager, { cardId: c.cardId }), report(c.cardId, { withdrawn: [LONG.notes.id], skipped: [LONG.skipped.id] }))
    expectPending(await snapshot(), manager.id, [])
    held.release()
    assert.ok(await until(async () => { await manager.whenIdle(); return userMessages(manager).length >= 2 }, HOST.timeout), 'the queued answer was not delivered')
    await manager.whenIdle()
    const arrived = userMessages(manager).slice(1)
    assert.equal(arrived.length, 1)
    expectCombinedAnswer(arrived[0], queued)
  }, { modelHook: held.hook })
}))

caseTest(MERGED.id, 'EP-02 description and persona', 'the ask_user description and Fishball\'s own guidance say ONE combined message per send covers every answered card, grouped by cardId with question ids; neither says one message per cardId', options, (t) => withWorld(t, async ({ boot, inspect }) => {
  await boot(async ({ manager }) => {
    const { tools, sections } = await inspect(manager)
    const tool = tools.find(({ name }) => name === FORM.ask)
    assert.ok(tool, 'Fishball must offer ' + FORM.ask)
    const guidance = sections.filter(({ name }) => !name.startsWith('tools:')).flatMap(({ text }) => text.split(HOST.summary.line))
      .filter((line) => line.includes(FORM.ask) || line.includes('cardId'))
    for (const [label, text] of [['description', tool.description], ['persona', guidance.join(HOST.summary.line)]]) {
      assert.doesNotMatch(text, MERGED.perCard, label + ' still promises one message per card')
      for (const pattern of [MERGED.combined, MERGED.everyCard, MERGED.grouped, MERGED.questionIds]) assert.match(text, pattern, label + ': ' + text)
    }
  })
}))


// ===================================================== delivery as steered user input (the user, 2026-11-30, final: R1–R4)
/**
 * Black-box rows from the user's final delivery rules alone. R1: an accepted send is ONE ordinary user message,
 * steered like the composer: an idle manager starts a turn with it; a busy one admits it at the running turn's
 * next step (core holds nothing); several sends while busy each arrive as their own message, in send order. R2: a
 * user Stop or a model error while the message waits leaves it queued in DSH (it arrives with the next wake-up) and
 * its questions off the pile; nothing is given back. R3: the message is GIVEN BACK (its questions return to the
 * pile, the card carries returnedAnswers [{id, selected, custom?, returnedAt}] with the user's answers) when it is
 * removed from DSH's queue, when the turn that claimed it ends before admitting it, or after a clean restart before
 * it was admitted; a re-send of them is accepted and the returnedAnswers disappear. R4: DSH refusing the steer
 * itself refuses the POST (409 operation-failed); nothing is queued; the questions stay pending, not returned.
 * Techniques: ST (pending -> sent -> admitted; sent -> queued -> stopped -> admitted on the next wake; sent ->
 * claimed / removed / restarted -> returned -> re-sent), DT (how the wait ends × what follows).
 */
const HELD = Object.freeze({
  preStep: 'agent/pre-step',
  cause: Object.freeze({ user: Object.freeze({ kind: 'user' }), disposed: Object.freeze({ kind: 'disposed' }) }),
  /** DSH's Stop button cancels with the inbox kept (the lead, 2026-11-30: ApiSessionController.cancel, spike S34). */
  stop: Object.freeze({ keepInbox: true }),
  settleMs: 1_500,
  /** Within the case's own timeout, so a missing step fails with its message. */
  waitMs: 10_000,
  refused: Object.freeze({ status: 409, code: 'operation-failed' }),
  modelFault: 'fbtest: the model call failed',
  steerFault: 'fbtest: DSH refused the steer',
})
/** Cancel, with `cause`, the first `times` turns whose model input carries a Fishball answer envelope. */
function cancelClaims(manager, cause, times) {
  const seen = { claims: 0 }
  manager.ctx.on(HELD.preStep, (input, next) => {
    if (seen.claims >= times || !JSON.stringify(input.messages).includes(HOST.answerPrefix)) return next()
    seen.claims += 1
    manager.cancel(cause)
    return next()
  })
  return seen
}
const answerPrompts = (requests) => requests.filter((request) => userInputs(request).some((m) => textOf(m).includes(HOST.answerPrefix)))
const answerTexts = (manager) => userMessages(manager).map(textOf).filter((text) => text.includes(HOST.answerPrefix))
const answerMessages = (manager) => userMessages(manager).filter((m) => textOf(m).includes(HOST.answerPrefix))
/** Wait until `count` answer messages were admitted and the manager is quiet. */
async function answersArrived(manager, count) {
  assert.ok(await until(async () => { await manager.whenIdle(); return answerTexts(manager).length >= count }, HELD.waitMs * 2),
    'expected ' + count + ' answer message(s), got ' + JSON.stringify(answerTexts(manager)))
  await manager.whenIdle()
  await sleep(HELD_QUIET_MS)
  await manager.whenIdle()
}
const byQuestionId = (items) => [...items].sort((x, y) => x.id.localeCompare(y.id))
const withoutStamp = ({ returnedAt, ...answer }) => answer
const openCardOf = (frame, cardId) => frame.cards.find((item) => item.cardId === cardId && item.state === FORM.open)
/**
 * R3: `cardId` is open again, lists `questions` (its pending and returned ones, in question order) and carries exactly
 * `returned` as returnedAnswers (the answers as sent, keyed by id), each stamped with a finite returnedAt.
 */
function expectReturned(frame, cardId, questions, returned) {
  const listed = openCardOf(frame, cardId)
  assert.ok(listed, 'the card is not back on the pile: ' + cardId + ' ' + JSON.stringify(frame.cards))
  assert.deepEqual(listed.questions, questions, 'the returned questions are listed again')
  const got = listed.returnedAnswers ?? []
  for (const item of got) assert.ok(Number.isFinite(item.returnedAt), 'returnedAt must be a time: ' + JSON.stringify(item))
  assert.deepEqual(byQuestionId(got.map(withoutStamp)), byQuestionId(returned), 'returnedAnswers carry the user\'s earlier answers')
}
const nothingReturned = (frame) => frame.cards.every((item) => !(item.returnedAnswers?.length > 0))
/** Poll until each requested card is back with the required returned answers. */
async function untilReturned(snapshot, cardIds, ready = (answers) => answers.length > 0) {
  let frame
  const back = await until(async () => {
    frame = await snapshot()
    return cardIds.every((cardId) => ready(openCardOf(frame, cardId)?.returnedAnswers ?? []))
  }, HELD.waitMs)
  assert.ok(back, 'not given back: ' + JSON.stringify(frame?.cards))
  return frame
}
/** The re-send of what came back: one {cards} body built from each card's returnedAnswers. */
const resendOf = (frame, cardIds) => cardIds.map((cardId) => ({ cardId, answers: openCardOf(frame, cardId).returnedAnswers.map(withoutStamp) }))

caseTest(MERGED.id, 'ST-04 busy: admitted at the next step', 'R1: manager busy: two sends (A, then B and C) are accepted, off the pile and not yet admitted; when the running turn takes its next step both are admitted at that step (the first model request after it carries both, in send order), each as its own message', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const held = firstHeld()
  await boot(async ({ manager, requests, snapshot, answerCards }) => {
    const [a, b, c] = await fileCards(manager)
    await busy(sdk, manager, requests)
    assert.ok((await answerCards(cardsOf([a]))).ok)
    assert.ok((await answerCards(cardsOf([b, c]))).ok)
    expectPending(await snapshot(), manager.id, [])
    assert.deepEqual(answerTexts(manager), [], 'nothing is admitted before the next step')
    const heldRequests = requests.length
    held.release()
    await answersArrived(manager, 2)
    const arrived = answerMessages(manager)
    assert.equal(arrived.length, 2, 'one message per send')
    expectCombinedAnswer(arrived[0], [a])
    expectCombinedAnswer(arrived[1], [b, c])
    const next = requests[heldRequests]
    assert.ok(next, 'no model request after the held one')
    const seen = userInputs(next).filter((m) => textOf(m).includes(HOST.answerPrefix))
    assert.equal(seen.length, 2, 'both sends are admitted at the next step, not held for turns of their own')
    expectCombinedAnswer(seen[0], [a])
    expectCombinedAnswer(seen[1], [b, c])
  }, { modelHook: held.hook })
}))

for (const how of ['user Stop', 'model error']) {
  caseTest(MERGED.id, 'DT-05 waiting message, ' + how, 'R2: a send queued while the manager is busy, then the running turn ends by ' + how + (how === 'user Stop' ? ' (DSH\'s Stop: cancel keeping the inbox)' : '') + ' -> the message stays queued: its questions stay off the pile and nothing is given back; the next send wakes the manager and both arrive, each once, in send order', options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const gate = Promise.withResolvers()
    let first = true
    const hook = async ({ signal }) => {
      if (!first) return
      first = false
      if (how === 'user Stop') { if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })); return }
      await gate.promise
      throw new Error(HELD.modelFault)
    }
    await boot(async ({ manager, requests, snapshot, answerCards }) => {
      const [a, b] = await fileCards(manager, MERGED.specs.slice(0, 2))
      await busy(sdk, manager, requests)
      assert.ok((await answerCards(cardsOf([a]))).ok)
      if (how === 'user Stop') manager.cancel(HELD.cause.user, HELD.stop)
      else gate.resolve()
      await manager.whenIdle()
      await sleep(HELD.settleMs)
      await manager.whenIdle()
      const frame = await snapshot()
      assert.equal(openCardOf(frame, a.cardId), undefined, 'the waiting send\'s questions stay off the pile')
      assert.ok(nothingReturned(frame), 'nothing is given back: ' + JSON.stringify(frame.cards))
      assert.ok((await answerCards(cardsOf([b]))).ok, 'the next send')
      await answersArrived(manager, 2)
      const arrived = answerMessages(manager)
      assert.equal(arrived.length, 2, 'each send exactly once: ' + JSON.stringify(arrived.map(textOf)))
      expectCombinedAnswer(arrived[0], [a])
      expectCombinedAnswer(arrived[1], [b])
      expectPending(await snapshot(), manager.id, [])
    }, { modelHook: hook })
  }))
}

for (const [how, cause] of [['user Stop', HELD.cause.user], ['owner teardown', HELD.cause.disposed]]) {
  caseTest(MERGED.id, 'DT-02 claim ends by ' + how, 'R3(b): the turn that claimed a {cards: [A, C]} reply ends by ' + how + ' before admitting it -> given back: A and C are on the pile again with returnedAnswers (the sent answers, a returnedAt each); nothing was admitted; one re-send of them is accepted, arrives once, and the returnedAnswers are gone', options, (t) => withWorld(t, async ({ boot }) => {
    await boot(async ({ manager, requests, snapshot, answerCards }) => {
      const [a, c] = await fileCards(manager, [MERGED.specs[0], MERGED.specs[2]])
      const seen = cancelClaims(manager, cause, 1)
      assert.ok((await answerCards(cardsOf([a, c]))).ok)
      assert.ok(await until(() => seen.claims >= 1, HELD.waitMs), 'harness: no turn claimed the reply')
      const frame = await untilReturned(snapshot, [a.cardId, c.cardId])
      expectReturned(frame, a.cardId, a.questions, a.answers)
      expectReturned(frame, c.cardId, c.questions, c.answers)
      await manager.whenIdle()
      assert.deepEqual(answerTexts(manager), [], 'the claimed reply was not admitted')
      assert.ok((await answerCards(resendOf(frame, [a.cardId, c.cardId]))).ok, 'the returned answers can be sent again')
      await answersArrived(manager, 1)
      const arrived = answerMessages(manager)
      assert.equal(arrived.length, 1, 'the re-send arrives once')
      expectCombinedAnswer(arrived[0], [a, c])
      assert.equal(answerPrompts(requests).length, 1, 'the model saw the answer exactly once')
      const after = await snapshot()
      expectPending(after, manager.id, [])
      assert.ok(nothingReturned(after), 'returnedAnswers disappear after the re-send')
    })
  }))
}

caseTest(MERGED.id, 'DT-03 cancel that clears the queue', 'R3(a): manager busy; a {cards: [A, B]} send is queued and the turn is cancelled WITHOUT keeping the inbox (DSH empties its queue) -> given back: A and B on the pile with returnedAnswers; nothing is admitted; one re-send arrives once', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  await boot(async ({ manager, requests, snapshot, answerCards }) => {
    const entries = await fileCards(manager, MERGED.specs.slice(0, 2))
    await busy(sdk, manager, requests)
    assert.ok((await answerCards(cardsOf(entries))).ok)
    manager.cancel(HELD.cause.user)
    const ids = entries.map(({ cardId }) => cardId)
    const frame = await untilReturned(snapshot, ids)
    for (const entry of entries) expectReturned(frame, entry.cardId, entry.questions, entry.answers)
    await manager.whenIdle()
    assert.deepEqual(answerTexts(manager), [], 'the cleared message is not admitted')
    assert.ok((await answerCards(resendOf(frame, ids))).ok)
    await answersArrived(manager, 1)
    expectCombinedAnswer(answerMessages(manager)[0], entries)
    assert.ok(nothingReturned(await snapshot()), 'returnedAnswers disappear after the re-send')
  }, { modelHook: holdFirstUntilAbort() })
}))

caseTest(MERGED.id, 'DT-03 removed from the queue', 'R3(a): manager busy; a {cards: [A]} send waits in DSH\'s queue and is removed from it -> given back with returnedAnswers; when the turn goes on nothing of it is admitted; one re-send arrives once and clears the returnedAnswers', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const held = firstHeld()
  await boot(async ({ manager, requests, snapshot, answerCards }) => {
    const [a] = await fileCards(manager, [MERGED.specs[0]])
    await busy(sdk, manager, requests)
    assert.ok((await answerCards(cardsOf([a]))).ok)
    const queued = () => [...manager.inbox.nextTurn, ...manager.inbox.nextStep].find((m) => JSON.stringify(m.content).includes(HOST.answerPrefix))
    assert.ok(await until(() => queued() !== undefined, HELD.waitMs), 'harness: the send is not waiting in DSH\'s queue')
    manager.inbox.remove(queued().id)
    const frame = await untilReturned(snapshot, [a.cardId])
    expectReturned(frame, a.cardId, a.questions, a.answers)
    held.release()
    await manager.whenIdle()
    await sleep(HELD.settleMs)
    await manager.whenIdle()
    assert.deepEqual(answerTexts(manager), [], 'the removed message is not admitted')
    assert.ok((await answerCards(resendOf(frame, [a.cardId]))).ok)
    await answersArrived(manager, 1)
    expectCombinedAnswer(answerMessages(manager)[0], [a])
    assert.ok(nothingReturned(await snapshot()), 'returnedAnswers disappear after the re-send')
  }, { modelHook: held.hook })
}))

/** R3(c): sends accepted while a turn runs until DSH shuts down are never admitted; after a clean restart they are back. */
async function sendThenRestart(boot, sdk, sends) {
  return boot(async ({ manager, requests, answerCards, snapshot }) => {
    const entries = await fileCards(manager)
    await busy(sdk, manager, requests)
    const sent = new Set()
    for (const pick of sends) {
      const chosen = pick(entries)
      assert.ok((await answerCards(cardsOf(chosen))).ok)
      for (const { cardId } of chosen) sent.add(cardId)
    }
    expectPending(await snapshot(), manager.id, pendingOf(entries.filter(({ cardId }) => !sent.has(cardId))))
    assert.deepEqual(answerTexts(manager), [], 'harness: the sends must still be unadmitted when shutdown begins')
    return { sessionId: manager.id, entries }
  }, { modelHook: holdUntilAbort })
}

caseTest(MERGED.id, 'ST-03 restart gives back', 'R3(c): a {cards: [A, B, C]} batch accepted during a live turn and never admitted -> after a clean restart all three are back with returnedAnswers and nothing is delivered on its own; one re-send of them is ONE message and clears every returnedAnswers', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const { sessionId, entries } = await sendThenRestart(boot, sdk, [(all) => all])
  await boot(async ({ manager, requests, snapshot, answerCards }) => {
    assert.equal(manager.id, sessionId)
    const ids = entries.map(({ cardId }) => cardId)
    const frame = await untilReturned(snapshot, ids)
    for (const entry of entries) expectReturned(frame, entry.cardId, entry.questions, entry.answers)
    await sleep(HELD.settleMs)
    await manager.whenIdle()
    assert.deepEqual(answerTexts(manager), [], 'nothing is delivered after the restart on its own')
    assert.equal(answerPrompts(requests).length, 0)
    assert.ok((await answerCards(resendOf(frame, ids))).ok)
    await answersArrived(manager, 1)
    const arrived = answerMessages(manager)
    assert.equal(arrived.length, 1, 'one re-send, one message')
    expectCombinedAnswer(arrived[0], entries)
    const after = await snapshot()
    expectPending(after, manager.id, [])
    assert.ok(nothingReturned(after))
  })
}))

caseTest(MERGED.id, 'ST-05 restart gives back every send', 'R3(c): three separate sends (C, A, B) accepted during a live turn and never admitted -> after a clean restart each card is back with its own returnedAnswers; re-sending only B clears B\'s and leaves A\'s and C\'s; B arrives as one message', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const { entries } = await sendThenRestart(boot, sdk, [([, , c]) => [c], ([a]) => [a], ([, b]) => [b]])
  const [a, b, c] = entries
  await boot(async ({ manager, snapshot, answerCards }) => {
    const frame = await untilReturned(snapshot, entries.map(({ cardId }) => cardId))
    for (const entry of entries) expectReturned(frame, entry.cardId, entry.questions, entry.answers)
    assert.ok((await answerCards(resendOf(frame, [b.cardId]))).ok)
    await answersArrived(manager, 1)
    assert.equal(answerMessages(manager).length, 1)
    expectCombinedAnswer(answerMessages(manager)[0], [b])
    const after = await snapshot()
    assert.equal(openCardOf(after, b.cardId), undefined, 'B is answered')
    for (const entry of [a, c]) expectReturned(after, entry.cardId, entry.questions, entry.answers)
  })
}))

caseTest(MERGED.id, 'DT-06 steer refused', 'R4: DSH refuses the steer itself -> a {cards: [A, B]} POST is refused 409 operation-failed; nothing is queued or admitted; both cards stay pending with no returnedAnswers; once DSH accepts again the same send arrives once', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, snapshot, answerCards }) => {
    const entries = await fileCards(manager, MERGED.specs.slice(0, 2))
    const steer = t.mock.method(manager, 'steer', () => { throw new Error(HELD.steerFault) })
    try {
      await expectRefused(await answerCards(cardsOf(entries)), HELD.refused.status, HELD.refused.code, 'a refused steer')
      assert.ok(steer.mock.callCount() >= 1, 'harness: the send never reached the steer')
    } finally { steer.mock.restore() }
    await sleep(HELD.settleMs)
    await manager.whenIdle()
    const frame = await snapshot()
    expectPending(frame, manager.id, pendingOf(entries))
    assert.ok(nothingReturned(frame), 'a refused steer is not a give-back')
    assert.deepEqual(answerTexts(manager), [], 'nothing was queued')
    assert.ok((await answerCards(cardsOf(entries))).ok, 'the same send is accepted once DSH takes it')
    await answersArrived(manager, 1)
    assert.equal(answerMessages(manager).length, 1)
    expectCombinedAnswer(answerMessages(manager)[0], entries)
  })
}))

/**
 * DT-04 (the lead's relay, 2026-11-30): a send never admitted by one manager session must not block a later manager. The
 * replacement is real, not faked: core names its manager in one durable record under the profile home
 * (`<home>/fishball/chat.json`, the design's "chat.json"); a clean restart without it starts a NEW manager session.
 * Where the old send goes is not specified for a replaced manager, so only the new manager's own send is checked.
 */
const REPLACED = Object.freeze({ record: Object.freeze(['fishball', 'chat.json']) })
caseTest(MERGED.id, 'DT-04 a send of an earlier manager does not block', 'a send is accepted while the manager is busy and never admitted; after a clean restart with that manager no longer the recorded one, a NEW manager session starts; a card it files and that is answered reaches the new manager as its own single message', options, (t) => withWorld(t, async ({ boot, home, sdk }) => {
  const oldId = await boot(async ({ manager, requests, answerCards, snapshot }) => {
    const [held] = await fileCards(manager, [MERGED.specs[0]])
    await busy(sdk, manager, requests)
    assert.ok((await answerCards(cardsOf([held]))).ok, 'the send is accepted')
    expectPending(await snapshot(), manager.id, [])
    assert.deepEqual(answerTexts(manager), [], 'harness: the reply must still be unadmitted at shutdown')
    return manager.id
  }, { modelHook: holdUntilAbort })
  const record = join(home, ...REPLACED.record)
  assert.ok(existsSync(record), 'harness: core keeps no manager record at ' + record)
  await rm(record)
  await boot(async ({ manager, snapshot, answerCards }) => {
    assert.notEqual(manager.id, oldId, 'harness: no new manager session was started')
    const [fresh] = await fileCards(manager, [MERGED.specs[1]])
    assert.ok((await answerCards(cardsOf([fresh]))).ok, 'the new manager\'s card is answered')
    assert.ok(await until(async () => { await manager.whenIdle(); return answerTexts(manager).length >= 1 }, HELD.waitMs * 2),
      'the new manager\'s reply is blocked: ' + JSON.stringify(answerTexts(manager)))
    await manager.whenIdle()
    await sleep(HELD.settleMs)
    await manager.whenIdle()
    const own = userMessages(manager).filter((m) => textOf(m).includes(fresh.cardId))
    assert.equal(own.length, 1, 'the new card\'s answer arrives exactly once')
    expectCombinedAnswer(own[0], [fresh])
    expectPending(await snapshot(), manager.id, [])
  })
}))


// ===================================================== queue edits, recovery races, flush faults (the lead's relay, 2026-11-30)
/**
 * DT-07: an answer message waiting in DSH's queue is edited in place (DSH's inbox.replace with the same id) -> not
 * given back; admitted once. DT-08: after a clean restart that gives back an unadmitted send, a NEW send made in the new
 * process is delivered normally and never given back. DT-09: DSH's session flush fails once for the answer's send after
 * DSH accepted the steer -> the POST still answers ok, nothing is given back, the message is admitted once. DT-10: a
 * re-send of returned answers that DSH refuses (steer throws) -> 409 and the card keeps its returnedAnswers unchanged.
 */
const EDGE = Object.freeze({ sessions: 'sessions', flushFault: 'fbtest: the session flush failed' })
const queuedAnswer = (manager) => [...manager.inbox.nextTurn, ...manager.inbox.nextStep].find((m) => JSON.stringify(m.content).includes(HOST.answerPrefix))

caseTest(MERGED.id, 'DT-07 queued answer edited in DSH\'s queue', 'manager busy: an answer message waits in DSH\'s queue and is replaced in place with the same id (inbox.replace) -> it is NOT given back (no returnedAnswers, the card stays off the pile) and the edited message is admitted once after the turn', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const held = firstHeld()
  await boot(async ({ manager, requests, snapshot, answerCards }) => {
    const [a] = await fileCards(manager, [MERGED.specs[0]])
    await busy(sdk, manager, requests)
    assert.ok((await answerCards(cardsOf([a]))).ok)
    assert.ok(await until(() => queuedAnswer(manager) !== undefined, HELD.waitMs), 'harness: the send is not waiting in DSH\'s queue')
    const original = queuedAnswer(manager)
    assert.equal(typeof manager.inbox.replace, 'function', 'harness: DSH\'s inbox offers no replace')
    const edited = structuredClone(original)
    assert.equal(manager.inbox.replace(original.id, edited), true, 'harness: the queued message was not replaced')
    await sleep(HELD.settleMs)
    const frame = await snapshot()
    assert.equal(openCardOf(frame, a.cardId), undefined, 'an edited message is not given back')
    assert.ok(nothingReturned(frame), 'no returnedAnswers after an edit')
    held.release()
    await answersArrived(manager, 1)
    const arrived = answerMessages(manager)
    assert.equal(arrived.length, 1, 'admitted once')
    assert.equal(arrived[0].id, original.id, 'the edited message (same id) is the one admitted')
    expectCombinedAnswer(arrived[0], [a])
    assert.ok(nothingReturned(await snapshot()))
  }, { modelHook: held.hook })
}))

caseTest(MERGED.id, 'DT-08 a send made while recovery runs', 'a clean restart with an unadmitted stored send (A comes back as returnedAnswers) while a NEW send (B) is made in the new process as early as possible: B is delivered once and is never given back or removed; A is back with returnedAnswers', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const { entries } = await sendThenRestart(boot, sdk, [([a]) => [a]])
  const [a, b] = entries
  await boot(async ({ manager, snapshot, answerCards }) => {
    // As early as the new process allows: the first thing this boot does.
    const response = await answerCards(cardsOf([b]))
    assert.ok(response.ok, 'the new send is accepted: HTTP ' + response.status + ' ' + await response.text())
    const frame = await untilReturned(snapshot, [a.cardId])
    expectReturned(frame, a.cardId, a.questions, a.answers)
    await answersArrived(manager, 1)
    await sleep(HELD.settleMs)
    await manager.whenIdle()
    const arrived = answerMessages(manager)
    assert.equal(arrived.length, 1, 'the new send arrives once: ' + JSON.stringify(arrived.map(textOf)))
    expectCombinedAnswer(arrived[0], [b])
    const after = await snapshot()
    assert.equal(openCardOf(after, b.cardId), undefined, 'the new send is never given back')
    expectReturned(after, a.cardId, a.questions, a.answers)
  })
}))

caseTest(MERGED.id, 'DT-09 flush fails after DSH accepted the steer', 'DSH\'s session flush rejects once for the answer\'s send (after the steer): the POST still answers 200 ok, the card stays off the pile with no returnedAnswers, and the message is admitted once', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ ctx, manager, snapshot, answerCards }) => {
    const [a] = await fileCards(manager, [MERGED.specs[0]])
    const sessions = ctx.get(EDGE.sessions)
    const real = sessions.flush.bind(sessions)
    let steered = false
    let failed = 0
    const steer = manager.steer.bind(manager)
    t.mock.method(manager, 'steer', (...args) => { steered = true; return steer(...args) })
    // Only the first flush after the steer fails; every other flush is DSH's own.
    sessions.flush = async (...args) => {
      if (steered && failed === 0) { failed += 1; throw new Error(EDGE.flushFault) }
      return real(...args)
    }
    t.after(() => { sessions.flush = real })
    const response = await answerCards(cardsOf([a]))
    assert.equal(response.status, 200, 'the POST answers ok: ' + await response.clone().text())
    assert.deepEqual(await response.json(), { ok: true })
    assert.equal(failed, 1, 'harness: the flush after the steer was never called')
    await answersArrived(manager, 1)
    assert.equal(answerMessages(manager).length, 1, 'admitted once')
    expectCombinedAnswer(answerMessages(manager)[0], [a])
    const frame = await snapshot()
    assert.equal(openCardOf(frame, a.cardId), undefined, 'the card stays off the pile')
    assert.ok(nothingReturned(frame), 'nothing is given back')
  })
}))

caseTest(MERGED.id, 'DT-10 refused re-send keeps returned answers', 'a card back with returnedAnswers (after a clean restart); re-sending them while DSH refuses the steer -> 409 operation-failed; the card is still on the pile WITH the same returnedAnswers (returnedAt unchanged); a later re-send is accepted and clears them', options, (t) => withWorld(t, async ({ boot, sdk }) => {
  const { entries } = await sendThenRestart(boot, sdk, [([a]) => [a]])
  const [a] = entries
  await boot(async ({ manager, snapshot, answerCards }) => {
    const before = await untilReturned(snapshot, [a.cardId])
    const returned = openCardOf(before, a.cardId).returnedAnswers
    const steer = t.mock.method(manager, 'steer', () => { throw new Error(HELD.steerFault) })
    try {
      await expectRefused(await answerCards(resendOf(before, [a.cardId])), HELD.refused.status, HELD.refused.code, 'a refused re-send')
    } finally { steer.mock.restore() }
    await sleep(HELD.settleMs)
    const after = await snapshot()
    const card = openCardOf(after, a.cardId)
    assert.ok(card, 'the card is still on the pile')
    assert.deepEqual(byQuestionId(card.returnedAnswers ?? []), byQuestionId(returned), 'returnedAnswers unchanged, returnedAt included')
    assert.deepEqual(answerTexts(manager), [], 'nothing was queued')
    assert.ok((await answerCards(resendOf(after, [a.cardId]))).ok, 'a later re-send is accepted')
    await answersArrived(manager, 1)
    expectCombinedAnswer(answerMessages(manager)[0], [a])
    assert.ok(nothingReturned(await snapshot()), 'returnedAnswers disappear after the accepted re-send')
  })
}))
