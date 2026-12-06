/**
 * HT-FLUSH and HT-STRESS: regressions for the T9 flake (ARCHITECTURE.md §2.9 "Flush before a persistence read",
 * §2.7 trigger, §2.2 SessionStore.readCold, Q4). Requirement: a rotation triggered by the live settled attempt
 * plans from a log that holds that trigger even when DSH has not yet written it, because SessionStore.readCold
 * flushes a live session first (DSH's sessions.flush); deterministic, no wait or retry in the product.
 *
 * Host fact (dsh-session-persistence-jsonl storage.ts, the T9 rig's persistence): a live session's events are
 * buffered by its write handle and reach the log only on a session/flush (sessions.flush: the checkpoint policy's
 * pre-step and tool barriers, or a consumer that reads storage), on close, or when the handle's batching deadline
 * (LIVE_WRITE_BATCH_MAX_DELAY_MS, a plain setTimeout) fires. The flake was that deadline racing the coordinator's
 * read. HT-FLUSH removes the race: it holds that deadline (holdBatching), so the tail after the last flush stays
 * buffered until something calls sessions.flush; nothing else of DSH is changed.
 *
 * Techniques: ST (HT-FLUSH-ST-01: the live trigger of a first rotation and of a successor's next rotation, its
 * settled attempt unwritten → a generation starts and is done), EP (HT-FLUSH-EP-01: readCold of a live session
 * with a buffered tail / of a stored session no longer live), stress (HT-STRESS-ST-01: the scenarios that flaked,
 * HT-CORRUPT-ST-01 and the HT-REV-09 row, 30 fresh worlds each, every run must pass; no sleep and no retry, and
 * every run is executed whatever the earlier ones did, so a failure reports its count).
 */
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { caseTest } from 'fishball-test-helpers/cases'
import { INPROC } from '../manager/inproc.mjs'
import { corruptArchiveRun } from './t9-faults.mjs'
import { LEAKS, leakRun } from './t9-review.mjs'
import { REQ, idOf, t9Scope } from './t9-fixtures.mjs'

