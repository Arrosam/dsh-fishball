/**
 * The policy suites' shared fixture; no DSH is booted. watchdogWorld: src/core.js over fake connector
 * services, a scripted judge, fake patrol timers and held defers, with the real store.js writing in
 * memory (store.test.mjs passes a real dir); state.reading and state.stopping hold sessions.read and
 * sessions.stop while set. judgeWorld: src/judge.js bound to the installed DSH over a fake row context
 * whose saved side session answers each steer once state.idle (agent.whenIdle) resolves.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { importBound, versions } from 'dsh-connector-test-helpers/sdk'
import { createWatchdog } from '../src/core.js'
import { openBriefStore } from '../src/store.js'
import { TOOL, VERDICT } from '../src/constants.js'

export const [P, Q, ROOT, CHILD, PURPOSE] = ['principal-p', 'principal-q', 'root-1', 'child-1', 'Fix the login bug']
export const CONFIG = Object.freeze({ minCheckIntervalSeconds: 60, readMaxMessages: 8, readMaxBytes: 8192, checkTimeoutSeconds: 30, judgeReasonMaxChars: 1000 })
export const MS = 1000
export const PASS = Object.freeze({ verdict: VERDICT.pass })
/** An approvable scope: a judged allow decides only under one (with no scope it passes to the manager). */
export const SCOPE = 'Running the test suite'
export const ALLOW = Object.freeze({ verdict: VERDICT.allow, reason: 'in scope' })
export const DRIFT = Object.freeze({ verdict: VERDICT.drifted, reason: 'off purpose' })
/** Scripted judge answers: resolve undefined (unreadable); reject only once the signal aborts. */
export const UNREADABLE = Symbol('unreadable')
export const HANGS = Symbol('hangs')
const DESCRIPTOR = Object.freeze({ toolName: 'bash', reason: 'run tests', arguments: '{"command":"npm test"}', argumentsStatus: 'complete' })

export const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve)) }
export const msgs = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ seq: from + i, role: 'assistant', text: 'step ' + (from + i) }))
/** Watches a promise without awaiting it: {settled, value, error, promise}. */
export const observe = (promise) => { const o = { settled: false, promise }; promise.then((value) => Object.assign(o, { settled: true, value }), (error) => Object.assign(o, { settled: true, error })); return o }
export const failsWith = (promise, code, what = code) => assert.rejects(promise, (e) => { assert.equal(e?.code, code, what + ': ' + String(e?.stack ?? e)); return true })

function script(call, answer) {
  if (answer instanceof Error) call.reject(answer)
  else if (answer === HANGS) call.signal.addEventListener('abort', () => call.reject(call.signal.reason), { once: true })
  else call.resolve(answer === UNREADABLE ? undefined : answer)
}

/**
 * verdicts: the judge's answers in call order; a later call is held until answer(i, value) and
 * ignores its signal (a judge that answers late). start(input, w): dshConnectorSessions.start.
 * config: settings added to (or replacing) CONFIG, e.g. superviseAllStarts (unset: on) or a stale defaultScope.
 * state.managerError: sessions.managerOf throws it while set (a brief that throws).
 */
export async function watchdogWorld(t, { manager = P, messages = [], verdicts = [], start, dir, config = {} } = {}) {
  const logs = []
  const logger = { warn: (...args) => logs.push(args) }
  const state = { manager, messages: [...messages], verdicts: [...verdicts], calls: [], stops: [], events: [], starts: [], deferred: [], writes: 0 }
  const write = async (file, text) => { state.writes++; if (dir) await fs.promises.writeFile(file, text) }
  // Without a dir the store opens this folder, which holds no briefs.json (its mkdir is a no-op).
  const store = await openBriefStore({ dir: dir ?? import.meta.dirname, logger, write })
  const timers = { pending: new Map(), next: 0, setTimeout(fn, ms) { this.pending.set(++this.next, ms); return this.next }, clearTimeout(id) { this.pending.delete(id) } }
  const w = { store, state, timers, logs }
  const sessions = {
    rootOf: (id) => (id === CHILD ? ROOT : id),
    managerOf: (id) => { if (state.managerError) throw state.managerError; return id === ROOT ? state.manager : undefined },
    read: async ({ maxMessages }) => { await state.reading; return { messages: state.messages.slice(-maxMessages), truncated: state.messages.length > maxMessages } },
    stop: async (input) => { state.stops.push({ ...input }); await state.stopping },
    ...(start && { start: (input) => start(input, w) }),
  }
  const emit = async (event) => { state.events.push(event); return { ok: true } }
  const judge = (brief, prompt, signal) => {
    const call = { prompt, signal, ...Promise.withResolvers() }
    state.calls.push(call)
    if (state.verdicts.length > 0) script(call, state.verdicts.shift())
    return call.promise
  }
  let connected = true
  const wd = createWatchdog({ store, services: () => (connected ? { sessions, emit } : undefined), judge: { judge }, config: { ...CONFIG, ...config }, timers, now: () => 1, logger, defer: (fn) => state.deferred.push(fn) })
  t.after(() => wd.close())
  return Object.assign(w, {
    wd,
    sessions,
    disconnect: () => { connected = false },
    claims: () => wd.delegate.claims(ROOT),
    watermark: () => store.get(ROOT).watermark,
    call: (tool, args = {}, who = P) => wd.call(tool, { sessionId: ROOT, ...args }, who),
    brief: (args = {}, who = P) => w.call(TOOL.brief, { purpose: PURPOSE, ...args }, who),
    decide: (descriptor = DESCRIPTOR, signal) => wd.delegate.decide({ sessionId: ROOT, descriptor }, { signal }),
    async answer(i, value) { await flush(); assert.ok(state.calls[i], 'judge call ' + i + ' was made'); state.calls[i].resolve(value) },
    async runDeferred() { for (const fn of state.deferred.splice(0)) fn(); await flush() },
  })
}

