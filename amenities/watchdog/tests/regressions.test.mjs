/**
 * Regression cases from the requirements alone (R1 supervision authority of an in-flight judgement,
 * R2 side turn waiter cleanup, R3 bounded wait, R4 watermark progress). core.js and store.js over a
 * fake world with controllable promises; judge.js bound to the installed DSH. Techniques: ST, BVA, DT.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { importBound, versions } from 'dsh-connector-test-helpers/sdk'

const SRC = path.resolve(import.meta.dirname, '../src')
const { createWatchdog } = await import('../src/core.js')
const { openBriefStore } = await import('../src/store.js')
const { TOOL, VERDICT, TEXT } = await import('../src/constants.js')
const { createJudge } = await importBound(versions()[0], path.join(SRC, 'judge.js'))

const P = 'principal-p'
const Q = 'principal-q'
const ROOT = 'root-1'
const CONFIG = Object.freeze({ minCheckIntervalSeconds: 60, readMaxMessages: 50, readMaxBytes: 65536, checkTimeoutSeconds: 30 })
const DESCRIPTOR = Object.freeze({ toolName: 'bash', reason: 'run tests', arguments: '{"command":"npm test"}', argumentsStatus: 'complete' })
const PASS = Object.freeze({ verdict: VERDICT.pass })
const ALLOW = Object.freeze({ verdict: VERDICT.allow, reason: 'in scope' })
const DRIFT = Object.freeze({ verdict: VERDICT.drifted, reason: 'off purpose' })
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve)) }
/** Flushes until `done()` holds (bounded; the side session's mkdir is real I/O). */
const until = async (done, max = 100) => { for (let i = 0; i < max && !done(); i++) await flush(1) }
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
const msgs = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ seq: from + i, role: 'assistant', text: 'step ' + (from + i) }))
/** Watches a promise without awaiting it: {settled, value, error}. */
const observe = (promise) => { const o = { settled: false }; promise.then((value) => Object.assign(o, { settled: true, value }), (error) => Object.assign(o, { settled: true, error })); return o }
const tmp = (t, prefix) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }

/** core.js over a real store (counted writes), fake sessions/emit, a judge whose answers the case gives, held defers. */
async function world(t) {
  const state = { manager: P, messages: msgs(1, 3), stops: [], events: [], calls: [], deferred: [], writes: 0 }
  const logger = { warn: () => {} }
  const write = async (file, text) => { state.writes++; await fs.promises.writeFile(file, text) }
  const store = await openBriefStore({ dir: tmp(t, 'wd-regr-'), logger, write })
  const sessions = {
    rootOf: (id) => id,
    managerOf: (id) => (id === ROOT ? state.manager : undefined),
    read: async () => ({ messages: [...state.messages], truncated: false }),
    stop: async (input) => { state.stops.push(input) },
  }
  const emit = async (event) => { state.events.push(event); return { ok: true } }
  const judge = { judge: (brief, prompt, signal) => { const d = deferred(); state.calls.push({ ...d, signal }); return d.promise } }
  const timers = { setTimeout: () => 0, clearTimeout: () => {} }
  const wd = createWatchdog({ store, services: () => ({ sessions, emit }), judge, config: CONFIG, timers, now: () => 1, logger, defer: (fn) => state.deferred.push(fn) })
  t.after(() => wd.close())
  const call = (tool, args, who = P) => wd.call(tool, { sessionId: ROOT, ...args }, who)
  await call(TOOL.brief, { purpose: 'Fix the login bug', scope: 'run tests' })
  const decide = () => wd.delegate.decide({ sessionId: ROOT, descriptor: DESCRIPTOR }, {})
  /** Waits for the i-th judge call, then answers it. */
  const answer = async (i, value) => { await flush(); assert.ok(state.calls[i], 'judge call ' + i + ' was made'); state.calls[i].resolve(value) }
  return { wd, store, state, call, decide, answer, watermark: () => store.get(ROOT).watermark }
}
const driftStops = (state) => state.stops.filter((s) => s.reason !== TEXT.paused)

// ------------------------------------------------------------------ R1 supervision authority
test('R1 a,c,f: pause while a permission judgement is pending → its signal aborts, decide answers a bare pass, no watermark', async (t) => {
  const w = await world(t)
  const pending = w.decide()
  await flush()
  await w.call(TOOL.pause, {})
  await w.answer(0, ALLOW)
  assert.deepEqual(await pending, PASS, 'a: the stale verdict is not returned')
  assert.equal(w.watermark(), -1, 'c: the stale watermark is not stored')
  assert.equal(w.state.calls[0].signal?.aborted, true, 'f: the pause aborts the stale judgement')
})

