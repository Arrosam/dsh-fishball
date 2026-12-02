import { CLOSED_STATUSES, CODE, STATUS } from './constants.js'
import { checkVersion, extraKey, invalid, isRecord, refusal } from './board.js'
import { CAUSE, PAYLOAD_LIMIT, checkedText, instant, withCause } from './hooks.js'

export const REMINDER_KIND = Object.freeze({ active: 'active', passive: 'passive' })
const ACTION = Object.freeze({ write: 'upsert', cancel: 'cancel', acknowledge: 'acknowledge' })
const LIMIT = Object.freeze({ perTask: 12 })
export const canRemind = (task) => task && !task.hold && task.status !== STATUS.awaitingReview && !CLOSED_STATUSES.includes(task.status)

export function changeReminder(doc, task, args, kind, timingPort, at, newId) {
  if (!isRecord(args) || extraKey(args, ['taskId', 'expectedVersion', 'id', 'action', 'label', 'timing'])) invalid('reminder')
  checkVersion(task, args.expectedVersion)
  const old = args.id === undefined ? undefined : doc.reminders.find((item) => item.id === args.id && item.taskId === task.id && item.kind === kind)
  if (args.id !== undefined && !old) throw refusal(CODE.notFound, 'id')
  const discard = (next) => ({ ...doc, reminders: doc.reminders.flatMap((item) => item === old ? next ? [next] : [] : [item]), causes: doc.causes.filter((cause) => cause.reminderId !== old.id) })
  if (args.action === ACTION.cancel && old) return discard(null)
  if (args.action === ACTION.acknowledge && old && kind === REMINDER_KIND.passive) return discard({ ...old, dueAt: null })
  if (args.action !== ACTION.write || !canRemind(task)) invalid('action')
  if (!old && doc.reminders.filter(({ taskId }) => taskId === task.id).length >= LIMIT.perTask) throw refusal(CODE.limitReached, 'reminder')
  const label = checkedText(args.label ?? old?.label, PAYLOAD_LIMIT.reminder, 'label')
  const timing = args.timing ?? old?.timing
  if (!isRecord(timing) || Object.keys(timing).length !== 1 || Object.hasOwn(timing, 'after_seconds')) invalid('timing')
  if (Object.hasOwn(timing, 'at') && (!Number.isFinite(instant(timing.at)) || instant(timing.at) <= at)) invalid('timing.at')
  if (!timingPort) throw refusal(CODE.unavailable, 'timing')
  const id = old?.id ?? newId('reminder:')
  let record
  try { record = timingPort.recordFor({ id, title: label, prompt: label, timing, now: at }) } catch { invalid('timing') }
  const next = { id, taskId: task.id, kind, label, timing, record, dueAt: null, suspended: false }
  return old ? discard(next) : { ...doc, reminders: [...doc.reminders, next] }
}

export function advanceReminders(doc, now, timingPort) {
  if (!timingPort) return { doc }
  let result = doc
  let nextAt
  const reminders = doc.reminders.map((item) => {
    const task = doc.tasks.find(({ id }) => id === item.taskId)
    if (!canRemind(task)) {
      if (item.suspended) return item
      result = { ...result, causes: result.causes.filter((cause) => cause.reminderId !== item.id) }
      return { ...item, suspended: true, dueAt: null }
    }
    let record = item.record
    if (item.suspended) {
      // Retain original fixed-rate alignment; advance past the suspended window without replay.
      if (record && Date.parse(record.scheduledAt) <= now) {
        const next = timingPort.advance(record, now).nextScheduledAt
        record = next ? { ...record, scheduledAt: next } : null
      }
      item = { ...item, record, suspended: false }
    }
    if (!record) return item
    let due = Date.parse(record.scheduledAt)
    if (due <= now) {
      const { occurrenceAt, nextScheduledAt } = timingPort.advance(record, now)
      record = nextScheduledAt ? { ...record, scheduledAt: nextScheduledAt } : null
      if (item.kind === REMINDER_KIND.active) {
        result = { ...result, causes: result.causes.filter((cause) => cause.reminderId !== item.id) }
        result = withCause(result, task.id, CAUSE.reminder, item.id + ':' + occurrenceAt, item.label, item.id)
      }
      item = { ...item, record, dueAt: Date.parse(occurrenceAt) }
      due = Date.parse(record?.scheduledAt)
    }
    if (Number.isFinite(due)) nextAt = Math.min(nextAt ?? due, due)
    return item
  })
  return { doc: reminders.some((item, index) => item !== doc.reminders[index]) ? { ...result, reminders } : result, nextAt }
}

export const reminderView = ({ id, kind, label, timing, dueAt, suspended, record }, task) => ({
  id, kind, label, timing, dueAt, nextAt: record ? Date.parse(record.scheduledAt) : null,
  state: suspended || !canRemind(task) ? 'suspended' : kind === REMINDER_KIND.passive && dueAt !== null ? 'due' : record ? 'scheduled' : 'finished',
})
