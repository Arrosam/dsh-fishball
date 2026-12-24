/**
 * A plugin's news for one task (docs/design/remove-script-watch §5): `manager.enqueueWake({taskId, key})`. It says only that
 * something changed. The words are core's own, so nothing a plugin writes can pass for the owner's instruction, an answer
 * or an approval, and the task verifies the change itself.
 *
 * Only what the operator granted by exact package, Project and task (the `pluginWakes` setting, none by default) is taken in,
 * and the grant and the task's Project are read again before the hand-over (`guard`): what no longer matches is withdrawn,
 * never sent somewhere else. It waits while the task is closing, stopped or paused, and goes to the task's own Session when
 * the task got one meanwhile (the owner, 2026-12-24: such news must arrive). The queue keeps one identity of such a record
 * across lanes and at most one unsettled record per plugin and task (queue.js appendTo).
 */
import { originOfProducer, WAKE_ORIGIN, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { isProjectId, isTaskId } from '../manager/roles.js'
import { validTaskStanding } from '../task-admission.js'
import { WAKE_DRIVER } from './driver.js'
import { isTaskWake, TASK_WAKE, WakeRefusal } from './notices.js'
import { taskTarget } from './store.js'

const { standing: STANDING } = WAKE_DRIVER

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
 * @param options.queue - the open queue (queue.js `readdress`).
 * @param options.grants - `() => unknown`: the `pluginWakes` setting now; anything but a list of grants grants nothing.
 */
export function createTaskWakes({ port, recipients, queue, grants }) {
  const grantsOf = (source, taskId) => {
    const list = grants()
    return Array.isArray(list) ? list.filter((grant) => grant?.package === source && grant.taskId === taskId) : []
  }
  /** Whether `record`'s source still may wake its task in its Project there; undefined: it waits, or moves to the task's own Session. */
  function current(record, opened) {
    const { source, target, payloadRef: { taskId, projectId } } = record
    const held = port()
    if (held.taskProjectId(taskId) !== projectId || !grantsOf(source, taskId).some((grant) => grant.projectId === projectId)) return false
    const { taskSessionId, generation, stopped, closing } = held.taskStanding(taskId)
    // What the lane's Session took in before a crash is looked at first: one that is not live is opened for it, but not into a close.
    if (taskSessionId !== null && target.kind !== 'task' && opened !== true) return opened === undefined && closing !== true ? true : undefined
    // A binding never changes, so only a record that waits with the Project or main can find another recipient.
    if (taskSessionId !== null && target.kind !== 'task') return void queue.readdress(record, taskTarget(taskSessionId), { taskId, generation }).catch(() => {})
    return stopped !== true && closing !== true && held.taskHeld(taskId) === false ? true : undefined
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
      if (recipients.standing(target).state !== STANDING.current) refuse(WAKE_REFUSAL.unavailable)
      assertLive()
      const event = {
        origin: WAKE_ORIGIN.plugin, source: caller, key: TASK_WAKE.keyOf(taskId, key), wake: true,
        summary: TASK_WAKE.summary(caller, taskId), payloadRef: { taskId, projectId, key },
      }
      await (own ? recipients.enqueueForTask(taskId, event) : recipients.enqueueForProject(projectId, event, taskId))
    },
    /** `lane` (recipients.js standing) which also checks each such record again (driver.js recordVerdict). */
    guard: (lane) => Object.freeze({ ...lane, vet: (record, opened) => !isTaskWake(record) || current(record, opened) }),
  })
}
