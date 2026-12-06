/** What the board services share: new IDs, the Store interface, and the task lookups and answer shapes. */
import { randomUUID } from 'node:crypto'
import { CODE } from './constants/transitions.js'
import { checkVersion, invalid, refusal } from './input.js'
import { isClosed } from './close.js'

export const newId = (prefix) => prefix + randomUUID()
export const taskIn = (doc, taskId) => {
  if (typeof taskId !== 'string') invalid('taskId')
  const task = doc.tasks.find((item) => item.id === taskId)
  if (!task) throw refusal(CODE.notFound, 'taskId')
  return task
}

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

export const sessionsOut = (results) => results.map(({ binding, outcome }) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome }))

/** The services' Store: `write(fn)` is one write (`fn(doc, at)` → `{doc?, ...result}`), then an edge evaluation. */
export function boardStore({ store, scheduler, now }) {
  async function write(fn) {
    const { after, result } = await store.change((doc) => fn(doc, now()))
    void scheduler.evaluate()
    return { ok: true, revision: after.revision, ...result }
  }
  const writeEntry = (change, answerOf) => write((doc, at) => {
    const { doc: next, id } = change(doc, at)
    return { doc: next, ...answerOf(next, id) }
  })
  return Object.freeze({ read: store.read, change: store.change, canWrite: store.canWrite, now, write, writeEntry })
}

/** The owner's resume (a message of theirs, or the settings route) lifts the Stop latch; nothing when not paused. */
export const unpaused = (doc) => (doc.paused ? { doc: { ...doc, paused: null } } : {})