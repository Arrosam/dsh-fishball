/**
 * Plugins installed from the owner's folder, on the installed pnpm (offline) and without a child:
 * install, start, folder moved and back, uninstall, and the packages that later take the same name.
 * The owner's folder, its node_modules included, is compared after every step.
 */
import assert from 'node:assert/strict'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { caseTest, eachSdk } from '@dsh-instance/test-helpers/cases'
import { loopbackRegistry, rowOf } from '@dsh-instance/test-helpers/folder-plugin'
import { scopeOf } from '../host/worlds.mjs'
import { MANIFEST } from '../placement/constants.mjs'
import { writeFile } from '../placement/subject.mjs'
import { FOLDER, absent, folderWorld, guard, linkAt, moveAway } from './world.mjs'

const NAMES = [FOLDER.name, FOLDER.scoped]
/** What the plugin is and where: [part, package name, world → its folder's options (default: outside the runtime)]. */
const PLUGINS = [
  ['plain name', FOLDER.name],
  ['scoped name', FOLDER.scoped],
  ['without a command', FOLDER.name, () => ({ manifest: { bin: undefined } })],
  ['inside the Fishball workspace', FOLDER.scoped, (w) => ({ parent: path.join(w.mainHome, ...FOLDER.workspace) })],
]
const versionAt = (slot) => JSON.parse(readFileSync(path.join(slot, MANIFEST), 'utf8')).version

/** The version of `name` that the installed `FOLDER.other` resolves: its own copy, else the profile's. */
const versionForOther = (w, name) => versionAt([path.join(w.slot(FOLDER.other), 'node_modules', name), w.slot(name)].find(existsSync))
/** `FOLDER.other` packed with a dependency on a published copy of `name`. */
const tarballNeeding = async (w, name) => w.tarball(FOLDER.other, { dependencies: { [name]: 'file:' + await w.tarball(name) } })

/** What meets a leftover link of `name`: [part, prepare(w, name) → the step to run, the version then in the slot]. */
const LEFTOVER_STEPS = [
  ['start', async (w) => w.start],
  ['uninstall of another plugin', async (w) => {
    await w.install(await w.tarball(FOLDER.other))
    return () => w.uninstall(FOLDER.other)
  }],
  ['install of the same name', async (w, name) => {
    const tarball = await w.tarball(name)
    return () => w.install(tarball)
  }, FOLDER.published],
  ['install of a package that depends on the name', async (w, name) => {
    const tarball = await tarballNeeding(w, name)
    return () => w.install(tarball)
  }, FOLDER.published],
]

