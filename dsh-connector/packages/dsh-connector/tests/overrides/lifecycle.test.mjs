/**
 * Ownership and life of an override (design note "Ordering and ownership", "Boundary", "Definition"):
 * the id is `<plugin namespace>:<tool>`; a plugin holds one override per tool; an override ends with
 * its disposer (idempotent), with the fiber that registered it (disable, reload, removal) and with
 * the connector; a caller with no loader entry is `contributor-unidentified`, a closed table
 * `registry-closed`. Techniques: State Transition (one test per transition row), Equivalence
 * Partitioning (the refusal classes), Use Case (registration seen in the owner view and on calls).
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, OVERRIDE } from './constants.mjs'
import { afterName, assertAccepted, beforeName, overrideCase, overridesWorld, withPlugin, wrapping } from './world.mjs'

const ID = Object.freeze({ st: 'OVR-LIFE-ST', ep: 'OVR-LIFE-EP', uc: 'OVR-LIFE-UC' })
const { named, listed: listTool } = FIXTURE.tool
const ARGS = Object.freeze({ name: FIXTURE.name })
const wrapped = (namespace) => ({ ok: true, name: afterName(beforeName(FIXTURE.name, namespace), namespace) })
const plain = Object.freeze({ ok: true, name: FIXTURE.name })

/** A world whose alpha plugin wraps set_name on every activation; asserts the Active state. */
async function active(t, sdk) {
  const { world, c } = await withPlugin(t, sdk, FIXTURE.pkg.alpha, (contributor, w) => [wrapping(w, contributor.namespace)])
  assertAccepted(c)
  await assertActive(world, c)
  return { world, c }
}
/** Active: listed once as active and hooked exactly once per call. */
async function assertActive(world, c, label = '') {
  assert.deepEqual(world.list().filter((row) => row.id === c.idOf(named)).map((row) => row.state), [OVERRIDE.state.active], label + ' owner view')
  assert.deepEqual(await world.answer(named, ARGS), wrapped(c.namespace), label + ' call')
}
/** Absent: not listed and not hooked. */
async function assertAbsent(world, c, label = '') {
  assert.equal(world.listed(c.idOf(named)), undefined, label + ' still listed')
  assert.deepEqual(await world.answer(named, ARGS), plain, label + ' still hooked')
}

