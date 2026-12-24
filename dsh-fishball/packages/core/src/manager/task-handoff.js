/**
 * The handoff of a new board task to its own Session (DESIGN §41.1, split tasks S04/S04a): one call creates
 * or resumes the task's blank ordinary Session under its reserved id, binds the card to it and hands it the
 * card's brief as its first ordinary user message. The board journals one request with reserved ids before any
 * Session exists and retries items through `ensure`; this module checks the actual Session store and Session
 * history, so a retry never creates a second Session, swaps a bound id, or appends a brief already admitted.
 *
 * Order matters: the binding is written before the brief is handed over, because the brief starts the task's
 * first turn and every task tool refuses a caller whose Session is not bound to the task (S02). A Session that
 * cannot be bound is disposed and gets no brief, so no unbound task runs.
 *
 * The brief is a plain follow-up (owner decision 2026-12-18), not a wake: it is the Session's first user
 * message, part of its ordinary, compactable history, never pinned in a system prompt or runtime context and
 * never re-sent by this module. Its source is Fishball's own kind, not DSH's `user`, so neither the direct-
 * channel registry (wake-queue/channels.js) nor owner-input extraction (owner-input.js) takes it for the
 * owner's words. `create`/`ensure` resolve once DSH queued it: they never wait for the turn it starts.
 */
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { TASK_BRIEF } from '../../contracts/constants.js'
import { HOST } from '../events/constants.js'
import { fishballDirectoryOf } from './session.js'
import { isTaskId } from './roles.js'
import { TASK_SESSION, TaskSessionError, reservedTaskSessionId } from './task-session.js'
import { TASK_SESSIONS } from './task-sessions-member.js'
import { briefAdmittedIn, briefCredentialIn, createTaskBriefGate, taskBriefMessage } from './task-brief-gate.js'

export const TASK_HANDOFF = Object.freeze({
  /** Each task's own working directory, `<home>/fishball/tasks/<taskId>` (owner decision 2026-12-18), beside main's. */
  folder: 'tasks',
  /** A user-role message; its id (one per task, so DSH refuses a second pending copy) and source are TASK_BRIEF's. */
  role: 'user',
  /** An adopted Session's status is read every `pollMs` while its old turn ends. */
  agent: Object.freeze({ running: 'running', pollMs: 200 }),
  services: Object.freeze({ persistence: 'sessionPersistence' }),
  error: Object.freeze({ logMissing: 'SessionPersistenceNotFoundError' }),
  state: Object.freeze({ admitted: 'admitted', queued: 'queued' }),
  text: Object.freeze({
    prefix: 'fishball task handoff: ',
    taskId: 'taskId must be one non-blank path segment',
    brief: 'brief must be a non-empty array of content blocks',
    reservation: 'reservation must be non-blank and match the reserved session id',
    unavailable: 'Fishball cannot hand off a task: no task board port with bindTaskSession is registered.',
    home: 'Fishball cannot hand off a task: DSH\'s profile home is not available.',
    unbound: 'the task board did not bind the new task session',
    undelivered: 'the bound task session did not take its brief',
    mismatch: 'the stored session does not belong to this task',
    disposeFailed: 'a task session that could not be bound was not disposed (%s)',
    reattachFailed: 'a waiting input could not be put back after the brief (%s)',
    reportFailed: 'the task brief admission could not be reported to the board (%s)',
    reopenMismatch: 'the task session no longer matches the task board binding and generation',
    reopenLogUnavailable: 'the original task session log cannot be read in this composition',
    reopenLogUnreadable: 'the original task session log could not be read or does not belong to this task',
    reopenResumeFailed: 'the original task session could not be resumed',
    reopenStillRunning: 'the task session\'s previous turn has not ended yet',
  }),
})

const usage = (text) => new TypeError(TASK_HANDOFF.text.prefix + text)

/** A task id names its own folder, so it must not climb out of or alias the tasks folder. */
const isFolderName = (taskId) => isTaskId(taskId) && path.basename(taskId) === taskId && taskId !== '.' && taskId !== '..' && !taskId.includes(path.win32.sep)

/** The bind refusal as a typed error: the board's own code when it gave one. */
function unbound(answer) {
  const code = answer?.ok === false && typeof answer.code === 'string' && answer.code !== '' ? answer.code : TASK_BRIEF.refusal.unbound
  return new TaskSessionError(code, TASK_HANDOFF.text.unbound)
}

