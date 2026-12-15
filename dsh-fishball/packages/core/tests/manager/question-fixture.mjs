/**
 * The manager's question cards in an in-process DSH (registration-free): QuestionWorld boots core over the
 * installed SDK with its answer route and page stream reachable, a scripted model recording every request; the
 * helpers below are the oracles the question suites share. No case is registered here.
 *
 * Delivered text (R2, the lead 2026-11-29; G, the user 2026-11-30): one summary line per answered question,
 * card after card, each card's in question order ("Answered: <question> → <labels, custom>" or "Skipped:
 * <question>"), a blank line, then "Fishball question card answer: " + JSON {cards: [{cardId, answers}]}.
 */
import { accepted, contextBlock, submission } from '../asks/submission.mjs'
import { ROUTE } from '../asks/constants.mjs'
import assert from 'node:assert/strict'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { FORM, batch, batchAnswers, freeAnswers, freeBatch } from 'fishball-test-helpers/manager-question-cards'
import { sleep, until } from 'fishball-test-helpers/wait'
import { installLoader, loadCaller } from './traced-receiver.mjs'
import { ManagerHostWorld, executeTool, mountModel, replyOf, sdkMissing } from './ptc-host.mjs'

export { FORM, batch, batchAnswers, freeAnswers, freeBatch }

export const HOST = Object.freeze({
  service: 'fishballInstance', timeout: 30_000, callBudget: 3_000, get: 'GET', post: 'POST', userMessage: 'user/message', user: 'user',
  wake: 'fishball-wake',
  answerPrefix: 'Fishball question card answer: ',
  summary: Object.freeze({ answered: 'Answered: ', skipped: 'Skipped: ', arrow: ' → ', join: ', ', blank: '\n\n', line: '\n' }),
  model: Object.freeze({ provider: 'question-card-fixture', model: 'scripted' }), reply: 'Answer received.',
  /** A quiet pause after delivery, so a second (wrong) message would have arrived. */
  quietMs: 500,
  /** A negative wait (nothing given back, nothing delivered on its own). */
  settleMs: 1_500,
  /** Within the case's own timeout, so a missing step fails with its message. */
  waitMs: 10_000,
})
export const LONG = Object.freeze({
  notes: Object.freeze({ ...FORM.free, id: 'notes' }),
  skipped: Object.freeze({ id: 'release-date', question: 'When should the release start?', options: [{ label: 'Today' }] }),
})
/** The four-question card (R8: BVA over 1..4 of 4) and an answer per question, in question order. */
export const FOUR = Object.freeze({
  questions: Object.freeze([...batch, LONG.notes, LONG.skipped]),
  answers: Object.freeze([...batchAnswers, { id: LONG.notes.id, selected: [], custom: FORM.text }, { id: LONG.skipped.id, selected: [] }]),
})
/** Three cards; B reuses A's first question id ('branch') so grouping by cardId is what tells them apart. */
export const SPECS = Object.freeze([
  Object.freeze({ questions: batch, answers: batchAnswers }),
  Object.freeze({ questions: freeBatch, answers: freeAnswers }),
  Object.freeze({ questions: FOUR.questions.slice(2), answers: FOUR.answers.slice(2) }),
])
/** A refused answer POST: its code, and the HTTP status that code carries (one table for every request body). */
export const CODE = Object.freeze({ unknown: 'unknown-target', expired: 'expired', settled: 'already-settled', invalid: 'invalid-arguments', failed: 'operation-failed', unknownCard: 'unknown-card' })
const STATUS = Object.freeze({ [CODE.unknown]: 404, [CODE.expired]: 409, [CODE.settled]: 409, [CODE.invalid]: 400, [CODE.failed]: 409 })
export const WITHDRAW_TOOL = 'ask_user_withdraw'

export const options = { skip: sdkMissing, timeout: HOST.timeout }
export const textOf = ({ content }) => content.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n')

/** Core mounted with {ptc} (native by default), its Fetch routes captured, the scripted model as DSH's default. */
export class QuestionWorld extends ManagerHostWorld {
  static tempPrefix = 'fishball-question-cards-'
  static callBudgetMs = HOST.callBudget

  hostOptions(options, scope) {
    scope.routes = new Map()
    const registerFetch = ({ path, methods, fetch }) => {
      const keys = methods.map((method) => method + ' ' + path)
      for (const key of keys) scope.routes.set(key, fetch)
      return () => keys.forEach((key) => scope.routes.delete(key))
    }
    return { ...super.hostOptions(options), registerFetch }
  }

