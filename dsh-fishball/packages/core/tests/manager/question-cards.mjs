import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { FORM, batch, batchAnswers, freeBatch, freeAnswers } from 'fishball-test-helpers/manager-question-cards'
import { openHost, openSdk, sdkMissing } from './ptc-host.mjs'

const id = 'MGR-QUESTION'

const HOST = Object.freeze({
  tempPrefix: 'fishball-question-cards-', service: 'fishballInstance', timeout: 30_000,
  callBudget: 3_000, get: 'GET', post: 'POST', userMessage: 'user/message', user: 'user',
  carrierDescription: 'Open a question card without waiting', namespace: 'tools',
  answerPrefix: 'Fishball question card answer: ',
  /** R2 (the lead, 2026-11-29): a readable summary, a blank line, then the unchanged envelope as the last line. */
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
  ownOnly: /\bonly\b[^.]*\b(?:own|Fishball['’]s)\b[^.]*\bquestion cards?\b/i,
  notOthers: /\b(?:never|not)\b[^.]*\bpermission\b[^.]*\bmanaged sessions?\b/i,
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
    try {
      await mount()
      return await run({ ctx, requests, manager: autoOpen ? await ensure() : undefined, reload, snapshot, answer, withAsksStream })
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

/**
 * R2: the delivered text the requirement spells out, from the card's questions and the answers: one
 * summary line per answered question in question order ("Answered: <question> → <labels, custom>" or
 * "Skipped: <question>"), a blank line, then "Fishball question card answer: " + JSON.stringify({cardId, answers}).
 */
export function answerText(questions, { cardId, answers }) {
  const { summary } = HOST
  const byId = new Map(answers.map((answer) => [answer.id, answer]))
  const lines = questions.filter(({ id }) => byId.has(id)).map(({ id, question }) => {
    const { selected, custom } = byId.get(id)
    const parts = [...selected, ...(custom?.trim() ? [custom.trim()] : [])]
    return parts.length ? summary.answered + question + summary.arrow + parts.join(summary.join) : summary.skipped + question
  })
  return lines.join(summary.line) + summary.blank + HOST.answerPrefix + JSON.stringify({ cardId, answers })
}

/** The envelope is the last line, still JSON after the prefix, carrying the cardId and answers; the whole text is exactly R2's. */
export function expectUserAnswer(message, expected, questions) {
  assert.equal(message?.role, HOST.user)
  assert.equal(message.source?.kind, HOST.user)
  const text = textOf(message)
  const last = text.split(HOST.summary.line).at(-1)
  assert.ok(last.startsWith(HOST.answerPrefix), 'the envelope must be the last line: ' + JSON.stringify(text))
  assert.deepEqual(JSON.parse(last.slice(HOST.answerPrefix.length)), expected)
  assert.ok(text.includes(HOST.summary.blank + HOST.answerPrefix), 'a blank line must separate the summary from the envelope: ' + JSON.stringify(text))
  assert.equal(text, answerText(questions, expected), 'the delivered text is the summary, a blank line, then the envelope')
}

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

caseTest(id, '', 'a failed singleton enqueue leaves that question visible when a sibling is answered', options, (t) => withWorld(t, async ({ boot }) => {
  await boot(async ({ manager, answer, snapshot }) => {
    const cardId = cardIdOf(await call(manager, FORM.ask, { questions: batch }))
    const [first, second] = batchAnswers
    const enqueue = t.mock.method(manager, 'followup', async () => { throw new Error('Fixture refused enqueue') })
    try {
      assert.equal((await answer(cardId, [first])).ok, false, 'the failed enqueue must not report success')
      assert.equal(enqueue.mock.callCount(), 1, 'the valid answer must have reached the host queue seam')
    } finally { enqueue.mock.restore() }
    expectPending(await snapshot(), manager.id, [{ cardId, questions: batch }])
    assert.deepEqual(userMessages(manager), [], 'the failed enqueue did not admit a message')

    const answers = [second]
    const response = await answer(cardId, answers)
    assert.ok(response.ok, 'sibling should still enqueue: HTTP ' + response.status + ' ' + await response.text())
    await manager.whenIdle()
    expectPending(await snapshot(), manager.id, [{ cardId, questions: [FORM.first] }])
    assert.equal(userMessages(manager).length, 1, 'only the accepted sibling delivers a message')
    expectUserAnswer(userMessages(manager)[0], { cardId, answers }, batch)

    // R2 retry: the refused answer, sent again, delivers the summary text for that one question.
    const retried = [first]
    assert.ok((await answer(cardId, retried)).ok, 'the refused answer must be accepted on retry')
    await manager.whenIdle()
    assert.equal(userMessages(manager).length, 2)
    expectUserAnswer(userMessages(manager)[1], { cardId, answers: retried }, batch)
  })
}))

const RESTART = [
  {
    title: 'an answer accepted during a live turn wakes the same session exactly once after a clean restart without opening the page',
    questions: freeBatch, submissions: [freeAnswers], remaining: [],
  },
  {
    title: 'a queued singleton answer and its unanswered sibling survive a clean restart',
    questions: batch, submissions: [batchAnswers.slice(1)], remaining: batch.slice(0, 1),
  },
  {
    title: 'two queued singleton answers recover exactly once in submission order after a clean restart',
    questions: [...batch, LONG.notes], submissions: [[batchAnswers[1]], [batchAnswers[0]]], remaining: [LONG.notes],
  },
]
for (const { title, questions, submissions, remaining } of RESTART) {
  caseTest(id, '', title, options, (t) => withWorld(t, async ({ boot, sdk }) => {
    const { createUserMessage } = await sdk.host('dsh-llm')
    const activePrompt = 'Keep this fixture turn active until DSH shuts down.'
    const holdTurn = async ({ signal }) => {
      // Only a clean host shutdown releases the in-flight turn, so the submitted answer cannot be
      // admitted before disposal. The fake provider is the only stalled dependency.
      if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    }
    const pending = (cardId) => remaining.length ? [{ cardId, questions: remaining }] : []
    const { sessionId, payloads, cardId } = await boot(async ({ manager, requests, answer, snapshot }) => {
      const cardId = cardIdOf(await call(manager, FORM.ask, { questions }))
      manager.steer(createUserMessage({ source: { kind: HOST.user }, content: [{ type: 'text', text: activePrompt }] }))
      assert.ok(await until(() => requests.length > 0, HOST.callBudget), 'manager did not reach the held model request')
      assert.equal(manager.status, 'running')
      const payloads = []
      for (const answers of submissions) {
        const response = await answer(cardId, answers)
        assert.ok(response.ok, 'live turn should accept the answer: HTTP ' + response.status + ' ' + await response.text())
        payloads.push({ cardId, answers })
      }
      expectPending(await snapshot(), manager.id, pending(cardId))
      assert.deepEqual(userMessages(manager).map(textOf), [activePrompt], 'answers must still be unadmitted when shutdown begins')
      return { sessionId: manager.id, payloads, cardId }
    }, { modelHook: holdTurn })

    await boot(async ({ ctx, requests, snapshot }) => {
      // Neither ensureSession nor page SSE is touched until recovery: accepting the answer already
      // gave Fishball responsibility for getting it to the manager without another user interaction.
      const request = await until(() => requests.find((item) => item.sessionId === sessionId), HOST.callBudget)
      assert.ok(request, 'a queued accepted answer must wake the original manager session after restart')
      const manager = ctx.agents.get(sessionId)
      assert.ok(manager)
      assert.ok(await until(() => userMessages(manager).length > payloads.length, HOST.callBudget),
        'all queued replies must reach the manager after restart')
      await manager.whenIdle()
      if (payloads.length === 1) assert.equal(requests.length, 1, 'one recovered answer should drive only one turn')
      const admitted = userMessages(manager).slice(1)
      const modeled = userInputs(requests.at(-1)).slice(1)
      for (const actual of [admitted, modeled]) {
        assert.equal(actual.length, payloads.length, 'every answer must appear exactly once')
        payloads.forEach((expected, index) => expectUserAnswer(actual[index], expected, questions))
      }
      expectPending(await snapshot(), sessionId, pending(cardId))
    }, { autoOpen: false })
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
    for (const pattern of [WITHDRAW.immediate, WITHDRAW.ownOnly, WITHDRAW.notOthers]) assert.match(tool.description, pattern)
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
 * R8 black-box rows, from the requirement alone: one POST {cardId, answers} may carry any non-empty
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
