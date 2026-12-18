/**
 * Main's silent copy of a task's closed card answers (DESIGN §41.2 Q8, split task C05).
 *
 * A task's card answer goes to that task alone (C02); main only learns it, silently, in two phases:
 * 1. When the task's round is sent (its close commits, questions.js `commitRound`), each answered question becomes one
 *    copy, kept in core's card table beside the round (it counts once that round's close exists), and written at once
 *    as a DSH plugin record into the main Session recorded at that send, then flushed. A plugin record is durable
 *    history that is never model-visible and starts nothing. Not a native message: R03 found that appending a
 *    synthetic user/message to a Session outside a step made a later resume fail (SessionPersistenceCorruptionError),
 *    and a queued inbox entry would itself start a step or a turn.
 * 2. In main's next natural step (`agent/pre-step`), every recorded copy without its native message joins that step's
 *    input as one ordinary user message, so main's model reads it once, with a request DSH makes anyway; DSH appends
 *    it to the log with the step, which converts it.
 * Both phases dedupe by the copy's stable id (task Session, round, card, question): a record is written only while the
 * log has neither that record nor its native message, and a native message only once per record. Main's log is the
 * only state: each main Agent keeps a fold of it (read once with `readEvents` at setup, then kept current from
 * `session/event`, which DSH publishes synchronously on append), so a restart between or after the phases resumes
 * from the log. DSH's projection registry is not used for the fold: its units need zod schemas, which core does not
 * depend on.
 *
 * The native message's source is TASK_ANSWER_COPY (owner-input.js), never DSH's `user`, so owner-words extraction
 * (T04) and direct-reply never read a copy as the owner's input.
 */
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { HOST } from '../events/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { TASK_ANSWER_COPY } from '../manager/owner-input.js'
import { QUESTION_CARD as Q } from './constants.js'
import { answerLine, isRecord, nonBlank } from './question-shape.js'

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
    noQuestion: 'a sent answer of task %s names no question its card still holds; main gets no copy of it',
    untitled: 'the task board did not give task %s a title for main\'s copy of its answers (%s)',
    writeFailed: 'main\'s copy of a task\'s card answers could not be written (%s); the next main start writes it',
    unfolded: 'main Session %s has no copy fold yet; its copies are written when its setup has run',
  }),
})

const isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string')

/** A copy as this version writes it, or undefined (a record's data is unknown: pluginRecordOf; a table's is stored). */
export function copyOf(data) {
  if (!isRecord(data) || data.version !== ANSWER_COPY.version || !nonBlank(data.copyId) || !nonBlank(data.mainSessionId)
    || !nonBlank(data.taskId) || (data.title !== null && typeof data.title !== 'string') || typeof data.question !== 'string'
    || !isStrings(data.selected) || (data.custom !== undefined && typeof data.custom !== 'string')) return undefined
  return data
}

/**
 * Main's log folded into its copies, the two phases merged per copy id. `observe` takes events in any order and more
 * than once (the setup's read and the live feed overlap): the first record and the first native message of an id count.
 */
function createFold() {
  const records = new Map()
  const natives = new Map()
  return {
    observe(event) {
      const copy = event.type === ANSWER_COPY.record ? copyOf(pluginRecordOf(event)?.data) : undefined
      if (copy !== undefined && !(records.get(copy.copyId)?.recordSeq <= event.seq)) records.set(copy.copyId, { copy, recordSeq: event.seq })
      const source = event.type === HOST.userMessage ? event.data?.source : undefined
      if (source?.kind === TASK_ANSWER_COPY.kind && nonBlank(source.copyId) && !(natives.get(source.copyId) <= event.seq)) natives.set(source.copyId, event.seq)
    },
    /** Every copy id with a record or a native message. */
    has: (copyId) => records.has(copyId) || natives.has(copyId),
    /** `{copy, recordSeq, nativeSeq}` per recorded copy in record order, `nativeSeq` null until converted. */
    copies: () => [...records.values()].sort((a, b) => a.recordSeq - b.recordSeq)
      .map((entry) => ({ ...entry, nativeSeq: natives.get(entry.copy.copyId) ?? null })),
  }
}

