/**
 * A plugin's news for one task (docs/design/remove-script-watch §5): `manager.enqueueWake({taskId, key})`. It says only that
 * something changed. The words are core's own, so nothing a plugin writes can pass for the owner's instruction, an answer
 * or an approval, and the task verifies the change itself.
 *
 * Only what the operator granted by exact package, Project and task (the `pluginWakes` setting, none by default) is taken in,
 * and the grant, the task's Project and its recipient are read again before the hand-over (`guard`): what no longer
 * matches is withdrawn, never sent somewhere else. The queue keeps one identity of such a record across lanes and at most
 * one unsettled record per plugin and task (queue.js appendTo).
 */
import { originOfProducer, WAKE_ORIGIN, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { isProjectId, isTaskId } from '../manager/roles.js'
import { validTaskStanding } from '../task-admission.js'
import { WAKE_DRIVER } from './driver.js'
import { isTaskWake, TASK_WAKE, WakeRefusal } from './notices.js'

const { standing: STANDING, heldReason: HELD } = WAKE_DRIVER

/** The input's own fields when it is exactly `{taskId, key}` in valid form, else undefined. */
function fieldsOf(raw) {
  try {
    const input = JSON.parse(JSON.stringify(raw))
    return Object.keys(input).length === TASK_WAKE.fields.length && isTaskId(input.taskId) && TASK_WAKE.key.test(input.key)
      && typeof input.key === 'string' ? input : undefined
  } catch { return undefined }
}

/**
 * @param options.port - `() => FishballTaskSessionPort|undefined`: the board port core holds now.
 * @param options.recipients - recipients.js: addressing, the lanes' standing and the enqueue of a task or Project.
 * @param options.grants - `() => unknown`: the `pluginWakes` setting now; anything but a list of grants grants nothing.
 */
export function createTaskWakes({ port, recipients, grants }) {
  const grantsOf = (source, taskId) => {
    const list = grants()
    return Array.isArray(list) ? list.filter((grant) => grant?.package === source && grant.taskId === taskId) : []
  }
  /** Whether `source` still may wake the record's task in its Project there, and `target` is still where that goes; undefined: wait. */
  function current({ source, payloadRef: { taskId, projectId } }, target) {
    const held = port()
    if (held.taskProjectId(taskId) !== projectId || !grantsOf(source, taskId).some((grant) => grant.projectId === projectId)) return false
    const { taskSessionId, stopped } = held.taskStanding(taskId)
    if (taskSessionId === null ? target.kind === 'task' : target.sessionId !== taskSessionId) return false
    return stopped !== true && held.taskHeld(taskId) === false ? true : undefined
  }
  return Object.freeze({
    /** `caller`, `member`, `assertLive`: notices.js callerOf; `closed()`: whether core closed. Every check reads one board state. */
    async enqueue(raw, { caller, member, assertLive, closed }) {
      const refuse = (code) => { throw new WakeRefusal(code, member) }
      const { taskId, key } = fieldsOf(raw) ?? refuse(WAKE_REFUSAL.invalid)
      // The grant comes first, so a caller without one learns nothing about the task.
      const granted = grantsOf(caller, taskId)
      if (originOfProducer(caller) !== WAKE_ORIGIN.plugin || granted.length === 0) refuse(WAKE_REFUSAL.invalid)
      if (closed()) refuse(WAKE_REFUSAL.closed)
      const held = port()
      const read = (method) => { try { return held[method](taskId) } catch { return refuse(WAKE_REFUSAL.unavailable) } }
      const task = read('taskStanding')
      if (task === null) refuse(TASK_WAKE.refusal.notFound)
      const projectId = read('taskProjectId')
      if (!validTaskStanding(task) || !isProjectId(projectId)) refuse(WAKE_REFUSAL.unavailable)
      if (!granted.some((grant) => grant.projectId === projectId)) refuse(WAKE_REFUSAL.invalid)
      if (task.closing === true) refuse(WAKE_REFUSAL.unavailable)
      if (!task.open) refuse(TASK_WAKE.refusal.closed)
      if (task.stopped === true || read('taskHeld') !== false) refuse(WAKE_REFUSAL.unavailable)
      const own = task.taskSessionId !== null
      let target
      try { target = own ? recipients.targetOfTask(taskId) : recipients.targetOfProject(projectId) } catch {
        if (!own) void recipients.projectWaits(projectId)
        refuse(WAKE_REFUSAL.unavailable)
      }
      const lane = recipients.standing(target)
      // A task whose brief is still on its way takes the news behind it, like any other input.
      if (lane.state !== STANDING.current && lane.reason !== HELD.briefPending) refuse(WAKE_REFUSAL.unavailable)
      assertLive()
      const event = {
        origin: WAKE_ORIGIN.plugin, source: caller, key: TASK_WAKE.keyOf(taskId, key), wake: true,
        summary: TASK_WAKE.summary(caller, taskId), payloadRef: { taskId, projectId, key },
      }
      await (own ? recipients.enqueueForTask(taskId, event) : recipients.enqueueForProject(projectId, event, taskId))
    },
    /** `lane` (recipients.js standing of `target`) which also checks each such record again (driver.js recordVerdict). */
    guard: (target, lane) => Object.freeze({ ...lane, vet: (record) => !isTaskWake(record) || current(record, target) }),
  })
}
