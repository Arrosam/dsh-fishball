/**
 * What a Project manager does with one direct task's own Session, its engineering lead (PS1-WORKER; approved PS1-ADVISOR
 * report, 2026-12-22): start it, talk to it, answer or escalate its requests, stop and resume it. The manager never
 * starts, briefs or redirects a worker itself; `stop` is its safety action over a task's running work, not a take-over.
 * Every action re-checks inside its write that the task is directly in the caller's Project (`scope`, trusted).
 */
import { EXCHANGE_LIMIT, EXCHANGE_TEXT, TASK_ACTION } from './constants/exchanges.js'
import { HOST } from './constants/host.js'
import { ID, TASK_SESSION } from './constants/persistence.js'
import { isClosed, isWatching, WATCH_STATE } from './constants/statuses.js'
import { ACTIVITY } from './constants/presentation.js'
import { CODE } from './constants/transitions.js'
import { taskInScope } from './board.js'
import { managerResumed, managerStopped, newId } from './board-context.js'
import { controlSession, stopTaskSession } from './close.js'
import { gaveUp, triedAgain, turnFailed } from './failures.js'
import { answerRequest, askManager, checkNotOwnerStopped, escalateRequest, sendMessage } from './exchanges.js'
import { HANDOFF, handoffRecords, isStartFailed, markOnDemand, newHandoffRequest, openHandoffOf, pruneHandoffs } from './handoff.js'
import { actionArgs, refusal } from './input.js'
import { activeBindings, hasTaskSession, withActivity } from './tasks.js'
import { isManagerStopped } from './wake.js'
import { WATCH_TARGET } from './constants/prompt-watch.js'
import { isPromptWatch, isScheduledWatch } from './watch/classification.js'

const FIELD = Object.freeze({ taskId: 'taskId' })
/** Each action's fields; any other is refused by name. */
const ACTION_FIELDS = Object.freeze({
  [TASK_ACTION.start]: ['action', 'taskId'], [TASK_ACTION.stop]: ['action', 'taskId'], [TASK_ACTION.resume]: ['action', 'taskId', 'text'],
  [TASK_ACTION.message]: ['action', 'taskId', 'text'], [TASK_ACTION.answer]: ['action', 'taskId', 'requestId', 'text'],
  [TASK_ACTION.escalate]: ['action', 'taskId', 'requestId', 'reason', 'ownerQuestion'],
})
/** Whether a task may have a Session: not an old scheduled watch, nor a watching task whose watch wakes its Project or does not run. */
const startable = (task) => !isScheduledWatch(task) && !(isWatching(task) && isPromptWatch(task) && (task.watch.target !== WATCH_TARGET.task || task.watch.state !== WATCH_STATE.armed))
const STOP_REASON = "Stopped by the task's Project manager"

/**
 * @param {{store: object, board: object, handoffs: {run(requestId: string): Promise<object[]>}, instance: () => object|undefined, taskOut: (id: string) => object}} options
 * @returns {{manage(args: object, scope: {projectId: string}): Promise<object>, ask(args: {taskId: string, question: string, stepId?: string}): Promise<object>}}
 */
