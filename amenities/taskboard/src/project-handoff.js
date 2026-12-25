/**
 * PS1 Project handoff, brief and live session view helpers (docs/design/project-session).
 *
 * A Project's handoff and its one immutable brief live in a single Project record (no separate journal):
 * projectSessionId is reserved deterministically before the Session exists, projectSessionStatus moves
 * starting -> active only once the brief is queued (or verified admitted) and records start-failed on a
 * failed start/handoff, and projectHandoff is the single {requestId,state,lastError?} record. An explicit start,
 * or restart recovery of an interrupted one, re-runs core's reentrant ensure under the same reserved id and stored
 * brief; recovery never retries a recorded failure (owner, 2026-12-22). Core verifies the actual Session
 * store/history and fails closed on a lost/foreign log, so the board never creates a second Session or resends
 * the brief.
 *
 * Archived state is never stored on a Project: it is read from core/DSH archivedSessionIds on use. Running
 * state is likewise live (the Project's live Agent), never stored.
 */
import { PROJECT } from './constants/projects.js'
import { invalid, isRecord, nonblank } from './input.js'

const SESSION = PROJECT.session
const BRIEF = PROJECT.brief
const DEFAULT_PROJECT = PROJECT.defaultId
const HANDOFF_STATES = Object.freeze(Object.values(SESSION.handoff))
const SESSION_STATUSES = Object.freeze(Object.values(SESSION.status))

/**
 * The runtime lookups bound by the row's route registration from its Cordis context: core fishballInstance,
 * DSH's live agents service and the workspace registry's archivedSessionIds. A unit test or a directly
 * constructed service can bind its own; an absent service just reads as "no live/archived state".
 */
const NO_RUNTIME = Object.freeze({ core: () => undefined, agents: () => undefined, archivedIds: () => undefined })
let runtime = NO_RUNTIME

export function bindProjectRuntime(binding = {}) {
  runtime = Object.freeze({
    core: typeof binding.core === 'function' ? binding.core : NO_RUNTIME.core,
    agents: typeof binding.agents === 'function' ? binding.agents : NO_RUNTIME.agents,
    archivedIds: typeof binding.archivedIds === 'function' ? binding.archivedIds : NO_RUNTIME.archivedIds,
  })
}

export function projectCore() {
  try { return runtime.core() } catch { return undefined }
}
function projectAgents() {
  try { return runtime.agents() } catch { return undefined }
}
function archivedIds() {
  try { return runtime.archivedIds() } catch { return undefined }
}

/** The committed Project Session id a record owns; Default Project has no separate session. */
export function projectSessionIdOf(project) {
  return project && project.id !== DEFAULT_PROJECT ? (project.projectSessionId ?? null) : null
}

/**
 * The Project's bound Session id, or null when it has none yet (Default, legacy, or a reserved Session that
 * was never bound to a created Session). Archive and unarchive refuse one without it project-session-unavailable.
 */
export function boundProjectSessionId(project) {
  if (!project || project.id === DEFAULT_PROJECT) return null
  const sessionId = projectSessionIdOf(project)
  if (!nonblank(sessionId)) return null
  const state = project.projectHandoff?.state
  const bound = state === SESSION.handoff.bound || state === SESSION.handoff.queued || state === SESSION.handoff.admitted
  return bound || project.projectSessionStatus === SESSION.status.active ? sessionId : null
}

/** Whether DSH's archive holds this Session now; false while the archive cannot be read (projectArchiveKnown). */
export function isArchivedSession(sessionId) {
  const ids = archivedIds()
  return Array.isArray(ids) && ids.includes(sessionId)
}

/** Whether this Project's Project Session is archived now, read from core/DSH on use. */
export function projectSessionArchived(project) {
  const sessionId = projectSessionIdOf(project)
  if (!nonblank(sessionId)) return false
  const core = projectCore()
  try {
    const member = core?.['projectSessions']
    if (member !== null && member !== undefined && typeof member.archived === 'function') {
      const answer = member.archived(project.id)
      if (typeof answer === 'boolean') return answer
    }
  } catch { /* fall back to the registry set */ }
  return isArchivedSession(sessionId)
}

/**
 * Whether a tool of `own`'s session takes `project` for not there (the owner, 2026-12-25): it is archived, or one above it is. Seen from
 * `own`, only what is archived between the two counts: a sub-Project restored alone still works with itself and what is below it.
 */
export function isHidden(doc, project, own = DEFAULT_PROJECT, archived = projectSessionArchived) {
  for (let at = project; at !== undefined && at.id !== own; at = doc.projects.find(({ id }) => id === at.parent_project_id)) if (archived(at)) return true
  return false
}

/**
 * Whether DSH's archive can be read now. Until its registry is up projectSessionArchived answers false for every
 * Project, which reads as "not archived"; a caller that must not act on that guess asks here first.
 */
export const projectArchiveKnown = () => Array.isArray(archivedIds())

