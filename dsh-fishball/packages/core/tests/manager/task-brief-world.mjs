/**
 * S04 world ops (child side of ../task-brief.test.mjs): the async first brief of a board task, inside a booted DSH with
 * core (real Agents, presets, session logs, DSH's compaction, the scripted model). The board is a real loader row named
 * `fishball-taskboard` (traced-receiver.mjs loadCaller), so Cordis traces each create to the board producer; other
 * names are other plugins. The task port is this world's own stand-in, registered through
 * `fishballInstance.taskPort.register` and switchable between the answer kinds of the S04 contract (S04_WORLD.port). It is
 * preset board state, never core's behaviour under test: it records each bindTaskSession call (its arguments, whether the
 * Agent was live, how many briefs that session's log held at that moment) and answers as the case set it.
 * Every fact is read from a public surface: fishballInstance, the handles it answers, DSH's agents registry and
 * `agent/created` event, session headers and logs, the scripted model's request digests, the profile home.
 */
import fs from 'node:fs'
import path from 'node:path'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
import { loadCaller, rootContext } from './traced-receiver.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export const S04_WORLD = Object.freeze({
  board: 'fishball-taskboard',
  /** A fixture plugin that registers a recording task setup (S03 manager.registerTaskSetup). */
  setupPlugin: 'fbtest-s04-setup',
  instance: CORE_WORLD.services.instance,
  /** The task folder under the profile home (requirement A3: <profileContext.home>/fishball/tasks/<taskId>). */
  tasksDir: Object.freeze(['fishball', 'tasks']),
  briefKind: 'fishball-task-brief', userMessage: 'user/message', turnEnd: 'turn/end', idle: 'idle', userKind: 'user',
  sessionEvent: 'session/event', agentCreated: 'agent/created', compaction: 'compaction',
  /** IPC stand-ins for request members JSON cannot carry (an absent request or member). */
  omit: Object.freeze({ request: 'request', taskId: 'taskId', brief: 'brief' }),
  /**
   * The task port kinds (harness switch): none registered; a port without bindTaskSession; bindTaskSession answering ok,
   * a refusal {ok:false, code, field?}, one malformed value (`value`), a synchronous throw, a rejection; and
   * `okRefusedFollowup`: ok, after making the new Agent's own followup throw (a stand-in for DSH refusing the brief).
   */
  port: Object.freeze({ none: 'none', noBind: 'no-bind', ok: 'ok', refuse: 'refuse', malformed: 'malformed', throws: 'throws', rejects: 'rejects', okRefusedFollowup: 'ok-refused-followup' }),
  refusedFollowup: 'fbtest-s04: DSH refused the followup',
  /** IPC stand-ins for malformed answers JSON cannot carry. */
  undefinedValue: '$undefined',
  budget: Object.freeze({ turnMs: 60_000, settleMs: 15_000, pollMs: 25, compactMs: 60_000 }),
})
const W = S04_WORLD

const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error), isTypeError: error instanceof TypeError, isError: error instanceof Error })
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))

/**
 * A holds map for the scripted model (fake-llm `model.holds`): the FIRST conversation request of every session not in
 * `known` is held open (until world `release`), whatever its id. Each session is held at most once.
 */
class HoldNewSessions extends Map {
  constructor(entries, known) { super(entries); this.known = known; this.seen = new Set(); this.active = true }
  has(sessionId) {
    if (this.active && !super.has(sessionId) && !this.known.has(sessionId) && !this.seen.has(sessionId)) { this.seen.add(sessionId); super.set(sessionId, null) }
    return super.has(sessionId)
  }
}

