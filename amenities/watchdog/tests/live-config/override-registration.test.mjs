/**
 * Watchdog's own session_start as the real row registers it (docs/design/override-name-shadowing ARCH
 * §4.1–§4.3, PLAN §2.2): while superviseAllStarts is on (the default, so unset registers too) and a
 * model is set, the row registers through `dshConnectorToolOverrides` (apiVersion 2, member
 * `register(definition)`) one ContributedTool named session_start: description = startDescription +
 * a Watchdog sentence, inputSchema = startInput, outputSchema = startOutput + required boolean
 * supervised. It registers only with dshConnectorSessions v1 offering start, startOutput and
 * startDescription; an older connector (overrides apiVersion 1, or sessions without those members)
 * leaves it idle and logged. It also needs dshConnectorTools v1 (the lead's review fix 5917953c: the
 * brief and the permission delegate live there, so a session_start claiming supervision is not
 * exposed while Watchdog cannot supervise); without it nothing is registered (another apiVersion is logged). A refusal
 * from register is logged, not thrown. The registration lives in its own sub-scope.
 * Over live-config/world.mjs: the real row on a real Loader with fake connector services and a fake
 * override service that records registrations.
 *
 * Techniques: Decision Table (superviseAllStarts × model × override service version × sessions members ×
 * tools service × register outcome), State Transition (unset → off → on → unset → off, live; model
 * cleared), Use Case (the registered tool starts and briefs for the caller; refusal pass-through;
 * watchdog_session_start briefs once with its own purpose).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, REMOVED_FIELD, WATCHDOG } from './constants.mjs'
import { caseTest, watchdogWorld } from './world.mjs'

const ID = Object.freeze({ dt: 'WD-OVR-DT', st: 'WD-OVR-ST', uc: 'WD-OVR-UC' })
const V2 = Object.freeze({ apiVersion: WATCHDOG.services.overridesApiVersion })
const V1 = Object.freeze({ apiVersion: WATCHDOG.services.overridesApiVersion - 1 })
const V3 = Object.freeze({ apiVersion: WATCHDOG.services.overridesApiVersion + 1 })
const REFUSES = Object.freeze({ ...V2, refuse: FIXTURE.registerRefusal })
const START = Object.freeze({ folder: '/fbtest/work', title: '  Fix login  ', message: ' Find the bug ', attachments: Object.freeze([]) })
const SCOPE = '  fbtest: tests only  '
const config = ({ model = true, supervise, scope } = {}) => ({
  ...(model ? { model: FIXTURE.model.first } : {}),
  ...(supervise === undefined ? {} : { superviseAllStarts: supervise }),
  ...(scope === undefined ? {} : { [REMOVED_FIELD]: scope }),
})
/** A world with every service a v2 shadow needs, `options` overriding. */
const full = (options = {}) => ({ config: config(), overrides: V2, start: true, ...options })
const toolNames = (w) => [...w.tools.keys()].sort()
const errors = (w) => w.logs.filter((l) => l.type === 'error')
const warnings = (w) => w.logs.filter((l) => l.type === 'warn')
const storedBriefs = (w) => JSON.parse(fs.readFileSync(path.join(w.home, WATCHDOG.store.dir, WATCHDOG.store.file), 'utf8')).briefs
const storedBrief = (w) => storedBriefs(w).find((b) => b.sessionId === FIXTURE.session)

/** The one live registration is Watchdog's session_start, defined over the connector's session_start members. */
function assertShadow(w) {
  const live = [...w.overrides.live]
  assert.equal(live.length, 1, 'live registrations: ' + live.length)
  const [def] = live
  assert.equal(def.name, WATCHDOG.shadow.tool)
  assert.ok(def.description.startsWith(FIXTURE.start.startDescription) && def.description.length > FIXTURE.start.startDescription.length, def.description)
  assert.deepEqual(def.inputSchema, FIXTURE.start.startInput)
  assert.deepEqual(def.outputSchema.properties, { ...FIXTURE.start.startOutput.properties, [WATCHDOG.shadow.supervised]: def.outputSchema.properties[WATCHDOG.shadow.supervised] })
  assert.equal(def.outputSchema.properties[WATCHDOG.shadow.supervised]?.type, 'boolean')
  assert.deepEqual([...def.outputSchema.required].sort(), [...FIXTURE.start.startOutput.required, WATCHDOG.shadow.supervised].sort())
  assert.equal(typeof def.execute, 'function')
  return def
}

