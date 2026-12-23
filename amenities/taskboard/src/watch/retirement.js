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

/** Whether a retirement notice still holds: the card, or the one the named block of `task` waits on, has that retired arm. */
export function retiredNoticeCurrent(doc, task, { retiredArmId, blockId }) {
  if (isClosed(task)) return false
  const cards = blockId === undefined ? [task] : unitsOf(task).filter((unit) => unit.block?.id === blockId)
    .map((unit) => doc.tasks.find(({ id }) => id === pendingHook(unit)?.taskId))
  return cards.some((card) => retiredWatch(card)?.id === retiredArmId)
}

const noticeOf = (task, armId, key, text, extra) => ({
  noticeId: SCRIPT_WATCH.notice(task.id, key), taskIds: [task.id], retiredArmId: armId, ...extra, wake: true, text, ...factAddress(task),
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
    if (arm === undefined || isClosed(card)) continue
    const waiters = waitersOn(next, card.id)
    next = withNotice(next, noticeOf(card, arm.id, arm.id, SCRIPT_WATCH.text.card(card, arm, waiters)))
    for (const { task, unit } of waiters) {
      next = withNotice(next, noticeOf(task, arm.id, unit.block.id, SCRIPT_WATCH.text.waiter(task, unit, card), { blockId: unit.block.id }))
    }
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
