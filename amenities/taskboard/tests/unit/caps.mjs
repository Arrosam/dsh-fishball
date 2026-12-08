/**
 * Adapter for the cap rows (R1-R3): every ASSUMED name (stage 1, from the requirements alone) lives here so stage 2 changes
 * one file. Drives the pure board functions the scheduler fixture already uses (addTasks, updateTask, saveWatch).
 * ASSUMED: the three caps are config fields `maxOpenTasks`, `maxClosedTasks`, `maxWatchHooks`, passed as `limits` in the
 * last options argument; a refused write throws an error with `code: 'limit-reached'` (a returned `{ok:false, code}` also counts).
 */
import { pruneClosedTasks } from '../../src/prune.js'
import { addTasks, updateTask } from '../../src/board.js'
import { emptyDoc } from '../../src/store.js'
import { saveWatch } from '../../src/watches.js'
import { START, WATCH, ids } from './scheduler.mjs'

export const CAP = Object.freeze({ open: 3, closed: 3, hooks: 3 })
export const LIMIT_REACHED = 'limit-reached'
export const LIMITS = Object.freeze({ maxOpenTasks: CAP.open, maxClosedTasks: CAP.closed, maxWatchHooks: CAP.hooks })
const STEP_MS = 1000

/** A board under test: an immutable doc, a clock that advances one second per write, and the assumed limits. */
export function board(limits = LIMITS) {
  const newId = ids()
  let at = START
  const state = { doc: emptyDoc() }
  const tick = () => (at += STEP_MS)
  /** The code a write was refused with, or null when it was accepted (the doc is then replaced). */
  const attempt = (fn) => {
    try {
      const out = fn()
      if (out?.ok === false) return out.code
      state.doc = pruneClosedTasks(out.doc, limits.maxClosedTasks, state.doc) // the store's write path prunes after each change
      return { ...out, code: null }
    } catch (error) { return { code: error.code, error } }
  }
  const api = {
    get doc() { return state.doc },
    limits,
    /** Adds `n` todo tasks in one call; answers {code, created}. */
    add: (n = 1, label = 'task') => attempt(() => addTasks(state.doc, { tasks: Array.from({ length: n }, (_, i) => ({ title: label + ' ' + (at + i) })) }, tick(), newId, limits.maxOpenTasks)),
    /** One accepted task, returning its id. */
    task(label) { const out = api.add(1, label); if (out.code) throw new Error('precondition: add refused ' + out.code); return out.created[0].id },
    update: (id, patch) => attempt(() => updateTask(state.doc, { id, ...patch }, tick(), () => [], { newId })),
    /** Closes by hand as C §3.1 allows without a session: todo → dropped → done (Fishball can set done from dropped). */
    close(id) {
      for (const status of ['dropped', 'done']) { const out = api.update(id, { status }); if (out.code) throw new Error('precondition: close to ' + status + ' refused ' + out.code) }
      return id
    },
    /** A saved watch definition; answers {code, hook}. */
    saveWatch: (patch = {}) => attempt(() => saveWatch(state.doc, { ...(patch.kind ? {} : WATCH), ...patch, title: (patch.title ?? WATCH.title) + ' ' + (at + 1) }, { at: tick(), newId, maxHooks: limits.maxWatchHooks })),
    arm(taskId, hookId, extra = {}) { const out = api.update(taskId, { status: 'watching', watch: { hookId, ...extra } }); if (out.code) throw new Error('precondition: arm refused ' + out.code); return out },
    /**
     * Blocks `taskId` on the dependency `onId`. A by-hand block needs an in_progress task (which needs a session), so the
     * board is seeded in the contract's stored shape (C §2: Task.block = {reason, hook}) at the time of the call.
     */
    dependOn(taskId, onId) {
      const at = tick()
      state.doc = { ...state.doc, tasks: state.doc.tasks.map((t) => (t.id === taskId ? { ...t, status: 'blocked', updatedAt: at, block: { reason: 'waits', hook: { kind: 'dependency', taskId: onId } } } : t)) }
    },
    has: (id) => state.doc.tasks.some((t) => t.id === id),
    hookIds: () => (state.doc.watchHooks ?? []).map((h) => h.id),
    closedIds: () => state.doc.tasks.filter((t) => t.status === 'done' || t.status === 'dropped').map((t) => t.id),
    openCount: () => state.doc.tasks.filter((t) => t.status !== 'done' && t.status !== 'dropped').length,
  }
  return api
}
