/**
 * World of the one-task wake `manager.enqueueWake({taskId, key})` (plugin-task-wake*.test.mjs): core's composed main row
 * as a loader row (project/p4-world.mjs), real Cordis callers, the real queue and driver, the scripted model and the
 * stand-in board port with the members this call reads. Observed: core's durable queue state and each Session's log.
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_REFUSAL, decodeWakeSource } from 'fishball-shared/wake-source'
import { P4, createBoard, json, readLog, textBlock, waitFor, wakeEvents, withP4 } from '../project/p4-world.mjs'

export const TW = Object.freeze({
  plugin: 'fbtest-mail-check', other: 'fbtest-calendar',
  default: P4.defaultProject, P: 'proj_tw_P', Q: 'proj_tw_Q',
  keyPrefix: 'fishball-task-wake:',
  refusal: Object.freeze({ ...WAKE_REFUSAL, notFound: 'not-found', taskClosed: 'TASK_CLOSED' }),
  queueDomain: 'fishball_core_wake_queue',
  /** A finished record's outcome in its receipt. */
  outcome: Object.freeze({ admitted: 'admitted', dismissed: 'dismissed' }),
  /** Quiet windows, seconds: `hold` never ends within a test, so its records stay pending; `deliver` ends soon. */
  hold: 3_600, deliver: 1,
  options: Object.freeze({ timeout: 180_000 }),
})
export const R = TW.refusal

/** One operator entry of core's `pluginWakes`. */
export const grant = (taskId, projectId = TW.default, pkg = TW.plugin) => ({ package: pkg, projectId, taskId })
/** The queue key core keeps for a task wake (C6). */
export const internalKey = (taskId, key) => TW.keyPrefix + JSON.stringify([taskId, key])
/** An old-form occurrence. */
export const oldForm = (key, more = {}) => ({ source: TW.plugin, key, wake: true, summary: 'fbtest old form ' + key, ...more })

export async function refused(call, code, label) {
  let error
  try { await call() } catch (caught) { error = caught }
  assert.equal(error?.code, code, label + ': refused ' + code + ', got ' + (error === undefined ? 'a resolved call' : String(error)))
  return error
}

/** A started Project of the stand-in board, its Session named but not opened. */
export function startedProject(board, projectId) {
  board.seedProject(projectId, { status: 'active', state: 'admitted' })
  return board.state.projects.get(projectId).sessionId
}

/** The stand-in board: P and Q started; `paused` tasks answer taskHeld true; `waiting` the Projects core told it of. */
export function taskWakeBoard() {
  const board = createBoard()
  for (const id of [TW.P, TW.Q]) startedProject(board, id)
  board.paused = new Set()
  board.waiting = []
  board.port.taskHeld = (taskId) => board.paused.has(taskId)
  board.port.projectWaiting = async ({ projectId }) => { board.waiting.push(projectId); return { ok: true } }
  return board
}

async function worldOf(raw, board, config) {
  const managers = new Map()
  const managerOf = async (pkg) => {
    if (!managers.has(pkg)) managers.set(pkg, (await raw.caller(pkg)).instance.manager)
    return managers.get(pkg)
  }
  const queueGlobal = raw.ctx.storage.domain.get(TW.queueDomain).global
  const state = () => queueGlobal.get()
  let sequence = 0
  const world = {
    raw, board, managerOf, queueGlobal, state,
    wake: async (taskId, key, pkg = TW.plugin) => (await managerOf(pkg)).enqueueWake({ taskId, key }),
    /** Every queue entry of the task wake (taskId, key): pending, then finished. */
    entries(taskId, key) {
      const { pending, terminal } = state()
      return [...pending, ...terminal].filter((entry) => entry.key === internalKey(taskId, key))
    },
    pending: (taskId, key) => state().pending.filter((entry) => entry.key === internalKey(taskId, key)),
    /** Nothing at all was queued by `run`. */
    async unchanged(run, label) {
      const { nextSeq } = state()
      const result = await run()
      assert.equal(state().nextSeq, nextSeq, label + ': nothing is queued')
      return result
    },
    seed(taskId, row = {}) { board.seedTask(taskId, row); return world.patch(taskId, row) },
    patch: (taskId, row) => Object.assign(board.state.tasks.get(taskId), row),
    /** The operator edits core's settings row while it runs. */
    setGrants: (pluginWakes) => raw.mainRow.update({ config: { ...config, pluginWakes } }),
    /** The board tells core that its view changed, as fishball-taskboard does after a commit. */
    boardChanged: () => raw.instance.boardQueue.setSource({
      isCurrent: () => true, isObsolete: () => false, settle: async () => {}, present: ({ summary }) => [textBlock(summary)],
    }),
    /** The delivered items of a queue key in `sessionId`'s log, each with its message and turn. */
    async delivered(sessionId, key) {
      const log = await readLog(raw, sessionId)
      return wakeEvents(log).flatMap((event) => decodeWakeSource(event.data).filter((item) => item.key === key).map((item) => ({
        item, message: event.data, turn: log.filter(({ type, seq }) => type === 'turn/start' && seq < event.seq).at(-1).data.turn,
      })))
    },
    /** How often each of `sessions` ({name: id}) admitted a queue key; the ones that never did are left out. */
    async places(sessions, key) {
      const counts = await Promise.all(Object.entries(sessions).map(async ([name, id]) => [name, (await world.delivered(id, key)).length]))
      return Object.fromEntries(counts.filter(([, count]) => count > 0))
    },
    /** Every record queued before this call had its delivery attempt: a later old-form notice reached main, then a pause. */
    async windowPassed(mainId) {
      const key = 'fbtest-control-' + ++sequence
      await (await managerOf(TW.plugin)).enqueueWake(oldForm(key))
      await waitFor(async () => (await world.delivered(mainId, key)).length === 1, { label: 'the control notice reached main' })
      await sleep(P4.wait.quietMs)
    },
  }
  return world
}

/** Boots core over `api`'s home with `grants` and hands `scenario` the world; call it again for a restart. */
export const bootTaskWake = (api, { board = taskWakeBoard(), grants = [], quiet = TW.hold, noPort = false, ...settings }, scenario) => {
  const config = { wake: { quietWindowSeconds: quiet }, ...settings, ...(grants === undefined ? {} : { pluginWakes: grants }) }
  return api.boot(async (raw) => scenario(await worldOf(raw, board, config)), { ...(noPort ? {} : { board }), loaderRow: true, mainConfig: config })
}
export const withTaskWake = (t, options, scenario) => withP4(t, (api) => bootTaskWake(api, options, scenario))
export { json, sleep, waitFor, withP4 }
