/**
 * What the failure suites share (../ps1-worker-failures.test.mjs, ../ps1-worker-failures-review.test.mjs): the task session's
 * give-up and abnormal ends, and what a manager reads of them. Test data and readers only; expectations are in the suites.
 */
import { P, T1, W1, accepted, fixture, next, world } from './world.mjs'

const O = W1.outcome
export const MAX = 4000
export const WORKER = 'session-fbtest-failures-worker'
export const CODE = 'QUOTA'
/** Core's code of an abnormal end, as its turn-end fact carries it. */
export const withCode = Object.freeze({ errorCode: CODE })
export const LED = [T1.own, T1.own2, T1.def, T1.sib]
export const led = (t, options = {}) => world(t, { doc: fixture({ led: LED }), ...options })
export const on = (t, options = {}) => world(t, { taskSessions: true, ...options })
export const texts = () => ({ reason: next('reason'), progress: next('progress') })
export const giveUp = (w, taskId, args = texts()) => w.own(taskId, W1.giveUp, { taskId, ...args })
/** The task gives up inside a turn that then completes, as it really does; answers its words. */
export async function givesUp(w, taskId, args = texts()) {
  await w.taskTurn(taskId, O.completed, async () => { accepted(await giveUp(w, taskId, args), 'give up') })
  return args
}
/** Waking records about a task that are no ordinary follow-up, move or request: the notices of its failures. */
export const ORDINARY = /^(?:move:|exchange:|wake:|unhandled:|\[)/
export const notices = (w, manager, taskId) => w.managerLane(manager, taskId).filter((r) => r.wake && !ORDINARY.test(r.key))
/** What a manager reads of them over its next turns. */
export async function reads(w, manager, taskId, turns = 2) {
  const got = []
  for (let i = 0; i < turns; i += 1) got.push(...await w.projectTurn(manager))
  return got.filter((r) => r.wake && !ORDINARY.test(r.key) && r.text.includes(taskId))
}
export const reminders = async (w, taskId, turns = 3) => {
  const got = []
  for (let i = 0; i < turns; i += 1) got.push(...await w.taskTurn(taskId))
  return got.filter((r) => r.wake)
}
export const move = (w, taskId, from, to) => w.manage(from, W1.update, { id: taskId, project_id: to })
/** T1.own's session ends a turn with an error; code undefined: core knew none. */
export const failsWith = (w, errorCode, id = T1.own) => w.taskTurn(id, O.interrupted, undefined, errorCode === undefined ? {} : { errorCode })
