/**
 * The shared fixture of the policy suites. No DSH is booted.
 *
 * - watchdogWorld: src/core.js over fake connector services (one root session and its subagent,
 *   a manager the case can change, a bounded message read, recorded stops, events and starts), a
 *   scripted judge, fake patrol timers and held defers. The store is the real store.js; by default
 *   it opens a directory that holds no briefs.json and writes nowhere (an in-memory write that is
 *   counted), so only store.test.mjs passes a real temp dir.
 * - judgeWorld: src/judge.js (bound to the installed DSH) over a fake row context: one saved side
 *   session whose agent answers each steer and ends its turn, a fake llm service (fakeLlm) and
 *   counters for every side-session operation.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { importBound, versions } from 'dsh-connector-test-helpers/sdk'

const SRC = path.resolve(import.meta.dirname, '../src')
const { createWatchdog } = await import('../src/core.js')
const { openBriefStore } = await import('../src/store.js')
const { TOOL, VERDICT } = await import('../src/constants.js')

export const P = 'principal-p'
export const Q = 'principal-q'
export const ROOT = 'root-1'
export const CHILD = 'child-1'
export const PURPOSE = 'Fix the login bug'
export const CONFIG = Object.freeze({ minCheckIntervalSeconds: 60, readMaxMessages: 8, readMaxBytes: 8192, checkTimeoutSeconds: 30 })
export const MS = 1000
export const DESCRIPTOR = Object.freeze({ toolName: 'bash', reason: 'run tests', arguments: '{"command":"npm test"}', argumentsStatus: 'complete' })
export const PASS = Object.freeze({ verdict: VERDICT.pass })
export const ALLOW = Object.freeze({ verdict: VERDICT.allow, reason: 'in scope' })
export const DRIFT = Object.freeze({ verdict: VERDICT.drifted, reason: 'off purpose' })
/** Scripted judge answer: the port resolves undefined (an unreadable answer). */
export const UNREADABLE = Symbol('unreadable')
/** Scripted judge answer: never answers; rejects with its signal's reason once the signal aborts. */
export const HANGS = Symbol('hangs')
/** A directory with no briefs.json: the default store opens empty and its mkdir is a no-op. */
const NO_STORE_FILE = import.meta.dirname

export const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve)) }
export const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
export const msgs = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ seq: from + i, role: 'assistant', text: 'step ' + (from + i) }))
/** Watches a promise without awaiting it: {settled, value, error, promise}. */
export const observe = (promise) => { const o = { settled: false, promise }; promise.then((value) => Object.assign(o, { settled: true, value }), (error) => Object.assign(o, { settled: true, error })); return o }
export const coded = (code, message = code) => Object.assign(new Error(message), { code })
/** The promise rejects with an error whose code is the given one. */
export const failsWith = (promise, code, what = code) => assert.rejects(promise, (e) => { assert.equal(e?.code, code, what + ': ' + String(e?.stack ?? e)); return true })

/** Patrol timers that never fire on their own: pending maps id → {fn, ms}. */
function fakeTimers() {
  const pending = new Map()
  let next = 0
  return {
    pending,
    setTimeout(fn, ms) { const id = ++next; pending.set(id, { fn, ms }); return id },
    clearTimeout(id) { pending.delete(id) },
    delays: () => [...pending.values()].map((timer) => timer.ms),
  }
}

/** Settles one judge call by its scripted answer (see UNREADABLE, HANGS). */
function script(call, answer) {
  if (answer instanceof Error) call.reject(answer)
  else if (answer === UNREADABLE) call.resolve(undefined)
  else if (answer === HANGS) {
    const abort = () => call.reject(call.signal.reason)
    if (call.signal?.aborted) abort()
    else call.signal?.addEventListener('abort', abort, { once: true })
  } else call.resolve(answer)
}

/**
 * core.js in a fake world. verdicts: the judge's scripted answers, in call order; a call past them
 * is held until answer(i, value) and ignores its signal (a judge that answers late). start:
 * (input, w) → result, the connector's dshConnectorSessions.start (absent unless given). dir: a
 * real store directory (the store then writes to disk).
 */
export async function watchdogWorld(t, { manager = P, messages = [], verdicts = [], config = CONFIG, start, dir } = {}) {
  const logs = []
  const logger = { warn: (...args) => logs.push(args) }
  const state = { manager, messages: [...messages], verdicts: [...verdicts], calls: [], stops: [], events: [], starts: [], deferred: [], writes: 0 }
  const write = async (file, text) => { state.writes++; if (dir !== undefined) await fs.promises.writeFile(file, text) }
  const store = await openBriefStore({ dir: dir ?? NO_STORE_FILE, logger, write })
  const w = {}
  const sessions = {
    rootOf: (id) => (id === CHILD ? ROOT : id),
    managerOf: (id) => (id === ROOT ? state.manager : undefined),
    read: async ({ maxMessages }) => ({ messages: state.messages.slice(-maxMessages), truncated: state.messages.length > maxMessages }),
    // Every stop is recorded with its input: each stop names its cause.
    stop: async (input) => { state.stops.push({ ...input }) },
    ...(start ? { start: (input) => start(input, w) } : {}),
  }
  const emit = async (event) => { state.events.push(event); return { ok: true, eventId: 'e' + state.events.length } }
  const judge = {
    judge(brief, prompt, signal) {
      const call = { prompt, signal, ...deferred() }
      state.calls.push(call)
      if (state.verdicts.length > 0) script(call, state.verdicts.shift())
      return call.promise
    },
  }
  const timers = fakeTimers()
  let connected = true
  const wd = createWatchdog({
    store, services: () => (connected ? { sessions, emit } : undefined), judge, config, timers, now: () => 1, logger, defer: (fn) => state.deferred.push(fn),
  })
  t.after(() => wd.close())
  return Object.assign(w, {
    wd, store, state, timers, logs,
    disconnect: () => { connected = false },
    prompt: (i) => state.calls[i].prompt,
    watermark: () => store.get(ROOT).watermark,
    /** One of Watchdog's tools on ROOT (args may name another session) as who calls it. */
    call: (tool, args = {}, who = P) => wd.call(tool, { sessionId: ROOT, ...args }, who),
    brief: (args = {}, who = P) => wd.call(TOOL.brief, { sessionId: ROOT, purpose: PURPOSE, ...args }, who),
    decide: ({ descriptor = DESCRIPTOR, signal } = {}) => wd.delegate.decide({ sessionId: ROOT, descriptor }, { signal }),
    /** Waits for the i-th judge call, then answers it. */
    async answer(i, value) { await flush(); assert.ok(state.calls[i], 'judge call ' + i + ' was made'); state.calls[i].resolve(value) },
    /** Runs the work deferred until after a request was answered (a permission drift's stop). */
    async runDeferred() { for (const fn of state.deferred.splice(0)) fn(); await flush() },
  })
}

