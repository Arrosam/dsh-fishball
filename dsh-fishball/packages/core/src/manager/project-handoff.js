/**
 * The handoff of a non-Default Project to its one ordinary Project session (PS1, design §2.2/§8).
 *
 * A Project's handoff and brief are a single board record committed atomically with the Project:
 * `projectSessionId` (reserved before the Session exists), `projectSessionStatus`, `brief` (with its
 * message id) and `projectHandoff {requestId, state}`. There is no separate handoff journal in
 * core. This module reads that record from the held board port on every call, checks the actual
 * Session store and history, binds the reserved id before delivering the brief once, and reports
 * admission so the board can settle the handoff. Reentrant: a retry or restart always decides from
 * the record, the Session store and the Session history, never from a memory flag.
 *
 * Fail closed: a lost or foreign stored log is never replaced. When the record says the Project
 * session was already bound/queued/admitted (or active), a missing log is refused instead of
 * creating a second Session; a stored log whose header does not match the reserved id, Project
 * folder and `fishball-project` preset, or that already carries a different Project brief
 * credential, is refused and its brief is never sent. Only a fresh reserved (or failed-before-bind)
 * record with no stored log creates the Session under the deterministic reserved id.
 *
 * Order matters: the binding commits before the brief is handed over, because the brief starts the
 * Project's first turn. A Session that cannot be bound is disposed and gets no brief. The brief is
 * a plain user message with Fishball's own source kind (PROJECT_BRIEF), never DSH's `user`, so
 * owner-input extraction never takes it for the owner's words; it is sent once and never resent.
 */
import path from 'node:path'
import { HOST } from '../events/constants.js'
import { PROJECT_BRIEF, PROJECT_SESSION, TASK_BRIEF } from '../../contracts/constants.js'
import { ProjectSessionError, isProjectFolderName, projectDirectoryOf, reservedProjectSessionId } from './project-session.js'
import {
  createProjectBriefGate, projectBriefAdmittedIn, projectBriefMessage,
} from './project-brief-gate.js'

export const PROJECT_HANDOFF = Object.freeze({
  services: Object.freeze({ persistence: 'sessionPersistence' }),
  error: Object.freeze({ logMissing: 'SessionPersistenceNotFoundError' }),
  state: Object.freeze({ admitted: PROJECT_SESSION.state.admitted, queued: PROJECT_SESSION.state.queued }),
  agent: Object.freeze({ running: 'running' }),
  text: Object.freeze({
    prefix: 'fishball project handoff: ',
    projectId: 'projectId must be one non-blank path segment',
    brief: 'brief must be a non-empty array of content blocks',
    reservation: 'reservation must be non-blank and match the reserved session id',
    unavailable: 'Fishball cannot hand off a project: no project board port with projectHandoffState is registered.',
    home: 'Fishball cannot hand off a project: DSH\'s profile home is not available.',
    recordUnavailable: 'Fishball cannot read the project handoff record.',
    unbound: 'the project board did not bind the new project session',
    undelivered: 'the bound project session did not take its brief',
    mismatch: 'the stored session does not belong to this project',
    briefMismatch: 'the stored project session already carries a different project brief credential',
    lost: 'the stored project session log is missing; Fishball refuses to create a replacement session',
    projectMissing: 'the project handoff record is missing or does not match this request',
    defaultProject: 'the Default Project has no separate Project session',
    disposeFailed: 'a project session that could not be bound was not disposed (%s)',
    reattachFailed: 'a waiting input could not be put back after the brief (%s)',
    reportFailed: 'the project brief admission could not be reported to the board (%s)',
    reopenMismatch: 'the project session no longer matches the project board binding and handoff',
    reopenLogUnavailable: 'the original project session log cannot be read in this composition',
    reopenLogUnreadable: 'the original project session log could not be read or does not belong to this project',
    reopenResumeFailed: 'the original project session could not be resumed',
  }),
})

const usage = (text) => new TypeError(PROJECT_HANDOFF.text.prefix + text)

const HANDOFF_STATES = Object.freeze(Object.values(PROJECT_SESSION.handoff))
const STATUSES = Object.freeze(Object.values(PROJECT_SESSION.status))
const SESSION_ID_PREFIX = PROJECT_SESSION.sessionPrefix
const DEFAULT_PROJECT = PROJECT_SESSION.defaultProjectId
/** Fishball's own brief source kinds: any credential in a Project log must be this Project's exact project brief. */
const BRIEF_SOURCE_KINDS = Object.freeze([PROJECT_BRIEF.sourceKind, TASK_BRIEF.sourceKind])