/** Poll the update service until `done(status)`; pnpm runs are processes, so turns alone are not enough. */
async function updatesUntil(plugins, done) {
  for (;;) {
    const status = await plugins.updates()
    if (done(status)) return status
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

eachSdk((sdk) => {
  for (const [part, name, options] of PLUGINS) {
    caseTest(sdk, 'FP-ST-01', part, 'ST install → start → restart → folder moved → folder back → uninstall → restart: it loads whenever its folder is there, every start succeeds, the link goes', async (t) => {
      const w = await folderWorld(t, sdk)
      const folder = w.folder(name, options?.(w))
      const unchanged = guard(folder)
      const starts = async (step, loaded) => assert.equal((await w.start()).includes(rowOf(name)), loaded, step + ': loaded')
      await w.install(folder)
      unchanged('install')
      const link = linkAt(w.slot(name))
      for (const step of ['start', 'restart']) { await starts(step, true); unchanged(step) }
      const back = moveAway(folder)
      await starts('folder moved', false)
      assert.equal(linkAt(w.slot(name)), link, 'the link of an installed plugin stays')
      assert.equal(await w.listed(name), true, 'the plugin can still be managed')
      back()
      await starts('folder back', true)
      unchanged('folder back')
      await w.uninstall(name)
      assert.ok(absent(w.slot(name)), 'the leftover link is gone')
      for (const step of ['start after uninstall', 'restart after uninstall']) await starts(step, false)
      unchanged('uninstall')
    })
  }

  for (const name of NAMES) for (const enabled of [true, false]) {
    caseTest(sdk, 'FP-DT-01', name + (enabled ? ' enabled' : ' disabled'), 'DT folder moved away while installed → start → uninstall in the tab → start; the folder keeps every file', async (t) => {
      const w = await folderWorld(t, sdk)
      const folder = w.folder(name)
      const unchanged = guard(folder)
      await w.install(folder)
      if (!enabled) assert.equal((await w.plugins.setEnabled(name, false)).ok, true)
      const back = moveAway(folder)
      await w.start()
      await w.uninstall(name)
      assert.ok(absent(w.slot(name)), 'the dangling link is gone')
      assert.equal(Object.hasOwn(w.manifest().dependencies, name), false)
      await w.start()
      back()
      unchanged('uninstall while moved')
    })
  }

  for (const name of NAMES) {
    caseTest(sdk, 'FP-ST-02', name, 'ST install the folder → uninstall → install a tarball of the same name: a real copy, and the folder keeps every file', async (t) => {
      const w = await folderWorld(t, sdk)
      const folder = w.folder(name)
      const unchanged = guard(folder)
      await w.install(folder)
      await w.uninstall(name)
      await w.install(await w.tarball(name))
      unchanged('tarball installed')
      assert.equal(versionAt(w.slot(name)), FOLDER.published)
      assert.ok(lstatSync(w.slot(name)).isDirectory(), 'a real copy')
      assert.ok((await w.start()).includes(rowOf(name)))
    })
  }

  for (const name of NAMES) {
    caseTest(sdk, 'FP-ST-03', name, 'ST folder plugin and another package that needs a published copy of its name → uninstall the folder plugin: the folder keeps every file, the other package its dependency', async (t) => {
      const w = await folderWorld(t, sdk)
      const folder = w.folder(name)
      const unchanged = guard(folder)
      await w.install(folder)
      await w.install(await tarballNeeding(w, name))
      unchanged('other package installed')
      assert.equal(versionForOther(w, name), FOLDER.published, 'precondition: the other package has its dependency')
      await w.uninstall(name)
      unchanged('uninstall')
      assert.equal(linkAt(w.slot(name)), undefined, 'the link is gone')
      assert.equal(versionForOther(w, name), FOLDER.published)
      assert.ok((await w.start()).includes(rowOf(FOLDER.other)))
      unchanged('start')
    })

    caseTest(sdk, 'FP-ST-04', name, 'pnpm remove fails → remove-failed; the link, its target, the declaration and the bundle entry stay', async (t) => {
      const w = await folderWorld(t, sdk)
      const folder = w.folder(name)
      const unchanged = guard(folder)
      await w.install(folder)
      // A dependency pnpm cannot resolve makes every run in this profile fail.
      const manifest = w.manifest()
      manifest.dependencies[FOLDER.copy] = 'file:./' + FOLDER.copy + '.tgz'
      writeFile(path.join(path.dirname(w.modules), MANIFEST), manifest)
      const link = linkAt(w.slot(name))
      assert.deepEqual(await w.plugins.uninstall(name), { ok: false, code: 'remove-failed' })
      assert.equal(linkAt(w.slot(name)), link)
      assert.ok(link)
      assert.deepEqual(w.manifest(), manifest)
      unchanged('failed uninstall')
    })
  }

  for (const name of NAMES) for (const moved of [false, true]) for (const [part, prepare, version] of LEFTOVER_STEPS) {
    caseTest(sdk, 'FP-DT-02', [name, moved ? 'dangling' : 'folder present', part].join(', '), 'DT a link an earlier uninstall left × the next step: the link goes, never the folder behind it', async (t) => {
      const w = await folderWorld(t, sdk)
      const folder = w.folder(name)
      const unchanged = guard(folder)
      const step = await prepare(w, name)
      w.plant(folder, name)
      const back = moved ? moveAway(folder) : () => {}
      await step()
      back()
      unchanged(part)
      assert.equal(linkAt(w.slot(name)), undefined, 'the leftover link is gone')
      if (version) assert.equal(versionAt(w.slot(name)), version)
    })
  }

  caseTest(sdk, 'FP-DT-02', 'upgrade', 'an update whose new version depends on the leftover link\'s name leaves the folder behind the link unchanged', async (t) => {
    // The two packages are packed before the world that installs them: its registry must exist first.
    const sources = await folderWorld(t, sdk)
    const publish = async (name, version, dependencies = {}) => ({
      manifest: { name, version, dependencies, dsh: { bundle: { patch: './' + FOLDER.patch } } }, tarball: await sources.tarball(name, { version, dependencies }),
    })
    const registry = await loopbackRegistry([
      await publish(FOLDER.name, FOLDER.published),
      await publish(FOLDER.other, FOLDER.version),
      await publish(FOLDER.other, FOLDER.published, { [FOLDER.name]: FOLDER.published }),
    ])
    scopeOf(t).defer(registry.close)
    const w = await folderWorld(t, sdk, { registry: registry.url })
    await w.install(FOLDER.other + '@' + FOLDER.version)
    const folder = w.folder(FOLDER.name)
    const unchanged = guard(folder)
    w.plant(folder, FOLDER.name)
    await w.plugins.check()
    const checked = await updatesUntil(w.plugins, ({ checking }) => !checking)
    assert.equal(checked.rows[FOLDER.other]?.target, FOLDER.published, JSON.stringify(checked))
    assert.equal((await w.plugins.update({ names: [FOLDER.other] })).ok, true)
    const { job } = await updatesUntil(w.plugins, (status) => status.job?.running === false)
    unchanged('upgrade')
    assert.equal(versionAt(w.slot(FOLDER.other)), FOLDER.published, JSON.stringify(job))
  })

  caseTest(sdk, 'FP-EP-01', 'other operations', 'installing and uninstalling another plugin leaves an installed folder plugin linked, loaded and unchanged', async (t) => {
    const w = await folderWorld(t, sdk)
    const folder = w.folder(FOLDER.name)
    const unchanged = guard(folder)
    await w.install(folder)
    const link = linkAt(w.slot(FOLDER.name))
    for (const [step, run] of [['install', async () => w.install(await w.tarball(FOLDER.other))], ['uninstall', () => w.uninstall(FOLDER.other)]]) {
      await run()
      assert.equal(linkAt(w.slot(FOLDER.name)), link, step)
      unchanged(step)
    }
    assert.ok((await w.start()).includes(rowOf(FOLDER.name)))
  })
})
