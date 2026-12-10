/**
 * Which tool of a name is exposed (the owner's spec 2026-12-10; ARCH §2.3, §2.7, §3.1, §3.2): tools/list, tools/call
 * routing, last-registered-wins, the fallback when the exposed one leaves, notifications/tools/list_changed and the
 * owner view (settings state `overrides`). Techniques: Decision Table ({core, contributed, unknown} × {full-power,
 * pair-only} × {shadow exposed, none}), State Transition (one test per transition row), Equivalence Partitioning
 * (the owner view's shapes).
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, K1, K2, QUARANTINING_FAILURES, SHADOWING } from './constants.mjs'
import { BUILT_IN, SCOPE, assertExposed, groupOf, servedBy, shadowCase, shadowWorld, withShadows } from './world.mjs'

const ID = Object.freeze({ list: 'OVR-LIST-EP', dt: 'OVR-CALL-DT', last: 'OVR-LAST-UC', st: 'OVR-EXPOSE-ST', view: 'OVR-VIEW-EP' })
const { named, start } = FIXTURE.tool
const { active, shadowed, quarantined } = SHADOWING.state
const ARGS = Object.freeze({ name: FIXTURE.name })
const throwing = () => { throw new Error(FIXTURE.marker) }

/** Fails `c`'s shadow of `name` until its activation is quarantined; each failure answers contributor-failed. */
async function quarantine(world, c, name = named) {
  c.behaviour[name] = throwing
  for (let i = 0; i < QUARANTINING_FAILURES; i++) assert.equal((await world.answer(name, ARGS)).code, K2.CALL_CODE.contributorFailed, 'failure ' + (i + 1))
}
/**
 * `step` changes what is exposed: a list_changed follows, and `name` is then served by `expected` (null: the
 * built-in; a function: the contributor it answers once the step ran).
 */
async function transition(world, step, expected, name = named) {
  const before = world.listChanges
  await step()
  assert.ok(await world.listChangedSince(before), 'no notifications/tools/list_changed')
  await assertExposed(world, name, typeof expected === 'function' ? expected() : expected)
}
/** Alpha then beta shadow set_name: beta exposed. */
const twoPlugins = (t, sdk) => withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]], [FIXTURE.pkg.beta, [named]])

