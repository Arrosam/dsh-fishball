/**
 * dsh-connector-watchdog live settings (R2, R3), black-box over the row's public surface
 * (constants.mjs names the sources; index.js and src/config.js were not read).
 *
 * Techniques: EP (WD-LC-EP-*: the four fields and their partitions; which briefs are re-armed), BVA
 * (WD-LC-BVA-*: the interval's min/max and their neighbours, the patrol's firing edge), DT
 * (WD-LC-DT-01: brief state × change), ST (WD-LC-ST-01: armed(600) → live change → armed(900) → fired
 * → re-armed), plus the schema rows (WD-LC-SC-*) and DSH's settings service serving the namespace.
 *
 * Level: integration. The real row on a real Loader of each SDK, fake connector services and a fake
 * clock (world.mjs); DSH's own dsh-settings for the served namespace (dsh-connector-test-helpers/dsh/settings-schema).
 */
import assert from 'node:assert/strict'
import { assertField, fieldsOf, servedNamespace } from 'dsh-connector-test-helpers/dsh/settings-schema'
import { ALL_FIELDS, FIELDS, FIXTURE, MODEL_FIELD, REMOVED_FIELD, START_FIELDS, TIME, WATCHDOG } from './constants.mjs'
import { caseTest, rowModule, storedBrief, watchdogWorld } from './world.mjs'

const S = TIME.secondMs
const EDGE = TIME.edgeMs
const show = (v) => JSON.stringify(v)
/** Active Watchdog config with a configured model (Watchdog is disabled without one). */
const enabled = (extra = {}) => ({ model: FIXTURE.model.first, ...extra })
const interval = (seconds) => enabled({ minCheckIntervalSeconds: seconds })

/** Asserts exactly one patrol of `sessionId` arrives `ms` from now (none at ms - 1). */
async function assertPatrolAfter(w, sessionId, ms, label) {
  const from = w.reads.length
  await w.tick(ms - EDGE)
  assert.deepEqual(w.patrolsOf(sessionId, from), [], label + ': no patrol before ' + ms + ' ms')
  await w.tick(EDGE)
  const fired = w.patrolsOf(sessionId, from)
  assert.equal(fired.length, 1, label + ': one patrol at ' + ms + ' ms: ' + show(fired))
  return fired[0]
}
async function assertNoPatrol(w, sessionId, ms, label) {
  const from = w.reads.length
  await w.tick(ms)
  assert.deepEqual(w.patrolsOf(sessionId, from), [], label + ': no patrol within ' + ms + ' ms')
}
/** A world with one fresh brief on FIXTURE.session under `config`. */
async function briefed(t, sdk, config) {
  const w = await watchdogWorld(t, sdk, { config })
  const result = await w.call(WATCHDOG.tool.brief, { sessionId: FIXTURE.session, purpose: FIXTURE.purpose })
  assert.equal(result.ok, true, 'brief: ' + show(result))
  return w
}

