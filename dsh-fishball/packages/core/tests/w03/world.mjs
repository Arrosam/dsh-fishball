/**
 * W03 world ops (child side of ../w03-routing.test.mjs and ../w03-answers.test.mjs). On top of the W01 world
 * (../work-tools/world.mjs: a tool call through DSH's native execute or the definition's own execute, tool names,
 * resolved definitions) it registers its own board stand-in through `fishballInstance.taskPort.register`, creates task
 * Sessions the way the board does (`fishballInstance.taskSessions.create` by a traced `fishball-taskboard` row), watches
 * core's wake queue file and reads each Session's admitted wakes.
 *
 * The stand-in is preset board state, never core's behaviour under test. It keeps the task-session bindings (S02's
 * guard and core's lane choice read them) and a table of work bindings, and restates the board's answers from the
 * requirements: `workSession` (W01: an active binding of that task to exactly that worker on exactly that target epoch,
 * a step-bound binding needing exactly its stepId) and `workOwner` (W03 R1: the one active binding of the worker on
 * exactly that target epoch, else null; null for malformed arguments). Every port call is logged in order.
 *
 * Observation only: the queue file is read (never written) every W03_WORLD.watchPollMs while watching; each record
 * (an object with a string `key` and an object `target`) is kept with every time it newly appeared, so a record that
 * came, was handed and settled between two case reads is still seen. Admitted wakes are read from the session log
 * through fishball-shared's decodeWakeSource.
 */
import fs from 'node:fs'
import path from 'node:path'
import { WAKE_ORIGIN, decodeWakeSource } from 'fishball-shared/wake-source'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as workOps } from '../work-tools/world.mjs'
import { W03_WORLD } from './names.mjs'
export { prepare, ready } from '../work-tools/world.mjs'

const W = W03_WORLD
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : '')

/** Every wake record in a parsed queue document: an object with a string key and a target with a kind (not descended into). */
function recordsIn(value, into = []) {
  if (Array.isArray(value)) { for (const v of value) recordsIn(v, into); return into }
  if (!plain(value)) return into
  if (typeof value.key === 'string' && plain(value.target) && typeof value.target.kind === 'string') { into.push(value); return into }
  for (const v of Object.values(value)) recordsIn(v, into)
  return into
}

