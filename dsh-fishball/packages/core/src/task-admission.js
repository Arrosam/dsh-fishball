/**
 * Task delivery admission (DESIGN §41.2, split task L00): the one decision every path into a task's own
 * Session consults, keyed by the task, its committed Session binding and its generation, and by whether a
 * whole-task close is in flight or the Session is archived. The board owns that state (`taskStanding`); this
 * module reads it synchronously at each use and never caches a decision. A refusal is a value
 * `{ok: false, reason, taskId, bindingId, generation}` so each caller can map it to its own boundary: the wake
 * driver holds or retires, DSH's schedule resolver and the agent send gate refuse, and the pre-step gate rejects.
 *
 * Only a verified owner reopen changes the board's open state and advances the generation (L07/L08); ordinary
 * messages, schedules and automatic recovery never do. A reopened new generation is admitted; records and input
 * of an older generation or binding are refused.
 */
import { isTaskId } from './manager/roles.js'
import { TASK_SESSION } from './manager/task-session.js'

export const TASK_ADMISSION = Object.freeze({
  /** Why an input is admitted or refused; one vocabulary for driver, schedule, agent and pre-step boundaries. */
  reason: Object.freeze({
    admitted: 'admitted',
    /** The session is not a task's own Session (main or another ordinary Session). */
    notTask: 'not-task',
    unbound: 'unbound',
    bindingChanged: 'binding-changed',
    generationChanged: 'generation-changed',
    closing: 'closing',
    closed: 'closed',
    archived: 'archived',
    /** No board port (or one without the admission reads) is held: there is no task state to consult. */
    absent: 'absent',
    unavailable: 'unavailable',
  }),
  errorName: 'TaskAdmissionRefusal',
  errorCode: 'task-admission-refused',
  log: Object.freeze({
    refused: 'task delivery refused for session %s (%s)',
    inboxPurged: 'task session %s: %d input(s) removed while %s',
  }),
})

/** A refusal thrown at a boundary that cannot return a value (schedule resolution, agent input, resume). */
export class TaskAdmissionRefusal extends Error {
  constructor(result, detail) {
    super(`task delivery refused (${result.reason}${detail === undefined ? '' : ': ' + detail})`)
    this.name = TASK_ADMISSION.errorName
    this.code = TASK_ADMISSION.errorCode
    this.reason = result.reason
    this.taskId = result.taskId ?? null
    this.bindingId = result.bindingId ?? null
    this.generation = result.generation ?? null
  }
}

export const taskAdmissionError = (result, detail) => new TaskAdmissionRefusal(result, detail)

const refused = (reason, extra = {}) => Object.freeze({ ok: false, reason, ...extra })
const admitted = (taskId, task) => Object.freeze({
  ok: true, reason: TASK_ADMISSION.reason.admitted, taskId,
  bindingId: task.taskSessionId ?? null, generation: task.generation,
})
/** A well-formed board `taskStanding` answer (contracts `TaskStanding`). `closing` is L00's additive field. */
export const validTaskStanding = (task) => task === null || (typeof task === 'object'
  && (task.taskSessionId === null || typeof task.taskSessionId === 'string')
  && Number.isSafeInteger(task.generation) && typeof task.open === 'boolean'
  && (task.closing === undefined || typeof task.closing === 'boolean'))
const isTaskSessionId = (sessionId) => typeof sessionId === 'string' && sessionId.startsWith(TASK_SESSION.sessionPrefix)

/**
 * @param options.port - `() => FishballTaskSessionPort|undefined`: the task port the board holds now.
 * @param options.archived - `(sessionId) => boolean`: whether DSH's workspace registry lists the Session archived.
 * @returns the admission boundary: `admitTask`, `admitSession`, `isTaskSession`.
 */