export function createTaskLead({ store, board, handoffs, instance, taskOut }) {
  /** The open direct task the caller manages, as committed in this write. */
  function managed(doc, taskId, scope) {
    const task = taskInScope(doc, taskId, FIELD.taskId, scope)
    if (isClosed(task)) throw refusal(CODE.taskClosed, FIELD.taskId)
    return task
  }
  /** A start that did not happen, with core's own handoff code: a value, since the board's refusals list only its codes (input.js). */
  const unstarted = (code) => ({ ok: false, code, field: FIELD.taskId })
  const answered = (done, taskId, extra) => ({ ok: true, revision: done.revision, ...extra, task: taskOut(taskId) })
  /**
   * The manager's words to a task the owner stopped are refused, so nothing of the manager's waits behind the owner's Stop.
   * Words accepted before that Stop stay queued and are delivered once, after the owner continues the task.
   */
  const unlessOwnerStopped = (change) => (doc, task, ...rest) => {
    checkNotOwnerStopped(doc, task, FIELD.taskId)
    return change(doc, task, ...rest)
  }
  /** One exchange (exchanges.js) written on the managed task. */
  const exchange = (change) => async ({ taskId, ...args }, scope) => {
    const done = await board.write((doc, at) => {
      const { doc: next, exchange: entry, blockId } = change(doc, managed(doc, taskId, scope), args, at, newId)
      return { doc: next, ...(entry === undefined ? {} : { exchangeId: entry.id }), ...(blockId === undefined ? {} : { blockId }) }
    })
    // Its words wait behind the brief; one that failed before being taken in is sent again now, or they never move.
    const pending = openHandoffOf(store.read(), taskId)
    const again = pending !== undefined && (isStartFailed(pending.item) || turnFailed(store.read(), taskId))
    const [sent] = again ? await handoffs.run(pending.requestId, (item) => item.taskId === taskId, { answered: true }) : []
    return answered(done, taskId, { ...(sent !== undefined && sent.ok !== true ? { start: sent } : {}), ...(done.exchangeId ? { exchangeId: done.exchangeId } : {}), ...(done.blockId ? { blockId: done.blockId } : {}) })
  }

  /**
   * Gives the task its own Session on demand, through the same journaled handoff a new card's automatic one uses
   * (handoff.js): one reserved id per task, retried under that id after a failure, and nothing done for a task already led.
   * `byManager`: the manager made this start itself and hears its failure here; a watch's first check did not, so its manager is told.
   */
  async function start({ taskId }, scope, byManager = true) {
    const done = await board.write((doc, at) => {
      const task = managed(doc, taskId, scope)
      if (!hasTaskSession(task) && !startable(task)) throw refusal(CODE.watchNoTaskSession, FIELD.taskId)
      checkNotOwnerStopped(doc, task, FIELD.taskId)
      const pending = openHandoffOf(doc, taskId)
      // A bound Session whose brief is only queued is already started; one whose last try failed is tried again.
      // So is one whose first turn failed before its brief was taken in (an unavailable model): the brief goes again.
      const unbriefed = pending !== undefined && turnFailed(doc, taskId)
      if (hasTaskSession(task) && !(pending !== undefined && isStartFailed(pending.item)) && !unbriefed) {
        const led = { sessionId: task.taskSessionId, started: false }
        // It has its brief, but its last turn ended with an error or it gave up: starting it again is telling it to go on.
        const words = gaveUp(doc, taskId) ? EXCHANGE_TEXT.startedAfterGiveUp : turnFailed(doc, taskId) ? EXCHANGE_TEXT.restarted : undefined
        return words === undefined ? led : { ...led, started: true, doc: sendMessage(doc, task, { text: words }, at, newId).doc }
      }
      // Only this task's own item: its batch mates may have failed, been closed or moved to another manager. A start asked
      // for again also lifts a stop that met the earlier, unfinished one.
      if (pending !== undefined) return { doc: markOnDemand(triedAgain(managerResumed(doc, taskId), taskId), pending, task), requestId: pending.requestId }
      const requestId = newId(ID.handoffRequest)
      const reserved = instance()?.[HANDOFF.member]?.reserve?.({ requestId, position: 0 })
      if (typeof reserved?.sessionId !== 'string' || reserved.sessionId === '') return { code: HANDOFF.code.unavailable }
      const request = newHandoffRequest({ requestId, at, project: { id: task.project_id }, created: [{ id: taskId }], tasks: doc.tasks, reservations: [reserved] })
      const journaled = { ...managerResumed(doc, taskId), handoffs: pruneHandoffs([...handoffRecords(doc), request]) }
      return { doc: markOnDemand(journaled, { requestId, item: request.items[0] }, task), requestId }
    })
    if (done.code !== undefined) return unstarted(done.code)
    if (done.requestId === undefined) return answered(done, taskId, { session: { sessionId: done.sessionId, started: done.started } })
    const [result] = await handoffs.run(done.requestId, (item) => item.taskId === taskId, { answered: byManager })
    if (result?.ok !== true) return unstarted(result?.code ?? HANDOFF.code.failed)
    return answered(done, taskId, { session: { sessionId: result.taskSessionId, started: true } })
  }

  /**
   * Stops the task's work: the latch first, so nothing the board queues restarts it, then its own Session's turn, then
   * every attached worker's. Bindings, open requests and pending worker requests stay as they are. Each outcome is
   * reported as it was; an unreachable worker is named, never claimed stopped.
   */
  async function stopNow({ taskId }, scope) {
    const done = await board.write((doc, at) => {
      const task = managed(doc, taskId, scope)
      // A start still in flight is latched too: the handoff stops the Session once it is there (handoff.js).
      const stopped = hasTaskSession(task) || openHandoffOf(doc, taskId) !== undefined ? managerStopped(doc, taskId, at) : doc
      return {
        doc: withActivity(stopped, taskId, ACTIVITY.exchange, EXCHANGE_TEXT.activity.stopped, at), workers: activeBindings(doc, taskId),
        identity: { taskSessionId: task.taskSessionId, generation: task[TASK_SESSION.generationField] ?? TASK_SESSION.firstGeneration },
      }
    })
    const lead = await stopTaskSession(instance, taskId, done.identity)
    // Read again right before each call: a worker detached, handed to another task, or whose task moved to another manager
    // since the stop was written is no longer this stop's to touch.
    const mine = (binding) => {
      const doc = store.read()
      return activeBindings(doc, taskId).some((item) => item.bindingId === binding.bindingId) && doc.tasks.some((task) => task.id === taskId && task.project_id === scope.projectId)
    }
    const sessions = await Promise.all(done.workers.map(async (binding) => ({
      sessionId: binding.sessionId, targetId: binding.targetId,
      ...(mine(binding) ? { stopped: await controlSession(instance, binding, HOST.sessionStop, STOP_REASON) } : { stopped: false, transferred: true }),
    })))
    return answered(done, taskId, { ...(lead === undefined ? {} : { taskSession: lead }), sessions })
  }
  /**
   * The stops in progress, by task. A resume, a detach or a move of that task waits for them (`settled`), so a stop call
   * still on its way never lands on work that was resumed or handed over after it. With none in progress `settled` answers undefined at once, so
   * a caller that waits only then keeps its place in the write queue.
   */
  const stops = new Map()
  const settled = (taskId) => (stops.has(taskId) ? stopEnded(taskId) : undefined)
  async function stopEnded(taskId) {
    const deadline = AbortSignal.timeout(EXCHANGE_LIMIT.stopWaitMs)
    const expired = new Promise((_resolve, reject) => {
      deadline.addEventListener('abort', () => reject(refusal(CODE.unavailable, FIELD.taskId, undefined, { hint: EXCHANGE_TEXT.stopRunning })), { once: true })
    })
    expired.catch(() => {})
    while (stops.has(taskId)) await Promise.race([stops.get(taskId).catch(() => {}), expired])
  }
  async function stop(args, scope) {
    await settled(args.taskId)
    const run = stopNow(args, scope)
    stops.set(args.taskId, run)
    try { return await run } finally { if (stops.get(args.taskId) === run) stops.delete(args.taskId) }
  }

  /** Lifts the manager's own stop and tells the Task to go on, in one write. */
  const resumeNow = exchange((doc, task, { text }, at, issue) => {
    checkNotOwnerStopped(doc, task, FIELD.taskId)
    if (hasTaskSession(task) && !isManagerStopped(doc, task.id)) throw refusal(CODE.notManagerStopped, FIELD.taskId, undefined, { hint: EXCHANGE_TEXT.notStopped })
    const lifted = withActivity(managerResumed(doc, task.id), task.id, ACTIVITY.exchange, EXCHANGE_TEXT.activity.resumed, at)
    return sendMessage(lifted, lifted.tasks.find((item) => item.id === task.id), { text: text ?? EXCHANGE_TEXT.resumed }, at, issue)
  })

  const resume = async (args, scope) => { await settled(args.taskId); return resumeNow(args, scope) }

  const RUN = Object.freeze({
    [TASK_ACTION.start]: start, [TASK_ACTION.message]: exchange(unlessOwnerStopped(sendMessage)), [TASK_ACTION.answer]: exchange(unlessOwnerStopped(answerRequest)),
    [TASK_ACTION.escalate]: exchange(escalateRequest), [TASK_ACTION.stop]: stop, [TASK_ACTION.resume]: resume,
  })

  return Object.freeze({
    async manage(args, scope) {
      const { action, ...rest } = actionArgs(args, ACTION_FIELDS)
      return RUN[action](rest, scope)
    },
    settled,
    /** The first check of a watching task without a Session (prompt-watch.js): starting that Session is the check. */
    firstCheck: (taskId) => start({ taskId }, undefined, false),
    /** The Task asks its manager; `taskId` is the caller's verified binding (task-entries.js). */
    ask: ({ taskId, question, stepId }) => board.write((doc, at) => {
      const task = doc.tasks.find((item) => item.id === taskId)
      if (task === undefined) throw refusal(CODE.notFound, FIELD.taskId)
      const { doc: next, exchange: entry } = askManager(doc, task, { question, stepId }, at, newId)
      return { doc: next, requestId: entry.id }
    }),
  })
}
