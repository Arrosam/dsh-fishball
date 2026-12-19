/** One authoritative task classification: scheduled Watch v2 vs legacy watching arm. */
import { WATCH_SCHEMA_VERSION } from './constants.js'

export const isScheduledWatch = (task) => task?.kind === 'watching' && task?.watch?.schema === WATCH_SCHEMA_VERSION
export const isLegacyWatching = (task) => task?.kind === 'watching' && !isScheduledWatch(task)
export const watchReplied = (task) => isScheduledWatch(task) && Number.isFinite(task.watch?.firstReplyAt)
