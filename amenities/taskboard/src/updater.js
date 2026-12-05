/**
 * Returns of attached sessions (contract §5 "Returns", §7; proposal "No competing return wake" and
 * "Auto-update: a narrow reader"):
 * - `intercept`: a turn-finished of a session attached to a task is the board's, so core does not
 *   wake Fishball for it; its report becomes the binding's `lastReport` and one held notice in the
 *   board's outbox (admitted at Fishball's next turn, never a wake). Unattached sessions keep core's handling.
 * - `observe`: the scoped auto-update. Only the tasks bound at the return, only todo/in_progress,
 *   only a completed, non-truncated, current work turn, only with an owner-picked model. Exactly one
 *   tool-less model request (model.js); its answer is data, never an action: the only accepted
 *   answer is a noteAppend for those tasks, and anything else (a status, a progress, an unknown or
 *   unbound task, another shape) rejects it whole. It is applied all or nothing: when, at the commit,
 *   the turn is no longer the current work turn or any patched task's binding or actionable status
 *   is gone, nothing is written (`stale`). The update itself sends no message and wakes no one.
 * Both then mark the session idle and ask the scheduler to evaluate.
 */
import { createHash } from 'node:crypto'
import { HOST, NAMESPACE } from './constants/host.js'
import { LIMITS } from './constants/persistence.js'
import { ACTIVITY, LOG, TEXT as BOARD_TEXT } from './constants/presentation.js'
import { SCHEDULE } from './constants/scheduling.js'
import { ACTIONABLE_STATUSES } from './constants/statuses.js'
import { ANSWER, WHY } from './updater-constants.js'
import { codePoints, extraKey, isRecord } from './input.js'
import { revisedTask } from './revision.js'
import { activeBindings, isActive } from './bindings.js'
import { withActivity } from './tasks.js'
import { findStep } from './procedure-snapshot.js'

const KEY = Object.freeze({ algorithm: 'sha256', encoding: 'hex' })
const receiptOf = (event) => createHash(KEY.algorithm).update(JSON.stringify([event.source?.targetId, event.source?.endpointEpoch, event.eventId])).digest(KEY.encoding)
const clip = (text, max) => [...text].slice(0, max).join('')
const TEXT = Object.freeze({
  report: (sessionId, taskIds, outcome, text) => `Task board: session ${sessionId} (attached to ${taskIds.join(BOARD_TEXT.listSeparator)}) returned (${outcome}). Its report, quoted data: ${JSON.stringify(text)}`,
})

const taskIdsOf = (bindings) => [...new Set(bindings.map((binding) => binding.taskId))]
/** The procedure step the returning session works on, so the notes can name it (never a step change). */
function stepOf(task, bindings) {
  const step = findStep(task.procedure, bindings.find((binding) => binding.taskId === task.id)?.stepId)
  return step ? { step: { id: step.id, name: step.name } } : {}
}

/** The bindings of the event's session that were active at the return. */
const boundAt = (doc, event) => activeBindings(doc).filter((binding) => binding.targetId === event.source?.targetId &&
  binding.endpointEpoch === event.source?.endpointEpoch && binding.sessionId === event.payload?.sessionId)

/** The report of a turn-finished: `{outcome, text, truncated}`. */
function reportOf(event) {
  const payload = event.payload ?? {}
  const text = typeof payload.finalMessage?.text === 'string' ? payload.finalMessage.text : typeof payload.stop?.message === 'string' ? payload.stop.message : ''
  return { outcome: payload.outcome, text, truncated: payload.finalMessage?.truncated === true }
}

/** The validated patch for `allowed` task ids, or throws (whole answer rejected). */
export function parsePatch(text, allowed) {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  let value
  try { value = JSON.parse(trimmed) } catch { throw new Error(WHY.invalidOutput) }
  if (!isRecord(value) || extraKey(value, ANSWER.keys) !== undefined || !Array.isArray(value.patch)) throw new Error(WHY.invalidOutput)
  const seen = new Set()
  return value.patch.map((row) => {
    if (!isRecord(row) || extraKey(row, ANSWER.row) !== undefined || !allowed.has(row.taskId) || seen.has(row.taskId)) throw new Error(WHY.invalidOutput)
    seen.add(row.taskId)
    if (row.noteAppend !== undefined && !(typeof row.noteAppend === 'string' && row.noteAppend.trim() !== '' && codePoints(row.noteAppend) <= LIMITS.noteAppendChars)) throw new Error(WHY.invalidOutput)
    return row
  })
}

/** A task with one patch row's note appended within its bound. */
function patched(task, row, at) {
  if (row.noteAppend === undefined) return task
  return revisedTask(task, { note: clip([task.note, row.noteAppend.trim()].filter(Boolean).join('\n'), LIMITS.noteChars.max) }, at)
}

/**
 * @param deps.store, deps.sessions, deps.scheduler, deps.model, deps.instance(), deps.now, deps.logger.
 */
