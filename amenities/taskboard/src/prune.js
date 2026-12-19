/**
 * Closed tasks kept under the owner's cap (review 2026-12-08 F1; the user chose "auto-prune oldest
 * closed"; docs/plugins/fishball-taskboard.md "Caps"). Pure: the store applies it to every write.
 */
import { isClosed } from './constants/statuses.js'
import { HOOK } from './blocks.js'
import { claimOf } from './projects.js'
import { activeBindings, closingJournals, isActive, unitsOf } from './tasks.js'
import { armedWatch, isScheduledWatch, WATCH_KIND } from './watches.js'

/**
 * The closed tasks something still names, never pruned:
 * - the source of an open task's (or its current step's) dependency block, pending or unlocked (its
 *   board still shows the source);
 * - the source of an armed `taskDone` watch;
 * - work in flight on it: an active binding, the close journal (this write's or the one it clears), a
 *   Project deletion's claim or a queued notice (an Approve's wake stands only while its task exists);
 * - a task this very write closed.
 */
function referencedTasks(doc, before) {
  const ids = new Set()
  for (const task of doc.tasks) {
    if (isClosed(task)) continue
    for (const unit of new Set([task, ...unitsOf(task)])) if (unit.block?.hook?.kind === HOOK.dependency) ids.add(unit.block.hook.taskId)
    const watch = armedWatch(task)
    if (watch?.kind === WATCH_KIND.taskDone) ids.add(watch.taskId)
  }
  for (const binding of activeBindings(doc)) ids.add(binding.taskId)
  // The journal's task stays through the commit that clears it, so a close's own reply still finds it.
  for (const closing of [...closingJournals(doc), ...closingJournals(before)]) if (closing?.taskId !== undefined) ids.add(closing.taskId)
  // A task this write closed is never its own write's casualty (the caller answers with it).
  const was = new Map(before.tasks.map((task) => [task.id, task]))
  for (const task of doc.tasks) if (isClosed(task) && !(was.has(task.id) && isClosed(was.get(task.id)))) ids.add(task.id)
  for (const id of claimOf(doc)?.tasks ?? []) ids.add(id)
  for (const item of doc.outbox ?? Object.values(doc.facts)) for (const id of item.taskIds ?? []) ids.add(id)
  // An approval still needs its task after the durable enqueue, until admission or withdrawal.
  for (const [id, wake] of Object.entries(doc.wakes)) if (wake.approval) ids.add(id)
  // A closed scheduled Watch keeps its Host pause intent until acknowledged: pruning it first would orphan the schedule.
  for (const task of doc.tasks) if (isClosed(task) && isScheduledWatch(task) && task.watch?.pending?.pause) ids.add(task.id)
  return ids
}

/** `doc` without the `gone` tasks and their own bookkeeping (activity, wake record, ended bindings). */
function withoutTasks(doc, gone) {
  const keep = (id) => !gone.has(id)
  const watchConversions = doc.watchConversions === undefined ? undefined
    : Object.fromEntries(Object.entries(doc.watchConversions).filter(([, intent]) => keep(intent?.taskId)))
  return {
    ...doc,
    tasks: doc.tasks.filter((task) => keep(task.id)),
    bindings: doc.bindings.filter((binding) => isActive(binding) || keep(binding.taskId)),
    activity: Object.fromEntries(Object.entries(doc.activity).filter(([id]) => keep(id))),
    wakes: Object.fromEntries(Object.entries(doc.wakes).filter(([id]) => keep(id))),
    ...(watchConversions === undefined ? {} : { watchConversions }),
  }
}

/**
 * At most `maxClosed` done/dropped tasks: past it, the oldest closed ones (by their last change, which
 * for a closed task is its close or a later move) that nothing references go. An open task is never
 * removed; when every excess task is referenced, the board keeps them until a reference ends.
 * `before`: the document this write started from. @returns the same `doc` when nothing goes.
 */
export function pruneClosedTasks(doc, maxClosed, before = doc) {
  const closed = doc.tasks.filter(isClosed)
  const excess = closed.length - maxClosed
  if (excess <= 0) return doc
  const referenced = referencedTasks(doc, before)
  const oldest = closed.filter((task) => !referenced.has(task.id)).toSorted((a, b) => a.updatedAt - b.updatedAt).slice(0, excess)
  return oldest.length === 0 ? doc : withoutTasks(doc, new Set(oldest.map((task) => task.id)))
}
