/**
 * Managed state (task C-ROUTE; K1c `ManagedState`, `MANAGED_REFUSAL`; README "Managed state",
 * K1c-1 and K1c-2; R-ROUTE-01, R-WATCH-01). At most one manager per root session id.
 *
 * - Durable: every change is written to the `managed` table before its promise resolves, and the
 *   table is read back at open, so a connector restart keeps it (K1c-1).
 * - Serial: every change runs on one chain, so of two overlapping calls the first wins and the
 *   second sees its result (the rule of V2's ManagedRegistry, review M1). Offer commits run on the
 *   same chain (`withState`), and so do settle and withdraw, so a release can never
 *   miss an offer committed while it runs.
 * - Visible on resolve: the in-memory map changes right after the write, inside the same step.
 * - One way in (`assign`: `session_start`, Hand over) and one way out (`end`: `session_release`,
 *   Take back, revocation). Leaving always runs `leave(sessionId, manager, reason, leaveOptions)`,
 *   which retires the session's live offers (K1c-2), inside the same step.
 * - A follow-up (`then`: Hand over's `handover`, Take back's `takeback`) runs once the change is
 *   stored. The change is the authority: a follow-up that fails is logged and the change stands,
 *   as V2's managed notes did ("a refused note is logged, the change itself stands"). Its draft is
 *   checked before the change (handover/index.js), so only a storage failure can fail it.
 */
import { randomUUID } from 'node:crypto'
import { MANAGED_REFUSAL, RETIREMENT_REASON, TURN_PROVENANCE } from '../../mcp-schema/index.js'
import { diagnosticOf } from '../errors.js'
import { isNonEmptyString } from '../mailbox/draft.js'
import { LOG, MISUSE } from './constants.js'
import { managedKeyOf } from './store.js'
import { serialChain } from '../serial.js'
import { listenerSet } from './support.js'

const OK = Object.freeze({ ok: true })
const refusal = (code) => Object.freeze({ ok: false, code })
const ALREADY_MANAGED = refusal(MANAGED_REFUSAL.alreadyManaged)
const NOT_MANAGED = refusal(MANAGED_REFUSAL.notManaged)
const OTHER_MANAGER = refusal(MANAGED_REFUSAL.otherManager)

const assertSession = (sessionId) => { if (!isNonEmptyString(sessionId)) throw new TypeError(MISUSE.sessionId) }
const assertPrincipal = (principalKey) => { if (!isNonEmptyString(principalKey)) throw new TypeError(MISUSE.principalKey) }

/**
 * @param {object} deps
 * @param deps.table - the routing domain's `managed` table (store.js)
 * @param deps.authorityEpochOf - current enabled credential generation of a principal, or undefined
 * @param deps.logger - `{warn}`; a throwing change listener and a failed follow-up are logged there
 * @param {(sessionId: string, manager: string, reason: string, leaveOptions?: object) => Promise<unknown>} deps.leave -
 *   after a session stopped being managed (its live offers are retired with `reason`); it must not
 *   reject. `leaveOptions` is `endAllOf`'s, passed through unread (it is the offer ledger's to
 *   judge); what `leave` resolves to is handed back as `left`.
 * @returns `{state, assign, end, endAllOf, moveAllNow, withState, drain}`: `state` is the K1c `ManagedState`;
 *   the rest is for the hand-over service, revocation and the offer path, never handed to C-TOOLS.
 */
