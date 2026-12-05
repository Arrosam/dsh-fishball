/**
 * Binding and settings: how the heartbeat row attaches to fishball-core (the X2 seam: absent,
 * apiVersion 1, appReady, late, removed, replaced, setups disposed), how it is disabled, its live
 * settings (R2 the schema and DSH's served namespace; R3 a volatile change re-applies the row without
 * remounting it), and src/live-settings.js itself (R1: `settingsSnapshot`, `runWithSettings` on a
 * fixture row, support/live-row.mjs). A real Loader carries every reconfiguration and disposal.
 */
import assert from 'node:assert/strict'
import { importBound } from 'fishball-test-helpers/bind'
import { assertField, fieldsOf, servedNamespace } from 'fishball-test-helpers/settings'
import { DSH, HEARTBEAT, LIVE, LIVE_ROW, TIME, TURN } from './support/constants.mjs'
import { countConfig, fixtureSchema, liveSettings, liveWorld } from './support/live-row.mjs'
import { HALF_MS, HeartbeatScenarioHelper, INTERVAL_MS, ONE, ROOMY, TWO, assertNoticeShape, config, row, show } from './support/scenario.mjs'

const CFG = HEARTBEAT.config

/** The row's scenario with R3's oracle: a live change keeps the same row fiber, passing through no state. */
class LiveScenarioHelper extends HeartbeatScenarioHelper {
  async liveChange(cfg, label) {
    const fiber = this.w.fiber()
    const mark = this.w.statusMark()
    await this.w.configure(cfg)
    assert.equal(this.w.fiber(), fiber, label + ': the same row fiber')
    assert.deepEqual(this.w.rowStatuses(mark), [], label + ': the row fiber was not remounted')
    assert.ok(this.w.active(), label + ': the row is active')
  }
}

// ================================================================================================
// HB-EP-02: the core seam.

for (const p of [
  { part: 1, label: 'no fishballInstance', core: null },
  { part: 2, label: 'a fishballInstance with apiVersion 1', core: HEARTBEAT.olderApiVersion },
]) {
  row('HB-EP-02', p.part, `${p.label}: exactly one fishball-core-missing warning at load; nothing else`, async (t) => {
    const s = await HeartbeatScenarioHelper.open(t, config(ROOMY), { core: p.core })
    assert.ok(s.w.active(), 'the row booted')
    const lines = s.w.linesWith(HEARTBEAT.coreMissing)
    assert.equal(lines.length, ONE, 'one line: ' + show(lines))
    assert.equal(lines[0].type, DSH.warn, 'a warning')
    assert.equal(lines[0].name, HEARTBEAT.name, 'logged by the fishball-heartbeat logger')
    assert.deepEqual(s.w.manager.setups, [], 'no X2 setup on an incompatible instance')
    await s.expectInert(p.label)
  })
}
row('HB-EP-02', 3, 'with an appReady service the core check runs at ready, not at load', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY), { core: null, appReady: true })
  assert.deepEqual(s.w.linesWith(HEARTBEAT.coreMissing), [], 'no line before ready')
  await s.w.ready()
  assert.equal(s.w.linesWith(HEARTBEAT.coreMissing).length, ONE, 'one line at ready')
})
row('HB-EP-02', 4, 'with appReady, a core that arrives before ready is bound and no line is logged', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY), { core: null, appReady: true })
  await s.w.provideCore(HEARTBEAT.apiVersion)
  await s.w.ready()
  assert.deepEqual(s.w.linesWith(HEARTBEAT.coreMissing), [], 'no line')
  await s.expectEnabled('bound')
})
row('HB-EP-02', 5, 'a core arriving after load is followed: X2 setup, tool and heartbeats; still one warning in total', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY), { core: null })
  await s.w.provideCore(HEARTBEAT.olderApiVersion)
  await s.w.removeCore()
  await s.w.provideCore(HEARTBEAT.apiVersion)
  assert.equal(s.w.linesWith(HEARTBEAT.coreMissing).length, ONE, 'one line per load, not per service event')
  assert.ok(s.w.manager.setups.includes(HEARTBEAT.name), 'registered with the arriving core')
  assertNoticeShape(await s.expectEnabled('late core'))
})
row('HB-EP-02', 6, 'the core going away while armed removes the tool and nothing is sent', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  await s.w.removeCore()
  assert.equal(s.w.tool(), undefined, 'the tool left with the core')
  assert.ok(s.w.active(), 'the row stays up')
  await s.expectSilent('no heartbeat after the core left')
})
row('HB-EP-02', 7, 'a core replaced mid-gap: the new instance gets the setup and the gap\'s heartbeat; the old one gets nothing', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  const first = s.w.generation
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  await s.w.removeCore()
  await s.w.provideCore(HEARTBEAT.apiVersion)
  assert.ok(s.w.tool(), 'the tool is back with the new core')
  const notice = await s.expectFire(HALF_MS, 'the rebuilt anchor')
  assert.notEqual(notice.generation, first, 'sent to the new instance')
  assert.ok(s.w.notices.every((n) => n.generation !== first), 'the old instance got nothing')
})

