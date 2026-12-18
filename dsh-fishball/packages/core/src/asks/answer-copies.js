/**
 * Main's silent copy of a task's closed card answers (DESIGN §41.2 Q8, split task C05).
 *
 * A task's card answer goes to that task alone (C02); main only learns it, silently, in two phases:
 * 1. When the task's round is sent (its close commits, questions.js `commitRound`), each answered question becomes one
 *    copy, kept on the round's close marker (durable in the same queue append as the close) and written at once as a
 *    DSH plugin record into the main Session recorded at that send, then flushed. A plugin record is durable history
 *    that is never model-visible and starts nothing. Not a native message: R03 found that appending a synthetic
 *    user/message to a Session outside a step made a later resume fail (SessionPersistenceCorruptionError), and a
 *    queued inbox entry would itself start a step or a turn.
 * 2. In main's next natural step (`agent/pre-step`), every recorded copy without its native message joins that step's
 *    input as one ordinary user message, so main's model reads it once, with a request DSH makes anyway.
 * Both phases dedupe by the copy's stable id (task Session, round, card, question): a record is written only while the
 * log has neither that record nor its native message, and a native message only once per record. Main's log is the
 * only state; the fold below reads it (as direct-reply.js and the plugin notices do), so a restart between or after
 * the phases resumes from it. DSH's projection registry is not used for the fold: its units need zod schemas, which
 * core does not depend on.
 *
 * The native message's source is TASK_ANSWER_COPY (owner-input.js), never DSH's `user`, so owner-words extraction
 * (T04) and direct-reply never read a copy as the owner's input.
 */
import { createHash } from 'node:crypto'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { HOST } from '../events/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { TASK_ANSWER_COPY } from '../manager/owner-input.js'
import { QUESTION_CARD as Q } from './constants.js'
import { answerLine, isRecord } from './question-shape.js'

export const ANSWER_COPY = Object.freeze({
  /** The plugin record of one copy in main's log (DSH grammar `plugin:<owner>/<record>`). */
  record: 'plugin:fishball/task-answer-copy',
  /** The record data's version: a record of another version is not read. */
  version: 1,
  /** The native message: a user-role message, its id the prefix and the copy id (one per copy). */
  messageIdPrefix: 'fb_answer_copy_',
  role: 'user',
  /** DSH numbers a turn's steps from 1; a later step with nothing claimed continues after tool calls. */
  firstStep: 1,
  /** The native message's lines: who asked, that the task already has the answer, then the answer's line. */
  text: Object.freeze({
    heading: (taskId, title) => `Fishball task ${taskId}${title === null ? '' : `: ${title}`}`,
    note: 'The owner answered this task\'s question; the task received the answer directly. For your information only.',
  }),
  log: Object.freeze({
    noMain: 'a task\'s card answers were sent while no main Session is recorded; main gets no copy of them',
    untitled: 'the task board did not give task %s a title for main\'s copy of its answers (%s)',
    writeFailed: 'main\'s copy of a task\'s card answers could not be written (%s); the next main start writes it',
  }),
})

const nonBlank = (value) => typeof value === 'string' && value.trim() !== ''
const isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string')

/** A copy as this version writes it, or undefined (a record's data is unknown: pluginRecordOf; a marker's is stored). */
function copyOf(data) {
  if (!isRecord(data) || data.version !== ANSWER_COPY.version || !nonBlank(data.copyId) || !nonBlank(data.mainSessionId)
    || !nonBlank(data.taskId) || (data.title !== null && typeof data.title !== 'string') || typeof data.question !== 'string'
    || !isStrings(data.selected) || (data.custom !== undefined && typeof data.custom !== 'string')) return undefined
  return data
}

/** The copy id a native message carries in its source, or undefined for any other event. */
function nativeIdOf(event) {
  const source = event.type === HOST.userMessage ? event.data?.source : undefined
  return source?.kind === TASK_ANSWER_COPY.kind && nonBlank(source.copyId) ? source.copyId : undefined
}

/**
 * Main's log folded into its copies, the two phases merged: `{copy, recordSeq, nativeSeq}` per copy id in record
 * order (`nativeSeq` null until converted), and `present`, every copy id with a record or a native message.
 */
function foldCopies(events) {
  const records = new Map()
  const natives = new Map()
  for (const event of events) {
    const copy = event.type === ANSWER_COPY.record ? copyOf(pluginRecordOf(event)?.data) : undefined
    if (copy !== undefined && !records.has(copy.copyId)) records.set(copy.copyId, { copy, recordSeq: event.seq })
    const nativeId = nativeIdOf(event)
    if (nativeId !== undefined && !natives.has(nativeId)) natives.set(nativeId, event.seq)
  }
  const copies = [...records.values()].map((entry) => ({ ...entry, nativeSeq: natives.get(entry.copy.copyId) ?? null }))
  return { copies, present: new Set([...records.keys(), ...natives.keys()]) }
}

/** A copy's native message: one text block naming the task and the question with its answer. */
function nativeOf(copy) {
  const { text } = ANSWER_COPY
  const lines = [text.heading(copy.taskId, copy.title), text.note, answerLine(copy.question, copy)]
  return freezeMessage({
    id: ANSWER_COPY.messageIdPrefix + copy.copyId, role: ANSWER_COPY.role,
    content: [{ type: Q.deck.textBlock, text: lines.join(Q.answerSummary.lineBreak) }],
    source: { kind: TASK_ANSWER_COPY.kind, copyId: copy.copyId },
  })
}

