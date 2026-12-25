/** Authored blocks are additive task data; old waiting/routine blocks have no explicit hook. */
import { isWatching, STATUS, WATCH_STATE } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { PROJECT } from './constants/projects.js'
import { isHidden } from './project-handoff.js'
import { explicitInstant, extraKey, invalid, isRecord, nonblank, refusal, taskText } from './input.js'
import { revisedUnit, unitOf, unitsOf, withTask } from './tasks.js'
import { PROMPT_WATCH } from './constants/prompt-watch.js'
import { SCRIPT_WATCH } from './constants/script-watch.js'
import { firedWatch, isScheduledWatch, retiredWatch, watchReplied } from './watches.js'

export const HOOK = Object.freeze({ time: 'time', dependency: 'dependency', feedback: 'userFeedback' })
/**
 * The hooks a task may set on its own card: a future time or an unmet dependency (split task B03), each a condition the
 * board resolves by itself, and (split task C04) the owner's decision, only as a link to a question card the task's own
 * Session already filed (linkedFeedback), never as a question the board projects into main's deck: one decision, one card.
 */
export const OWN_HOOKS = Object.freeze([HOOK.time, HOOK.dependency, HOOK.feedback])
export const BLOCK = Object.freeze({
  idPrefix: 'block:', reasonChars: Object.freeze({ min: 1, max: 500 }),
  fields: Object.freeze(['reason', 'hook']),
  /** Where a task's own block (B03) names its hook in a refusal. */
  ownHookField: 'block.hook',
  /** The fields of the hooks the board resolves by itself; a userFeedback hook's are its way's (projectedFeedback, linkedFeedback). */
  hookFields: Object.freeze({ [HOOK.time]: ['kind', 'at'], [HOOK.dependency]: ['kind', 'taskId'] }),
})

const FEEDBACK = Object.freeze({
  fields: Object.freeze(['question', 'header', 'options', 'multi_select']),
  optionFields: Object.freeze(['label', 'description']),
  field: '.hook.question',
  hookField: '.hook',
  projectedHook: Object.freeze(['kind', 'question']),
  linkedHook: Object.freeze(['kind', 'cardId', 'questionId']),
  /** Where a linked hook keeps the card question it waits on: `{cardId, questionId}`. */
  cardField: 'card',
})
/**
 * What a dependency hook waits for (Task Board v4): a work task being done, or a watching task's watch firing (the
 * event happening is the dependency being met; a watching task is never done).
 */
const watchingMet = (task) => (isScheduledWatch(task) ? watchReplied(task) : firedWatch(task) !== undefined)
export const dependencyMet = (task) => task !== undefined && (isWatching(task) ? watchingMet(task) : task.status === STATUS.done)
/** A dependency's state as the board tracks and shows it: a work task's status, or "fired" for a fired watching task. */
export const dependencyStatus = (task) => (task === undefined ? null : isWatching(task) && watchingMet(task) ? WATCH_STATE.fired : task.status)
/** The resolution evidence of a met dependency. */
const metDetails = (task) => ({ taskId: task.id, ...(isWatching(task) ? { fired: true } : {}) })

const optional = (value, predicate) => value === undefined || predicate(value)

/**
 * A task's own move away from its block (B03's re-block, L02's submission) must not replace a pending userFeedback hook
 * on its card: that is the board's projected question, a card in the owner's (viewer-scoped) deck, and replacing the
 * block would withdraw it (the owner, 2026-12-18: OWNER_QUESTION_PENDING). A task's own linked question (C04) is held
 * the same way: a task cannot give up a wait for the owner's decision itself; only the owner's admitted answer resolves it.
 */
export function checkNoOwnerQuestion(task) {
  if (pendingHook(task)?.kind === HOOK.feedback) throw refusal(CODE.ownerQuestionPending, 'taskId')
}

/**
 * What a task's own block (B03) must pass beyond normalizeBlock, checked on its open card in the same write:
 * - no pending owner question (checkNoOwnerQuestion);
 * - a hook record of a kind outside OWN_HOOKS, or (C04) a userFeedback hook in another form than a card link (the
 *   projected question above all), is refused on `block.hook`, before the status table as B03 orders it.
 * Every other check (shape, reason, the one hook's own fields, time, dependency) stays normalizeBlock's, so both roles
 * share them; a task's userFeedback hook is taken there only as linkedFeedback (service.js blockOwn).
 */