/** The outcome of one DT row: registered, or not (and then whether it is logged as an older connector or a refusal). */
const OUTCOME = Object.freeze({ registered: 'registered', none: 'none', logged: 'none, logged' })
/** DT: [label, world options, outcome, Watchdog's tools registered]. */
const WATCHDOG_TOOLS = Object.freeze([...Object.values(WATCHDOG.tool), WATCHDOG.sessionStart].sort())
const RULES = Object.freeze([
  ['on, model set, v2, start offered', full({ config: config({ supervise: true }) }), OUTCOME.registered, WATCHDOG_TOOLS],
  ['unset (default on), model set, v2, start offered', full(), OUTCOME.registered, WATCHDOG_TOOLS],
  ['unset, a stale defaultScope stored, model set, v2, start offered', full({ config: config({ scope: SCOPE }) }), OUTCOME.registered, WATCHDOG_TOOLS],
  ['off, model set, v2, start offered', full({ config: config({ supervise: false }) }), OUTCOME.none, WATCHDOG_TOOLS],
  ['unset, no model (Watchdog disabled), v2, start offered', full({ config: config({ model: false }) }), OUTCOME.none, []],
  ['on, no model (Watchdog disabled), v2, start offered', full({ config: config({ model: false, supervise: true }) }), OUTCOME.none, []],
  ['unset, model set, no override service, start offered', full({ overrides: undefined }), OUTCOME.none, WATCHDOG_TOOLS],
  ['unset, model set, override service apiVersion 1 (older connector)', full({ overrides: V1 }), OUTCOME.logged, WATCHDOG_TOOLS],
  ['unset, model set, override service apiVersion 3', full({ overrides: V3 }), OUTCOME.logged, WATCHDOG_TOOLS],
  ['unset, model set, v2, sessions without start (older connector)', full({ start: false }), OUTCOME.logged, [...Object.values(WATCHDOG.tool)].sort()],
  ['unset, model set, v2, sessions without startOutput', full({ start: { omit: ['startOutput'] } }), OUTCOME.logged, WATCHDOG_TOOLS],
  ['unset, model set, v2, sessions without startDescription', full({ start: { omit: ['startDescription'] } }), OUTCOME.logged, WATCHDOG_TOOLS],
  ['unset, model set, v2, register refuses (' + FIXTURE.registerRefusal + ')', full({ overrides: REFUSES }), OUTCOME.logged, WATCHDOG_TOOLS],
  // An absent service never runs the sub-scope (Cordis inject), so, like an absent override service, it is not logged.
  ['unset, model set, v2, start offered, no dshConnectorTools', full({ tools: false }), OUTCOME.none, []],
  ['unset, model set, v2, start offered, dshConnectorTools apiVersion 2', full({ tools: { apiVersion: WATCHDOG.services.apiVersion + 1 } }), OUTCOME.logged, []],
])

