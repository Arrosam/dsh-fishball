/**
 * The board's queue capability (owner-approved design docs/design/wake-queue, card O; audit B2):
 * what fishball-taskboard, a separate package, may do with core's wake queue beyond the public
 * `manager.enqueueWake`: its one-time import of pre-queue board notices, its source view and (L02) its facts
 * addressed to one task's own Session, and (B05) the turn ends of every task Session's own lane.
 */
import { WAKE_ORIGIN, WAKE_PRODUCER, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { NOTICES, observeProducers, ownedRegistration, WakeRefusal, callerOf, mapInputs, wakeInputOf } from './notices.js'
import { messageIdOf } from './queue.js'
import { WAKE_STORE, wakeRefusal } from './store.js'

/**
 * The board's queue capability (createBoardQueue), an additive `fishballInstance` member (apiVersion 2)
 * that fishball-taskboard restates (its BOARD_QUEUE). Only the board producer may use it; core fixes
 * what it can write:
 * - `member`: the instance member's name; `open`/`setSource`/`enqueueForTask`/`onTaskTurnEnd` its methods, named in
 *   refusals (`listenerMessage`: the TypeError of a non-function listener);
 * - `producer`: the board's producer id (fishball-shared WAKE_PRODUCER), which the caller's real
 *   package must be;
 * - `migration`: the name its one-time import is recorded under in the queue (the board store's
 *   domain, fishball-taskboard STORE.domain), never the caller's choice;
 * - `viewLabel`: the effect that drops its source view with the board plugin.
 * - `turnEndLabel`: the effect that drops its task turn-end listener with the board plugin (B05).
 */
export const BOARD_QUEUE = Object.freeze({
  member: 'boardQueue',
  open: 'boardQueue.open', setSource: 'boardQueue.setSource', enqueueForTask: 'boardQueue.enqueueForTask', onTaskTurnEnd: 'boardQueue.onTaskTurnEnd',
  enqueueForProject: 'boardQueue.enqueueForProject', withdrawProjectTask: 'boardQueue.withdrawProjectTask', onProjectTurnEnd: 'boardQueue.onProjectTurnEnd',
  producer: Object.keys(WAKE_PRODUCER).find((id) => WAKE_PRODUCER[id] === WAKE_ORIGIN.board),
  migration: 'fishball_task_scopes_v4',
  viewLabel: 'fishball-core: board source view',
  turnEndLabel: 'fishball-core: board task turn-end listener',
  projectTurnEndLabel: 'fishball-core: board project turn-end listener',
  listenerMessage: 'boardQueue.onTaskTurnEnd requires a listener function',
  projectListenerMessage: 'boardQueue.onProjectTurnEnd requires a listener function',
  viewMethods: Object.freeze(['isCurrent', 'isObsolete', 'present', 'settle']),
})

/**
 * Authenticate a call on a board-only instance member (boardQueue, taskSessions): the traced caller
 * (`callerOf` over `service`, the member object) must be the board producer, else `wake-invalid`.
 * @returns the caller options (`callerOf`).
 */
export function boardCallerOf(ctx, service, self, member) {
  const options = callerOf(ctx, service, self, member)
  if (options.caller !== BOARD_QUEUE.producer) throw new WakeRefusal(WAKE_REFUSAL.invalid, member)
  return options
}

/**
 * The turn ends of every task Session's own lane, each tagged with that task's id (B05): core's task role setup
 * `publish`es each lane's driver turn fact (`ManagerTurnEnd`) with the setup identity's `taskId`, and the board
 * subscribes through `boardQueue.onTaskTurnEnd`. Main's turn ends never pass here (they stay `manager.onTurnEnd`'s).
 * A throwing listener is logged with `warn` and never keeps the fact from another listener.
 */
function createTurns(warn, field) {
  const listeners = new Set()
  return Object.freeze({
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish(key, fact) {
      const tagged = Object.freeze({ ...fact, [field]: key })
      for (const listener of listeners) {
        try { listener(tagged) } catch (error) { warn(error) }
      }
    },
  })
}
export const createTaskTurns = (warn) => createTurns(warn, 'taskId')
export const createProjectTurns = (warn) => createTurns(warn, 'projectId')

/**
 * The board's queue capability (`fishballInstance.boardQueue`, BOARD_QUEUE). Instance identity only
 * says which Fishball a caller means, never which plugin calls, so each method authenticates its
 * traced caller (`callerOf`) as the board producer and refuses anything else `wake-invalid`:
 * - `open()`: once the notice journal is imported, the board's one-time migration only: an import
 *   recorded under core's own name (BOARD_QUEUE.migration) whose every occurrence is checked as the
 *   board's own public input (`wakeInputOf`: its source is the caller, its origin derived, board),
 *   plus the journal-ownership and pending-ownership lookups. The queue's unrestricted import
 *   coordinator never leaves core.
 * - `setSource(view)`: registers, replaces or (undefined) withdraws the board's source view. A
 *   registered view is also withdrawn when the registering plugin's context goes away.
 * A missing view must defer board work, not authorize it or acknowledge its outcomes.
 * - `enqueueForTask(taskId, events)` (split task L02): the board's facts for one task's own Session, such as the owner's
 *   send-back. Each occurrence is checked as the board's own public input exactly as `manager.enqueueWake` checks it
 *   (`wakeInputOf`), so an input naming a target or delivery identity of its own is `wake-invalid`; the queue write is
 *   Q03's one task entry (recipients.js `enqueueForTask`, passed in as `enqueueForTask`): addressed by the board's
 *   committed binding and stamped with the task's delivery identity, all or none, never main's lane.
 * `boardChanged()` is called on each change of the board's view: a work event whose lane was not addressable (its Project
 * had no Session yet) is then tried again, without waiting for another event.
 * `opened(isLive)` (W03) is told of each authenticated `open()` call, with that caller's liveness: the board is then
 * starting and will register its task port, so work events wait for it instead of going to main
 * (wake-queue/recipients.js `ownerOfWork`).
 * - `taskRecoverable(taskId)` (S05, returned by `open()`): whether the held task's lane is free of pending,
 *   continuable, executing or in-flight handoff work, so a restart recovery fact may be queued for it now. Read-only,
 *   synchronous; false for anything else or when the board's binding is not readable.
 * - `onTaskTurnEnd(listener)` (B05): `listener({...ManagerTurnEnd, taskId})` for every turn end of each task Session's
 *   own lane (`taskTurns`, createTaskTurns), while the registering board context lives; returns the unsubscribe. The
 *   board's follow-ups and Stop for one task come only from that task's own turn ends, never another Session's.
 */
export function createBoardQueue({ ctx, driver, queue, migration, journal, imported, warn, enqueueForTask, taskTurns, taskRecoverable = () => false, opened = () => {}, boardChanged = () => {}, enqueueForProject, withdrawProjectTask, projectTurns }) {
  observeProducers(ctx)
  const board = (record) => record.origin === WAKE_ORIGIN.board
  const pendingOwned = (dedupeKey) => queue.pending().some((record) => board(record) && record.key === dedupeKey)
  const boardCaller = (self, member) => boardCallerOf(ctx, service, self, member)
  /** One occurrence as the board's own public input (`wakeInputOf`: its source is the caller), refused unless board-origin. */
  function boardInputOf(event, caller, member) {
    const input = wakeInputOf(event, { caller, member })
    if (!board(input)) throw new WakeRefusal(WAKE_REFUSAL.invalid, member)
    return input
  }
  /** A collected board source with each occurrence checked as the board's own input; the coordinator checks the rest. */
  function boardOnly(collected, caller) {
    const inputOf = (event) => boardInputOf(event, caller, BOARD_QUEUE.open)
    const { events, quarantined } = collected ?? {}
    if (!Array.isArray(events)) throw new WakeRefusal(WAKE_REFUSAL.invalid, BOARD_QUEUE.open)
    return { events: mapInputs(events, BOARD_QUEUE.open, (item) => ({ legacyId: item?.legacyId, event: inputOf(item?.event) })), quarantined }
  }
  let registration
  // A fiber stops being live before Cordis finishes running its disposers.
  const currentView = () => registration?.isLive() ? registration.view : undefined
  driver.registerSource({
    origin: WAKE_ORIGIN.board,
    isCurrent: (record) => currentView()?.isCurrent(record) === true,
    present: (record, siblings) => currentView()?.present(record, siblings),
    settle(record, outcome, _reason, failed) {
      const view = currentView()
      if (!view) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      return view.settle(record, outcome, failed)
    },
  })
  /**
   * The board hears of a withdrawal as of any other outcome: a notice withdrawn for a close that is then refused is owed again.
   * Settled through the queue, so an outcome the board could not take (a stop came between, its write failed) is replayed.
   */
  async function withdraw(obsolete) {
    const seqs = obsolete.map(({ seq }) => seq)
    await queue.settle(messageIdOf(seqs), WAKE_STORE.outcome.discarded, seqs)
  }
  function changed(next) {
    const previous = registration
    registration = next
    previous?.unbind()
    const view = next?.view
    const attached = view && view !== previous?.view
    driver.recheck()
    boardChanged()
    if (!view || registration !== next || !next.isLive()) return
    if (attached && queue.unapplied().some(({ members }) => members.some(board))) void queue.replayOutcomes().catch(warn)
    // Holds can lift without a new occurrence. Only a withdrawn fact loses its old deadline.
    const obsolete = queue.pending().filter((record) => board(record) && view.isObsolete(record))
    if (obsolete.length && registration === next && next.isLive()) void withdraw(obsolete).catch(warn)
    // A fact already handed over may wait in an idle Session's inbox, behind other input whose turn failed.
    for (const target of queue.targets?.() ?? []) void Promise.resolve(driver.withdrawIdle?.(target, (record) => board(record) && view.isObsolete(record))).catch(warn)
  }
  const service = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    async open() {
      const { caller, assertLive, isLive } = boardCaller(this, BOARD_QUEUE.open)
      opened(isLive)
      await imported
      assertLive()
      const guarded = (fn) => (...args) => { assertLive(); return fn(...args) }
      // Collection and cleanup run later. Pass the same guard to the coordinator for
      // the gap between collection and the serialized queue update.
      const importSource = async ({ collect, cleanup }) => {
        assertLive()
        const result = await migration.importSource({
          name: BOARD_QUEUE.migration, assertLive, cleanup: guarded(cleanup),
          async collect() {
            assertLive()
            const collected = await collect()
            assertLive()
            const source = boardOnly(collected, caller)
            assertLive()
            return source
          },
        })
        assertLive()
        return result
      }
      return Object.freeze({
        migration: Object.freeze({ importSource }), journal: guarded(journal), pendingOwned: guarded(pendingOwned),
        taskRecoverable: guarded((taskId) => { try { return taskRecoverable(taskId) === true } catch { return false } }),
      })
    },
    setSource(next) {
      const owner = boardCaller(this, BOARD_QUEUE.setSource)
      if (next === undefined) return changed(undefined)
      if (!BOARD_QUEUE.viewMethods.every((name) => typeof next?.[name] === 'function')) {
        throw new WakeRefusal(WAKE_REFUSAL.invalid, BOARD_QUEUE.setSource)
      }
      // Keep the previous registration intact if installing the new effect fails.
      const mine = { view: next, isLive: owner.isLive }
      mine.unbind = owner.onDispose(() => {
        if (registration === mine) changed(undefined)
      }, BOARD_QUEUE.viewLabel)
      changed(mine)
    },
    async enqueueForTask(taskId, events) {
      // Authenticated and checked synchronously, before any await, as manager.enqueueWake does.
      const { caller, assertLive } = boardCaller(this, BOARD_QUEUE.enqueueForTask)
      const inputOf = (event) => boardInputOf(event, caller, BOARD_QUEUE.enqueueForTask)
      const inputs = Array.isArray(events) ? mapInputs(events, BOARD_QUEUE.enqueueForTask, inputOf) : inputOf(events)
      assertLive()
      return enqueueForTask(taskId, inputs)
    },
    onTaskTurnEnd(listener) {
      const owner = boardCaller(this, BOARD_QUEUE.onTaskTurnEnd)
      if (typeof listener !== 'function') throw new TypeError(BOARD_QUEUE.listenerMessage)
      if (typeof taskTurns?.subscribe !== 'function') throw new WakeRefusal(WAKE_REFUSAL.unavailable, BOARD_QUEUE.onTaskTurnEnd)
      return ownedRegistration(owner, BOARD_QUEUE.turnEndLabel, () => taskTurns.subscribe((fact) => {
        if (owner.isLive()) listener(fact)
      }))
    },
    /** PS1: project-lane board facts, stamped per record by `enqueueForProject(projectId, events, taskId)`. */
    async enqueueForProject(projectId, events, taskId = null) {
      const { caller, assertLive } = boardCaller(this, BOARD_QUEUE.enqueueForProject)
      const inputOf = (event) => boardInputOf(event, caller, BOARD_QUEUE.enqueueForProject)
      const inputs = Array.isArray(events) ? mapInputs(events, BOARD_QUEUE.enqueueForProject, inputOf) : inputOf(events)
      assertLive()
      if (typeof enqueueForProject !== 'function') throw new WakeRefusal(WAKE_REFUSAL.unavailable, BOARD_QUEUE.enqueueForProject)
      return enqueueForProject(projectId, inputs, taskId)
    },
    /** PS1: withdraw one task's queued Project-lane facts after its move commit. */
    async withdrawProjectTask(projectId, taskId) {
      const { assertLive } = boardCaller(this, BOARD_QUEUE.withdrawProjectTask)
      assertLive()
      if (typeof withdrawProjectTask !== 'function') throw new WakeRefusal(WAKE_REFUSAL.unavailable, BOARD_QUEUE.withdrawProjectTask)
      return withdrawProjectTask(projectId, taskId)
    },
    /** PS1: each Project session lane's turn ends tagged with `projectId`, like `onTaskTurnEnd`. */
    onProjectTurnEnd(listener) {
      const owner = boardCaller(this, BOARD_QUEUE.onProjectTurnEnd)
      if (typeof listener !== 'function') throw new TypeError(BOARD_QUEUE.projectListenerMessage)
      if (typeof projectTurns?.subscribe !== 'function') throw new WakeRefusal(WAKE_REFUSAL.unavailable, BOARD_QUEUE.onProjectTurnEnd)
      return ownedRegistration(owner, BOARD_QUEUE.projectTurnEndLabel, () => projectTurns.subscribe((fact) => {
        if (owner.isLive()) listener(fact)
      }))
    },
  })
  return service
}
