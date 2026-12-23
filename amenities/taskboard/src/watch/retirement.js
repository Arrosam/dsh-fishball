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
import { refusal } from '../input.js'
import { factAddress, unitsOf, withActivity, withNotice } from '../tasks.js'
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

/** Whether a retirement notice still holds: its task is open, and it (or the card its named block waits on) has that retired arm. */
export function retiredNoticeCurrent(doc, { taskIds: [taskId], retiredArmId, blockId }) {
  const task = doc.tasks.find(({ id }) => id === taskId)
  return task !== undefined && !isClosed(task) && retiredWatch(blockId === undefined ? task : waitOf(doc, task, blockId).card)?.id === retiredArmId
}

/** The notice as it is when read: what waits, and in which Project, may have changed since. */
export function retiredNoticeText(doc, task, { blockId }) {
  if (blockId === undefined) return SCRIPT_WATCH.text.card(task, retiredWatch(task), waitersOn(doc, task.id))
  const { unit, card } = waitOf(doc, task, blockId)
  return SCRIPT_WATCH.text.waiter(task, unit, card)
}

// The time of the upgrade is part of the key: core still knows the notices of an earlier one after a backup was restored.
const tell = (doc, task, arm, blockId) => withNotice(doc, {
  noticeId: SCRIPT_WATCH.notice(task.id, blockId ?? arm.id, arm.retiredAt), taskIds: [task.id], retiredArmId: arm.id, ...(blockId === undefined ? {} : { blockId }),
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
    if (!isClosed(card)) next = tell(next, card, arm)
    next = waitersOn(next, card.id).reduce((told, { task, unit }) => tell(told, task, arm, unit.block.id), next)
  }
  return next
}

/**
 * Run once per binding, after the older migrations and the import of old facts (its notices need the current format) and
 * before the scheduler exists. The backup and the change share the store's writer, so nothing is written in between; a
 * failure of either throws, and the board then stays unbound with its stored data as it was.
 */
export async function retireScriptWatches({ ctx, store, now, logger }) {
  const { before, after, result: { backup } } = await store.change(async (doc) => {
    const at = now()
    const backup = SCRIPT_WATCH.backup(at)
    const next = withoutScriptWatches(doc, at, backup)
    if (next === doc) return {}
    await backUpBoard(ctx, backup)
    // The cards of a deletion in progress are marked with the rest: its own operation is the one allowed to touch them.
    return { doc: next, operationId: doc.deletion?.operation_id, backup }
  })
  if (backup === undefined) return
  const marked = after.tasks.filter(retiredWatch).map(({ id }) => id)
  logger.warn(SCRIPT_WATCH.retiredLog, savedWatches(before).length - savedWatches(after).length, marked.join(', ') || 'none', backup)
}