forEachVersion((sdk) => {
  for (const [label, options, outcome, tools] of RULES) {
    caseTest(sdk, ID.dt, label, `${label} → ${outcome}; the row is active, logs no error and registers its own tools as without the shadow`, async (t) => {
      const w = await watchdogWorld(t, sdk, options)
      assert.ok(w.active())
      if (outcome === OUTCOME.registered) assertShadow(w)
      else assert.equal(w.overrides.live.size, 0)
      if (outcome === OUTCOME.logged) assert.ok(warnings(w).length > 0, 'not logged')
      assert.deepEqual(errors(w), [])
      assert.deepEqual(toolNames(w), tools, 'Watchdog\'s tools')
    })
  }

  caseTest(sdk, ID.st, 'live switch', 'unset (registered) → off (live) → disposed → on → registered again → unset → still one registered → off → disposed; the row fiber stays', async (t) => {
    const w = await watchdogWorld(t, sdk, full())
    const fiber = w.fiber()
    assertShadow(w)
    await w.configure(config({ supervise: false }))
    assert.equal(w.overrides.live.size, 0, 'still registered after switching off')
    await w.configure(config({ supervise: true }))
    assertShadow(w)
    await w.configure(config())
    assertShadow(w)
    await w.configure(config({ supervise: false }))
    assert.equal(w.overrides.live.size, 0, 'still registered after switching off again')
    assert.equal(w.fiber(), fiber)
  })

  caseTest(sdk, ID.st, 'model cleared', 'on with a model → model cleared (Watchdog disabled) → the registration is disposed', async (t) => {
    const w = await watchdogWorld(t, sdk, full({ config: config({ supervise: true }) }))
    assertShadow(w)
    await w.configure(config({ model: false, supervise: true }))
    assert.equal(w.overrides.live.size, 0)
  })

  caseTest(sdk, ID.uc, 'start briefs', 'the registered session_start (a stale defaultScope stored) starts for the caller with the args unchanged and briefs the managed session for it: purpose "<title>\\n<message>" trimmed, scope ""; answers the start\'s fields + supervised: true; a later watchdog_brief by that manager is refused', async (t) => {
    const w = await watchdogWorld(t, sdk, full({ config: config({ scope: SCOPE }) }))
    const r = await w.shadow(structuredClone(START))
    assert.deepEqual(r, { ok: true, data: { sessionId: FIXTURE.session, managed: true, running: true, [WATCHDOG.shadow.supervised]: true } })
    assert.deepEqual(w.starts, [{ principalKey: FIXTURE.principal.key, args: START }])
    const brief = storedBrief(w)
    assert.deepEqual([brief?.principalKey, brief?.purpose, brief?.scope, brief?.paused], [FIXTURE.principal.key, START.title.trim() + '\n' + START.message.trim(), '', false])
    assert.equal((await w.call(WATCHDOG.tool.brief, { sessionId: FIXTURE.session, purpose: FIXTURE.purpose })).ok, false, 'the session was not briefed')
  })

  caseTest(sdk, ID.uc, 'refusal passes', 'a start refusal answers verbatim through the registered session_start (its K1 code kept); nothing is briefed', async (t) => {
    const w = await watchdogWorld(t, sdk, full({ start: { refuse: true } }))
    assert.deepEqual(await w.shadow(structuredClone(START)), FIXTURE.startRefusal)
    assert.equal(w.starts.length, 1)
    assert.equal(fs.existsSync(path.join(w.home, WATCHDOG.store.dir, WATCHDOG.store.file)) ? storedBrief(w) : undefined, undefined)
  })


  caseTest(sdk, ID.uc, 'explicit start briefs once', 'with the shadow registered, watchdog_session_start starts once and briefs once with its own purpose and scope, not the derived purpose', async (t) => {
    const w = await watchdogWorld(t, sdk, full())
    assertShadow(w)
    const r = await w.call(WATCHDOG.sessionStart, { ...structuredClone(START), purpose: FIXTURE.purpose, scope: SCOPE })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(r.data?.[WATCHDOG.shadow.supervised], true)
    assert.deepEqual(w.starts, [{ principalKey: FIXTURE.principal.key, args: START }])
    const briefs = storedBriefs(w).filter((b) => b.sessionId === FIXTURE.session)
    assert.deepEqual(briefs.map((b) => [b.purpose, b.scope]), [[FIXTURE.purpose, SCOPE.trim()]])
  })
})
