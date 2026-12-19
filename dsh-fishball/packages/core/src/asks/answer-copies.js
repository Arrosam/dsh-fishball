/**
 * The owning Project session's silent copy of a task's closed card answers (DESIGN §41.2 Q8, split tasks C05/C05a;
 * PS1 project sessions generalize the destination). For a Default Project task (or a legacy task with no Project
 * binding) the owning Project session is main, exactly as before; a non-Default task's copy goes only into its owning
 * Project session's log, never main's. The destination is chosen at the round's send (close) and pinned there.
 *
 * A task's card answer goes to that task alone (C02); main only learns it, silently, in two phases:
 * 1. When the task's round is sent (its close commits, questions.js `commitRound`), each answered question becomes one
 *    copy, kept in core's card table beside the round (it counts once that round's close exists), and written at once
 *    as a DSH plugin record into the main Session pinned at that send, then flushed. A plugin record is durable
 *    history that is never model-visible and starts nothing. Not a native message: R03 found that appending a
 *    synthetic user/message to a Session outside a step made a later resume fail (SessionPersistenceCorruptionError),
 *    and a queued inbox entry would itself start a step or a turn.
 * 2. In main's next natural step (`agent/pre-step`), every recorded copy without its native message joins that step's
 *    input as one ordinary user message, so main's model reads it once, with a request DSH makes anyway; DSH appends
 *    it to the log with the step, which converts it.
 * Both phases dedupe by the copy's stable id (task Session, round, card, question): a record is written only while the
 * log has neither that record nor its native message, and a native message only once per record. The target main's
 * log is the only state: each main Agent keeps a fold of it (read once with `readEvents` at setup, then kept current
 * from `session/event`, which DSH publishes synchronously on append), so a restart between or after the phases resumes
 * from the log. DSH's projection registry is not used for the fold: its units need zod schemas, which core does not
 * depend on.
 *
 * C05a: a copy's main is the main recorded at its round's first successful send (the send's durable queue commit
 * serialized with main's Clear switch by the shared commit gate, main/index.js). Copies already sent stay with that
 * old main after a Clear, whether or not old main has read them; copies sent after a Clear go to the new main only.
 * Retries, restart backfill and native conversion never re-read the active main to choose a target. A target that is
 * not live has its missing records appended directly through session persistence, so an archived old main is never
 * resumed or woken just to backfill its history.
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
  /** Session persistence access and error names for writing a non-live main's stored log (DSH 0.3.0-rc.2). */
  persistence: Object.freeze({
    accessWrite: 'write',
    notFound: 'SessionPersistenceNotFoundError',
    alreadyOwned: 'SessionAlreadyOwnedError',
  }),
  /** A stored plugin record is ignored by readers that do not know its type, so it stays out of the model surface. */
  stored: Object.freeze({ ignorable: true }),
  /** The native message's lines: who asked, that the task already has the answer, then the answer's line. */
  text: Object.freeze({
    heading: (taskId, title) => `Fishball task ${taskId}${title === null ? '' : `: ${title}`}`,
    note: 'The owner answered this task\'s question; the task received the answer directly. For your information only.',
  }),
  log: Object.freeze({
    noMain: 'a task\'s card answers were sent while no main Session is recorded; main gets no copy of them',
    noProjectSession: 'a task\'s card answers were sent while its Project %s has no bound Project Session; no silent copy was written',
    projectLookup: 'the task board did not give task %s a Project; no silent copy was written',
    noQuestion: 'a sent answer of task %s names no question its card still holds; no copy was made',
    untitled: 'the task board did not give task %s a title for the copy of its answers (%s)',
    writeFailed: 'the copy of a task\'s card answers could not be written (%s); the next start writes it',
    noLog: 'Session %s has no stored log yet; the task answer copies pinned to it wait for its creation',
  }),
})

const isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string')