export function ops(input) {
  const { ctx, model, world } = input
  const base = coreOps(input)
  const instance = () => ctx.get(W.instance)
  const callers = new Map()
  async function caller(pluginId) {
    if (!callers.has(pluginId)) callers.set(pluginId, loadCaller(await rootContext(ctx), pluginId))
    return callers.get(pluginId)
  }
  /** One ordering counter shared by the setup fixture, the port and create's answer (who ran before whom). */
  let seq = 0
  const created = []
  ctx.on(W.agentCreated, ({ agent }) => { created.push({ id: agent?.id ?? null, seq: ++seq }) })
  const setups = []
  const handles = new Map()
  const pending = new Map()
  const port = { kind: W.port.none, code: null, field: undefined, value: undefined, calls: [], bindings: new Map(), withdraw: null }

  const briefsIn = async (sessionId) => (await world.logEvents(sessionId)).filter((e) => e.type === W.userMessage && e.data?.source?.kind === W.briefKind).length
  const liveCount = () => ctx.agents.list().length

  /** The port object of the current kind; bindTaskSession records, then answers as the case set it. */
  function portObject() {
    const lookups = {
      taskSessionIdFor: (taskId) => port.bindings.get(taskId) ?? null,
      taskIdForSession(sessionId) { for (const [taskId, owner] of port.bindings) if (owner === sessionId) return taskId; return null },
    }
    if (port.kind === W.port.noBind) return lookups
    return {
      ...lookups,
      bindTaskSession(args) {
        const id = args?.taskSessionId
        const call = { args: clone(args), argCount: arguments.length, seq: ++seq, live: typeof id === 'string' && ctx.agents.get(id) !== undefined, briefsAtBind: null, kind: port.kind }
        port.calls.push(call)
        if (port.kind === W.port.throws) throw new Error('fbtest-s04 bindTaskSession threw')
        if (port.kind === W.port.rejects) return Promise.reject(new Error('fbtest-s04 bindTaskSession rejected'))
        return (async () => {
          call.briefsAtBind = typeof id === 'string' ? await briefsIn(id) : null
          if (port.kind === W.port.malformed) return port.value === W.undefinedValue ? undefined : clone(port.value)
          if (port.kind === W.port.refuse) return { ok: false, code: port.code, ...(port.field === undefined ? {} : { field: port.field }) }
          port.bindings.set(args.taskId, id)
          if (port.kind === W.port.okRefusedFollowup) {
            const agent = ctx.agents.get(id)
            if (agent) agent.followup = () => { throw new Error(W.refusedFollowup) }
          }
          return { ok: true, revision: port.bindings.size }
        })()
      },
    }
  }

  /** The request one IPC description stands for (`omit` drops the request or one member; `cwd` only when given). */
  const requestOf = ({ omit = [], taskId, brief, cwd, hasCwd = false }) => {
    if (omit.includes(W.omit.request)) return undefined
    const request = {}
    if (!omit.includes(W.omit.taskId)) request.taskId = taskId
    if (!omit.includes(W.omit.brief)) request.brief = brief
    if (hasCwd) request.cwd = cwd
    return request
  }

  /** One create by `pluginId`'s traced row; answers its settled outcome and what happened meanwhile. Never throws. */
  async function createOnce(pluginId, request) {
    const { instance: rowInstance } = await caller(pluginId)
    const from = { created: created.length, binds: port.calls.length, setups: setups.length }
    let outcome
    try {
      const out = await rowInstance.taskSessions.create(request)
      const agent = out?.handle?.agent
      if (typeof out?.sessionId === 'string' && out.handle) handles.set(out.sessionId, out.handle)
      outcome = {
        status: 'fulfilled', seq: ++seq, sessionId: out?.sessionId ?? null, keys: Object.keys(out ?? {}).sort(),
        agentId: agent?.id ?? null, registered: agent !== undefined && ctx.agents.get(out.sessionId) === agent, disposable: typeof out?.handle?.dispose === 'function',
      }
    } catch (error) { outcome = { status: 'rejected', seq: ++seq, ...failureOf(error) } }
    return { outcome, from }
  }
  /** What a settled create left behind: Agents created meanwhile (and whether each is still live), bind calls, setups. */
  const sinceOf = (from) => ({
    created: created.slice(from.created).map((c) => ({ ...c, live: ctx.agents.get(c.id) !== undefined })),
    binds: port.calls.slice(from.binds), setups: setups.slice(from.setups),
  })
  const agentOf = (sessionId) => {
    const agent = handles.get(sessionId)?.agent ?? ctx.agents.get(sessionId)
    if (!agent) throw new Error('no live task Agent for ' + sessionId)
    return agent
  }
  const whenIdle = (agent, ms = W.budget.turnMs) => until(() => agent.status === W.idle, ms, W.budget.pollMs)

  return {
    ...base,
    liveCount,
    /** Registers the recording task setup once (by the fixture plugin's own row). */
    async s04Setup() {
      const { instance: rowInstance } = await caller(W.setupPlugin)
      rowInstance.manager.registerTaskSetup(W.setupPlugin, function (_scope, live, identity) {
        setups.push({ liveId: live?.id ?? null, argCount: arguments.length, identity: identity === undefined ? null : { ...identity }, frozen: Object.isFrozen(identity), seq: ++seq })
      })
      return true
    },
    /** Withdraws any held port, then registers one of `kind` (none: the holder stays empty). */
    s04Port({ kind, code = null, field, value }) {
      port.withdraw?.()
      port.withdraw = null
      Object.assign(port, { kind, code, field, value })
      if (kind === W.port.none) return { ok: true }
      try { port.withdraw = instance().taskPort.register(portObject()) } catch (error) { return { ok: false, error: failureOf(error) } }
      return { ok: true }
    },
    s04Binds: () => port.calls,
    /** The session the port holds for `taskId` now (null: unbound). */
    s04Bound: ({ taskId }) => port.bindings.get(taskId) ?? null,
    s04Setups: () => setups,
    /** One create of `request` (IPC description) by `caller` (default the board). */
    async s04Create({ caller: pluginId = W.board, ...description }) {
      const liveBefore = liveCount()
      const { outcome, from } = await createOnce(pluginId, requestOf(description))
      return { outcome, liveBefore, liveAfter: liveCount(), ...sinceOf(from) }
    },
    /** Concurrent creates by the board, one per description. */
    async s04CreateMany({ requests }) {
      const liveBefore = liveCount()
      const from = { created: created.length, binds: port.calls.length, setups: setups.length }
      const results = await Promise.all(requests.map((d) => createOnce(W.board, requestOf(d)).then((r) => r.outcome)))
      return { results, liveBefore, liveAfter: liveCount(), ...sinceOf(from) }
    },
    /**
     * Starts a board create under `key` and waits up to `ms` for it: answers whether it settled by then (and how). The
     * create keeps running when it has not; s04Settle({key}) awaits it.
     */
    async s04CreateWithin({ key, ms, ...description }) {
      const run = createOnce(W.board, requestOf(description)).then((r) => r.outcome)
      pending.set(key, run)
      const late = Symbol('late')
      const value = await Promise.race([run, new Promise((resolve) => setTimeout(resolve, ms, late))])
      return value === late ? { settled: false } : { settled: true, outcome: value }
    },
    async s04Settle({ key }) { const out = await pending.get(key); pending.delete(key); return out },
    /** Holds the first model request of every session that is not live now (or `known`); `on: false` stops holding. */
    s04HoldNew({ on, known = [] }) {
      if (!on) { if (model.holds instanceof HoldNewSessions) model.holds.active = false; return true }
      model.holds = new HoldNewSessions(model.holds ?? [], new Set([...ctx.agents.list().map((a) => a.id), ...known]))
      return true
    },
    /** The task folder of `taskId` under the profile home: its path, whether it is a folder, its real path. */
    s04TaskDir({ taskId }) {
      const dir = path.join(ctx.get('profileContext').home, ...W.tasksDir, taskId)
      const exists = fs.existsSync(dir)
      return { dir, exists, isDir: exists && fs.statSync(dir).isDirectory(), real: exists ? fs.realpathSync(dir) : null }
    },
    s04Mkdir({ dir }) { fs.mkdirSync(dir, { recursive: true }); return fs.realpathSync(dir) },
    s04Exists: ({ file }) => fs.existsSync(file),
    s04Live: ({ sessionId }) => ctx.agents.get(sessionId) !== undefined,
    /** Waits until the task session's log holds a turn end and its Agent is idle (its first, brief-started turn). */
    async s04FirstTurn({ sessionId }) {
      const ended = await until(async () => (await world.logEvents(sessionId)).some((e) => e.type === W.turnEnd), W.budget.turnMs, W.budget.pollMs)
      const idle = Boolean(await whenIdle(agentOf(sessionId)))
      return { ended: Boolean(ended), idle }
    },
    /** One owner turn on a task Agent; answers its model requests (digests) and turn ends. */
    async s04Turn({ sessionId, text }) {
      const { createUserMessage } = await importRuntime(CORE_WORLD.llm)
      const agent = agentOf(sessionId)
      await whenIdle(agent)
      const from = model.requests.length
      const ends = []
      const stop = ctx.on(W.sessionEvent, (session, event) => { if (session.id === sessionId && event.type === W.turnEnd) ends.push(event.data?.reason ?? null) })
      try {
        agent.steer(createUserMessage({ content: [{ type: 'text', text }], source: { kind: W.userKind } }))
        await until(() => ends.length > 0, W.budget.turnMs, W.budget.pollMs)
        const idle = Boolean(await whenIdle(agent))
        return { idle, ends, requests: world.requestsOf(sessionId, from) }
      } finally { stop() }
    },
    /** DSH's manual compaction of an idle task session through its preset's compaction engine. */
    async s04Compact({ sessionId }) {
      const agent = agentOf(sessionId)
      await whenIdle(agent)
      try {
        const result = await ctx.agentPresets.serviceFor(agent, W.compaction).compactNow(agent, AbortSignal.timeout(W.budget.compactMs))
        await whenIdle(agent)
        return { compacted: Boolean(result) }
      } catch (error) { return { compacted: false, error: failureOf(error) } }
    },
    /** Model requests of a session since index `from` of the whole request list (digests). */
    s04Requests: ({ sessionId, from = 0 }) => world.requestsOf(sessionId, from),
    s04RequestCount: () => model.requests.length,
  }
}