test('R1 a,c: the manager changes and re-briefs while a permission judgement is pending → bare pass; the new brief keeps watermark -1', async (t) => {
  const w = await world(t)
  const pending = w.decide()
  await flush()
  w.state.manager = Q
  assert.equal((await w.call(TOOL.brief, { purpose: 'Another purpose' }, Q)).ok, true)
  await w.answer(0, ALLOW)
  assert.deepEqual(await pending, PASS, 'a: the old manager\'s verdict is not returned')
  assert.equal(w.store.get(ROOT).principalKey, Q)
  assert.equal(w.watermark(), -1, 'c: the new brief\'s watermark is untouched')
})

test('R1 b,c: refine while a patrol judgement is pending; it answers drifted → no stop, no drift event, no watermark', async (t) => {
  const w = await world(t)
  const patrol = w.wd.patrol(ROOT)
  await flush()
  await w.call(TOOL.refine, { purpose: 'A refined purpose' })
  await w.answer(0, DRIFT)
  await patrol; await flush()
  assert.deepEqual([w.state.stops, w.state.events], [[], []], 'b: a stale drift neither stops nor emits')
  assert.equal(w.watermark(), -1, 'c')
})

test('R1 b,c,f: close while a patrol judgement is pending; it answers drifted → no stop, no event, no watermark, signal aborted', async (t) => {
  const w = await world(t)
  const patrol = w.wd.patrol(ROOT)
  await flush()
  w.wd.close()
  await w.answer(0, DRIFT)
  await patrol; await flush()
  assert.deepEqual([w.state.stops, w.state.events], [[], []], 'b')
  assert.equal(w.watermark(), -1, 'c')
  assert.equal(w.state.calls[0].signal?.aborted, true, 'f: close aborts the in-flight judgement')
})

test('R1 d: a permission drift defers its stop; a pause before the deferred work runs → no drift stop, no event', async (t) => {
  const w = await world(t)
  const pending = w.decide()
  await w.answer(0, DRIFT)
  assert.equal((await pending).verdict, VERDICT.reject)
  assert.equal(w.state.deferred.length, 1, 'the stop is deferred')
  await w.call(TOOL.pause, {})
  for (const fn of w.state.deferred) fn()
  await flush()
  assert.deepEqual([driftStops(w.state), w.state.events], [[], []])
})

test('R1 e (guard): another judgement of the same brief advancing the watermark does not invalidate a pending one', async (t) => {
  const w = await world(t)
  const a = w.decide()
  await flush()
  w.state.messages.push(...msgs(4, 6))
  const b = w.decide()
  await w.answer(1, ALLOW)
  await b
  assert.equal(w.watermark(), 6)
  await w.answer(0, { verdict: VERDICT.allow, reason: 'first' })
  assert.deepEqual(await a, { verdict: VERDICT.allow, reason: 'first' })
})

// ------------------------------------------------------------------ R4 watermark progress
test('R4 a: the stored watermark never goes backwards (A read up to 5, B up to 9; B completes first)', async (t) => {
  const w = await world(t)
  w.state.messages = msgs(1, 5)
  const a = w.decide()
  await flush()
  w.state.messages = msgs(1, 9)
  const b = w.decide()
  await w.answer(1, ALLOW); await b
  assert.equal(w.watermark(), 9)
  await w.answer(0, ALLOW); await a
  assert.equal(w.watermark(), 9, 'A\'s older watermark 5 does not overwrite 9')
})

test('R4 b: a permission request with no message newer than the watermark (boundary seq = watermark) writes nothing', async (t) => {
  const w = await world(t)
  const first = w.decide()
  await w.answer(0, ALLOW); await first; await w.store.drain()
  assert.equal(w.watermark(), 3)
  const before = w.state.writes
  const second = w.decide()
  await w.answer(1, ALLOW); await second; await w.store.drain()
  assert.equal(w.state.writes, before, 'an unchanged watermark is not persisted')
})

test('R4 c (guard): an unreadable answer still advances the watermark', async (t) => {
  const w = await world(t)
  const pending = w.decide()
  await w.answer(0, undefined)
  await assert.rejects(pending)
  assert.equal(w.watermark(), 3)
})

// ------------------------------------------------------------------ R2/R3 judge.js
const SIDE_ID = 'side-1'
const BRIEF = Object.freeze({ sessionId: ROOT, principalKey: P, purpose: 'p', scope: '', paused: false, watermark: -1, sideSessionId: null })

