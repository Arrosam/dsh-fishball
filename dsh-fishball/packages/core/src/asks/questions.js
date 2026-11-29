/** Local Fishball questions share the card layer, not a connector's offer lifecycle. */
import { randomUUID } from 'node:crypto'
import { createUserMessage, freezeMessage } from '@deepseek-ai/dsh-llm'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { MCP } from '../../contracts/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { emitIsolated, subscribe } from '../link/listeners.js'
import { renderJson } from '../tool-output.js'
import { ASK_LOG, ASK_TOOL, ASK_TOOL_DEFINITION, CARD_STATE, QUESTION_CARD as Q } from './constants.js'
import { answersOf, isSkip, questionProblems, questionsOf, questionSchema, QUESTION_PARAMETERS, WITHDRAW_PARAMETERS, withdrawalOf } from './question-shape.js'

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
 * The answer message Fishball receives (the user, 2026-11-28: what the user sees in the chat must
 * be readable; Fishball keeps its structured data). One summary line per answered question, then
 * the unchanged envelope as the last line: the model reads {cardId, answers} from it as before,
 * and fishball-page hides it from the bubble (client.js ANSWER_ENVELOPE, which restates the
 * separator and the prefix). Built from the card's own questions, so within one build a retry or a
 * recovery sends the identical text; a reply queued by an older build is re-sent in this shape.
 */
function replyText({ cardId, questions }, answers) {
  const textOf = new Map(questions.map(({ id, question }) => [id, question]))
  const summary = answers.map((answer) => (isSkip(answer)
    ? Q.answerSummary.skipped(textOf.get(answer.id))
    : Q.answerSummary.answered(textOf.get(answer.id), [...answer.selected, ...(answer.custom ? [answer.custom] : [])].join(Q.answerSummary.choiceSeparator))))
  return summary.join(Q.answerSummary.lineBreak) + Q.answerSummary.envelopeSeparator + Q.answerPrefix + JSON.stringify({ cardId, answers })
}

/** ask_user's refusal: every problem by path, then a call that would be accepted. */
const invalidText = (problems) => `${Q.invalid.lead} ${problems.join(Q.invalid.separator)}.${Q.invalid.example}${JSON.stringify(Q.invalid.exampleCall)}`

const textBlock = (text) => ({ type: 'text', text })

