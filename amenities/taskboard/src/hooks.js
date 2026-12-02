import { CODE, STATUS } from './constants.js'
import { codePoints, extraKey, invalid, isRecord, refusal } from './board.js'

export const HOOK = Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' })
export const CAUSE = Object.freeze({ unblock: 'Unblocked', approve: 'Approved', sendBack: 'Sent back', reopen: 'Reopened', watch: 'Watch matched', reminder: 'Reminder' })
export const PAYLOAD_LIMIT = Object.freeze({ reason: 500, review: 2000, feedback: 500, reminder: 120 })
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

export function checkedText(value, max, field) {
  if (typeof value !== 'string' || !value.trim() || codePoints(value.trim()) > max) invalid(field)
  return value.trim()
}

export function instant(value) {
  if (typeof value === 'string') {
    if (!ISO.test(value)) return NaN
    const [year, month, day] = value.slice(0, 10).split('-').map(Number)
    const normalized = new Date(0)
    normalized.setUTCFullYear(year, month - 1, day)
    if (normalized.getUTCMonth() !== month - 1 || normalized.getUTCDate() !== day || Number(value.slice(11, 13)) > 23) return NaN
    value = Date.parse(value)
  }
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime()) ? value : NaN
}

export function normalizeBlock(doc, task, input, at, newId) {
  if (!isRecord(input) || extraKey(input, ['reason', 'hook']) || !isRecord(input.hook)) invalid('block')
  const reason = checkedText(input.reason, PAYLOAD_LIMIT.reason, 'block.reason')
  const hook = input.hook
  const id = newId('block:')
  if (hook.kind === HOOK.time && !extraKey(hook, ['kind', 'at'])) {
    const due = instant(hook.at)
    if (!Number.isFinite(due) || due <= at) invalid('block.hook.at')
    return { id, reason, hook: { kind: hook.kind, at: due } }
  }
  if (hook.kind === HOOK.dependency && !extraKey(hook, ['kind', 'taskId'])) {
    const tasks = new Map(doc.tasks.map((item) => [item.id, item]))
    const dependency = tasks.get(hook.taskId)
    if (!dependency || dependency.status === STATUS.done) invalid('block.hook.taskId')
    const seen = new Set([task.id])
    for (let current = dependency; current;) {
      if (seen.has(current.id)) throw refusal(CODE.dependencyCycle, 'block.hook.taskId')
      seen.add(current.id)
      const next = current.block?.hook
      current = next?.kind === HOOK.dependency ? tasks.get(next.taskId) : null
    }
    return { id, reason, hook: { kind: hook.kind, taskId: dependency.id } }
  }
  if (hook.kind === HOOK.feedback && !extraKey(hook, ['kind'])) return { id, reason, hook: { kind: hook.kind, requestId: id } }
  return invalid('block.hook')
}

export function normalizeReview(value, at, newId) {
  if (!isRecord(value) || extraKey(value, ['whatToReview', 'resultSummary'])) invalid('review')
  return {
    id: newId('review:'), createdAt: at,
    whatToReview: checkedText(value.whatToReview, PAYLOAD_LIMIT.review, 'review.whatToReview'),
    resultSummary: checkedText(value.resultSummary, PAYLOAD_LIMIT.review, 'review.resultSummary'),
  }
}

export function withCause(doc, taskId, kind, id, text, reminderId) {
  if (doc.causes.some((cause) => cause.id === id)) return doc
  return { ...doc, causes: [...doc.causes, { taskId, kind, id, ...(reminderId ? { reminderId } : {}), ...(text ? { text } : {}) }] }
}
