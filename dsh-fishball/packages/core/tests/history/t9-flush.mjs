/**
 * HT-FLUSH (ARCHITECTURE.md §2.6 "Decisions kept", Q4): a rotation triggered by the live settled attempt plans from a log
 * that holds that trigger although DSH has not written it yet, because SessionStore.readCold flushes a live session
 * first (HISTORY-SIZE, 2026-12-09: the attempt's SessionStore.flush, before the size check and the read). The case holds DSH's live-write batching deadline (holdBatching), so the tail stays buffered until something
 * calls sessions.flush. ST-01: the live trigger of a first rotation → done.
 */
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { caseTest } from 'fishball-test-helpers/cases'
import { INPROC } from '../manager/inproc.mjs'
import { REQ, idOf, t9Scope } from './t9-fixtures.mjs'

const ALL = REQ.terminal
/** Every journal state: "a generation started" is any state of a later generation. */
const ANY = Object.freeze([...REQ.success, REQ.abandoned])
const FLUSH = Object.freeze({
  /** DSH's batching deadline, restated from storage.ts LIVE_WRITE_BATCH_MAX_DELAY_MS (the package entry does not export it). */
  batchMs: 200,
  /** A held deadline never fires during a case (setTimeout's largest delay; unref'd, so it keeps nothing alive). */
  heldMs: 2 ** 31 - 1,
  /** The deadline is recognized by its delay and by its caller: a frame of the persistence package. */
  host: INPROC.persistence,
  /** Harness bound for "the trigger's job started a generation" once the triggering turn is idle (never an oracle). */
  startMs: 30000,
  /** DSH's sessions service (its flush is the one durability entry point) and the reader the window watches. */
  sessions: 'sessions', read: 'readCold',
  /** HISTORY-SIZE: the attempt flushes through the store's own flush (before it reads the size), then reads the log. */
  storeFlush: 'flush',
})
const CASE = Object.freeze({ timeout: 240000 })

/**
 * Holds DSH's live-write batching deadline until case tc ends: every setTimeout of FLUSH.batchMs called from the
 * persistence package is armed with FLUSH.heldMs instead. Still a real timer, so drainLive's clearTimeout clears
 * it. Answers { held() → how many deadlines were held }.
 */
function holdBatching(tc) {
  const real = globalThis.setTimeout
  let held = 0
  globalThis.setTimeout = function (fn, ms, ...args) {
    if (ms !== FLUSH.batchMs || !String(new Error().stack).includes(FLUSH.host)) return real(fn, ms, ...args)
    held++
    return real(fn, FLUSH.heldMs, ...args).unref()
  }
  tc.after(() => { globalThis.setTimeout = real })
  return { held: () => held }
}
/**
 * HT-FLUSH-ST-01's flush window over the manager: it opens at the first model request after the manager's next
 * compaction (the settled turn of p.boundary) and closes when the first read of the manager's log by the
 * coordinator's store that started inside it settles. While it is open every sessions.flush of the manager waits
 * for the close (core's own flushes too, e.g. the direct-reply record after the turn), except a flush called inside
 * that read itself or by the store's own flush (AsyncLocalStorage over the store's readCold and flush; HISTORY-SIZE:
 * the attempt flushes through store.flush before its size check, then reads). With holdBatching, nothing writes the settled
 * attempt before the read unless the read flushes it. Answers { storeWrap: the T9Process option, arm(p, id), state }.
 */
function flushWindow(tc) {
  const reading = new AsyncLocalStorage()
  const closed = Promise.withResolvers()
  const state = { id: undefined, open: false, opened: false, held: 0 }
  const close = () => { state.open = false; closed.resolve() }
  const read = (target) => (id, ...rest) => {
    const watched = state.open && id === state.id
    return reading.run(true, async () => { try { return await target[FLUSH.read](id, ...rest) } finally { if (watched) close() } })
  }
  // The store's own flush (HISTORY-SIZE: called before the size check, then readCold) runs in the reading context too.
  const flushing = (target) => (...args) => reading.run(true, () => target[FLUSH.storeFlush](...args))
  const storeWrap = (store) => new Proxy(store, {
    get: (target, key) => (key === FLUSH.read ? read(target) : key === FLUSH.storeFlush ? flushing(target) : typeof target[key] === 'function' ? target[key].bind(target) : target[key]),
  })
  function arm(p, id) {
    const proto = Object.getPrototypeOf(p.ctx.get(FLUSH.sessions))
    const flush = proto.flush
    proto.flush = function (session) {
      if (!state.open || session.id !== id || reading.getStore()) return flush.call(this, session)
      state.held++
      return closed.promise.then(() => flush.call(this, session))
    }
    tc.after(() => { proto.flush = flush; close() })
    const compact = p.compact.bind(p)
    p.compact = async (agent) => {
      const result = await compact(agent)
      p.state.onRequest = () => { p.state.onRequest = undefined; Object.assign(state, { id, open: true, opened: true }) }
      return result
    }
  }
  return { storeWrap, arm, state }
}

export function registerT9FlushCases() {
  const t = (id, row, title, options, fn) => caseTest(id, row, title, options, fn)

  t('HT-FLUSH-ST-01', 'the first rotation of a new manager (generation 0)', 'DSH has not written the settled attempt that fires the trigger when the job reads the manager\'s log; a generation still starts and reaches done', CASE, async (tc) => {
    const s = t9Scope(tc)
    const window = flushWindow(tc)
    const p = await s.open({ coordinator: 'rotation', storeWrap: window.storeWrap })
    const agent = await p.ready()
    const after = 0
    window.arm(p, idOf(agent))
    const hold = holdBatching(tc)
    await p.boundary(agent)
    assert.ok(hold.held() > 0, 'harness: no DSH batching deadline was held (host changed?)')
    assert.ok(window.state.opened, 'harness: the flush window never opened')
    const started = await s.home.untilAfter(after, ANY, FLUSH.startMs).then(() => true, () => false)
    assert.ok(started, 'no generation started after the live trigger (its job planned from a log without the settled attempt)')
    const j = await s.home.untilAfter(after, ALL)
    assert.equal(j.state, REQ.done, 'the generation ended ' + j.state + ' ' + JSON.stringify(j.failure ?? null))
    assert.equal(j.sourceSessionId, idOf(agent))
  })
}
