/**
 * A task's attachments (bindings) and the managed session identity they name: the leaf every board
 * module reads, kept apart from the task bookkeeping (tasks.js) so the status rules, Projects and the
 * view read bindings without importing the writers that use those rules.
 */
export const isActive = (binding) => binding.endedAt === null
export const activeBindings = (doc, taskId) => doc.bindings.filter((binding) => isActive(binding) && (taskId === undefined || binding.taskId === taskId))
/** The one identity of a managed session: (targetId, endpointEpoch, remote root sessionId). */
export const sessionKey = ({ targetId, endpointEpoch, sessionId }) => JSON.stringify([targetId, endpointEpoch, sessionId])
export const sameSession = (a, b) => sessionKey(a) === sessionKey(b)
/** Whether any of `sessions` is in `state`. */
export const anyIn = (sessions, state) => sessions.some((session) => session.state === state)