const ALL = REQ.terminal
/** Every journal state: "a generation started" is any state of a later generation. */
const ANY = Object.freeze([...REQ.success, REQ.rolledBack, REQ.paused])
const FLUSH = Object.freeze({
  /** DSH's batching deadline, restated from storage.ts LIVE_WRITE_BATCH_MAX_DELAY_MS (the package entry does not export it). */
  batchMs: 200,
  /** A held deadline never fires during a case (setTimeout's largest delay; unref'd, so it keeps nothing alive). */
  heldMs: 2 ** 31 - 1,
  /** The deadline is recognized by its delay and by its caller: a frame of the persistence package. */
  host: INPROC.persistence,
  /** Harness bound for "the trigger's job started a generation" once the triggering turn is idle (never an oracle). */
  startMs: 30000,
  readAccess: 'read',
  /** DSH's sessions service (its flush is the one durability entry point) and the reader the window watches. */
  sessions: 'sessions', read: 'readCold',
  ids: Object.freeze({ live: 'session-fishball-ht-flush-live', stored: 'session-fishball-ht-flush-stored' }),
})
const STRESS = Object.freeze({ runs: 30, perRunMs: 60000 })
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
 * that read itself (AsyncLocalStorage over the store's readCold). With holdBatching, nothing writes the settled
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
  const storeWrap = (store) => new Proxy(store, {
    get: (target, key) => (key === FLUSH.read ? read(target) : typeof target[key] === 'function' ? target[key].bind(target) : target[key]),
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
/** A session's events as stored now, read straight from DSH's persistence (no flush). */
async function stored(p, id) {
  const handle = await p.ctx.sessionPersistence.open(id, FLUSH.readAccess)
  try { return (await handle.read()).events } finally { await handle.close() }
}
/** Runs scenario(s) on a fresh t9Scope outside node:test's per-case teardown, and tears it down when it settles. */
async function fresh(scenario) {
  const teardown = []
  try { await scenario(t9Scope({ after: (fn) => teardown.push(fn) })) } finally { for (const fn of teardown) await fn() }
}

export function registerT9FlushCases() {
  const t = (id, row, title, options, fn) => caseTest(id, row, title, options, fn)

  // ============================================================== HT-FLUSH (ST): the live trigger's own attempt
  /** [row, arrange(s, options) → { p, agent: the live manager, after: the generation the next rotation follows }]. */
  const TRIGGERS = [
    ['the first rotation of a new manager (generation 0)', async (s, options) => {
      const p = await s.open({ coordinator: 'rotation', ...options })
      return { p, agent: await p.ready(), after: 0 }
    }],
    ['the next rotation of a successor manager', async (s, options) => {
      const p = await s.open({ coordinator: 'rotation', seed: true, ...options })
      await p.ready()
      const first = await s.home.until(ALL)
      assert.equal(first.state, REQ.done, 'harness: the seeded rotation ended ' + first.state)
      return { p, agent: p.port.live() ?? await p.manager.activate(), after: first.generation }
    }],
  ]
  for (const [row, arrange] of TRIGGERS) {
    t('HT-FLUSH-ST-01', row, row + ': DSH has not written the settled attempt that fires the trigger when the job reads the manager\'s log; a generation still starts and reaches done', CASE, async (tc) => {
      const s = t9Scope(tc)
      const window = flushWindow(tc)
      const { p, agent, after } = await arrange(s, { storeWrap: window.storeWrap })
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

  // ============================================================== HT-FLUSH (EP): SessionStore.readCold
  /** [row, arrange(p, tc) → { id, length: the session's event count }]: the partitions of a session readCold reads. */
  const READS = [
    ['a live session whose tail is still buffered', async (p, tc) => {
      holdBatching(tc)
      // Not the manager: core's manager flushes after each turn (its direct-reply record), DSH's own sessions do not.
      const { agent } = await p.openSession(FLUSH.ids.live)
      const length = agent.session.seq
      assert.ok((await stored(p, FLUSH.ids.live)).length < length, 'harness: the tail was already written')
      return { id: FLUSH.ids.live, length }
    }],
    ['a stored session that is no longer live', async (p) => {
      const id = await p.createSession(FLUSH.ids.stored)
      return { id, length: (await stored(p, id)).length }
    }],
  ]
  for (const [row, arrange] of READS) {
    t('HT-FLUSH-EP-01', row, 'SessionStore.readCold of ' + row + ' answers every event the session has, in order, as now stored', CASE, async (tc) => {
      const s = t9Scope(tc)
      const p = await s.open({ coordinator: 'none' })
      const { id, length } = await arrange(p, tc)
      const cold = await p.store.readCold(id)
      assert.deepEqual(cold.map((e) => e.seq), Array.from({ length }, (_, i) => i), 'readCold did not answer the whole log')
      assert.deepEqual(await stored(p, id), cold, 'the stored log differs from what readCold answered')
    })
  }

  // ============================================================== HT-STRESS (ST): the scenarios that flaked
  /** [row, scenario(s)]: each run is a fresh home with fresh processes. */
  const FLAKED = [
    ['HT-CORRUPT-ST-01 corrupt first archive → rolled-back, the archive kept, the next boundary done', corruptArchiveRun],
    ...LEAKS.map(([row, options]) => ['HT-REV-09 ' + row + ' → reboot → a new rotation is done', (s) => leakRun(s, options)]),
  ]
  for (const [row, scenario] of FLAKED) {
    t('HT-STRESS-ST-01', row, row + ': ' + STRESS.runs + '/' + STRESS.runs + ' fresh runs pass', { timeout: STRESS.runs * STRESS.perRunMs }, async () => {
      const failures = []
      for (let run = 0; run < STRESS.runs; run++) {
        const error = await fresh(scenario).then(() => undefined, (e) => e)
        if (error) failures.push('run ' + run + ': ' + String(error?.message ?? error).split('\n')[0])
      }
      assert.deepEqual(failures, [], failures.length + '/' + STRESS.runs + ' runs failed')
    })
  }
}