  async mount({ ctx }, { ptc = false, modelHook = () => {}, autoOpen = true, beforeMount, faultQueue = false, observeWarnings = false }, { routes }) {
    const requests = []
    await mountModel({ ctx, sdk: this.sdk }, HOST.model, async function* (request) {
      requests.push(request)
      await modelHook(request)
      yield* replyOf({ type: 'text', text: HOST.reply })
    })
    await installLoader(ctx)
    const warnings = []
    const plugin = observeWarnings ? { ...this.main, apply: (scope, config) => {
      const logger = scope.logger.bind(scope)
      this.t.mock.method(scope, 'logger', (...args) => {
        const instance = logger(...args)
        if (args[0] === 'fishball-core-wake') {
          const warn = instance.warn.bind(instance)
          this.t.mock.method(instance, 'warn', (...data) => { warnings.push(data); warn(...data) })
        }
        return instance
      })
      return this.main.apply(scope, config)
    } } : this.main
    let row, caller, queueGlobal
    if (faultQueue) {
      const service = ctx.storage.domain
      const open = service.open.bind(service)
      this.t.mock.method(service, 'open', async (...args) => {
        const domain = await open(...args)
        if (args[0].name === 'fishball_core_wake_queue') queueGlobal = domain.global
        return domain
      })
    }
    const refuseWrite = () => this.t.mock.method(queueGlobal, 'set', async () => { throw new Error('fbtest: queue write refused') })
    const mount = async () => {
      await row?.dispose()
      row = ctx.plugin(plugin, { ptc })
      await row.await()
      caller ??= await loadCaller(ctx, HOST.model.provider)
    }
    const ensure = async () => {
      const manager = ctx.agents.get(await caller.ctx.get(HOST.service).manager.ensureSession())
      assert.ok(manager, 'Fishball must open its manager session')
      return manager
    }
    const request = (method, path, body) => {
      const fetch = routes.get(method + ' ' + path)
      assert.ok(fetch, 'Fishball must register ' + method + ' ' + path)
      return fetch(new Request(FORM.origin + path, { method, signal: AbortSignal.timeout(HOST.callBudget), body: body === undefined ? undefined : JSON.stringify(body) }))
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
    const post = (body) => request(HOST.post, FORM.answer, body)
    // Keep the last served version for negative sends against a card that has left the list.
    const versions = new Map()
    const snapshot = async () => {
      const frame = await withAsksStream((next) => next())
      for (const card of frame.cards) versions.set(card.cardId, card)
      return frame
    }
    let lastSend
    // A turn may be stopped between claim and admission. Return the receipt first.
    const closeDeck = async ({ sessionId, deckId }) => {
      const close = await request(HOST.post, ROUTE.deckClose, { sessionId, deckId })
      assert.deepEqual(await close.json(), { ok: true, closed: true })
    }
    const queueCards = async (cards, frame) => {
      frame ??= await snapshot()
      const body = submission({ ...frame, cards: [...versions.values()] }, cards)
      lastSend = body
      const response = await post(body)
      if (!response.ok) return response
      const receipt = await response.clone().json()
      assert.equal(typeof receipt.closed, 'boolean')
      assert.deepEqual(receipt, { ...accepted, closed: receipt.closed })
      return response
    }
    const submitCards = async (cards, frame) => {
      const response = await queueCards(cards, frame)
      if (response.ok && !(await response.clone().json()).closed) await closeDeck(lastSend)
      return response
    }
    const answerCards = async (cards) => {
      const frame = await snapshot()
      const agent = ctx.agents.get(frame.managerSessionId)
      const before = answerMessages(agent).length
      const idle = agent.status === 'idle'
      const response = await submitCards(cards, frame)
      if (response.ok && idle) assert.ok(await until(() => answerMessages(agent).length > before, HOST.waitMs), 'no answer admitted')
      return response
    }
    beforeMount?.(ctx)
    await mount()
    return {
      ctx, requests, withAsksStream, post, refuseWrite, warnings,
      manager: autoOpen ? await ensure() : undefined,
      reload: async () => { await mount(); return ensure() },
      snapshot, queueCards, closeDeck, submitCards, answerCards, retry: () => post(lastSend),
      answer: (cardId, answers) => answerCards([{ cardId, answers }]),
    }
  }
}
export const withWorld = (t, scenario) => QuestionWorld.run(t, scenario)
/** A tool call through DSH's batch (the model's own path): the tool result. */
export const call = async (agent, name, args) => (await executeTool(agent, name, args, HOST.callBudget)).result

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
  .filter(({ type, data }) => type === HOST.userMessage && [HOST.user, HOST.wake].includes(data.source?.kind)).map(({ data }) => data)
export const userInputs = ({ messages }) => messages.filter(({ role, source }) => role === HOST.user && [HOST.user, HOST.wake].includes(source?.kind))
export const answerMessages = (manager) => userMessages(manager).filter((m) => textOf(m).includes(HOST.answerPrefix))
export const answerPrompts = (requests) => requests.filter((request) => userInputs(request).some((m) => textOf(m).includes(HOST.answerPrefix)))

/** `answers` reordered to the order of `questions` (the requirement's order for the summary and the envelope). */
const toQuestionOrder = (questions, answers) => questions.flatMap(({ id: qid }) => answers.filter((answer) => answer.id === qid))
const envelopeOf = (entries) => ({ cards: entries.map(({ questions, cardId, answers }) => ({ cardId, answers: toQuestionOrder(questions, answers) })) })

/** One answer member per question, with its own exact summary and envelope. */
const membersOf = (entries) => entries.flatMap(({ questions, cardId, answers }) =>
  toQuestionOrder(questions, answers).map((answer) => ({ questions, cardId, answers: [answer] })))
function memberText(entry) {
  const { summary } = HOST
  const [{ id, selected, custom }] = entry.answers
  const { question } = entry.questions.find((item) => item.id === id)
  const parts = [...selected, ...(custom?.trim() ? [custom.trim()] : [])]
  const line = parts.length ? summary.answered + question + summary.arrow + parts.join(summary.join) : summary.skipped + question
  return line + summary.blank + HOST.answerPrefix + JSON.stringify(envelopeOf([entry]))
}
export const combinedText = (entries) => membersOf(entries).flatMap((entry) => [contextBlock.text, memberText(entry)]).join(HOST.summary.line)
/** R2 for one card: the one-card case of G. */
export const answerText = (questions, { cardId, answers }) => combinedText([{ questions, cardId, answers }])

/** The envelope is the last line, still JSON after the prefix, carrying every card; the whole text is exactly G's. */
export function expectCombinedAnswer(message, entries) {
  assert.equal(message?.role, HOST.user)
  assert.equal(message.source?.kind, HOST.wake)
  const text = textOf(message)
  const members = membersOf(entries)
  assert.equal(message.content.length, members.length * 2)
  for (const [index, entry] of members.entries()) {
    assert.deepEqual(message.content[index * 2], contextBlock)
    const block = message.content[index * 2 + 1]
    assert.equal(block.type, 'text')
    const last = block.text.split(HOST.summary.line).at(-1)
    assert.ok(last.startsWith(HOST.answerPrefix), 'the envelope must be the last line: ' + JSON.stringify(text))
    assert.deepEqual(JSON.parse(last.slice(HOST.answerPrefix.length)), envelopeOf([entry]))
    assert.ok(block.text.includes(HOST.summary.blank + HOST.answerPrefix), 'a blank line must separate the summary from the envelope: ' + JSON.stringify(text))
  }
  assert.equal(text, combinedText(entries), 'the delivered text is the summary, a blank line, then the envelope')
}
/** One card's answer message (a legacy request, or a {cards} request of one card). */
export const expectUserAnswer = (message, { cardId, answers }, questions) => expectCombinedAnswer(message, [{ questions, cardId, answers }])

/** A refused POST: the status its code carries and exactly {ok: false, code}. */
export async function expectRefused(response, code, label) {
  assert.equal(response.status, STATUS[code], label + ': HTTP status')
  assert.deepEqual(await response.json(), { ok: false, code }, label)
}

/** File every spec as its own card; returns [{questions, answers, cardId}] in filing order. */
export async function fileCards(manager, specs = SPECS) {
  const entries = []
  for (const spec of specs) entries.push({ ...spec, cardId: cardIdOf(await call(manager, FORM.ask, { questions: spec.questions })) })
  return entries
}
/** The request body for `entries` (each answers given in reverse, to show the envelope reorders them). */
export const cardsOf = (entries) => entries.map(({ cardId, answers }) => ({ cardId, answers: [...answers].reverse() }))
export const pendingOf = (entries) => entries.map(({ cardId, questions }) => ({ cardId, questions }))

/**
 * Wait until the manager holds `count` messages of `select` (default: user messages) and is quiet (held replies,
 * 2026-11-30: an accepted reply is handed over only once the manager is idle, so it may arrive after an idle point).
 */
export async function arrived(manager, count, select = userMessages) {
  assert.ok(await until(async () => { await manager.whenIdle(); return select(manager).length >= count }, HOST.waitMs * 2),
    'expected ' + count + ' message(s), got ' + JSON.stringify(select(manager).map(textOf)))
  await manager.whenIdle()
  await sleep(HOST.quietMs)
  await manager.whenIdle()
}

export const holdUntilAbort = async ({ signal }) => { if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true })) }
/** A model hook holding only the first request until `release()`; the manager is busy meanwhile. */
export function firstHeld() {
  const gate = Promise.withResolvers()
  let held = false
  return { hook: async ({ signal }) => {
    if (held || signal.aborted) return
    held = true
    signal.addEventListener('abort', gate.resolve, { once: true })
    try { await gate.promise } finally { signal.removeEventListener('abort', gate.resolve) }
  }, release: () => gate.resolve() }
}
/**
 * A non-owner caller's source (a principal present): its message keeps the manager busy without
 * answering any card. (Under approach D's first cut an admitted OWNER message without an answer block
 * answered every pending own question (C4); A1 of the follow-ups removed that, and the non-owner source
 * keeps these route rows independent of either rule.)
 */