/** A copy as this version writes it, or undefined (a record's data is unknown: pluginRecordOf; a table's is stored). */
export function copyOf(data) {
  if (!isRecord(data) || data.version !== ANSWER_COPY.version || !nonBlank(data.copyId) || !nonBlank(data.mainSessionId)
    || !nonBlank(data.taskId) || (data.title !== null && typeof data.title !== 'string') || typeof data.question !== 'string'
    || !isStrings(data.selected) || (data.custom !== undefined && typeof data.custom !== 'string')
    || (data.projectId !== undefined && !nonBlank(data.projectId))) return undefined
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

/** Folds already-read events into `fold` (setup and stored-log reconciliation). */
function observeAll(events, fold = createFold()) {
  for (const event of events) fold.observe(event)
  return fold
}

/** A fold of `session`'s own events (from `inheritedEventCount`, the range every reader here uses). */
async function foldOf(session, fold = createFold()) {
  return observeAll(await session.readEvents(session.inheritedEventCount), fold)
}

/** One plugin-record event for a non-live main's stored log, with the envelope `appendPluginRecord` commits on a Session. */
const storedRecordOf = (copy, seq, time) => ({
  type: ANSWER_COPY.record, seq, time, data: copy, ignorable: ANSWER_COPY.stored.ignorable,
})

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
 * Whether DSH makes this step's model request anyway (dsh-agent-loop `turn()`), judged first by what the loop claimed:
 * a step with claimed input that still enters with messages (DSH requests whenever a decision has any), or a later step
 * with nothing claimed, which only continues after tool calls. A first step with nothing claimed (it enters, if at all,
 * only with listener-made context) is left alone, so a copy is never what gives a step its request; its copy then waits
 * for a later natural step.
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
 * @param {() => string|undefined} options.mainOf the main Session recorded now (session.js `recordedId`); p_default's
 *   owning Project session at call time (never stored in an identity)
 * @param {() => Promise<object>} options.activateMain the recorded main's live Agent, opened without a turn (session.js
 *   `activate`); used only when that current main has no stored log yet, never to wake an archived old main
 * @param {(taskId: string) => string|null|undefined} [options.projectOfTask] PS1: the task's current project_id on the
 *   board. When omitted, copies keep the pre-PS1 main-only destination and record shape. When given: `p_default`
 *   (or undefined/null/blank for a legacy task with no Project) resolves to main at this send; a non-Default Project
 *   resolves through `projectSessionOf` (never main). The board read MUST distinguish an unavailable board/port by
 *   throwing (or a non-string malformed value), which writes no copy (fail closed, never assumed Default); P4 must
 *   not return undefined merely because the board port is absent.
 * @param {(projectId: string) => string|null|undefined} [options.projectSessionOf] PS1: bound Project session of a
 *   non-Default Project; a missing binding writes no copy (no minting, no fallback to main).
 * @param {(taskId: string) => string|null|undefined} options.titleOf the card's title on the board now (port `taskTitle`)
 * @param {(...parts: unknown[]) => string} options.idOf a stable digest of its parts (questions.js `digest`)
 * @param {() => Promise<unknown>} options.flush DSH's session persistence flush
 * @param {(id: string) => object|undefined} [options.agentOf] the live Agent of a main id (agents.get), never activating
 * @param {(id: string, access: 'write') => Promise<object>} [options.openLog] session persistence open for a main's log
 * @param {{warn: Function}} [options.logger]
 * @returns {Readonly<{of: Function, sent: Function, recover(live: object): Promise<void>, install(agentCtx: object, live: object): Promise<void>}>}
 */
