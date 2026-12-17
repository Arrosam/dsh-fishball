/**
 * Compaction on cooling: when the heartbeat gives up warming the cache (maxConsecutive reached, a
 * failed send, a late timer dropped, an overdue gap or the limit found at restart) it measures
 * Fishball's context (tokenMeter.measure(session).totalTokens) and, strictly above
 * compactThresholdTokens (natural number, default 256000, row config only), compacts it ONCE for that
 * cooling through compactNow(agent, signal) of agentPresets.serviceFor(agent, 'compaction'), else the
 * host-plane 'compaction' service. A real turn starts a new cooling; a turn started after a gap
 * supersedes that gap's cooling (a send refused later cools nothing). No service: a warning. A failure
 * is logged, never retried. Row disposal aborts the signal and logs no failure.
 *
 * "A compaction" = one recorded compactNow call (support/world.mjs compactionSeam), observed through
 * support/scenario.mjs CoolingScenarioHelper.
 */
import assert from 'node:assert/strict'
import { importDsh } from 'fishball-test-helpers/dsh'
import { COMPACT, DSH, FIXTURE, HEARTBEAT, SOURCE, TIME, TURN } from './support/constants.mjs'
import { CoolingScenarioHelper, EDGE_MS, HALF_MS, INTERVAL_MS, ONE, OVER, ROOMY, SILENCE_MS, THRESHOLD, TWO, config, row, show } from './support/scenario.mjs'
import { NOTIFY_MODE } from './support/world.mjs'

const CFG = HEARTBEAT.config
const HUGE = COMPACT.defaultThreshold * 10
/** A threshold the case leaves unset, so the schema's default applies. */
const UNSET = null
/** Row config with the threshold (the test value unless the case gives one, none when UNSET). */
const cfg = (max, threshold = THRESHOLD) => config(max, TIME.intervalSeconds, threshold === UNSET ? undefined : threshold)

/** Engines a composition offers (world.mjs compactionSeam's `compaction` option). */
const ENGINE = Object.freeze({
  preset: Object.freeze({ preset: true, host: false, registry: true }),
  hostNoRegistry: Object.freeze({ preset: false, host: true, registry: false }),
  both: Object.freeze({ preset: true, host: true, registry: true }),
  none: Object.freeze({ preset: false, host: false, registry: true }),
})
const engine = (result) => ({ ...ENGINE.preset, result })

/**
 * The coolings. Each brings a scenario to the point where the heartbeat lets the cache cool (seam
 * options in `seam`), then `cooled` lets one more interval pass so a compaction tied to it has happened.
 */
class Cooling extends CoolingScenarioHelper {
  /** A real turn and its gap's heartbeat sent with `notify` (NOTIFY_MODE), refused at once or held. */
  async sentGap(cfgValue, notify) {
    await this.open(cfgValue, { notify })
    await this.w.turn(TURN.real)
    await this.advance(INTERVAL_MS)
    assert.equal(this.w.notices.length, ONE, 'the send was attempted')
  }

  /** maxConsecutive 1: a real turn, its heartbeat, the heartbeat turn ends at the limit. */
  async limit(cfgValue = cfg(ONE)) {
    await this.open(cfgValue, { autoTurn: true })
    await this.w.turn(TURN.real)
    await this.expectFire(INTERVAL_MS, 'the one heartbeat')
  }

  notifyFailed(cfgValue = cfg(ROOMY)) { return this.sentGap(cfgValue, NOTIFY_MODE.reject) }

  /** The send is refused only after half an interval with no turn since: still that gap's cooling. */
  async notifyFailedLater(cfgValue = cfg(ROOMY)) {
    await this.sentGap(cfgValue, NOTIFY_MODE.held)
    await this.advance(HALF_MS)
    await this.w.refuseHeld()
  }

  /** The timer fires past the late tolerance: the heartbeat is dropped. */
  async lateDropped(cfgValue = cfg(ROOMY)) {
    await this.open(cfgValue)
    await this.w.turn(TURN.real)
    await this.advance(INTERVAL_MS - EDGE_MS)
    await this.lab.jump(HEARTBEAT.lateToleranceMs + 2 * EDGE_MS)
    assert.deepEqual(this.w.notices, [], 'the late heartbeat was dropped')
  }

