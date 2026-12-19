/**
 * Session roles (DESIGN §41.1, split task S03; PS1 project session): the identity core hands every
 * setup it runs, so an extension reads which kind of Session it composes and, for a task or Project,
 * which board record owns it.
 *
 * The role is fixed by the composition path that runs the setup, never by model input or a tool
 * argument: the manager's own session runs `main` setups (manager/session.js through the service's
 * `setup`); a task Session made by manager/task-session.js runs `task` setups with the task id its
 * creator preset; a Project Session made by manager/project-session.js runs `project` setups with the
 * project id its creator preset. Neither id is derived from the Session id (a Session is not a task or
 * a Project) and neither is looked up from the latest registration or a persisted binding, because the
 * creator knows it before the Session exists. Default Project (`p_default`) is owned by main as the
 * root Project session; main's identity stores no root id — the board resolves `p_default` to main's
 * current session id at call time, which a Clear may change.
 */

import { PROJECT_SESSION } from '../../contracts/constants.js'

export const SESSION_ROLE = Object.freeze({ main: 'main', task: 'task', project: 'project' })

/** Whether `value` can name a board task: a string that is not blank. */
export function isTaskId(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/** Whether `value` can name a board Project: a string that is not blank. */
export function isProjectId(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * The frozen identity a setup callback receives as its third argument.
 * @param {object} live - the Agent being composed (its `id` is the Session id).
 * @param {string|{taskId?: string, projectId?: string}} [binding] - the owning task (legacy positional
 *   task id or `{taskId}`) or `{projectId}` for the project role; omitted for main.
 * @returns {Readonly<{role:'main',sessionId:string}|{role:'task',sessionId:string,taskId:string}|{role:'project',sessionId:string,projectId:string}>}
 */
export function sessionIdentity(live, binding) {
  if (binding === undefined) return Object.freeze({ role: SESSION_ROLE.main, sessionId: live.id })
  if (typeof binding === 'string') {
    if (!isTaskId(binding)) throw new TypeError('a non-blank taskId is required for the task role')
    return Object.freeze({ role: SESSION_ROLE.task, sessionId: live.id, taskId: binding })
  }
  if (binding !== null && typeof binding === 'object') {
    const { taskId, projectId } = binding
    if (projectId !== undefined) {
      // p_default is main's root Project session, never a separate project identity.
      if (!isProjectId(projectId) || projectId === PROJECT_SESSION.defaultProjectId) {
        throw new TypeError('a non-blank projectId other than p_default is required for the project role')
      }
      return Object.freeze({ role: SESSION_ROLE.project, sessionId: live.id, projectId })
    }
    if (taskId !== undefined) {
      if (!isTaskId(taskId)) throw new TypeError('a non-blank taskId is required for the task role')
      return Object.freeze({ role: SESSION_ROLE.task, sessionId: live.id, taskId })
    }
    throw new TypeError('sessionIdentity binding requires taskId or projectId')
  }
  throw new TypeError('sessionIdentity binding must be a task id or a {taskId} / {projectId} record')
}