export function createAnswerCopies({ known, mainOf, activateMain, titleOf, idOf, flush, agentOf = () => undefined, openLog, logger,
  projectOfTask, projectSessionOf = () => undefined }) {
  /** Per-target write chains: two reconciles of one main never read and append the same seq concurrently. */
  const chains = new Map()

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
   * The destination log of `taskId`'s round sent now: the owning Project session pinned at this send. Default
   * (p_default or no Project) is main's current recorded Session; a non-Default Project is its bound Project session,
   * never main and never a freshly minted Session. Without a destination no copy is made.
   */
  function destinationOf(taskId) {
    if (typeof projectOfTask !== 'function') {
      const mainSessionId = mainOf()
      return nonBlank(mainSessionId) ? { sessionId: mainSessionId } : undefined
    }
    let raw
    try { raw = projectOfTask(taskId) } catch { return { lookupFailed: true } }
    // Undefined/null/blank is a legacy task with no Project (the Default root -> main); a malformed non-string value
    // or a thrown read fails closed so a non-Default task's copy can never be pinned to main by accident.
    if (raw !== undefined && raw !== null && typeof raw !== 'string') return { lookupFailed: true }
    const projectId = nonBlank(raw) ? raw : Q.project.defaultProjectId
    if (projectId === Q.project.defaultProjectId) {
      const mainSessionId = mainOf()
      return nonBlank(mainSessionId) ? { sessionId: mainSessionId, projectId } : { projectId }
    }
    let sessionId
    try { sessionId = projectSessionOf(projectId) } catch { sessionId = undefined }
    return nonBlank(sessionId) ? { sessionId, projectId } : { projectId }
  }

  /**
   * The copies of a task round sent now (questions.js `copies.of`): one per answer, addressed to the owning Project
   * session pinned at this send (Default -> main), with the card's current title. The legacy `mainSessionId` field
   * names that destination log in both old and new records; `projectId` is added when the Project destination is known.
   */
  function of(round, taskId, answers) {
    const destination = destinationOf(taskId)
    if (!nonBlank(destination?.sessionId)) {
      if (destination?.lookupFailed === true) {
        logger?.warn(ANSWER_COPY.log.projectLookup, taskId)
      } else if (destination?.projectId !== undefined && destination.projectId !== Q.project.defaultProjectId) {
        logger?.warn(ANSWER_COPY.log.noProjectSession, destination.projectId)
      } else {
        logger?.warn(ANSWER_COPY.log.noMain)
      }
      return []
    }
    const { sessionId: mainSessionId, projectId } = destination
    const title = titleNow(taskId)
    return answers.flatMap(({ cardId, question, answer }) => {
      if (typeof question !== 'string') {
        logger?.warn(ANSWER_COPY.log.noQuestion, taskId)
        return []
      }
      return [{
        version: ANSWER_COPY.version, copyId: idOf(round.sessionId, round.deckId, cardId, answer.id), mainSessionId,
        ...(projectId === undefined ? {} : { projectId }), taskId, title,
        sessionId: round.sessionId, deckId: round.deckId, cardId, questionId: answer.id, question, selected: [...answer.selected],
        ...(answer.custom ? { custom: answer.custom } : {}),
      }]
    })
  }

  /** Known copies of closed rounds pinned to `mainSessionId`, once per copy id, in send order. */
  function wantedFor(mainSessionId) {
    const unique = new Map()
    for (const raw of known()) {
      const copy = copyOf(raw)
      if (copy?.mainSessionId === mainSessionId && !unique.has(copy.copyId)) unique.set(copy.copyId, copy)
    }
    return [...unique.values()]
  }

  /** The copies `wanted` a log folded as `fold` lacks (neither a record nor its native message). */
  const missingFrom = (fold, wanted) => wanted.filter(({ copyId }) => !fold.has(copyId))

  /**
   * Appends missing records to a live Agent's Session (its fold hears them through `session/event`), then flushes.
   * `alwaysFlush` retries a flush after an earlier append already put the record in the live log.
   */
  async function appendLive(live, wanted, alwaysFlush = false) {
    const missing = missingFrom(await foldOf(live.session), wanted)
    if (missing.length === 0 && !alwaysFlush) return
    for (const copy of missing) appendPluginRecord(live.session, ANSWER_COPY.record, copy)
    await flush()
  }

  /**
   * Appends missing records straight to the stored log. Opening the persistence write handle resumes no Agent, starts
   * no turn and asks for no inbox entry, so an archived old main is left asleep while its history gets the copy.
   */
  async function appendStored(mainSessionId, wanted) {
    const handle = await openLog(mainSessionId, ANSWER_COPY.persistence.accessWrite)
    try {
      const { events } = await handle.read(0)
      const own = events.filter((event) => event.seq >= handle.inheritedEventCount)
      const missing = missingFrom(observeAll(own), wanted)
      if (missing.length === 0) return
      const nextSeq = events.length === 0 ? 0 : events[events.length - 1].seq + 1
      const time = Date.now()
      const batch = missing.map((copy, index) => storedRecordOf(copy, nextSeq + index, time))
      await handle.append(batch)
      await handle.flush()
    } finally {
      await handle.close()
    }
  }

  /** Schedules opening the current recorded main (no turn) to create its missing log; publication then reconciles. */
  function activateMissing(mainSessionId) {
    if (typeof activateMain !== 'function') return
    void Promise.resolve().then(activateMain)
      .then((live) => reconcileSerial(mainSessionId, live?.session?.id === mainSessionId ? { live } : {}))
      .catch((error) => logger?.warn(ANSWER_COPY.log.writeFailed, codeOf(error)))
  }

  /** Writes every copy pinned to `mainSessionId` that its own log lacks; never activates an archived old main. */
  async function reconcile(mainSessionId, { activate = false, live } = {}) {
    const wanted = wantedFor(mainSessionId)
    if (wanted.length === 0) return
    const agent = live?.session?.id === mainSessionId ? live : agentOf(mainSessionId)
    if (agent?.session?.id === mainSessionId) {
      try {
        await appendLive(agent, wanted)
        return
      } catch {
        // The Agent may have been disposed or its Session detached between lookup and append: fall back to its log;
        // a live owner still holding it is named by the open below and retried through that Agent.
      }
    }
    try {
      await appendStored(mainSessionId, wanted)
    } catch (error) {
      if (error?.name === ANSWER_COPY.persistence.alreadyOwned) {
        const retry = agentOf(mainSessionId)
        if (retry?.session?.id === mainSessionId) {
          await appendLive(retry, wanted, true)
          return
        }
        if (activate && mainSessionId === mainOf()) {
          activateMissing(mainSessionId)
          return
        }
      }
      if (error?.name === ANSWER_COPY.persistence.notFound) {
        if (activate && mainSessionId === mainOf()) activateMissing(mainSessionId)
        else logger?.warn(ANSWER_COPY.log.noLog, mainSessionId)
        return
      }
      throw error
    }
  }

  /** Runs `reconcile` for one target after any earlier reconcile of the same target, so appends never overlap. */
  function reconcileSerial(mainSessionId, options) {
    const previous = chains.get(mainSessionId) ?? Promise.resolve()
    const result = previous.then(() => reconcile(mainSessionId, options))
    const tail = result.catch(() => {})
    chains.set(mainSessionId, tail)
    void tail.then(() => { if (chains.get(mainSessionId) === tail) chains.delete(mainSessionId) })
    return result
  }

  /** Reconciles every distinct main id named by a valid copy in `copies`; one failure never stops another target. */
  async function reconcileEach(copies, optionsOf) {
    const targets = new Set()
    for (const raw of copies) {
      const copy = copyOf(raw)
      if (copy !== undefined) targets.add(copy.mainSessionId)
    }
    await Promise.all([...targets].map((id) => reconcileSerial(id, optionsOf(id))
      .catch((error) => logger?.warn(ANSWER_COPY.log.writeFailed, codeOf(error)))))
  }

  /**
   * C05a: backfills every known copy into the main it is pinned to, using `live` directly for its own log. Other
   * targets are written through their stored logs without activation. Never rejects; a failure is logged and the
   * next publication retries it.
   */
  async function recover(live) {
    await reconcileEach(known(), (id) => (live?.id === id ? { live } : {}))
  }

  /**
   * Phase 1 at the send: each copy goes only into the main pinned at that send, whether it is still live, cold, or
   * has already been cleared into retirement. Never decides ownership from the main active now, and never rejects.
   */
  async function sent(copies) {
    await reconcileEach(copies, () => ({ activate: true }))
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
