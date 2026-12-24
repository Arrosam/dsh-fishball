import { WATCH_STATE } from '../constants/statuses.js'

/** What a task's stored `watch` is: a watch with a prompt (prompt-watch.js), an old scheduled Watch (history only), or an old armed trigger. */

/** The stored `schema` of the scheduled Watches of earlier builds. They check nothing any more. */
const SCHEDULED_SCHEMA = 2
export const isPromptWatch = (task) => typeof task?.watch?.prompt === 'string'
/** A watch with a prompt that no longer counts down (`state`). */
export const halted = ({ dueAt: _due, running: _running, reopened: _reopened, ...watch }, state) => ({ ...watch, state })
/** The watch of a task that closes: a reopened one waits for someone to resume it. */
export const closedWatch = (watch) => (watch.state === WATCH_STATE.armed ? halted(watch, WATCH_STATE.paused) : watch)
export const isScheduledWatch = (task) => task?.kind === 'watching' && task?.watch?.schema === SCHEDULED_SCHEMA
/** A watching task that is nothing but its watch, which checks in Sessions of its own: it takes neither a task Session nor a worker. */
export const isOnlyWatch = (task) => isScheduledWatch(task) || (task?.kind === 'watching' && isPromptWatch(task))
/** An old scheduled Watch that had found its reply keeps releasing what waits for it. */
export const watchReplied = (task) => isScheduledWatch(task) && Number.isFinite(task.watch?.firstReplyAt)