  /** A restart after the gap's heartbeat came due: nothing is sent. An earlier process wrote the log with a context too small to compact. */
  restartOverdue(cfgValue = cfg(ROOMY)) { return this.restartAfter([TURN.real], INTERVAL_MS + EDGE_MS, cfgValue) }

  /** A restart inside the interval onto a log already at the limit (real, heartbeat; max 1). */
  restartAtLimit(cfgValue = cfg(ONE)) { return this.restartAfter([TURN.real, TURN.heartbeat], HALF_MS, cfgValue) }

  async restartAfter(turns, elapsedMs, cfgValue) {
    await this.open(cfgValue, { meter: { tokens: 0 } })
    for (const sources of turns) await this.w.turn(sources)
    await this.restart(elapsedMs, cfgValue)
  }

  /** A scenario after `reason`'s cooling and one more interval. */
  static async cooled(t, reason, seam, cfgValue) {
    const s = new this(t, seam)
    await s[reason](cfgValue)
    await s.advance(INTERVAL_MS)
    return s
  }
}

// ================================================================================================
// HB-CMP-EP: equivalence partitions.

for (const p of [
  { part: 1, label: 'only compactThresholdTokens', config: { [COMPACT.config]: THRESHOLD } },
  { part: 2, label: 'neither timer setting', config: {} },
  { part: 3, label: 'only intervalSeconds (and the threshold)', config: { [CFG.interval]: TIME.intervalSeconds, [COMPACT.config]: THRESHOLD } },
  { part: 4, label: 'only maxConsecutive (and the threshold)', config: { [CFG.max]: ONE, [COMPACT.config]: THRESHOLD } },
]) {
  row('HB-CMP-EP', p.part, `${p.label}: the row stays off (no tool, no heartbeat), nothing is compacted however long the context`, async (t) => {
    const s = await CoolingScenarioHelper.open(t, p.config, { meter: { tokens: HUGE }, autoTurn: true })
    await s.expectInert(p.label)
    await s.expectCompactions(0, 'off')
  })
}
row('HB-CMP-EP', 6, 'while heartbeats keep the cache warm (limit not reached) nothing is compacted, however long the context', async (t) => {
  const s = await CoolingScenarioHelper.open(t, cfg(ROOMY), { meter: { tokens: HUGE }, autoTurn: true })
  await s.w.turn(TURN.real)
  for (let n = 1; n <= TIME.silenceIntervals; n++) await s.advance(INTERVAL_MS)
  assert.equal(s.w.notices.length, TIME.silenceIntervals, 'one heartbeat per interval')
  await s.expectCompactions(0, 'warming')
})
row('HB-CMP-EP', 8, 'the threshold is owner-only: no manager tool can change it', async (t) => {
  const s = new Cooling(t)
  await s.open(cfg(ONE), { autoTurn: true })
  assert.deepEqual(s.w.declarations.manager, [])
  await s.w.turn(TURN.real)
  await s.advance(INTERVAL_MS)
  await s.advance(INTERVAL_MS)
  await s.expectCompactions(ONE, 'the user\'s threshold still applies')
  assert.deepEqual([...s.w.global.tools.keys()], [], 'no global tool')
})
row('HB-CMP-EP', 9, 'the user changes the threshold: a reload with a higher one stops a compaction the old one would have run', async (t) => {
  const s = new Cooling(t)
  await s.open(cfg(ONE), { autoTurn: true })
  await s.w.configure(cfg(ONE, OVER))
  await s.w.turn(TURN.real)
  await s.advance(INTERVAL_MS)
  await s.advance(INTERVAL_MS)
  assert.equal(s.w.notices.length, ONE, 'the heartbeat ran')
  await s.expectCompactions(0, 'at the new threshold')
})

// ================================================================================================
// HB-CMP-BVA: the threshold's edges (strictly greater compacts), its default and invalid values.

// Size a single user input with the SDK estimator, not a presumed characters/token ratio.
function sizedMessage(log, meter, target) {
  let low = ONE
  let high = target
  const message = (length) => log.message(SOURCE.user, FIXTURE.ascii.repeat(length))
  while (meter.estimateMessage(message(high)) < target) high *= TWO
  while (low < high) {
    const mid = Math.floor((low + high) / TWO)
    if (meter.estimateMessage(message(mid)) < target) low = mid + ONE
    else high = mid
  }
  return message(low)
}