export function createManagedState({ table, logger, leave, authorityEpochOf }) {
  const serial = serialChain()
  const changes = listenerSet(logger, LOG.format, LOG.listenerFailed)
  /** Root session id → its manager's principal key; derived from the table, which stays the authority. */
  const managers = new Map()
  for (const [, record] of table.entries()) managers.set(record.sessionId, record.principalKey)

  // Only the native MCP start classifies a new root as work. This evidence is scoped to this
  // routing instance: a restored row or an arbitrary handover cannot establish its purpose.
  const workRoots = new Set()
  const workAssignments = new Map()
  const lifecycleAssignments = new Map()
  const subscriptions = new Map()
  for (const [, { sessionId, lifecycle }] of table.entries()) if (lifecycle !== undefined) subscriptions.set(sessionId, lifecycle)

  function workAssignmentOf(sessionId) {
    const record = workAssignments.get(sessionId)
    return record !== undefined && record.authorityEpoch === authorityEpochOf(managers.get(sessionId))
      ? record.assignment : undefined
  }

  function lifecycleAssignmentOf(sessionId) {
    const authorityEpoch = authorityEpochOf(managers.get(sessionId))
    if (authorityEpoch === undefined) return undefined
    const work = workAssignmentOf(sessionId)
    if (work !== undefined) return work
    const previous = lifecycleAssignments.get(sessionId)
    if (previous?.authorityEpoch === authorityEpoch) return previous.assignment
    // A restored or owner-handed-over root can participate in current lifecycle without claiming
    // ordinary-work provenance for its model output from before (or during) that assignment.
    const remembered = subscriptions.get(sessionId)
    const id = remembered?.authorityEpoch === authorityEpoch ? remembered.assignmentId : randomUUID()
    const assignment = Object.freeze({ id, purpose: TURN_PROVENANCE.workPurpose })
    lifecycleAssignments.set(sessionId, { authorityEpoch, assignment })
    return assignment
  }

  async function putManager(sessionId, principalKey, workEpoch) {
    const authorityEpoch = workEpoch !== undefined || workRoots.has(sessionId) ? authorityEpochOf(principalKey) : undefined
    const startsWork = workEpoch !== undefined && workEpoch === authorityEpoch
    // Prepare proof before writing, then publish it together with the manager after the write.
    const assignment = authorityEpoch !== undefined && (startsWork || workRoots.has(sessionId))
      ? Object.freeze({ id: randomUUID(), purpose: TURN_PROVENANCE.workPurpose }) : undefined
    await table.put(managedKeyOf(sessionId), { sessionId, principalKey })
    managers.set(sessionId, principalKey)
    lifecycleAssignments.delete(sessionId)
    subscriptions.delete(sessionId)
    if (startsWork) workRoots.add(sessionId)
    // The previous id never comes back, even on same-principal handover or succession undo.
    if (assignment === undefined) workAssignments.delete(sessionId)
    else workAssignments.set(sessionId, { assignment, authorityEpoch })
  }

  /** Runs a stored change's follow-up; a failure is logged, never undoes the change (module comment). */
  async function followUp(then, ...args) {
    try { await then?.(...args) } catch (error) { logger.warn(LOG.format, LOG.followUpFailed, diagnosticOf(error)) }
  }

  /**
   * Makes `principalKey` the manager of an unmanaged session; a managed one, the caller included,
   * is `conflict` (K1c-1, the rule of K3 `handOver`).
   * @param options.admit - `() => refusal | undefined`, checked inside the step after the conflict
   *   check, so K3's order `conflict` → `no-agent` holds against a racing change. With it, the
   *   principal key is admit's to judge (a bad key is K3's `no-agent`, never a throw).
   * @param options.then - the follow-up, run once the change is stored (Hand over's event).
   * @throws TypeError for a bad session id, or a bad principal key without `admit` (a caller bug)
   */
  function assign(sessionId, principalKey, { admit, then, workEpoch } = {}) {
    assertSession(sessionId)
    if (admit === undefined) assertPrincipal(principalKey)
    return serial(async () => {
      if (managers.has(sessionId)) return ALREADY_MANAGED
      const refused = admit?.()
      if (refused !== undefined) return refused
      await putManager(sessionId, principalKey, workEpoch)
      changes.fire()
      await followUp(then)
      return OK
    })
  }

  /**
   * One end, inside a serial step (see `end`).
   * @returns `{ok: true, manager, left}`, where `left` is what `leave` resolved to, or a refusal
   */
  async function endNow(sessionId, { by, reason, then, leaveOptions }) {
    const manager = managers.get(sessionId)
    if (manager === undefined) return NOT_MANAGED
    if (by !== undefined && by !== manager) return OTHER_MANAGER
    const scoped = subscriptions.has(sessionId)
    await table.delete(managedKeyOf(sessionId))
    managers.delete(sessionId)
    lifecycleAssignments.delete(sessionId)
    subscriptions.delete(sessionId)
    workAssignments.delete(sessionId)
    changes.fire()
    // `followUp` logs instead of throwing; the `finally` keeps "always retire" true if that ever
    // changes: the session is unmanaged now, so its offers must not stay with the old pair (K1c-2).
    let left
    try {
      await followUp(then, manager, { scoped })
    } finally {
      left = await leave(sessionId, manager, reason, leaveOptions)
    }
    return Object.freeze({ ok: true, manager, left })
  }

  /**
   * Ends a session's management.
   * @param options.by - only this principal may end it (`session_release`): another manager is
   *   `forbidden`; absent for Take back, which ends it for whoever manages it.
   * @param options.reason - RETIREMENT_REASON for its live offers.
   * @param options.then - `(manager) => Promise`, the follow-up, run once the change is stored and
   *   before the offers are retired (Take back's `takeback`).
   * @returns `{ok: true, manager, left}` (`left`: what `leave` resolved to) or a K1c refusal; a
   *   refusal changes nothing.
   */
  function end(sessionId, options) {
    assertSession(sessionId)
    if (options.by !== undefined) assertPrincipal(options.by)
    return serial(() => endNow(sessionId, options))
  }

  /**
   * Ends every session `principalKey` manages (its entry was revoked; R-ROUTE-06), in one step:
   * the list is read inside the chain, so a `manage` that was queued before it is ended too.
   * @param leaveOptions - handed to `leave` unread (routing: `{freshRetirements}`, off for a delete)
   * @returns once every `leave` has run, `[{sessionId, left}]` in the order they were ended
   * @throws (rejects) the managed table's storage error: the sessions before it are ended and their
   *   offers retired, the rest stay managed (as a failed `end`)
   */
  function endAllOf(principalKey, reason, leaveOptions) {
    assertPrincipal(principalKey)
    return serial(async () => {
      const sessions = [...managers].filter(([, manager]) => manager === principalKey).map(([sessionId]) => sessionId)
      const ended = []
      for (const sessionId of sessions) {
        const { left } = await endNow(sessionId, { by: principalKey, reason, leaveOptions })
        ended.push(Object.freeze({ sessionId, left }))
      }
      return Object.freeze(ended)
    })
  }

  /** Writes `sessions` as managed by `principalKey`, in order; one change event for the batch. */
  async function putManagers(sessions, principalKey) {
    try {
      for (const sessionId of sessions) await putManager(sessionId, principalKey)
    } finally {
      if (sessions.length > 0) changes.fire()
    }
  }

  /**
   * C-SUCCEED (R-HOST-09 step 1, R-WATCH-04): every session `from` manages is managed by `to`
   * from now on. It is not an end and a new start: no `leave`, no follow-up, no retirement, and
   * no session is unmanaged at any moment, so `managed()` never drops one (handover/index.js).
   * **Only from inside a `withState` step** (it does not queue itself: the succession's later
   * steps must see it, and an undo must run before any other change).
   * @returns `{sessions, undo}`: `undo()` gives them back to `from` (the succession failed later)
   * @throws (rejects) the managed table's storage error; the rows already moved are moved back
   *   first (a failure there is logged, and the original error is still the one thrown)
   */
  async function moveAllNow(from, to) {
    assertPrincipal(from)
    assertPrincipal(to)
    const sessions = [...managers].filter(([, manager]) => manager === from).map(([sessionId]) => sessionId)
    const undo = () => putManagers(sessions.filter((sessionId) => managers.get(sessionId) === to), from)
    try {
      await putManagers(sessions, to)
    } catch (error) {
      await undo().catch((undoError) => logger.warn(LOG.format, LOG.moveUndoFailed, diagnosticOf(undoError)))
      throw error
    }
    return Object.freeze({ sessions: Object.freeze(sessions), undo })
  }

  const state = Object.freeze({
    managerOf: (sessionId) => managers.get(sessionId),
    managed: () => Object.freeze([...managers].map(([sessionId, principalKey]) => Object.freeze({ sessionId, principalKey }))),
    manage: (sessionId, principalKey) => assign(sessionId, principalKey),
    async release(sessionId, principalKey) {
      const result = await end(sessionId, { by: principalKey, reason: RETIREMENT_REASON.released })
      return result.ok ? OK : result
    },
    onChange: changes.add,
  })

  return Object.freeze({
    state,
    assign,
    workAssignmentOf,
    lifecycleAssignmentOf,
    subscriptions: () => [...subscriptions],
    async saveSubscription(sessionId, principalKey, authorityEpoch, assignmentId, enabled) {
      const lifecycle = enabled ? { assignmentId, authorityEpoch } : undefined
      await table.put(managedKeyOf(sessionId), { sessionId, principalKey, ...(lifecycle === undefined ? {} : { lifecycle }) })
      if (enabled) subscriptions.set(sessionId, lifecycle)
      else subscriptions.delete(sessionId)
    },
    endNow,
    end,
    endAllOf,
    moveAllNow,
    /**
     * Runs `step` on the managed chain: no change can land between its read of the manager and its end.
     * A step must never await another managed-chain call (`assign`, `end`, `endAllOf`, or routing's
     * `settle`, `withdraw`, `endPrincipal`): it would wait on itself.
     */
    withState: (step) => serial(step),
    /** Resolves once every change queued so far has settled (`close`). */
    drain: () => serial(async () => {}),
  })
}