/**
 * Whether DSH makes this step's model request anyway (dsh-agent-loop `turn()`): a step entering with input, or a later
 * step with nothing claimed, which only continues after tool calls. A step left without input otherwise closes its
 * turn with no request, so a copy must never be what gives it one.
 */
const natural = (payload, decision) => decision.messages.length > 0
  || (payload.step > ANSWER_COPY.firstStep && payload.messages?.length === 0)

/**
 * `fishballInstance.manager.answerCopies` (contracts `FishballAnswerCopies`): every copy in `session`'s log, one item
 * per copy, its record and native message merged. Reads only; session read errors reject.
 * @param {{inheritedEventCount: number, readEvents(fromSeq?: number): Promise<readonly object[]>}} session
 */
export async function answerCopies(session) {
  const { copies } = foldCopies(await session.readEvents(session.inheritedEventCount))
  return copies.map(({ copy: { copyId, taskId, title, question, selected, custom }, recordSeq, nativeSeq }) =>
    ({ copyId, taskId, title, question, selected, ...(custom === undefined ? {} : { custom }), recordSeq, nativeSeq }))
}

/**
 * @param {object} options
 * @param {() => object[]} options.known every copy the sent task rounds carry (questions.js `answerCopies`)
 * @param {() => string|undefined} options.mainOf the main Session recorded now (session.js `recordedId`)
 * @param {() => Promise<object>} options.activateMain the recorded main's live Agent, opened without a turn (session.js
 *   `activate`); its open also runs `recover` (main/index.js `published`)
 * @param {(taskId: string) => string|null|undefined} options.titleOf the card's title on the board now (port `taskTitle`)
 * @param {() => Promise<unknown>} options.flush DSH's session persistence flush
 * @param {{warn: Function}} [options.logger]
 * @returns {Readonly<{of: Function, sent: Function, recover(live: object): Promise<void>, install(agentCtx: object, live: object): void}>}
 */
export function createAnswerCopies({ known, mainOf, activateMain, titleOf, flush, logger }) {
  const idOf = (...parts) => createHash(Q.deck.hash).update(JSON.stringify(parts)).digest(Q.deck.encoding)

  /** The card's title now, or null (the board's answer is only kept when it is a string). */
  function titleNow(taskId) {
    try {
      const title = titleOf(taskId)
      return typeof title === 'string' ? title : null
    } catch (error) {
      logger?.warn(ANSWER_COPY.log.untitled, taskId, codeOf(error))
      return null
    }
  }

  /**
   * The copies of a task round sent now (questions.js `copies.of`): one per answer, addressed to the main recorded at
   * this send, with the card's current title. Without a recorded main there is no history to keep them in.
   */
  function of(round, taskId, answers) {
    const mainSessionId = mainOf()
    if (!nonBlank(mainSessionId)) {
      logger?.warn(ANSWER_COPY.log.noMain)
      return []
    }
    const title = titleNow(taskId)
    return answers.filter(({ question }) => typeof question === 'string').map(({ cardId, question, answer }) => ({
      version: ANSWER_COPY.version, copyId: idOf(round.sessionId, round.deckId, cardId, answer.id), mainSessionId, taskId, title,
      sessionId: round.sessionId, deckId: round.deckId, cardId, questionId: answer.id, question, selected: [...answer.selected],
      ...(answer.custom ? { custom: answer.custom } : {}),
    }))
  }

  /**
   * Writes each known copy addressed to `live` that its log lacks (neither record nor native message), then flushes.
   * The read and the appends run in one synchronous stretch, so two reconciles never write one copy twice.
   */
  async function reconcile(live) {
    const wanted = known().map(copyOf).filter((copy) => copy?.mainSessionId === live.id)
    if (wanted.length === 0) return
    const { present } = foldCopies(live.session.snapshotEvents())
    const missing = wanted.filter(({ copyId }) => !present.has(copyId))
    for (const copy of missing) appendPluginRecord(live.session, ANSWER_COPY.record, copy)
    if (missing.length > 0) await flush()
  }

  /**
   * Phase 1 at the send: the copies go into the main they name while it is still the recorded main. One addressed
   * to a main a Clear has replaced meanwhile stays on its marker (where it belongs is C05a's).
   */
  function sent(copies) {
    if (!copies.some(({ mainSessionId }) => mainSessionId === mainOf())) return
    void (async () => reconcile(await activateMain()))().catch((error) => logger?.warn(ANSWER_COPY.log.writeFailed, codeOf(error)))
  }

  /**
   * Phase 2, in main's own scope (main role setup, so on creation and every resume): the outermost pre-step listener
   * (prepended) sees the step's final input after every other listener and puts the unconverted copies in front of
   * it. The request then carries them; DSH appends them to the log with the step, which converts them.
   */
  function install(agentCtx, live) {
    agentCtx.on(HOST.preStep, async (payload, next) => {
      const decision = await next()
      if (payload?.agent !== live || decision?.kind !== HOST.enter || !natural(payload, decision)) return decision
      const pending = foldCopies(live.session.snapshotEvents()).copies.filter(({ nativeSeq }) => nativeSeq === null)
      if (pending.length === 0) return decision
      return { ...decision, messages: [...pending.map(({ copy }) => nativeOf(copy)), ...decision.messages] }
    }, true)
  }

  /** `published`'s phase 1 recovery: a copy a crash or a failed write left unwritten. Never rejects. */
  const recover = (live) => reconcile(live).catch((error) => logger?.warn(ANSWER_COPY.log.writeFailed, codeOf(error)))

  return Object.freeze({ of, sent, recover, install })
}
