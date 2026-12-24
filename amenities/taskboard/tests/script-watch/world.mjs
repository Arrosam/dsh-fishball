/**
 * What the script-watch suites share (../script-watch-retired.test.mjs, ../script-watch-removed.test.mjs): stored boards
 * that still hold script watches (`kind: "poll"`), a profile home whose board file a case can start on, restart on, make
 * unwritable or fail to write, and readers of the notices. Fixtures and readers only; expectations are in the suites.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TB2A, clone, taskRecord, tid } from '../tb2a/world.mjs'
import { P, T1, fixture, json, world } from '../ps1-worker/world.mjs'

const S = TB2A.status
export const DOMAIN = 'fishball_task_scopes_v4'
export const BACKUP = /^fishball_task_scopes_v4\.pre-script-watch-.*\.json\.bak$/
export const NOTICE = 'watch-retired:'
export const RETIRED = 'retired'
export const REFUSED = 'SCRIPT_WATCH_RETIRED'
export const FAR = 4_070_908_800_000
/** Test data: a script no view, answer or stored board may show after the upgrade. */
export const SECRET = 'fbtest-private-script'
export const POLL_DEF = Object.freeze({ title: 'fbtest release page', kind: 'poll', intervalMs: 60_000, script: 'printf \'%s\\n\' \'{"matched":true}\' # ' + SECRET })
/** A stored definition, and a watching card's arm of it: due long ago, so whatever may still run it would. */
export const pollHook = (n, title = 'fbtest script hook ' + n) => ({ id: 'wh_fbtest_poll_' + n, ...POLL_DEF, title })
export const timerHook = (n) => ({ id: 'wh_fbtest_timer_' + n, title: 'fbtest timer hook ' + n, kind: 'timer', delayMs: 3_600_000 })
export const armOf = (hook, more = {}) => ({ id: 'wa_' + hook.id, hookId: hook.id, title: hook.title, kind: hook.kind, state: 'armed', armedAt: 1000, dueAt: hook.kind === 'poll' ? 2000 : FAR, ...more })
export const firedOf = (hook, more = {}) => armOf(hook, { state: 'fired', firedAt: 3000, evidence: 'the script check matched', ...more })
/** A retired arm as the upgrade leaves it. */
export const markerOf = (n) => ({ id: 'wa_fbtest_retired_' + n, title: 'fbtest script hook ' + n, kind: 'poll', state: RETIRED, armedAt: 1000, retiredAt: 4000 })
/** Ids of a case's own tasks, clear of the fixture's. */
export const at = (n) => tid(700 + n)
export const sessionOf = (id) => 'session-fishball-task-fbtest-' + id
/** A legacy watching card holding `watch`; led: it has its own task session. */
export const card = (n, watch, { projectId = P.own, led = false, ...more } = {}) => taskRecord({ id: at(n), projectId, title: 'fbtest watching card ' + n, kind: 'watching', status: S.watching, ...(watch === undefined ? {} : { watch }), ...(led ? { taskSessionId: sessionOf(at(n)) } : {}), ...more })
export const blockOn = (n, taskId) => ({ id: 'block:fbtest-' + n, reason: 'fbtest waits for the watch', hook: { kind: 'dependency', taskId } })
/** A work task blocked until `on` fires; the `step` one waits with its open procedure step instead. */
export const waiter = (n, on, { projectId = P.own, led = false, step = false, ...more } = {}) => taskRecord({
  id: at(n), projectId, title: 'fbtest waiting task ' + String.fromCharCode(65 + n), status: S.blocked, ...(led ? { taskSessionId: sessionOf(at(n)) } : {}),
  ...(step ? { procedure: { source: null, name: 'fbtest procedure', stage: 0, complete: false, stages: [{ steps: [{ id: stepOf(n), name: 'A', instruction: '', review: false, autoJudge: '', status: S.blocked, run: 1, block: blockOn(n, on) }] }] } }
    : { block: blockOn(n, on) }), ...more,
})
export const stepOf = (n) => 'ps_fbtest_' + n
export const blockIn = (task) => task.block ?? task.procedure?.stages[0].steps[0].block
/** A board of `tasks` and `hooks` beside the worker suites' Projects, whose own tasks are all led and quiet to the manager lanes. */
export const boardOf = ({ tasks = [], hooks = [], ...more } = {}) => fixture({ led: [T1.own, T1.own2, T1.sib, T1.child, T1.def], tasks, watchHooks: hooks, ...more })

/**
 * `doc` as the board file of a profile home of its own. `states` keeps the file's bytes before each write; `refuse(next)`
 * makes the host's write of `next` fail; `backups()` lists the script-watch backups beside it.
 */