/** judge.js over a fake ctx: steer (default: answers ok and ends the turn); listModels(callIndex) may return a promise, else the model list. */
function judgeWorld(t, { steer, listModels } = {}) {
  const state = { handlers: new Set(), offs: 0, cancels: 0, creates: 0, steers: 0, lookups: 0, events: [] }
  const endTurn = () => {
    state.events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '{"verdict":"ok","reason":"fine"}' }] } } })
    for (const h of [...state.handlers]) h({ id: SIDE_ID }, { type: 'turn/end' })
  }
  const agent = {
    model: { select: () => {} },
    session: { id: SIDE_ID, snapshotEvents: () => [...state.events] },
    steer: (message) => { state.steers++; if (steer) return steer(message); queueMicrotask(endTurn) },
  }
  const llm = {
    listProviders: () => [{ id: 'cheap' }],
    listModels: () => listModels?.(state.lookups++) ?? Promise.resolve([{ id: 'mini' }]),
    resolveModelInfo: async () => undefined,
    resolveCallConfig: async (req) => ({ ...req }),
  }
  const ctx = {
    get: (name) => (name === 'llm' ? llm : undefined),
    on: (_name, handler) => { state.handlers.add(handler); return () => { state.offs++; state.handlers.delete(handler) } },
    sessionController: {
      create: async () => { state.creates++; return { sessionId: SIDE_ID } },
      resolveAgent: async () => ({ agent }),
      cancel: () => { state.cancels++ },
    },
  }
  const store = { get: () => undefined, update: async () => undefined }
  const judge = createJudge(ctx, { home: tmp(t, 'wd-judge-'), store, model: { provider: 'cheap', model: 'mini' }, logger: { warn: () => {} } })
  return { judge, state }
}

test('R2: steer throws → judge rejects, the subscription is removed at once, a later abort cancels nothing', async (t) => {
  const { judge, state } = judgeWorld(t, { steer: () => { throw new Error('steer failed') } })
  const controller = new AbortController()
  await assert.rejects(judge.judge(BRIEF, 'prompt', controller.signal))
  assert.deepEqual({ handlers: state.handlers.size, offs: state.offs }, { handlers: 0, offs: 1 }, 'no session/event handler remains')
  controller.abort(new Error('caller stop'))
  await flush()
  assert.equal(state.cancels, 0, 'the abort after the failure cancels no side turn')
})

test('R3: the caller\'s abort rejects promptly with its reason while the model lookup hangs; nothing starts afterwards', async (t) => {
  const stuck = deferred()
  const { judge, state } = judgeWorld(t, { listModels: () => stuck.promise })
  const controller = new AbortController()
  const run = observe(judge.judge(BRIEF, 'prompt', controller.signal))
  await flush()
  const reason = new Error('caller stop')
  controller.abort(reason)
  await flush(2)
  assert.equal(run.error, reason, 'rejected with signal.reason within a flush')
  stuck.resolve([{ id: 'mini' }])
  await until(() => state.steers > 0)
  assert.deepEqual({ creates: state.creates, steers: state.steers }, { creates: 0, steers: 0 })
})

test('R3: a call queued behind a stuck one for the same session rejects promptly when its own signal aborts', async (t) => {
  const stuck = deferred()
  const { judge } = judgeWorld(t, { listModels: () => stuck.promise })
  const first = observe(judge.judge(BRIEF, 'first', new AbortController().signal))
  const controller = new AbortController()
  const second = observe(judge.judge(BRIEF, 'second', controller.signal))
  await flush()
  const reason = new Error('second stop')
  controller.abort(reason)
  await flush(2)
  assert.equal(second.error, reason)
  assert.equal(first.settled, false, 'the first call is still stuck')
})

test('R3: an aborted call keeps the queue until its work stops; the next call then steers exactly once', async (t) => {
  const stuck = deferred()
  const { judge, state } = judgeWorld(t, { listModels: (i) => (i === 0 ? stuck.promise : undefined) })
  const controller = new AbortController()
  const first = observe(judge.judge(BRIEF, 'first', controller.signal))
  await flush()
  controller.abort(new Error('first stop'))
  await flush(2)
  assert.equal(first.settled, true, 'precondition (R3): the aborted first call has already rejected')
  const second = observe(judge.judge(BRIEF, 'second', new AbortController().signal))
  await until(() => state.steers > 0)
  assert.equal(state.steers, 0, 'no side turn while the first call\'s lookup still runs')
  stuck.resolve([{ id: 'mini' }])
  await until(() => second.settled)
  assert.equal(state.steers, 1, 'the first stops without steering; the second steers once')
  assert.deepEqual(second.value, { verdict: VERDICT.ok, reason: 'fine' })
})
