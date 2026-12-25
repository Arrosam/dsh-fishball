/**
 * The board's Project-session capability (`fishballInstance.projectSessions`, PS1): an additive
 * apiVersion 2 member, board-producer only like taskSessions and boardQueue. The composition
 * (P4 main wiring) builds the Project handoff over the project-session factory, the wake queue
 * and the coordinator-message guard; no other plugin may call this member.
 *
 * Methods (contracts PROJECT_SESSIONS): reserve/ensure delegate to the reentrant fail-closed
 * handoff; standing/archived read the committed 1:1 binding and DSH's archivedSessionIds;
 * archive/unarchive act only on verified bound non-Default Project sessions through DSH's native
 * registry calls, including one whose start failed after binding (it need not run a brief first);
 * message delegates to project-message.js's guarded queue write; conversation reads the visible
 * conversation from the Session's log (direct-reply.js visibleMessages).
 */
import { randomUUID } from 'node:crypto'
import { WAKE_ORIGIN, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { PROJECT_REFUSAL, PROJECT_SESSION, PROJECT_SESSIONS } from '../../contracts/constants.js'
import { boardCallerOf } from '../wake-queue/board.js'
import { NOTICES, observeProducers } from '../wake-queue/notices.js'
import { digest, projectTarget, wakeRefusal } from '../wake-queue/store.js'
import { visibleMessages } from './direct-reply.js'
import { PROJECT_RECORD, createProjectMessage, projectRecordOf, projectSessionAvailable, projectStartFailed, projectStartFailedBound } from './project-message.js'

export const PROJECT_SESSIONS_MEMBER = Object.freeze({
  services: Object.freeze({ workspaceRegistry: 'workspaceRegistry', archivedSessions: 'archivedSessionIds' }),
  registryArchive: 'archiveSession',
  registryUnarchive: 'unarchiveSession',
  /** DSH's native forced archive also stops the Project session's current activity; no custom hook. */
  archiveOptions: Object.freeze({ stopActivity: true }),
  /** DSH's name for archiving a session neither live nor stored: a log is first written at the session's first event. */
  unknownSession: 'WorkspaceUnknownSessionError',
  archiveError: Object.freeze({ unavailable: 'archive-unavailable', failed: 'archive-failed', unverified: 'archive-unverified' }),
  /** Per-transition queue key prefixes: each real archived -> unarchived transition queues once under a fresh cycle id. */
  instructionPrefix: 'fb_project_unarchive_',
  noticePrefix: 'fb_project_unarchived_notice_',
  /** The non-waking notice a resumed Project session gets when no owner instruction was given (design §6.2). */
  unarchivedText: 'Project unarchived',
  /** Queue source for core's Project-lane unarchive instruction/notice occurrences. */
  source: 'fishball-core-project-sessions',
  queueUnavailable: 'queue-unavailable',
  instructionFailed: 'a project unarchive input could not be queued (%s)',
})

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value !== ''
const nonBlank = (value) => typeof value === 'string' && value.trim() !== ''
const getterOf = (value) => (typeof value === 'function' ? value : () => value)
const DEFAULT_PROJECT = PROJECT_SESSION.defaultProjectId

/**
 * @param {object} ctx - core main's row context (caller tracing, registry/agents services).
 * @param {object} options
 * @param {object} options.handoff - project-handoff.js (reserve/ensure/resumeReopen).
 * @param {() => object|undefined} options.port - held board port getter.
 * @param {() => string|undefined} options.mainSessionId - main's current session id getter.
 * @param {{enqueue: Function}} [options.queue] - wake queue for coordinator messages.
 * @param {(sessionId: string) => boolean} [options.archived] - DSH archived-session check.
 * @param {{message: Function}} [options.messenger] - project-message.js instance (default built here).
 * @param {{warn: Function}} [options.logger]
 */
export function createProjectSessionsMember(ctx, { handoff, port, mainSessionId, queue, archived, messenger, logger } = {}) {
  observeProducers(ctx)
  const heldPort = getterOf(port)
  const services = PROJECT_SESSIONS_MEMBER.services
  function registryArchived() {
    try {
      const registry = ctx.get(services.workspaceRegistry)
      const list = registry?.[services.archivedSessions]
      return Array.isArray(list) ? list : undefined
    } catch { return undefined }
  }
  const readArchived = typeof archived === 'function'
    ? archived
    : (sessionId) => { const list = registryArchived(); return list !== undefined && list.includes(sessionId) }
  const messageApi = messenger !== undefined
    ? (typeof messenger === 'function' ? { message: messenger } : messenger)
    : createProjectMessage({ port: heldPort, mainSessionId, queue, archived: readArchived })
  const failure = (code, projectId, extra) => Object.freeze({ ok: false, code, projectId, ...(extra ?? {}) })

  function validateRequest(request, { instruction = false } = {}) {
    const projectId = typeof request?.projectId === 'string' ? request.projectId : ''
    if (!nonBlank(projectId)) return { failure: failure(PROJECT_REFUSAL.invalidInput, projectId) }
    if (projectId === DEFAULT_PROJECT) return { failure: failure(PROJECT_REFUSAL.defaultProject, projectId) }
    const ids = request?.projectSessionIds
    if (!Array.isArray(ids) || !ids.every(nonBlank)) return { failure: failure(PROJECT_REFUSAL.invalidInput, projectId) }
    if (instruction && request.instruction !== undefined && typeof request.instruction !== 'string') {
      return { failure: failure(PROJECT_REFUSAL.invalidInput, projectId, { field: 'instruction' }) }
    }
    return { projectId, ids: [...new Set(ids)] }
  }

  /** Read the primary Project's committed binding; unknown/unavailable/unusable are typed refusals. */
  function primaryBinding(projectId) {
    const held = heldPort()
    if (!plain(held)) return { failure: failure(PROJECT_REFUSAL.projectSessionUnavailable, projectId) }
    if (typeof held.projectIdForSession !== 'function' && typeof held.projectHandoffState !== 'function'
      && typeof held.projectStanding !== 'function' && typeof held.projectSessionIdFor !== 'function') {
      return { failure: failure(PROJECT_REFUSAL.projectSessionUnavailable, projectId) }
    }
    const found = projectRecordOf(held, projectId)
    if (found.state === PROJECT_RECORD.state.unknown) return { failure: failure(PROJECT_REFUSAL.projectNotFound, projectId) }
    if (found.state !== PROJECT_RECORD.state.ok) return { failure: failure(PROJECT_REFUSAL.projectSessionUnavailable, projectId) }
    const record = found.record
    if (!projectSessionAvailable(record) && !projectStartFailedBound(record)) return { failure: failure(PROJECT_REFUSAL.projectSessionUnavailable, projectId) }
    if (typeof held.projectIdForSession === 'function') {
      let bound
      try { bound = held.projectIdForSession(record.sessionId) } catch { return { failure: failure(PROJECT_REFUSAL.projectSessionUnavailable, projectId) } }
      if (bound !== projectId) return { failure: failure(PROJECT_REFUSAL.projectSessionUnavailable, projectId) }
    }
    return { held, record }
  }

  /** Only sessions the board binds to a non-Default Project (or whose Project prefix proves it) are ever acted on. */
  function boundProjectSessions(held, ids) {
    return ids.filter((sessionId) => {
      if (!sessionId.startsWith(PROJECT_SESSION.sessionPrefix)) return false
      if (typeof held?.projectIdForSession === 'function') {
        let owner
        try { owner = held.projectIdForSession(sessionId) } catch { return false }
        return nonBlank(owner) && owner !== DEFAULT_PROJECT
      }
      return true
    })
  }

  /** Whether a failed start left this Project session unknown to DSH, so there is nothing to suspend. */
  function lostFailedStart(held, sessionId, error) {
    if (error?.name !== PROJECT_SESSIONS_MEMBER.unknownSession || typeof held.projectIdForSession !== 'function') return false
    let projectId
    try { projectId = held.projectIdForSession(sessionId) } catch { return false }
    const found = projectRecordOf(held, projectId)
    return found.state === PROJECT_RECORD.state.ok && projectStartFailed(found.record)
  }

  function registryOf() {
    try { return ctx.get(services.workspaceRegistry) } catch { return undefined }
  }

  /** Whether DSH runs an Agent of this session now. */
  function liveNow(sessionId) {
    try { return ctx.get(PROJECT_SESSION.services.agents)?.get?.(sessionId) !== undefined } catch { return false }
  }

  /** Error code of a handoff refusal, or the resume-failed fallback. */
  const reopenCodeOf = (error) => (typeof error?.code === 'string' && error.code !== ''
    ? error.code : PROJECT_SESSION.reopenError.resumeFailed)

  /** L07/L08 discipline: best-effort restore of previously archived Project sessions after a failed reopen. */
  async function restoreArchived(registry, ids) {
    if (typeof registry?.[PROJECT_SESSIONS_MEMBER.registryArchive] !== 'function') return
    for (const sessionId of ids) {
      try { await registry[PROJECT_SESSIONS_MEMBER.registryArchive](sessionId, PROJECT_SESSIONS_MEMBER.archiveOptions) }
      catch { /* keep the original refusal */ }
    }
  }

  /**
   * Durable Project-lane delivery through the wake queue, not live.followup: the resumed Project session may not
   * be live yet, and a queue record survives until the lane can hand it over. Its delivery stamp names this
   * Project with no task so the Project lane's standing accepts it. Best effort: a failed queue write is logged
   * and never turns a successful resume into an unarchive failure.
   */
  async function queueProjectRecord(projectId, sessionId, { key, wake, summary }) {
    if (typeof queue?.enqueue !== 'function') {
      logger?.warn(PROJECT_SESSIONS_MEMBER.instructionFailed, PROJECT_SESSIONS_MEMBER.queueUnavailable)
      return
    }
    let target
    try { target = projectTarget(sessionId) } catch (error) {
      logger?.warn(PROJECT_SESSIONS_MEMBER.instructionFailed, error?.code ?? error?.name ?? typeof error)
      return
    }
    try {
      await queue.enqueue({
        origin: WAKE_ORIGIN.plugin,
        target,
        source: PROJECT_SESSIONS_MEMBER.source,
        key,
        wake,
        summary,
        payloadRef: { projectId },
        delivery: { projectId, taskId: null },
      })
    } catch (error) {
      logger?.warn(PROJECT_SESSIONS_MEMBER.instructionFailed, error?.code ?? error?.name ?? typeof error)
    }
  }

  /**
   * A nonblank owner instruction is one waking Project-lane occurrence with the exact instruction text; without
   * one (absent or blank), the resumed Project session gets one non-waking 'Project unarchived' context notice
   * that rides its next natural step. `cycle` is a fresh per archived -> unarchived transition identity, so a
   * later archive/unarchive cycle queues its input again while retries of one transition never duplicate it.
   */
  function deliverUnarchiveInput(projectId, sessionId, instruction, cycle) {
    if (nonBlank(instruction)) {
      return queueProjectRecord(projectId, sessionId, {
        key: PROJECT_SESSIONS_MEMBER.instructionPrefix + digest(JSON.stringify([projectId, sessionId, instruction, cycle])),
        wake: true,
        summary: instruction,
      })
    }
    return queueProjectRecord(projectId, sessionId, {
      key: PROJECT_SESSIONS_MEMBER.noticePrefix + digest(JSON.stringify([projectId, sessionId, cycle])),
      wake: false,
      summary: PROJECT_SESSIONS_MEMBER.unarchivedText,
    })
  }

  /** One Project's unarchive transitions run in order so a double request sees the first's archive transition. */
  const unarchiving = new Map()
  function serializeUnarchive(projectId, work) {
    const previous = unarchiving.get(projectId) ?? Promise.resolve()
    const run = previous.catch(() => undefined).then(work)
    const tracked = run.catch(() => undefined).finally(() => { if (unarchiving.get(projectId) === tracked) unarchiving.delete(projectId) })
    unarchiving.set(projectId, tracked)
    return run
  }

  const member = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    /** Deterministic reserved Project Session id; pure, creates nothing. */
    reserve(request) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.reserve)
      return handoff.reserve({ requestId: request?.requestId, position: request?.position })
    },
    /** Reentrant fail-closed creation/verification/bind/brief under the committed reserved id. */
    async ensure(request) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.ensure)
      return handoff.ensure({
        projectId: request?.projectId, sessionId: request?.sessionId, requestId: request?.requestId,
        position: request?.position, brief: request?.brief,
      })
    },
    /**
     * Archive the verified bound Project sessions of the given non-Default Project subtree. With `skipLost` (a Project
     * deletion) a failed start's session DSH does not know is left out: otherwise that Project could never be deleted.
     */
    async archive(request) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.archive)
      const checked = validateRequest(request)
      if (checked.failure) return checked.failure
      const { projectId, ids } = checked
      const primary = primaryBinding(projectId)
      if (primary.failure) return primary.failure
      const registry = registryOf()
      if (typeof registry?.[PROJECT_SESSIONS_MEMBER.registryArchive] !== 'function') {
        return failure(PROJECT_SESSIONS_MEMBER.archiveError.unavailable, projectId)
      }
      const sessions = []
      for (const sessionId of boundProjectSessions(primary.held, ids)) {
        try {
          await registry[PROJECT_SESSIONS_MEMBER.registryArchive](sessionId, PROJECT_SESSIONS_MEMBER.archiveOptions)
          sessions.push(sessionId)
        } catch (error) {
          if (request.skipLost === true && lostFailedStart(primary.held, sessionId, error)) continue
          return failure(PROJECT_SESSIONS_MEMBER.archiveError.failed, projectId)
        }
      }
      if (sessions.length > 0) {
        const archivedNow = registryArchived()
        if (!Array.isArray(archivedNow) || !sessions.every((sessionId) => archivedNow.includes(sessionId))) {
          return failure(PROJECT_SESSIONS_MEMBER.archiveError.unverified, projectId)
        }
      }
      return Object.freeze({ ok: true, projectId, sessions: Object.freeze(sessions) })
    },
    /**
     * Unarchive those sessions, then resume the current Project's original session under its id. A failed start has
     * nothing to resume: it only stops being archived and waits for Retry start, which verifies its log.
     */
    async unarchive(request) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.unarchive)
      const checked = validateRequest(request, { instruction: true })
      if (checked.failure) return checked.failure
      const { projectId, ids } = checked
      const primary = primaryBinding(projectId)
      if (primary.failure) return primary.failure
      return serializeUnarchive(projectId, async () => {
        const sessions = boundProjectSessions(primary.held, ids)
        const registry = registryOf()
        if (typeof registry?.[PROJECT_SESSIONS_MEMBER.registryUnarchive] !== 'function') {
          return failure(PROJECT_SESSIONS_MEMBER.archiveError.unavailable, projectId)
        }
        const resumes = projectSessionAvailable(primary.record)
        if (resumes) {
          if (typeof handoff?.checkReopen !== 'function' || typeof handoff?.resumeReopen !== 'function') {
            return failure(PROJECT_SESSION.reopenError.unavailable, projectId)
          }
          // Fail closed on the stored log/credential BEFORE any archive state changes (P1 checkReopen).
          try { await handoff.checkReopen({ projectId, sessionId: primary.record.sessionId }) }
          catch (error) { return failure(reopenCodeOf(error), projectId) }
        }
        const before = registryArchived()
        if (!Array.isArray(before)) return failure(PROJECT_SESSIONS_MEMBER.archiveError.failed, projectId)
        const wasArchived = sessions.filter((sessionId) => before.includes(sessionId))
        const transition = before.includes(primary.record.sessionId)
        const unarchived = []
        for (const sessionId of sessions) {
          try {
            await registry[PROJECT_SESSIONS_MEMBER.registryUnarchive](sessionId)
            unarchived.push(sessionId)
          } catch {
            await restoreArchived(registry, unarchived.filter((id) => wasArchived.includes(id)))
            return failure(PROJECT_SESSIONS_MEMBER.archiveError.failed, projectId)
          }
        }
        const after = registryArchived()
        if (!Array.isArray(after) || sessions.some((sessionId) => after.includes(sessionId))) {
          await restoreArchived(registry, unarchived.filter((id) => wasArchived.includes(id)))
          return failure(PROJECT_SESSIONS_MEMBER.archiveError.failed, projectId)
        }
        let resumeCode
        // Resuming disposes a live Agent, which ends its turn: asked again of a Project that is already back, this
        // leaves the Agent alone.
        if (resumes && (transition || !liveNow(primary.record.sessionId))) {
          try { await handoff.resumeReopen({ projectId, sessionId: primary.record.sessionId }) }
          catch (error) { resumeCode = reopenCodeOf(error) }
        }
        if (resumeCode !== undefined) {
          // L07/L08 discipline: a failed explicit resume must not leave an archive lifted with no live session.
          await restoreArchived(registry, wasArchived)
          return failure(resumeCode, projectId)
        }
        // Only a real archived -> unarchived transition queues input; a retry of an already unarchived Project
        // sends nothing new, while a later archive cycle gets a fresh occurrence identity.
        if (transition) {
          await deliverUnarchiveInput(projectId, primary.record.sessionId, request.instruction, randomUUID())
        }
        return Object.freeze({ ok: true, projectId, sessions: Object.freeze(sessions) })
      })
    },
    /** Read-only Project session standing for the board (null for unknown or Default). */
    standing(projectId) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.standing)
      if (!nonBlank(projectId)) throw wakeRefusal(WAKE_REFUSAL.invalid)
      if (projectId === DEFAULT_PROJECT) return null
      const held = heldPort()
      const found = projectRecordOf(held, projectId)
      if (found.state !== PROJECT_RECORD.state.ok) return null
      const { record } = found
      if (text(record.sessionId) && typeof held?.projectIdForSession === 'function') {
        let bound
        try { bound = held.projectIdForSession(record.sessionId) } catch { return null }
        if (bound !== projectId) return null
      }
      return Object.freeze({
        projectId, projectSessionId: record.sessionId, status: record.status, handoff: record.handoff,
      })
    },
    /** Whether DSH's archive list names this Project's bound Project session. */
    archived(projectId) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.archived)
      if (!nonBlank(projectId)) throw wakeRefusal(WAKE_REFUSAL.invalid)
      if (projectId === DEFAULT_PROJECT) return false
      const found = projectRecordOf(heldPort(), projectId)
      if (found.state !== PROJECT_RECORD.state.ok || !text(found.record.sessionId)) return false
      try { return readArchived(found.record.sessionId) === true } catch { return false }
    },
    /** Main's guarded coordinator message to a non-Default Project session (no board write). */
    async message(request) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.message)
      if (typeof messageApi?.message !== 'function') return Object.freeze({ ok: false, code: PROJECT_REFUSAL.projectSessionUnavailable })
      return messageApi.message(request)
    },
    /** The visible conversation of a Project's session, or of main for Default; none for a Project without a session. */
    async conversation(projectId) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.conversation)
      const sessionId = projectId === DEFAULT_PROJECT ? getterOf(mainSessionId)() : projectRecordOf(heldPort(), projectId).record?.sessionId
      return text(sessionId) ? visibleMessages(await handoff.readLog(sessionId)) : []
    },
  })
  return member
}
