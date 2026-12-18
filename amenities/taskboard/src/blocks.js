/** Authored blocks are additive task data; old waiting/routine blocks have no explicit hook. */
import { isWatching, STATUS, WATCH_STATE } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { explicitInstant, extraKey, invalid, isRecord, nonblank, refusal, taskText } from './input.js'
import { revisedUnit, unitOf, unitsOf, withTask } from './tasks.js'
import { firedWatch } from './watches.js'

export const HOOK = Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' })
/**
 * The hooks a task may set on its own card (split task B03): a future time or an unmet dependency, each a condition the
 * board resolves by itself. A wait on the owner's decision (userFeedback) is not among them: tying a task's wait to a
 * card answer is its own split task's, and a task must not dress that wait up as a timed retry either.
 */
export const OWN_HOOKS = Object.freeze([HOOK.time, HOOK.dependency])
export const BLOCK = Object.freeze({
  idPrefix: 'block:', reasonChars: Object.freeze({ min: 1, max: 500 }),
  fields: Object.freeze(['reason', 'hook']),
  hookFields: Object.freeze({ [HOOK.time]: ['kind', 'at'], [HOOK.dependency]: ['kind', 'taskId'], [HOOK.feedback]: ['kind', 'question'] }),
})

const FEEDBACK = Object.freeze({
  fields: Object.freeze(['question', 'header', 'options', 'multi_select']),
  optionFields: Object.freeze(['label', 'description']),
  field: '.hook.question',
})
/**
 * What a dependency hook waits for (Task Board v4): a work task being done, or a watching task's watch firing (the
 * event happening is the dependency being met; a watching task is never done).
 */
export const dependencyMet = (task) => task !== undefined && (isWatching(task) ? firedWatch(task) !== undefined : task.status === STATUS.done)
/** A dependency's state as the board tracks and shows it: a work task's status, or "fired" for a fired watching task. */
export const dependencyStatus = (task) => (task === undefined ? null : isWatching(task) && firedWatch(task) ? WATCH_STATE.fired : task.status)
/** The resolution evidence of a met dependency. */
const metDetails = (task) => ({ taskId: task.id, ...(isWatching(task) ? { fired: true } : {}) })

const optional = (value, predicate) => value === undefined || predicate(value)

/**
 * A task's own move away from its block (B03's re-block, L02's submission) must not replace a pending userFeedback hook
 * on its card: that is main's question, a card in the owner's deck, and replacing the block would withdraw it (the
 * owner, 2026-12-18: OWNER_QUESTION_PENDING).
 */
export function checkNoOwnerQuestion(task) {
  if (pendingHook(task)?.kind === HOOK.feedback) throw refusal(CODE.ownerQuestionPending, 'taskId')
}

/**
 * What a task's own block (B03) must pass beyond normalizeBlock, checked on its open card in the same write:
 * - no pending owner question (checkNoOwnerQuestion);
 * - a hook record of a kind outside OWN_HOOKS is refused on `block.hook`.
 * Every other check (shape, reason, the one hook's own fields, time, dependency) stays normalizeBlock's, so both roles
 * share them.
 */
export function checkOwnBlock(task, input) {
  checkNoOwnerQuestion(task)
  if (isRecord(input) && isRecord(input.hook) && !OWN_HOOKS.includes(input.hook.kind)) invalid('block.hook')
}

