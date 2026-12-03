/**
 * Fishball's one board (contract §2): one global value of the storage domain `fishball_task_scopes`,
 * so every change (a task with its binding, a wake with its debit) is one
 * atomic write. Every change runs through one queue, so it starts from what the previous one
 * committed; a write whose result is unknown stops all later writes until a restart re-reads.
 *
 * `revision` rises only when something the owner edits or sees as board content changed (tasks,
 * memos, bindings): the scheduler's own bookkeeping (wake timestamps, the last stop,
 * activity) must not make the owner's open draft stale.
 */
import { CODE, LEGACY, STORE, GENERAL } from './constants.js'
import { isRecord, refusal } from './board.js'
import { latchDependencyChanges } from './blocks.js'

const CONTENT = Object.freeze(['tasks', 'memos', 'bindings', 'watchHooks'])
// A board stored with the withdrawn review list still reads; migration.js settleStoredReviews drops it.
const LISTS = Object.freeze(['tasks', 'memos', 'bindings', 'receipts', 'outbox'])
const MAPS = Object.freeze(['wakes', 'activity'])
const broken = () => { throw refusal(CODE.unavailable) }
/** A schema object in zod's shape (defineDomain probes `safeParse(null)` on a global). */
export const schemaOf = (parse) => ({ parse, safeParse: (value) => { try { return { success: true, data: parse(value) } } catch (error) { return { success: false, error } } } })

export const emptyDoc = () => ({
  revision: STORE.emptyRevision, tasks: [], memos: [], bindings: [], wakes: {}, activity: {}, watchHooks: [],
  receipts: [], outbox: [], stops: null, heldStop: null, paused: null, updater: { model: null }, timeZone: null, imported: null, cutover: null, cutoverBlocked: null,
})

/**
 * Structural checks only (types of the containers and of each task's identity), so a later, smaller
 * limit never makes a stored board unreadable and takes the owner's routes down with it.
 */
export function assertDoc(value) {
  if (!isRecord(value) || !Number.isSafeInteger(value.revision)) broken()
  if (!LISTS.every((name) => Array.isArray(value[name])) || !MAPS.every((name) => isRecord(value[name]))) broken()
  if (!value.tasks.every((task) => isRecord(task) && typeof task.id === 'string' && Number.isSafeInteger(task.version))) broken()
  if (value.watchHooks !== undefined && !Array.isArray(value.watchHooks)) broken()
  if (!isRecord(value.updater) || !(value.paused === null || isRecord(value.paused))) broken()
  return value
}

export const SPEC = Object.freeze({
  name: STORE.domain, version: STORE.version, tables: {},
  global: { schema: schemaOf(assertDoc), initial: emptyDoc() },
})

/**
 * @param ctx - the row's context with `ctx.storage.domain`.
 * @param defineDomain - dsh-storage-domain's declaration helper.
 * @returns the store: `read()`, `change(fn)`, `onChange(fn)`, `canWrite()`, `close()`.
 */
export async function openStore(ctx, { defineDomain }) {
  const domain = await ctx.storage.domain.open(defineDomain(SPEC))
  const listeners = new Set()
  let tail = Promise.resolve()
  let writesUncertain = false

  /**
   * Run `fn(doc)` in the queue; it returns `{doc?, ...result}`. An omitted or identical `doc` writes
   * nothing. The revision rises by one when board content changed. A startup migration can raise
   * the base revision to avoid reusing revisions. Listeners hear `(after, before,
   * { ownerApprovedTaskId })`. This optional ID is commit provenance only, never saved on the board.
   */
  function change(fn) {
    const result = tail.then(async () => {
      if (writesUncertain) throw refusal(CODE.unavailable)
      const before = domain.global.get()
      const { doc: changed = before, initialRevision = before.revision, ownerApprovedTaskId, ...rest } = await fn(before)
      const proposed = latchDependencyChanges(before, changed)
      const content = CONTENT.some((name) => proposed[name] !== before[name])
      const after = proposed === before ? before : { ...proposed, revision: initialRevision + (content ? 1 : 0) }
      if (after !== before) {
        try { await domain.global.set(assertDoc(after)) } catch (error) {
          // A JSON backend may publish a rename and then fail fsync: never write another snapshot
          // from a state that may not be the durable one.
          writesUncertain = true
          throw refusal(CODE.unavailable, undefined, error)
        }
        for (const listener of listeners) { try { listener(after, before, { ownerApprovedTaskId }) } catch { /* a listener never fails a commit */ } }
      }
      return { before, after, result: rest }
    })
    tail = result.catch(() => {})
    return result
  }

  return Object.freeze({
    read: () => domain.global.get(),
    change,
    canWrite: () => !writesUncertain,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    close: () => domain.close(),
  })
}

/**
 * Structural reads of the two old layouts (cutover.md): opened once, read, closed, never written.
 * dsh-storage-domain refuses a global schema that accepts null (null is its "never written"
 * sentinel), so an absent global reads as the empty-object sentinel `ABSENT_GLOBAL` instead.
 */
const anyValue = schemaOf((value) => value)
const anyGlobal = schemaOf((value) => (value === null ? broken() : value))
export const isAbsentGlobal = (value) => isRecord(value) && Object.keys(value).length === 0
export const GENERAL_SPEC = Object.freeze({
  name: GENERAL.domain, version: GENERAL.version, tables: { [GENERAL.table]: { valueSchema: anyValue } },
  global: { schema: anyGlobal, initial: {} },
})
export const LEGACY_SPEC = Object.freeze({
  name: LEGACY.domain, version: LEGACY.envelopeVersion, compatibleVersions: [LEGACY.version], tables: {},
  global: { schema: anyGlobal, initial: {} },
})

/**
 * Read one old domain with `read(domain)` and close it again. A domain this DSH cannot open (absent
 * stamp of another version, a corrupt file) reads as `{failed: true}`, never as empty.
 */
export async function readOld(ctx, { defineDomain }, spec, read) {
  let domain
  try { domain = await ctx.storage.domain.open(defineDomain(spec)) } catch { return { failed: true } }
  try { return { value: read(domain) } } catch { return { failed: true } } finally { await domain.close().catch(() => {}) }
}
