/**
 * Watchdog's session_start override as the real row registers it (docs/design/connector-tool-override,
 * "Watchdog"; relayed surface: index.js registers `startOverride` through `dshConnectorToolOverrides`
 * when that service is there with apiVersion 1 and superviseAllStarts is on — the default, so unset
 * registers too (the owner, 2026-12-09); without the service Watchdog still works). Over live-config/world.mjs: the real row on a real Loader with fake connector
 * services, a fake override service that records registrations. index.js and src/ were not read.
 *
 * Techniques: Decision Table (superviseAllStarts × model × override service), State Transition (unset →
 * off → on → unset → off, live; model cleared), Use Case (the registered stage briefs the session for its manager, scope
 * always "": defaultScope is gone, a stored one is ignored).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, REMOVED_FIELD, WATCHDOG } from './constants.mjs'
import { caseTest, watchdogWorld } from './world.mjs'

const ID = Object.freeze({ dt: 'WD-OVR-DT', st: 'WD-OVR-ST', uc: 'WD-OVR-UC' })
const V1 = Object.freeze({ apiVersion: WATCHDOG.services.apiVersion })
const START = Object.freeze({ folder: '/fbtest/work', title: '  Fix login  ', message: ' Find the bug ', attachments: Object.freeze([]) })
const SCOPE = '  fbtest: tests only  '
const config = ({ model = true, supervise, scope } = {}) => ({
  ...(model ? { model: FIXTURE.model.first } : {}),
  ...(supervise === undefined ? {} : { superviseAllStarts: supervise }),
  ...(scope === undefined ? {} : { [REMOVED_FIELD]: scope }),
})
const toolNames = (w) => [...w.tools.keys()].sort()
const errors = (w) => w.logs.filter((l) => l.type === 'error')

/** The one live registration is Watchdog's session_start stage-only override. */
function assertStartOverride(w) {
  const live = [...w.overrides.live]
  assert.equal(live.length, 1, 'live overrides: ' + live.length)
  const [def] = live
  assert.equal(def.tool, WATCHDOG.startOverride.tool)
  assert.equal(typeof def.stages?.[WATCHDOG.startOverride.stage], 'function')
  for (const hook of ['before', 'after', 'replace']) assert.equal(def[hook], undefined, hook)
  return def
}

/** DT: [label, world options, registered]. */
const RULES = Object.freeze([
  ['on, model set, service v1', { config: config({ supervise: true }), overrides: V1 }, true],
  ['off, model set, service v1', { config: config({ supervise: false }), overrides: V1 }, false],
  ['unset (default on), model set, service v1', { config: config(), overrides: V1 }, true],
  ['unset, a stale defaultScope stored, model set, service v1', { config: config({ scope: SCOPE }), overrides: V1 }, true],
  ['unset, no model (Watchdog disabled), service v1', { config: config({ model: false }), overrides: V1 }, false],
  ['unset, model set, no override service', { config: config() }, false],
  ['on, no model (Watchdog disabled), service v1', { config: config({ model: false, supervise: true }), overrides: V1 }, false],
  ['on, model set, no override service', { config: config({ supervise: true }) }, false],
  ['on, model set, service apiVersion 2', { config: config({ supervise: true }), overrides: { apiVersion: WATCHDOG.services.apiVersion + 1 } }, false],
])

forEachVersion((sdk) => {
  for (const [label, options, registered] of RULES) {
    caseTest(sdk, ID.dt, label, `${label} → ${registered ? 'one stage-only session_start override' : 'no override'}; the row is active and logs no error`, async (t) => {
      const w = await watchdogWorld(t, sdk, options)
      assert.ok(w.active())
      if (registered) assertStartOverride(w)
      else assert.equal(w.overrides.live.size, 0)
      assert.deepEqual(errors(w), [])
      // The world's sessions service offers no start, so watchdog_session_start is not among them (as in WD-LC-MODEL-02).
      if (options.config.model) assert.deepEqual(toolNames(w), Object.values(WATCHDOG.tool).sort(), 'Watchdog\'s tools')
    })
  }

  caseTest(sdk, ID.st, 'live switch', 'unset (registered) → off (live) → disposed → on → registered again → unset → still one registered → off → disposed; the row fiber stays', async (t) => {
    const w = await watchdogWorld(t, sdk, { config: config(), overrides: V1 })
    const fiber = w.fiber()
    assertStartOverride(w)
    await w.configure(config({ supervise: false }))
    assert.equal(w.overrides.live.size, 0, 'still registered after switching off')
    await w.configure(config({ supervise: true }))
    assertStartOverride(w)
    await w.configure(config())
    assertStartOverride(w)
    await w.configure(config({ supervise: false }))
    assert.equal(w.overrides.live.size, 0, 'still registered after switching off again')
    assert.equal(w.fiber(), fiber)
  })

  caseTest(sdk, ID.st, 'model cleared', 'on with a model → model cleared (Watchdog disabled) → the override is disposed', async (t) => {
    const w = await watchdogWorld(t, sdk, { config: config({ supervise: true }), overrides: V1 })
    assertStartOverride(w)
    await w.configure(config({ model: false, supervise: true }))
    assert.equal(w.overrides.live.size, 0)
  })

  caseTest(sdk, ID.uc, 'stage briefs', 'the registered stage (setting unset, a stale defaultScope stored) briefs a managed session for the calling manager: purpose "<title>\\n<message>" trimmed, scope ""; a later watchdog_brief by that manager is refused', async (t) => {
    const w = await watchdogWorld(t, sdk, { config: config({ scope: SCOPE }), overrides: V1 })
    const def = assertStartOverride(w)
    const call = { tool: WATCHDOG.startOverride.tool, args: structuredClone(START), principal: FIXTURE.principal, signal: new AbortController().signal }
    await def.stages[WATCHDOG.startOverride.stage]({ sessionId: FIXTURE.session, managed: true }, call)
    const again = await w.call(WATCHDOG.tool.brief, { sessionId: FIXTURE.session, purpose: FIXTURE.purpose })
    assert.equal(again.ok, false, 'the stage did not brief the session')
    const stored = JSON.parse(fs.readFileSync(path.join(w.home, WATCHDOG.store.dir, WATCHDOG.store.file), 'utf8'))
    const brief = stored.briefs.find((b) => b.sessionId === FIXTURE.session)
    assert.deepEqual([brief?.principalKey, brief?.purpose, brief?.scope, brief?.paused], [FIXTURE.principal.key, START.title.trim() + '\n' + START.message.trim(), '', false])
  })
})