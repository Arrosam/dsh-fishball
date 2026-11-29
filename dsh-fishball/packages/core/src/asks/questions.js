/** Local Fishball questions share the card layer, not a connector's offer lifecycle. */
import { randomUUID } from 'node:crypto'
import { createUserMessage, freezeMessage } from '@deepseek-ai/dsh-llm'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { MCP, REASON } from '../../contracts/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { HOST } from '../events/constants.js'
import { createHandover } from '../events/handover.js'
import { emitIsolated, subscribe } from '../link/listeners.js'
import { renderJson } from '../tool-output.js'
import { ASK_LOG, ASK_TOOL, ASK_TOOL_DEFINITION, CARD_STATE, QUESTION_CARD as Q } from './constants.js'
import { answersOf, isRecord, isSkip, questionProblems, questionsOf, questionSchema, QUESTION_PARAMETERS, WITHDRAW_PARAMETERS, withdrawalOf } from './question-shape.js'

const { refusal: REFUSAL } = MCP
const refusal = (code) => ({ ok: false, code })
const ok = Object.freeze({ ok: true })

export async function openQuestionCards(ctx, { defineDomain, domainTable }) {
  const domain = await ctx.storage.domain.open(defineDomain({
    name: Q.domain, version: Q.version, tables: { [Q.table]: domainTable(questionSchema) },
  }))
  return { table: domain.table(Q.table), close: () => domain.close() }
}

/**
 * The one answer message Fishball receives for a send (the user, 2026-11-28: what the user sees in
 * the chat must be readable; Fishball keeps its structured data; and 2026-11-30: every card answered
 * in one send arrives as ONE message). One summary line per answered question, cards in the send's
 * order, then the envelope as the last line: `{cards: [{cardId, answers}]}`, which the model reads and
 * fishball-page hides from the bubble (fishball-page/client.js ANSWER_ENVELOPE, which restates the separator and
 * the prefix). `parts` is `[{record, answers}]`, built from each card's own questions, so a retry or
 * a recovery sends the identical text; a reply queued by an older build is re-sent in this shape.
 */
function replyText(parts) {
  const summary = parts.flatMap(({ record, answers }) => {
    const questionText = new Map(record.questions.map(({ id, question }) => [id, question]))
    return answers.map((answer) => (isSkip(answer)
      ? Q.answerSummary.skipped(questionText.get(answer.id))
      : Q.answerSummary.answered(questionText.get(answer.id), [...answer.selected, ...(answer.custom ? [answer.custom] : [])].join(Q.answerSummary.choiceSeparator))))
  })
  const cards = parts.map(({ record, answers }) => ({ cardId: record.cardId, answers }))
  return summary.join(Q.answerSummary.lineBreak) + Q.answerSummary.envelopeSeparator + Q.answerPrefix + JSON.stringify({ cards })
}

/**
 * The cards of one answer request, `[{cardId, answers}]` (answers still unchecked), or undefined when
 * the request is malformed: a non-empty list of distinct cardIds.
 */
function requestedCards(cards) {
  if (!Array.isArray(cards) || cards.length === 0 || !cards.every((item) => isRecord(item) && typeof item.cardId === 'string')) return undefined
  return new Set(cards.map(({ cardId }) => cardId)).size === cards.length ? cards : undefined
}

/** ask_user's refusal: every problem by path, then a call that would be accepted. */
const invalidText = (problems) => `${Q.invalid.lead} ${problems.join(Q.invalid.separator)}.${Q.invalid.example}${JSON.stringify(Q.invalid.exampleCall)}`

const textBlock = (text) => ({ type: 'text', text })

