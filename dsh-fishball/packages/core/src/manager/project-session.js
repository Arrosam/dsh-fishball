/**
 * Blank ordinary Project sessions (docs/design/project-session §3.1, PS1).
 *
 * Each non-Default Project owns one ordinary DSH Session, bound 1:1 by the board's committed
 * Project record (never by the session id prefix). This module only creates or resumes such a
 * Session under its reserved id and runs the project role's setup it is given; binding, the first
 * brief and recovery are project-handoff.js's. It shares the ordinary-session/reservation helper
 * with task-session.js, so a Project session is likewise never a fork, a subagent or main, and
 * carries no parentSession/seed/fork metadata. Default Project (p_default) has no separate Project
 * session: main is its root Project session, so p_default is refused here.
 *
 * The preset is always Fishball's project preset (cordis.patch.yml `preset-fishball-project`):
 * the project tool root (fishball-core/project-tool-registry, denying the task denials plus
 * LOCAL_EFFECTS and native ask_user_question), file tools `read`/`read_image` only and DSH's
 * built-in compaction. Project sessions stay read-only: unlike a task Session, no per-Session
 * sandbox mode is written here (the deployment default and the root denials both keep it read-only).
 * The Project follows main's effective model through the shared model selection hook; core's
 * composition mounts a model follower of its own on the Project role setup (task-model.js), so the
 * task-session model setting never reaches a Project.
 */
import path from 'node:path'
import { PROJECT_SESSION } from '../../contracts/constants.js'
import { isProjectId } from './roles.js'
import { fishballDirectoryOf } from './session.js'
import { createOrdinarySessionFactory, reservedOrdinarySessionId } from './task-session.js'

export { PROJECT_SESSION }

/** A typed Project-session creation refusal; `code` is one of PROJECT_SESSION.error / PROJECT_SESSION.reopenError. */
export class ProjectSessionError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ProjectSessionError'
    this.code = code
  }
}

function usage(message) { return new TypeError(PROJECT_SESSION.message.prefix + message) }

/** A Project id names its own folder, so it must not climb out of or alias the projects folder. */
export function isProjectFolderName(projectId) {
  return isProjectId(projectId) && path.basename(projectId) === projectId && projectId !== '.' && projectId !== '..' && !projectId.includes(path.win32.sep)
}

/**
 * The reserved Project Session id for one item of one host request: a pure function of the
 * request identity and the item's batch position (the same algorithm as the task reservation).
 * Persisted in the Project record before the Session exists, so a retry derives the same id.
 * @param {string} requestId - the host-stable request identity.
 * @param {number} position - zero-based batch position.
 * @returns {string}
 */
export function reservedProjectSessionId(requestId, position) {
  return reservedOrdinarySessionId(PROJECT_SESSION.sessionPrefix, requestId, position, PROJECT_SESSION.message.prefix + PROJECT_SESSION.message.reservation)
}

/**
 * A Project's own internal working folder, `<home>/fishball/projects/<projectId>`, or undefined while
 * the profile has no absolute home. Parallel to main's folder and each task's folder; the Project's
 * tasks still belong to it by project_id, not by filesystem containment.
 * @param {object} ctx - a Cordis context; profileContext is read now.
 * @param {string} projectId - the Project id (one path segment).
 * @returns {string|undefined}
 */
export function projectDirectoryOf(ctx, projectId) {
  if (!isProjectFolderName(projectId)) throw usage(PROJECT_SESSION.message.projectId)
  if (projectId === PROJECT_SESSION.defaultProjectId) {
    throw new ProjectSessionError(PROJECT_SESSION.error.defaultProject, PROJECT_SESSION.message.defaultProject)
  }
  let directory
  try { directory = fishballDirectoryOf(ctx) } catch { directory = undefined }
  if (directory === undefined) throw usage(PROJECT_SESSION.message.home)
  return path.join(directory, PROJECT_SESSION.folder, projectId)
}

function projectSubjectOf(request) {
  const projectId = request?.projectId
  if (!isProjectFolderName(projectId)) throw usage(PROJECT_SESSION.message.projectId)
  if (projectId === PROJECT_SESSION.defaultProjectId) {
    throw new ProjectSessionError(PROJECT_SESSION.error.defaultProject, PROJECT_SESSION.message.defaultProject)
  }
  return projectId
}

const PROJECT_SESSION_PROFILE = Object.freeze({
  preset: PROJECT_SESSION.preset,
  sessionPrefix: PROJECT_SESSION.sessionPrefix,
  services: PROJECT_SESSION.services,
  unavailable: PROJECT_SESSION.error.unavailable,
  usage,
  error: (code, message) => new ProjectSessionError(code, message),
  messages: Object.freeze({
    context: PROJECT_SESSION.message.context, model: PROJECT_SESSION.message.model, setup: PROJECT_SESSION.message.setup,
    published: PROJECT_SESSION.message.published, unavailable: PROJECT_SESSION.message.unavailable, sessionId: PROJECT_SESSION.message.sessionId,
  }),
  subjectOf: projectSubjectOf,
  resolveRequest(ctx, request) {
    const projectId = projectSubjectOf(request)
    const cwd = request?.cwd
    if (cwd !== undefined) {
      if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw usage(PROJECT_SESSION.message.cwd)
      return { subject: projectId, cwd }
    }
    // The Project's internal folder is derived from the profile home unless the composition
    // supplies it explicitly (project-handoff.js supplies the same path).
    return { subject: projectId, cwd: projectDirectoryOf(ctx, projectId) }
  },
  identityOf: (projectId) => ({ projectId }),
  // No sandbox override: the project preset and project tool root keep the session read-only.
})

function projectSessionFactory(ctx, options) {
  return createOrdinarySessionFactory(ctx, options, PROJECT_SESSION_PROFILE)
}

/**
 * PS1 public factory: exactly `{create}`, mirroring createTaskSessions.
 * @param {object} ctx - the owning row's Cordis context.
 * @param {object} options - `{model, setup, published?}` as for task sessions; setup receives
 *   `{projectId}` and runs the project role setup (manager service `setupProject`).
 * @returns {Readonly<{create(request: {cwd?: string, projectId: string, sessionId?: string}): Promise<{sessionId: string, handle: object}>}>}
 */
export function createProjectSessions(ctx, options) {
  const { create } = projectSessionFactory(ctx, options)
  return Object.freeze({ create })
}

/** Resume an existing reserved Project Session under the same role composition as `create`. */
export function createProjectSessionResumer(ctx, options) {
  const { resume } = projectSessionFactory(ctx, options)
  return Object.freeze({ resume })
}