export const NON_OWNER = Object.freeze({ kind: HOST.user, principal: Object.freeze({ kind: 'agent', id: 'fbtest-busy-caller' }) })
/** Start a manager turn (a non-owner user message, see NON_OWNER) and wait until its model request is held by the case's hook. */
export async function busy(sdk, manager, requests) {
  const { createUserMessage } = await sdk.host('dsh-llm')
  manager.steer(createUserMessage({ source: NON_OWNER, content: [{ type: 'text', text: HOST.reply }] }))
  assert.ok(await until(() => requests.length > 0, HOST.callBudget), 'manager did not reach the held model request')
}
/** R4: DSH refuses the steer itself until the returned mock is restored. */
export const refuseSteer = (t, manager) => t.mock.method(manager, 'steer', () => { throw new Error('fbtest: DSH refused the steer') })

// ask_user_withdraw (the user, 2026-11-28: Fishball may withdraw questions it asked).
export const ids = (questions) => questions.map(({ id }) => id)
export const report = (cardId, lists = {}) => ({ ok: true, cardId, withdrawn: [], answered: [], skipped: [], unknown: [], ...lists })
export async function withdraw(agent, args) {
  const out = await call(agent, WITHDRAW_TOOL, args)
  assert.equal(out.isError, false, textOf(out))
  return JSON.parse(textOf(out))
}

