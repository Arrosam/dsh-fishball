/**
 * Session roles (DESIGN §41.1, split task S03): the identity core hands every setup it runs, so an
 * extension reads which kind of Session it composes and, for a task, which board task owns it.
 *
 * The role is fixed by the composition path that runs the setup, never by model input or a tool
 * argument: the manager's own session runs `main` setups (manager/session.js through the service's
 * `setup`); a task Session made by manager/task-session.js runs `task` setups with the task id its
 * creator preset. A task id is the board's card id; it is never derived from the Session id (a
 * Session is not a task) and never looked up from the latest registration or a persisted binding,
 * because the creator knows it before the Session exists (task book S03 §4).
 */

export const SESSION_ROLE = Object.freeze({ main: 'main', task: 'task' })

/** Whether `value` can name a board task: a string that is not blank. */
export function isTaskId(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * The frozen identity a setup callback receives as its third argument.
 * @param {object} live - the Agent being composed (its `id` is the Session id).
 * @param {string} [taskId] - the owning task, required for (and only for) the task role.
 * @returns {Readonly<{role: 'main', sessionId: string}|{role: 'task', sessionId: string, taskId: string}>}
 */
export function sessionIdentity(live, taskId) {
  return Object.freeze(taskId === undefined
    ? { role: SESSION_ROLE.main, sessionId: live.id }
    : { role: SESSION_ROLE.task, sessionId: live.id, taskId })
}