export function ops(input) {
  const { ctx, world } = input
  const base = workOps(input)
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = { log: [], sessions: new Map(), work: [], bindings: 0, withdraw: null, intercepted: [], watch: null }
  const record = (method, args) => state.log.push({ method, args: clone(args), at: Date.now() })

  const matches = (b, { targetId, endpointEpoch, sessionId }) => b.active && b.targetId === targetId && b.endpointEpoch === endpointEpoch && b.sessionId === sessionId
  /** R1 restated: the one active binding of the worker on exactly that target epoch; null otherwise or for malformed arguments. */
  function ownerAnswer(args) {
    if (!plain(args) || ![args.targetId, args.endpointEpoch, args.sessionId].every((v) => typeof v === 'string')) return null
    const b = state.work.find((x) => matches(x, args))
    return b ? { taskId: b.taskId, stepId: b.stepId, bindingId: b.bindingId } : null
  }
  /** W01's workSession restated: that task's active binding of that worker on that epoch, on exactly the call's step. */
  function workAnswer(args) {
    const b = state.work.find((x) => x.taskId === args?.taskId && matches(x, args ?? {}))
    if (!b) return { ok: false, code: W.notBound, field: W.field.sessionId }
    const given = args.stepId === undefined ? null : args.stepId
    if (given !== b.stepId) return { ok: false, code: W.notBound, field: W.field.stepId }
    return { ok: true, bindingId: b.bindingId, stepId: b.stepId }
  }
  function makePort(kind) {
    const port = {
      async check(args) { record(W.method.check, args); return { ok: true } },
      async attach(args) { record(W.method.attach, args); return { ok: true, bindingId: seed({ ...args, stepId: args?.stepId ?? null }) } },
      async bindTaskSession({ taskId, taskSessionId }) { state.sessions.set(taskId, taskSessionId); return { ok: true, revision: state.sessions.size } },
      taskSessionIdFor(taskId) { return state.sessions.get(taskId) ?? null },
      taskIdForSession(sessionId) {
        record(W.method.lookup, sessionId)
        for (const [taskId, owner] of state.sessions) if (owner === sessionId) return taskId
        return null
      },
      async workSession(args) { record(W.method.workSession, args); return workAnswer(args) },
      // Q04: a task's standing as the board answers it (every stand-in task is open, in its first generation);
      // core stamps each task wake with it and re-checks it at hand-over.
      taskStanding: (taskId) => (state.sessions.has(taskId) ? { taskSessionId: state.sessions.get(taskId), generation: 1, open: true } : null),
    }
    if (kind === W.port.full) port.workOwner = (args) => { record(W.method.workOwner, args); return ownerAnswer(args) }
    return port
  }
  function seed(binding) {
    const bindingId = W.bindingPrefix + ++state.bindings
    state.work.push({ stepId: null, active: true, ...binding, bindingId })
    return bindingId
  }

  async function queueRecords() {
    const home = ctx.profileContext.home
    const files = await Array.fromAsync(fs.promises.glob(W.wakeQueueGlob, { cwd: home }))
    const out = []
    for (const file of files) {
      let text
      try { text = fs.readFileSync(path.join(home, file), W.encoding) } catch { continue }
      try { recordsIn(JSON.parse(text), out) } catch { /* a file caught mid-write is read again on the next poll */ }
    }
    return out
  }
  /** One poll: each record present now; one that was absent on the previous poll counts one more appearance. */
  async function poll(watch) {
    const now = await queueRecords()
    const present = new Set()
    for (const r of now) {
      const id = JSON.stringify([r.key, r.target])
      present.add(id)
      const kept = watch.seen.get(id)
      if (!kept) watch.seen.set(id, { record: clone(r), appearances: 1, firstAt: Date.now() })
      else if (!watch.present.has(id)) kept.appearances += 1
    }
    watch.present = present
  }
  function startWatch() {
    stopWatch()
    const watch = { seen: new Map(), present: new Set(), timer: null, busy: false }
    watch.timer = setInterval(() => {
      if (watch.busy) return
      watch.busy = true
      poll(watch).finally(() => { watch.busy = false })
    }, W.watchPollMs)
    state.watch = watch
  }
  function stopWatch() { if (state.watch) clearInterval(state.watch.timer); state.watch = null }

  let boardRow
  const board = async () => (boardRow ??= loadCaller(await rootContext(ctx), W.board))
  const handles = new Map()

  return {
    ...base,
    /** Registers the stand-in of `kind` (full: with workOwner; no-work-owner: without it), replacing any earlier one. */
    w03PortRegister({ kind = W.port.full } = {}) {
      state.withdraw?.()
      state.withdraw = null
      try { state.withdraw = instance().taskPort.register(makePort(kind)) } catch (error) { return { ok: false, error: failureOf(error) } }
      return { ok: true }
    },
    w03PortWithdraw() { state.withdraw?.(); state.withdraw = null; return true },
    /** The board's committed task-session binding of `taskId` (null removes it). */
    w03BindTask({ taskId, sessionId }) { if (sessionId === null) state.sessions.delete(taskId); else state.sessions.set(taskId, sessionId); return true },
    /** A work binding as the board holds it ({taskId, stepId?, targetId, endpointEpoch, sessionId}); answers its bindingId. */
    w03Seed({ binding }) { return seed(binding) },
    /** The board's detach of one work binding (ended, never active again). */
    w03Detach({ bindingId }) { const b = state.work.find((x) => x.bindingId === bindingId); if (b) b.active = false; return Boolean(b) },
    w03Work: () => state.work.map((b) => ({ ...b })),
    w03Log: ({ method } = {}) => state.log.filter((e) => method === undefined || e.method === method),
    w03ClearLog() { state.log = []; return true },
    /**
     * fishballInstance.taskSessions.create({taskId, brief}) by the traced board row (S04: core binds the new Session through
     * this world's port, then hands it the brief, which starts its first turn); waits until that turn ended and the Agent
     * is idle, so the case starts from a quiet task. Answers the session id or the failure.
     */
    async w03CreateTask({ taskId }) {
      try {
        const out = await (await board()).instance.taskSessions.create({ taskId, brief: W.brief(taskId) })
        handles.set(out.sessionId, out.handle)
        await until(async () => (await world.logEvents(out.sessionId)).some((e) => e.type === W.turnEnd), W.briefTurn.turnMs, W.briefTurn.pollMs)
        await world.whenIdle(out.handle.agent)
        return { ok: true, sessionId: out.sessionId }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** The traced board row opens its queue capability (fishballInstance.boardQueue.open()): a live board from now on. */
    async w03BoardOpen() {
      try { await (await board()).instance.boardQueue.open(); return { ok: true } } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** The tool names a live Agent resolves (no Agent: null). */
    w03ToolNames({ sessionId }) { const agent = ctx.agents.get(sessionId); return agent ? agent.ctx.tools.getAll(agent).map((t) => t.name) : null },
    /** Starts (or restarts, forgetting what was seen) the queue file watch. */
    w03WatchStart() { startWatch(); return true },
    w03WatchStop() { stopWatch(); return true },
    /** Every record the watch has seen, with how many times it newly appeared. */
    w03Watched: () => [...(state.watch?.seen.values() ?? [])].map((x) => ({ ...x.record, appearances: x.appearances, firstAt: x.firstAt })),
    /** The records in the queue file now. */
    w03Queue: () => queueRecords(),
    /**
     * The wakes the session's log admitted: per user/message carrying wake items, its id, turn-start count so far and the
     * connector items it carries ({key, ref, text of its blocks}); `all` lists every item (any origin).
     */
    async w03Deliveries({ sessionId }) {
      const events = await world.logEvents(sessionId)
      const out = []
      let turns = 0
      for (const e of events) {
        if (e.type === W.turnStart) turns += 1
        if (e.type !== W.userMessage) continue
        const items = decodeWakeSource(e.data)
        if (!items.length) continue
        const content = e.data.content ?? []
        const view = (item) => ({ key: item.key, origin: item.origin, ref: clone(item.ref), text: item.blocks ? textOf(content.slice(...item.blocks)) : textOf(content) })
        out.push({ id: e.data.id ?? null, turns, items: items.filter((i) => i.origin === WAKE_ORIGIN.connector).map(view), all: items.map(view), text: textOf(content) })
      }
      return { deliveries: out, turns }
    },
    /** Every user/message text of the session's log (any source), for a marker search. */
    async w03Texts({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === W.userMessage).map((e) => textOf(e.data?.content)) },
    /**
     * A plugin row (W03_WORLD.interceptor) registers one turn-finished interceptor for the workers `sessionIds`: it
     * accepts, then releases the event to Fishball, as the board does for a bound task with its own Session (R5).
     */
    async w03Intercept({ sessionIds }) {
      const row = await loadCaller(await rootContext(ctx), W.interceptor)
      const wanted = new Set(sessionIds)
      try {
        row.instance.events.intercept({ pluginId: W.interceptor, types: [W.turnFinished], filter: (event) => wanted.has(event.sourceSessionId) }, async (event, ctl) => {
          const entry = { eventId: event.eventId, sourceSessionId: event.sourceSessionId, accepted: null, released: null }
          state.intercepted.push(entry)
          entry.accepted = await ctl.accept()
          entry.released = await ctl.release(event, { toFishball: true })
        })
      } catch (error) { return { ok: false, error: failureOf(error) } }
      return { ok: true }
    },
    w03Intercepted: () => state.intercepted.map((x) => ({ ...x })),
  }
}