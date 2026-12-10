/**
 * Registering a shadow (host-services/overrides.d.ts v2; ARCH §2.2, §2.5, §2.6): the service's face, the name rule
 * and the refusal classes. Techniques: Equivalence Partitioning (one test per name class and per refusal class,
 * each K1 core name accepted), State Transition (dispose, connector unload).
 * Common refusal oracle: a refused registration throws a ToolContributionError with its code and changes neither
 * tools/list nor the owner view.
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, K1, K2, SHADOWING } from './constants.mjs'
import { assertAccepted, assertExposed, shadowCase, shadowWorld, withShadows } from './world.mjs'

const ID = Object.freeze({ api: 'OVR-API', name: 'OVR-NAME-EP', ref: 'OVR-REF-EP', st: 'OVR-REG-ST' })
const { REGISTER_REFUSAL } = K2
const { named, start, pair } = FIXTURE.tool

/** `c` registering `def` is refused `code`, and tools/list and the owner view stay as they were. */
async function assertRefused(world, c, def, code) {
  const before = { list: JSON.stringify(await world.toolsList()), rows: JSON.stringify(world.rows()) }
  assert.deepEqual(c.shadow(def), { code }, 'register(' + JSON.stringify(def.name) + ')')
  assert.equal(JSON.stringify(await world.toolsList()), before.list, 'a refused registration changed tools/list')
  assert.equal(JSON.stringify(world.rows()), before.rows, 'a refused registration changed the owner view')
}
/** A world with one plugin that registers nothing by itself. */
async function idle(t, sdk) {
  const world = await shadowWorld(t, sdk)
  return { world, c: await world.add(FIXTURE.pkg.alpha) }
}

forEachVersion((sdk) => {
  shadowCase(sdk, ID.api, 'members', `dshConnectorToolOverrides has apiVersion ${SHADOWING.apiVersion} and exactly the members ${SHADOWING.members.join(', ')}`, async (t) => {
    const { c } = await idle(t, sdk)
    assert.equal(c.shadowSvc.apiVersion, SHADOWING.apiVersion)
    assert.deepEqual(Object.keys(c.shadowSvc).sort(), SHADOWING.members)
    assert.equal(typeof c.shadowSvc.register, 'function')
  })

  shadowCase(sdk, ID.name, 'each core name', `every K1 core tool but ${K1.PAIR_ONLY.tools.join(', ')} is accepted and listed in its own slot, naming the plugin`, async (t) => {
    const { world, cs: [c] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, SHADOWING.names])
    assert.equal(c.shadows.length, SHADOWING.names.length)
    const list = await world.toolsList()
    assert.deepEqual(list.map((tool) => tool.name), K1.TOOLS.map((tool) => tool.name), 'the order or the set of tools/list changed')
    for (const name of SHADOWING.names) {
      assert.deepEqual(list.find((tool) => tool.name === name)._meta?.[K2.CONTRIBUTOR_META_KEY], { plugin: c.pkg, version: FIXTURE.version }, name)
    }
  })

  for (const [part, name] of [['pair', pair], ['bare name not in K1', FIXTURE.bareName], ['namespaced name', FIXTURE.namespacedName]]) {
    shadowCase(sdk, ID.name, part, `register(${JSON.stringify(name)}) → tool-invalid`, async (t) => {
      const { world, c } = await idle(t, sdk)
      await assertRefused(world, c, c.definition(name), REGISTER_REFUSAL.toolInvalid)
    })
  }

  shadowCase(sdk, ID.name, 'own public name', 'register("<its namespace>.session_start") → tool-invalid (a shadow is never reachable under a namespaced name)', async (t) => {
    const { world, c } = await idle(t, sdk)
    await assertRefused(world, c, c.definition(c.namespace + K2.NAMESPACE.separator + start), REGISTER_REFUSAL.toolInvalid)
  })

  for (const [part, extra] of [
    ['no description', { description: undefined }],
    ['no execute', { execute: undefined }],
    ['declares a connector code', { codes: [K2.CALL_CODE.contributorFailed] }],
    ['outputSchema declares ok', { outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } } } }],
    ['inputSchema not an object root', { inputSchema: { type: 'array' } }],
  ]) {
    shadowCase(sdk, ID.ref, 'invalid definition: ' + part, `a shadow of ${named} whose definition K2's defineTool refuses (${part}) → tool-invalid`, async (t) => {
      const { world, c } = await idle(t, sdk)
      await assertRefused(world, c, c.definition(named, extra), REGISTER_REFUSAL.toolInvalid)
    })
  }

  shadowCase(sdk, ID.ref, 'tool-exists', 'the same package registers the same name twice → tool-exists; another name, and another package on the same name, are accepted', async (t) => {
    const { world, cs: [a] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    await assertRefused(world, a, a.definition(named), REGISTER_REFUSAL.toolExists)
    await assertExposed(world, named, a)
    assertAccepted({ results: { shadows: [a.shadow(a.definition(start))], tools: [] } })
    const b = await world.add(FIXTURE.pkg.beta, { shadows: (c) => [c.definition(named)] })
    assertAccepted(b)
  })

  shadowCase(sdk, ID.ref, 'contributor-unidentified', 'register from a context with no loader entry → contributor-unidentified; nothing exposed', async (t) => {
    const world = await shadowWorld(t, sdk)
    const outcome = await world.unidentified({ name: named, description: FIXTURE.description, inputSchema: FIXTURE.inputSchema, async execute() { return { ok: true, data: {} } } })
    assert.deepEqual(outcome, { code: REGISTER_REFUSAL.contributorUnidentified })
    assert.deepEqual(world.rows(), [])
    await assertExposed(world, named, null)
  })

  shadowCase(sdk, ID.ref, 'namespace-reserved', `a package whose namespace is reserved (${FIXTURE.pkg.reserved}) → namespace-reserved`, async (t) => {
    const world = await shadowWorld(t, sdk)
    const c = await world.add(FIXTURE.pkg.reserved, { shadows: (x) => [x.definition(named)] })
    assert.deepEqual(c.shadows, [{ code: REGISTER_REFUSAL.namespaceReserved }])
    assert.deepEqual(world.rows(), [])
  })

  shadowCase(sdk, ID.st, 'dispose', 'registered → dispose → the built-in is exposed again; a second dispose does nothing; register again → exposed', async (t) => {
    const { world, cs: [c] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    const [{ dispose }] = c.shadows
    dispose()
    await assertExposed(world, named, null, undefined, 'disposed')
    assert.doesNotThrow(dispose)
    assertAccepted({ results: { shadows: [c.shadow(c.definition(named))], tools: [] } })
    await assertExposed(world, named, c, undefined, 'registered again')
  })

  shadowCase(sdk, ID.st, 'connector unloaded', 'connector unloaded → a saved handle\'s register → registry-closed; the plugin\'s sub-scope ends with the service', async (t) => {
    const { world, cs: [c] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    const svc = c.shadowSvc
    await world.disableConnector()
    assert.equal(c.live, false, 'the optional sub-scope is still active without the service')
    assert.deepEqual(c.shadow(c.definition(start), svc), { code: REGISTER_REFUSAL.registryClosed })
  })
})