// ------------------------------------------------------------------------------------------------ judge.js

export const SIDE_ID = 'side-1'
/** A brief whose side session was created earlier: the judge resumes it and never creates one. */
export const SIDE_BRIEF = Object.freeze({ sessionId: ROOT, principalKey: P, purpose: 'p', scope: '', paused: false, watermark: -1, sideSessionId: SIDE_ID })
export const JUDGE_MODEL = Object.freeze({ provider: 'cheap', model: 'mini' })
/** The judge's home: never created, since every case resumes the saved side session. */
const HOME_UNUSED = path.join(path.sep, 'nonexistent-watchdog-home')

/** A fake DSH llm service: cheap/mini and cheap/mini-reason (efforts low, high); resolves a route unchanged. */
export function fakeLlm({
  providers = [{ id: 'cheap' }],
  models = { cheap: [{ id: 'mini' }, { id: 'mini-reason' }] },
  infos = { 'cheap/mini-reason': { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } } },
  resolve = async (req) => ({ ...req }),
  listModels = async (provider) => models[provider] ?? [],
} = {}) {
  return { listProviders: () => providers, listModels, resolveModelInfo: async (provider, model) => infos[provider + '/' + model], resolveCallConfig: resolve }
}
/** A row context offering only llm (undefined: no llm service). */
export const llmContext = (llm) => ({ get: (name) => (name === 'llm' ? llm : undefined) })
export const fakeLogger = () => { const warnings = []; return { warnings, warn: (...args) => warnings.push(args) } }

/**
 * judge.js over a fake ctx. steer(message) replaces the side agent's answer; lookup(i) answers the
 * llm's i-th model lookup (a promise; undefined → the default list); llm replaces the llm service;
 * agentModel(session) is the side agent's model (default: a select() that records nothing). Each
 * default steer records the route the agent's model reports (routed) as a request header, appends
 * the answer text as the assistant message, then ends the turn.
 */
export async function judgeWorld({ steer, lookup, llm, agentModel, answer = '{"verdict":"ok","reason":"fine"}' } = {}) {
  const { createJudge } = await importBound(versions()[0], path.join(SRC, 'judge.js'))
  const state = { handlers: new Set(), events: [], routed: [], offs: 0, cancels: 0, creates: 0, resolves: 0, steers: 0, lookups: 0 }
  const session = { id: SIDE_ID, append: (type, data) => state.events.push({ type, data }), snapshotEvents: () => [...state.events] }
  function reply(agent) {
    const config = agent.model.current?.()
    if (config !== undefined) { state.routed.push(config); session.append('request/header', { header: { config } }) }
    session.append('assistant/message', { message: { content: [{ type: 'text', text: answer }] } })
    for (const handler of [...state.handlers]) handler(session, { type: 'turn/end' })
  }
  function makeAgent() {
    const agent = {
      session,
      model: agentModel?.(session) ?? { select: () => {} },
      steer: (message) => { state.steers++; if (steer) return steer(message); queueMicrotask(() => reply(agent)) },
    }
    return agent
  }
  let agent = makeAgent()
  const lookups = lookup && { listModels: () => lookup(state.lookups++) ?? Promise.resolve([{ id: JUDGE_MODEL.model }]) }
  const ctx = {
    ...llmContext(llm ?? fakeLlm(lookups)),
    on: (_name, handler) => { state.handlers.add(handler); return () => { state.offs++; state.handlers.delete(handler) } },
    sessionController: {
      create: async () => { state.creates++; return { sessionId: SIDE_ID } },
      resolveAgent: async (id) => { state.resolves++; assert.equal(id, SIDE_ID); return { agent } },
      cancel: () => { state.cancels++ },
    },
  }
  const logger = fakeLogger()
  const store = { get: () => undefined, update: async () => undefined }
  const judgeFor = (model) => createJudge(ctx, { home: HOME_UNUSED, store, model, logger })
  const judge = judgeFor(JUDGE_MODEL)
  return {
    state, logger,
    /** One judgement of SIDE_BRIEF on the world's judge (one queue across calls). */
    judge: (prompt, signal) => judge.judge(SIDE_BRIEF, prompt, signal),
    /** One judgement on a judge configured with model (a settings change makes a new judge). */
    judgeWith: (model) => judgeFor(model).judge(SIDE_BRIEF, 'Judge this request'),
    /** The side session reopened (a restart): a new agent over the same persisted events. */
    reopen: () => { agent = makeAgent() },
    selections: () => state.events.filter((event) => event.type === 'model/selection').map((event) => event.data),
  }
}
