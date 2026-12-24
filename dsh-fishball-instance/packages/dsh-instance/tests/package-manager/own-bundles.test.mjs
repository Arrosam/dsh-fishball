/**
 * Fishball's own bundles on the hosted child's own plugin manager (dsh-fishball DESIGN §28, "Fishball's own
 * bundles are protected on both sides"): the installed SDK's real PluginManager beside the real lifecycle
 * row, in a child the real runtime starts (manager-driver.mjs). Every package is a registry dependency
 * with a newer version, so only the protection refuses an update. No pnpm and so no registry is reached:
 * an ordinary bundle's own changes on a real child are integration/hosted-child child-installs.
 *
 * | Case | Technique | What |
 * |---|---|---|
 * | OB-EP-01 | EP | listed: each CHILD_OWN_BUNDLES name / an ordinary one, and a near miss of a set name |
 * | OB-DT-01 | DT: name class × operation | versions, update, uninstall, switch off, switch on, switch off again |
 * | OB-EP-02 | EP | the process that runs the main DSH: its own PluginManager protects no name of the set |
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { cleanups } from '@dsh-instance/test-helpers/scratch'
import { cordisOf, importSdk } from '@dsh-instance/test-helpers/sdk'
import { EMPTY_BUNDLE, installAnchor, writePackage } from '../placement/subject.mjs'
import { MODULE as SHARED } from '../support/constants.mjs'
import { importInstance } from '../support/instance.mjs'
import { DRIVER, DSH, MANAGED, REFUSED, SUPPLIED } from './constants.mjs'
import { startWorld } from './world.mjs'

const READY = 'ready'
const show = (value) => JSON.stringify(value)
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

/** Declare and select `names` in `profile` as bundles installed from a registry. */
function installFromRegistry(profile, names) {
  const file = path.join(profile, MANAGED.manifest)
  const manifest = readJson(file)
  for (const name of names) {
    const folder = path.join(profile, MANAGED.modules, name)
    fs.rmSync(folder, { recursive: true, force: true })
    writePackage(folder, name, EMPTY_BUNDLE)
    const packed = readJson(path.join(folder, MANAGED.manifest))
    fs.writeFileSync(path.join(folder, MANAGED.manifest), JSON.stringify({ ...packed, version: MANAGED.installed }))
    manifest.dependencies = { ...manifest.dependencies, [name]: MANAGED.installed }
  }
  manifest.dsh.profile.bundles = [...new Set([...manifest.dsh.profile.bundles, ...names])]
  fs.writeFileSync(file, JSON.stringify(manifest))
}