const handoffFailure = (code, text) => new ProjectSessionError(code, text)
const lostLog = () => handoffFailure(PROJECT_BRIEF.refusal.logMissing, PROJECT_HANDOFF.text.lost)
const mismatch = () => handoffFailure(PROJECT_BRIEF.refusal.mismatch, PROJECT_HANDOFF.text.mismatch)
const briefMismatch = () => handoffFailure(PROJECT_BRIEF.refusal.mismatch, PROJECT_HANDOFF.text.briefMismatch)
const undelivered = () => handoffFailure(PROJECT_BRIEF.refusal.undelivered, PROJECT_HANDOFF.text.undelivered)

/** The bind refusal as a typed error: the board's own code when it gave one. */
function unbound(answer) {
  const code = answer?.ok === false && typeof answer.code === 'string' && answer.code !== '' ? answer.code : PROJECT_BRIEF.refusal.unbound
  return new ProjectSessionError(code, PROJECT_HANDOFF.text.unbound)
}

/** The Session's committed events now (live Agent), else undefined. */
async function eventsOf(live) {
  const session = live?.session
  if (typeof session?.snapshotEvents === 'function') return session.snapshotEvents()
  if (typeof session?.readEvents === 'function') return session.readEvents(session.inheritedEventCount ?? 0)
  return []
}

/**
 * @param {object} ctx - the owning row's Cordis context; profileContext is read on each call.
 * @param {object} options
 * @param {{create(request: {cwd: string, projectId: string, sessionId?: string}): Promise<{sessionId: string, handle: object}>,
 *   resume(request: {sessionId: string, projectId: string}): Promise<{sessionId: string, handle: object}>}} options.sessions -
 *   project-session.js createProjectSessions composed with the project role's setup.
 * @param {() => object|undefined} options.port - the board port held now (main/index.js), carrying the
 *   Project handoff methods of contracts `FishballProjectSessionPort`.
 * @param {object} [options.gate] - project-brief-gate.js; created here when omitted.
 * @param {() => void} [options.onReported] - after the board took a brief found already admitted: that Project's wake
 *   lane may have become deliverable, and no admission event will say so (the gate's onAdmitted runs only on one).
 * @param {{warn: Function}} [options.logger]
 */
