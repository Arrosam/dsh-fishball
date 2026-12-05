/**
 * Owner control (design note "Owner control"; relayed settings seam): `disabledOverrides` lists
 * override ids and is read live, so a switch applies on the next call without re-registering; a
 * disabled override is skipped (its hooks and stages) and a shadowed replacement takes over. The
 * owner view lists every registered override and every disabled id, sorted by tool then namespace.
 * The row's Config gains `disabledOverrides` (volatile, list of strings, default []).
 * Techniques: State Transition (active ↔ disabled; shadowed → active), Decision Table (registered ×
 * disabled → state), Equivalence Partitioning (Config values).
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { fieldsOf } from 'dsh-connector-test-helpers/dsh/settings-schema'
import { pluginEntry, resolveConfig } from '../wire/subject.mjs'
import { FIXTURE, K2, OVERRIDE } from './constants.mjs'
import { afterName, beforeName, overrideCase, overridesWorld, replacing, staging, startArgs, wrapping } from './world.mjs'

const ID = Object.freeze({ st: 'OVR-OWN-ST', dt: 'OVR-OWN-DT', list: 'OVR-OWN-LIST', config: 'OVR-OWN-CONFIG' })
const { named, start, listed: listTool } = FIXTURE.tool
const ARGS = Object.freeze({ name: FIXTURE.name })
const plain = Object.freeze({ ok: true, name: FIXTURE.name })
const SETTING = 'disabledOverrides'
const ghostId = FIXTURE.ghost.namespace + OVERRIDE.idSeparator + FIXTURE.ghost.tool

forEachVersion((sdk) => {
  overrideCase(sdk, ID.st, 'switch off and on', 'active → id disabled (live, no re-registration) → not hooked, listed disabled → id enabled again → hooked, active', async (t) => {
    const world = await overridesWorld(t, sdk)
    const c = await world.add(FIXTURE.pkg.alpha, (contributor) => [wrapping(world, contributor.namespace)])
    const wrapped = { ok: true, name: afterName(beforeName(FIXTURE.name, c.namespace), c.namespace) }
    world.disabledIds = [c.idOf(named)]
    assert.deepEqual(await world.answer(named, ARGS), plain)
    assert.deepEqual(world.trace(), [])
    assert.deepEqual(world.listed(c.idOf(named)), {
      id: c.idOf(named), namespace: c.namespace, plugin: FIXTURE.pkg.alpha, version: FIXTURE.version, tool: named, mode: OVERRIDE.mode.wrap, state: OVERRIDE.state.disabled,
    })
    world.disabledIds = []
    assert.deepEqual(await world.answer(named, ARGS), wrapped)
    assert.equal(world.listed(c.idOf(named)).state, OVERRIDE.state.active)
    assert.equal(c.activations, 1, 'the switch re-registered the plugin')
  })

  overrideCase(sdk, ID.st, 'shadowed takes over', 'two replacements: disable the first → the shadowed one becomes active and answers; enable it again → back to the first', async (t) => {
    const world = await overridesWorld(t, sdk)
    const a = await world.add(FIXTURE.pkg.alpha, (c) => [replacing(world, c.namespace, { next: false })])
    const b = await world.add(FIXTURE.pkg.beta, (c) => [replacing(world, c.namespace, { next: false })])
    world.disabledIds = [a.idOf(named)]
    assert.deepEqual(await world.answer(named, ARGS), { ok: true, name: b.namespace })
    assert.deepEqual([world.listed(a.idOf(named)).state, world.listed(b.idOf(named)).state], [OVERRIDE.state.disabled, OVERRIDE.state.active])
    world.disabledIds = []
    assert.deepEqual(await world.answer(named, ARGS), { ok: true, name: a.namespace })
    assert.deepEqual([world.listed(a.idOf(named)).state, world.listed(b.idOf(named)).state], [OVERRIDE.state.active, OVERRIDE.state.shadowed])
  })

  overrideCase(sdk, ID.st, 'replacement gone', 'two replacements: the first disposed → the shadowed one becomes active', async (t) => {
    const world = await overridesWorld(t, sdk)
    const a = await world.add(FIXTURE.pkg.alpha, (c) => [replacing(world, c.namespace, { next: false })])
    const b = await world.add(FIXTURE.pkg.beta, (c) => [replacing(world, c.namespace, { next: false })])
    a.results[0].dispose()
    assert.deepEqual(await world.answer(named, ARGS), { ok: true, name: b.namespace })
    assert.equal(world.listed(b.idOf(named)).state, OVERRIDE.state.active)
  })

  overrideCase(sdk, ID.dt, 'disabled stage', 'a disabled override\'s afterManaged stage does not run; an enabled one beside it does', async (t) => {
    const world = await overridesWorld(t, sdk)
    const a = await world.add(FIXTURE.pkg.alpha, (c) => [staging(world, c.namespace)])
    const b = await world.add(FIXTURE.pkg.beta, (c) => [staging(world, c.namespace)])
    world.disabledIds = [a.idOf(start)]
    assert.equal((await world.answer(start, startArgs())).ok, true)
    assert.deepEqual(world.trace(), [OVERRIDE.stage.afterManaged + ':' + b.namespace])
  })

  overrideCase(sdk, ID.dt, 'disabled id, nothing registered', 'a disabled id no plugin holds is listed with plugin, version and mode null and state disabled', async (t) => {
    const world = await overridesWorld(t, sdk)
    world.disabledIds = [ghostId]
    assert.deepEqual(world.list(), [{
      id: ghostId, namespace: FIXTURE.ghost.namespace, plugin: null, version: null, tool: FIXTURE.ghost.tool, mode: null, state: OVERRIDE.state.disabled,
    }])
  })

  overrideCase(sdk, ID.dt, 'disabled before it registers', 'an id disabled before its plugin registers: listed once, disabled, with the plugin\'s data; the override never runs', async (t) => {
    const world = await overridesWorld(t, sdk)
    world.disabledIds = [K2.namespaceOf(FIXTURE.pkg.alpha) + OVERRIDE.idSeparator + named]
    const c = await world.add(FIXTURE.pkg.alpha, (contributor) => [wrapping(world, contributor.namespace)])
    const rows = world.list().filter((row) => row.id === c.idOf(named))
    assert.deepEqual(rows.map((row) => [row.state, row.plugin, row.mode]), [[OVERRIDE.state.disabled, FIXTURE.pkg.alpha, OVERRIDE.mode.wrap]])
    assert.deepEqual(await world.answer(named, ARGS), plain)
  })

  overrideCase(sdk, ID.list, 'sorted', 'the owner view lists every row once, sorted by tool, then namespace (code points), with exactly the keys id, namespace, plugin, version, tool, mode, state', async (t) => {
    const world = await overridesWorld(t, sdk)
    world.disabledIds = [ghostId]
    for (const pkg of FIXTURE.pkg.order) await world.add(pkg, (c) => [wrapping(world, c.namespace), { tool: listTool, after: () => undefined }, staging(world, c.namespace)])
    const rows = world.list()
    const key = (row) => [row.tool, row.namespace]
    const sorted = [...rows].sort((x, y) => (x.tool === y.tool ? (x.namespace < y.namespace ? -1 : 1) : (x.tool < y.tool ? -1 : 1)))
    assert.deepEqual(rows.map(key), sorted.map(key))
    assert.equal(rows.length, FIXTURE.pkg.order.length * 3 + 1)
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, 'an id is listed twice')
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), OVERRIDE.listKeys)
  })

  overrideCase(sdk, ID.config, 'default', 'Config: disabledOverrides is a volatile list, [] by default; a list of ids is kept as given', async () => {
    const { Config } = await pluginEntry(sdk)
    const field = fieldsOf(Config)[SETTING]
    assert.ok(field, 'Config has no ' + SETTING)
    assert.equal(field.type, 'array')
    assert.equal(field.meta.volatile, true)
    assert.deepEqual((await resolveConfig(sdk, {}))[SETTING], [])
    assert.deepEqual((await resolveConfig(sdk, { [SETTING]: [ghostId] }))[SETTING], [ghostId])
  })

  overrideCase(sdk, ID.config, 'not strings', 'Config: a disabledOverrides entry that is not a string is refused', async () => {
    // null is left out: Schemastery reads a null list item as absent (its own rule, not this setting's).
    for (const value of [[1], [{}], 'x']) await assert.rejects(resolveConfig(sdk, { [SETTING]: value }), undefined, JSON.stringify(value))
  })
})
