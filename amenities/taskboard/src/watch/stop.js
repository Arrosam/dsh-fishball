/** Pure stop-rule evaluation for scheduled Watches (conditions combine with OR; host decides). */
import { WATCH_LIFECYCLE } from './constants.js'
import { isScheduledWatch } from './classification.js'
import { localDate as localDateString } from './time.js'

export const STOP_REASON = Object.freeze({
  replyReceived: WATCH_LIFECYCLE.reasons.replyReceived,
  taskClosed: WATCH_LIFECYCLE.reasons.taskClosed,
  dateReached: WATCH_LIFECYCLE.reasons.dateReached,
})

const taskFinder = (options) => {
  if (typeof options.taskById === 'function') return options.taskById
  if (Array.isArray(options.doc?.tasks)) {
    const byId = new Map(options.doc.tasks.map((task) => [task.id, task]))
    return (id) => byId.get(id)
  }
  if (options.doc?.tasks && typeof options.doc.tasks.find === 'function') {
    return (id) => options.doc.tasks.find((task) => task.id === id)
  }
  return () => undefined
}

/** One stop condition's state, used both by evaluation and the read model. */
export function stopRulesView(watch, { now = Date.now(), doc, taskById } = {}) {
  const stop = watch?.stop ?? {}
  const find = taskFinder({ doc, taskById })
  const rules = []
  if (stop.whenReplyReceived === true) {
    const met = watch?.firstReplyAt !== undefined && watch.firstReplyAt !== null
      || watch?.lifecycle?.reason === STOP_REASON.replyReceived
    rules.push({ kind: 'reply_received', detail: 'A reply is received', met })
  }
  if (typeof stop.whenTaskClosed === 'string') {
    const target = find(stop.whenTaskClosed)
    const met = target !== undefined && (target.status === 'done' || target.status === 'dropped')
    rules.push({ kind: 'task_closed', detail: stop.whenTaskClosed, met })
  }
  if (typeof stop.notAfter?.date === 'string') {
    const zone = watch?.schedule?.timeZone
    let met = false
    if (zone) {
      try {
        const today = localDateString(now, zone)
        // A stored date_reached reason proves the met stop only on/after the date itself; a future
        // notAfter date must never be treated as reached (Host ended for another reason).
        met = today > stop.notAfter.date
          || (watch?.lifecycle?.reason === STOP_REASON.dateReached && today >= stop.notAfter.date)
      } catch { met = false }
    }
    rules.push({ kind: 'date_reached', detail: stop.notAfter.date, met })
  }
  return rules
}

/**
 * Evaluate the Watch's stop rules at an instant (or after a new reply is accepted).
 * @returns {{met:boolean, reason:string|null}}
 */
export function evaluateStop(watch, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const replyAccepted = options.replyAccepted === true
  const stop = watch?.stop ?? {}
  const replyMet = replyAccepted || (watch?.firstReplyAt !== undefined && watch.firstReplyAt !== null)
    || watch?.lifecycle?.reason === STOP_REASON.replyReceived
  if (stop.whenReplyReceived === true && replyMet) return { met: true, reason: STOP_REASON.replyReceived }
  if (typeof stop.whenTaskClosed === 'string') {
    const target = taskFinder(options)(stop.whenTaskClosed)
    if (target !== undefined && (target.status === 'done' || target.status === 'dropped')) {
      return { met: true, reason: STOP_REASON.taskClosed }
    }
  }
  if (typeof stop.notAfter?.date === 'string') {
    const zone = watch?.schedule?.timeZone
    if (zone) {
      try {
        const today = localDateString(now, zone)
        if (today > stop.notAfter.date) return { met: true, reason: STOP_REASON.dateReached }
        if (watch?.lifecycle?.reason === STOP_REASON.dateReached && today >= stop.notAfter.date) {
          return { met: true, reason: STOP_REASON.dateReached }
        }
      } catch { /* invalid stored zone: cannot prove date stop */ }
    }
  }
  return { met: false, reason: null }
}

export const evaluateWatchStop = evaluateStop
