/**
 * Fishball's one board (contract §2): one global value of the storage domain `fishball_task_scopes_v3_1`,
 * so every change (a task with its binding, a wake with its debit) is one atomic write. Every change
 * runs through one queue, so it starts from what the previous one committed; a write whose result is
 * unknown stops all later writes until a restart re-reads.
 *
 * `revision` tracks board content (Projects, tasks, memos, bindings and watch hooks), not scheduler
 * bookkeeping: an empty new folder publishes too. It is a read/feed counter, not a precondition for an
 * owner task action. There is no reader of earlier boards: v3 is a destructive alpha cutover (resetRetiredBoards).
 */
import { rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { HOST } from './constants/host.js'
import { STORE } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { CODE } from './constants/transitions.js'
import { isRecord, refusal } from './input.js'
import { latchDependencyChanges } from './blocks.js'
import { assertForest, fenceDeletion } from './projects.js'

const CONTENT = Object.freeze(['projects', 'procedures', 'tasks', 'memos', 'bindings', 'watchHooks'])
const LISTS = Object.freeze(['projects', 'procedures', 'tasks', 'memos', 'bindings', 'receipts', 'outbox', 'watchHooks', 'deletions'])
const MAPS = Object.freeze(['wakes', 'activity'])
const broken = () => { throw refusal(CODE.unavailable) }
/** A schema object in zod's shape (defineDomain probes `safeParse(null)` on a global). */
const schemaOf = (parse) => ({ parse, safeParse: (value) => { try { return { success: true, data: parse(value) } } catch (error) { return { success: false, error } } } })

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
function assertDoc(value) {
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

/**
 * A queue that runs async work one at a time, each item after the previous one settled: a failure is
 * the caller's, never the next item's (the store's writer, the close queue, Project deletions).
 * @returns {(work: () => Promise<T>) => Promise<T>}
 */
export function serialQueue() {
  let tail = Promise.resolve()
  return (work) => {
    const run = tail.then(work)
    tail = run.catch(() => {})
    return run
  }
}

const SPEC = Object.freeze({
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
  const queue = serialQueue()
  let writesUncertain = false

  /**
   * Run `fn(doc)` in the queue; it returns `{doc?, ...result}`. An omitted or identical `doc` writes
   * nothing. The revision rises by one when board content changed. Listeners hear `(after, before,
   * { ownerApprovedTaskId })`. Two optional keys are commit provenance only, never saved:
   * `ownerApprovedTaskId` (the owner's Approve) and `operationId` (the Project deletion this commit
   * belongs to; every other writer is fenced off its claimed members, projects.js fenceDeletion).
   */
  function change(fn) {
    return queue(async () => {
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
 * The destructive alpha cutover (docs/design/taskboard-v3 "Destructive alpha cutover"): the first
 * start of a v3 board deletes the board-owned domains of earlier boards (STORE.retired) by name, never
 * by a wildcard, and imports nothing. It runs before any tool, observer or route can use the board. A
 * failure leaves the board unavailable (fail closed); the reset stamp makes a restart no wipe.
 */
export async function resetRetiredBoards(ctx, store, now) {
  if (store.read().reset !== null) return
  const home = ctx.get(HOST.profileContext)?.home
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw refusal(CODE.unavailable)
  // The JSON backend's root must exist (the v3 store just opened there); otherwise the units live
  // elsewhere and nothing could be positively removed. `force` ignores only a missing file; a
  // directory or any other failure stops the cutover, and the stamp is not written.
  const root = path.join(home, STORE.directory)
  if (!(await stat(root)).isDirectory()) throw refusal(CODE.unavailable)
  for (const name of STORE.retired) await rm(path.join(root, name + STORE.extension), { force: true })
  await store.change((doc) => ({ doc: { ...doc, reset: { at: now() } } }))
}
