/**
 * Adapter for the cap rows (R1-R3): every ASSUMED name (stage 1, from the requirements alone) lives here so stage 2 changes
 * one file. Drives the pure board functions the scheduler fixture already uses (addTasks, updateTask, saveWatch, and,
 * updated for A01, addArmedWatching: a watching card created by addTasks, since taskboard_write_watch_hook no longer
 * creates tasks; updated for A02, its arms are seeded by ../watch-seed.mjs, since only the card's own task Session may arm).
 * ASSUMED: the three caps are config fields `maxOpenTasks`, `maxClosedTasks`, `maxWatchHooks`, passed as `limits` in the
 * last options argument; a refused write throws an error with `code: 'limit-reached'` (a returned `{ok:false, code}` also counts).
 */
import { pruneClosedTasks } from '../../src/prune.js'
import { WORK_BRIEF } from '../work-brief.mjs'
import { addTasks, updateTask } from '../../src/board.js'
import { emptyDoc } from '../../src/store.js'
import { saveWatch } from '../../src/watches.js'
import { START, WATCH, addArmedWatching, ids } from './scheduler.mjs'
import { seedArm } from '../watch-seed.mjs'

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
    /** Adds `n` in_progress work tasks in one call (v4: a status is required, todo is gone); answers {code, created}. */
    add: (n = 1, label = 'task') => attempt(() => addTasks(state.doc, { tasks: Array.from({ length: n }, (_, i) => ({ ...WORK_BRIEF, title: label + ' ' + (at + i), status: 'in_progress' })) }, tick(), newId, limits.maxOpenTasks)),
    /** v4: a watching task created armed with the saved hook `hookId` (`sourceTaskId` for a taskDone hook); answers {code, task}. */
    addWatching: (hookId, sourceTaskId) => attempt(() => addArmedWatching(state.doc, { title: 'watching ' + at }, { id: hookId }, tick(), newId, { sourceTaskId, maxOpen: limits.maxOpenTasks })),
    /** One accepted watching task, returning its id. */
    watching(hookId, sourceTaskId) { const out = api.addWatching(hookId, sourceTaskId); if (out.code) throw new Error('precondition: watching task refused ' + out.code); return out.task.id },
    /** One accepted task, returning its id. */
    task(label) { const out = api.add(1, label); if (out.code) throw new Error('precondition: add refused ' + out.code); return out.created[0].id },
    update: (id, patch) => attempt(() => updateTask(state.doc, { id, ...patch }, tick(), () => [], { newId })),
    /** Closes by hand as C §3.1 allows without a session: in_progress → dropped → done (Fishball can set done from dropped). */
    close(id) {
      for (const status of ['dropped', 'done']) { const out = api.update(id, { status }); if (out.code) throw new Error('precondition: close to ' + status + ' refused ' + out.code) }
      return id
    },
    /** A saved watch definition; answers {code, hook}. */
    saveWatch: (patch = {}) => attempt(() => saveWatch(state.doc, { ...(patch.kind ? {} : WATCH), ...patch, title: (patch.title ?? WATCH.title) + ' ' + (at + 1) }, { at: tick(), newId, maxHooks: limits.maxWatchHooks })),
    /**
     * v4: re-arms the watching task `taskId` with `hookId` (`extra.taskId`: a taskDone source). Updated, A02: only
     * the card's own task Session may arm it, so the re-arm is seeded (../watch-seed.mjs).
     */
    arm(taskId, hookId, extra = {}) { const out = attempt(() => seedArm(state.doc, taskId, { hookId, sourceTaskId: extra.taskId }, { at: tick(), newId })); if (out.code) throw new Error('precondition: arm refused ' + out.code); return out },
    /** Blocks the in_progress task `taskId` on the dependency `onId` by hand (v4: no session is needed for it). */
    dependOn(taskId, onId) {
      const out = api.update(taskId, { status: 'blocked', block: { reason: 'waits', hook: { kind: 'dependency', taskId: onId } } })
      if (out.code) throw new Error('precondition: block refused ' + out.code)
    },
    has: (id) => state.doc.tasks.some((t) => t.id === id),
    hookIds: () => (state.doc.watchHooks ?? []).map((h) => h.id),
    closedIds: () => state.doc.tasks.filter((t) => t.status === 'done' || t.status === 'dropped').map((t) => t.id),
    openCount: () => state.doc.tasks.filter((t) => t.status !== 'done' && t.status !== 'dropped').length,
  }
  return api
}