const mismatch = () => new TaskSessionError(TASK_BRIEF.refusal.mismatch, TASK_HANDOFF.text.mismatch)
const undelivered = () => new TaskSessionError(TASK_BRIEF.refusal.undelivered, TASK_HANDOFF.text.undelivered)

/** The Session's committed events now (live Agent), else undefined. */
async function eventsOf(live) {
  const session = live?.session
  if (typeof session?.snapshotEvents === 'function') return session.snapshotEvents()
  if (typeof session?.readEvents === 'function') return session.readEvents(session.inheritedEventCount ?? 0)
  return []
}

/**
 * @param {object} ctx - the owning row's Cordis context; `profileContext` is read on each call.
 * @param {object} options
 * @param {{create(request: {cwd: string, taskId: string, sessionId?: string}): Promise<{sessionId: string, handle: object}>,
 *   resume(request: {sessionId: string, taskId: string}): Promise<{sessionId: string, handle: object}>}} options.sessions -
 *   task-session.js `createTaskSessions`, composed with the task role's setup.
 * @param {() => object|undefined} options.port - the task board port core holds now (main/index.js).
 * @param {object} [options.gate] - task-brief-gate.js (main/index.js); created here when omitted.
 * @param {{warn: Function}} [options.logger]
 */
export function createTaskHandoff(ctx, { sessions, port, gate = createTaskBriefGate(), logger }) {
  /** Handles this row created or resumed: only they may be disposed when a fresh Session cannot be bound. */
  const handles = new Map()
  /** S05: one in-flight resume per Session, shared by a handoff retry and a wake-lane activation. */
  const resuming = new Map()

  function tasksFolder() {
    const directory = fishballDirectoryOf(ctx)
    if (directory === undefined) throw new TaskSessionError(TASK_BRIEF.refusal.unavailable, TASK_HANDOFF.text.home)
    return path.join(directory, TASK_HANDOFF.folder)
  }

  /** The held port's bind, or a typed refusal; never a rejection of its own. */
  async function bind(taskId, taskSessionId) {
    const held = port()
    if (typeof held?.bindTaskSession !== 'function') return new TaskSessionError(TASK_BRIEF.refusal.unavailable, TASK_HANDOFF.text.unavailable)
    let answer
    try { answer = await held.bindTaskSession({ taskId, taskSessionId }) } catch { return unbound() }
    return answer?.ok === true ? undefined : unbound(answer)
  }

  /** Tell the held board port that the brief was admitted; a retry repeats it so a lost journal write settles. */
  async function reportAdmitted(record) {
    const held = port()
    if (typeof held?.briefAdmitted !== 'function') return
    try { await held.briefAdmitted({ taskId: record.taskId, sessionId: record.sessionId, messageId: record.messageId }) }
    catch (error) { logger?.warn(TASK_HANDOFF.text.reportFailed, error?.code ?? error?.name ?? error) }
  }
  function agentsOf() { return ctx.get(TASK_SESSION.services.agents) }
  function liveOf(sessionId) {
    const agents = agentsOf()
    return typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
  }

  /** Persisted Session evidence read without taking ownership or publishing an Agent. */
  async function storedEvidence(sessionId) {
    let persistence
    try { persistence = ctx.get(TASK_HANDOFF.services.persistence) } catch { persistence = undefined }
    // `available` separates a missing persistence service (a composition without a store) from a missing log.
    if (typeof persistence?.open !== 'function') return { exists: false, available: false }
    let handle
    try { handle = await persistence.open(sessionId, 'read') }
    catch (error) { if (error?.name === TASK_HANDOFF.error.logMissing) return { exists: false, available: true }; throw error }
    try {
      const result = await handle.read()
      return { exists: true, available: true, events: result?.events ?? [], header: handle.header }
    } finally { await handle.close() }
  }

  /** The folder spelling DSH records in a header: the canonical path through DSH's fs service when present. */
  async function recordedPath(cwd) {
    let fs
    try { fs = ctx.get(TASK_SESSION.services.fs) } catch { fs = undefined }
    if (typeof fs?.resolve === 'function' && typeof fs.processPath === 'function') {
      try { return fs.processPath(await fs.resolve(cwd)) } catch { /* fall back to lexical resolution */ }
    }
    return path.resolve(cwd)
  }

  /** Same reserved id must name the same task's ordinary Session, never main's or another task's log. */
  async function verifyHeader(header, sessionId, cwd) {
    if (header === undefined || header === null || header.id !== sessionId) throw mismatch()
    if (typeof header.cwd !== 'string' || header.cwd !== await recordedPath(cwd)) throw mismatch()
    if (header.isSeeded === true || header.parentSession !== undefined || header.origin !== undefined) throw mismatch()
    if (header.agentPreset !== undefined && header.agentPreset !== TASK_SESSION.preset) throw mismatch()
  }

  async function disposeOwned(sessionId) {
    const held = handles.get(sessionId)
    if (held === undefined) return
    handles.delete(sessionId)
    await held.dispose().catch((error) => logger?.warn(TASK_HANDOFF.text.disposeFailed, error?.code ?? error?.name))
  }

  /** Resume one stored task Session under its reserved id, coalescing concurrent callers (S04a/S05). */
  function resumeSession(taskId, sessionId) {
    const running = resuming.get(sessionId)
    if (running !== undefined) return running
    const work = (async () => {
      const resumed = await sessions.resume({ sessionId, taskId })
      handles.set(sessionId, resumed.handle)
      return resumed.handle.agent
    })().finally(() => { if (resuming.get(sessionId) === work) resuming.delete(sessionId) })
    resuming.set(sessionId, work)
    return work
  }

  /**
   * S05: activate a task's original Session for its wake lane, or for admitting an answer's attachments, without
   * creating a replacement or sending its brief again. The board binding must still name this task/Session pair
   * and the task must be open; when a stored log is readable its header must belong to the task folder and its
   * history must already carry the first-brief credential (a brief still owed is S04a's handoff, never bypassed).
   * @param {{taskId: string, sessionId: string}} request
   * @returns {Promise<object|undefined>} the live task Agent, or undefined when it must not be resumed.
   */
  async function resumeForTask({ taskId, sessionId } = {}) {
    if (!isFolderName(taskId) || typeof sessionId !== 'string' || !sessionId.startsWith(TASK_SESSION.sessionPrefix)) return undefined
    const held = port()
    if (typeof held?.taskSessionIdFor !== 'function' || typeof held?.taskIdForSession !== 'function') return undefined
    let bound, owner
    try { bound = held.taskSessionIdFor(taskId); owner = held.taskIdForSession(sessionId) } catch { return undefined }
    if (bound !== sessionId || owner !== taskId) return undefined
    if (typeof held.taskStanding !== 'function') return undefined
    let standing
    try { standing = held.taskStanding(taskId) } catch { return undefined }
    if (standing === null || standing === undefined || standing.taskSessionId !== sessionId || standing.open !== true) return undefined
    const live = liveOf(sessionId)
    if (live !== undefined) return live
    const evidence = await storedEvidence(sessionId)
    if (evidence.available) {
      if (!evidence.exists) return undefined
      const cwd = path.join(tasksFolder(), taskId)
      try { await verifyHeader(evidence.header, sessionId, cwd) } catch { return undefined }
      if (!briefCredentialIn(evidence.events, taskId)) return undefined
    }
    if (typeof sessions?.resume !== 'function') return undefined
    try {
      return await resumeSession(taskId, sessionId)
    } catch (error) {
      if (error?.name === TASK_HANDOFF.error.logMissing) return undefined
      throw error
    }
  }

  /**
   * L07/L08: validate a controlled owner reopen against the held board's closed old generation and the stored log.
   * This runs before unarchiving so a missing or foreign log fails without touching DSH's archive state.
   */
  async function checkReopen({ taskId, sessionId, generation } = {}) {
    if (!isFolderName(taskId) || typeof sessionId !== 'string' || !sessionId.startsWith(TASK_SESSION.sessionPrefix) || !Number.isSafeInteger(generation)) {
      throw new TaskSessionError(TASK_SESSIONS.reopenError.mismatch, TASK_HANDOFF.text.reopenMismatch)
    }
    const held = port()
    if (typeof held?.taskSessionIdFor !== 'function' || typeof held?.taskIdForSession !== 'function' || typeof held?.taskStanding !== 'function') {
      throw new TaskSessionError(TASK_SESSIONS.reopenError.unavailable, TASK_HANDOFF.text.unavailable)
    }
    let bound, owner, standing
    try { bound = held.taskSessionIdFor(taskId); owner = held.taskIdForSession(sessionId); standing = held.taskStanding(taskId) }
    catch { throw new TaskSessionError(TASK_SESSIONS.reopenError.unavailable, TASK_HANDOFF.text.reopenMismatch) }
    if (bound !== sessionId || owner !== taskId || standing === null || standing === undefined
      || standing.taskSessionId !== sessionId || standing.generation !== generation || standing.closing === true) {
      throw new TaskSessionError(TASK_SESSIONS.reopenError.mismatch, TASK_HANDOFF.text.reopenMismatch)
    }
    let evidence
    try { evidence = await storedEvidence(sessionId) }
    catch (error) {
      const code = error?.name === TASK_HANDOFF.error.logMissing ? TASK_SESSIONS.reopenError.logMissing : TASK_SESSIONS.reopenError.logUnreadable
      throw new TaskSessionError(code, TASK_HANDOFF.text.reopenLogUnreadable)
    }
    if (!evidence.available) throw new TaskSessionError(TASK_SESSIONS.reopenError.logUnavailable, TASK_HANDOFF.text.reopenLogUnavailable)
    if (!evidence.exists) throw new TaskSessionError(TASK_SESSIONS.reopenError.logMissing, TASK_HANDOFF.text.reopenLogUnreadable)
    try { await verifyHeader(evidence.header, sessionId, path.join(tasksFolder(), taskId)) }
    catch { throw new TaskSessionError(TASK_SESSIONS.reopenError.logUnreadable, TASK_HANDOFF.text.reopenLogUnreadable) }
    if (!briefCredentialIn(evidence.events, taskId)) {
      throw new TaskSessionError(TASK_SESSIONS.reopenError.logUnreadable, TASK_HANDOFF.text.reopenLogUnreadable)
    }
  }

  /**
   * Reopens a Session DSH itself brought back to life (the owner spoke in it after a restart, before Fishball resumed it), so no
   * handle here can dispose it. It is taken as it is, once its log proves it the task's and its turn from before the close has
   * ended; the row's `agent/created` listener gave it the task's role when it came up.
   */
  async function adopt(live, { taskId, sessionId }) {
    const failed = (code, text) => new TaskSessionError(code, text)
    try { await verifyHeader(live.session?.header, sessionId, path.join(tasksFolder(), taskId)) } catch { throw failed(TASK_SESSIONS.reopenError.resumeFailed, TASK_HANDOFF.text.reopenResumeFailed) }
    const until = Date.now() + TASK_SESSIONS.stopWaitMs
    while (live.status === TASK_HANDOFF.agent.running) {
      if (Date.now() >= until) throw failed(TASK_SESSIONS.reopenError.stillRunning, TASK_HANDOFF.text.reopenStillRunning)
      await new Promise((resolve) => setTimeout(resolve, TASK_HANDOFF.agent.pollMs))
    }
    const itsBrief = briefCredentialIn(await eventsOf(live), taskId)
    // Last: a Session that is being closed is idle, and still listed, until its scope is gone.
    if (!itsBrief || liveOf(sessionId) !== live || live.ctx?.fiber?.state !== HOST.fiberActive) throw failed(TASK_SESSIONS.reopenError.resumeFailed, TASK_HANDOFF.text.reopenResumeFailed)
    return { ok: true, taskId, sessionId }
  }

  /**
   * L07/L08: explicitly load the original stored Session under its own id, never creating a replacement. An Agent
   * still live from before the close is disposed first so the persisted log is the evidence and the write claim is
   * free; the role setup applies the tasks' current model (task-model.js) before this resolves. The caller has already unarchived it.
   */
  async function resumeReopen(request = {}) {
    await checkReopen(request)
    const { taskId, sessionId } = request
    const live = liveOf(sessionId)
    if (live !== undefined) {
      const handle = handles.get(sessionId)
      if (handle === undefined || handle.agent !== live) return adopt(live, { taskId, sessionId })
      // Its turn from before the close may never end, and the board's reopens wait in one queue: refuse this one in time.
      // The disposal goes on, so a later reopen finds the Session free once that turn has ended.
      const waited = Promise.withResolvers()
      const timer = setTimeout(() => waited.resolve(false), TASK_SESSIONS.stopWaitMs)
      let disposed
      try { disposed = await Promise.race([Promise.resolve(handle.dispose()).then(() => true), waited.promise]) }
      catch { throw new TaskSessionError(TASK_SESSIONS.reopenError.resumeFailed, TASK_HANDOFF.text.reopenResumeFailed) }
      finally { clearTimeout(timer) }
      if (!disposed) throw new TaskSessionError(TASK_SESSIONS.reopenError.stillRunning, TASK_HANDOFF.text.reopenStillRunning)
      handles.delete(sessionId)
      if (liveOf(sessionId) !== undefined) {
        throw new TaskSessionError(TASK_SESSIONS.reopenError.resumeFailed, TASK_HANDOFF.text.reopenResumeFailed)
      }
    }
    if (typeof sessions?.resume !== 'function') {
      throw new TaskSessionError(TASK_SESSIONS.reopenError.unavailable, TASK_HANDOFF.text.unavailable)
    }
    let resumed
    try { resumed = await resumeSession(taskId, sessionId) }
    catch (error) {
      const code = error?.name === TASK_HANDOFF.error.logMissing ? TASK_SESSIONS.reopenError.logMissing : TASK_SESSIONS.reopenError.resumeFailed
      throw new TaskSessionError(code, TASK_HANDOFF.text.reopenResumeFailed)
    }
    try {
      const events = await eventsOf(resumed)
      if (resumed?.id !== sessionId || !briefCredentialIn(events, taskId)) throw new Error(TASK_HANDOFF.text.reopenResumeFailed)
    } catch {
      await disposeOwned(sessionId)
      throw new TaskSessionError(TASK_SESSIONS.reopenError.resumeFailed, TASK_HANDOFF.text.reopenResumeFailed)
    }
    return { ok: true, taskId, sessionId }
  }

  /**
   * Put the brief at the head of a published Session's next waking turn, without duplicating an admitted or
   * pending copy. A restored pending input must not run before the brief, so messages waiting in the inbox
   * are taken out for the brief's waking turn and appended back after it (next turn), in their order.
   * @returns {'admitted'|'queued'}
   */
  function deliverBrief(live, record) {
    if (briefAdmittedIn(live.session?.snapshotEvents?.() ?? [], record)) { gate.disarm(record.sessionId); return TASK_HANDOFF.state.admitted }
    if (live.status === TASK_HANDOFF.agent.running) return TASK_HANDOFF.state.queued
    const message = taskBriefMessage(record)
    const nextStep = [...(live.inbox?.nextStep ?? [])]
    const nextTurn = [...(live.inbox?.nextTurn ?? [])]
    const waiting = [...nextStep, ...nextTurn]
    const briefPending = waiting.some((item) => item.id === record.messageId)
    // A fresh Session has no pending input: one follow-up is the brief's waking turn. When input is waiting
    // (a restoration, or a direct input during recovery), keep it for the next turn so the brief is first.
    if (briefPending || waiting.length > 0) {
      if (briefPending) live.inbox.remove(record.messageId)
      for (const item of waiting) if (item.id !== record.messageId) live.inbox.remove(item.id)
    }
    try { live.followup(message) } catch { throw undelivered() }
    for (const item of waiting) if (item.id !== record.messageId) { try { live.inbox.append('next-turn', item) } catch (error) { logger?.warn(TASK_HANDOFF.text.reattachFailed, error?.code ?? error?.name) } }
    return TASK_HANDOFF.state.queued
  }

  /**
   * Create, verify, bind and brief one task Session under `sessionId`. Reentrant: every step decides from the
   * actual Session store, Session history and held board port.
   */
  async function establish({ taskId, sessionId, brief, messageId }) {
    const cwd = path.join(tasksFolder(), taskId)
    const record = gate.arm({ taskId, sessionId, messageId, brief })
    let live = liveOf(sessionId)
    let evidence = live !== undefined
      ? { exists: true, events: await eventsOf(live), header: live.session?.header }
      : await storedEvidence(sessionId)
    if (evidence.exists) {
      await verifyHeader(evidence.header, sessionId, cwd)
      if (briefAdmittedIn(evidence.events, record)) {
        // Verify the board binding before settling: an unbound card whose reserved Session already holds the
        // admitted brief must still be bound (idempotent for the committed pair); otherwise the journal would
        // read admitted with no binding and recovery would never run for this card again.
        const refused = await bind(taskId, sessionId)
        if (refused !== undefined) throw refused
        gate.disarm(sessionId)
        await reportAdmitted(record)
        return { sessionId, state: TASK_HANDOFF.state.admitted, admitted: true, handle: handles.get(sessionId) }
      }
    }
    let handle
    if (evidence.exists) {
      const refused = await bind(taskId, sessionId)
      if (refused !== undefined) { await disposeOwned(sessionId); throw refused }
      live = liveOf(sessionId)
      if (live === undefined) {
        if (typeof sessions?.resume !== 'function') throw new TaskSessionError(TASK_BRIEF.refusal.unavailable, TASK_HANDOFF.text.unavailable)
        try {
          live = await resumeSession(taskId, sessionId)
          handle = handles.get(sessionId)
        } catch (error) {
          if (error?.name !== TASK_HANDOFF.error.logMissing) throw error
          const created = await sessions.create({ cwd, taskId, sessionId })
          handle = created.handle
          handles.set(sessionId, handle)
          live = handle.agent
        }
      } else handle = handles.get(sessionId)
    } else {
      const created = await sessions.create({ cwd, taskId, sessionId })
      handle = created.handle
      handles.set(sessionId, handle)
      live = handle.agent
      const refused = await bind(taskId, sessionId)
      if (refused !== undefined) {
        await disposeOwned(sessionId)
        gate.disarm(sessionId)
        throw refused
      }
    }
    // Re-read the live history after an await: a resumed Session may already have admitted the brief.
    if (briefAdmittedIn(await eventsOf(live), record)) {
      gate.disarm(sessionId)
      await reportAdmitted(record)
      return { sessionId, state: TASK_HANDOFF.state.admitted, admitted: true, handle }
    }
    const state = deliverBrief(live, record)
    if (state === TASK_HANDOFF.state.admitted) await reportAdmitted(record)
    return { sessionId, state, admitted: state === TASK_HANDOFF.state.admitted, handle }
  }

  /**
   * Reserve the one Session id of batch item `position` of `requestId`; pure, persists nothing.
   * @param {{requestId: string, position: number}} request
   * @returns {{sessionId: string}}
   */
  function reserve(request) {
    return { sessionId: reservedTaskSessionId(request?.requestId, request?.position) }
  }

  /**
   * Existing S04 call: create one new Session under a fresh id, bind and brief it. Kept for callers that do
   * not journal a request; the task board's durable path uses `ensure` with a reserved id.
   */
  async function create(request) {
    const taskId = request?.taskId
    const brief = request?.brief
    if (!isFolderName(taskId)) throw usage(TASK_HANDOFF.text.taskId)
    if (!Array.isArray(brief) || brief.length === 0) throw usage(TASK_HANDOFF.text.brief)
    const sessionId = TASK_SESSION.sessionPrefix + randomUUID()
    const done = await establish({ taskId, sessionId, brief, messageId: TASK_BRIEF.messageIdPrefix + taskId })
    if (done.handle === undefined) throw undelivered()
    return { sessionId, handle: done.handle }
  }

  /**
   * Reentrant handoff of one journaled item under its reserved Session id (`reserve`). Creates the Session
   * only when the actual store has none; otherwise verifies its header, binds the card (idempotent) and
   * resumes that same id when the brief is not yet admitted. If the brief is already admitted in history it
   * creates and resumes nothing (`state: 'admitted'`). Otherwise deliver once (`state: 'queued'`).
   * @param {{taskId: string, sessionId: string, requestId: string, position: number, brief: object[]}} request
   * @returns {Promise<{sessionId: string, admitted: boolean, state: 'admitted'|'queued'}>}
   */
  async function ensure(request) {
    const taskId = request?.taskId
    const brief = request?.brief
    const requestId = request?.requestId
    const position = request?.position
    if (!isFolderName(taskId)) throw usage(TASK_HANDOFF.text.taskId)
    if (!Array.isArray(brief) || brief.length === 0) throw usage(TASK_HANDOFF.text.brief)
    if (typeof requestId !== 'string' || requestId.trim() === '' || !Number.isSafeInteger(position) || position < 0) throw usage(TASK_HANDOFF.text.reservation)
    const sessionId = reservedTaskSessionId(requestId, position)
    if (request?.sessionId !== sessionId) throw usage(TASK_HANDOFF.text.reservation)
    const done = await establish({ taskId, sessionId, brief, messageId: TASK_BRIEF.messageIdPrefix + taskId })
    return { sessionId: done.sessionId, admitted: done.admitted, state: done.state }
  }

  /** The task's own folder, where its Session and its watch's checks (check-session.js) work. */
  const directory = (taskId) => path.join(tasksFolder(), taskId)
  return Object.freeze({ create, reserve, ensure, resumeForTask, checkReopen, resumeReopen, directory })
}