for (const [delta, expected] of [[-ONE, 0], [0, 0], [ONE, ONE]]) {
  const target = COMPACT.defaultThreshold + delta
  row('F07-3', target, `default threshold, real meter at ${target}, wait for idle → ${expected} compactNow`, async (t) => {
    const s = new Cooling(t, { meter: { mode: COMPACT.meter.absent } })
    const { TokenMeter } = await importDsh(DSH.tokenMeter)
    const w = await s.open(config(ONE), { managerLive: false })
    const { SessionProjectionRegistry } = await importDsh(DSH.projection)
    await w.ctx.plugin(SessionProjectionRegistry)
    await w.ctx.plugin(TokenMeter)
    assert.ok(w.ctx.tokenMeter, show({ deps: TokenMeter.inject, projection: SessionProjectionRegistry.inject, logs: w.problems() }))
    await w.startManager()
    const { tokenMeter } = w.ctx
    const log = w.manager.log
    log.splice([sizedMessage(log, tokenMeter, target)])
    w.holdIdle()
    await w.turn([])
    assert.equal(tokenMeter.measure(w.session).totalTokens, target)
    // Observe the plugin’s own calls separately from the fixture check above.
    const { measure } = TokenMeter.prototype
    const spy = t.mock.method(TokenMeter.prototype, 'measure', function (session, ...rest) {
      w.measures.push({ session, at: Date.now() })
      return measure.call(this, session, ...rest)
    })
    await s.lab.jump(INTERVAL_MS + HEARTBEAT.lateToleranceMs + EDGE_MS)
    assert.deepEqual(w.notices, [])
    const beforeIdle = w.compactions.length
    await w.releaseIdle()
    await s.advance(INTERVAL_MS)
    const totals = spy.mock.calls.map(({ arguments: [session], result }) => {
      assert.equal(session, w.session)
      return result.totalTokens
    })
    t.diagnostic('F07-3 ' + show({ totals, beforeIdle, afterIdle: w.compactions.length }))
    assert.ok(totals.length && totals.every((total) => total === target))
    assert.equal(beforeIdle, 0)
    await s.expectCompactions(expected, 'after idle')
    if (expected) s.expectCall(COMPACT.provider.preset, w.compactions[0])
  })
}


for (const p of [
  { part: 2, label: 'exactly the threshold', tokens: THRESHOLD, n: 0 },
  { part: 3, label: 'threshold + 1', tokens: THRESHOLD + EDGE_MS, n: ONE },
  { part: 5, label: 'exactly the default 256000 (unset)', tokens: COMPACT.defaultThreshold, n: 0, threshold: UNSET },
  { part: 6, label: 'default 256000 + 1 (unset)', tokens: COMPACT.defaultThreshold + EDGE_MS, n: ONE, threshold: UNSET },
]) {
  row('HB-CMP-BVA', p.part, `context of ${p.label} at cooling: ${p.n ? 'compacted once' : 'not compacted'}`, async (t) => {
    const s = await Cooling.cooled(t, 'limit', { tokens: p.tokens }, cfg(ONE, p.threshold))
    await s.expectCompactions(p.n, p.label)
    assert.ok(s.w.measures.some((m) => m.session === s.w.session), 'the context was measured at cooling')
    if (p.n) s.expectCall()
  })
}
for (const p of [
  { part: 8, label: 'compactThresholdTokens -1', value: -1 },
  { part: 9, label: 'compactThresholdTokens 1.5', value: 1.5 },
]) {
  row('HB-CMP-BVA', p.part, `${p.label} is refused by the schema: the row is inert (no tool, no heartbeat, no compaction)`, async (t) => {
    const s = await CoolingScenarioHelper.open(t, cfg(ONE, p.value), { meter: { tokens: HUGE }, autoTurn: true })
    await s.expectInert(p.label)
    await s.expectCompactions(0, p.label)
  })
}

// ================================================================================================
// HB-CMP-DT: cooling reason × size vs threshold × engine.

