/**
 * Fishball's one board (contract §2): one global value of the storage domain `fishball_task_scopes_v3_1`,
 * so every change (a task with its binding, a wake with its debit) is one atomic write. Every change
 * runs through one queue, so it starts from what the previous one committed; a write whose result is
 * unknown stops all later writes until a restart re-reads.
 *
 * `revision` tracks board content (Projects, tasks, memos, bindings and watch hooks), not scheduler
 * bookkeeping: an empty new folder publishes too. It is a read/feed counter, not a precondition for an
 * owner task action. There is no reader of earlier boards: v3 is a destructive alpha cutover (reset.js).
 */
import { STORE } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { CODE } from './constants/transitions.js'
import { isRecord, refusal } from './board.js'
import { latchDependencyChanges } from './blocks.js'
import { assertForest, fenceDeletion } from './projects.js'

const CONTENT = Object.freeze(['projects', 'procedures', 'tasks', 'memos', 'bindings', 'watchHooks'])
const LISTS = Object.freeze(['projects', 'procedures', 'tasks', 'memos', 'bindings', 'receipts', 'outbox', 'watchHooks', 'deletions'])
const MAPS = Object.freeze(['wakes', 'activity'])
const broken = () => { throw refusal(CODE.unavailable) }
/** A schema object in zod's shape (defineDomain probes `safeParse(null)` on a global). */
export const schemaOf = (parse) => ({ parse, safeParse: (value) => { try { return { success: true, data: parse(value) } } catch (error) { return { success: false, error } } } })

/** A fresh board: only the Default Project, at Home. `reset` records the one-time retirement of earlier boards. */
export const emptyDoc = () => ({
  revision: STORE.emptyRevision, projects: [{ id: PROJECT.defaultId, name: PROJECT.defaultName, parent_project_id: null }],
  procedures: [], tasks: [], memos: [], bindings: [], wakes: {}, activity: {}, watchHooks: [], receipts: [], outbox: [],
  stops: null, heldStop: null, paused: null, updater: { model: null }, timeZone: null, deletion: null, closing: null, deletions: [], reset: null,
})

/**
 * Structural checks (container types, each task's identity) and the Project forest's integrity, so
 * corrupt data is refused rather than repaired; field bounds stay with the writers, so a later,
 * smaller limit never makes a stored board unreadable.
 */
export function assertDoc(value) {
  if (!isRecord(value) || !Number.isSafeInteger(value.revision)) broken()
  if (!LISTS.every((name) => Array.isArray(value[name])) || !MAPS.every((name) => isRecord(value[name]))) broken()
  if (!value.tasks.every((task) => isRecord(task) && typeof task.id === 'string' && Number.isSafeInteger(task.version))) broken()
  if (!isRecord(value.updater) || !(value.paused === null || isRecord(value.paused)) || !(value.deletion === null || isRecord(value.deletion))) broken()
  // A board saved before the close journal existed has no `closing` (undefined): no close in flight.
  if (!(value.closing == null || (isRecord(value.closing) && Array.isArray(value.closing.sessions)))) broken()
  assertForest(value)
  // A procedure belongs to the board (null) or to a live Project; a Project deletion removes its own.
  const projects = new Set(value.projects.map((project) => project.id))
  if (!value.procedures.every((item) => isRecord(item) && typeof item.id === 'string' && (item.project_id === null || projects.has(item.project_id)))) broken()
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
   * nothing. The revision rises by one when board content changed. Listeners hear `(after, before,
   * { ownerApprovedTaskId })`. Two optional keys are commit provenance only, never saved:
   * `ownerApprovedTaskId` (the owner's Approve) and `operationId` (the Project deletion this commit
   * belongs to; every other writer is fenced off its claimed members, projects.js fenceDeletion).
   */
  function change(fn) {
    const result = tail.then(async () => {
      if (writesUncertain) throw refusal(CODE.unavailable)
      const before = domain.global.get()
      const { doc: changed = before, ownerApprovedTaskId, operationId, ...rest } = await fn(before)
      if (changed !== before) fenceDeletion(before, changed, operationId)
      const proposed = latchDependencyChanges(before, changed)
      const content = CONTENT.some((name) => proposed[name] !== before[name])
      const after = proposed === before ? before : { ...proposed, revision: before.revision + (content ? 1 : 0) }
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