// HB-INT 3/4: disposal while armed.
for (const p of [
  { part: 3, label: 'disabling the row', dispose: (w) => w.disable() },
  { part: 4, label: 'disposing the X2 registration', dispose: (w) => w.disposeSetups() },
]) {
  row('HB-INT', p.part, `${p.label} while armed clears the timer and removes the tool; no listener survives`, async (t) => {
    const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
    await s.w.turn(TURN.real)
    await s.advance(HALF_MS)
    await p.dispose(s.w)
    assert.equal(s.w.tool(), undefined, 'tool removed')
    await s.expectSilent(p.label)
    await s.w.turn(TURN.real)
    await s.expectSilent('a real turn arms nothing')
  })
}

// ================================================================================================
// HB-LC-*: the row's live settings (R2 the schema and DSH's service, R3 live changes).

row('HB-LC-SC-01', 'entry', 'the row exports both ordered, volatile timer fields with their bounds and no defaults', async () => {
  const fields = fieldsOf((await importBound(HEARTBEAT.entry)).Config)
  assert.deepEqual(Object.keys(fields).filter((name) => name !== LIVE.optionalField), LIVE.fields.map(({ name }) => name))
  for (const field of LIVE.fields) assertField(fields[field.name], { ...field, volatile: true }, field.name)
})
for (const p of [
  { part: 1, label: 'with the user\'s values', raw: config(ROOMY) },
  { part: 2, label: 'unset (its fields have no value yet)', raw: {} },
]) {
  row('HB-LC-EP-01', p.part, `DSH's settings service serves the fishball-heartbeat namespace ${p.label}`, async () => {
    const view = await servedNamespace({ id: HEARTBEAT.name, Config: (await importBound(HEARTBEAT.entry)).Config, raw: p.raw })
    assert.ok(view, 'served')
    assert.deepEqual([view.value[CFG.interval], view.value[CFG.max]], [p.raw[CFG.interval], p.raw[CFG.max]])
    assert.deepEqual(view.user, p.raw)
  })
}
row('HB-LC-ST-01', 1, 'off → both set live → on: heartbeat_focus appears and a real turn arms one heartbeat at intervalSeconds; not remounted', async (t) => {
  const s = await LiveScenarioHelper.open(t, {})
  await s.expectInert('off at first')
  await s.liveChange(config(ROOMY), 'both set')
  await s.expectEnabled('on')
})
row('HB-LC-ST-01', 3, 'intervalSeconds changed live (60 s → 120 s at +30 s) applies from the last turn end: fires at +120 s', async (t) => {
  const s = await LiveScenarioHelper.open(t, config(ROOMY))
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  await s.liveChange(config(ROOMY, TIME.intervalSeconds * TWO), 'interval doubled')
  await s.expectFire(TWO * INTERVAL_MS - HALF_MS, 'new interval, same anchor')
})
for (const [part, cfg, label] of [[4, { [CFG.max]: ROOMY }, 'intervalSeconds'], [5, { [CFG.interval]: TIME.intervalSeconds }, 'maxConsecutive']]) {
  row('HB-LC-ST-01', part, `unsetting ${label} live while armed turns it off: the tool goes, nothing is sent`, async (t) => {
    const s = await LiveScenarioHelper.open(t, config(ROOMY))
    await s.w.turn(TURN.real)
    await s.advance(HALF_MS)
    await s.liveChange(cfg, 'unset ' + label)
    await s.expectInert('off again')
  })
}
row('HB-LC-ST-01', 6, 'maxConsecutive changed live (1 → 2) applies: two heartbeats in a row, then silence', async (t) => {
  const s = await LiveScenarioHelper.open(t, config(ONE))
  await s.liveChange(config(TWO), 'max 2')
  await s.w.turn(TURN.real)
  await s.expectFire(INTERVAL_MS, 'first')
  await s.w.turn(TURN.heartbeat)
  await s.expectFire(INTERVAL_MS, 'second')
  await s.w.turn(TURN.heartbeat)
  await s.expectSilent('the limit of two')
})
row('HB-LC-BVA-01', 4, 'intervalSeconds 2147484 (max + 1) set live is refused: the old 60 s interval survives', async (t) => {
  const s = await LiveScenarioHelper.open(t, config(ROOMY))
  await s.liveChange(config(ROOMY, HEARTBEAT.limit.intervalMax + 1), 'max + 1')
  await s.expectEnabled('the old interval', INTERVAL_MS)
})