export function registerWatchdogLiveConfigCases(sdk) {
  // ============================================================================================
  // R2: the schema

  caseTest(sdk, 'WD-LC-SC-01', 'schema', 'Config exposes ordered volatile model, numeric fields and superviseAllStarts (default on) with defaults and input boundaries; no defaultScope', async () => {
    const { Config } = await rowModule(sdk)
    const fields = fieldsOf(Config)
    assert.deepEqual(Object.keys(fields), ALL_FIELDS)
    const node = fields[MODEL_FIELD.name]
    assertField(node, { ...MODEL_FIELD, volatile: true }, MODEL_FIELD.name)
    assert.deepEqual(Object.keys(node.dict), MODEL_FIELD.subfields)
    for (const sub of MODEL_FIELD.subfields) assert.equal(node.dict[sub].type, 'string', sub)
    for (const field of FIELDS) {
      assertField(fields[field.name], { ...field, volatile: true }, field.name)
      for (const edge of [field.min, field.max]) assert.equal(Config({ [field.name]: edge })[field.name].get(), edge, field.name)
      for (const invalid of [field.min - 1, field.max + 1, field.min + 0.5]) {
        assert.throws(() => Config({ [field.name]: invalid }), undefined, field.name + ' rejects ' + invalid)
      }
    }
    for (const field of START_FIELDS) {
      assertField(fields[field.name], { ...field, volatile: true }, field.name)
      assert.equal(Config({})[field.name].get(), field.default, field.name + ' default')
    }
    assert.equal(fields[REMOVED_FIELD], undefined, REMOVED_FIELD + ' is not in the schema')
  })
  // ST of a stored choice across the change: explicit false stays off, explicit true stays on, unset reads on.
  for (const [stored, expected] of [[false, false], [true, true], [undefined, true]]) {
    caseTest(sdk, 'WD-LC-SC-03', 'stored ' + show(stored), `a stored superviseAllStarts ${show(stored)} parses as ${expected}`, async () => {
      const { Config } = await rowModule(sdk)
      const raw = stored === undefined ? {} : { superviseAllStarts: stored }
      assert.equal(Config(raw).superviseAllStarts.get(), expected)
    })
  }
  // EP of a leftover defaultScope: empty, blank and a real scope. Revised requirement (the lead, 2026-12-10): it
  // parses without throwing and is inert; whether the parsed object still carries it is deliberately not asserted
  // (schemastery keeps unknown keys). Its effect on briefs (scope "") is WD-OVR-UC and start-override.test.mjs.
  for (const scope of ['', '   ', 'Read files under /work']) {
    caseTest(sdk, 'WD-LC-SC-04', 'defaultScope ' + show(scope), `a leftover defaultScope ${show(scope)} parses without throwing and is inert: the stored switch keeps its value and the namespace is served without it`, async () => {
      const { Config } = await rowModule(sdk)
      const raw = { [REMOVED_FIELD]: scope, superviseAllStarts: false }
      let parsed
      assert.doesNotThrow(() => { parsed = Config(raw) })
      assert.equal(parsed.superviseAllStarts.get(), false)
      const view = await servedNamespace(sdk, { id: WATCHDOG.name, Config, raw })
      assert.ok(view, 'the namespace is served')
      assert.deepEqual(Object.keys(view.value).sort(), [...ALL_FIELDS].sort(), 'served fields')
      assert.equal(view.value.superviseAllStarts, false)
    })
  }
  caseTest(sdk, 'WD-LC-SC-02', 1, 'DSH\'s settings service serves the dsh-connector-watchdog namespace with model, all five limit fields and superviseAllStarts (default on), without defaultScope', async () => {
    const { Config } = await rowModule(sdk)
    const raw = { minCheckIntervalSeconds: FIXTURE.interval.first }
    const view = await servedNamespace(sdk, { id: WATCHDOG.name, Config, raw })
    assert.ok(view, 'the namespace is served')
    assert.deepEqual(Object.keys(view.value).sort(), [...ALL_FIELDS].sort())
    assert.equal(view.value.minCheckIntervalSeconds, FIXTURE.interval.first)
    for (const f of [...FIELDS.slice(1), ...START_FIELDS]) assert.equal(view.value[f.name], f.default, f.name)
    assert.deepEqual(view.user, raw, 'the user layer holds what the user set')
  })
  caseTest(sdk, 'WD-LC-SC-02', 2, 'a profile that stored defaultScope and superviseAllStarts false: the namespace serves superviseAllStarts false and no defaultScope', async () => {
    const { Config } = await rowModule(sdk)
    const raw = { superviseAllStarts: false, [REMOVED_FIELD]: 'Read files under /work' }
    const view = await servedNamespace(sdk, { id: WATCHDOG.name, Config, raw })
    assert.ok(view, 'the namespace is served')
    assert.equal(view.value.superviseAllStarts, false)
    assert.equal(REMOVED_FIELD in view.value, false, 'served ' + REMOVED_FIELD + ': ' + show(view.value[REMOVED_FIELD]))
  })

  // ============================================================================================
  // R3: a live change re-applies the row

  caseTest(sdk, 'WD-LC-ST-01', 'live', 'live changes retain the active row and brief, replace the old timer, recur, and apply new read limits', async (t) => {
    const w = await briefed(t, sdk, interval(FIXTURE.interval.first))
    const fiber = w.fiber()
    await w.tick(100 * S)
    await w.configure({ ...interval(FIXTURE.interval.second), readMaxMessages: FIXTURE.reads.messages, readMaxBytes: FIXTURE.reads.bytes })
    assert.equal(w.fiber(), fiber)
    assert.ok(w.active())
    const read = await assertPatrolAfter(w, FIXTURE.session, FIXTURE.interval.second * S, 'longer interval replaces the old timer')
    assert.equal(read.maxMessages, FIXTURE.reads.messages)
    assert.equal(read.maxBytes, FIXTURE.reads.bytes)
    await assertPatrolAfter(w, FIXTURE.session, FIXTURE.interval.second * S, 'recurring patrol uses the new interval')
    const again = await w.call(WATCHDOG.tool.brief, { sessionId: FIXTURE.session, purpose: FIXTURE.purpose })
    assert.equal(again.ok, false, 'the existing brief stands')
    assert.equal((await w.call(WATCHDOG.tool.pause, { sessionId: FIXTURE.session })).ok, true)
  })
  caseTest(sdk, 'WD-LC-EP-01', 2, 'defaults: with a model set and numeric fields unset, patrols at 1740 s and reads 8 messages / 8192 bytes', async (t) => {
    const w = await briefed(t, sdk, enabled())
    const read = await assertPatrolAfter(w, FIXTURE.session, FIELDS[0].default * S, 'default interval')
    assert.equal(read.maxMessages, FIELDS[1].default)
    assert.equal(read.maxBytes, FIELDS[2].default)
  })

  // ---- BVA on the live interval ----
  caseTest(sdk, 'WD-LC-BVA-02', 'live', 'valid minimum changes the live timer; a below-minimum edit leaves the row and its running timer intact', async (t) => {
    const w = await briefed(t, sdk, interval(FIXTURE.interval.first))
    const fiber = w.fiber()
    const { min } = FIELDS[0]
    await w.tick(10 * S)
    await w.configure(interval(min))
    await assertPatrolAfter(w, FIXTURE.session, min * S, 'shorter interval starts at change')
    await w.tick(10 * S)
    await w.configure(interval(min - 1))
    assert.equal(w.fiber(), fiber)
    assert.ok(w.active())
    await assertPatrolAfter(w, FIXTURE.session, (min - 10) * S, 'refused edit does not reset the existing timer')
  })

  // ---- DT: which briefs are re-armed ----
  caseTest(sdk, 'WD-LC-DT-01', 1, 'stored briefs at start: the unpaused one is re-armed with the new interval after a live change, the paused one is not armed', async (t) => {
    const w = await watchdogWorld(t, sdk, { config: interval(FIXTURE.interval.first), briefs: [storedBrief(FIXTURE.session), storedBrief(FIXTURE.paused, { paused: true })] })
    await w.tick(100 * S)
    await w.configure(interval(FIXTURE.interval.second))
    await assertPatrolAfter(w, FIXTURE.session, FIXTURE.interval.second * S, 'the stored unpaused brief')
    assert.deepEqual(w.patrolsOf(FIXTURE.paused), [], 'the paused brief is never patrolled')
  })
  caseTest(sdk, 'WD-LC-DT-01', 2, 'a brief paused before the change stays unarmed after it; resumed, it patrols at the new interval', async (t) => {
    const w = await briefed(t, sdk, interval(FIXTURE.interval.first))
    await w.call(WATCHDOG.tool.pause, { sessionId: FIXTURE.session })
    await w.configure(interval(FIXTURE.interval.short))
    await assertNoPatrol(w, FIXTURE.session, FIXTURE.interval.first * S * 2, 'paused')
    const resumed = await w.call(WATCHDOG.tool.resume, { sessionId: FIXTURE.session })
    assert.equal(resumed.ok, true, show(resumed))
    await assertPatrolAfter(w, FIXTURE.session, FIXTURE.interval.short * S, 'resumed at the new interval')
  })
  caseTest(sdk, 'WD-LC-DT-01', 3, 'no brief: a live change arms nothing', async (t) => {
    const w = await watchdogWorld(t, sdk, { config: interval(FIXTURE.interval.first) })
    await w.configure(interval(FIXTURE.interval.short))
    await w.tick(FIXTURE.interval.first * S * 2)
    assert.deepEqual(w.reads, [])
  })

  // ============================================================================================
  // Dedicated model & disabled-by-default gating

  caseTest(sdk, 'WD-LC-MODEL-01', 'incomplete', 'incomplete model leaves the row configurable but registers no tools, delegate or patrol', async (t) => {
    const w = await watchdogWorld(t, sdk, { config: { model: { model: FIXTURE.model.first.model } }, briefs: [storedBrief(FIXTURE.session)] })
    assert.ok(w.active())
    assert.equal(w.tools.size, 0)
    assert.equal(w.delegates.size, 0)
    await assertNoPatrol(w, FIXTURE.session, FIELDS[0].default * S * 2, 'no patrol while disabled')
  })

  caseTest(sdk, 'WD-LC-MODEL-02', 'toggle', 'live enable/disable via model: unset → set enables (tools, delegate, stored brief armed); set → unset disables cleanly on same fiber', async (t) => {
    const w = await watchdogWorld(t, sdk, { config: { minCheckIntervalSeconds: FIXTURE.interval.short }, briefs: [storedBrief(FIXTURE.session)] })
    const fiber = w.fiber()
    assert.ok(w.active())
    assert.deepEqual([...w.tools.keys()], [])
    assert.equal(w.delegates.size, 0)

    // Configure a model live → Watchdog enables immediately on the same row fiber.
    await w.configure({ model: FIXTURE.model.first, minCheckIntervalSeconds: FIXTURE.interval.short })
    assert.equal(w.fiber(), fiber, 'same row fiber after enable')
    assert.ok(w.active())
    assert.deepEqual([...w.tools.keys()].sort(), Object.values(WATCHDOG.tool).sort(), 'tools registered after model configured')
    assert.equal(w.delegates.size, 1, 'delegate registered after model configured')
    await assertPatrolAfter(w, FIXTURE.session, FIXTURE.interval.short * S, 'stored brief armed on enable')

    // Switch model live → stays enabled on same row fiber.
    await w.configure({ model: FIXTURE.model.second, minCheckIntervalSeconds: FIXTURE.interval.short })
    assert.equal(w.fiber(), fiber, 'same row fiber after model switch')
    assert.deepEqual([...w.tools.keys()].sort(), Object.values(WATCHDOG.tool).sort())
    assert.equal(w.delegates.size, 1)

    // Clear model live → Watchdog disables immediately: tools/delegate removed, patrol disarmed.
    await w.configure({ minCheckIntervalSeconds: FIXTURE.interval.short })
    assert.equal(w.fiber(), fiber, 'same row fiber after disable')
    assert.ok(w.active(), 'row stays active so settings page remains open')
    assert.deepEqual([...w.tools.keys()], [], 'tools unregistered after clearing model')
    assert.equal(w.delegates.size, 0, 'delegate unregistered after clearing model')
    await assertNoPatrol(w, FIXTURE.session, FIXTURE.interval.short * S * 2, 'no patrol after clearing model')
  })
}
