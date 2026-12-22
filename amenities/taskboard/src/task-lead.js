/**
 * What a Project manager does with one direct task's own Session, its engineering lead (PS1-WORKER; approved PS1-ADVISOR
 * report, 2026-12-22): start it, talk to it, answer or escalate its requests, stop and resume it. The manager never
 * starts, briefs or redirects a worker itself; `stop` is its safety action over a task's running work, not a take-over.
 * Every action re-checks inside its write that the task is directly in the caller's Project (`scope`, trusted).
 */
import { EXCHANGE_TEXT, TASK_ACTION } from './constants/exchanges.js'
import { HOST } from './constants/host.js'
import { ID, TASK_SESSION } from './constants/persistence.js'
import { isClosed } from './constants/statuses.js'
import { ACTIVITY } from './constants/presentation.js'
import { CODE } from './constants/transitions.js'
import { taskInScope } from './board.js'
import { managerResumed, managerStopped, newId } from './board-context.js'
import { controlSession, stopTaskSession } from './close.js'
import { answerRequest, askManager, escalateRequest, sendMessage } from './exchanges.js'
import { HANDOFF, handoffIncomplete, handoffRecords, newHandoffRequest, pruneHandoffs } from './handoff.js'
import { actionArgs, refusal } from './input.js'
import { activeBindings, hasTaskSession, withActivity } from './tasks.js'
import { isScheduledWatch } from './watch/classification.js'

const FIELD = Object.freeze({ taskId: 'taskId' })
/** Each action's fields; any other is refused by name. */
const ACTION_FIELDS = Object.freeze({
  [TASK_ACTION.start]: ['action', 'taskId'], [TASK_ACTION.stop]: ['action', 'taskId'], [TASK_ACTION.resume]: ['action', 'taskId', 'text'],
  [TASK_ACTION.message]: ['action', 'taskId', 'text'], [TASK_ACTION.answer]: ['action', 'taskId', 'requestId', 'text'],
  [TASK_ACTION.escalate]: ['action', 'taskId', 'requestId', 'reason', 'ownerQuestion'],
})
const STOP_REASON = "Stopped by the task's Project manager"

/**
 * @param {{board: object, handoffs: {run(requestId: string): Promise<object[]>}, instance: () => object|undefined, taskOut: (id: string) => object}} options
 * @returns {{manage(args: object, scope: {projectId: string}): Promise<object>, ask(args: {taskId: string, question: string, stepId?: string}): Promise<object>}}
 */