// R3: answers given back (the card open again with returnedAnswers [{id, selected, custom?, returnedAt}]).
export const openCardOf = (frame, cardId) => frame.cards.find((item) => item.cardId === cardId && item.state === FORM.open)
export const byQuestionId = (items) => [...items].sort((x, y) => x.id.localeCompare(y.id))
const withoutStamp = ({ returnedAt, ...answer }) => answer
/** `cardId` is open again, lists `questions` and carries exactly `returned` as returnedAnswers, each with a finite returnedAt. */
export function expectReturned(frame, cardId, questions, returned) {
  const listed = openCardOf(frame, cardId)
  assert.ok(listed, 'the card is not back on the pile: ' + cardId + ' ' + JSON.stringify(frame.cards))
  assert.deepEqual(listed.questions, questions, 'the returned questions are listed again')
  const got = listed.returnedAnswers ?? []
  for (const item of got) assert.ok(Number.isFinite(item.returnedAt), 'returnedAt must be a time: ' + JSON.stringify(item))
  assert.deepEqual(byQuestionId(got.map(withoutStamp)), byQuestionId(returned), 'returnedAnswers carry the user\'s earlier answers')
}
export const nothingReturned = (frame) => frame.cards.every((item) => !(item.returnedAnswers?.length > 0))
/** Poll until each requested card is back with the required returned answers. */
export async function untilReturned(snapshot, cardIds, ready = (answers) => answers.length > 0) {
  let frame
  const back = await until(async () => {
    frame = await snapshot()
    return cardIds.every((cardId) => ready(openCardOf(frame, cardId)?.returnedAnswers ?? []))
  }, HOST.waitMs)
  assert.ok(back, 'not given back: ' + JSON.stringify(frame?.cards))
  return frame
}
/** The re-send of what came back: one {cards} body built from each card's returnedAnswers. */
export const resendOf = (frame, cardIds) => cardIds.map((cardId) => ({ cardId, answers: openCardOf(frame, cardId).returnedAnswers.map(withoutStamp) }))
export const queuedAnswer = (manager) => [...manager.inbox.nextTurn, ...manager.inbox.nextStep].find((m) => JSON.stringify(m.content).includes(HOST.answerPrefix))
