/**
 * Main's guarded coordinator message to a non-Default Project session (PS1 design §3.2, Q4).
 *
 * The guard reads the committed Project record from the held board port before any write:
 * Default Project is refused `default-project` (main manages Default directly), unknown
 * `project-not-found`, no usable bound session `project-session-unavailable`, and an archived
 * Project session `project-archived`. The message is then one durable occurrence on that
 * Project's wake lane with origin `project-message`, record key = the caller's message id and
 * exact text; the queue delivers it as one raw user message with source
 * `{kind:'fishball-project-message', projectId, fromSessionId}` under a deterministic id derived
 * from that caller message id. Same caller id + same text is idempotent; same id + another text
 * is refused. It is never owner input and never reportable (owner-input.js / direct-reply.js).
 * The call commits no board change and returns once the queue write is durable.
 */
import { WAKE_ORIGIN, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { PROJECT_MESSAGE, PROJECT_SESSION } from '../../contracts/constants.js'
import { projectTarget, digest } from '../wake-queue/store.js'
import { isProjectId } from './roles.js'

export const PROJECT_RECORD = Object.freeze({
  state: Object.freeze({ ok: 'ok', unknown: 'unknown', unavailable: 'unavailable' }),
  /** Handoff states that mean the Project session is bound and its brief is queued or admitted. */
  delivered: Object.freeze([
    PROJECT_SESSION.handoff.queued, PROJECT_SESSION.handoff.admitted,
  ]),
})

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value !== ''
const STATUSES = Object.freeze(Object.values(PROJECT_SESSION.status))
const HANDOFF_STATES = Object.freeze(Object.values(PROJECT_SESSION.handoff))
const unavailable = () => Object.freeze({ state: PROJECT_RECORD.state.unavailable })
const unknown = () => Object.freeze({ state: PROJECT_RECORD.state.unknown })

/** Normalize a ProjectStanding-shaped answer as the handoff record shape projectHandoffState uses. */
function standingRecord(projectId, standing) {
  if (standing === null || standing === undefined) return null
  if (!plain(standing)) return undefined
  return {
    projectId: standing.projectId ?? projectId,
    sessionId: standing.projectSessionId !== undefined ? standing.projectSessionId : standing.sessionId,
    status: standing.status,
    handoff: standing.handoff,
  }
}

/**
 * Read and structurally validate one Project's committed binding from the held board port.
 * Prefers `projectHandoffState`, then `projectStanding`, then `projectSessionIdFor`; absent,
 * throwing or malformed answers are `unavailable` (fail closed), null/undefined is `unknown`.
 * The normalized record carries `{projectId, sessionId, status, handoff, bound, messageId}`.
 * @param {object|undefined} held - the board port held now.
 * @param {string} projectId
 * @returns {{state:'ok', record: object}|{state:'unknown'}|{state:'unavailable'}}
 */
export function projectRecordOf(held, projectId) {
  if (!isProjectId(projectId)) return unknown()
  if (!plain(held)) return unavailable()
  let raw
  try {
    if (typeof held.projectHandoffState === 'function') {
      raw = held.projectHandoffState(projectId)
      if ((raw === null || raw === undefined) && typeof held.projectStanding === 'function') {
        const standing = held.projectStanding(projectId)
        if (standing !== null && standing !== undefined && !plain(standing)) return unavailable()
        raw = standingRecord(projectId, standing)
      }
    } else if (typeof held.projectStanding === 'function') {
      const standing = held.projectStanding(projectId)
      if (standing !== null && standing !== undefined && !plain(standing)) return unavailable()
      raw = standingRecord(projectId, standing)
    } else if (typeof held.projectSessionIdFor === 'function') {
      const sessionId = held.projectSessionIdFor(projectId)
      if (sessionId === null || sessionId === undefined) return unknown()
      if (!text(sessionId)) return unavailable()
      raw = { projectId, sessionId, status: PROJECT_SESSION.status.active, handoff: null }
    } else return unavailable()
  } catch { return unavailable() }
  if (raw === null || raw === undefined) return unknown()
  if (!plain(raw)) return unavailable()
  if (raw.projectId !== undefined && raw.projectId !== projectId) return unavailable()
  if (!Object.hasOwn(raw, 'sessionId') && !Object.hasOwn(raw, 'projectSessionId')) return unavailable()
  const sessionId = raw.sessionId !== undefined ? raw.sessionId : raw.projectSessionId
  if (!(sessionId === undefined || sessionId === null || text(sessionId))) return unavailable()
  if (!STATUSES.includes(raw.status)) return unavailable()
  let handoff = null
  if (raw.handoff !== undefined && raw.handoff !== null) {
    if (!plain(raw.handoff) || !HANDOFF_STATES.includes(raw.handoff.state)) return unavailable()
    if (raw.handoff.requestId !== undefined && typeof raw.handoff.requestId !== 'string') return unavailable()
    if (raw.handoff.lastError !== undefined && typeof raw.handoff.lastError !== 'string') return unavailable()
    handoff = Object.freeze({
      ...(raw.handoff.requestId !== undefined ? { requestId: raw.handoff.requestId } : {}),
      state: raw.handoff.state,
      ...(raw.handoff.lastError !== undefined ? { lastError: raw.handoff.lastError } : {}),
    })
  }
  if (raw.bound !== undefined && typeof raw.bound !== 'boolean') return unavailable()
  const messageId = raw.messageId !== undefined ? raw.messageId : raw.brief?.messageId
  if (messageId !== undefined && !text(messageId)) return unavailable()
  return Object.freeze({
    state: PROJECT_RECORD.state.ok,
    record: Object.freeze({
      projectId, sessionId: sessionId ?? null, status: raw.status, handoff,
      bound: raw.bound === true, ...(messageId !== undefined ? { messageId } : {}),
    }),
  })
}

/** Whether a normalized Project record has the usable bound active session the message guard needs. */
export function projectSessionAvailable(record) {
  return record !== null && record !== undefined && text(record.sessionId)
    && record.status === PROJECT_SESSION.status.active
    && record.handoff !== null && PROJECT_RECORD.delivered.includes(record.handoff.state)
}

/** Whether a normalized Project record's start is recorded as failed. */
export const projectStartFailed = (record) => record.status === PROJECT_SESSION.status.startFailed

/** Whether that failed start had already bound its session: archivable without a successful start first. */
export function projectStartFailedBound(record) {
  const state = record.handoff?.state
  return projectStartFailed(record) && text(record.sessionId)
    && (state === PROJECT_SESSION.handoff.bound || PROJECT_RECORD.delivered.includes(state))
}

const getterOf = (value) => (typeof value === 'function' ? value : () => value)

/**
 * @param {object} options
 * @param {() => object|undefined} [options.port] - held board port getter.
 * @param {() => string|undefined} [options.mainSessionId] - main's current session id, read at call time.
 * @param {{enqueue(events: object|object[]): Promise<void>}} [options.queue] - core's wake queue.
 * @param {(sessionId: string) => boolean} [options.archived] - DSH's archived-session check.
 * @returns {Readonly<{message(request: object): Promise<object>}>}
 */
export function createProjectMessage({ port, mainSessionId, queue, archived = () => false } = {}) {
  const heldPort = getterOf(port)
  const mainSession = getterOf(mainSessionId)
  const isArchived = typeof archived === 'function' ? archived : () => false
  const refuse = (code, extra) => Object.freeze({ ok: false, code, ...extra })
  async function message(request) {
    if (!plain(request)) return refuse(PROJECT_MESSAGE.refusal.invalidInput)
    const projectId = request.projectId
    if (!isProjectId(projectId)) return refuse(PROJECT_MESSAGE.refusal.invalidInput, { field: 'projectId' })
    const textValue = request.text
    if (typeof textValue !== 'string' || textValue.trim() === '') {
      return refuse(PROJECT_MESSAGE.refusal.invalidInput, { field: 'text' })
    }
    if (request.messageId !== undefined && (typeof request.messageId !== 'string' || request.messageId.trim() === '')) {
      return refuse(PROJECT_MESSAGE.refusal.invalidInput, { field: 'messageId' })
    }
    if (projectId === PROJECT_SESSION.defaultProjectId) return refuse(PROJECT_MESSAGE.refusal.defaultProject)
    const held = heldPort()
    if (!plain(held)) return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable)
    const found = projectRecordOf(held, projectId)
    if (found.state === PROJECT_RECORD.state.unknown) return refuse(PROJECT_MESSAGE.refusal.projectNotFound)
    if (found.state !== PROJECT_RECORD.state.ok) return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable)
    const record = found.record
    if (!projectSessionAvailable(record)) return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable)
    if (typeof held.projectIdForSession === 'function') {
      let boundProject
      try { boundProject = held.projectIdForSession(record.sessionId) } catch { return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable) }
      if (boundProject !== projectId) return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable)
    }
    let archivedNow
    try { archivedNow = isArchived(record.sessionId) === true } catch { return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable) }
    if (archivedNow) return refuse(PROJECT_MESSAGE.refusal.projectArchived)
    let fromSessionId
    try { fromSessionId = mainSession() } catch { fromSessionId = undefined }
    if (!text(fromSessionId)) return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable)
    if (typeof queue?.enqueue !== 'function') return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable)
    // Caller's message id pins the deterministic occurrence and delivered message id. Without one
    // (older caller), the exact sender/project/text triple is the deterministic fallback.
    const callerMessageId = request.messageId ?? digest(JSON.stringify([fromSessionId, projectId, textValue]))
    let target
    try { target = projectTarget(record.sessionId) } catch { return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable) }
    try {
      await queue.enqueue({
        origin: WAKE_ORIGIN.projectMessage, target, source: PROJECT_MESSAGE.sourceKind,
        key: callerMessageId, wake: true, summary: textValue,
        payloadRef: { projectId, fromSessionId },
        delivery: { projectId, taskId: null },
      })
    } catch (error) {
      if (error?.code === WAKE_REFUSAL.invalid || error?.code === WAKE_REFUSAL.conflict) {
        return refuse(PROJECT_MESSAGE.refusal.invalidInput, { field: error.code === WAKE_REFUSAL.conflict ? 'messageId' : undefined })
      }
      if (error?.code === WAKE_REFUSAL.unavailable || error?.code === WAKE_REFUSAL.closed) {
        return refuse(PROJECT_MESSAGE.refusal.projectSessionUnavailable)
      }
      throw error
    }
    return Object.freeze({ ok: true, projectId, sessionId: record.sessionId, state: PROJECT_MESSAGE.state.queued })
  }
  return Object.freeze({ message })
}
