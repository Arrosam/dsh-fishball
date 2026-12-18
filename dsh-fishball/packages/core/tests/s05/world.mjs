/**
 * S05 world ops (child side of ../s05-*.test.mjs): a booted core with the board row disabled and core's task-port contract
 * stood in by this harness (preset board state, never core's behaviour under test). Reuses the W03 task-lane world
 * (../w03/world.mjs) for the board row loader and the wake-queue file reader, and adds the restart-side controls the
 * S05 cases need:
 * - s05RestorePort: after a restart, the board's committed bindings are put back as a newly registered port
 *   (taskSessionIdFor / taskIdForSession / taskStanding, with the open flag and generation the case chooses);
 * - s05SetTaskOpen: flip one task's standing open flag;
 * - s05CreateTask: create a task Session the way the board does (taskSessions.create({taskId, brief}) by the traced
 *   board row through this world's port), wait for the brief's first turn to end and the Agent to be idle;
 * - s05BoardReady / s05EnqueueForTask / s05TaskRecoverable: the board row's queue capability (open + source view,
 *   enqueue one task-addressed input, read open().taskRecoverable(taskId));
 * - s05QueueState: the queue store's durable pending / awaitingRequests / terminal snapshot (read-only);
 * - s05HoldNextRequest: put the scripted model's next conversation request of one Session on hold (so a wake can be
 *   admitted in the Session history and the process hard-stopped before the model runs).
 * Every fact is read through DSH's public surfaces: agents, session persistence/logs and the scripted model's requests.
 */
import fs from 'node:fs'
import path from 'node:path'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as w03Ops } from '../w03/world.mjs'
import { S05_WORLD as S } from './names.mjs'
export { prepare, ready } from '../w03/world.mjs'

const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })
const VIEW = Object.freeze({
  isCurrent: () => true,
  isObsolete: () => false,
  present: (record) => [{ type: S.textBlock, text: String(record?.summary ?? '') }],
  settle: async () => {},
})

export function ops(input) {
  const { ctx, model, world } = input
  const base = w03Ops(input)
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = { sessions: new Map(), open: new Map(), generation: new Map(), bindCalls: [], briefAdmittedCalls: [], withdraw: null }
  const rows = new Map()
  const rowOf = (name) => { if (!rows.has(name)) rows.set(name, rootContext(ctx).then((root) => loadCaller(root, name))); return rows.get(name) }
  let opened = null
  let sourceSet = false

  function makePort() {
    return {
      async check() { return { ok: true } },
      async attach() { return { ok: true, bindingId: 'b-fbtest-s05' } },
      async workSession() { return { ok: false, code: 'WORK_SESSION_NOT_BOUND', field: 'sessionId' } },
      workOwner: () => null,
      taskTitle: () => null,
      taskSessionIdFor: (taskId) => state.sessions.get(taskId) ?? null,
      taskIdForSession(sessionId) {
        for (const [taskId, id] of state.sessions) if (id === sessionId) return taskId
        return null
      },
      taskStanding(taskId) {
        if (!state.sessions.has(taskId)) return null
        return { taskSessionId: state.sessions.get(taskId), generation: state.generation.get(taskId) ?? 1, open: state.open.get(taskId) ?? true }
      },
      async bindTaskSession({ taskId, taskSessionId }) {
        state.bindCalls.push({ taskId, taskSessionId, live: ctx.agents.get(taskSessionId) !== undefined })
        state.sessions.set(taskId, taskSessionId)
        if (!state.open.has(taskId)) state.open.set(taskId, true)
        return { ok: true, revision: state.sessions.size }
      },
      async briefAdmitted(args) {
        state.briefAdmittedCalls.push(clone(args))
        return { ok: true, settled: true }
      },
    }
  }
  function registerPort() {
    try {
      state.withdraw = instance().taskPort.register(makePort())
      return { ok: true }
    } catch (error) {
      return { ok: false, error: failureOf(error) }
    }
  }
  async function boardQueue() { return (await rowOf(S.board)).instance.boardQueue }
  async function openBoard() {
    const queue = await boardQueue()
    if (opened === null) opened = await queue.open()
    if (!sourceSet) { queue.setSource(VIEW); sourceSet = true }
    return opened
  }
  async function readQueueState() {
    const home = ctx.profileContext.home
    const files = await Array.fromAsync(fs.promises.glob(S.queueGlob, { cwd: home }))
    if (files.length === 0) return null
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(home, files[0]), S.encoding))
      return clone(parsed?.global ?? parsed)
    } catch { return null }
  }

  return {
    ...base,
    /** Replaces the held port with the board's committed bindings restored after a restart. */
    s05RestorePort({ sessions = {}, open = {}, generation = {} } = {}) {
      state.withdraw?.()
      state.withdraw = null
      state.sessions = new Map(Object.entries(sessions))
      state.open = new Map(Object.entries(open))
      state.generation = new Map(Object.entries(generation))
      state.bindCalls = []
      state.briefAdmittedCalls = []
      opened = null
      sourceSet = false
      return registerPort()
    },
    s05SetTaskOpen({ taskId, open }) { state.open.set(taskId, open === true); return { ok: true } },
    s05PortState: () => ({
      bindings: Object.fromEntries(state.sessions), open: Object.fromEntries(state.open), generation: Object.fromEntries(state.generation),
      bindCalls: clone(state.bindCalls), briefAdmittedCalls: clone(state.briefAdmittedCalls),
    }),
    /** Creates one task Session as the board does and waits for its brief's first turn to end and the Agent to be idle. */
    async s05CreateTask({ taskId, brief }) {
      if (state.withdraw === null) {
        const registered = registerPort()
        if (!registered.ok) return registered
      }
      try {
        const out = await (await rowOf(S.board)).instance.taskSessions.create({ taskId, brief })
        const sessionId = out.sessionId
        const ended = await until(async () => (await world.logEvents(sessionId)).some((event) => event.type === S.turnEnd), S.budget.createMs, S.budget.pollMs)
        if (!ended) return { ok: false, error: { message: 'the brief turn of ' + sessionId + ' did not end' } }
        await world.whenIdle(out.handle.agent)
        return { ok: true, sessionId }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    async s05BoardReady() { try { await openBoard(); return { ok: true } } catch (error) { return { ok: false, error: failureOf(error) } } },
    async s05EnqueueForTask({ taskId, events }) {
      try { await (await boardQueue()).enqueueForTask(taskId, events); return { ok: true } } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    async s05TaskRecoverable({ taskId }) {
      try { const handle = await openBoard(); return { ok: true, value: handle.taskRecoverable(taskId) } } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    async s05QueueState() { return readQueueState() },
    /** Durable Session headers DSH holds now (id, preset, cwd, whether it has a parent): nothing invented. */
    async s05PersistedSessions() {
      const list = await ctx.sessionPersistence.list()
      return list.map((snap) => ({
        id: snap.header?.id ?? null, agentPreset: snap.header?.agentPreset ?? null, cwd: snap.header?.cwd ?? null,
        hasParent: Object.hasOwn(snap.header ?? {}, 'parentSession'),
      }))
    },
    s05HoldNextRequest({ sessionId }) {
      (model.holds ??= new Map()).set(sessionId, null)
      return true
    },
  }
}