for (const [part, reason] of [[3, 'notifyFailed'], [4, 'notifyFailedLater'], [5, 'lateDropped'], [7, 'restartOverdue'], [9, 'restartAtLimit']]) {
  row('HB-CMP-DT', part, `cooling by ${reason}, context over the threshold → one compaction`, async (t) => {
    const s = await Cooling.cooled(t, reason)
    await s.expectCompactions(ONE, reason)
    s.expectCall()
    await s.advance(SILENCE_MS)
    await s.expectCompactions(ONE, reason + ', no more later')
  })
}
for (const p of [
  { part: 13, label: 'host-plane engine only, no preset registry', compaction: ENGINE.hostNoRegistry, provider: COMPACT.provider.host },
  { part: 14, label: 'both: the preset engine is the one used', compaction: ENGINE.both, provider: COMPACT.provider.preset },
]) {
  row('HB-CMP-DT', p.part, p.label, async (t) => {
    const s = await Cooling.cooled(t, 'limit', { compaction: p.compaction })
    await s.expectCompactions(ONE, p.label)
    s.expectCall(p.provider)
  })
}
for (const p of [
  { part: 15, label: 'no compaction service', seam: { compaction: ENGINE.none } },
  { part: 17, label: 'no token meter', seam: { meter: { mode: COMPACT.meter.absent } } },
  { part: 18, label: 'token meter throws', seam: { meter: { mode: COMPACT.meter.throws } } },
]) {
  row('HB-CMP-DT', p.part, p.label + ': warn without stopping heartbeats', async (t) => {
    const s = await Cooling.cooled(t, 'limit', p.seam)
    await s.expectCompactions(0, p.label)
    assert.ok(s.w.warnings().length > 0, 'a warning was logged: ' + show(s.w.logs.slice(-5)))
    assert.deepEqual(s.w.linesWith(HEARTBEAT.coreMissing), [], 'not the core-missing line')
    const warnings = s.w.warnings().length
    await s.expectStillBeats(p.label)
    await s.advance(INTERVAL_MS)
    await s.expectCompactions(0, p.label + ', second cooling')
    if (p.seam.compaction) assert.equal(s.w.warnings().length, warnings, 'the missing service is reported once')
  })
}
row('HB-CMP-DT', 21, 'compactNow returns null: no retry within the cooling, heartbeats unaffected', async (t) => {
  const s = await Cooling.cooled(t, 'limit', { compaction: engine(COMPACT.result.nothing) })
  await s.advance(SILENCE_MS)
  await s.expectCompactions(ONE, 'no retry loop')
  await s.expectStillBeats('nothing to compact')
})

// ================================================================================================
// HB-CMP-ST: once per cooling; a real turn starts a new cooling; idle wait; disposal; stale sends.

