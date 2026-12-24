/** Toggle the child's installed bundle list on the SDK's real plugin manager, without booting a child. */
import assert from 'node:assert/strict'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { gate, turn } from '@dsh-instance/test-helpers/wait'
import { bootOf, childProfile, installAnchor } from '../placement/subject.mjs'
import { PROTECTED } from '../support/constants.mjs'
import { FIXTURE, TOGGLE } from './constants.mjs'
import { load, pluginWorld, scopeOf } from './worlds.mjs'

const DEPENDENCIES = Object.freeze({ [TOGGLE.name]: TOGGLE.version })
const REFUSED_NAMES = Object.freeze([
  ...PROTECTED.map((name) => [name, TOGGLE.protected]),
  ...[TOGGLE.unknownName, FIXTURE.blank, FIXTURE.spaces].map((name) => [name, TOGGLE.unknown]),
])

async function toggle({ plugins, text, warnings }, enabled, applied) {
  const answer = await plugins.setEnabled(TOGGLE.name, enabled)
  assert.deepEqual(answer, { ok: true, name: TOGGLE.name, enabled, applied }, JSON.stringify(warnings))
  const manifest = JSON.parse(text())
  assert.deepEqual(manifest.dependencies, DEPENDENCIES, 'the dependency must stay installed')
  assert.deepEqual(manifest.dsh.profile.bundles, enabled ? [TOGGLE.name] : [])
  const list = await plugins.list()
  assert.equal(list.bundles?.find((b) => b.name === TOGGLE.name)?.enabled, enabled, JSON.stringify(list))
}

eachSdk((sdk) => {
  caseTest(sdk, 'CP-EP-FACTS', 'overlays', "the child's profile facts carry no patch file of the main DSH's launch, and DSH reads the child's patches with them", async (t) => {
    const w = await pluginWorld(t, sdk)
    const { childProfileFacts } = await load(sdk, 'childPlugins')
    const facts = childProfileFacts({ home: w.home, installAnchor: installAnchor(sdk), overlayPaths: [w.home + '/main.patch.yml'] })
    assert.equal(facts.dir, childProfile(w.home))
    assert.deepEqual(facts.overlayPaths, [])
    assert.equal(Object.hasOwn(facts, 'overlays'), false)
    // What DSH's plugin manager reads for its plugin list; the fixture bundle's patch is empty.
    assert.deepEqual((await bootOf(sdk)).readProfilePatches('fbtest', facts), [])
  })

  caseTest(sdk, 'CP-EP-TOGGLE', 'refused names', 'protected and unknown packages are refused in either direction without a write or restart', async (t) => {
    const w = await pluginWorld(t, sdk, { enabled: true })
    const before = w.text()
    for (const [name, code] of REFUSED_NAMES) for (const enabled of [false, true]) {
      assert.deepEqual(await w.plugins.setEnabled(name, enabled), { ok: false, code }, JSON.stringify([name, enabled, w.warnings]))
    }
    assert.equal(w.text(), before)
    assert.equal(w.restarts(), 0)
  })

  caseTest(sdk, 'CP-ST-TOGGLE', 'instance on', 'only changed states restart; the lock stays held until restart settles', async (t) => {
    const held = gate()
    const w = await pluginWorld(t, sdk, { enabled: true, restart: () => held.promise })
    scopeOf(t).defer(() => held.open())
    const before = w.text()
    await toggle(w, true, TOGGLE.nextStart)
    assert.equal(w.text(), before)
    assert.equal(w.restarts(), 0)

    await toggle(w, false, TOGGLE.restarting)
    assert.equal(w.restarts(), 1)
    assert.equal(w.plugins.busy(), true)
    assert.deepEqual(await w.plugins.setEnabled(TOGGLE.name, true), { ok: false, code: TOGGLE.busy })
    held.open()
    await turn() // only the restart promise's settlement handlers remain, no clocks or I/O
    assert.equal(w.plugins.busy(), false)
    await toggle(w, true, TOGGLE.restarting)
    assert.equal(w.restarts(), 2)
  })

  caseTest(sdk, 'CP-ST-TOGGLE', 'instance off', 'disable and re-enable for next start, without a restart or duplicate bundle entries', async (t) => {
    const w = await pluginWorld(t, sdk)
    await toggle(w, false, TOGGLE.nextStart)
    const before = w.text()
    await toggle(w, false, TOGGLE.nextStart)
    assert.equal(w.text(), before)
    await toggle(w, true, TOGGLE.nextStart)
    assert.equal(w.restarts(), 0)
  })
})