/** Question data only: a task block cannot grant permissions or supply its own card identity. */
function normalizeFeedbackQuestion(input, field) {
  if (!isRecord(input) || extraKey(input, FEEDBACK.fields) || !nonblank(input.question) ||
      !optional(input.header, nonblank) || !optional(input.multi_select, (value) => typeof value === 'boolean')) invalid(field)
  const { question, header, options, multi_select } = input
  const labels = new Set()
  if (options !== undefined) {
    if (!Array.isArray(options)) invalid(field + '.options')
    for (const option of options) {
      if (!isRecord(option) || extraKey(option, FEEDBACK.optionFields) || !nonblank(option.label) ||
          !optional(option.description, (value) => typeof value === 'string') || labels.has(option.label.trim())) invalid(field + '.options')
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

/** A block {reason, hook} checked and stamped; `field` names it in a refusal (`tasks[i].block` in taskboard_add). */
export function normalizeBlock(doc, task, input, at, newId, field = 'block') {
  if (!isRecord(input) || extraKey(input, BLOCK.fields) || !isRecord(input.hook)) invalid(field)
  const reason = taskText(input.reason, BLOCK.reasonChars, field + '.reason')
  const { hook } = input
  if (!Object.hasOwn(BLOCK.hookFields, hook.kind) || extraKey(hook, BLOCK.hookFields[hook.kind])) invalid(field + '.hook')
  const id = newId(BLOCK.idPrefix)
  if (hook.kind === HOOK.time) {
    const due = explicitInstant(hook.at)
    if (!Number.isFinite(due) || due <= at) invalid(field + '.hook.at')
    return { id, reason, hook: { kind: hook.kind, at: due } }
  }
  if (hook.kind === HOOK.dependency) {
    const tasks = new Map(doc.tasks.map((item) => [item.id, item]))
    const dependency = tasks.get(hook.taskId)
    // Already met: a done task, or a watching task whose watch fired and was not re-armed.
    if (!dependency || dependencyMet(dependency)) invalid(field + '.hook.taskId')
    // `task` is the blocked unit's task: a step waiting on its own task, or on a task that waits on it, never ends.
    const seen = new Set()
    for (const stack = [dependency]; stack.length > 0;) {
      const current = stack.pop()
      if (current.id === task.id) throw refusal(CODE.dependencyCycle, field + '.hook.taskId')
      if (seen.has(current.id)) continue
      seen.add(current.id)
      for (const unit of unitsOf(current)) {
        const next = pendingHook(unit)
        if (next?.kind === HOOK.dependency && tasks.has(next.taskId)) stack.push(tasks.get(next.taskId))
      }
    }
    return { id, reason, hook: { kind: hook.kind, taskId: dependency.id } }
  }
  return { id, reason, createdAt: at, hook: { kind: HOOK.feedback, requestId: id, question: normalizeFeedbackQuestion(hook.question, field + FEEDBACK.field) } }
}

export const pendingHook = (task) => task.status === STATUS.blocked && task.block?.unlockedAt === undefined ? task.block?.hook : undefined

/** Latch immutable resolution evidence on a unit (the task or a step of it, by ID) without selecting its next status. */
export function unlockBlock(doc, taskId, unitId, at, details = {}) {
  const task = doc.tasks.find((item) => item.id === taskId)
  const unit = task && unitOf(task, unitId)
  const hook = unit && pendingHook(unit)
  if (!hook) return doc
  const block = { ...unit.block, unlockedAt: at, resolution: { kind: hook.kind, at, ...details } }
  return withTask(doc, task, revisedUnit(task, unit, { block }, at))
}

/** Preserve a dependency transition even if another writer changes its status before the scheduler runs. */
export function latchDependencyChanges(before, proposed) {
  if (proposed.tasks === before.tasks) return proposed
  const previous = new Map(before.tasks.map((task) => [task.id, task]))
  const current = new Map(proposed.tasks.map((task) => [task.id, task]))
  let next = proposed
  let wakes = proposed.wakes
  for (const task of proposed.tasks) for (const unit of unitsOf(task)) {
    const hook = pendingHook(unit)
    const prior = previous.has(task.id) ? unitOf(previous.get(task.id), unit.id) : undefined
    if (hook?.kind !== HOOK.dependency || prior?.block?.id !== unit.block.id) continue
    const dependency = current.get(hook.taskId)
    const status = dependencyStatus(dependency)
    if (status === dependencyStatus(previous.get(hook.taskId))) continue
    if (dependencyMet(dependency)) {
      next = unlockBlock(next, task.id, unit.id, dependency.updatedAt, metDetails(dependency))
    } else {
      if (wakes === proposed.wakes) wakes = { ...wakes }
      wakes[unit.id] = { ...wakes[unit.id], dependency: { id: unit.block.id, status, pending: true } }
    }
  }
  return wakes === proposed.wakes ? next : { ...next, wakes }
}

/** Resolve persisted hooks without needing a live manager or an open delivery gate. */
export function resolveBlocks(doc, { now, held = new Set() }) {
  let nextAt
  const met = new Map(doc.tasks.filter(dependencyMet).map((task) => [task.id, task]))
  for (const task of doc.tasks) for (const unit of unitsOf(task)) {
    const hook = pendingHook(unit)
    if (!hook || held.has(task.id)) continue
    if (hook.kind === HOOK.time) {
      if (hook.at > now) nextAt = Math.min(nextAt ?? hook.at, hook.at)
      else doc = unlockBlock(doc, task.id, unit.id, now)
    } else if (hook.kind === HOOK.dependency && met.has(hook.taskId)) {
      doc = unlockBlock(doc, task.id, unit.id, now, metDetails(met.get(hook.taskId)))
    }
  }
  return { doc, nextAt }
}
