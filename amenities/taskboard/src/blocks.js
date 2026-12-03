/** Authored blocks are additive task data; old waiting/routine blocks have no explicit hook. */
import { CODE, STATUS } from './constants.js'
import { extraKey, invalid, isRecord, refusal, revisedTask, taskText } from './board.js'

export const HOOK = Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' })
const BLOCK = Object.freeze({
  idPrefix: 'block:', reasonChars: Object.freeze({ min: 1, max: 500 }),
  iso: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/,
  fields: Object.freeze(['reason', 'hook']),
  hookFields: Object.freeze({ [HOOK.time]: ['kind', 'at'], [HOOK.dependency]: ['kind', 'taskId'], [HOOK.feedback]: ['kind', 'question'] }),
})

const FEEDBACK = Object.freeze({
  fields: Object.freeze(['question', 'header', 'options', 'multi_select']),
  optionFields: Object.freeze(['label', 'description']),
  field: 'block.hook.question',
})
const nonblank = (value) => typeof value === 'string' && value.trim() !== ''
const optional = (value, predicate) => value === undefined || predicate(value)

/** Question data only: a task block cannot grant permissions or supply its own card identity. */
function normalizeFeedbackQuestion(input) {
  if (!isRecord(input) || extraKey(input, FEEDBACK.fields) || !nonblank(input.question) ||
      !optional(input.header, nonblank) || !optional(input.multi_select, (value) => typeof value === 'boolean')) invalid(FEEDBACK.field)
  const { question, header, options, multi_select } = input
  const labels = new Set()
  if (options !== undefined) {
    if (!Array.isArray(options)) invalid(FEEDBACK.field + '.options')
    for (const option of options) {
      if (!isRecord(option) || extraKey(option, FEEDBACK.optionFields) || !nonblank(option.label) ||
          !optional(option.description, (value) => typeof value === 'string') || labels.has(option.label.trim())) invalid(FEEDBACK.field + '.options')
      labels.add(option.label.trim())
    }
  }
  return {
    question: question.trim(),
    ...(header === undefined ? {} : { header: header.trim() }),
    ...(options === undefined ? {} : { options: options.map(({ label, description }) => ({ label: label.trim(), ...(description === undefined ? {} : { description }) })) }),
    ...(multi_select === undefined ? {} : { multi_select }),
  }
}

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
      const next = pendingHook(current)
      current = next?.kind === HOOK.dependency ? tasks.get(next.taskId) : undefined
    }
    return { id, reason, hook: { kind: hook.kind, taskId: dependency.id } }
  }
  return { id, reason, createdAt: at, hook: { kind: HOOK.feedback, requestId: id, question: normalizeFeedbackQuestion(hook.question) } }
}

export const pendingHook = (task) => task.status === STATUS.blocked && task.block?.unlockedAt === undefined ? task.block?.hook : undefined

/** Latch immutable resolution evidence without selecting the task's next status. */
export function unlockBlock(doc, task, at, details = {}) {
  const hook = pendingHook(task)
  if (!hook) return doc
  const block = { ...task.block, unlockedAt: at, resolution: { kind: hook.kind, at, ...details } }
  return { ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), revisedTask(task, { block }, at)) }
}

/** Preserve a dependency transition even if another writer changes its status before the scheduler runs. */
export function latchDependencyChanges(before, proposed) {
  if (proposed.tasks === before.tasks) return proposed
  const previous = new Map(before.tasks.map((task) => [task.id, task]))
  const current = new Map(proposed.tasks.map((task) => [task.id, task]))
  let next = proposed
  let wakes = proposed.wakes
  for (const task of proposed.tasks) {
    const hook = pendingHook(task)
    if (hook?.kind !== HOOK.dependency || previous.get(task.id)?.block?.id !== task.block.id) continue
    const dependency = current.get(hook.taskId)
    const status = dependency?.status ?? null
    if (status === (previous.get(hook.taskId)?.status ?? null)) continue
    if (status === STATUS.done) {
      next = unlockBlock(next, task, dependency.updatedAt, { taskId: hook.taskId })
    } else {
      if (wakes === proposed.wakes) wakes = { ...wakes }
      wakes[task.id] = { ...wakes[task.id], dependency: { id: task.block.id, status, pending: true } }
    }
  }
  return wakes === proposed.wakes ? next : { ...next, wakes }
}

/** Resolve persisted hooks without needing a live manager or an open delivery gate. */
export function resolveBlocks(doc, { now, held = new Set() }) {
  let nextAt
  const done = new Set(doc.tasks.filter(({ status }) => status === STATUS.done).map(({ id }) => id))
  for (const task of doc.tasks) {
    const hook = pendingHook(task)
    if (!hook || task.hold || held.has(task.id)) continue
    if (hook.kind === HOOK.time) {
      if (hook.at > now) nextAt = Math.min(nextAt ?? hook.at, hook.at)
      else if (hook.at <= now) doc = unlockBlock(doc, task, now)
    } else if (hook.kind === HOOK.dependency && done.has(hook.taskId)) {
      doc = unlockBlock(doc, task, now, { taskId: hook.taskId })
    }
  }
  return { doc, nextAt }
}
