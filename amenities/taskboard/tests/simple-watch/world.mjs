/**
 * The world of the simple watches (docs/design/simple-watch): ../ps1-worker/world.mjs (the real board row over a fake core whose
 * lanes, session starts and turn ends are observed) with a clock the test moves and a stand-in for core's runCheck. Fixtures, calls and
 * readers only; what is expected is in the suites. The numbers and words here restate the requirement.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { TB2A, projectRecord, taskRecord, tid } from '../tb2a/world.mjs'
import { P, T1, W1, accepted, clone, fixture, json, seedSession, world } from '../ps1-worker/world.mjs'

export { P, T1, W1, accepted, clone, json, seedSession, tid }
export { refused } from '../ps1-worker/world.mjs'
export const S = TB2A.status
export const O = W1.outcome
export const START = Date.parse('2026-12-24T00:00:00Z')
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const TOOL = Object.freeze({ add: 'taskboard_add', update: 'taskboard_update', read: 'taskboard_read', watch: 'taskboard_watch', own: 'taskboard_watch_own' })
export const ROUTE = Object.freeze({
  save: '/api/fishball-taskboard/watch/save', pause: '/api/fishball-taskboard/watch/pause', resume: '/api/fishball-taskboard/watch/resume',
  drop: '/api/fishball-taskboard/drop', reopen: '/api/fishball-taskboard/reopen', settings: '/api/fishball-taskboard/settings', board: '/api/fishball-taskboard/board',
})
export const STATE = Object.freeze({ armed: 'armed', paused: 'paused', fired: 'fired' })
export const CODE = Object.freeze({
  invalid: 'invalid-input', stale: 'stale', conflict: 'watch-state-conflict', noSession: 'watch-no-task-session', notAttachable: 'watch-not-attachable', closed: 'TASK_CLOSED',
  projectNotOwned: 'project-not-owned', taskNotInProject: 'task-not-in-project', taskNotOwned: 'task-not-owned', notFound: 'not-found',
  unavailable: 'project-session-unavailable', archived: 'project-archived', deleting: 'project-deleting',
})
export const PROMPT = 'fbtest look at the shop page; when the lamp is in stock, tell the owner'

/** Old watching cards of T1.own's Project, as earlier builds stored them. */
export const OLD = Object.freeze({ armed: tid(81), fired: tid(82), retired: tid(83), scheduled: tid(84), replied: tid(85) })
const oldCard = (id, watch, more = {}) => ({
  id, version: 3, createdAt: 1, updatedAt: 1, kind: 'watching', project_id: P.own, title: 'fbtest old ' + id, note: 'fbtest reaction', status: S.watching, taskSessionId: null, ownerWords: [], watch, ...more,
})
const scheduled = (more = {}) => ({
  schema: 2, id: 'w_fbtest', schedule: { frequency: { everyMinutes: 60 }, window: { start: '08:00', end: '20:00' }, timeZone: 'UTC' }, waitFor: 'fbtest reply', lookIn: { sources: ['fbtest'] }, replyCriteria: 'fbtest',
  stop: { whenReplyReceived: true }, lifecycle: { state: 'active' }, runs: [], notified: [], ...more,
})
export const oldCards = () => [
  oldCard(OLD.armed, { id: 'wa_old1', hookId: 'wh_old1', title: 'fbtest timer', kind: 'timer', state: STATE.armed, armedAt: 1, dueAt: START + 90 * 24 * HOUR }),
  oldCard(OLD.fired, { id: 'wa_old2', hookId: 'wh_old1', title: 'fbtest timer', kind: 'timer', state: STATE.fired, armedAt: 1, dueAt: 2, firedAt: 3, evidence: 'the timer reached its deadline' }),
  oldCard(OLD.retired, { id: 'wa_old3', hookId: 'wh_old3', title: 'fbtest script', kind: 'script', state: 'retired', armedAt: 1 }),
  oldCard(OLD.scheduled, scheduled()), oldCard(OLD.replied, scheduled({ id: 'w_fbtest2', firstReplyAt: 5, lifecycle: { state: 'ended' } })),
]

