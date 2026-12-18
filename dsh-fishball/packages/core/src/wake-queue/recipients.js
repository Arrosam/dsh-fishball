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
 * (`ownerOfWork`), then by that task's Session as above.
 * Q04: an address is not a permission to deliver. Each task record is stamped at enqueue with the task's delivery
 * identity (`{taskId, generation}`, the board port's `taskStanding`), and `standing(target)` answers, every time the
 * driver is about to activate, hand over, admit or resume on a task lane, whether that Session still receives that
 * identity: the binding, the generation, closure and DSH's archive are read again then, never carried over from the
 * moment a batch was taken.
 */
import { WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { codeOf } from '../events/diagnostics.js'
import { isTaskId } from '../manager/roles.js'
import { WAKE_DRIVER } from './driver.js'
import { MAIN_TARGET, taskTarget, wakeRefusal } from './store.js'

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
  reason: Object.freeze({ unavailable: 'unavailable', unbound: 'unbound', closed: 'closed', archived: 'archived' }),
})

const { standing: STANDING } = WAKE_DRIVER
const MAIN_STANDING = Object.freeze({ state: STANDING.current })
const heldFor = (reason) => Object.freeze({ state: STANDING.held, reason })
const UNAVAILABLE = heldFor(WAKE_RECIPIENTS.reason.unavailable)
const CLOSED = heldFor(WAKE_RECIPIENTS.reason.closed)
const ARCHIVED = heldFor(WAKE_RECIPIENTS.reason.archived)
const UNBOUND = Object.freeze({ state: STANDING.retired, reason: WAKE_RECIPIENTS.reason.unbound })
/** S04a: the brief is not yet admitted in the task Session; later input waits behind it (kept outside the Q04 enum). */
const BRIEF_REASON = 'brief-pending'
const BRIEF_PENDING = heldFor(BRIEF_REASON)

/** A well-formed `taskStanding` answer (contracts `TaskStanding`), or null; anything else is not one. */
const validStanding = (task) => task === null || (typeof task === 'object'
  && (task.taskSessionId === null || typeof task.taskSessionId === 'string')
  && Number.isSafeInteger(task.generation) && typeof task.open === 'boolean')

/**
 * @param options.driver - the wake driver (driver.js `createWakeDriver`).
 * @param options.queue - the open queue (queue.js `createWakeQueue`).
 * @param options.port - `() => FishballTaskSessionPort|undefined`: the task port core holds now (main/index.js).
 * @param options.activateMain - `() => Promise<object>`: the manager's background activation.
 * @param [options.activateTask] - `(target: {kind: 'task', sessionId: string}) => Promise<object>`: S05 resume of a
 *   task's original Session by id; default resolves `WAKE_DRIVER.awaitBinding` (wait for publication).
 * @param [options.logger] - `{warn}` background log (the driver's).
 * @param [options.boardStarting] - `() => boolean`: whether a live board opened its queue capability (board.js
 *   `opened`), so its task port is coming; default never.
 * @param [options.archived] - `(sessionId) => boolean`: whether DSH archived that Session (its workspace registry);
 *   default never. DSH's own pre-step gate is not relied on: an archived Session can still be driven directly.
 * @param [options.briefPending] - `(sessionId) => boolean`: S04a task-brief gate; true while that task Session's
 *   first brief is not yet admitted in its history, so its wake lane is held and later inputs wait behind it.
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
 *     the event's own target epoch, the held port's `workOwner`), as `{taskId, stepId, bindingId}`, or null for
 *     main: no worker, an unbound one, or a task without its own Session (until S04 gives every task one, such a
 *     task's workers stay main's, as before W03); also null with no board at all (no port, none starting) or a
 *     port without `workOwner`, since no worker can then be bound to a task. Throws `wake-unavailable` while the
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
export function createWakeRecipients({ driver, queue, port, activateMain, activateTask = async () => WAKE_DRIVER.awaitBinding, logger, boardStarting = () => false, archived = () => false, briefPending = () => false }) {
  /** Task Agents prepared by their role setup and not yet disposed: the only Agents a task lane accepts. */
  const tasks = new WeakSet()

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

  /** The held port's `taskStanding(taskId)`, checked (`validStanding`); throws `wake-unavailable` when it cannot answer. */
  function standingOfTask(held, taskId) {
    if (typeof held?.taskStanding !== 'function') throw wakeRefusal(WAKE_REFUSAL.unavailable)
    let task
    try { task = held.taskStanding(taskId) } catch (error) { throw wakeRefusal(WAKE_REFUSAL.unavailable, error) }
    if (!validStanding(task)) throw wakeRefusal(WAKE_REFUSAL.unavailable)
    return task
  }

  function taskLaneStanding(sessionId) {
    const held = port()
    if (typeof held?.taskIdForSession !== 'function') return UNAVAILABLE
    let taskId
    try { taskId = held.taskIdForSession(sessionId) } catch { return UNAVAILABLE }
    if (taskId === null) return UNBOUND
    if (!isTaskId(taskId)) return UNAVAILABLE
    let task
    try { task = standingOfTask(held, taskId) } catch { return UNAVAILABLE }
    if (task === null || task.taskSessionId !== sessionId) return UNBOUND
    if (!task.open) return CLOSED
    let gone
    try { gone = archived(sessionId) === true } catch { return UNAVAILABLE }
    if (gone) return ARCHIVED
    let waitingBrief
    try { waitingBrief = briefPending(sessionId) === true } catch { return UNAVAILABLE }
    if (waitingBrief) return BRIEF_PENDING
    return Object.freeze({ state: STANDING.current, identity: Object.freeze({ taskId, generation: task.generation }) })
  }

  return Object.freeze({
    async activate(target) {
      if (target === MAIN_TARGET) return activateMain()
      return activateTask(target)
    },
    isTaskAgent: (live) => tasks.has(live),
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
    targetOfTask,
    ownerOfWork(event) {
      const sessionId = event?.sourceSessionId
      if (typeof sessionId !== 'string' || sessionId === '') return null
      const held = port()
      if (held === undefined && boardStarting()) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      if (typeof held?.workOwner !== 'function' || typeof held.taskSessionIdFor !== 'function') return null
      let owner
      try { owner = held.workOwner({ targetId: event.source.targetId, endpointEpoch: event.source.endpointEpoch, sessionId }) } catch (error) {
        throw wakeRefusal(WAKE_REFUSAL.unavailable, error)
      }
      if (owner === null) return null
      if (!isTaskId(owner?.taskId) || typeof owner.bindingId !== 'string' || !(owner.stepId === null || typeof owner.stepId === 'string')) {
        throw wakeRefusal(WAKE_REFUSAL.unavailable)
      }
      // The one rule for "has its own Session" is the addressing one: a task `targetOfTask` refuses `wake-invalid` has
      // none, so its worker stays main's; an unreadable port (`wake-unavailable`) is passed on.
      try { targetOfTask(owner.taskId) } catch (error) {
        if (error?.code === WAKE_REFUSAL.invalid) return null
        throw error
      }
      return Object.freeze({ taskId: owner.taskId, stepId: owner.stepId, bindingId: owner.bindingId })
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
    standing(target) {
      return target === MAIN_TARGET ? MAIN_STANDING : taskLaneStanding(target.sessionId)
    },
  })
}
