/**
 * What the board services (service.js and the close, review, procedure and project services) share:
 * new record IDs, the board as their one Store interface (read, the one write that evaluates the
 * scheduler's edge after it, the raw change for bookkeeping), and the task and session shapes their
 * answers use. Each service takes only the parts it needs.
 */
import { randomUUID } from 'node:crypto'
import { CODE } from './constants/transitions.js'
import { checkVersion, invalid, refusal } from './input.js'
import { isClosed } from './close.js'

export const newId = (prefix) => prefix + randomUUID()

/** The task `taskId` names on `doc`, else invalid (not a string) or NOT_FOUND at `taskId`. */
export const taskIn = (doc, taskId) => {
  if (typeof taskId !== 'string') invalid('taskId')
  const task = doc.tasks.find((item) => item.id === taskId)
  if (!task) throw refusal(CODE.notFound, 'taskId')
  return task
}

/** The task `taskId` names at the version the caller read (`expectedVersion`, when given). */
export const taskAt = (doc, taskId, expectedVersion) => {
  const task = taskIn(doc, taskId)
  checkVersion(task, expectedVersion)
  return task
}

/** The open task at the caller's version: a closed task takes no session and no step change; reopening it is the owner's (TASK_CLOSED). */
export const openTaskIn = (doc, taskId, expectedVersion) => {
  const task = taskAt(doc, taskId, expectedVersion)
  if (isClosed(task)) throw refusal(CODE.taskClosed, 'taskId')
  return task
}

/** A close's session outcomes as the tools and routes answer them. */
export const sessionsOut = (results) => results.map(({ binding, outcome }) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome }))

/**
 * The Store interface of the services over the board store (store.js) and the scheduler.
 * `write(fn)`: one write, `fn(doc, at)` returns `{doc?, ...result}`; then an edge evaluation.
 */
export function boardStore({ store, scheduler, now }) {
  async function write(fn) {
    const { after, result } = await store.change((doc) => fn(doc, now()))
    void scheduler.evaluate()
    return { ok: true, revision: after.revision, ...result }
  }
  /** A write of one record (`change(doc, at)` → `{doc, id}`) answered with `answerOf(doc, id)`'s fields. */
  const writeEntry = (change, answerOf) => write((doc, at) => {
    const { doc: next, id } = change(doc, at)
    return { doc: next, ...answerOf(next, id) }
  })
  return Object.freeze({ read: store.read, change: store.change, canWrite: store.canWrite, now, write, writeEntry })
}

/** The owner's resume (a message of theirs, or the settings route) lifts the Stop latch; nothing when not paused. */
export const unpaused = (doc) => (doc.paused ? { doc: { ...doc, paused: null } } : {})