export function createTaskAdmission({ port, archived = () => false }) {
  const heldPort = () => { try { return port() } catch { return undefined } }
  function standingOf(taskId) {
    const held = heldPort()
    if (typeof held?.taskStanding !== 'function') return { error: TASK_ADMISSION.reason.absent }
    let task
    try { task = held.taskStanding(taskId) } catch { return { error: TASK_ADMISSION.reason.unavailable } }
    if (!validTaskStanding(task)) return { error: TASK_ADMISSION.reason.unavailable }
    if (task === null) return { error: TASK_ADMISSION.reason.unbound }
    return { task }
  }
  function archivedNow(sessionId) {
    if (sessionId === null || sessionId === undefined) return false
    try { return archived(sessionId) === true } catch { return undefined }
  }
  function judge(taskId, task, { sessionId, bindingId, generation } = {}) {
    const identity = { taskId, bindingId: task.taskSessionId ?? null, generation: task.generation }
    if (sessionId !== undefined && task.taskSessionId !== sessionId) return refused(TASK_ADMISSION.reason.bindingChanged, identity)
    if (bindingId !== undefined && task.taskSessionId !== bindingId) return refused(TASK_ADMISSION.reason.bindingChanged, identity)
    if (task.closing === true) return refused(TASK_ADMISSION.reason.closing, identity)
    if (task.open !== true) return refused(TASK_ADMISSION.reason.closed, identity)
    const archivedState = archivedNow(task.taskSessionId ?? sessionId)
    if (archivedState === undefined) return refused(TASK_ADMISSION.reason.unavailable, identity)
    if (archivedState) return refused(TASK_ADMISSION.reason.archived, identity)
    if (generation !== undefined && task.generation !== generation) return refused(TASK_ADMISSION.reason.generationChanged, identity)
    return admitted(taskId, task)
  }
  /** Admit one input named by its task, binding and generation (generation optional for inputs without one). */
  function admitTask(taskId, options = {}) {
    if (!isTaskId(taskId)) return refused(TASK_ADMISSION.reason.unbound)
    const found = standingOf(taskId)
    return found.error === undefined ? judge(taskId, found.task, options) : refused(found.error)
  }
  /** Whether `sessionId` is a task Session (bound to a task now, or still carrying the task-session prefix). */
  function isTaskSession(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return false
    const held = heldPort()
    if (typeof held?.taskIdForSession === 'function') {
      try {
        const taskId = held.taskIdForSession(sessionId)
        if (taskId !== null) return isTaskId(taskId) || isTaskSessionId(sessionId)
      } catch { /* fall through to the prefix */ }
    }
    return isTaskSessionId(sessionId)
  }
  /** Admit input directed at `sessionId`; `taskSession` marks a known task Session so a lost binding is refused. */
  function admitSession(sessionId, { generation, taskSession = false } = {}) {
    const knownTask = taskSession || isTaskSessionId(sessionId)
    if (typeof sessionId !== 'string' || sessionId === '') return refused(knownTask ? TASK_ADMISSION.reason.unbound : TASK_ADMISSION.reason.notTask)
    const held = heldPort()
    if (typeof held?.taskIdForSession !== 'function' || typeof held?.taskStanding !== 'function') {
      return knownTask ? refused(TASK_ADMISSION.reason.absent) : refused(TASK_ADMISSION.reason.notTask)
    }
    let taskId
    try { taskId = held.taskIdForSession(sessionId) } catch { return knownTask ? refused(TASK_ADMISSION.reason.unavailable) : refused(TASK_ADMISSION.reason.notTask) }
    if (taskId === null) return refused(knownTask ? TASK_ADMISSION.reason.unbound : TASK_ADMISSION.reason.notTask)
    if (!isTaskId(taskId)) return refused(knownTask ? TASK_ADMISSION.reason.unavailable : TASK_ADMISSION.reason.notTask)
    const found = standingOf(taskId)
    if (found.error !== undefined) return refused(found.error, { taskId })
    return judge(taskId, found.task, { sessionId, generation })
  }
  return Object.freeze({ admitTask, admitSession, isTaskSession })
}