/**
 * A scripted dshConnectorSessions.start (the `start` option): manager(principalKey) manages ROOT,
 * afterManaged runs, what Watchdog set up then is recorded in state.duringStart. As the connector's
 * start does (sessions.d.ts), a throw from afterManaged is recorded (state.afterManagedErrors) and the
 * start still answers.
 */
export const startsWith = ({ managed = true, manager = (key) => key, answer = {} } = {}) => async (input, w) => {
  w.state.starts.push({ principalKey: input.principalKey, args: input.args })
  if (managed) w.state.manager = manager(input.principalKey)
  try { await input.afterManaged(ROOT, managed) } catch (error) { (w.state.afterManagedErrors ??= []).push(error) }
  w.state.duringStart = { claims: w.claims(), brief: w.store.get(ROOT), timers: [...w.timers.pending.values()] }
  return { ok: true, sessionId: ROOT, managed, running: true, ...answer }
}
/** A K1 start refusal: {ok: false, code} and message when given. */
export const startRefusal = (code, message) => ({ ok: false, code, ...(message === undefined ? {} : { message }) })
/** A start that answers startRefusal(code, message), never calling afterManaged. */
export const refusesWith = (code, message) => async (input, w) => {
  w.state.starts.push({ principalKey: input.principalKey, args: input.args })
  return startRefusal(code, message)
}

export const JUDGE_MODEL = Object.freeze({ provider: 'cheap', model: 'mini' })
export const SIDE_ID = 'side-1'

/** A fake DSH llm: cheap/mini and cheap/mini-reason (efforts low, high); resolves a route unchanged. */
export function fakeLlm({ providers = [{ id: 'cheap' }], models = [{ id: 'mini' }, { id: 'mini-reason' }], resolve = async (req) => ({ ...req }), listModels = async () => models } = {}) {
  const efforts = { 'mini-reason': { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } } }
  return { listProviders: () => providers, listModels, resolveModelInfo: async (_provider, model) => efforts[model], resolveCallConfig: resolve }
}
export const llmContext = (llm) => ({ get: (name) => (name === 'llm' ? llm : undefined) })
export const fakeLogger = () => { const warnings = []; return { warnings, warn: (...args) => warnings.push(args) } }

/**
 * steer replaces the side agent's reply; lookup(i) answers the i-th model lookup (undefined: the
 * default list); agentModel(session) is the side agent's model. A default reply records the route
 * the model reports as a request header, appends answer as the assistant message and ends the turn.
 */
export async function judgeWorld({ steer, lookup, llm, agentModel, answer = '{"verdict":"ok","reason":"fine"}' } = {}) {
  const { createJudge } = await importBound(versions()[0], path.join(import.meta.dirname, '../src/judge.js'))
  const state = { handlers: new Set(), events: [], routed: [], cancels: [], offs: 0, creates: 0, resolves: 0, steers: 0, lookups: 0, restricts: [], idle: Promise.resolve() }
  const session = { id: SIDE_ID, append: (type, data) => state.events.push({ type, data }), snapshotEvents: () => [...state.events] }
  const say = (text) => session.append('assistant/message', { message: { content: [{ type: 'text', text }] } })
  function reply(agent) {
    const config = agent.model.current?.()
    if (config) { state.routed.push(config); session.append('request/header', { header: { config } }) }
    say(answer)
    for (const handler of [...state.handlers]) handler(session, { type: 'turn/end' })
  }
  const makeAgent = () => {
    const agent = {
      session, model: agentModel?.(session) ?? { select() {} }, whenIdle: () => state.idle,
      ctx: { tools: { restrict: (mask) => { state.restricts.push(mask) } } },
      steer: (m) => { state.steers++; return steer ? steer(m) : queueMicrotask(() => reply(agent)) },
    }
    return agent
  }
  let agent = makeAgent()
  const ctx = {
    ...llmContext(llm ?? fakeLlm(lookup && { listModels: () => lookup(state.lookups++) ?? Promise.resolve([{ id: JUDGE_MODEL.model }]) })),
    on: (_name, handler) => { state.handlers.add(handler); return () => { state.offs++; state.handlers.delete(handler) } },
    sessionController: {
      create: async () => { state.creates++; return { sessionId: SIDE_ID } },
      resolveAgent: async () => { state.resolves++; return { agent } },
      cancel: (input) => { state.cancels.push(input) },
    },
  }
  const logger = fakeLogger()
  // The brief's side session exists, so the home (never created) is never touched.
  const brief = Object.freeze({ sessionId: ROOT, principalKey: P, purpose: 'p', scope: '', paused: false, watermark: -1, sideSessionId: SIDE_ID })
  const judgeFor = (model) => createJudge(ctx, { home: path.join(path.sep, 'nonexistent-watchdog-home'), store: { get() {}, async update() {} }, model, logger })
  const judge = judgeFor(JUDGE_MODEL)
  return {
    state, logger, say,
    judge: (prompt, signal) => judge.judge(brief, prompt, signal),
    /** A judgement on a new judge for model (a settings change makes a new judge). */
    judgeWith: (model) => judgeFor(model).judge(brief, 'Judge this request'),
    reopen: () => { agent = makeAgent() },
    selections: () => state.events.filter((e) => e.type === 'model/selection').map((e) => e.data),
  }
}
