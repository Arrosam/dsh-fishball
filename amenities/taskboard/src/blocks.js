/** Authored blocks are additive task data; old waiting/routine blocks have no explicit hook. */
import { CODE, SCHEDULE, STATUS } from './constants.js'
import { extraKey, invalid, isRecord, refusal, taskText } from './board.js'
import { withStatus } from './tasks.js'

export const HOOK = Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' })
const BLOCK = Object.freeze({
  idPrefix: 'block:', reasonChars: Object.freeze({ min: 1, max: 500 }),
  iso: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/,
  fields: Object.freeze(['reason', 'hook']),
  hookFields: Object.freeze({ time: ['kind', 'at'], dependency: ['kind', 'taskId'], userFeedback: ['kind'] }),
  noticeText: (task) => 'Task ' + task.id + ' ' + JSON.stringify(task.title) + ' was unblocked: ' + JSON.stringify(task.block.reason),
})

function instant(value) {
  if (typeof value === 'string') {
    if (!BLOCK.iso.test(value)) return NaN
    // Date.parse normalizes some nonexistent dates; reject those and ISO's special end-of-day hour.
    const [year, month, day] = value.slice(0, 10).split('-').map(Number)
    const normalized = new Date(0)
    normalized.setUTCFullYear(year, month - 1, day)
    if (normalized.getUTCMonth() !== month - 1 || normalized.getUTCDate() !== day || Number(value.slice(11, 13)) > 23) return NaN
    value = Date.parse(value)
  }
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime()) ? value : NaN
}

export function normalizeBlock(doc, task, input, at, newId) {
  if (!isRecord(input) || extraKey(input, BLOCK.fields) || !isRecord(input.hook)) invalid('block')
  const reason = taskText(input.reason, BLOCK.reasonChars, 'block.reason')
  const { hook } = input
  if (!Object.hasOwn(BLOCK.hookFields, hook.kind) || extraKey(hook, BLOCK.hookFields[hook.kind])) invalid('block.hook')
  const id = newId(BLOCK.idPrefix)
  if (hook.kind === HOOK.time) {
    const due = instant(hook.at)
    if (!Number.isFinite(due) || due <= at) invalid('block.hook.at')
    return { id, reason, hook: { kind: hook.kind, at: due } }
  }
  if (hook.kind === HOOK.dependency) {
    const tasks = new Map(doc.tasks.map((item) => [item.id, item]))
    const dependency = tasks.get(hook.taskId)
    if (!dependency || dependency.status === STATUS.done) invalid('block.hook.taskId')
    const seen = new Set([task.id])
    for (let current = dependency; current;) {
      if (seen.has(current.id)) throw refusal(CODE.dependencyCycle, 'block.hook.taskId')
      seen.add(current.id)
      const next = current.block?.hook
      current = next?.kind === HOOK.dependency ? tasks.get(next.taskId) : undefined
    }
    return { id, reason, hook: { kind: hook.kind, taskId: dependency.id } }
  }
  return { id, reason, createdAt: at, hook: { kind: HOOK.feedback, requestId: id } }
}

/** Move to Todo and reserve the one-off wake in the same write as the status change. */
export function unblock(doc, task, now) {
  const next = withStatus(doc, task, STATUS.todo, now)
  const notice = {
    noticeId: SCHEDULE.notice.wake + task.block.id, taskIds: [task.id], taskVersion: task.version + 1,
    text: BLOCK.noticeText(task), wake: true, owner: true,
  }
  return { ...next, outbox: [...next.outbox, notice] }
}

/** Resolve persisted hooks without needing a live manager or an open delivery gate. */
export function resolveBlocks(doc, { now, held = new Set() }) {
  let nextAt
  const done = new Set(doc.tasks.filter(({ status }) => status === STATUS.done).map(({ id }) => id))
  for (const task of doc.tasks) {
    const hook = task.block?.hook
    if (task.status !== STATUS.blocked || !hook || task.hold || held.has(task.id)) continue
    if (hook.kind === HOOK.time && hook.at > now) nextAt = Math.min(nextAt ?? hook.at, hook.at)
    if ((hook.kind === HOOK.time && hook.at <= now) || (hook.kind === HOOK.dependency && done.has(hook.taskId))) {
      doc = unblock(doc, task, now)
    }
  }
  return { doc, nextAt }
}