row('HB-CMP-ST', 1, 'once per cooling: neither time, a later heartbeat turn nor an empty turn compacts again while the context stays long', async (t) => {
  const s = await Cooling.cooled(t, 'limit')
  await s.expectCompactions(ONE, 'first')
  await s.advance(SILENCE_MS)
  await s.w.turn(TURN.heartbeat)
  await s.advance(INTERVAL_MS)
  await s.w.turn(TURN.empty)
  await s.advance(SILENCE_MS)
  await s.expectCompactions(ONE, 'still the same cooling')
})
row('HB-CMP-ST', 3, 'a failed compaction is not retried in its cooling, and the next cooling (after a real turn) tries again', async (t) => {
  const s = await Cooling.cooled(t, 'limit', { compaction: engine(COMPACT.result.reject) })
  await s.expectCompactions(ONE, 'failed')
  s.w.setCompactionResult(COMPACT.result.compacted)
  await s.w.turn(TURN.heartbeat)
  await s.advance(SILENCE_MS)
  await s.expectCompactions(ONE, 'no retry within the cooling')
  await s.w.turn(TURN.real)
  await s.advance(2 * INTERVAL_MS)
  await s.expectCompactions(2, 'the next cooling')
})
row('HB-CMP-ST', 4, 'a restart after a compaction does not compact again for the same cooling', async (t) => {
  const s = await Cooling.cooled(t, 'limit')
  await s.expectCompactions(ONE, 'the earlier process compacted')
  await s.restart(HALF_MS, cfg(ONE), { autoTurn: true })
  await s.advance(SILENCE_MS)
  await s.expectCompactions(0, 'the restarted process, same cooling')
  await s.expectStillBeats('after the restart')
  await s.advance(INTERVAL_MS)
  await s.expectCompactions(ONE, 'a real turn after the restart starts a new cooling')
})
row('HB-CMP-ST', 5, 'the compaction waits for the agent to be idle (whenIdle), then runs once', async (t) => {
  const s = new Cooling(t)
  await s.open(cfg(ONE), { autoTurn: true })
  s.w.holdIdle()
  await s.w.turn(TURN.real)
  await s.advance(2 * INTERVAL_MS)
  await s.expectCompactions(0, 'not idle yet')
  await s.w.releaseIdle()
  await s.expectCompactions(ONE, 'idle')
  s.expectCall()
})
row('HB-CMP-ST', 6, 'a real turn while waiting for idle supersedes that cooling (DESIGN §30); the next cooling compacts', async (t) => {
  const s = new Cooling(t)
  await s.open(cfg(ONE), { autoTurn: true })
  s.w.holdIdle()
  await s.w.turn(TURN.real)
  await s.advance(2 * INTERVAL_MS)
  await s.w.turn(TURN.real)
  await s.w.releaseIdle()
  await s.expectCompactions(0, 'superseded by the real turn')
  await s.advance(2 * INTERVAL_MS)
  await s.expectCompactions(ONE, 'the real turn\'s own cooling')
})
for (const p of [
  { part: 7, label: 'disabling the row', dispose: (w) => w.disable() },
  { part: 8, label: 'disposing the X2 setup', dispose: (w) => w.disposeSetups() },
]) {
  row('HB-CMP-ST', p.part, `${p.label} mid-compaction aborts the signal given to compactNow and logs no failure`, async (t) => {
    const s = await Cooling.cooled(t, 'limit', { compaction: engine(COMPACT.result.hang) })
    await s.expectCompactions(ONE, 'running')
    const call = s.w.compactions[0]
    assert.equal(call.signal.aborted, false, 'still running')
    const problems = s.w.problems().length
    await p.dispose(s.w)
    await s.lab.settle()
    assert.equal(call.signal.aborted, true, 'the signal was aborted by the disposal')
    assert.deepEqual(s.w.problems().slice(problems), [], 'no failure logged for the abort')
    await s.advance(SILENCE_MS)
    await s.expectCompactions(ONE, 'not restarted')
  })
}
// A failed send cools only its own gap: a turn started after that gap supersedes its cooling.
row('HB-CMP-ST', 9, 'a held send refused after a real turn started and ended: no measurement, no compaction, the next gap fires on time', async (t) => {
  const s = new Cooling(t)
  await s.sentGap(cfg(ROOMY), NOTIFY_MODE.held)
  await s.w.turn(TURN.real)
  await s.w.refuseHeld()
  await s.expectNoCooling('the stale refusal')
  await s.expectFire(INTERVAL_MS, 'the next gap\'s heartbeat')
  await s.advance(SILENCE_MS)
  await s.expectNoCooling('later')
})
row('HB-CMP-ST', 10, 'a held send refused while a real turn is open: no measurement, no compaction', async (t) => {
  const s = new Cooling(t)
  await s.sentGap(cfg(ROOMY), NOTIFY_MODE.held)
  const turn = await s.w.beginTurn(TURN.real)
  await s.w.refuseHeld()
  await s.expectNoCooling('refused inside the turn')
  await turn.end()
  await s.advance(INTERVAL_MS)
  await s.expectNoCooling('after the turn ended')
})

// ================================================================================================
// HB-CMP-INT: the whole flow over a real Session with the fake core running heartbeat turns.

row('HB-CMP-INT', 1, 'real → hb → hb (max 2) → one compaction after the last heartbeat turn ended → real turn → heartbeats resume → compaction again', async (t) => {
  const max = 2
  const s = new Cooling(t)
  await s.open(cfg(max), { autoTurn: true })
  await s.w.turn(TURN.real)
  await s.expectFire(INTERVAL_MS, 'heartbeat 1')
  await s.expectCompactions(0, 'still warming after heartbeat 1')
  await s.expectFire(INTERVAL_MS, 'heartbeat 2')
  await s.advance(INTERVAL_MS)
  await s.expectCompactions(ONE, 'cooling')
  s.expectCall()
  const events = s.w.session.snapshotEvents()
  const lastEnd = events.findLastIndex((e) => e.type === DSH.event.turnEnd)
  const start = events.findIndex((e) => e.type === COMPACT.event.start)
  assert.ok(start > lastEnd, 'the compaction began after the last heartbeat turn ended: ' + show(events.map((e) => e.type)))
  // The compaction's own log records are no turn: a real turn still re-arms one interval later.
  await s.expectStillBeats('after the compaction')
  await s.expectFire(INTERVAL_MS, 'heartbeat 2 after the real turn')
  await s.advance(INTERVAL_MS)
  await s.expectCompactions(2, 'the second cooling')
  await s.expectSilent('cool until the next real turn')
})
