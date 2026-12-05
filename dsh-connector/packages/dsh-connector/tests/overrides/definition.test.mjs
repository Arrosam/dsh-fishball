/**
 * Override definitions and the service's face (design note "Definition", "Boundary"): which
 * definitions `override(definition)` accepts and which it refuses `override-invalid`.
 * Techniques: Equivalence Partitioning (one row per class: tool, hooks, stages, failure, shape),
 * Decision Table (before × after × replace × stages). Common refusal oracle: a refused definition
 * throws a ToolContributionError with its code and changes nothing in the owner view.
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, K1, OVERRIDE } from './constants.mjs'
import { overrideCase, overridesWorld, withPlugin } from './world.mjs'
import { overridesModule } from './subject.mjs'

const ID = Object.freeze({ ep: 'OVR-DEF-EP', dt: 'OVR-DEF-DT', svc: 'OVR-DEF-SVC' })
const { named, start } = FIXTURE.tool
const fn = () => undefined
const stages = Object.freeze({ [OVERRIDE.stage.afterManaged]: fn })

/** DT over the hooks: [label, definition, accepted]. A stage counts as a hook of its tool. */
const HOOKS = Object.freeze([
  ['before only', { tool: named, before: fn }, true],
  ['after only', { tool: named, after: fn }, true],
  ['before and after', { tool: named, before: fn, after: fn }, true],
  ['replace only', { tool: named, replace: fn }, true],
  ['replace and before', { tool: named, replace: fn, before: fn }, false],
  ['replace and after', { tool: named, replace: fn, after: fn }, false],
  ['replace, before and after', { tool: named, replace: fn, before: fn, after: fn }, false],
  ['no hook at all', { tool: named }, false],
  ['session_start: the afterManaged stage only', { tool: start, stages }, true],
  ['session_start: before and the stage', { tool: start, before: fn, stages }, true],
  ['session_start: replace and the stage', { tool: start, replace: fn, stages }, true],
])

/** EP over the other fields: [label, definition] every one refused. */
const INVALID = Object.freeze([
  ['no tool', { before: fn }],
  ['tool not a string', { tool: 7, before: fn }],
  ['tool empty', { tool: '', before: fn }],
  ['tool not a K1 core tool', { tool: 'no_such_tool', before: fn }],
  ['tool in another letter case', { tool: named.toUpperCase(), before: fn }],
  ['a contributed (namespaced) tool', { tool: FIXTURE.contributed.name, before: fn }],
  ['before not a function', { tool: named, before: 'x' }],
  ['after not a function', { tool: named, after: {} }],
  ['replace not a function', { tool: named, replace: true }],
  ['a stage the tool does not offer (set_name afterManaged)', { tool: named, stages }],
  ['an unknown stage of session_start', { tool: start, stages: { beforeManaged: fn } }],
  ['a stage that is not a function', { tool: start, stages: { [OVERRIDE.stage.afterManaged]: 'x' } }],
  ['stages not an object', { tool: start, stages: 'afterManaged' }],
  ['failure in another case', { tool: named, before: fn, failure: 'OPEN' }],
  ['failure an unknown word', { tool: named, before: fn, failure: 'ignore' }],
  ['failure not a string', { tool: named, before: fn, failure: true }],
])

/** Registers `def` from one plugin; answers its outcome and the owner view before and after. */
async function attempt(t, sdk, def) {
  const { world, c } = await withPlugin(t, sdk, FIXTURE.pkg.alpha, () => [])
  const before = JSON.stringify(world.list())
  const outcome = c.override(def)
  return { world, c, outcome, unchanged: JSON.stringify(world.list()) === before }
}

forEachVersion((sdk) => {
  overrideCase(sdk, ID.svc, 'api', 'OVERRIDES_API is {version: 1, service: dshConnectorToolOverrides}; the provided service has apiVersion 1 and offers override', async (t) => {
    const mod = await overridesModule(sdk)
    assert.deepEqual({ ...mod.OVERRIDES_API }, OVERRIDE.api)
    const { c } = await withPlugin(t, sdk, FIXTURE.pkg.alpha, () => [])
    assert.equal(c.svc.apiVersion, OVERRIDE.api.version)
    assert.equal(typeof c.svc.override, 'function')
  })

  overrideCase(sdk, ID.ep, 'every core tool', 'a before-only override is accepted for every K1 core tool (TOOLS), and its disposer is a function', async (t) => {
    const { c } = await withPlugin(t, sdk, FIXTURE.pkg.alpha, () => [])
    for (const tool of K1.TOOL_NAMES) {
      const r = c.override({ tool, before: fn })
      assert.equal(typeof r.dispose, 'function', tool + ': ' + JSON.stringify(r))
      r.dispose()
    }
  })

  for (const failure of [undefined, OVERRIDE.failure.open, OVERRIDE.failure.closed]) {
    overrideCase(sdk, ID.ep, 'failure ' + String(failure), `failure ${failure === undefined ? 'absent (default open)' : JSON.stringify(failure)} is accepted`, async (t) => {
      const def = { tool: named, before: fn, ...(failure === undefined ? {} : { failure }) }
      assert.equal(typeof (await attempt(t, sdk, def)).outcome.dispose, 'function')
    })
  }

  for (const [label, def, accepted] of HOOKS) {
    overrideCase(sdk, ID.dt, label, `${label} → ${accepted ? 'accepted' : OVERRIDE.code.invalid}`, async (t) => {
      const { outcome, unchanged } = await attempt(t, sdk, def)
      if (accepted) assert.equal(typeof outcome.dispose, 'function', JSON.stringify(outcome))
      else {
        assert.deepEqual(outcome, { code: OVERRIDE.code.invalid })
        assert.ok(unchanged, 'a refused definition changed the owner view')
      }
    })
  }

  for (const [label, def] of INVALID) {
    overrideCase(sdk, ID.ep, label, `${label} → ${OVERRIDE.code.invalid}; nothing listed`, async (t) => {
      const { outcome, unchanged } = await attempt(t, sdk, def)
      assert.deepEqual(outcome, { code: OVERRIDE.code.invalid })
      assert.ok(unchanged, 'a refused definition changed the owner view')
    })
  }

  for (const value of [null, undefined, 'set_name', 1, []]) {
    overrideCase(sdk, ID.ep, 'shape ' + JSON.stringify(value ?? String(value)), `a definition that is not an object (${String(JSON.stringify(value))}) → ${OVERRIDE.code.invalid}`, async (t) => {
      assert.deepEqual((await attempt(t, sdk, value)).outcome, { code: OVERRIDE.code.invalid })
    })
  }

  overrideCase(sdk, ID.ep, 'refused leaves the call alone', 'after a refused definition the tool answers as built in (no hook of it ever runs)', async (t) => {
    const world = await overridesWorld(t, sdk)
    const ran = []
    const c = await world.add(FIXTURE.pkg.alpha, () => [{ tool: named, replace: () => ran.push('replace'), before: () => ran.push('before') }])
    assert.deepEqual(c.results, [{ code: OVERRIDE.code.invalid }])
    assert.deepEqual(await world.answer(named, { name: FIXTURE.name }), { ok: true, name: FIXTURE.name })
    assert.deepEqual(ran, [])
  })
})