eachSdk((sdk) => {
  /** {own, set}: CHILD_OWN_BUNDLES, and those of it no DSH installation ships. */
  const ownNames = async () => {
    const { CHILD_OWN_BUNDLES, RUNTIME } = await importInstance(sdk, SHARED.constants)
    return { own: CHILD_OWN_BUNDLES, set: CHILD_OWN_BUNDLES.filter((name) => !RUNTIME.profile.bundles.includes(name)) }
  }
  const protectionOf = ({ readOnlyReason, removable, update }) => ({ readOnlyReason, removable, update })
  const ORDINARY = Object.freeze({ readOnlyReason: undefined, removable: true, update: 'registry' })
  const listedAs = (listed, name) => {
    const bundle = listed.find((entry) => entry.name === name)
    assert.ok(bundle, 'not listed: ' + name)
    assert.equal(bundle.enabled, true, name)
    return protectionOf(bundle)
  }
  /** One start of the child: {report: what its plugin manager answered, profile}. SUPPLIED names a pnpm that does not exist. */
  const startedOnce = async (t) => {
    const { set } = await ownNames()
    let profile
    const world = await startWorld(t, sdk, {
      packageManager: SUPPLIED, driver: DRIVER.managerFile,
      beforeSpawn(dir) { profile = dir; installFromRegistry(dir, [...set, ...MANAGED.others]) },
    })
    assert.equal((await world.runtime.start()).state, READY)
    await world.runtime.stop()
    return { report: world.report(), profile }
  }

  caseTest(sdk, 'OB-EP-01', 'listed', 'each own bundle is management-required, not removable, without an update; an ordinary one and a near miss of a set name are not', async (t) => {
    const { own } = await ownNames()
    const { report: { listed } } = await startedOnce(t)
    assert.ok(own.includes(MANAGED.core))
    for (const name of MANAGED.others) assert.deepEqual(listedAs(listed, name), ORDINARY, name)
    for (const name of own) assert.deepEqual(listedAs(listed, name), { readOnlyReason: REFUSED.reason, removable: false, update: undefined }, name)
  })

  caseTest(sdk, 'OB-DT-01', 'own bundles', 'no versions, no update, no uninstall, not switched off, the profile unchanged by each; switched on from off, then protected again', async (t) => {
    const { report: { names } } = await startedOnce(t)
    for (const name of MANAGED.protectedAsked) {
      const { versions, update, remove, off, on, selected, offAgain } = names[name]
      assert.deepEqual([versions.answer.status, versions.answer.problem], [REFUSED.refused, REFUSED.notUpdatable], name + ': ' + show(versions))
      assert.match(versions.answer.reason, REFUSED.update, name)
      assert.equal(update.answer.result.application, REFUSED.failed, name + ': ' + show(update))
      assert.match(update.answer.result.error.diagnostic, REFUSED.update, name)
      assert.deepEqual([remove.answer.application, remove.answer.error?.code], [REFUSED.failed, REFUSED.notRemovable], name + ': ' + show(remove))
      for (const refusal of [off, offAgain]) assert.deepEqual([refusal.answer.application, refusal.answer.error?.code], [REFUSED.failed, REFUSED.reason], name + ': ' + show(refusal))
      for (const { answer, unchanged } of [versions, update, remove, off, offAgain]) assert.equal(unchanged, true, name + ' changed the profile: ' + show(answer))
      assert.deepEqual([on.answer.changed, on.answer.error, selected], [true, undefined, true], name + ': ' + show(on))
    }
  })
  caseTest(sdk, 'OB-DT-01', 'other bundles', 'an ordinary bundle and a near miss of a set name are switched off, on and off again, and no operation is refused for the protection', async (t) => {
    const { report: { names } } = await startedOnce(t)
    for (const name of MANAGED.others) {
      const { versions, update, remove, on, selected, offAgain } = names[name]
      assert.notEqual(versions.answer.problem, REFUSED.notUpdatable, name + ': ' + show(versions))
      for (const { answer } of [update, remove]) assert.equal([REFUSED.reason, REFUSED.notRemovable].includes(answer.error?.code) || REFUSED.update.test(show(answer)), false, name + ': ' + show(answer))
      assert.deepEqual([on.answer.changed, selected], [true, true], name + ': ' + show(on))
      assert.deepEqual([offAgain.answer.changed, offAgain.answer.error], [true, undefined], name + ': ' + show(offAgain))
    }
  })

  caseTest(sdk, 'OB-EP-02', 'main process', 'after a child start, a plugin manager of the main DSH\'s own process protects no name of the set', async (t) => {
    const { set } = await ownNames()
    const { profile } = await startedOnce(t)
    // The driver's operations change what is selected.
    installFromRegistry(profile, set)
    const [Context, { PluginManager }] = [await cordisOf(sdk), await importSdk(sdk, DSH.manager)]
    const ctx = new Context()
    cleanups(t).defer(() => ctx.fiber.dispose())
    ctx.provide('loader', { config: [], entries: () => [], list: () => [] })
    ctx.provide('profileContext', { name: MANAGED.profileName, home: profile, cwd: profile, dir: profile, patchPath: path.join(profile, MANAGED.patch), installAnchor: installAnchor(sdk), startedBundles: [], overlayPaths: [], telemetryDisabledEnv: '1' })
    await ctx.plugin(PluginManager, PluginManager.Config({}))
    const listed = await ctx.pluginManager.listBundles()
    for (const name of set) assert.deepEqual(listedAs(listed, name), ORDINARY, name)
  })
})