forEachVersion((sdk) => {
  // ---- tools/list ----
  shadowCase(sdk, ID.list, 'no shadow', 'a full-power caller lists K1\'s core tools as frozen, in TOOLS order', async (t) => {
    const world = await shadowWorld(t, sdk)
    assert.deepEqual(await world.toolsList(), [...K1.TOOLS])
  })

  shadowCase(sdk, ID.list, 'shadow in the slot', 'the exposed shadow takes the built-in\'s slot: same order, its own description, _meta naming the plugin and version; every other core tool unchanged; K2 tools after the core tools', async (t) => {
    const world = await shadowWorld(t, sdk)
    const c = await world.add(FIXTURE.pkg.alpha, { shadows: (x) => [x.definition(named)], tools: (x) => [x.definition(FIXTURE.local)] })
    const list = await world.toolsList()
    assert.deepEqual(list.map((tool) => tool.name), [...K1.TOOLS.map((tool) => tool.name), c.publicName()])
    const slot = list.find((tool) => tool.name === named)
    assert.equal(slot.description, FIXTURE.description)
    assert.deepEqual(slot._meta[K2.CONTRIBUTOR_META_KEY], { plugin: c.pkg, version: FIXTURE.version })
    for (const tool of K1.TOOLS.filter((x) => x.name !== named)) assert.deepEqual(list.find((x) => x.name === tool.name), tool, tool.name)
  })

  shadowCase(sdk, ID.list, 'pair-only', 'a pair-only caller lists exactly K1\'s pair-only tools, whatever is shadowed', async (t) => {
    const { world } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, SHADOWING.names])
    assert.deepEqual(await world.toolsList(SCOPE.pair), K1.TOOLS.filter((tool) => K1.PAIR_ONLY.tools.includes(tool.name)))
  })

  // ---- tools/call decision table ----
  const SERVED = Object.freeze({ shadow: 'shadow', builtIn: 'built-in', k2: 'contributed tool', unknown: 'unknown tool' })
  const nameOf = { core: () => named, contributed: (c) => c.publicName(), unknown: () => FIXTURE.bareName }
  for (const [kind, scope, shadow, served] of [
    ['core', SCOPE.full, true, SERVED.shadow],
    ['core', SCOPE.full, false, SERVED.builtIn],
    ['core', SCOPE.pair, true, SERVED.unknown],
    ['core', SCOPE.pair, false, SERVED.unknown],
    ['contributed', SCOPE.full, true, SERVED.k2],
    ['contributed', SCOPE.full, false, SERVED.k2],
    ['contributed', SCOPE.pair, true, SERVED.unknown],
    ['contributed', SCOPE.pair, false, SERVED.unknown],
    ['unknown', SCOPE.full, true, SERVED.unknown],
    ['unknown', SCOPE.full, false, SERVED.unknown],
    ['unknown', SCOPE.pair, true, SERVED.unknown],
    ['unknown', SCOPE.pair, false, SERVED.unknown],
  ]) {
    shadowCase(sdk, ID.dt, [kind, scope, shadow ? 'shadow' : 'none'].join(' × '), `a ${kind} name called by a ${scope} caller with ${shadow ? 'a shadow of ' + named + ' exposed' : 'no shadow'} → ${served}`, async (t) => {
      const world = await shadowWorld(t, sdk)
      const c = await world.add(FIXTURE.pkg.alpha, { shadows: (x) => (shadow ? [x.definition(named)] : []), tools: (x) => [x.definition(FIXTURE.local)] })
      const reply = await world.reply(nameOf[kind](c), ARGS, { scope })
      const executed = c.calls.map((call) => call.name)
      if (served === SERVED.unknown) {
        assert.deepEqual(reply, { unknown: true })
        assert.deepEqual([executed, world.ports.setNames.length], [[], 0], 'something ran')
      } else if (served === SERVED.builtIn) {
        assert.deepEqual(reply.result.structuredContent, { ok: true, name: FIXTURE.name })
        assert.deepEqual([executed, world.ports.setNames.length], [[], 1])
      } else {
        assert.deepEqual(reply.result.structuredContent, servedBy(c))
        assert.deepEqual([executed, world.ports.setNames.length], [[served === SERVED.shadow ? named : FIXTURE.local], 0])
      }
    })
  }

  // ---- last registered wins ----
  shadowCase(sdk, ID.last, 'two packages', 'alpha then beta shadow set_name → only beta is exposed (listed and called); alpha and the built-in are not', async (t) => {
    const { world, cs: [a, b] } = await twoPlugins(t, sdk)
    await assertExposed(world, named, b)
    assert.deepEqual(a.callsOf(named), [])
    assert.equal(world.ports.setNames.length, 0)
    assert.equal((await world.names()).filter((name) => name === named).length, 1, 'the name is listed more than once')
  })

  shadowCase(sdk, ID.last, 'per name', 'alpha shadows set_name and session_start, then beta session_start → set_name is alpha\'s, session_start beta\'s', async (t) => {
    const { world, cs: [a, b] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named, start]], [FIXTURE.pkg.beta, [start]])
    await assertExposed(world, named, a)
    await assertExposed(world, start, b)
  })

  // ---- state transitions, each with its list_changed ----
  shadowCase(sdk, ID.st, 'register', 'none → a plugin registers → its shadow is exposed', async (t) => {
    const world = await shadowWorld(t, sdk)
    await assertExposed(world, named, null)
    let c
    await transition(world, async () => { c = await world.add(FIXTURE.pkg.alpha, { shadows: (x) => [x.definition(named)] }) }, () => c)
  })

  shadowCase(sdk, ID.st, 'second package', 'alpha exposed → beta registers → beta exposed', async (t) => {
    const { world, cs: [a] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    await assertExposed(world, named, a)
    let b
    await transition(world, async () => { b = await world.add(FIXTURE.pkg.beta, { shadows: (x) => [x.definition(named)] }) }, () => b)
  })

  shadowCase(sdk, ID.st, 'dispose newest', 'beta exposed over alpha → beta disposed → alpha exposed again → alpha disposed → the built-in', async (t) => {
    const { world, cs: [a, b] } = await twoPlugins(t, sdk)
    await transition(world, () => b.shadows[0].dispose(), a)
    await transition(world, () => a.shadows[0].dispose(), null)
    assert.deepEqual(world.rows(), [], 'the group stayed after its last shadow left')
  })

  shadowCase(sdk, ID.st, 'reload', 'beta exposed over alpha → alpha reloaded (re-registers, so it is the newest) → alpha exposed', async (t) => {
    const { world, cs: [a] } = await twoPlugins(t, sdk)
    await transition(world, () => world.restart(a), a)
    assert.ok(a.activations >= 2, 'alpha did not activate again')
  })

  shadowCase(sdk, ID.st, 'disable / enable', 'beta exposed → beta disabled → alpha exposed → beta enabled (re-registers) → beta exposed', async (t) => {
    const { world, cs: [a, b] } = await twoPlugins(t, sdk)
    await transition(world, () => world.disable(b), a)
    await transition(world, () => world.enable(b), b)
  })

  shadowCase(sdk, ID.st, 'uninstall', 'alpha alone exposed → alpha removed → the built-in', async (t) => {
    const { world, cs: [a] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    await transition(world, () => world.uninstall(a), null)
  })

  shadowCase(sdk, ID.st, 'quarantine', `beta exposed → beta fails ${QUARANTINING_FAILURES} calls (quarantined) → alpha exposed; the owner view shows beta quarantined`, async (t) => {
    const { world, cs: [a, b] } = await twoPlugins(t, sdk)
    await transition(world, () => quarantine(world, b), a)
    assert.deepEqual(groupOf(world, named), [[b.pkg, quarantined], [a.pkg, active], [BUILT_IN, shadowed]])
  })

  shadowCase(sdk, ID.st, 'quarantine, last one', 'alpha alone exposed → quarantined → the built-in is active', async (t) => {
    const { world, cs: [a] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    await transition(world, () => quarantine(world, a), null)
    assert.deepEqual(groupOf(world, named), [[a.pkg, quarantined], [BUILT_IN, active]])
  })

  shadowCase(sdk, ID.st, 'quarantine is the package\'s', 'a quarantined shadow takes its package\'s K2 tools out too (one activation)', async (t) => {
    const world = await shadowWorld(t, sdk)
    const a = await world.add(FIXTURE.pkg.alpha, { shadows: (x) => [x.definition(named)], tools: (x) => [x.definition(FIXTURE.local)] })
    await quarantine(world, a)
    assert.equal((await world.names()).includes(a.publicName()), false, 'the K2 tool is still listed')
  })

  shadowCase(sdk, ID.st, 'connector unloaded', 'alpha exposed → connector unloaded → the old life serves the built-in', async (t) => {
    const { world } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    await world.disableConnector()
    await assertExposed(world, named, null)
  })

  shadowCase(sdk, ID.st, 'connector reloaded', 'alpha exposed → connector reloaded → alpha registers in the new life and is exposed', async (t) => {
    const { world, cs: [a] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    await world.restartConnector()
    assert.equal(world.connectorActivations, 2)
    await assertExposed(world, named, a)
    assert.deepEqual(groupOf(world, named), [[a.pkg, active], [BUILT_IN, shadowed]])
  })

  // ---- the owner view ----
  shadowCase(sdk, ID.view, 'empty', 'no shadow registered → overrides []', async (t) => {
    assert.deepEqual((await shadowWorld(t, sdk)).rows(), [])
  })

  shadowCase(sdk, ID.view, 'shape and order', 'groups in K1 tools/list order (not registration order); rows newest first, the built-in last; a plugin row is exactly {plugin, version, state}, the built-in {builtIn: true, state}; exactly one active per group', async (t) => {
    const order = [named, start].sort((x, y) => K1.TOOL_NAMES.indexOf(y) - K1.TOOL_NAMES.indexOf(x))
    const { world, cs: [a, b] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, order], [FIXTURE.pkg.beta, [start], { version: FIXTURE.newerVersion }])
    const rows = world.rows()
    assert.deepEqual(rows.map((group) => group.tool), [...order].reverse())
    const startGroup = rows.find((group) => group.tool === start)
    assert.deepEqual(startGroup.rows, [
      { plugin: b.pkg, version: FIXTURE.newerVersion, state: active },
      { plugin: a.pkg, version: FIXTURE.version, state: shadowed },
      { builtIn: true, state: shadowed },
    ])
    assert.deepEqual(rows.find((group) => group.tool === named).rows, [{ plugin: a.pkg, version: FIXTURE.version, state: active }, { builtIn: true, state: shadowed }])
    for (const group of rows) assert.equal(group.rows.filter((row) => row.state === active).length, 1, group.tool)
  })
})