export function createQuestionCards({ table, resolveAgent, ownsSession, flush, watchSession, logger }) {
  const listeners = new Set()
  const warnFailed = (error) => logger?.warn(ASK_LOG.commitFailed, Q.kind, codeOf(error))
  let tail = Promise.resolve()
  let closed = false
  const run = (task) => {
    const result = tail.then(async () => {
      if (closed) return refusal(REFUSAL.operationFailed)
      try { return await task() }
      catch (error) { warnFailed(error); return refusal(REFUSAL.operationFailed) }
    })
    tail = result.then(() => undefined)
    return result
  }
  const publish = () => emitIsolated(listeners)
  const records = () => [...table.entries()].map(([, record]) => record)

  /**
   * One queued reply message per send, which may answer several cards: each card's outbox keeps its
   * own share `{messageId, answers, cards}`, where `cards` is the send's cardIds in order (absent on
   * replies queued by builds that sent one message per card: that card alone). messageId → cardIds.
   */
  const cardsOfReply = (cardId, reply) => reply.cards ?? [cardId]
  // In send order (`queuedAt`; replies of older builds first), so a restart re-delivers them in order.
  const outstanding = new Map(records().flatMap(({ cardId, outbox = [] }) => outbox.map((reply) => [reply, cardsOfReply(cardId, reply)]))
    .sort(([left], [right]) => (left.queuedAt ?? 0) - (right.queuedAt ?? 0)).map(([reply, cards]) => [reply.messageId, cards]))
  /** A reply's shares that are still queued, `[{record, reply}]` in the send's order. */
  const partsOf = (messageId) => (outstanding.get(messageId) ?? []).flatMap((cardId) => {
    const record = table.get(cardId)
    const reply = record?.outbox?.find((item) => item.messageId === messageId)
    return reply === undefined ? [] : [{ record, reply }]
  })
  const textOf = (parts) => replyText(parts.map(({ record, reply }) => ({ record, answers: reply.answers })))
  const admitted = (live, id) => live.session.snapshotEvents().some((event) => event.type === Q.event.admitted && event.data.id === id)
  const messageOf = (messageId) => freezeMessage({ id: messageId, role: 'user', source: Q.replySource, content: [textBlock(textOf(partsOf(messageId)))] })

  const confirmedIds = ({ answeredIds = [] }, { answers }) => [...new Set([...answeredIds, ...answers.map(({ id }) => id)])]
  const queuedIds = ({ outbox = [] }) => outbox.flatMap(({ answers }) => answers.map(({ id }) => id))
  // Skips are recorded when claimed; an outbox from before skippedIds existed still says so itself.
  const skippedIds = ({ skippedIds: recorded = [], outbox = [] }) => [...new Set([...recorded,
    ...outbox.flatMap(({ answers }) => answers.filter(isSkip).map(({ id }) => id))])]
  /**
   * A card with nothing left to show or deliver shrinks to a stub. The stub keeps the id lists, so
   * a later ask_user_withdraw still reports those questions as answered, skipped or withdrawn.
   * Stubs settled by builds before ask_user_withdraw kept no ids: their questions report `unknown`.
   */
  const settledOr = (record, next) => {
    const { cardId, sessionId, questions, withdrawnIds = [] } = next
    const answeredIds = next.answeredIds ?? []
    if (next.outbox?.length || answeredIds.length + withdrawnIds.length !== questions.length) return next
    return { cardId, sessionId, settled: true, answeredIds, skippedIds: skippedIds(record), withdrawnIds }
  }

  /** Records every share of an admitted reply as answered; each card keeps its later replies queued. */
  async function complete(messageId) {
    let changed = false
    for (const { record, reply } of partsOf(messageId)) {
      const { answeredIds = [], outbox } = record
      const completed = confirmedIds(record, reply)
      await table.put(record.cardId, settledOr(record, { ...record, skippedIds: skippedIds(record), answeredIds: completed, outbox: outbox.filter((item) => item !== reply) }))
      if (completed.length !== answeredIds.length) changed = true
    }
    outstanding.delete(messageId)
    retried.delete(messageId)
    if (changed) publish()
  }

  const unwatch = watchSession((log, event) => {
    if (event.type !== Q.event.admitted || !ownsSession(log.id) || !outstanding.has(event.data.id)) return
    void run(async () => {
      if (partsOf(event.data.id).length === 0) return
      if (!await flush(log)) throw new Error(Q.answerUnavailable)
      await complete(event.data.id)
    })
  })

  /**
   * Delivery (the 2026-11-30 rework; the user's reports that answers never reached Fishball): a
   * reply is handed to the manager only when it is truly idle, through the hand-over the events
   * and reminders use (events/handover.js), never queued behind a running turn. A followup queued
   * on a busy agent is lost when that turn is stopped or fails, and nothing wakes it again until
   * the next start (events/delivery.js, S2 rows 12-13); that stranded every answer sent while
   * Fishball was working. Until it is admitted a reply stays in its cards' outboxes (durable, its
   * questions off the pile). One reply is handed over at a time, oldest first; the agent's next idle
   * edge hands over the next. A reply that did not reach the model: after the user's Stop of its
   * turn (or the user removing it from the queue) its questions go straight back to the pile
   * (`release`), so they can be answered again and nothing restarts a turn the user just stopped;
   * after any other end (an error, owner teardown) it is handed over once more, and a second such
   * end gives them back too, so a failure is visible instead of a silent loss or an endless retry.
   */
  // messageId → the agent it was handed to, until the hand-over tells what became of it.
  const handed = new Map()
  const retried = new Set()
  const giveBack = (messageId) => { handed.delete(messageId); void run(() => release(messageId)).finally(drive) }
  const again = (messageId) => {
    if (retried.has(messageId)) return giveBack(messageId)
    handed.delete(messageId)
    retried.add(messageId)
    drive()
  }
  const handover = createHandover({
    isMine: (messageId) => handed.has(messageId),
    // Completion is recorded by the session watcher above (it also covers recovery); here the
    // next reply may go.
    admitted: (messageId) => { handed.delete(messageId); drive() },
    dropped: (messageId, reason) => (reason === REASON.userStopped ? giveBack(messageId) : again(messageId)),
    redeliver: again,
    idle: () => drive(),
    closed: () => closed,
  })

  /** Hands the oldest waiting reply to the manager when it is truly idle; a busy agent's idle edge calls again. */
  function drive() {
    if (!closed) void run(handOverNext)
  }
  // Never throws (runs inside `run`). A hand-over the agent refuses (its followup throws) gives the
  // reply's questions straight back (`release`), so they are never left claimed: a later send that
  // differs would otherwise be refused already-settled for good. Any other failure is logged and
  // retried at the next idle edge or start.
  async function handOverNext() {
    try { await tryHandOver() } catch (error) { warnFailed(error) }
  }
  async function tryHandOver() {
    if (handed.size > 0 && !await abandoned()) return
    // The oldest reply of the manager core owns now: a reply held for an earlier manager session
    // (replaced since) must not stand in front of every later send.
    const messageId = [...outstanding.keys()].find((id) => { const parts = partsOf(id); return parts.length > 0 && ownsSession(parts[0].record.sessionId) })
    if (messageId === undefined) return
    const { sessionId } = partsOf(messageId)[0].record
    const live = await resolveAgent(sessionId)
    if (live?.id !== sessionId) return
    // Already admitted (by an earlier process whose completion write did not land, or just now,
    // before the session watcher's task ran): record it, after the log is durable, as the watcher does.
    if (admitted(live, messageId)) {
      if (!await flush(live.session)) throw new Error(Q.answerUnavailable)
      await complete(messageId)
      drive()
      return
    }
    const job = handover.handOver(live, messageOf(messageId))
    if (job === undefined) return
    handed.set(messageId, live)
    // Awaited, so an answer POST to an idle manager resolves once its turn holds the reply.
    try { await job } catch (error) {
      warnFailed(error)
      handed.delete(messageId)
      await release(messageId)
    }
  }

  /**
   * Whether the reply handed over is lost without any event telling so (review W1): its agent was
   * replaced, or it sits idle with the reply neither pending in its inbox nor admitted. It is then
   * handed over again (not counted as a failure: it never reached a turn).
   */
  async function abandoned() {
    const [[messageId, agent]] = handed
    const live = await resolveAgent(agent.id)
    const pending = (list) => list.some((message) => message.id === messageId)
    const lost = live !== agent || (agent.status === HOST.idle && !pending(agent.inbox.nextTurn) && !pending(agent.inbox.nextStep) && !admitted(agent, messageId))
    if (lost) handed.delete(messageId)
    return lost
  }

  /** Gives a reply's questions back to the pile: its share leaves every card's outbox. */
  async function release(messageId) {
    const parts = partsOf(messageId)
    for (const { record, reply } of parts) {
      await table.put(record.cardId, { ...record, outbox: record.outbox.filter((item) => item !== reply), skippedIds: (record.skippedIds ?? []).filter((id) => !reply.answers.some((answer) => answer.id === id)) })
    }
    outstanding.delete(messageId)
    retried.delete(messageId)
    if (parts.length > 0) { logger?.warn(Q.answerReturned, parts.length); publish() }
  }

  /** The queued reply an exact repeat of `checked` (same cards in order, same answers) belongs to, if any. */
  function retryOf(checked) {
    const cardIds = checked.map(({ record }) => record.cardId)
    const same = (reply, answers) => JSON.stringify(reply.answers) === JSON.stringify(answers)
    const first = checked[0].record.outbox?.find((reply) => same(reply, checked[0].answers))
    if (first === undefined || JSON.stringify(cardsOfReply(cardIds[0], first)) !== JSON.stringify(cardIds)) return undefined
    return checked.every(({ record, answers }) => record.outbox?.some((reply) => reply.messageId === first.messageId && same(reply, answers))) ? first.messageId : undefined
  }

  /**
   * One send from the pile: `cards` is `[{cardId, answers}]`, each any non-empty set of that card's
   * still-pending questions (the user, 2026-11-30: everything answered in one send reaches Fishball
   * as ONE message, grouped by cardId). All or nothing: the first refusal of any card refuses the
   * whole send and claims nothing. An exact repeat of a queued send re-delivers it, nothing new.
   */
  function answer(cards) {
    const requested = requestedCards(cards)
    if (requested === undefined) return Promise.resolve(refusal(REFUSAL.invalidArguments))
    return run(async () => {
      const checked = []
      for (const { cardId, answers: input } of requested) {
        const record = table.get(cardId)
        if (record === undefined || !ownsSession(record.sessionId)) return refusal(SEAM_TARGETS.refusal.unknownTarget)
        // A late click on a row Fishball withdrew: the question is no longer open (UI: "expired"),
        // checked before `settled` because withdrawing the last pending question settles the card.
        if (Array.isArray(input) && input.some((item) => record.withdrawnIds?.includes(item?.id))) return refusal(REFUSAL.expired)
        if (record.settled) return refusal(REFUSAL.alreadySettled)
        const answers = answersOf(record.questions, input)
        if (answers === undefined) return refusal(REFUSAL.invalidArguments)
        checked.push({ record, answers })
      }
      const retry = retryOf(checked)
      const claimedAgain = ({ record, answers }) => {
        const claimed = new Set([...(record.answeredIds ?? []), ...queuedIds(record)])
        return answers.some(({ id }) => claimed.has(id))
      }
      if (retry === undefined && checked.some(claimedAgain)) return refusal(REFUSAL.alreadySettled)
      // ownsSession held for every card, so they all belong to the one manager session.
      const { sessionId } = checked[0].record
      const live = await resolveAgent(sessionId)
      if (live?.id !== sessionId) return refusal(REFUSAL.expired)
      // An exact repeat is already held for delivery: accepted, nothing new.
      if (retry !== undefined) { await handOverNext(); return ok }
      // Persist the reply's identity and claim its question IDs on every card before delivery.
      // The writes are per card (the table has no multi-key transaction): a crash between them
      // leaves the later cards unclaimed, so their questions are simply still pending.
      // Only the id is taken here; the text is built from the stored shares when handed over (messageOf).
      const { id: messageId } = createUserMessage({ source: Q.replySource, content: [] })
      const cardIds = checked.map(({ record }) => record.cardId)
      const queuedAt = Date.now()
      outstanding.set(messageId, cardIds)
      for (const { record, answers } of checked) {
        const reply = { messageId, answers, cards: cardIds, queuedAt }
        await table.put(record.cardId, { ...record, answeredIds: record.answeredIds ?? [], outbox: [...(record.outbox ?? []), reply], skippedIds: skippedIds({ ...record, outbox: [reply] }) })
      }
      publish()
      // Handed over now when the manager is idle (inside this serialized task); otherwise held
      // until its next idle edge, and accepted. Refused only when the idle manager refused it: its
      // questions are pending again, so the browser keeps the marks and shows the refusal.
      await handOverNext()
      return outstanding.has(messageId) ? ok : refusal(REFUSAL.operationFailed)
    })
  }

  /**
   * ask_user_withdraw: removes still-pending questions of `sessionId`'s own card. Answered,
   * queued and skipped questions stand (they are reported, not refused); repeats are idempotent.
   * Only cards this module files are reachable, so permission cards and managed sessions'
   * questions can never be withdrawn here.
   */
  function withdraw(sessionId, { cardId, questionIds }) {
    return run(async () => {
      const record = table.get(cardId)
      if (record === undefined || record.sessionId !== sessionId || !ownsSession(sessionId)) return refusal(Q.withdraw.unknownCard)
      const { questions = [], answeredIds = [], withdrawnIds = [] } = record
      const skipped = new Set(skippedIds(record))
      const answered = new Set([...answeredIds, ...queuedIds(record)])
      const asked = new Set([...questions.map(({ id }) => id), ...answered, ...withdrawnIds])
      const requested = questionIds ?? [...asked]
      const report = { ok: true, cardId, withdrawn: [], answered: [], skipped: [], unknown: [] }
      for (const id of requested) {
        if (!asked.has(id)) report.unknown.push(id)
        else if (skipped.has(id)) report.skipped.push(id)
        else if (answered.has(id)) report.answered.push(id)
        else report.withdrawn.push(id)
      }
      const added = report.withdrawn.filter((id) => !withdrawnIds.includes(id))
      if (added.length > 0) {
        await table.put(cardId, settledOr(record, { ...record, withdrawnIds: [...withdrawnIds, ...added] }))
        publish()
      }
      return report
    })
  }

  return Object.freeze({
    list: () => records().flatMap((record) => {
      const { sessionId, settled, cardId, questions, askedAt, answeredIds = [], withdrawnIds = [] } = record
      if (settled || !ownsSession(sessionId)) return []
      // A question held for delivery (in an outbox) has left the pile; a released one comes back.
      const claimed = new Set([...answeredIds, ...withdrawnIds, ...queuedIds(record)])
      const pending = questions.filter(({ id }) => !claimed.has(id))
      return pending.length === 0 ? [] : [{ kind: Q.kind, handle: cardId, cardId, sessionId, questions: pending, askedAt, state: CARD_STATE.open }]
    }),
    onChange: (fn) => subscribe(listeners, fn),
    answer,
    toolFor: (sessionId) => ({
      name: ASK_TOOL.fileCard,
      description: Q.description,
      parameters: QUESTION_PARAMETERS,
      output: { schema: ASK_TOOL_DEFINITION.schema, render: renderJson },
      async execute(input) {
        // A raw definition gets no validation from DSH (constants.js ASK_TOOL_DEFINITION).
        const problems = questionProblems(input?.questions)
        if (problems.length > 0) throw new TypeError(invalidText(problems))
        const questions = questionsOf(input.questions)
        const result = await run(async () => {
          if (!ownsSession(sessionId)) return refusal(REFUSAL.expired)
          const cardId = Q.idPrefix + randomUUID()
          await table.put(cardId, { cardId, questions, sessionId, askedAt: Date.now() })
          publish()
          return { cardId }
        })
        if (result.cardId === undefined) throw new Error(Q.fileUnavailable)
        return result
      },
    }),
    withdrawToolFor: (sessionId) => ({
      name: ASK_TOOL.withdrawQuestions,
      description: Q.withdraw.description,
      parameters: WITHDRAW_PARAMETERS,
      output: { schema: ASK_TOOL_DEFINITION.schema, render: renderJson },
      async execute(input) {
        // A raw definition gets no validation from DSH (constants.js ASK_TOOL_DEFINITION).
        const withdrawal = withdrawalOf(input)
        if (withdrawal === undefined) throw new TypeError(Q.withdraw.invalid)
        return withdraw(sessionId, withdrawal)
      },
    }),
    /**
     * At app ready: replies held when the last process ended are handed over again, one message
     * per send however many cards it answers (a copy left pending in DSH's inbox is removed first,
     * events/handover.js). A row reload may join an agent between its inbox claim and its
     * user/message append, so that activity finishes before a delivery counts as missing.
     */
    async recover(liveAgent) {
      const pending = records().filter(({ sessionId, outbox }) => outbox?.length && ownsSession(sessionId))
      if (pending.length === 0) return
      await liveAgent(pending[0].sessionId)?.whenIdle()
      drive()
    },
    close() {
      closed = true
      unwatch()
      listeners.clear()
      return tail
    },
  })
}

/** One presentation feed; keep local and connector answer semantics in their respective owners. */
export function cardFeed(permissions, questions) {
  const list = () => Object.freeze([...permissions.list(), ...questions.list()].sort((a, b) => a.askedAt - b.askedAt))
  return Object.freeze({
    list,
    onChange(fn) {
      const push = () => fn(list())
      const offPermissions = permissions.onChange(push)
      const offQuestions = questions.onChange(push)
      return () => { offPermissions(); offQuestions() }
    },
    answer: permissions.answer,
    answerQuestion: questions.answer,
  })
}