/** Beside ../ps1-worker's Projects and tasks; `led` names the tasks with a task session. */
export const board = (options = {}) => fixture({ led: [T1.own, T1.sib, T1.def], ...options })
const bridge = () => importBound(path.resolve(import.meta.dirname, '../../src/project-handoff.js'))
export const NOTHING = Object.freeze({ status: 'nothing' })
export const found = (text, more = {}) => ({ status: 'found', text, ...more })
export const failed = (code) => ({ status: 'failed', code })

export async function watchWorld(t, { doc = board(), now = START, ...options } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now })
  return watchBoard(t, { doc, ...options })
}
/** A further boot under the running fake clock. Core's runCheck is a stand-in: each call waits in `runs` until the case ends it; `without`: a core that has none. */
export async function watchBoard(t, { doc, taskSessions = true, without = false, member = (instance) => instance, ...options } = {}) {
  const runs = []
  const runCheck = (request) => {
    const { promise, resolve, reject } = Promise.withResolvers()
    const run = { ...request, at: Date.now(), open: true }
    const close = (settle) => async (value) => { run.open = false; settle(value); await w.settle(12) }
    runs.push(Object.assign(run, { end: close(resolve), reject: close(reject) }))
    return promise
  }
  const w = await world(t, { doc, taskSessions, member: (instance) => member(without ? instance : { ...instance, taskSessions: { ...instance.taskSessions, runCheck } }), ...options })
  const { bindProjectRuntime } = await bridge()
  bindProjectRuntime({ core: () => w.core.instance, agents: () => undefined, archivedIds: () => [] })
  Object.assign(w, {
    runs, runsOf: (id) => runs.filter(({ taskId }) => taskId === id), open: () => runs.filter((run) => run.open),
    watch: (id) => w.task(id)?.watch,
    /** taskboard_add of one watching task; answers its created entry. */
    async addWatch(manager, watch = {}, { project, ...item } = {}) {
      const out = accepted(await w.manage(manager, TOOL.add, { ...(project === undefined ? {} : { project }), tasks: [{ kind: 'watching', watch: { prompt: PROMPT, ...watch }, ...item }] }), 'add a watch')
      return out.created[0]
    },
    /** taskboard_watch. */
    steer: (action, id, manager = P.own, more = {}) => w.manage(manager, TOOL.watch, { action, id, ...more }),
    change: (id, args, manager = P.own) => w.manage(manager, TOOL.update, { id, ...args }),
    /** The clock moves by ms and the board looks at itself, as its own timer makes it. */
    async pass(ms) { t.mock.timers.setTime(Date.now() + ms); await w.look() },
    async look() { await w.observe(); await w.settle(12) },
    /** The countdown of `id` ends and its check comes to `outcome`; answers the check. */
    async round(id, outcome = NOTHING) {
      const before = w.runsOf(id).length
      await w.pass(w.watch(id).dueAt - Date.now())
      assert.equal(w.runsOf(id).length, before + 1, 'one check started')
      const run = w.runsOf(id).at(-1)
      await run.end(outcome)
      return run
    },
    /** The notices of a find of `id`, on every lane. */
    finds: (id) => [...w.io.task, ...w.io.project].filter((r) => r.payloadRef?.foundId !== undefined && r.payloadRef.taskIds?.includes(id)),
    /** The waking records of the task's own lane. */
    reminders: (id) => w.laneOf(id).filter((r) => r.wake),
    async view(id) {
      const page = (await (await w.state.routes.get('GET ' + ROUTE.board)(new Request('http://localhost' + ROUTE.board))).json()).tasks.find((x) => x.id === id)
      return page?.watch
    },
  })
  return w
}
/** `call` is refused with `code` (one of them) and leaves the stored board, every lane and every check as they were. */
export async function nothing(w, call, code, label, field) {
  const before = [w.frozen(), w.runs.length]
  const out = await call()
  assert.equal(out?.ok, false, label + ' refused: ' + json(out))
  assert.ok([code].flat().includes(out.code), label + ' code: ' + json(out))
  if (field !== undefined) assert.ok(String(out.field).endsWith(field), label + ' field: ' + json(out))
  assert.deepEqual([w.frozen(), w.runs.length], before, label + ': wrote something')
  return out
}
