/**
 * Wake recipients (DESIGN §41.2, split task Q03): which Agent each destination's wakes are handed to, and the
 * one entry by which a task's wakes are addressed. The driver (driver.js) keeps one lane per destination; this
 * module decides what may occupy a lane:
 * - main (`MAIN_TARGET`): the manager session, activated on demand (manager/session.js `activate`);
 * - a task (`{kind: 'task', sessionId}`): the task's original ordinary Session, and only an Agent core
 *   role-initialised as a task (S03 `setupTask`). It is prepared in that setup, before DSH releases any queued
 *   input, bound once DSH has published it, and unbound when that Agent is disposed. No other Agent, the
 *   manager's included, is ever bound to a task lane, and a task Agent is never bound to main's.
 * A task's wakes are addressed by the board's committed task -> Session binding (T03: the held task port's
 * `taskSessionIdFor`), never by a task number found in content and never by falling back to main: without a
 * binding the enqueue is refused. Each lane then takes, builds and settles only its own records (driver.js), so
 * a direct owner input drains only the lane of the Session it was typed into and stays native input itself.
 * S05: a cold task lane is activated through `activateTask`, which resumes the task's original Session by its id
 * under the same role composition (the manager's session is never activated for a task). Without that port the
 * lane waits quietly (`WAKE_DRIVER.awaitBinding`) for its Session's publication, which binds the lane and checks it.
 * W03: a connector work event is addressed by the board's active binding of the worker that raised it
 * (`ownerOfWork`), then by that task's Session as above. PS1-WORKER: when that task has no Session of its own, by its
 * owning Project's lane instead (`enqueueForProject`, stamped `{projectId, taskId}`; p_default's lane is main's).
 * Q04: an address is not a permission to deliver. Each task record is stamped at enqueue with the task's delivery
 * identity (`{taskId, generation}`, the board port's `taskStanding`), and `standing(target)` answers, every time the
 * driver is about to activate, hand over, admit or resume on a task lane, whether that Session still receives that
 * identity: the binding, the generation, closure and DSH's archive are read again then, never carried over from the
 * moment a batch was taken.
 */
import { WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { MCP, PROJECT_SESSION, REASON } from '../../contracts/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { isProjectId, isTaskId } from '../manager/roles.js'
import { PROJECT_RECORD, projectRecordOf, projectSessionAvailable } from '../manager/project-message.js'
import { createTaskAdmission, TASK_ADMISSION, validTaskStanding } from '../task-admission.js'
import { WAKE_DRIVER } from './driver.js'
import { MAIN_TARGET, projectTarget, taskTarget, wakeRefusal } from './store.js'

/**
 * - `unbindLabel`: the effect that unbinds a task Agent's lane when that Agent is disposed;
 * - `bindFailed`: background log line (printf) of a publication that could not bind; never a payload.
 * - `reason` (Q04): why a task lane is not current (`standing`): its standing could not be read (`unavailable`), the
 *   Session is no longer its task's (`unbound`: the binding moved, or no task holds it), the task is closed or closing
 *   (`closed`), or DSH archived the Session (`archived`).
 */
export const WAKE_RECIPIENTS = Object.freeze({
  unbindLabel: 'fishball-core: task wake binding',
  bindFailed: 'a task session could not be bound to its wake lane (%s); its wakes wait unbound',
  projectUnbindLabel: 'fishball-core: project wake binding',
  projectWaitsFailed: 'the board could not be told that a project needs a start (%s)',
  projectBindFailed: 'a project session could not be bound to its wake lane (%s); its wakes wait unbound',
  reason: Object.freeze({ unavailable: WAKE_DRIVER.inputAllowedHeldReason, unbound: 'unbound', closed: 'closed', archived: 'archived' }),
})

/** No start is known to run (events/starts.js), for a composition without the guarded start. */
const NO_STARTS = Object.freeze({ inFlight: () => false, undoneTask: () => undefined, lostTask: () => undefined })
/** What the acceptance ledger knows of a worker (events/answers.js), for a composition without one: nothing. */
const NO_HISTORY = Object.freeze({ handedOverSince: () => false, routedTask: () => undefined, seenBefore: () => false })
const { standing: STANDING } = WAKE_DRIVER
const heldFor = (reason) => Object.freeze({ state: STANDING.held, reason })
const UNAVAILABLE = heldFor(WAKE_RECIPIENTS.reason.unavailable)
const CLOSED = heldFor(WAKE_RECIPIENTS.reason.closed)
const ARCHIVED = heldFor(WAKE_RECIPIENTS.reason.archived)
const UNBOUND = Object.freeze({ state: STANDING.retired, reason: WAKE_RECIPIENTS.reason.unbound })
/** S04a: the brief is not yet admitted in the task Session; later input waits behind it (kept outside the Q04 enum). */
const BRIEF_REASON = WAKE_DRIVER.heldReason.briefPending
const BRIEF_PENDING = heldFor(BRIEF_REASON)
/** PS1-WORKER: its manager or the owner stopped the task: nothing queued, a worker's event included, restarts it; the owner may still type there. */
const STOPPED = heldFor(WAKE_DRIVER.heldReason.stopped)
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const DEFAULT_PROJECT = PROJECT_SESSION.defaultProjectId

/**
 * @param options.driver - the wake driver (driver.js `createWakeDriver`).
 * @param options.queue - the open queue (queue.js `createWakeQueue`).
 * @param options.port - `() => FishballTaskSessionPort|undefined`: the task port core holds now (main/index.js).
 * @param options.activateMain - `() => Promise<object>`: the manager's background activation.
 * @param [options.activateTask] - `(target: {kind: 'task', sessionId: string}) => Promise<object>`: S05 resume of a
 *   task's original Session by id; default resolves `WAKE_DRIVER.awaitBinding` (wait for publication).
 * @param [options.activateProject] - `(target: {kind: 'project', sessionId: string}) => Promise<object>`: PS1 resume of a
 *   Project's original Session by id; default resolves `WAKE_DRIVER.awaitBinding` (wait for publication).
 * @param [options.logger] - `{warn}` background log (the driver's).
 * @param [options.boardStarting] - `() => boolean`: whether a live board opened its queue capability (board.js
 *   `opened`), so its task port is coming; default never.
 * @param [options.archived] - `(sessionId) => boolean`: whether DSH archived that Session (its workspace registry);
 *   default never. DSH's own pre-step gate is not relied on: an archived Session can still be driven directly.
 * @param [options.briefPending] - `(sessionId) => boolean`: S04a task-brief gate; true while that task Session's
 *   first brief is not yet admitted in its history, so its wake lane is held and later inputs wait behind it.
 * @param [options.admission] - L00 task-admission.js instance; default builds one over `port` and `archived`.
 * @returns {Readonly<{activate(target: object): Promise<object>, prepareTask(agentCtx: object, live: object): void,
 *   publishTask(live: object): void, targetOfTask(taskId: string): object, enqueueForTask(taskId: string, events: object|object[]): Promise<void>,
 *   ownerOfWork(event: object): {taskId: string, stepId: string|null, bindingId: string}|null, standing(target: object): object}>}
 *   - `activate`: the driver's `activate` port. Main activates the manager; a task target calls `activateTask`
 *     (S05 resumes task Sessions) and never activates main.
 *   - `isTaskAgent`: whether core's task role setup prepared `live` (recipients.js tasks): only such an Agent may
 *     occupy a task lane.
 *   - `prepareTask`: in the task role setup of `live` (agentCtx: its Agent scope), after `setupTask`: the driver's
 *     restored-input housekeeping for its lane, and its unbinding when the Agent is disposed. It throws what that
 *     housekeeping throws (a queue refusal), which rolls the creation back as any setup rejection does.
 *   - `publishTask`: once DSH has published `live`, binds it to its own lane; an Agent `prepareTask` never saw (or
 *     one already disposed) is not bound. Never throws (createTaskSessions `published`): a failed bind is logged
 *     and leaves the lane unbound, so its wakes stay pending for that Session and never go to main.
 *   - `targetOfTask`: the destination of `taskId`'s original Session. Throws `wake-invalid` for a blank id, an
 *     unknown or unbound task (null) or a malformed answer, `wake-unavailable` while no port that reads bindings
 *     is held or its read throws.
 *   - `enqueueForTask`: records one CoreWakeInput or an array (queue.js `enqueue`, all or none) for `taskId`'s
 *     Session. Rejects with the refusals above, `wake-invalid` when an input names a target of its own (the
 *     destination is the binding's alone) or a delivery identity of its own, `wake-unavailable` when the port's
 *     `taskStanding` is missing, throws or does not confirm that binding, or the queue's own refusal. Each record is
 *     stamped `delivery: {taskId, generation}` (Q04), the identity the driver later requires of the lane.
 *   - `ownerOfWork(event)` (W03): the task owning the worker that raised a connector `event` (`sourceSessionId` on
 *     the event's own target epoch, the held port's `workOwner`), as `{taskId, stepId, bindingId}` when that task has
 *     its own Session (its lane), or `{taskId, stepId, bindingId, projectId}` when it has none (PS1-WORKER: the lane of
 *     the task's owning Project session, `enqueueForProject`; p_default's is main's). A worker no task holds any more is
 *     its last non-Default task's Project's, marked `detached` (`formerOwner`); while a start is in flight on its target it
 *     is not decided. Null for main: no worker, one that never worked for a task, a port without `taskProjectId` (a board that predates Projects); also null with no board at all
 *     (no port, none starting) or a port without `workOwner`, since no worker can then be bound to a task. Throws `wake-unavailable` while the
 *     board is starting but has not registered its port yet (`boardStarting`; the board registers it only after
 *     core's connector recovery), or the port's read throws or answers malformed: the owner is then not guessed
 *     (events/delivery.js waits for the port).
 *   - `standing(target)` (Q04): the driver's `standing` port, read anew at each use. Main is always current. A task
 *     lane is `retired` (`unbound`) when its Session is no task's or its task now names another Session: its
 *     records can never be delivered there; `held` while the task is closed or closing, the Session is archived, or
 *     the standing cannot be read (no port, a missing method, a throw, a malformed answer): each of these can change
 *     back (a refused close, a reopen, an unarchive, the port's registration), so nothing is withdrawn for it;
 *     otherwise `current` with `identity: {taskId, generation}`.
 */
export function createWakeRecipients({ driver, queue, port, activateMain, activateTask = async () => WAKE_DRIVER.awaitBinding, activateProject = async () => WAKE_DRIVER.awaitBinding, logger, boardStarting = () => false, archived = () => false, briefPending = () => false, starts = NO_STARTS, history = NO_HISTORY, admission = createTaskAdmission({ port, archived }) }) {
  /** Task Agents prepared by their role setup and not yet disposed: the only Agents a task lane accepts. */
  const tasks = new WeakSet()
  /** Project Agents prepared by their role setup and not yet disposed: the only Agents a project lane accepts. */
  const projects = new WeakSet()

  /** The Project a task currently belongs to, from the board port's live task read (undefined when unreadable). */
  function taskProjectOf(held, taskId, task) {
    try {
      if (typeof held?.taskProjectId === 'function') {
        const projectId = held.taskProjectId(taskId)
        if (typeof projectId === 'string' && projectId !== '') return projectId
      }
      if (task !== null && typeof task === 'object' && typeof task.projectId === 'string' && task.projectId !== '') return task.projectId
    } catch { return undefined }
    return undefined
  }

  /**
   * Whether a Project-lane manager record's task stamp is still deliverable: the task must still
   * exist, be open/not closing, and belong to `projectId`. `false` is a definite stale stamp
   * (withdraw); `undefined` is unreadable (hold the record without delivering it).
   */
  function taskAcceptable(projectId, taskId, held) {
    if (!isTaskId(taskId) || !plain(held) || typeof held.taskStanding !== 'function') return undefined
    let task
    try { task = held.taskStanding(taskId) } catch { return undefined }
    if (task === null) return false
    if (!validTaskStanding(task)) return undefined
    if (task.closing === true || task.open !== true) return false
    const owner = taskProjectOf(held, taskId, task)
    if (owner === undefined) return undefined
    return owner === projectId
  }

  /** Main's lane: unstamped records stay main's; Default Project stamps require their task still in p_default. */
  function mainStanding() {
    return Object.freeze({
      state: STANDING.current,
      accepts(record) {
        if (record?.delivery === undefined) return true
        if (record.delivery.projectId !== DEFAULT_PROJECT) return false
        if (record.delivery.taskId === null) return true
        return taskAcceptable(DEFAULT_PROJECT, record.delivery.taskId, port())
      },
    })
  }

  /** A Project lane's current standing, identity and per-record task stamp check. */
  function projectLaneStanding(sessionId) {
    const held = port()
    if (!plain(held) || typeof held.projectIdForSession !== 'function') return UNAVAILABLE
    let projectId
    try { projectId = held.projectIdForSession(sessionId) } catch { return UNAVAILABLE }
    if (projectId === null || projectId === undefined) return UNBOUND
    if (!isProjectId(projectId) || projectId === DEFAULT_PROJECT) return UNBOUND
    const found = projectRecordOf(held, projectId)
    if (found.state === PROJECT_RECORD.state.unknown) return UNBOUND
    if (found.state !== PROJECT_RECORD.state.ok) return UNAVAILABLE
    const record = found.record
    if (record.sessionId !== sessionId) return UNBOUND
    if (!projectSessionAvailable(record)) return UNAVAILABLE
    let isArchived
    try { isArchived = archived(sessionId) === true } catch { return UNAVAILABLE }
    if (isArchived) return ARCHIVED
    return Object.freeze({
      state: STANDING.current,
      identity: Object.freeze({ projectId }),
      accepts(entry) {
        const delivery = entry?.delivery
        if (!plain(delivery) || delivery.projectId !== projectId || !Object.hasOwn(delivery, 'taskId')) return false
        if (delivery.taskId === null) return true
        return taskAcceptable(projectId, delivery.taskId, held)
      },
    })
  }

  function targetOfTask(taskId) {
    if (!isTaskId(taskId)) throw wakeRefusal(WAKE_REFUSAL.invalid)
    const held = port()
    // A held FishballTaskPort without the session read cannot answer, as no port cannot: the board is not loaded.
    if (typeof held?.taskSessionIdFor !== 'function') throw wakeRefusal(WAKE_REFUSAL.unavailable)
    let sessionId
    try { sessionId = held.taskSessionIdFor(taskId) } catch (error) { throw wakeRefusal(WAKE_REFUSAL.unavailable, error) }
    // null (unknown or unbound) and anything that is not an id are refused by taskTarget: no destination, never main.
    return taskTarget(sessionId)
  }

  /** The destination of a Project's manager facts/messages: p_default resolves to main at call time, never stored. */
  function targetOfProject(projectId) {
    if (!isProjectId(projectId)) throw wakeRefusal(WAKE_REFUSAL.invalid)
    if (projectId === DEFAULT_PROJECT) return MAIN_TARGET
    const held = port()
    if (!plain(held)) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    const found = projectRecordOf(held, projectId)
    if (found.state === PROJECT_RECORD.state.unavailable) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    if (found.state !== PROJECT_RECORD.state.ok || !projectSessionAvailable(found.record)) throw wakeRefusal(WAKE_REFUSAL.invalid)
    if (typeof held.projectIdForSession === 'function') {
      let boundProject
      try { boundProject = held.projectIdForSession(found.record.sessionId) } catch { throw wakeRefusal(WAKE_REFUSAL.unavailable) }
      if (boundProject !== projectId) throw wakeRefusal(WAKE_REFUSAL.invalid)
    }
    return projectTarget(found.record.sessionId)
  }
  /** The held port's `taskStanding(taskId)`, checked (`validTaskStanding`); throws `wake-unavailable` when it cannot answer. */
  function standingOfTask(held, taskId) {
    if (typeof held?.taskStanding !== 'function') throw wakeRefusal(WAKE_REFUSAL.unavailable)
    let task
    try { task = held.taskStanding(taskId) } catch (error) { throw wakeRefusal(WAKE_REFUSAL.unavailable, error) }
    if (!validTaskStanding(task)) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    return task
  }

  function taskLaneStanding(sessionId) {
    const verdict = admission.admitSession(sessionId, { taskSession: true })
    if (verdict.ok) {
      let waitingBrief
      try { waitingBrief = briefPending(sessionId) === true } catch { return UNAVAILABLE }
      if (waitingBrief) return BRIEF_PENDING
      if (verdict.stopped === true) return STOPPED
      return Object.freeze({ state: STANDING.current, identity: Object.freeze({ taskId: verdict.taskId, generation: verdict.generation }) })
    }
    switch (verdict.reason) {
      case TASK_ADMISSION.reason.unbound:
      case TASK_ADMISSION.reason.bindingChanged:
      case TASK_ADMISSION.reason.notTask: return UNBOUND
      case TASK_ADMISSION.reason.archived: return ARCHIVED
      case TASK_ADMISSION.reason.closing:
      case TASK_ADMISSION.reason.closed: return CLOSED
      default: return UNAVAILABLE
    }
  }

  /**
   * The Project a worker no task holds any more last worked for (the owner, 2026-12-22: a non-Default task's worker never
   * wakes main, late events after a detach or close included), as a `detached` owner; null for main: it never held a
   * task, that task is gone or Default's, or the owner handed the session to Fishball since.
   */
  function formerOwner(held, event, sessionId) {
    if (event.type === MCP.eventTypes.handover || typeof held.taskProjectId !== 'function') return null
    const undone = starts.undoneTask(event.source, sessionId)
    const worker = { targetId: event.source.targetId, endpointEpoch: event.source.endpointEpoch, sessionId }
    let last
    let projectId
    try {
      last = held.lastWork?.(worker) ?? null
      if (undone !== undefined && !(last?.endedAt > undone.endedAt)) last = { ...undone, stepId: null, bindingId: null }
      // No binding explains it: an event of it already routed to a task does, else a start whose answer was lost.
      const other = last === null ? history.routedTask(worker) ?? lostStart(event, sessionId, worker) : undefined
      if (other !== undefined) last = { ...other, stepId: null, bindingId: null }
      projectId = last === null ? null : held.taskProjectId(last.taskId)
    } catch (error) { throw wakeRefusal(WAKE_REFUSAL.unavailable, error) }
    if (last === null || !isProjectId(projectId) || projectId === DEFAULT_PROJECT) return null
    if (history.handedOverSince({ ...worker, since: last.endedAt })) return null
    return Object.freeze({ taskId: last.taskId, stepId: last.stepId, bindingId: last.bindingId, projectId, detached: true })
  }

  /** Projects the board was told of as waiting for a start. */
  const waitingProjects = new Set()
  function ofProject(taskId) {
    try { return port()?.taskProjectId?.(taskId) !== DEFAULT_PROJECT } catch { return true }
  }

  /** The task whose lost start made the event's session (events/starts.js); undefined when none did or it is not certain. */
  function lostStart(event, sessionId, worker) {
    if (event.type === undefined) return undefined
    const found = starts.lostTask(event.source, sessionId, event.payload?.title, (at) => history.seenBefore(worker, at))
    if (found?.waiting === true) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    return found?.task
  }

  return Object.freeze({
    /**
     * Whether an event that is nobody's (`ownerOfWork` null) comes from a session a lost start may have made, without proof:
     * main is told of it, but may neither answer nor direct that session (events/answers.js `uncertain`).
     */
    uncertainWork(event) {
      const sessionId = event?.sourceSessionId
      if (typeof sessionId !== 'string' || event.type === MCP.eventTypes.handover) return false
      const worker = { targetId: event.source.targetId, endpointEpoch: event.source.endpointEpoch, sessionId }
      if (port()?.lastWork?.(worker) || history.routedTask(worker) !== undefined || starts.undoneTask(event.source, sessionId) !== undefined) return false
      return starts.lostTask(event.source, sessionId, event.payload?.title, (at) => history.seenBefore(worker, at))?.uncertain?.some((taskId) => ofProject(taskId)) === true
    },
    /** Whether `taskId` is a non-Default Project's, or cannot be told: main manages Default's own tasks, lost starts included. */
    ofProject,
    /**
     * The non-Default Project's former worker `sessionId` (`formerOwner`) for main's own orders; null when it is none.
     * Throws `wake-unavailable` while that cannot be told.
     */
    formerWork({ targetId, endpointEpoch, sessionId }) {
      const held = port()
      if (typeof held?.workOwner !== 'function') return null
      return formerOwner(held, { source: { targetId, endpointEpoch } }, sessionId)
    },
    async activate(target) {
      if (target === MAIN_TARGET) return activateMain()
      if (target?.kind === 'project') return activateProject(target)
      return activateTask(target)
    },
    isTaskAgent: (live) => tasks.has(live),
    isProjectAgent: (live) => projects.has(live),
    prepareTask(agentCtx, live) {
      const target = taskTarget(live.id)
      // Installed first: Cordis refuses an effect on a disposed scope, so a disposed Agent is never prepared. The
      // driver unbinds only its own binding, so a later Agent of the same Session keeps the lane.
      agentCtx.effect(() => () => {
        tasks.delete(live)
        driver.unbind(live, target)
      }, WAKE_RECIPIENTS.unbindLabel)
      driver.prepare(live, target)
      tasks.add(live)
    },
    publishTask(live) {
      if (!tasks.has(live)) return
      const target = taskTarget(live.id)
      // A failed bind leaves no binding behind (driver.js `bind`), so the lane stays unbound and its wakes pending.
      try { driver.bind(live, target) } catch (error) { logger?.warn(WAKE_RECIPIENTS.bindFailed, codeOf(error)) }
    },
    prepareProject(agentCtx, live) {
      const target = projectTarget(live.id)
      agentCtx.effect(() => () => {
        projects.delete(live)
        driver.unbind(live, target)
      }, WAKE_RECIPIENTS.projectUnbindLabel)
      driver.prepare(live, target)
      projects.add(live)
    },
    publishProject(live) {
      if (!projects.has(live)) return
      const target = projectTarget(live.id)
      try { driver.bind(live, target) } catch (error) { logger?.warn(WAKE_RECIPIENTS.projectBindFailed, codeOf(error)) }
    },
    targetOfTask,
    targetOfProject,
    ownerOfWork(event) {
      const sessionId = event?.sourceSessionId
      if (typeof sessionId !== 'string' || sessionId === '') return null
      const held = port()
      // Starting, or withdrawn while it rebinds: the owner is unknown, not "none"; the event waits for the port.
      if (held === undefined && boardStarting()) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      if (typeof held?.workOwner !== 'function' || typeof held.taskSessionIdFor !== 'function') return null
      let owner
      try { owner = held.workOwner({ targetId: event.source.targetId, endpointEpoch: event.source.endpointEpoch, sessionId }) } catch (error) {
        throw wakeRefusal(WAKE_REFUSAL.unavailable, error)
      }
      if (owner === null) {
        // A start in flight may be about to attach this very worker: wait for it (events/starts.js), never guess main.
        if (starts.inFlight(event.source)) throw wakeRefusal(WAKE_REFUSAL.unavailable)
        return formerOwner(held, event, sessionId)
      }
      if (!isTaskId(owner?.taskId) || typeof owner.bindingId !== 'string' || !(owner.stepId === null || typeof owner.stepId === 'string')) {
        throw wakeRefusal(WAKE_REFUSAL.unavailable)
      }
      const work = { taskId: owner.taskId, stepId: owner.stepId, bindingId: owner.bindingId }
      // The one rule for "has its own Session" is the addressing one: a task `targetOfTask` refuses `wake-invalid` has
      // none; an unreadable port (`wake-unavailable`) is passed on. A bound task Session keeps priority.
      try {
        targetOfTask(owner.taskId)
        return Object.freeze(work)
      } catch (error) {
        if (error?.code !== WAKE_REFUSAL.invalid) throw error
      }
      // PS1-WORKER: a task without its own Session is managed by its owning Project session, so its worker's events go
      // to that Project's lane (`projectId`; p_default's is main's, resolved at enqueue), never to main for a
      // non-Default Project. A board without `taskProjectId` predates Projects: all its tasks are main's, as before.
      if (typeof held.taskProjectId !== 'function') return null
      // A task being closed takes nothing in and still holds its worker for a moment: who the event is for is told once
      // the close has ended (or was refused), so it waits instead of being queued and withdrawn again and again.
      if (typeof held.taskStanding === 'function' && standingOfTask(held, owner.taskId)?.closing === true) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      let projectId
      try { projectId = held.taskProjectId(owner.taskId) } catch (error) { throw wakeRefusal(WAKE_REFUSAL.unavailable, error) }
      // The bound task exists, so a missing or malformed Project is an unreadable answer, not "no Project".
      if (!isProjectId(projectId)) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      return Object.freeze({ ...work, projectId })
    },
    async enqueueForTask(taskId, events) {
      const target = targetOfTask(taskId)
      const inputs = Array.isArray(events) ? events : [events]
      if (inputs.some((event) => event?.target !== undefined || event?.delivery !== undefined)) throw wakeRefusal(WAKE_REFUSAL.invalid)
      // Read in the same synchronous run as the binding above, so both describe one board state.
      const task = standingOfTask(port(), taskId)
      if (task?.taskSessionId !== target.sessionId) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      const delivery = Object.freeze({ taskId, generation: task.generation })
      await queue.enqueue(inputs.map((event) => ({ ...event, target, delivery })))
    },
    /**
     * PS1: record one Project-lane fact batch for `projectId`'s lane (p_default -> main), each
     * record stamped `delivery: {projectId, taskId}` ({taskId:null} for a project-level record).
     */
    /**
     * A worker's event could not go to `projectId`'s lane: when only a start lets that Project's session run, the board is
     * told that something waits, once until the Project took one (`enqueueForProject`).
     */
    async projectWaits(projectId) {
      const held = port()
      if (typeof held?.projectWaiting !== 'function') return
      // Read as it is: one that was never started has no session record to check (null status).
      let status
      try {
        const record = held.projectHandoffState?.(projectId)
        status = record?.status
        // The board takes back a notice main had not read when the Project was archived, so it is told anew once the Project is back.
        if (typeof record?.sessionId === 'string' && archived(record.sessionId) === true) { waitingProjects.delete(projectId); return }
      } catch { return }
      if (waitingProjects.has(projectId)) return
      if (projectId === DEFAULT_PROJECT || (status !== null && status !== PROJECT_SESSION.status.startFailed)) return
      waitingProjects.add(projectId)
      try { if ((await held.projectWaiting({ projectId }))?.ok !== true) waitingProjects.delete(projectId) } catch (error) {
        waitingProjects.delete(projectId)
        logger?.warn(WAKE_RECIPIENTS.projectWaitsFailed, codeOf(error))
      }
    },
    async enqueueForProject(projectId, events, taskId = null) {
      if (!isProjectId(projectId) || !(taskId === null || taskId === undefined || isTaskId(taskId))) throw wakeRefusal(WAKE_REFUSAL.invalid)
      const target = targetOfProject(projectId)
      const inputs = Array.isArray(events) ? events : [events]
      if (inputs.some((event) => event?.target !== undefined || event?.delivery !== undefined)) throw wakeRefusal(WAKE_REFUSAL.invalid)
      const delivery = Object.freeze({ projectId, taskId: taskId ?? null })
      waitingProjects.delete(projectId)
      await queue.enqueue(inputs.map((event) => ({ ...event, target, delivery })))
    },
    /** Board-callable withdrawal of one task's queued Project-lane facts when the task moves away. */
    async withdrawForProjectTask(projectId, taskId) {
      if (!isProjectId(projectId) || !isTaskId(taskId)) throw wakeRefusal(WAKE_REFUSAL.invalid)
      const target = targetOfProject(projectId)
      return driver.retireDelivery(target, Object.freeze({ projectId, taskId }), REASON.deliveryRetired)
    },
    standing(target) {
      if (target === MAIN_TARGET || target?.kind === 'main') return mainStanding()
      if (target?.kind === 'project') return projectLaneStanding(target.sessionId)
      return taskLaneStanding(target.sessionId)
    },
  })
}
