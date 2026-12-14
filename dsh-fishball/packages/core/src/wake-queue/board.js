/**
 * The board's queue capability (owner-approved design docs/design/wake-queue, card O; audit B2):
 * what fishball-taskboard, a separate package, may do with core's wake queue beyond the public
 * `manager.enqueueWake`: its one-time import of pre-queue board notices and its source view.
 */
import { WAKE_ORIGIN, WAKE_PRODUCER, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { NOTICES, WakeRefusal, callerOf, mapInputs, wakeInputOf } from './notices.js'
import { wakeRefusal } from './store.js'

/**
 * The board's queue capability (createBoardQueue), an additive `fishballInstance` member (apiVersion 2)
 * that fishball-taskboard restates (its BOARD_QUEUE). Only the board producer may use it; core fixes
 * what it can write:
 * - `member`: the instance member's name; `open`/`setSource` its methods, named in refusals;
 * - `producer`: the board's producer id (fishball-shared WAKE_PRODUCER), which the caller's real
 *   package must be;
 * - `migration`: the name its one-time import is recorded under in the queue (the board store's
 *   domain, fishball-taskboard STORE.domain), never the caller's choice;
 * - `viewLabel`: the effect that drops its source view with the board plugin.
 */
export const BOARD_QUEUE = Object.freeze({
  member: 'boardQueue',
  open: 'boardQueue.open', setSource: 'boardQueue.setSource',
  producer: Object.keys(WAKE_PRODUCER).find((id) => WAKE_PRODUCER[id] === WAKE_ORIGIN.board),
  migration: 'fishball_task_scopes_v4',
  viewLabel: 'fishball-core: board source view',
  viewMethods: Object.freeze(['isCurrent', 'isObsolete', 'present', 'settle']),
})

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
 */
export function createBoardQueue({ ctx, driver, queue, migration, journal, imported, warn }) {
  const board = (record) => record.origin === WAKE_ORIGIN.board
  const pendingOwned = (dedupeKey) => queue.pending().some((record) => board(record) && record.key === dedupeKey)
  function boardCaller(self, member) {
    const options = callerOf(ctx, service, self, member)
    if (options.caller !== BOARD_QUEUE.producer) throw new WakeRefusal(WAKE_REFUSAL.invalid, member)
    return options
  }
  /** A collected board source with each occurrence checked as the board's own input; the coordinator checks the rest. */
  function boardOnly(collected, caller) {
    const inputOf = (event) => {
      const input = wakeInputOf(event, { caller, member: BOARD_QUEUE.open })
      if (!board(input)) throw new WakeRefusal(WAKE_REFUSAL.invalid, BOARD_QUEUE.open)
      return input
    }
    const { events, quarantined } = collected ?? {}
    if (!Array.isArray(events)) throw new WakeRefusal(WAKE_REFUSAL.invalid, BOARD_QUEUE.open)
    return { events: mapInputs(events, BOARD_QUEUE.open, (item) => ({ legacyId: item?.legacyId, event: inputOf(item?.event) })), quarantined }
  }
  let view
  let registration
  driver.registerSource({
    origin: WAKE_ORIGIN.board,
    isCurrent: (record) => view?.isCurrent(record) === true,
    present: (record) => view.present(record),
    settle(record, outcome) {
      if (!view) throw wakeRefusal(WAKE_REFUSAL.unavailable)
      return view.settle(record, outcome)
    },
  })
  function changed(next) {
    const attached = next && next !== view
    view = next
    driver.recheck()
    if (!view) return
    if (attached && queue.unapplied().some(({ members }) => members.some(board))) void queue.replayOutcomes().catch(warn)
    // Holds can lift without a new occurrence. Only a withdrawn fact loses its old deadline.
    const obsolete = queue.pending().filter((record) => board(record) && view.isObsolete(record))
    if (obsolete.length) void queue.discard(obsolete).catch(warn)
  }
  const service = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    async open() {
      boardCaller(this, BOARD_QUEUE.open)
      await imported
      const importSource = ({ collect, cleanup }) => migration.importSource({
        name: BOARD_QUEUE.migration, collect: async () => boardOnly(await collect(), BOARD_QUEUE.producer), cleanup,
      })
      return Object.freeze({ migration: Object.freeze({ importSource }), journal, pendingOwned })
    },
    setSource(next) {
      const { ctx } = boardCaller(this, BOARD_QUEUE.setSource)
      if (next !== undefined && !BOARD_QUEUE.viewMethods.every((name) => typeof next?.[name] === 'function')) {
        throw new WakeRefusal(WAKE_REFUSAL.invalid, BOARD_QUEUE.setSource)
      }
      // The newest registration owns the view; an older one's disposal finds itself replaced and does nothing.
      const previous = registration
      const mine = next === undefined ? undefined : {}
      registration = mine
      previous?.unbind?.()
      if (mine) {
        try {
          mine.unbind = ctx.effect(() => () => {
            if (registration !== mine) return
            registration = undefined
            changed(undefined)
          }, BOARD_QUEUE.viewLabel)
        } catch { mine.unbind = undefined }
      }
      changed(next)
    },
  })
  return service
}
