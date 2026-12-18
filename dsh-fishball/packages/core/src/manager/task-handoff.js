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
import { fishballDirectoryOf } from './session.js'
import { isTaskId } from './roles.js'
import { TASK_SESSION, TaskSessionError, reservedTaskSessionId } from './task-session.js'
import { briefAdmittedIn, briefCredentialIn, createTaskBriefGate, taskBriefMessage } from './task-brief-gate.js'

export const TASK_HANDOFF = Object.freeze({
  /** Each task's own working directory, `<home>/fishball/tasks/<taskId>` (owner decision 2026-12-18), beside main's. */
  folder: 'tasks',
  /** A user-role message; its id (one per task, so DSH refuses a second pending copy) and source are TASK_BRIEF's. */
  role: 'user',
  agent: Object.freeze({ running: 'running' }),
  services: Object.freeze({ persistence: 'sessionPersistence', workspaceRegistry: 'workspaceRegistry', archivedSessions: 'archivedSessionIds' }),
  error: Object.freeze({ logMissing: 'SessionPersistenceNotFoundError' }),
  /** L07: a controlled owner reopen resumes the original task Session or fails without a replacement. */
  reopen: Object.freeze({
    error: Object.freeze({
      unavailable: 'reopen-unavailable', logMissing: 'reopen-log-missing', mismatch: 'reopen-mismatch',
      closing: 'reopen-closing', notClosed: 'reopen-not-closed', failed: 'reopen-failed',
    }),
    unarchive: 'unarchiveSession', archive: 'archiveSession', archiveOptions: Object.freeze({ stopActivity: true }),
  }),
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
  }),
})

const usage = (text) => new TypeError(TASK_HANDOFF.text.prefix + text)

/** A task id names its own folder, so it must not climb out of or alias the tasks folder. */
export const isFolderName = (taskId) => isTaskId(taskId) && path.basename(taskId) === taskId && taskId !== '.' && taskId !== '..' && !taskId.includes(path.win32.sep)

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
 * @param {{enter(sessionId: string, taskId: string): void, leave(sessionId: string, taskId: string): void}} [options.reopenGuard]
 *   - L07: lets the host delivery gate admit the one controlled resume of a closed task Session (default no-op).
 * @param {(live: object) => number} [options.purgePending] - removes old-generation pending inbox input from an already
 *   live reopened Agent (default leaves it to the host gate).
 */
