/**
 * The heartbeat row's scenario drivers, shared by every row suite of this package (they never import
 * one another). HeartbeatScenarioHelper opens the row in a lab (world.mjs), restarts it over the same
 * log and home, and asserts the timer: `expectFire(ms)` (nothing at ms - 1, exactly one at ms),
 * `expectSilent(label)` (nothing over `silenceMs` of fake time). CoolingScenarioHelper adds the
 * compaction seam and its observations; QuietScenarioHelper watches silence in steps;
 * IncidentScenarioHelper does both and adds fishball-taskboard's reaction to every compaction.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { COMPACT, HEARTBEAT, SOURCE, TIME, TURN, WAIT } from './constants.mjs'
import { labFor } from './world.mjs'

export const INTERVAL_MS = TIME.intervalSeconds * TIME.secondMs
export const HALF_MS = INTERVAL_MS / 2
export const SILENCE_MS = INTERVAL_MS * TIME.silenceIntervals
/** The one fake-clock step that resolves "exactly at" from "just before". */
export const EDGE_MS = 1
/** A maxConsecutive no case reaches, so only the timer is under test. */
export const ROOMY = 1000
export const ONE = 1
export const TWO = 2
/** Test values: a configured threshold small enough to read, and a context just over it. */
export const THRESHOLD = 1000
export const OVER = THRESHOLD + EDGE_MS
export const show = (value) => JSON.stringify(value)
/** One case: `<ID> <row> [DSH <v>] <title>` with the suites' timeout. */
export const row = (id, part, title, fn) => caseTest(id, part, title, { timeout: WAIT.testMs }, fn)
/** Row config: both timer settings (interval in seconds), and the threshold when given. */
export const config = (max, interval = TIME.intervalSeconds, threshold) => ({ [HEARTBEAT.config.interval]: interval, [HEARTBEAT.config.max]: max, ...(threshold === undefined ? {} : { [COMPACT.config]: threshold }) })

/** The fields every heartbeat carries (pluginId, wake true, a non-empty string dedupeKey, a text naming the tool). */
export function assertNoticeShape(notice) {
  assert.equal(notice.pluginId, HEARTBEAT.notice.pluginId, 'pluginId')
  assert.equal(notice.wake, HEARTBEAT.notice.wake, 'wake: true')
  assert.ok(typeof notice.dedupeKey === 'string' && notice.dedupeKey.length > 0, 'a non-empty dedupeKey')
  assert.equal(typeof notice.text, 'string', 'text is a string')
  assert.ok(notice.text.includes(HEARTBEAT.tool), `the text names ${HEARTBEAT.tool}: ${show(notice.text)}`)
}

export class HeartbeatScenarioHelper {
  /** How long `expectSilent` watches by default. */
  silenceMs = SILENCE_MS

  constructor(t) { this.t = t }

  /** A scenario with the row loaded under `cfg` (world options in `options`). */
  static async open(t, cfg, options) {
    const scenario = new this(t)
    await scenario.open(cfg, options)
    return scenario
  }

  /** This scenario's lab (one per test), created on first use. */
  async ensureLab() { return this.lab ??= await labFor(this.t) }

  /** Opens a world over this scenario's lab and loads the row; it becomes `this.w`. */
  async open(cfg, options = {}) {
    this.w = await (await this.ensureLab()).open(options)
    await this.w.load(cfg)
    return this.w
  }

  /**
   * A restart: the current world is closed and a new one resumes its log `elapsedMs` later (negative:
   * the clock was set back; the clock is set, not ticked, so no timer of the closed world runs).
   */
  async restart(elapsedMs, cfg, options = {}) {
    const seedFrom = this.w.snapshot()
    this.previous = this.w
    await this.w.close()
    this.lab.setTime(this.lab.now() + elapsedMs)
    return this.open(cfg, { ...options, seedFrom })
  }

  /** Lets `ms` of fake time pass while nothing is expected. */
  advance(ms) { return this.lab.tick(ms) }

  /** Asserts exactly one heartbeat arrives `ms` from now (none at ms - 1); returns it. */
  async expectFire(ms = INTERVAL_MS, label = 'heartbeat') {
    const notices = this.w.notices
    const before = notices.length
    if (ms > EDGE_MS) await this.lab.tick(ms - EDGE_MS)
    assert.equal(notices.length, before, `${label}: no heartbeat before ${ms} ms: ${show(notices.slice(before))}`)
    await this.lab.tick(EDGE_MS)
    assert.equal(notices.length, before + 1, `${label}: one heartbeat at ${ms} ms: ${show(notices.slice(before))}`)
    return notices.at(-1)
  }