export function checkOwnBlock(task, input) {
  checkNoOwnerQuestion(task)
  const hook = isRecord(input) && isRecord(input.hook) ? input.hook : undefined
  if (hook && (!OWN_HOOKS.includes(hook.kind) || (hook.kind === HOOK.feedback && extraKey(hook, FEEDBACK.linkedHook)))) invalid(BLOCK.ownHookField)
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

/**
 * One way to wait for the owner's decision: `fields`, the hook's only fields; `hook(input, field, id)`, the stored hook
 * (`id`: the block's, which is also its request id; `field`: the block's path in a refusal).
 * Board-projected (projectedFeedback): a question the board projects as a card into the owner's scoped deck (panels.js)
 * and resolves there.
 */
export const projectedFeedback = Object.freeze({
  fields: FEEDBACK.projectedHook,
  hook: (input, field, id) => ({ kind: HOOK.feedback, requestId: id, question: normalizeFeedbackQuestion(input.question, field + FEEDBACK.field) }),
})
/**
 * A task's own wait for the owner's decision (split task C04): its request id linked to one question of a card the
 * task's own Session filed with ask_user (`{cardId, questionId}`). `isOpen(card)` is core's answer for that question
 * now (core main/index.js `taskCards.isOpen`): it must still wait in the owner's deck (not answered, withdrawn, settled
 * or with an answer already queued), else nothing could ever resolve the wait; QUESTION_NOT_OPEN otherwise. The card is
 * core's, so the board projects no second one for it (panels.js) and resolves it only on core's report of the admitted
 * answer (service.js feedbackAnswered).
 */
export const linkedFeedback = (isOpen) => Object.freeze({
  fields: FEEDBACK.linkedHook,
  hook({ cardId, questionId }, field, id) {
    if (!nonblank(cardId) || !nonblank(questionId)) invalid(field + FEEDBACK.hookField)
    if (!isOpen({ cardId, questionId })) throw refusal(CODE.questionNotOpen, field + FEEDBACK.hookField)
    return { kind: HOOK.feedback, requestId: id, [FEEDBACK.cardField]: { cardId, questionId } }
  },
})
/** Whether a card question belongs to `task`'s own Session and still waits in core's task cards (may be absent). */
export const openQuestionFor = (task, cards) => (card) => cards()?.isOpen?.({ sessionId: task.taskSessionId, taskId: task.id, ...card }) === true
/** The card question `hook` waits on when it is a task's linked userFeedback hook (linkedFeedback), else undefined. */
export const linkedCard = (hook) => (hook?.kind === HOOK.feedback ? hook[FEEDBACK.cardField] : undefined)

/**
 * A block {reason, hook} checked and stamped; `field` names it in a refusal (`tasks[i].block` in taskboard_add).
 * `feedback`: how a userFeedback hook is taken, projectedFeedback unless the caller passes another way (a task's own
 * block: linkedFeedback).
 */
export function normalizeBlock(doc, task, input, at, newId, field = 'block', feedback = projectedFeedback) {
  if (!isRecord(input) || extraKey(input, BLOCK.fields) || !isRecord(input.hook)) invalid(field)
  const reason = taskText(input.reason, BLOCK.reasonChars, field + '.reason')
  const { hook } = input
  const fields = hook.kind === HOOK.feedback ? feedback.fields : Object.hasOwn(BLOCK.hookFields, hook.kind) ? BLOCK.hookFields[hook.kind] : undefined
  if (fields === undefined || extraKey(hook, fields)) invalid(field + FEEDBACK.hookField)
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
    if (isHidden(doc, doc.projects.find((item) => item.id === dependency.project_id), task.project_id)) throw refusal(CODE.invalidInput, field + '.hook.taskId', undefined, { hint: PROJECT.archivedHint })
    if (isScheduledWatch(dependency)) throw refusal(CODE.invalidInput, field + '.hook.taskId', undefined, { hint: PROMPT_WATCH.hint.inactive })
    if (retiredWatch(dependency)) throw refusal(CODE.scriptWatchRetired, field + '.hook.taskId', undefined, { hint: SCRIPT_WATCH.hint })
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
  return { id, reason, createdAt: at, hook: feedback.hook(hook, field, id) }
}

/**
 * The status of each task as a live snapshot of `own`'s session gives it for what waits on it: one in an archived Project says only
 * that, so the reader knows why the wait does not end.
 */
export function awaitedStatuses(doc, own) {
  const hidden = new Set(doc.projects.filter((project) => isHidden(doc, project, own)).map(({ id }) => id))
  return new Map(doc.tasks.map((task) => [task.id, hidden.has(task.project_id) ? PROJECT.run.archived : dependencyStatus(task)]))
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