/** Whether this Project's live Agent is running now; never stored and false for sessionless Projects. */
export function projectSessionRunning(project) {
  const sessionId = projectSessionIdOf(project)
  if (!nonblank(sessionId)) return false
  const core = projectCore()
  try {
    const standing = core?.['projectSessions']?.standing?.(project.id)
    if (typeof standing?.running === 'boolean') return standing.running
  } catch { /* fall back to the agents service */ }
  return liveSessionRunning(sessionId, core)
}
/** Whether a task's own Session is in a turn now, read live and never stored. */
export const taskSessionRunning = (task) => nonblank(task.taskSessionId) && liveSessionRunning(task.taskSessionId, projectCore())
function liveSessionRunning(sessionId, core) {
  let agents = projectAgents()
  if ((agents === undefined || agents === null) && core && typeof core.agents?.get === 'function') agents = core.agents
  try {
    if (agents !== null && agents !== undefined && typeof agents.get === 'function') {
      const live = agents.get(sessionId)
      return live?.status === PROJECT.run.running || live?.running === true
    }
  } catch { /* an unreadable live state is not running */ }
  return false
}

/** Validate a built-in Project icon id (unknown or nonstring is invalid-input on icon). */
export function projectIconId(value, field = 'icon') {
  if (typeof value !== 'string' || !PROJECT.icons.includes(value)) invalid(field)
  return value
}

/** The Project's resolved icon: older records without one resolve to folder without a migration write. */
export const projectIconOf = (project) => project?.icon ?? PROJECT.defaultIcon

/** Validate the three required brief fields (exact strings kept) and build the stored immutable brief. */
export function buildProjectBrief(args, { projectId, at, ownerWords = [], attachments } = {}) {
  if (!isRecord(args)) invalid()
  const fields = {}
  for (const field of BRIEF.fields) {
    if (!nonblank(args[field])) invalid(field)
    fields[field] = args[field]
  }
  if (!Array.isArray(ownerWords)) invalid('ownerWords')
  if (attachments !== undefined && !Array.isArray(attachments)) invalid('attachments')
  const brief = {
    ...fields,
    ownerWords: structuredClone(ownerWords),
    messageId: SESSION.briefPrefix + projectId,
    createdAt: at,
  }
  // Kept with the words: a start resumed by a later version must send, and find in the session's history, this very text.
  if (ownerWords.length > 0) brief.ownerWordsLine = BRIEF.ownerWords
  if (attachments !== undefined && attachments.length > 0) brief.attachments = structuredClone(attachments)
  return brief
}

/** Structural validation of a stored Project brief (unknown/corrupt fields refuse the board). */
export function validProjectBrief(project, brief) {
  if (!isRecord(brief)) return false
  if (!BRIEF.fields.every((field) => nonblank(brief[field]))) return false
  if (!Array.isArray(brief.ownerWords) || !brief.ownerWords.every(isRecord)) return false
  if (brief.ownerWordsLine !== undefined && !nonblank(brief.ownerWordsLine)) return false
  if (brief.attachments !== undefined && !Array.isArray(brief.attachments)) return false
  if (brief.messageId !== SESSION.briefPrefix + project.id) return false
  return Number.isSafeInteger(brief.createdAt) && brief.createdAt >= 0
}

/** Structural validation of the single Project handoff record. */
export function validProjectHandoff(handoff) {
  if (!isRecord(handoff) || !nonblank(handoff.requestId) || !HANDOFF_STATES.includes(handoff.state)) return false
  if (handoff.lastError !== undefined && !nonblank(handoff.lastError)) return false
  return true
}

export const validSessionStatus = (status) => SESSION_STATUSES.includes(status)

/**
 * The brief's ordinary content blocks for core's ensure (built from the stored compact brief, never from
 * caller-supplied text on a retry): project heading, goal/criteria/background, and the host-extracted
 * owner's words as their admitted blocks after the heading.
 */
export function projectBriefBlocks(brief, projectId) {
  const sections = BRIEF.sections.map(([heading, field]) => BRIEF.section(heading, brief[field]))
  const blocks = [{ type: BRIEF.textBlock, text: [BRIEF.head(projectId), ...sections].join(BRIEF.separator) }]
  const ownerWords = Array.isArray(brief.ownerWords) ? brief.ownerWords : []
  if (ownerWords.length > 0) blocks.push({ type: BRIEF.textBlock, text: brief.ownerWordsLine ?? BRIEF.ownerWordsBefore }, ...structuredClone(ownerWords))
  return blocks
}

/** The board port's ProjectHandoffState view of one Project record (contracts ProjectHandoffState). */
export function projectHandoffStateOf(project) {
  if (!project) return null
  if (project.id === DEFAULT_PROJECT) {
    return { projectId: project.id, sessionId: null, status: null, handoff: null, bound: false, messageId: '' }
  }
  const handoff = project.projectHandoff ? { ...project.projectHandoff } : null
  const state = handoff?.state
  const bound = state === SESSION.handoff.bound || state === SESSION.handoff.queued || state === SESSION.handoff.admitted
  return {
    projectId: project.id,
    sessionId: project.projectSessionId ?? null,
    status: project.projectSessionStatus ?? null,
    handoff,
    bound,
    messageId: project.brief?.messageId ?? '',
    ...(project.brief === undefined ? {} : { brief: structuredClone(project.brief) }),
  }
}

/** The single handoff record with a replacement state (keeping or clearing lastError). */
export function withProjectHandoff(handoff, state, lastError) {
  return {
    requestId: handoff.requestId,
    state,
    ...(lastError === undefined ? {} : { lastError }),
  }
}

/** Whether a Project record can take the start-with-brief migration (legacy non-default without session group). */
export function isLegacyProject(project) {
  return project.id !== DEFAULT_PROJECT
    && project.projectSessionId == null
    && project.projectSessionStatus == null
    && project.brief == null
    && project.projectHandoff == null
}