export function storedBoard(t, doc) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'script-watch-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = path.join(home, 'storages')
  const file = path.join(dir, DOMAIN + '.json')
  const bytesOf = (global) => JSON.stringify({ unit: { name: DOMAIN, version: 2 }, global, tables: {} })
  fs.mkdirSync(dir)
  fs.writeFileSync(file, bytesOf({ ...clone(doc), reset: { at: 1 }, migration: { from: null, at: 1 } }))
  const disk = {
    home, dir, file, states: [], refuse: () => false,
    bytes: () => fs.readFileSync(file, 'utf8'),
    read: () => JSON.parse(disk.bytes()).global,
    write(next) {
      if (disk.refuse(next)) throw new Error('fbtest storage failure')
      disk.states.push(disk.bytes())
      fs.writeFileSync(file, bytesOf(next))
    },
    files: () => fs.readdirSync(dir).sort(),
    backups: () => disk.files().filter((name) => BACKUP.test(name)),
    backup: (name) => fs.readFileSync(path.join(dir, name), 'utf8'),
  }
  return disk
}
/** The board started on `disk`, with everything it publishes at start published. */
export async function start(t, disk, options = {}) {
  const w = await world(t, { disk, ...options })
  await w.settle(12)
  return w
}
export async function upgraded(t, board, options) {
  const disk = storedBoard(t, boardOf(board))
  return { disk, w: await start(t, disk, options) }
}
/** The board stopped and started again over the same home. */
export async function restarted(t, w, disk) { w.stopRow(); await w.settle(2); return start(t, disk) }

/** Every record of either lane the board queued about a retirement; `id`: one task's (the card's or a waiting task's). */
export const notices = (w, id = '') => [...w.io.task, ...w.io.project].filter((r) => r.key.startsWith(NOTICE + id))
/** A record that left core's queue without its session having read it; failed: its turn ended in an error. */
export async function lose(w, record, outcome = 'dismissed', failed) {
  record.handed = outcome
  await w.io.view().settle(record, outcome, failed)
  await w.settle(12)
}
/** The id of the notice about task `id`: `what` was retired (the arm) or waits (the block), and when the card's arm was retired. */
export const noticeId = (w, id, what, cardId = at(1)) => NOTICE + [id, what, w.task(cardId).watch.retiredAt].join(':')
/** The notices of `id` still stored by the board, not yet taken by core. */
export const unsent = (doc, id = '') => Object.values(doc.facts ?? {}).filter((fact) => fact.noticeId.startsWith(NOTICE + id))
/** The notices a session would read at its next turn. */
export const holding = (w, id) => notices(w, id).filter((r) => r.handed === null && w.io.view().isCurrent(r) && !w.io.view().isObsolete(r))
/** Core whose queue takes nothing for `lanes` while `gate.away`. */
export const awayFrom = (lanes, gate = { away: true }) => (core) => ({ ...core, boardQueue: { ...core.boardQueue, ...Object.fromEntries(lanes.map((name) => [name, async (...args) => {
  if (gate.away) throw Object.assign(new Error('fbtest queue away'), { code: 'wake-unavailable' })
  return core.boardQueue[name](...args)
}])) } })
/**
 * Core that remembers `records` of an earlier start, as its queue does by lane and key: the same event again is taken as
 * told already, another one under its key is refused.
 */
export const remembering = (records) => (core) => {
  const known = (name, id, event) => records.find((r) => r.key === event.key && (name === 'enqueueForTask' ? r.target.kind === 'task' && r.delivery.taskId === id : r.target.kind !== 'task' && r.delivery.projectId === id))
  const taking = (name) => async (id, input, ...rest) => {
    const fresh = []
    for (const event of [input].flat()) {
      const old = known(name, id, event)
      if (old === undefined) fresh.push(event)
      else if (json([old.summary, old.payloadRef]) !== json([event.summary, event.payloadRef])) throw Object.assign(new Error('fbtest another event under its key'), { code: 'wake-conflict' })
    }
    if (fresh.length > 0) await core.boardQueue[name](id, fresh, ...rest)
  }
  return { ...core, boardQueue: { ...core.boardQueue, enqueueForTask: taking('enqueueForTask'), enqueueForProject: taking('enqueueForProject') } }
}
/** What its session reads of a record, now or when it was handed to it. */
export const textOf = (w, r) => r.text ?? w.io.view().present(r, [r]).map((part) => part.text ?? '').join('\n')
/** Where a record goes: the task's own session, a Project's, or main's. */
export const laneOf = (r) => (r.target.kind === 'task' ? ['task', r.delivery.taskId] : [r.target.kind, r.delivery.projectId])
export const LANE = Object.freeze({ task: (id) => ['task', id], project: (id) => ['project', id], main: ['main', P.default] })
export async function route(w, method, name, body) {
  const url = '/api/fishball-taskboard/' + name
  const response = await w.state.routes.get(method + ' ' + url)(new Request('http://localhost' + url, body === undefined ? {} : { method, body: json(body), headers: { 'content-type': 'application/json' } }))
  return { status: response.status, body: await response.json() }
}
export const board = async (w) => (await route(w, 'GET', 'board')).body
export const viewOf = async (w, id) => (await board(w)).tasks.find((task) => task.id === id)