  /** Asserts no heartbeat over `ms` of fake time. */
  async expectSilent(label, ms = this.silenceMs) {
    const notices = this.w.notices
    const before = notices.length
    await this.advance(ms)
    assert.equal(notices.length, before, `${label}: no heartbeat: ${show(notices.slice(before))}`)
  }

  /** Asserts the row is enabled: its tool is in the manager scope, and a real turn arms one heartbeat `ms` later. */
  async expectEnabled(label, ms = INTERVAL_MS) {
    assert.ok(this.w.tool(), `${label}: ${HEARTBEAT.tool} is registered`)
    await this.w.turn(TURN.real)
    return this.expectFire(ms, label)
  }

  /** Asserts the row does nothing: no tool anywhere, and no heartbeat after a real turn. */
  async expectInert(label) {
    assert.equal(this.w.tool(), undefined, `${label}: no ${HEARTBEAT.tool} in the manager scope`)
    assert.deepEqual([...this.w.global.tools.keys()], [], `${label}: no global tool`)
    if (this.w.live) await this.w.turn(TURN.real)
    await this.expectSilent(label)
  }
}

/** Adds the compaction seam (a meter answering `tokens`, the engines of `compaction`) and its observations. */
export class CoolingScenarioHelper extends HeartbeatScenarioHelper {
  constructor(t, { tokens = OVER, meter, compaction } = {}) {
    super(t)
    this.seam = { meter: { tokens, ...meter }, compaction }
  }

  open(cfg, options = {}) { return super.open(cfg, { ...this.seam, ...options }) }

  /** Asserts exactly `n` compactNow calls (waiting a little real time for a pending one). */
  async expectCompactions(n, label) {
    if (n > 0) await this.lab.until(() => this.w.compactions.length >= n)
    else await this.lab.settle()
    assert.equal(this.w.compactions.length, n, `${label}: ${n} compaction(s), got ${this.w.compactions.length}`)
  }

  /** Asserts no token measurement and no compaction so far. */
  async expectNoCooling(label) {
    await this.expectCompactions(0, label)
    assert.equal(this.w.measures.length, 0, `${label}: no token measurement, got ${this.w.measures.length}`)
  }

  /** Asserts one well-formed compactNow call: the manager's live agent and a live AbortSignal, from `provider`. */
  expectCall(provider = COMPACT.provider.preset, call = this.w.compactions[0]) {
    assert.equal(call.provider, provider, 'the engine reached: ' + call.provider)
    assert.equal(call.agent, this.w.live, 'compactNow got the manager agent')
    assert.ok(call.signal instanceof AbortSignal, 'compactNow got an AbortSignal')
    assert.equal(call.abortedAtCall, false, 'the signal was not aborted at the call')
    assert.ok(this.w.measures.some((m) => m.session === this.w.session), 'the manager session was measured')
  }

  /** Asserts the row still warms: a real turn arms a heartbeat one interval later. */
  async expectStillBeats(label) {
    assert.ok(this.w.active(), label + ': the row stays up')
    return this.expectEnabled(label)
  }
}

/**
 * Silence of three intervals watched in steps no longer than the late tolerance: one long tick
 * fires a due timer with Date already past (due + tolerance), so a heartbeat the oracle must see
 * would be dropped as late (seen on the pre-fix row, 2026-11-22). A mixin: both a plain and a
 * cooling scenario need it.
 */
const quiet = (Base) => class extends Base {
  silenceMs = INTERVAL_MS * 3

  async advance(ms) {
    for (let passed = 0; passed < ms; passed += HEARTBEAT.lateToleranceMs) await super.advance(Math.min(HEARTBEAT.lateToleranceMs, ms - passed))
  }
}

/** A plain scenario whose silence is watched in steps (what the heartbeat's own compaction causes). */
export const QuietScenarioHelper = quiet(HeartbeatScenarioHelper)

/**
 * The incident world (2026-11-22): fishball-taskboard injects a reminder after every manager
 * compaction/end (into `target`), the fake core runs each heartbeat turn, silence is watched in steps.
 */
export class IncidentScenarioHelper extends quiet(CoolingScenarioHelper) {
  constructor(t, { target, ...seam } = {}) {
    super(t, seam)
    this.target = target
  }

  async open(cfg, options = {}) {
    const w = await super.open(cfg, { autoTurn: true, ...options })
    w.afterCompaction([SOURCE.taskboard], this.target)
    return w
  }
}