export function createQuestionCards({ table, resolveAgent, ownsSession, flush, watchSession, logger }) {
  const listeners = new Set()
  let tail = Promise.resolve()
  let closed = false
  const run = (task) => {
    const result = tail.then(async () => {
      if (closed) return refusal(REFUSAL.operationFailed)
      try { return await task() }
      catch (error) { logger?.warn(ASK_LOG.commitFailed, Q.kind, codeOf(error)); return refusal(REFUSAL.operationFailed) }
    })
    tail = result.then(() => undefined)
    return result
  }
  const publish = () => emitIsolated(listeners)
  const records = () => [...table.entries()].map(([, record]) => record)

  // Weakly track attempted replies per live agent. The log is authoritative across restarts;
  // within one agent a claimed reply may not have its user/message receipt yet.
  const attempts = new WeakMap()
  const outstanding = new Map(records().flatMap(({ cardId, outbox = [] }) => outbox.map(({ messageId }) => [messageId, cardId])))
  const admitted = (live, id) => live.session.snapshotEvents().some((event) => event.type === Q.event.admitted && event.data.id === id)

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

  async function complete(record, messageId) {
    // Remove only the admitted reply; later replies from the same batch can still be queued.
    const { cardId, answeredIds, outbox } = record
    const reply = outbox.find((item) => item.messageId === messageId)
    const pending = outbox.filter((item) => item !== reply)
    const completed = confirmedIds(record, reply)
    await table.put(cardId, settledOr(record, { ...record, skippedIds: skippedIds(record), answeredIds: completed, outbox: pending }))
    outstanding.delete(messageId)
    if (completed.length !== answeredIds.length) publish()
  }

  const unwatch = watchSession((log, event) => {
    if (event.type !== Q.event.admitted || !ownsSession(log.id)) return
    const cardId = outstanding.get(event.data.id)
    if (cardId !== undefined) void run(async () => {
      const latest = table.get(cardId)
      if (!latest?.outbox?.some(({ messageId }) => messageId === event.data.id)) return
      if (!await flush(log)) throw new Error(Q.answerUnavailable)
      await complete(latest, event.data.id)
    })
  })

  async function deliver(record, { messageId, answers }, live, recovering = false) {
    const { cardId } = record
    const received = admitted(live, messageId)
    if (!received) {
      let tried = attempts.get(live)
      if (tried === undefined) attempts.set(live, tried = new Set())
      const steered = live.inbox.nextStep.find((message) => message.id === messageId)
      const pending = steered ?? live.inbox.nextTurn.find((message) => message.id === messageId)
      if (pending !== undefined && recovering && live.status !== Q.running) {
        // Restored inbox entries do not wake DSH. Requeue a tracked tail entry when
        // possible, so all earlier answers retain their original place in the queue.
        const tail = live.inbox.nextTurn.at(-1)
        const wake = steered ?? (outstanding.has(tail?.id) ? tail : pending)
        live.inbox.remove(wake.id)
        if (steered === undefined) await live.followup(wake)
        else await live.steer(wake)
      } else if (pending === undefined && !tried.has(messageId)) {
        await live.followup(freezeMessage({ id: messageId, role: 'user', source: Q.replySource, content: [textBlock(replyText(record, answers))] }))
      }
      tried.add(messageId)
    }
    if (!await flush(live.session)) throw new Error(Q.answerUnavailable)
    if (received) await complete(record, messageId)
    else {
      const completed = confirmedIds(record, { answers })
      if (completed.length !== record.answeredIds.length) {
        await table.put(cardId, { ...record, answeredIds: completed })
        publish()
      }
    }
    return ok
  }

  function answer(cardId, input) {
    if (typeof cardId !== 'string') return Promise.resolve(refusal(REFUSAL.invalidArguments))
    return run(async () => {
      const record = table.get(cardId)
      if (record === undefined || !ownsSession(record.sessionId)) return refusal(SEAM_TARGETS.refusal.unknownTarget)
      // A late click on a row Fishball withdrew: the question is no longer open (UI: "expired"),
      // checked before `settled` because withdrawing the last pending question settles the card.
      if (Array.isArray(input) && input.some((item) => record.withdrawnIds?.includes(item?.id))) return refusal(REFUSAL.expired)
      if (record.settled) return refusal(REFUSAL.alreadySettled)
      // Any set of the card's questions in one request (the user, 2026-11-29: the card sends every
      // answer given so far as one message); a question already claimed is refused below.
      const answers = answersOf(record.questions, input)
      if (answers === undefined) return refusal(REFUSAL.invalidArguments)
      const { answeredIds = [], outbox = [] } = record
      const retry = outbox.find((reply) => JSON.stringify(reply.answers) === JSON.stringify(answers))
      const claimed = new Set([...answeredIds, ...queuedIds(record)])
      if (retry === undefined && answers.some(({ id }) => claimed.has(id))) return refusal(REFUSAL.alreadySettled)
      const live = await resolveAgent(record.sessionId)
      if (live?.id !== record.sessionId) return refusal(REFUSAL.expired)
      if (retry !== undefined) return deliver(record, retry, live, true)
      // Persist each reply's identity and claim its question IDs in the same write, before enqueue.
      const { id: messageId } = createUserMessage({ source: Q.replySource, content: [textBlock(replyText(record, answers))] })
      const reply = { messageId, answers }
      const answered = { ...record, answeredIds, outbox: [...outbox, reply], skippedIds: skippedIds({ ...record, outbox: [reply] }) }
      await table.put(cardId, answered)
      outstanding.set(messageId, cardId)
      return deliver(answered, reply, live)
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
    list: () => records().flatMap(({ sessionId, settled, cardId, questions, askedAt, answeredIds = [], withdrawnIds = [] }) => {
      if (settled || !ownsSession(sessionId)) return []
      const pending = questions.filter(({ id }) => !answeredIds.includes(id) && !withdrawnIds.includes(id))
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
    async recover(liveAgent) {
      const pending = records().filter(({ sessionId, outbox }) => outbox?.length && ownsSession(sessionId))
      if (pending.length === 0) return
      const { sessionId } = pending[0]
      // A row reload may join an agent between its inbox claim and user/message append. Let
      // that activity finish before deciding the delivery is missing; never wait in the tool.
      await liveAgent(sessionId)?.whenIdle()
      for (const { cardId, outbox } of pending) for (const { messageId } of outbox) await run(async () => {
        const current = table.get(cardId)
        const reply = current?.outbox?.find((item) => item.messageId === messageId)
        if (reply === undefined || !ownsSession(sessionId)) return
        const live = await resolveAgent(sessionId)
        if (live?.id === sessionId) await deliver(current, reply, live, true)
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