forEachVersion((sdk) => {
  overrideCase(sdk, ID.uc, 'owner view', 'a registration is listed as {id: "<namespace>:<tool>", namespace, plugin (package name), version, tool, mode: wrap, state: active}', async (t) => {
    const { world, c } = await withPlugin(t, sdk, FIXTURE.pkg.acme, (contributor, w) => [wrapping(w, contributor.namespace)])
    assert.equal(c.namespace, FIXTURE.acmeNamespace)
    assert.deepEqual(world.list(), [{
      id: FIXTURE.acmeNamespace + OVERRIDE.idSeparator + named, namespace: FIXTURE.acmeNamespace, plugin: FIXTURE.pkg.acme,
      version: FIXTURE.version, tool: named, mode: OVERRIDE.mode.wrap, state: OVERRIDE.state.active,
    }])
  })

  overrideCase(sdk, ID.st, 'dispose', 'Active → dispose → Absent; a second dispose does nothing; override again → Active', async (t) => {
    const { world, c } = await active(t, sdk)
    const [first] = c.results
    first.dispose()
    await assertAbsent(world, c, 'after dispose')
    assert.doesNotThrow(() => first.dispose())
    await assertAbsent(world, c, 'after a second dispose')
    assertAccepted({ results: [c.override(wrapping(world, c.namespace))] })
    await assertActive(world, c, 'registered again')
  })

  overrideCase(sdk, ID.st, 'exists', 'Active → the same plugin overrides the same tool again → override-exists, still one row; another tool, or another plugin on the same tool, is accepted', async (t) => {
    const { world, c } = await active(t, sdk)
    assert.deepEqual(c.override({ tool: named, after: () => undefined }), { code: OVERRIDE.code.exists })
    assert.deepEqual(c.override({ tool: named, replace: () => undefined }), { code: OVERRIDE.code.exists })
    await assertActive(world, c, 'after the refusal')
    assertAccepted({ results: [c.override({ tool: listTool, after: () => undefined })] })
    const other = await world.add(FIXTURE.pkg.beta, () => [{ tool: named, after: () => undefined }])
    assertAccepted(other)
    assert.deepEqual(world.list().map((row) => row.id).sort(), [c.idOf(named), c.idOf(listTool), other.idOf(named)].sort())
  })

  overrideCase(sdk, ID.st, 'plugin disabled / enabled', 'Active → plugin disabled → Absent → plugin enabled (its activation registers again) → Active, one row', async (t) => {
    const { world, c } = await active(t, sdk)
    await world.disable(c)
    await assertAbsent(world, c, 'disabled')
    await world.enable(c)
    await assertActive(world, c, 'enabled')
  })

  overrideCase(sdk, ID.st, 'plugin reloaded', 'Active → plugin reloaded → Active: the old life\'s override is gone, the new one is the only row and hooks once', async (t) => {
    const { world, c } = await active(t, sdk)
    await world.restart(c)
    assert.ok(c.activations >= 2, 'the plugin did not activate again')
    assertAccepted(c)
    await assertActive(world, c, 'reloaded')
  })

  overrideCase(sdk, ID.st, 'plugin removed', 'Active → plugin removed → Absent', async (t) => {
    const { world, c } = await active(t, sdk)
    await world.uninstall(c)
    await assertAbsent(world, c, 'removed')
  })

  overrideCase(sdk, ID.st, 'stale disposer', 'Active → plugin reloaded → the old life\'s disposer does nothing to the new override', async (t) => {
    const { world, c } = await active(t, sdk)
    const [old] = c.results
    await world.restart(c)
    old.dispose()
    await assertActive(world, c, 'after the stale dispose')
  })

  overrideCase(sdk, ID.st, 'connector reloaded', 'Active → connector reloaded → Active in the new table: the plugin\'s sub-scope registers again, one row, hooked once', async (t) => {
    const { world, c } = await active(t, sdk)
    await world.restartConnector()
    assert.equal(world.connectorActivations, 2)
    assert.ok(c.activations >= 2, 'the sub-scope did not activate again with the connector')
    await assertActive(world, c, 'new connector life')
  })

  overrideCase(sdk, ID.st, 'connector unloaded', 'Active → connector unloaded → Closed: the plugin stays loaded, a saved handle\'s override → registry-closed', async (t) => {
    const { world, c } = await active(t, sdk)
    const svc = c.svc
    await world.disableConnector()
    assert.equal(c.live, false, 'the optional sub-scope is still active without the service')
    assert.deepEqual(c.override({ tool: listTool, after: () => undefined }, svc), { code: OVERRIDE.code.closed })
  })

  overrideCase(sdk, ID.ep, 'unidentified', 'override from a context with no loader entry → contributor-unidentified (a ToolContributionError); nothing listed', async (t) => {
    const world = await overridesWorld(t, sdk)
    assert.deepEqual(await world.unidentified({ tool: named, before: () => undefined }), { code: OVERRIDE.code.unidentified, name: OVERRIDE.errorName })
    assert.deepEqual(world.list(), [])
  })

  overrideCase(sdk, ID.ep, 'unidentified before invalid', 'the same caller with an invalid definition is refused too, and nothing is listed', async (t) => {
    const world = await overridesWorld(t, sdk)
    const outcome = await world.unidentified({ tool: named })
    assert.ok([OVERRIDE.code.unidentified, OVERRIDE.code.invalid].includes(outcome.code), JSON.stringify(outcome))
    assert.deepEqual(world.list(), [])
  })
})
