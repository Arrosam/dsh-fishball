/**
 * Script watches ("poll": a Bash script the board ran for a watching card) were removed (docs/design/remove-script-watch,
 * the owner, 2026-12-23). A stored one is never run again: the first bind over it backs the board file up, drops every
 * script definition and leaves each arm that had not matched as a `retired` marker (watches.js retiredWatch) on its card.
 * Nothing here says the condition was met: whoever waits for such a card keeps waiting and is told, once, to change its plan.
 */
import { ACTIVITY } from '../constants/presentation.js'
import { SCRIPT_WATCH } from '../constants/script-watch.js'
import { isClosed, isWatching, WATCH_STATE } from '../constants/statuses.js'
import { CODE } from '../constants/transitions.js'
import { HOOK, pendingHook } from '../blocks.js'
import { redeliver } from '../exchanges.js'
import { refusal } from '../input.js'
import { factAddress, unitsOf, withActivity, withNotice, withTaskWake } from '../tasks.js'
import { retiredWatch, savedWatches } from '../watches.js'
import { backUpBoard } from './migration.js'

/** Every unit (an open task or one of its steps) still blocked on `taskId`: `{task, unit}`. */
const waitersOn = (doc, taskId) => doc.tasks.filter((task) => !isClosed(task)).flatMap((task) => unitsOf(task)
  .filter((unit) => pendingHook(unit)?.kind === HOOK.dependency && pendingHook(unit).taskId === taskId).map((unit) => ({ task, unit })))

/**
 * A new trigger on a retired card would let its fire stand for the condition the script watched, so it is refused while
 * anything still waits on the card (its re-arm in board.js, its conversion in coordinator.js).
 */
export function checkNoRetiredWaiters(doc, task) {
  if (retiredWatch(task) && waitersOn(doc, task.id).length > 0) throw refusal(CODE.scriptWatchRetired, undefined, undefined, { hint: SCRIPT_WATCH.hint })
}

/** The unit of `task` a notice names by its block, and the card that unit waits on. */
function waitOf(doc, task, blockId) {
  const unit = unitsOf(task).find(({ block }) => block?.id === blockId)
  return { unit, card: doc.tasks.find(({ id }) => id === (unit && pendingHook(unit)?.taskId)) }
}

/** Which of a task's retirement notices `ref` is, for its tellings (`wakes[taskId].retold`). */
const tellingOf = ({ blockId, retiredArmId, reopened }) => (reopened === true ? SCRIPT_WATCH.reopened : blockId ?? retiredArmId)

/**
 * Whether a retirement notice still holds: its task is open, and it (or the card its named block waits on) has that retired
 * arm. Only the latest telling does: a failed turn leaves its message in the Session's inbox, and both would be read.
 */
export function retiredNoticeCurrent(doc, ref) {
  const { taskIds: [taskId], retiredArmId, blockId, redelivery = 0 } = ref
  const task = doc.tasks.find(({ id }) => id === taskId)
  if (task === undefined || isClosed(task) || redelivery !== (doc.wakes[taskId]?.retold?.[tellingOf(ref)] ?? 0)) return false
  return retiredWatch(blockId === undefined ? task : waitOf(doc, task, blockId).card)?.id === retiredArmId
}

/** `doc` with a notice nobody read (a stopped or failed turn, a move, a close that began) told again, unless it is over by now. */
export function tellRetirementAgain(doc, record) {
  const { payloadRef: ref } = record
  const next = retiredNoticeCurrent(doc, ref) ? redeliver(doc, record) : doc
  return next === doc ? doc : withTaskWake(next, ref.taskIds[0], (wake) => ({ ...wake, retold: { ...wake.retold, [tellingOf(ref)]: (ref.redelivery ?? 0) + 1 } }))
}

/** The notice as it is when read: what waits, and in which Project, may have changed since. */
export function retiredNoticeText(doc, task, { blockId }) {
  if (blockId === undefined) return SCRIPT_WATCH.text.card(task, retiredWatch(task), waitersOn(doc, task.id))
  const { unit, card } = waitOf(doc, task, blockId)
  return SCRIPT_WATCH.text.waiter(task, unit, card)
}

const tell = (doc, task, retiredArmId, blockId) => withNotice(doc, {
  noticeId: SCRIPT_WATCH.notice(task.id, blockId ?? retiredArmId), taskIds: [task.id], retiredArmId, ...(blockId === undefined ? {} : { blockId }),
  wake: true, text: retiredNoticeText(doc, task, { blockId }), ...factAddress(task),
})

/** `doc` without script watches (the same object when it has none), its cards marked and whoever is responsible told. */
export function withoutScriptWatches(doc, at, backup) {
  const scripts = new Set(savedWatches(doc).filter(({ kind }) => kind === SCRIPT_WATCH.kind).map(({ id }) => id))
  const isScript = (task) => isWatching(task) && (task.watch?.kind === SCRIPT_WATCH.kind || scripts.has(task.watch?.hookId))
  // A migrated arm has no hook left, so a later start finds nothing to do.
  const left = doc.tasks.filter((task) => isScript(task) && (task.watch.state === WATCH_STATE.armed || task.watch.hookId !== undefined))
  if (scripts.size === 0 && left.length === 0) return doc
  const ids = new Set(left.map(({ id }) => id))
  // Host bookkeeping, like a binding: it raises no version, so a close or deletion in progress still recognises its card.
  const tasks = doc.tasks.map((task) => {
    if (!ids.has(task.id)) return task
    const { hookId: _hook, dueAt: _due, attemptId: _attempt, ...watch } = task.watch
    return { ...task, watch: { ...watch, kind: SCRIPT_WATCH.kind, ...(watch.state === WATCH_STATE.armed ? { state: WATCH_STATE.retired, retiredAt: at } : {}) } }
  })
  let next = { ...doc, tasks, watchHooks: savedWatches(doc).filter(({ id }) => !scripts.has(id)) }
  for (const card of tasks.filter(({ id }) => ids.has(id))) {
    next = withActivity(next, card.id, ACTIVITY.status, SCRIPT_WATCH.activity(scripts.size, backup), at)
    const arm = retiredWatch(card)
    if (arm === undefined) continue
    if (!isClosed(card)) next = tell(next, card, arm.id)
    next = waitersOn(next, card.id).reduce((told, { task, unit }) => tell(told, task, arm.id, unit.block.id), next)
  }
  return next
}

/**
 * Run once per binding, after the older migrations and the import of old facts (its notices need the current format) and
 * before the scheduler exists. The backup and the change share the store's writer, so nothing is written in between; a
 * failure of either throws, and the board then stays unbound with its stored data as it was.
 */
export const retireScriptWatches = ({ ctx, store, now, logger }) => store.change(async (doc) => {
  const at = now()
  const backup = SCRIPT_WATCH.backup(at)
  const next = withoutScriptWatches(doc, at, backup)
  if (next === doc) return {}
  await backUpBoard(ctx, backup)
  const marked = next.tasks.filter((task) => retiredWatch(task)).map(({ id }) => id)
  logger.warn(SCRIPT_WATCH.retiredLog, savedWatches(doc).length - savedWatches(next).length, marked.join(', ') || 'none', backup)
  // The cards of a deletion in progress are marked with the rest: its own operation is the one allowed to touch them.
  return { doc: next, operationId: doc.deletion?.operation_id }
})