/** A fold of `session`'s own events (from `inheritedEventCount`, the range every reader here uses). */
async function foldOf(session, fold = createFold()) {
  for (const event of await session.readEvents(session.inheritedEventCount)) fold.observe(event)
  return fold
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
 * Whether DSH makes this step's model request anyway (dsh-agent-loop `turn()`), judged by what the loop claimed, not by
 * what other listeners added: a step with claimed input that still enters with messages, or a later step with nothing
 * claimed, which only continues after tool calls. Any other step (one whose claimed input was filtered out, a first step
 * entering only with listener-made context) is left alone, so a copy is never what gives a step its request; its copy
 * then waits for a later natural step.
 */
const natural = (payload, decision) => (payload.messages?.length > 0 ? decision.messages.length > 0 : payload.step > ANSWER_COPY.firstStep)

/**
 * `fishballInstance.manager.answerCopies` (contracts `FishballAnswerCopies`): every copy in `session`'s log, one item
 * per copy, its record and native message merged. Reads only; session read errors reject.
 * @param {{inheritedEventCount: number, readEvents(fromSeq?: number): Promise<readonly object[]>}} session
 */
export async function answerCopies(session) {
  return (await foldOf(session)).copies().map(({ copy: { copyId, taskId, title, question, selected, custom }, recordSeq, nativeSeq }) =>
    ({ copyId, taskId, title, question, selected, ...(custom === undefined ? {} : { custom }), recordSeq, nativeSeq }))
}

/**
 * @param {object} options
 * @param {() => object[]} options.known every copy of the task rounds sent (questions.js `answerCopies`)
 * @param {() => string|undefined} options.mainOf the main Session recorded now (session.js `recordedId`)
 * @param {() => Promise<object>} options.activateMain the recorded main's live Agent, opened without a turn (session.js
 *   `activate`); its open also runs `recover` (main/index.js `published`)
 * @param {(taskId: string) => string|null|undefined} options.titleOf the card's title on the board now (port `taskTitle`)
 * @param {(...parts: unknown[]) => string} options.idOf a stable digest of its parts (questions.js `digest`)
 * @param {() => Promise<unknown>} options.flush DSH's session persistence flush
 * @param {{warn: Function}} [options.logger]
 * @returns {Readonly<{of: Function, sent: Function, recover(live: object): Promise<void>, install(agentCtx: object, live: object): Promise<void>}>}
 */
export function createAnswerCopies({ known, mainOf, activateMain, titleOf, idOf, flush, logger }) {
  /** Each main Agent's fold (install); a reload's setup replaces it. */
  const folds = new WeakMap()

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
    return answers.flatMap(({ cardId, question, answer }) => {
      if (typeof question !== 'string') {
        logger?.warn(ANSWER_COPY.log.noQuestion, taskId)
        return []
      }
      return [{
        version: ANSWER_COPY.version, copyId: idOf(round.sessionId, round.deckId, cardId, answer.id), mainSessionId, taskId, title,
        sessionId: round.sessionId, deckId: round.deckId, cardId, questionId: answer.id, question, selected: [...answer.selected],
        ...(answer.custom ? { custom: answer.custom } : {}),
      }]
    })
  }

  /**
   * Writes each known copy addressed to `live` that its log lacks (neither record nor native message), then flushes.
   * The fold is current at every append (DSH publishes `session/event` synchronously), so two reconciles never write one
   * copy twice.
   */
  async function reconcile(live) {
    const wanted = known().map(copyOf).filter((copy) => copy?.mainSessionId === live.id)
    if (wanted.length === 0) return
    const fold = folds.get(live)
    if (fold === undefined) {
      logger?.warn(ANSWER_COPY.log.unfolded, live.id)
      return
    }
    const missing = wanted.filter(({ copyId }) => !fold.has(copyId))
    for (const copy of missing) appendPluginRecord(live.session, ANSWER_COPY.record, copy)
    if (missing.length > 0) await flush()
  }

  /** Logs a failed write: the copy stays known, and the next main publication (`recover`) writes it. Never rejects. */
  const recover = (live) => reconcile(live).catch((error) => logger?.warn(ANSWER_COPY.log.writeFailed, codeOf(error)))

  /**
   * Phase 1 at the send: the copies go into the main they name while it is still the recorded main (activated without a
   * turn when cold). One addressed to a main a Clear has replaced meanwhile is not written here (which main it belongs to
   * is C05a's).
   */
  function sent(copies) {
    if (!copies.some(({ mainSessionId }) => mainSessionId === mainOf())) return
    void activateMain().then(recover, (error) => logger?.warn(ANSWER_COPY.log.writeFailed, codeOf(error)))
  }

  /**
   * Main's role setup (on creation and every resume): the Agent's fold, then a pre-step listener prepended, so it runs
   * outside every listener registered before it and sees the step's input as they leave it, and puts the unconverted
   * copies in front of it. The live feed is subscribed before the read, so no append falls between the two.
   */
  async function install(agentCtx, live) {
    const fold = createFold()
    agentCtx.on(HOST.sessionEvent, (subject, event) => { if (subject === live.session) fold.observe(event) })
    await foldOf(live.session, fold)
    folds.set(live, fold)
    agentCtx.on(HOST.preStep, async (payload, next) => {
      const decision = await next()
      if (payload?.agent !== live || decision?.kind !== HOST.enter || !natural(payload, decision)) return decision
      const pending = fold.copies().filter(({ nativeSeq }) => nativeSeq === null)
      if (pending.length === 0) return decision
      return { ...decision, messages: [...pending.map(({ copy }) => nativeOf(copy)), ...decision.messages] }
    }, true)
  }

  return Object.freeze({ of, sent, recover, install })
}