export function createReturns({ store, sessions, scheduler, model, instance, now, logger }) {
  const log = (doc, taskIds, kind, text, at) => taskIds.reduce((next, taskId) => withActivity(next, taskId, kind, text, at), doc)

  /**
   * Record the return on its bindings, with its held report notice in the outbox, in the same commit
   * as the receipt: a restart that re-offers the event finds the receipt and the notice together
   * (the scheduler's flush delivers it, `wake: false`). The return is an edge for every bound task.
   * A duplicate (same receipt) records nothing.
   */
  async function record(event) {
    const receipt = receiptOf(event)
    const report = reportOf(event)
    const { result } = await store.change((doc) => {
      const bindings = boundAt(doc, event)
      if (bindings.length === 0 || doc.receipts.includes(receipt)) return { bindings: [] }
      const at = now()
      const lastReport = { at, outcome: report.outcome, text: clip(report.text, LIMITS.reportChars), truncated: report.truncated || codePoints(report.text) > LIMITS.reportChars }
      const ids = new Set(bindings.map((binding) => binding.bindingId))
      const taskIds = taskIdsOf(bindings)
      const notice = { noticeId: SCHEDULE.notice.report + receipt, taskIds: [], text: TEXT.report(event.payload.sessionId, taskIds, report.outcome, lastReport.text), wake: false }
      let next = {
        ...doc, receipts: [...doc.receipts, receipt].slice(-LIMITS.receipts), outbox: [...doc.outbox, notice],
        bindings: doc.bindings.map((binding) => ids.has(binding.bindingId) ? { ...binding, lastReport } : binding),
      }
      next = log(next, taskIds, ACTIVITY.return, lastReport.text, at)
      return { doc: next, bindings }
    })
    return result.bindings
  }

  /** The scoped auto-update for the tasks bound at this return; never a status. */
  async function update(event, bindings) {
    const doc = store.read()
    const route = doc.updater.model
    const taskIds = taskIdsOf(bindings)
    const tasks = doc.tasks.filter((task) => taskIds.includes(task.id) && ACTIONABLE_STATUSES.includes(task.status))
    const report = reportOf(event)
    const why = route === null ? WHY.off : tasks.length === 0 ? WHY.noTasks : report.outcome !== HOST.outcomeCompleted ? WHY.notCompleted
      : report.truncated ? WHY.truncated : report.text.trim() === '' ? WHY.empty : undefined
    const skip = (reason) => reason === WHY.off ? undefined : store.change((current) => ({ doc: log(current, taskIds, ACTIVITY.skip, reason, now()) })).catch(() => {})
    if (why) return skip(why)
    const isCurrent = () => instance()?.events?.isCurrentWorkTurn?.(event)
    try {
      if (!await isCurrent()) return skip(WHY.notCurrent)
      const send = await model.prepare(route, { tasks: tasks.map((task) => ({ id: task.id, title: task.title, status: task.status, note: task.note, ...stepOf(task, bindings) })), report: report.text })
      const rows = parsePatch(await send(), new Set(tasks.map((task) => task.id)))
      if (rows.length === 0) return skip(WHY.noChange)
      // The design checks the work turn before the request and again before the commit.
      if (!await isCurrent()) return skip(WHY.notCurrent)
      const { result } = await store.change((current) => {
        const at = now()
        // Applied only while the very bindings captured at the return are still active (a detach and
        // re-attach during the call is a new binding) and every patched task is still actionable;
        // otherwise the whole patch is discarded (never a partial update).
        const captured = new Set(bindings.map((binding) => binding.bindingId))
        const live = new Set(current.bindings.filter((binding) => captured.has(binding.bindingId) && isActive(binding)).map((binding) => binding.taskId))
        const indexes = rows.map((row) => current.tasks.findIndex((task) => task.id === row.taskId))
        if (indexes.some((index, at) => index < 0 || !live.has(rows[at].taskId) || !ACTIONABLE_STATUSES.includes(current.tasks[index].status))) return { stale: true }
        let next = current
        rows.forEach((row, position) => {
          const index = indexes[position]
          const task = patched(next.tasks[index], row, at)
          if (task !== next.tasks[index]) next = withActivity({ ...next, tasks: next.tasks.with(index, task) }, task.id, ACTIVITY.update, WHY.applied, at)
        })
        return next === current ? {} : { doc: next }
      })
      if (result.stale) return skip(WHY.stale)
    } catch (error) {
      logger.warn(LOG.updateFailed, error?.code ?? error?.message, error?.field ?? LOG.noField)
      return skip(Object.values(WHY).includes(error?.code ?? error?.message) ? (error.code ?? error.message) : WHY.modelFailed)
    }
  }

  const filter = (event) => event?.type === HOST.turnFinished && boundAt(store.read(), event).length > 0

  return Object.freeze({
    /** core's interception (contract events.d.ts): the board takes attached sessions' returns. */
    registration: Object.freeze({ pluginId: NAMESPACE, types: Object.freeze([HOST.turnFinished]), filter }),
    async intercept(event, ctl) {
      if (!await ctl.accept()) return
      await record(event)
      sessions.stopped(event.source.targetId, event.source.endpointEpoch, event.payload.sessionId)
      void scheduler.evaluate()
    },
    /** The observer runs for every trusted return; only attached ones are updated. */
    async observe(event) {
      const bindings = boundAt(store.read(), event)
      if (bindings.length === 0) return
      await update(event, bindings)
      void scheduler.evaluate()
    },
  })
}
