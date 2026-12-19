/**
 * The board's Project-session capability (`fishballInstance.projectSessions`, PS1): an additive
 * apiVersion 2 member, board-producer only like taskSessions and boardQueue. The composition
 * (P4 main wiring) builds the Project handoff over the project-session factory, the wake queue
 * and the coordinator-message guard; no other plugin may call this member.
 *
 * Methods (contracts PROJECT_SESSIONS): reserve/ensure delegate to the reentrant fail-closed
 * handoff; standing/archived read the committed 1:1 binding and DSH's archivedSessionIds;
 * archive/unarchive act only on verified bound non-Default Project sessions through DSH's native
 * registry calls; message delegates to project-message.js's guarded queue write.
 */
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { PROJECT_REFUSAL, PROJECT_SESSION, PROJECT_SESSIONS } from '../../contracts/constants.js'
import { HOST } from '../events/constants.js'
import { boardCallerOf } from '../wake-queue/board.js'
import { NOTICES, observeProducers } from '../wake-queue/notices.js'
import { digest, wakeRefusal } from '../wake-queue/store.js'
import { PROJECT_RECORD, createProjectMessage, projectRecordOf, projectSessionAvailable } from './project-message.js'

export const PROJECT_SESSIONS_MEMBER = Object.freeze({
  services: Object.freeze({ workspaceRegistry: 'workspaceRegistry', archivedSessions: 'archivedSessionIds', agents: 'agents' }),
  registryArchive: 'archiveSession',
  registryUnarchive: 'unarchiveSession',
  /** DSH's native forced archive also stops the Project session's current activity; no custom hook. */
  archiveOptions: Object.freeze({ stopActivity: true }),
  archiveError: Object.freeze({ unavailable: 'archive-unavailable', failed: 'archive-failed', unverified: 'archive-unverified' }),
  instructionPrefix: 'fb_project_unarchive_',
  textBlock: 'text',
  instructionFailed: 'a project unarchive instruction could not be delivered (%s)',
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
    if (!projectSessionAvailable(record)) return { failure: failure(PROJECT_REFUSAL.projectSessionUnavailable, projectId) }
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

  function registryOf() {
    try { return ctx.get(services.workspaceRegistry) } catch { return undefined }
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

  /** Optional owner instruction reaches the resumed Project session as one owner message on its next turn. */
  function deliverInstruction(projectId, sessionId, instruction) {
    if (!nonBlank(instruction)) return
    let agents
    try { agents = ctx.get(services.agents) } catch { return }
    const live = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
    if (live === undefined || typeof live.followup !== 'function') return
    try {
      const id = PROJECT_SESSIONS_MEMBER.instructionPrefix + digest(JSON.stringify([projectId, sessionId, instruction]))
      const message = freezeMessage({
        id, role: 'user', content: [{ type: PROJECT_SESSIONS_MEMBER.textBlock, text: instruction }],
        source: { kind: HOST.userSource },
      })
      live.followup(message)
    } catch (error) {
      logger?.warn(PROJECT_SESSIONS_MEMBER.instructionFailed, error?.code ?? error?.name ?? typeof error)
    }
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
    /** Archive the verified bound Project sessions of the given non-Default Project subtree. */
    async archive(request) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.archive)
      const checked = validateRequest(request)
      if (checked.failure) return checked.failure
      const { projectId, ids } = checked
      const primary = primaryBinding(projectId)
      if (primary.failure) return primary.failure
      const sessions = boundProjectSessions(primary.held, ids)
      const registry = registryOf()
      if (typeof registry?.[PROJECT_SESSIONS_MEMBER.registryArchive] !== 'function') {
        return failure(PROJECT_SESSIONS_MEMBER.archiveError.unavailable, projectId)
      }
      for (const sessionId of sessions) {
        try { await registry[PROJECT_SESSIONS_MEMBER.registryArchive](sessionId, PROJECT_SESSIONS_MEMBER.archiveOptions) }
        catch { return failure(PROJECT_SESSIONS_MEMBER.archiveError.failed, projectId) }
      }
      if (sessions.length > 0) {
        const archivedNow = registryArchived()
        if (!Array.isArray(archivedNow) || !sessions.every((sessionId) => archivedNow.includes(sessionId))) {
          return failure(PROJECT_SESSIONS_MEMBER.archiveError.unverified, projectId)
        }
      }
      return Object.freeze({ ok: true, projectId, sessions: Object.freeze(sessions) })
    },
    /** Unarchive those sessions, then resume the current Project's original session under its id. */
    async unarchive(request) {
      boardCallerOf(ctx, member, this, PROJECT_SESSIONS.unarchive)
      const checked = validateRequest(request, { instruction: true })
      if (checked.failure) return checked.failure
      const { projectId, ids } = checked
      const primary = primaryBinding(projectId)
      if (primary.failure) return primary.failure
      const sessions = boundProjectSessions(primary.held, ids)
      const registry = registryOf()
      if (typeof registry?.[PROJECT_SESSIONS_MEMBER.registryUnarchive] !== 'function') {
        return failure(PROJECT_SESSIONS_MEMBER.archiveError.unavailable, projectId)
      }
      if (typeof handoff?.checkReopen !== 'function' || typeof handoff?.resumeReopen !== 'function') {
        return failure(PROJECT_SESSION.reopenError.unavailable, projectId)
      }
      // Fail closed on the stored log/credential BEFORE any archive state changes (P1 checkReopen).
      try { await handoff.checkReopen({ projectId, sessionId: primary.record.sessionId }) }
      catch (error) { return failure(reopenCodeOf(error), projectId) }
      const before = registryArchived()
      if (!Array.isArray(before)) return failure(PROJECT_SESSIONS_MEMBER.archiveError.failed, projectId)
      const wasArchived = sessions.filter((sessionId) => before.includes(sessionId))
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
      try { await handoff.resumeReopen({ projectId, sessionId: primary.record.sessionId }) }
      catch (error) { resumeCode = reopenCodeOf(error) }
      if (resumeCode !== undefined) {
        // L07/L08 discipline: a failed explicit resume must not leave an archive lifted with no live session.
        await restoreArchived(registry, wasArchived)
        return failure(resumeCode, projectId)
      }
      if (typeof request.instruction === 'string') {
        deliverInstruction(projectId, primary.record.sessionId, request.instruction)
      }
      return Object.freeze({ ok: true, projectId, sessions: Object.freeze(sessions) })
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
  })
  return member
}