// ================================================================================================
// LS-*: src/live-settings.js on the fixture row.

/** The settings one run receives, as plain data. */
const valuesOf = (run) => ({ count: run.settings.count, label: run.settings.label, mode: run.settings.mode })

row('LS-EP-01', 1, 'a schema-resolved config: each volatile reference becomes its current value, a plain field passes through', async () => {
  const { settingsSnapshot } = await liveSettings()
  const resolved = (await fixtureSchema())({ count: LIVE_ROW.initial, label: LIVE_ROW.label, mode: LIVE_ROW.ordinary })
  assert.equal(typeof resolved.count?.get, 'function', 'fixture: count is a volatile reference')
  const snap = settingsSnapshot(resolved)
  assert.deepEqual({ ...snap }, { count: LIVE_ROW.initial, label: LIVE_ROW.label, mode: LIVE_ROW.ordinary })
  assert.ok(Object.isFrozen(snap), 'the snapshot is frozen')
})
row('LS-EP-01', 2, 'an unset volatile field reads as undefined, a defaulted plain field as its default', async () => {
  const { settingsSnapshot } = await liveSettings()
  const snap = settingsSnapshot((await fixtureSchema())({}))
  assert.deepEqual([snap.count, snap.label, snap.mode], [undefined, undefined, LIVE_ROW.ordinaryDefault])
})
row('LS-EP-01', 3, 'a plain object of values (no references) passes through unchanged and frozen', async () => {
  const { settingsSnapshot } = await liveSettings()
  const plain = { count: LIVE_ROW.next, label: LIVE_ROW.label, nested: { a: 1 }, list: [1, 2] }
  const snap = settingsSnapshot(plain)
  assert.deepEqual({ ...snap }, plain)
  assert.ok(Object.isFrozen(snap))
  assert.equal(Object.isFrozen(plain), false, 'the input is not frozen in place')
})
row('LS-EP-01', 'nullish', 'an absent config produces an empty frozen snapshot', async () => {
  const { settingsSnapshot } = await liveSettings()
  for (const input of [undefined, null]) {
    const snapshot = settingsSnapshot(input)
    assert.deepEqual(snapshot, {})
    assert.ok(Object.isFrozen(snapshot))
  }
})
row('LS-EP-01', 6, 'a snapshot is taken once: a later commit into the reference does not change it', async (t) => {
  const w = await liveWorld(t)
  const fixture = await w.mount(countConfig(LIVE_ROW.initial))
  const first = fixture.runs[0].settings
  await w.update(fixture, countConfig(LIVE_ROW.next))
  assert.equal(first.count, LIVE_ROW.initial, 'the first snapshot keeps the value of its run')
  assert.equal(fixture.runs.at(-1).settings.count, LIVE_ROW.next)
})
row('LS-UC-01', 1, 'the first run: body(scope, settings) once, with the row\'s values, as a child plugin of the row', async (t) => {
  const w = await liveWorld(t)
  const fixture = await w.mount({ ...countConfig(LIVE_ROW.initial), label: LIVE_ROW.label })
  assert.equal(fixture.applies, ONE)
  assert.equal(fixture.runs.length, ONE, 'one run: ' + show(fixture.runs.map(valuesOf)))
  assert.deepEqual(valuesOf(fixture.runs[0]), { count: LIVE_ROW.initial, label: LIVE_ROW.label, mode: LIVE_ROW.ordinaryDefault })
  assert.ok(Object.isFrozen(fixture.runs[0].settings), 'the settings are frozen')
  const scope = fixture.runs[0].scope
  assert.notEqual(scope, fixture.applyCtx, 'the scope is not the row context itself')
  assert.notEqual(scope.fiber, fixture.applyCtx.fiber, 'the body runs in its own fiber (a child plugin)')
  assert.ok(fixture.active(), 'the row is active')
})
row('LS-UC-01', 2, 'runWithSettings resolves only once an async first run has settled', async (t) => {
  const w = await liveWorld(t)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const fixture = await w.mount(countConfig(LIVE_ROW.initial), { body: async () => { await gate }, wait: false })
  let settled = false
  fixture.result.then(() => { settled = true }, () => { settled = true })
  await w.settleAsyncBody()
  assert.equal(settled, false, 'still pending while the body is')
  release()
  await fixture.result
  assert.equal(settled, true)
})
row('LS-UC-01', 4, 'a first run that rejects asynchronously: runWithSettings rejects with that error', async (t) => {
  const w = await liveWorld(t)
  const failure = new Error(LIVE_ROW.asyncFailure)
  const fixture = await w.mount(countConfig(LIVE_ROW.initial), { body: async () => { await w.settleAsyncBody(); throw failure }, wait: false })
  assert.equal(await fixture.result.then(() => undefined, (e) => e), failure)
})
row('LS-ST-01', 1, 'a volatile-only change: the old child is disposed, then body runs again with the new values; the row is not remounted', async (t) => {
  const w = await liveWorld(t)
  const fixture = await w.mount(countConfig(LIVE_ROW.initial))
  const fiber = fixture.fiber()
  await w.update(fixture, { ...countConfig(LIVE_ROW.next), label: LIVE_ROW.label })
  assert.equal(fixture.runs.length, TWO, show(fixture.runs.map(valuesOf)))
  assert.deepEqual(valuesOf(fixture.runs[1]), { count: LIVE_ROW.next, label: LIVE_ROW.label, mode: LIVE_ROW.ordinaryDefault })
  assert.deepEqual(fixture.log, ['run ' + LIVE_ROW.initial, 'dispose ' + LIVE_ROW.initial, 'run ' + LIVE_ROW.next], 'the old effects are disposed before the new run')
  assert.equal(fixture.applies, ONE, 'apply did not run again (no remount)')
  assert.equal(fixture.fiber(), fiber, 'same row fiber')
  assert.ok(fixture.active(), 'the row fiber stayed active')
  assert.notEqual(fixture.runs[1].scope.fiber, fixture.fiber(), 'the re-run is a child of the row too')
})
row('LS-ST-01', 2, 'every effect of the old run is disposed, not just one', async (t) => {
  const w = await liveWorld(t)
  const disposed = []
  const keys = [1, 2, 3]
  const body = (scope, settings) => { for (const k of keys) scope.effect(() => () => disposed.push(settings.count + ':' + k)) }
  const fixture = await w.mount(countConfig(LIVE_ROW.initial), { body })
  await w.update(fixture, countConfig(LIVE_ROW.next))
  assert.deepEqual([...disposed].sort(), keys.map((k) => LIVE_ROW.initial + ':' + k))
})
row('LS-ST-01', 3, 'successive changes: each re-run gets the latest values and disposes only its predecessor', async (t) => {
  const w = await liveWorld(t)
  const fixture = await w.mount(countConfig(LIVE_ROW.min))
  const counts = [LIVE_ROW.min, LIVE_ROW.min + 1, LIVE_ROW.min + 2, LIVE_ROW.min + 3]
  for (const count of counts.slice(1)) await w.update(fixture, countConfig(count))
  assert.deepEqual(fixture.runs.map((r) => r.settings.count), counts)
  assert.deepEqual(fixture.log.filter((l) => l.startsWith('dispose')), counts.slice(0, -1).map((c) => 'dispose ' + c))
  assert.equal(fixture.applies, ONE)
  assert.ok(fixture.active())
})
row('LS-ST-01', 5, 'disposing the row disposes the live child; no run follows', async (t) => {
  const w = await liveWorld(t)
  const fixture = await w.mount(countConfig(LIVE_ROW.initial))
  await w.update(fixture, countConfig(LIVE_ROW.next))
  await w.disable(fixture)
  assert.equal(fixture.log.at(-1), 'dispose ' + LIVE_ROW.next)
  assert.equal(fixture.runs.length, TWO)
})
row('LS-DT-01', 2, 'a re-run whose async body rejects: the row is restarted too', async (t) => {
  const w = await liveWorld(t)
  let thrown = false
  const body = async (scope, settings) => {
    await w.settleAsyncBody()
    if (settings.count === LIVE_ROW.failMarker && !thrown) { thrown = true; throw new Error(LIVE_ROW.rerunFailure) }
  }
  const fixture = await w.mount(countConfig(LIVE_ROW.initial), { body })
  await w.update(fixture, countConfig(LIVE_ROW.failMarker))
  assert.ok(thrown)
  assert.equal(fixture.applies, TWO)
})
row('LS-DT-01', 3, 'an ordinary (non-volatile) change remounts the row: apply runs again with the new values', async (t) => {
  const w = await liveWorld(t)
  const fixture = await w.mount(countConfig(LIVE_ROW.initial))
  await w.update(fixture, { ...countConfig(LIVE_ROW.next), mode: LIVE_ROW.ordinary })
  assert.equal(fixture.applies, TWO)
  assert.deepEqual(valuesOf(fixture.runs.at(-1)), { count: LIVE_ROW.next, label: undefined, mode: LIVE_ROW.ordinary })
  assert.ok(fixture.log.includes('dispose ' + LIVE_ROW.initial), 'the old run was disposed with the old row')
})
row('LS-DT-01', 4, 'a change that leaves every value equal: no re-run', async (t) => {
  const w = await liveWorld(t)
  const fixture = await w.mount(countConfig(LIVE_ROW.initial))
  await w.update(fixture, countConfig(LIVE_ROW.initial))
  assert.equal(fixture.runs.length, ONE)
})
row('LS-EP-02', 1, 'a live change of one row re-runs only that row, not another row using runWithSettings', async (t) => {
  const w = await liveWorld(t)
  const a = await w.mount(countConfig(LIVE_ROW.initial))
  const b = await w.mount(countConfig(LIVE_ROW.initial), { name: LIVE_ROW.other })
  await w.update(a, countConfig(LIVE_ROW.next))
  assert.equal(a.runs.length, TWO)
  assert.equal(b.runs.length, ONE, 'the other row was not re-run')
  assert.deepEqual(b.log, ['run ' + LIVE_ROW.initial])
})