export function createTaskLead({ board, handoffs, instance, taskOut }) {
  /** The open direct task the caller manages, as committed in this write. */
  function managed(doc, taskId, scope) {
    const task = taskInScope(doc, taskId, FIELD.taskId, scope)
    if (isClosed(task)) throw refusal(CODE.taskClosed, FIELD.taskId)
    return task
  }
  /** A start that did not happen, with core's own handoff code: a value, since the board's refusals list only its codes (input.js). */
  const unstarted = (code) => ({ ok: false, code, field: FIELD.taskId })
  const answered = (done, taskId, extra) => ({ ok: true, revision: done.revision, ...extra, task: taskOut(taskId) })
  /** One exchange (exchanges.js) written on the managed task. */
  const exchange = (change) => async ({ taskId, ...args }, scope) => {
    const done = await board.write((doc, at) => {
      const { doc: next, exchange: entry, blockId } = change(doc, managed(doc, taskId, scope), args, at, newId)
      return { doc: next, ...(entry === undefined ? {} : { exchangeId: entry.id }), ...(blockId === undefined ? {} : { blockId }) }
    })
    return answered(done, taskId, { ...(done.exchangeId ? { exchangeId: done.exchangeId } : {}), ...(done.blockId ? { blockId: done.blockId } : {}) })
  }

  /**
   * Gives the task its own Session on demand, through the same journaled handoff a new card's automatic one uses
   * (handoff.js): one reserved id per task, retried under that id after a failure, and nothing done for a task already led.
   */
  async function start({ taskId }, scope) {
    const done = await board.write((doc, at) => {
      const task = managed(doc, taskId, scope)
      if (isScheduledWatch(task)) throw refusal(CODE.watchNoTaskSession, FIELD.taskId)
      const pending = handoffRecords(doc).find((record) => handoffIncomplete(record) && record.items.some((item) => item.taskId === taskId))
      // A bound Session whose brief is only queued is already started; one whose last try failed is tried again.
      const failed = pending?.items.find((item) => item.taskId === taskId)?.lastError !== undefined
      if (hasTaskSession(task) && !failed) return { sessionId: task.taskSessionId }
      if (pending !== undefined) return { request: pending }
      const requestId = newId(ID.handoffRequest)
      const reserved = instance()?.[HANDOFF.member]?.reserve?.({ requestId, position: 0 })
      if (typeof reserved?.sessionId !== 'string' || reserved.sessionId === '') return { code: HANDOFF.code.unavailable }
      const request = {
        ...newHandoffRequest({ requestId, at, project: { id: task.project_id }, created: [{ id: taskId }], tasks: doc.tasks, reservations: [reserved] }), onDemand: true,
      }
      return { doc: { ...doc, handoffs: pruneHandoffs([...handoffRecords(doc), request]) }, request }
    })
    if (done.code !== undefined) return unstarted(done.code)
    if (done.request === undefined) return answered(done, taskId, { session: { sessionId: done.sessionId, started: false } })
    const results = await handoffs.run(done.request.requestId)
    const result = results[done.request.items.findIndex((item) => item.taskId === taskId)]
    if (result?.ok !== true) return unstarted(result?.code ?? HANDOFF.code.failed)
    return answered(done, taskId, { session: { sessionId: result.taskSessionId, started: true } })
  }

  /**
   * Stops the task's work: the latch first, so nothing the board queues restarts it, then its own Session's turn, then
   * every attached worker's. Bindings, open requests and pending worker requests stay as they are. Each outcome is
   * reported as it was; an unreachable worker is named, never claimed stopped.
   */
  async function stop({ taskId }, scope) {
    const done = await board.write((doc, at) => {
      const task = managed(doc, taskId, scope)
      const stopped = hasTaskSession(task) ? managerStopped(doc, taskId, at) : doc
      return {
        doc: withActivity(stopped, taskId, ACTIVITY.exchange, EXCHANGE_TEXT.activity.stopped, at), workers: activeBindings(doc, taskId),
        identity: { taskSessionId: task.taskSessionId, generation: task[TASK_SESSION.generationField] ?? TASK_SESSION.firstGeneration },
      }
    })
    const lead = await stopTaskSession(instance, taskId, done.identity)
    const sessions = await Promise.all(done.workers.map(async (binding) => ({
      sessionId: binding.sessionId, targetId: binding.targetId, stopped: await controlSession(instance, binding, HOST.sessionStop, STOP_REASON),
    })))
    return answered(done, taskId, { ...(lead === undefined ? {} : { taskSession: lead }), sessions })
  }

  /** Lifts the manager's own stop and tells the Task to go on, in one write. */
  const resume = exchange((doc, task, { text }, at, issue) => {
    const lifted = withActivity(managerResumed(doc, task.id), task.id, ACTIVITY.exchange, EXCHANGE_TEXT.activity.resumed, at)
    return sendMessage(lifted, lifted.tasks.find((item) => item.id === task.id), { text: text ?? EXCHANGE_TEXT.resumed }, at, issue)
  })

  const RUN = Object.freeze({
    [TASK_ACTION.start]: start, [TASK_ACTION.message]: exchange(sendMessage), [TASK_ACTION.answer]: exchange(answerRequest),
    [TASK_ACTION.escalate]: exchange(escalateRequest), [TASK_ACTION.stop]: stop, [TASK_ACTION.resume]: resume,
  })

  return Object.freeze({
    async manage(args, scope) {
      const { action, ...rest } = actionArgs(args, ACTION_FIELDS)
      return RUN[action](rest, scope)
    },
    /** The Task asks its manager; `taskId` is the caller's verified binding (task-entries.js). */
    ask: ({ taskId, question, stepId }) => board.write((doc, at) => {
      const task = doc.tasks.find((item) => item.id === taskId)
      if (task === undefined) throw refusal(CODE.notFound, FIELD.taskId)
      const { doc: next, exchange: entry } = askManager(doc, task, { question, stepId }, at, newId)
      return { doc: next, requestId: entry.id }
    }),
  })
}
