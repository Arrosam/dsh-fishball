/**
 * Fishball's own question cards in the waiting panel, including amenity questions it projects.
 * A managed session's request is never one of these cards; there is no connector offer lifecycle.
 */
import { createHash, randomUUID } from 'node:crypto'
import { createUserMessage, freezeMessage } from '@deepseek-ai/dsh-llm'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { MCP } from '../../contracts/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { createHandover } from '../events/handover.js'
import { emitIsolated, subscribe } from '../link/listeners.js'
import { renderJson } from '../tool-output.js'
import { REBIND } from '../history/rebind.js'
import { HIGH_RISK } from './high-risk.js'
import { ASK_LOG, ASK_TOOL, ASK_TOOL_DEFINITION, CARD_STATE, QUESTION_CARD as Q } from './constants.js'
import { answerTo, isOwnerReply, quotes, replyOf } from './composer-reply.js'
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
const replyContentHash = (text) => createHash('sha256').update(text).digest('hex')

export function createQuestionCards({ table, resolveAgent, ownsSession, flush, watchSession, logger, waiting, managerSessionId }) {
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
  // The provider owns the live question; Core stores only its ordinary reply/outbox state.
  /**
   * An amenity's waiting questions as cards of `sessionId` (by default the manager the page shows). History
   * trim's blockers pass the recorded manager id instead (review P1-8): the page's id is absent while the
   * manager is quiesced, exactly when the fenced re-check runs.
   */
  const projected = (sessionId = managerSessionId?.()) => {
    if (!sessionId || !ownsSession(sessionId)) return []
    return (waiting?.()?.questions() ?? []).map(({ cardId, question, askedAt, source }) => ({
      cardId, sessionId, questions: [question], askedAt, source,
    }))
  }
  function recordOf(cardId, live = projected()) {
    const stored = table.get(cardId)
    if (stored && !stored.source) return stored
    const current = live.find((card) => card.cardId === cardId)
    if (!current || (stored && stored.source !== current.source)) return undefined
    // A retired manager's reply cannot settle or hide a question from the current manager.
    return stored?.sessionId === current.sessionId ? stored : current
  }
  function pendingOf(record) {
    if (!record || record.settled || !ownsSession(record.sessionId)) return []
    const claimed = new Set([...(record.answeredIds ?? []), ...(record.withdrawnIds ?? []), ...queuedIds(record)])
    return record.questions.filter(({ id }) => !claimed.has(id))
  }

  /**
   * One queued reply message per send, which may answer several cards: each card's outbox keeps its
   * own share `{messageId, answers, cards}`, where `cards` is the send's cardIds in order (absent on
   * replies queued by builds that sent one message per card: that card alone). messageId → cardIds.
   */
  const cardsOfReply = (cardId, reply) => reply.cards ?? [cardId]
  // In send order (`queuedAt`; replies of older builds first).
  const outstanding = new Map(records().flatMap(({ cardId, outbox = [] }) => outbox.map((reply) => [reply, cardsOfReply(cardId, reply)]))
    .sort(([left], [right]) => (left.queuedAt ?? 0) - (right.queuedAt ?? 0)).map(([reply, cards]) => [reply.messageId, cards]))
  // The replies an earlier process left (recover's alone): a send made in this process is never
  // taken for one a restart lost, whatever state its message is in when recover runs.
  const fromStore = new Set(outstanding.keys())
  /** A reply's shares that are still queued, `[{record, reply}]` in the send's order. */
  const partsOf = (messageId) => (outstanding.get(messageId) ?? []).flatMap((cardId) => {
    const record = table.get(cardId)
    const reply = record?.outbox?.find((item) => item.messageId === messageId)
    return reply === undefined ? [] : [{ record, reply }]
  })
  const textOf = (parts) => replyText(parts.map(({ record, reply }) => ({ record, answers: reply.answers })))
  const admitted = (live, id) => live.session.snapshotEvents().find((event) => event.type === Q.event.admitted && event.data.id === id)?.data
  const pendingIn = (live, id) => [live.inbox.nextStep, live.inbox.nextTurn].some((list) => list.some((message) => message.id === id))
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
    const { cardId, sessionId, questions, withdrawnIds = [], approvedIds = [], usedApprovalIds = [] } = next
    const answeredIds = next.answeredIds ?? []
    if (next.outbox?.length || answeredIds.length + withdrawnIds.length !== questions.length) return next
    // The requests the approved questions name, so an approval still in hand stays bound after the card settles.
    const approvedRequests = Object.fromEntries(approvedIds.flatMap((id) => {
      const approves = questions.find((question) => question.id === id)?.[Q.requestField]
      return approves === undefined ? [] : [[id, approves]]
    }))
    return { cardId, sessionId, ...(record.source ? { source: record.source } : {}), settled: true, answeredIds, skippedIds: skippedIds(record), withdrawnIds, approvedIds, usedApprovalIds, approvedRequests }
  }

  /**
   * The questions a delivered reply approved (high-risk.js): the user picked the option the card
   * marked `approve`. Only an admitted reply counts (`complete`), so an answer DSH never delivered
   * to Fishball approves nothing; a skip or free text never does.
   */
  const approvedBy = (record, { answers }) => answers.filter(({ id, selected }) => selected.length === 1
    && record.questions.find((question) => question.id === id)?.options?.some((option) => option.label === selected[0] && option[Q.approveFlag] === true))
    .map(({ id }) => id)

  /** Records every share of an admitted reply as answered; each card keeps its later replies queued. */
  async function complete(message) {
    const messageId = message.id
    const parts = partsOf(messageId)
    if (parts.length === 0) return
    if (parts.some(({ record, reply }) => record.source || reply.contentHash !== undefined)) {
      // Queue edits preserve the ID but may replace the content. All shares carry the same hash
      // because an earlier attempt could already have compacted some shares before retrying.
      const { record, reply } = parts[0]
      const expected = parts.find(({ reply }) => reply.contentHash !== undefined)?.reply.contentHash
        ?? (parts.length === cardsOfReply(record.cardId, reply).length ? replyContentHash(textOf(parts)) : undefined)
      const [block] = message.content ?? []
      if (expected === undefined || message.source?.kind !== Q.replySource.kind || message.content?.length !== 1
          || block?.type !== 'text' || typeof block.text !== 'string' || replyContentHash(block.text) !== expected) {
        await release(messageId, { returned: true })
        return
      }
    }
    let changed = false
    for (const { record, reply } of parts) {
      // A share whose provider is gone stays durably admitted in its outbox until the provider can
      // settle it. Recovery can replay this idempotent callback, without steering the message again.
      if (await settleShare(record, reply.answers, { skippedIds: skippedIds(record), outbox: record.outbox.filter((item) => item !== reply) })) changed = true
    }
    if (partsOf(messageId).length === 0) outstanding.delete(messageId)
    if (changed) publish()
  }

  /**
   * Records one card's delivered `answers` (with `patch` to the stored record): an amenity's question
   * is settled through its provider first, and without its provider the card is left as it is. The
   * approving answers are recorded (approvedBy). Resolves to whether new questions were answered.
   */
  async function settleShare(record, answers, patch = {}) {
    if (record.source) {
      const provider = waiting?.()?.questionSource(record.source)
      if (!provider) return false
      for (const { id, selected, custom } of answers) await provider.onAnswer({ cardId: record.cardId, questionId: id, selected, custom })
    }
    const answeredIds = confirmedIds(record, { answers })
    const approvedIds = [...new Set([...(record.approvedIds ?? []), ...approvedBy(record, { answers })])]
    await table.put(record.cardId, settledOr(record, { ...record, ...patch, answeredIds, approvedIds }))
    return answeredIds.length !== (record.answeredIds ?? []).length
  }

  // A failed flush or provider write must never steer the reply again. Reconcile the durable
  // admission on the next ordinary idle edge or provider rebind, with no retry timer.
  function retryProjectedReplies() {
    for (const messageId of outstanding.keys()) {
      if (!partsOf(messageId).some(({ record }) => record.source && waiting?.()?.questionSource(record.source))) continue
      void run(async () => {
        const record = partsOf(messageId)[0]?.record
        if (!record || !ownsSession(record.sessionId)) return
        const live = await resolveAgent(record.sessionId)
        const message = live?.id === record.sessionId ? admitted(live, messageId) : undefined
        if (message && await flush(live.session)) await complete(message)
      })
    }
  }

  /**
   * The owner's own composer message (composer-reply.js; the owner, 2026-12-09: a card is answered
   * through DSH's composer, and only the sent message counts): once DSH admitted it to the manager,
   * each quote of a pending question's text answers that question, oldest card first, with the
   * message's unquoted text. A message without such a quote, or with nothing but quotes, answers
   * nothing and stays an ordinary message. Only cards asked before the message (`at`) count, so a
   * re-scan never lets an old message answer a question asked again later. An amenity's question
   * is settled through its provider first; with its provider gone it stays pending.
   */
  async function settleReply(log, message, at) {
    const { quotes: quoted, answer } = replyOf(message)
    if (quoted.length === 0 || answer === '') return
    const live = projected(log.id)
    const open = [...records().filter(({ source, sessionId }) => !source && sessionId === log.id),
      ...live.map(({ cardId }) => recordOf(cardId, live)).filter((record) => record?.source)]
      .filter((record) => pendingOf(record).length > 0 && record.askedAt <= at).sort((a, b) => a.askedAt - b.askedAt)
    // cardId → {record, answers}: each quote answers one pending question once.
    const claimed = new Map()
    for (const quote of quoted) {
      for (const record of open) {
        const taken = claimed.get(record.cardId)?.answers ?? []
        const question = pendingOf(record).find((item) => quotes(item, quote) && !taken.some(({ id }) => id === item.id))
        if (question === undefined) continue
        claimed.set(record.cardId, { record, answers: [...taken, answerTo(question, answer)] })
        break
      }
    }
    if (claimed.size === 0) return
    if (!await flush(log)) throw new Error(Q.answerUnavailable)
    for (const { record, answers } of claimed.values()) await settleShare(record, answers)
    publish()
  }

  /**
   * Re-reads the manager's admitted owner messages (recover): an answer whose settlement a restart,
   * a failed flush or a failed provider write interrupted is settled now. settleReply is idempotent
   * (answered questions are no longer pending).
   */
  async function rescanReplies(live) {
    for (const event of live.session.snapshotEvents()) {
      if (event.type === Q.event.admitted && isOwnerReply(event.data) && !outstanding.has(event.data.id)) await run(() => settleReply(live.session, event.data, event.time ?? Date.now()))
    }
  }

  const unwatch = watchSession((log, event) => {
    if (event.type !== Q.event.admitted || !ownsSession(log.id)) return
    if (!outstanding.has(event.data.id)) {
      if (isOwnerReply(event.data)) void run(() => settleReply(log, event.data, event.time ?? Date.now()))
      return
    }
    void run(async () => {
      if (partsOf(event.data.id).length === 0) return
      if (!await flush(log)) throw new Error(Q.answerUnavailable)
      await complete(event.data)
    })
  })

  /**
   * Delivery (the user, 2026-11-30): a send is an ordinary user message to the manager, steered as
   * the composer steers one. Idle, it starts a turn; busy, DSH admits it at the running turn's next
   * step. No holding of core's own: DSH's queue keeps a steered message through a Stop or a model
   * error (it waits in the inbox and goes in with whatever next wakes the session; probe
   * docs/reviews/dsh-queue-probe.md). Until admitted, the reply stays in its cards' outboxes. A reply
   * DSH did not deliver gives its questions back to the pile WITH the user's answers, still marked,
   * and a Fishball notice (the user's decisions 1 and 5): when it is removed from the queue
   * (by the user, or by DSH's shutdown), when the turn that took it ended before admitting it, or,
   * at the next start, when the log never admitted it. A message only parked by a Stop or an
   * error is neither: DSH still holds it, so it stays sent (it arrives with the next message).
   */
  // messageId → the manager it was steered into, so a give-back can check that agent's queue.
  const steeredInto = new Map()
  /**
   * Gives a reply back unless DSH still holds it: a message replaced in the queue (edited) is
   * reported discarded, then pending again with the same id, and must not be both delivered and
   * given back. Checked inside the serialized task, after the event's own splice has settled.
   */
  const giveBack = (messageId) => {
    if (closed) return
    void run(async () => {
      const live = steeredInto.get(messageId)
      if (live !== undefined && (pendingIn(live, messageId) || admitted(live, messageId))) return
      steeredInto.delete(messageId)
      await release(messageId, { returned: true })
    })
  }
  const handover = createHandover({
    isMine: (messageId) => outstanding.has(messageId),
    // Completion is recorded by the session watcher above, after its flush.
    admitted: (messageId) => { steeredInto.delete(messageId) },
    dropped: giveBack,
    redeliver: giveBack,
    idle: retryProjectedReplies,
    closed: () => closed,
  })

  /**
   * A reply's questions back on the pile: its share leaves every card's outbox. `returned`: the
   * answers it carried are kept on the card (`returnedAnswers`, stamped), so the panel shows them
   * marked again and the notices announce the rows again; a send that was refused outright needs
   * neither (the browser still holds those marks and shows the refusal).
   */
  async function release(messageId, { returned = false, restore = [] } = {}) {
    const parts = partsOf(messageId)
    const at = Date.now()
    for (const { record, reply } of parts) {
      const ids = new Set(reply.answers.map(({ id }) => id))
      const kept = (record.returnedAnswers ?? []).filter(({ id }) => !ids.has(id))
      // A refused re-send puts back the returned answers it had cleared (`restore`: the checked cards).
      const before = restore.find(({ record: earlier }) => earlier.cardId === record.cardId)?.record.returnedAnswers ?? []
      const returnedAnswers = returned ? [...kept, ...reply.answers.map((answer) => ({ ...answer, returnedAt: at }))] : [...kept, ...before.filter(({ id }) => ids.has(id))]
      await table.put(record.cardId, {
        ...record,
        outbox: record.outbox.filter((item) => item !== reply),
        skippedIds: (record.skippedIds ?? []).filter((id) => !ids.has(id)),
        returnedAnswers,
      })
    }
    outstanding.delete(messageId)
    if (parts.length > 0) { if (returned) logger?.warn(Q.answerReturned, parts.length); publish() }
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
   * whole send and claims nothing. An exact repeat of a send still in the outboxes is accepted and
   * sends nothing new.
   */
  function answer(cards) {
    const requested = requestedCards(cards)
    if (requested === undefined) return Promise.resolve(refusal(REFUSAL.invalidArguments))
    return run(async () => {
      const checked = []
      for (const { cardId, answers: input } of requested) {
        const record = recordOf(cardId)
        if (record === undefined || !ownsSession(record.sessionId)) return refusal(table.get(cardId)?.source ? REFUSAL.expired : SEAM_TARGETS.refusal.unknownTarget)
        // A late click on a row Fishball withdrew: the question is no longer open (UI: "expired"),
        // checked before `settled` because withdrawing the last pending question settles the card.
        if (Array.isArray(input) && input.some((item) => record.withdrawnIds?.includes(item?.id))) return refusal(REFUSAL.expired)
        if (record.settled) return refusal(REFUSAL.alreadySettled)
        const answers = answersOf(record.questions, input)
        if (answers === undefined || (record.source && answers.some(isSkip))) return refusal(REFUSAL.invalidArguments)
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
      if (live?.id !== sessionId || checked.some(({ record }) => record.source && !recordOf(record.cardId))) return refusal(REFUSAL.expired)
      // An exact repeat of a send DSH already holds (or admitted): accepted, nothing new.
      if (retry !== undefined) return ok
      // Persist the reply's identity and claim its question IDs on every card before delivery.
      // The writes are per card (the table has no multi-key transaction): a crash between them
      // leaves the later cards unclaimed, so their questions are simply still pending.
      // Only the id is taken here; the text is built from the stored shares (messageOf).
      const { id: messageId } = createUserMessage({ source: Q.replySource, content: [] })
      const cardIds = checked.map(({ record }) => record.cardId)
      const queuedAt = Date.now()
      const contentHash = checked.some(({ record }) => record.source) ? replyContentHash(replyText(checked)) : undefined
      outstanding.set(messageId, cardIds)
      for (const { record, answers } of checked) {
        const reply = { messageId, answers, cards: cardIds, queuedAt, ...(contentHash === undefined ? {} : { contentHash }) }
        const answered = new Set(answers.map(({ id }) => id))
        // A re-send of returned answers clears them; those not re-sent stay returned.
        const returnedAnswers = (record.returnedAnswers ?? []).filter(({ id }) => !answered.has(id))
        await table.put(record.cardId, { ...record, answeredIds: record.answeredIds ?? [], outbox: [...(record.outbox ?? []), reply], skippedIds: skippedIds({ ...record, outbox: [reply] }), returnedAnswers })
      }
      // A provider can retire a block during the table writes above. Don't steer a reply that
      // has not left Core yet if the live decision disappeared in that window.
      if (checked.some(({ record }) => record.source && !recordOf(record.cardId))) {
        await release(messageId, { restore: checked })
        return refusal(REFUSAL.expired)
      }
      publish()
      handover.watch(live)
      steeredInto.set(messageId, live)
      try { await live.steer(messageOf(messageId)) } catch (error) {
        // DSH refused the message: nothing was queued, so the questions are pending again (with
        // any answers they came back with), and the browser keeps the marks and shows the refusal.
        warnFailed(error)
        steeredInto.delete(messageId)
        await release(messageId, { restore: checked })
        return refusal(REFUSAL.operationFailed)
      }
      // Accepted by DSH: its admission completes it, or a give-back returns it. A failed flush here
      // only delays durability; refusing would show "nothing was sent" for a queued message.
      if (!await flush(live.session).catch(() => false)) logger?.warn(ASK_LOG.commitFailed, Q.kind, Q.answerUnavailable)
      return ok
    })
  }

  /**
   * One user approval for a high-risk allow (high-risk.js; the user, 2026-11-30): `{cardId,
   * questionId}` of a card of the manager's whose delivered answer approved that question
   * (`approvedIds`), and whose question names exactly `request` (`{sessionId, requestId}`): an
   * approval authorises only the request it was asked about. It is used up here, so one answer
   * approves one request once; `give` returns it after a call that surely did not land.
   * Serialized with every other card write.
   * @returns {Promise<{ok: true} | {ok: false, code: string}>}
   */
  function useApproval({ cardId, questionId }, request, give = false) {
    return run(async () => {
      const record = table.get(cardId)
      if (record === undefined || !ownsSession(record.sessionId)) return refusal(HIGH_RISK.refusal.unknownCard)
      const used = record.usedApprovalIds ?? []
      if (give) {
        if (used.includes(questionId)) await table.put(cardId, { ...record, usedApprovalIds: used.filter((id) => id !== questionId) })
        return ok
      }
      if (!(record.approvedIds ?? []).includes(questionId)) return refusal(HIGH_RISK.refusal.notApproved)
      if (used.includes(questionId)) return refusal(HIGH_RISK.refusal.used)
      // A settled stub keeps no questions: it remembers the request in `approvedRequests`.
      const approves = record.approvedRequests?.[questionId] ?? record.questions?.find(({ id }) => id === questionId)?.[Q.requestField]
      if (!Object.values(Q.requestFields).every((field) => approves?.[field] === request?.[field])) return refusal(HIGH_RISK.refusal.otherRequest)
      await table.put(cardId, { ...record, usedApprovalIds: [...used, questionId] })
      return ok
    })
  }

  /**
   * ask_user_withdraw: removes still-pending questions of `sessionId`'s own card. Answered,
   * queued and skipped questions stand (they are reported, not refused); repeats are idempotent.
   * Only cards this module files are reachable.
   */
  function withdraw(sessionId, { cardId, questionIds }) {
    return run(async () => {
      const record = table.get(cardId)
      if (record === undefined || record.source || record.sessionId !== sessionId || !ownsSession(sessionId)) return refusal(Q.withdraw.unknownCard)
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

  /** run() answers a refusal instead of throwing; a rebind participant rejects, so the rotation defers or stops. */
  const strictly = async (task) => {
    const result = await run(task)
    if (result?.ok === false) throw new Error(result.code)
    return result
  }
  /**
   * History trim's participant (ARCHITECTURE.md §4): a card of the manager that is open or has a reply
   * in flight blocks, so no card is orphaned or redirected; so does an amenity's projected question that
   * still waits for an answer (the owner, 2026-12-06: losing it is worse than delaying rotation). A settled card moves to the successor:
   * useApproval and ask_user_withdraw check that the card names the current manager, so an approval in
   * hand stays usable and a withdrawal still reports the card's questions.
   */
  const participant = Object.freeze({
    id: REBIND.participant.questions,
    blockers: (managerId) => strictly(async () => {
      const codes = new Set()
      for (const record of records().filter(({ sessionId }) => sessionId === managerId)) {
        if (record.outbox?.length) codes.add(REBIND.blocker.cardOutbox)
        if (!record.settled) codes.add(REBIND.blocker.cardOpen)
      }
      // The page's manager when one is shown, else (quiesced) the id asked about: the amenity's questions are the manager's.
      const shown = managerSessionId?.()
      const live = shown === undefined || shown === managerId ? projected(managerId) : []
      if (live.some(({ cardId }) => pendingOf(recordOf(cardId, live)).length > 0)) codes.add(REBIND.blocker.questionWaiting)
      return [...codes]
    }),
    rebind: ({ from, to }) => strictly(async () => {
      for (const record of records()) if (record.settled && record.sessionId === from) await table.put(record.cardId, { ...record, sessionId: to })
    }),
  })

  return Object.freeze({
    participant,
    /** The panel's cards, oldest first: every card of the manager with a pending question. */
    list: () => {
      const live = projected()
      const visible = [...records().filter(({ source }) => !source), ...live.map(({ cardId }) => recordOf(cardId, live)).filter((record) => record?.source)]
      return Object.freeze(visible.flatMap((record) => {
        const { sessionId, cardId, askedAt } = record
        const pending = pendingOf(record)
        // Answers DSH did not deliver come back marked; projected feedback can't be skipped.
        const returned = (record.returnedAnswers ?? []).filter(({ id }) => pending.some((question) => question.id === id))
        return pending.length === 0 ? [] : [{
          kind: Q.kind, handle: cardId, cardId, sessionId, questions: pending, askedAt, state: CARD_STATE.open,
          ...(record.source ? { requiresAnswer: true } : {}),
          ...(returned.length > 0 ? { returnedAnswers: returned } : {}),
        }]
      }).sort((a, b) => a.askedAt - b.askedAt))
    },
    providerChanged() {
      publish()
      retryProjectedReplies()
    },
    onChange: (fn) => subscribe(listeners, fn),
    answer,
    useApproval,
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
     * At app ready: each reply still in an outbox was either admitted (recorded now) or lost with
     * DSH's inbox, which a restart discards (its questions go back to the pile, marked). A row
     * reload may join an agent between its inbox claim and its user/message append, so that
     * activity finishes before a delivery counts as missing.
     */
    async recover(liveAgent) {
      // Composer answers an earlier process did not get to settle (rescanReplies), per manager asked.
      const asking = new Set(records().filter(({ settled, source, sessionId }) => !settled && !source && ownsSession(sessionId)).map(({ sessionId }) => sessionId))
      const shown = managerSessionId?.()
      if (shown && projected(shown).length > 0) asking.add(shown)
      for (const sessionId of asking) {
        const live = await resolveAgent(sessionId)
        if (live?.id === sessionId) await rescanReplies(live)
      }
      const pending = records().filter(({ sessionId, outbox }) => outbox?.length && ownsSession(sessionId))
      if (pending.length === 0) return
      const { sessionId } = pending[0]
      await liveAgent(sessionId)?.whenIdle()
      for (const messageId of [...fromStore]) await run(async () => {
        const parts = partsOf(messageId)
        if (parts.length === 0 || parts[0].record.sessionId !== sessionId || !ownsSession(sessionId)) return
        const live = await resolveAgent(sessionId)
        if (live?.id !== sessionId) return
        const message = admitted(live, messageId)
        if (message) {
          // Admitted before the last process recorded it: record it now, once the log is durable.
          if (!await flush(live.session)) throw new Error(Q.answerUnavailable)
          await complete(message)
          return
        }
        // DSH's inbox does not survive a restart (dsh-queue-probe case 6), so it never arrived; a
        // copy an older DSH restored would never wake by itself either, and is removed so it cannot
        // be delivered twice. The answers go back to the pile, marked.
        handover.watch(live)
        if (pendingIn(live, messageId)) handover.removeCopy(live, messageId)
        await release(messageId, { returned: true })
      })
    },
    close() {
      closed = true
      unwatch()
      listeners.clear()
      return tail
    },
  })
}