export function createTaskHandoff(ctx, { sessions, port, gate = createTaskBriefGate(), logger, reopenGuard = NO_REOPEN_GUARD, purgePending = () => 0 }) {
  /** Handles this row created or resumed: only they may be disposed when a fresh Session cannot be bound. */
  const handles = new Map()
  /** S05: one in-flight resume per Session, shared by a handoff retry and a wake-lane activation. */
  const resuming = new Map()
  /** L07: one in-flight controlled reopen per task/Session, shared by concurrent owner replays. */
  const reopening = new Map()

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

  const reopenError = (taskId, sessionId, code) => ({ ok: false, code, taskId, sessionId })

  /** DSH's workspace registry, read on use (undefined without one or outside a row). */
  function workspaceRegistry() {
    try { return ctx.get(TASK_HANDOFF.services.workspaceRegistry) } catch { return undefined }
  }
  const archivedIn = (registry, sessionId) => {
    try { return Array.isArray(registry?.[TASK_HANDOFF.services.archivedSessions]) && registry[TASK_HANDOFF.services.archivedSessions].includes(sessionId) } catch { return false }
  }
  /** Shared stored-log check (L07 and S05): no log, a foreign header or a missing brief credential refuses the task Session. */
  async function storedLogRefusal(taskId, sessionId, evidence) {
    if (!evidence.available) return undefined
    if (!evidence.exists) return TASK_HANDOFF.reopen.error.logMissing
    try { await verifyHeader(evidence.header, sessionId, path.join(tasksFolder(), taskId)) } catch { return TASK_HANDOFF.reopen.error.mismatch }
    return briefCredentialIn(evidence.events, taskId) ? undefined : TASK_HANDOFF.reopen.error.mismatch
  }

  /** The held board port confirms this closed, non-closing task is still bound to the original Session. */
  function reopenBinding(taskId, sessionId) {
    const held = port()
    if (typeof held?.taskSessionIdFor !== 'function' || typeof held?.taskIdForSession !== 'function' || typeof held?.taskStanding !== 'function') {
      return TASK_HANDOFF.reopen.error.unavailable
    }
    let bound, owner, standing
    try { bound = held.taskSessionIdFor(taskId); owner = held.taskIdForSession(sessionId); standing = held.taskStanding(taskId) }
    catch { return TASK_HANDOFF.reopen.error.unavailable }
    if (bound !== sessionId || owner !== taskId) return TASK_HANDOFF.reopen.error.mismatch
    if (standing === null || standing === undefined || standing.taskSessionId !== sessionId || !Number.isSafeInteger(standing.generation)) {
      return TASK_HANDOFF.reopen.error.unavailable
    }
    if (standing.closing === true) return TASK_HANDOFF.reopen.error.closing
    if (standing.open !== false) return TASK_HANDOFF.reopen.error.notClosed
    return undefined
  }

  /** L07: drop the durable archive flag for `sessionId`, reporting whether it was archived first. */
  async function unarchiveSession(sessionId) {
    const registry = workspaceRegistry()
    if (typeof registry?.[TASK_HANDOFF.reopen.unarchive] !== 'function') return { ok: false, code: TASK_HANDOFF.reopen.error.unavailable }
    const wasArchived = archivedIn(registry, sessionId)
    try { await registry[TASK_HANDOFF.reopen.unarchive](sessionId) }
    catch { return { ok: false, code: TASK_HANDOFF.reopen.error.failed } }
    if (archivedIn(registry, sessionId)) return { ok: false, code: TASK_HANDOFF.reopen.error.failed }
    return { ok: true, wasArchived }
  }

  /** Best effort: a failed resume must not leave a formerly accepted task Session unarchived. */
  async function restoreArchive(sessionId) {
    const registry = workspaceRegistry()
    if (typeof registry?.[TASK_HANDOFF.reopen.archive] !== 'function') return
    try { await registry[TASK_HANDOFF.reopen.archive](sessionId, TASK_HANDOFF.reopen.archiveOptions) } catch { /* the board's closed restriction still holds */ }
  }

  /** L07: the one controlled reopen of a closed task's original Session, before the board opens its new generation. */
  async function performReopen(taskId, sessionId) {
    if (typeof sessionId !== 'string' || !sessionId.startsWith(TASK_SESSION.sessionPrefix)) return reopenError(taskId, sessionId, TASK_HANDOFF.reopen.error.mismatch)
    const refused = reopenBinding(taskId, sessionId)
    if (refused !== undefined) return reopenError(taskId, sessionId, refused)
    let evidence
    try { evidence = await storedEvidence(sessionId) } catch { return reopenError(taskId, sessionId, TASK_HANDOFF.reopen.error.failed) }
    const refusal = await storedLogRefusal(taskId, sessionId, evidence)
    if (refusal !== undefined) return reopenError(taskId, sessionId, refusal)
    const live = liveOf(sessionId)
    if (live !== undefined) {
      const held = handles.get(sessionId)
      if (held === undefined || held.agent !== live) return reopenError(taskId, sessionId, TASK_HANDOFF.reopen.error.unavailable)
      const unarchived = await unarchiveSession(sessionId)
      if (!unarchived.ok) return reopenError(taskId, sessionId, unarchived.code)
      purgePending(live)
      return { ok: true, taskId, sessionId }
    }
    const unarchived = await unarchiveSession(sessionId)
    if (!unarchived.ok) return reopenError(taskId, sessionId, unarchived.code)
    reopenGuard.enter(sessionId, taskId)
    try {
      await resumeSession(taskId, sessionId)
      return { ok: true, taskId, sessionId }
    } catch (error) {
      if (unarchived.wasArchived) await restoreArchive(sessionId)
      const code = error?.name === TASK_HANDOFF.error.logMissing ? TASK_HANDOFF.reopen.error.logMissing : TASK_HANDOFF.reopen.error.failed
      return reopenError(taskId, sessionId, code)
    } finally { reopenGuard.leave(sessionId, taskId) }
  }

  function reopen(request) {
    const taskId = request?.taskId
    const sessionId = request?.sessionId
    if (!isFolderName(taskId)) throw usage(TASK_HANDOFF.text.taskId)
    const key = JSON.stringify([taskId, sessionId])
    const running = reopening.get(key)
    if (running !== undefined) return running
    const work = performReopen(taskId, sessionId).finally(() => { if (reopening.get(key) === work) reopening.delete(key) })
    reopening.set(key, work)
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
    if (await storedLogRefusal(taskId, sessionId, evidence) !== undefined) return undefined
    if (typeof sessions?.resume !== 'function') return undefined
    try {
      return await resumeSession(taskId, sessionId)
    } catch (error) {
      if (error?.name === TASK_HANDOFF.error.logMissing) return undefined
      throw error
    }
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

  return Object.freeze({ create, reserve, ensure, resumeForTask, reopen })
}

const NO_REOPEN_GUARD = Object.freeze({ enter() {}, leave() {} })