export function createProjectHandoff(ctx, { sessions, port, gate = createProjectBriefGate(), onReported = () => {}, logger }) {
  /** Handles this row created or resumed: only they may be disposed when a fresh Session cannot be bound. */
  const handles = new Map()
  /** One in-flight resume per Session, shared by a handoff retry and a wake-lane activation. */
  const resuming = new Map()

  /** The committed Project handoff record from the held port, or a typed refusal; never falls back to a cache. */
  function handoffRecordOf(projectId, projectNotFound = PROJECT_BRIEF.refusal.projectNotFound) {
    const held = port()
    if (typeof held?.projectHandoffState !== 'function') {
      throw handoffFailure(PROJECT_BRIEF.refusal.unavailable, PROJECT_HANDOFF.text.unavailable)
    }
    let record
    try { record = held.projectHandoffState(projectId) }
    catch { throw handoffFailure(PROJECT_BRIEF.refusal.unavailable, PROJECT_HANDOFF.text.recordUnavailable) }
    if (record === null || record === undefined || typeof record !== 'object') {
      throw handoffFailure(projectNotFound, PROJECT_HANDOFF.text.projectMissing)
    }
    return record
  }

  /** Verify the one record names this Project, reserved Session, handoff request and brief message id. */
  function verifyRecord(record, { projectId, sessionId, requestId, messageId }) {
    if (record.projectId !== undefined && record.projectId !== projectId) throw mismatch()
    if (record.sessionId !== sessionId) throw mismatch()
    if (record.handoff === null || typeof record.handoff !== 'object') throw mismatch()
    if (record.handoff.requestId !== requestId || !HANDOFF_STATES.includes(record.handoff.state)) throw mismatch()
    if (!STATUSES.includes(record.status)) throw mismatch()
    // A failed handoff is recorded with projectSessionStatus start-failed; that pair is the only
    // retryable failed record (a failure before binding may create its reserved id). Any other
    // failure/status combination is an inconsistent record and is refused instead of recreated.
    if (record.handoff.state === PROJECT_SESSION.handoff.failed && record.status !== PROJECT_SESSION.status.startFailed) throw mismatch()
    const storedMessageId = record.messageId ?? record.brief?.messageId
    if (storedMessageId !== messageId) throw mismatch()
  }

  /**
   * Whether the record says a Session was already bound for this reserved id; its log may then
   * never be recreated. Once bindProjectSession commits, the board keeps handoff.state at
   * bound/queued/admitted (or sets the optional bound marker) even on a later start failure;
   * only a failure before binding may be recorded as failed/start-failed, which is the one
   * retryable pair that may still create the reserved Session when no log exists.
   */
  function established(record) {
    const state = record.handoff?.state
    return record.bound === true
      || record.status === PROJECT_SESSION.status.active
      || state === PROJECT_SESSION.handoff.bound
      || state === PROJECT_SESSION.handoff.queued
      || state === PROJECT_SESSION.handoff.admitted
  }

  /** The held port's bind, or a typed refusal; never a rejection of its own. */
  async function bind(projectId, projectSessionId) {
    const held = port()
    if (typeof held?.bindProjectSession !== 'function') {
      return handoffFailure(PROJECT_BRIEF.refusal.unavailable, PROJECT_HANDOFF.text.unavailable)
    }
    let answer
    try { answer = await held.bindProjectSession({ projectId, projectSessionId }) } catch (error) {
      if (typeof error?.code === 'string' && error.code !== '') return handoffFailure(error.code, PROJECT_HANDOFF.text.unbound)
      return unbound()
    }
    return answer?.ok === true ? undefined : unbound(answer)
  }

  /** Tell the held board port that the brief was admitted; a retry repeats it so a lost write settles. */
  async function reportAdmitted(record) {
    const held = port()
    if (typeof held?.projectBriefAdmitted !== 'function') return
    try {
      await held.projectBriefAdmitted({ projectId: record.projectId, sessionId: record.sessionId, messageId: record.messageId })
      onReported()
    } catch (error) { logger?.warn(PROJECT_HANDOFF.text.reportFailed, error?.code ?? error?.name ?? error) }
  }
  function agentsOf() { return ctx.get(PROJECT_SESSION.services.agents) }
  function liveOf(sessionId) {
    const agents = agentsOf()
    return typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
  }

  /** Persisted Session evidence read without taking ownership or publishing an Agent. */
  async function storedEvidence(sessionId) {
    let persistence
    try { persistence = ctx.get(PROJECT_HANDOFF.services.persistence) } catch { persistence = undefined }
    // `available` separates a missing persistence service (a composition without a store) from a missing log.
    if (typeof persistence?.open !== 'function') return { exists: false, available: false }
    let handle
    try { handle = await persistence.open(sessionId, 'read') }
    catch (error) {
      if (error?.name === PROJECT_HANDOFF.error.logMissing) return { exists: false, available: true }
      throw handoffFailure(PROJECT_BRIEF.refusal.logUnreadable, PROJECT_HANDOFF.text.reopenLogUnreadable)
    }
    try {
      const result = await handle.read()
      return { exists: true, available: true, events: result?.events ?? [], header: handle.header }
    } catch {
      throw handoffFailure(PROJECT_BRIEF.refusal.logUnreadable, PROJECT_HANDOFF.text.reopenLogUnreadable)
    } finally { await handle.close() }
  }

  /** The folder spelling DSH records in a header: the canonical path through DSH's fs service when present. */
  async function recordedPath(cwd) {
    let fs
    try { fs = ctx.get(PROJECT_SESSION.services.fs) } catch { fs = undefined }
    if (typeof fs?.resolve === 'function' && typeof fs?.processPath === 'function') {
      try { return fs.processPath(await fs.resolve(cwd)) } catch { /* fall back to lexical resolution */ }
    }
    return path.resolve(cwd)
  }

  /** Same reserved id must name the same Project's ordinary Session, never main's or another Project's log. */
  async function verifyHeader(header, sessionId, cwd) {
    if (header === undefined || header === null || header.id !== sessionId) throw mismatch()
    if (typeof header.cwd !== 'string' || header.cwd !== await recordedPath(cwd)) throw mismatch()
    if (header.isSeeded === true || header.parentSession !== undefined || header.origin !== undefined) throw mismatch()
    if (header.agentPreset !== PROJECT_SESSION.preset) throw mismatch()
  }

  async function disposeOwned(sessionId) {
    const held = handles.get(sessionId)
    if (held === undefined) return
    handles.delete(sessionId)
    await held.dispose().catch((error) => logger?.warn(PROJECT_HANDOFF.text.disposeFailed, error?.code ?? error?.name))
  }

  /** Resume one stored Project Session under its reserved id, coalescing concurrent callers. Never creates. */
  function resumeSession(projectId, sessionId) {
    const running = resuming.get(sessionId)
    if (running !== undefined) return running
    const work = (async () => {
      if (typeof sessions?.resume !== 'function') {
        throw handoffFailure(PROJECT_BRIEF.refusal.unavailable, PROJECT_HANDOFF.text.unavailable)
      }
      const resumed = await sessions.resume({ sessionId, projectId })
      handles.set(sessionId, resumed.handle)
      return resumed.handle.agent
    })().finally(() => { if (resuming.get(sessionId) === work) resuming.delete(sessionId) })
    resuming.set(sessionId, work)
    return work
  }

  /** Whether events carry any Project brief credential: exact, a different one (fail closed), or none. */
  function credentialOf(events, record) {
    if (projectBriefAdmittedIn(events, record)) return 'admitted'
    const any = Array.isArray(events) && events.some((event) => {
      const data = event?.type === HOST.userMessage && event.data?.role === 'user' ? event.data : undefined
      return BRIEF_SOURCE_KINDS.includes(data?.source?.kind)
    })
    if (any) return 'mismatch'
    return 'none'
  }

  /** Whether events carry this Project's brief credential (id and source), without comparing content. */
  function credentialPresence(events, projectId) {
    if (!Array.isArray(events)) return 'none'
    let own = false
    for (const event of events) {
      const data = event?.type === HOST.userMessage && event.data?.role === 'user' ? event.data : undefined
      if (!BRIEF_SOURCE_KINDS.includes(data?.source?.kind)) continue
      if (data.source.kind === PROJECT_BRIEF.sourceKind && data.id === PROJECT_BRIEF.messageIdPrefix + projectId && data.source?.projectId === projectId) own = true
      else return 'foreign'
    }
    return own ? 'present' : 'none'
  }

  /**
   * Put the brief at the head of a published Session's next waking turn, without duplicating an admitted or
   * pending copy. A restored pending input must not run before the brief, so messages waiting in the inbox
   * are taken out for the brief's waking turn and appended back after it (next turn), in their order.
   * @returns {'admitted'|'queued'}
   */
  function deliverBrief(live, record) {
    if (projectBriefAdmittedIn(live.session?.snapshotEvents?.() ?? [], record)) {
      gate.disarm(record.sessionId)
      return PROJECT_HANDOFF.state.admitted
    }
    if (live.status === PROJECT_HANDOFF.agent.running) return PROJECT_HANDOFF.state.queued
    const message = projectBriefMessage(record)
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
    for (const item of waiting) if (item.id !== record.messageId) {
      try { live.inbox.append('next-turn', item) } catch (error) { logger?.warn(PROJECT_HANDOFF.text.reattachFailed, error?.code ?? error?.name) }
    }
    return PROJECT_HANDOFF.state.queued
  }

  /** Bind before delivering; the caller disposes a fresh owned Session on refusal and sends no brief. */
  async function bindOrThrow(projectId, sessionId, disposeOnRefusal) {
    const refused = await bind(projectId, sessionId)
    if (refused === undefined) return
    if (disposeOnRefusal) await disposeOwned(sessionId)
    gate.disarm(sessionId)
    throw refused
  }

  /**
   * Create, verify, bind and brief one Project Session under its reserved sessionId. Reentrant:
   * every step decides from the committed Project handoff record, the actual Session store, the
   * Session history and the held board port.
   */
  async function establish({ projectId, sessionId, requestId, messageId, brief, record: handoff }) {
    let cwd
    try { cwd = projectDirectoryOf(ctx, projectId) } catch { cwd = undefined }
    if (cwd === undefined) throw handoffFailure(PROJECT_BRIEF.refusal.unavailable, PROJECT_HANDOFF.text.home)
    const record = gate.arm({ projectId, sessionId, messageId, brief })
    let live = liveOf(sessionId)
    let evidence = live !== undefined
      ? { exists: true, events: await eventsOf(live), header: live.session?.header }
      : await storedEvidence(sessionId)
    if (evidence.exists) {
      await verifyHeader(evidence.header, sessionId, cwd)
      const credential = credentialOf(evidence.events, record)
      if (credential === 'mismatch') throw briefMismatch()
      if (credential === 'admitted') {
        // Verify the board binding before settling: a reserved Project whose stored log already holds the
        // admitted brief must still be bound; otherwise a retry would deliver it again.
        await bindOrThrow(projectId, sessionId, false)
        gate.disarm(sessionId)
        await reportAdmitted(record)
        return { sessionId, state: PROJECT_HANDOFF.state.admitted, admitted: true, handle: handles.get(sessionId) }
      }
      await bindOrThrow(projectId, sessionId, true)
      if (live === undefined) {
        try {
          live = await resumeSession(projectId, sessionId)
        } catch (error) {
          // A stored log that disappeared before resume is lost: fail closed, never create a replacement.
          if (error?.name === PROJECT_HANDOFF.error.logMissing) throw lostLog()
          if (error?.code === PROJECT_BRIEF.refusal.logMissing) throw error
          throw error
        }
      }
      // Re-read history after an await: a resumed Session may already have admitted the brief, or a
      // different credential may now be visible.
      const after = credentialOf(await eventsOf(live), record)
      if (after === 'mismatch') throw briefMismatch()
      if (after === 'admitted') {
        gate.disarm(sessionId)
        await reportAdmitted(record)
        return { sessionId, state: PROJECT_HANDOFF.state.admitted, admitted: true, handle: handles.get(sessionId) }
      }
      const state = deliverBrief(live, record)
      if (state === PROJECT_HANDOFF.state.admitted) await reportAdmitted(record)
      return { sessionId, state, admitted: state === PROJECT_HANDOFF.state.admitted, handle: handles.get(sessionId) }
    }
    // No stored log: only a fresh reserved or failed-before-bind attempt may create its one Session.
    if (established(handoff)) throw lostLog()
    const created = await sessions.create({ cwd, projectId, sessionId })
    const handle = created.handle
    handles.set(sessionId, handle)
    live = handle.agent
    try {
      await bindOrThrow(projectId, sessionId, true)
      const after = credentialOf(await eventsOf(live), record)
      if (after === 'mismatch') throw briefMismatch()
      if (after === 'admitted') {
        gate.disarm(sessionId)
        await reportAdmitted(record)
        return { sessionId, state: PROJECT_HANDOFF.state.admitted, admitted: true, handle }
      }
      const state = deliverBrief(live, record)
      if (state === PROJECT_HANDOFF.state.admitted) await reportAdmitted(record)
      return { sessionId, state, admitted: state === PROJECT_HANDOFF.state.admitted, handle }
    } catch (error) {
      gate.disarm(sessionId)
      throw error
    }
  }

  /**
   * Reserve the one Session id of batch item `position` of `requestId`; pure, persists nothing.
   * @param {{requestId: string, position: number}} request
   * @returns {{sessionId: string}}
   */
  function reserve(request) {
    return { sessionId: reservedProjectSessionId(request?.requestId, request?.position) }
  }

  /**
   * Reentrant handoff of one committed Project record under its reserved Session id. Creates the
   * Session only when the record is fresh/failed-before-bind and the actual store has no log;
   * verifies a stored log's header and exact brief credential; binds before delivering the brief
   * once; returns `admitted` without creating or sending anything when already admitted.
   * @param {{projectId: string, sessionId: string, requestId: string, position: number, brief: object[]}} request
   * @returns {Promise<{sessionId: string, admitted: boolean, state: 'admitted'|'queued'}>}
   */
  async function ensure(request) {
    const projectId = request?.projectId
    const brief = request?.brief
    const requestId = request?.requestId
    const position = request?.position
    if (!isProjectFolderName(projectId)) throw usage(PROJECT_HANDOFF.text.projectId)
    if (projectId === DEFAULT_PROJECT) {
      throw handoffFailure(PROJECT_BRIEF.refusal.defaultProject, PROJECT_HANDOFF.text.defaultProject)
    }
    if (!Array.isArray(brief) || brief.length === 0) throw usage(PROJECT_HANDOFF.text.brief)
    if (typeof requestId !== 'string' || requestId.trim() === '' || !Number.isSafeInteger(position) || position < 0) {
      throw usage(PROJECT_HANDOFF.text.reservation)
    }
    const sessionId = reservedProjectSessionId(requestId, position)
    if (request?.sessionId !== sessionId) throw usage(PROJECT_HANDOFF.text.reservation)
    const messageId = PROJECT_BRIEF.messageIdPrefix + projectId
    const record = handoffRecordOf(projectId)
    verifyRecord(record, { projectId, sessionId, requestId, messageId })
    try {
      const done = await establish({ projectId, sessionId, requestId, messageId, brief: structuredClone(brief), record })
      return { sessionId: done.sessionId, admitted: done.admitted, state: done.state }
    } catch (error) {
      gate.disarm(sessionId)
      throw error
    }
  }

  /**
   * Activate a Project's original Session for its wake lane or an explicit resume, without creating
   * a replacement or sending its brief again. The record must name this Project/Session pair with a
   * delivered brief; a stored log is verified fail-closed (header and Project brief credential).
   * @param {{projectId: string, sessionId: string}} request
   * @returns {Promise<object|undefined>} the live Agent, or undefined when it must not be resumed.
   */
  async function resumeForProject({ projectId, sessionId } = {}) {
    if (!isProjectFolderName(projectId) || projectId === DEFAULT_PROJECT
      || typeof sessionId !== 'string' || !sessionId.startsWith(SESSION_ID_PREFIX)) return undefined
    const held = port()
    if (typeof held?.projectHandoffState !== 'function') return undefined
    let record
    try { record = held.projectHandoffState(projectId) } catch { return undefined }
    if (record === null || record === undefined || record.sessionId !== sessionId) return undefined
    // Fail closed: a failed start, or a record that has not reached a bound/queued/admitted
    // handoff, must not be resumed even when its status looks active.
    const statusOk = record.status === PROJECT_SESSION.status.starting || record.status === PROJECT_SESSION.status.active
    const stateOk = record.handoff?.state === PROJECT_SESSION.handoff.bound
      || record.handoff?.state === PROJECT_SESSION.handoff.queued || record.handoff?.state === PROJECT_SESSION.handoff.admitted
    if (!statusOk || !stateOk) return undefined
    const live = liveOf(sessionId)
    if (live !== undefined) return live
    let cwd
    try { cwd = projectDirectoryOf(ctx, projectId) } catch { return undefined }
    let evidence
    try { evidence = await storedEvidence(sessionId) } catch { return undefined }
    if (evidence.available) {
      if (!evidence.exists) return undefined
      try { await verifyHeader(evidence.header, sessionId, cwd) } catch { return undefined }
      if (credentialPresence(evidence.events, projectId) !== 'present') return undefined
    }
    try {
      return await resumeSession(projectId, sessionId)
    } catch (error) {
      if (error?.name === PROJECT_HANDOFF.error.logMissing || error?.code === PROJECT_BRIEF.refusal.logMissing) return undefined
      throw error
    }
  }

  /**
   * Controlled resume verification (L07/L08 discipline for Project sessions): validate the board
   * record and stored log before an unarchive/resume touches DSH's archive state. A missing,
   * unreadable or foreign log fails closed and throws a PROJECT_SESSION.reopenError code.
   */
  async function checkReopen({ projectId, sessionId } = {}) {
    const reopen = PROJECT_SESSION.reopenError
    if (!isProjectFolderName(projectId) || projectId === DEFAULT_PROJECT
      || typeof sessionId !== 'string' || !sessionId.startsWith(SESSION_ID_PREFIX)) {
      throw handoffFailure(reopen.mismatch, PROJECT_HANDOFF.text.reopenMismatch)
    }
    const held = port()
    if (typeof held?.projectHandoffState !== 'function') {
      throw handoffFailure(reopen.unavailable, PROJECT_HANDOFF.text.unavailable)
    }
    let record
    try { record = held.projectHandoffState(projectId) } catch { throw handoffFailure(reopen.unavailable, PROJECT_HANDOFF.text.reopenMismatch) }
    const delivered = record?.handoff?.state === PROJECT_SESSION.handoff.queued || record?.handoff?.state === PROJECT_SESSION.handoff.admitted
    if (record === null || record === undefined || record.sessionId !== sessionId
      || record.status !== PROJECT_SESSION.status.active || !delivered) {
      throw handoffFailure(reopen.mismatch, PROJECT_HANDOFF.text.reopenMismatch)
    }
    let cwd
    try { cwd = projectDirectoryOf(ctx, projectId) } catch {
      throw handoffFailure(reopen.logUnavailable, PROJECT_HANDOFF.text.reopenLogUnavailable)
    }
    let evidence
    try { evidence = await storedEvidence(sessionId) } catch {
      throw handoffFailure(reopen.logUnreadable, PROJECT_HANDOFF.text.reopenLogUnreadable)
    }
    if (!evidence.available) throw handoffFailure(reopen.logUnavailable, PROJECT_HANDOFF.text.reopenLogUnavailable)
    if (!evidence.exists) throw handoffFailure(reopen.logMissing, PROJECT_HANDOFF.text.reopenLogUnreadable)
    try { await verifyHeader(evidence.header, sessionId, cwd) } catch {
      throw handoffFailure(reopen.logUnreadable, PROJECT_HANDOFF.text.reopenLogUnreadable)
    }
    if (credentialPresence(evidence.events, projectId) !== 'present') {
      throw handoffFailure(reopen.logUnreadable, PROJECT_HANDOFF.text.reopenLogUnreadable)
    }
  }

  /**
   * Explicitly load the original stored Project Session under its own id, never creating a
   * replacement. An Agent still live from before the archive is disposed first so the persisted
   * log is the evidence and the write claim is free. The caller has already unarchived it.
   */
  async function resumeReopen(request = {}) {
    const reopen = PROJECT_SESSION.reopenError
    await checkReopen(request)
    const { projectId, sessionId } = request
    const live = liveOf(sessionId)
    if (live !== undefined) {
      const handle = handles.get(sessionId)
      // DSH itself brought it back to life (the owner spoke in it first): no handle here can dispose it, so it is taken as it
      // is, once its log proves it the Project's.
      if (handle === undefined || handle.agent !== live) {
        try {
          await verifyHeader(live.session?.header, sessionId, projectDirectoryOf(ctx, projectId))
          if (credentialPresence(await eventsOf(live), projectId) !== 'present') throw mismatch()
        } catch { throw handoffFailure(reopen.resumeFailed, PROJECT_HANDOFF.text.reopenResumeFailed) }
        return { ok: true, projectId, sessionId }
      }
      try { await handle.dispose() } catch { throw handoffFailure(reopen.resumeFailed, PROJECT_HANDOFF.text.reopenResumeFailed) }
      handles.delete(sessionId)
      if (liveOf(sessionId) !== undefined) throw handoffFailure(reopen.resumeFailed, PROJECT_HANDOFF.text.reopenResumeFailed)
    }
    if (typeof sessions?.resume !== 'function') {
      throw handoffFailure(reopen.unavailable, PROJECT_HANDOFF.text.unavailable)
    }
    let resumed
    try { resumed = await resumeSession(projectId, sessionId) } catch (error) {
      const code = error?.name === PROJECT_HANDOFF.error.logMissing ? reopen.logMissing : reopen.resumeFailed
      throw handoffFailure(code, PROJECT_HANDOFF.text.reopenResumeFailed)
    }
    try {
      const events = await eventsOf(resumed)
      if (resumed?.id !== sessionId || credentialPresence(events, projectId) !== 'present') {
        throw new Error(PROJECT_HANDOFF.text.reopenResumeFailed)
      }
    } catch {
      await disposeOwned(sessionId)
      throw handoffFailure(reopen.resumeFailed, PROJECT_HANDOFF.text.reopenResumeFailed)
    }
    return { ok: true, projectId, sessionId }
  }

  /** The Session's events, from its live Agent or else its stored log: reading starts, resumes and unarchives nothing. */
  async function readLog(sessionId) {
    const live = liveOf(sessionId)
    return live === undefined ? (await storedEvidence(sessionId)).events ?? [] : eventsOf(live)
  }

  return Object.freeze({ reserve, ensure, resumeForProject, checkReopen, resumeReopen, readLog })
}
