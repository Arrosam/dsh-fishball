/**
 * Plugins installed, updated and uninstalled from a real hosted child's OWN Plugins page (dsh-fishball
 * DESIGN §28, 2026-12-25): its plugin manager's remotes, called as the page calls them
 * (support/child-page.mjs), with the installed pnpm. The main DSH installs for Fishball before and after,
 * so both sides share one node_modules and one store. The registry is a loopback one that only the
 * owner's .npmrc, in the main DSH's HOME, names: nothing reaches the child from the environment.
 *
 * One host; the rows run in order and build on each other.
 *
 * | Case | Technique | What |
 * |---|---|---|
 * | CI-UC-01 | UC | the child runs the main's pnpm: its launch file names the main's HOME; the child's own stays private |
 * | CI-ST-01 main first | ST | the main installs for Fishball → restart → used |
 * | CI-DT-01 tarball / registry / folder | EP over the source kind | the child installs it → runs at once in the same launch, declared and selected |
 * | CI-DT-01 update | ST | the registry package updated to its newer version → that version runs at once |
 * | CI-ST-01 restart | ST | everything the child installed runs after a child restart |
 * | CI-DT-02 tarball / registry / folder | EP | the child uninstalls it → stops at once, no dependency or bundle; an owner's folder is unchanged |
 * | CI-DT-03 tarball / registry | EP | its package is gone from node_modules, before any restart |
 * | CI-ST-01 main after | ST | the main uninstalls and installs again after the child's runs; the folder plugin's link is gone |
 * | CI-ST-02 core | ST | fishball-core uninstalled in the child → next start declares it, off → enabled → served, also after a restart |
 *
 * DSH's own uninstall leaves the symlink of a folder plugin (`pnpm remove` with DSH's `nodeLinker: hoisted`);
 * the child's next start removes it (CI-ST-01 main after).
 *
 * A checkout places the Fishball set as file: copies, which pnpm copies again at each run, so a change may
 * report `restart-required` / `unmanaged-plugin` for those although the plugin itself applied (a packed
 * release reports `applied`). Both are accepted; that the plugin runs is asserted on its own.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { eachSdk } from '@dsh-instance/test-helpers/cases'
import { FOLDER_PLUGIN as PLUGIN, loopbackRegistry, packFolder, treeState, writeDependency } from '@dsh-instance/test-helpers/folder-plugin'
import { modeOf, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { childPage, writePlugin } from '../support/child-page.mjs'
import { APPLIED, CHILD, ROUTE, SET, STATE, graphIds, hostedWorld, perSdk, readJson, show } from '../support/hosted-child.mjs'

const NAME = Object.freeze({ main: 'fbtest-from-main', tarball: 'fbtest-tarball', registry: '@fbtest/registry', folder: 'fbtest-folder' })
const FILE = Object.freeze({ npmrc: '.npmrc', packageManager: 'package-manager.json', mode: 0o600 })
const APPLICATION = Object.freeze({ applied: 'applied', restart: 'restart-required', copies: 'unmanaged-plugin' })
const { version: V1, published: V2 } = PLUGIN
const answerOf = (version = V1) => ({ revision: version, version, dependency: PLUGIN.dependency.word })

eachSdk((sdk) => {
  const env = {}
  const w = hostedWorld('hc-installs', { env })
  const cleanup = []
  let registry
  let ownerHome
  let folder
  let tarball
  const world = {
    evidence: w.evidence,
    async close() {
      try { await Promise.all([w.close(), registry?.close()]) } finally { for (const remove of cleanup.splice(0)) await remove() }
    },
  }
  /** The owner's home, their folder plugin and tarball, and the registry only their .npmrc names. */
  async function prepare() {
    const root = tempRoot({ defer: (remove) => cleanup.push(remove) })
    const pack = async (source) => ({ manifest: readJson(path.join(source, CHILD.manifest)), tarball: await packFolder(source, path.join(root, 'packed')) })
    const source = (name, version = V1) => writePlugin(path.join(root, 'sources', name, version), name, { version, revision: version, installed: false })
    const dependency = path.join(root, 'sources', PLUGIN.dependency.name)
    writeDependency(dependency)
    registry = await loopbackRegistry(await Promise.all([dependency, source(NAME.main), source(NAME.registry), source(NAME.registry, V2)].map(pack)))
    tarball = (await pack(source(NAME.tarball))).tarball
    folder = writePlugin(path.join(root, 'owner folder'), NAME.folder, { revision: V1 })
    ownerHome = path.join(root, 'owner home')
    fs.mkdirSync(ownerHome)
    fs.writeFileSync(path.join(ownerHome, FILE.npmrc), 'registry=' + registry.url + '\n')
    // The runner's npm_config_userconfig would hide the .npmrc of HOME: this host gets none.
    Object.assign(env, { HOME: ownerHome, npm_config_userconfig: undefined })
  }

  perSdk(sdk, 'child installs', world, (row) => {
    const r = (id, part, title, fn) => row(id, part, title, async () => {
      if (!registry) await prepare()
      const status = await w.start(sdk)
      assert.equal(status?.state, STATE.ready, 'precondition: ' + show(status))
      await fn(await childPage(w.host))
    })
    const child = () => w.child
    const linkOf = (name) => fs.lstatSync(child().copy(name, CHILD.nodeModules), { throwIfNoEntry: false })
    const applied = (result, what) => {
      const copies = result.application === APPLICATION.restart && result.restartReason === APPLICATION.copies
      assert.ok(result.application === APPLICATION.applied || copies, what + ': ' + show(result))
    }
    const declared = (name) => ({ dependency: Object.hasOwn(child().deps(), name), bundle: child().bundles().includes(name), present: linkOf(name) !== undefined })
    const PRESENT = Object.freeze({ dependency: true, bundle: true, present: true })
    const GONE = Object.freeze({ dependency: false, bundle: false, present: false })
    /** One change on the child's page: no restart of the child, and an outcome its page would show as done. */
    const change = async (page, what, method, args, read = (value) => value) => {
      const launches = child().launchDirs()
      const result = read(await page.call(method, args))
      applied(result, what)
      assert.equal(result.changed, true, what + ': ' + show(result))
      assert.deepEqual(child().launchDirs(), launches, what + ': the child restarted')
    }
    /** One change by the main DSH, which restarts the child. */
    const mainChange = async (route, body) => {
      const launches = child().launchDirs()
      const { json } = await w.host.post(route, body)
      assert.equal(json?.ok, true, show(json))
      assert.equal(json.applied, APPLIED.restarting, show(json))
      await w.readyAgain(launches, { failOnFailed: true })
      return childPage(w.host)
    }
    const restartChild = async () => {
      const launches = child().launchDirs()
      const { json } = await w.host.post(ROUTE.restart, {})
      assert.equal(json?.state, STATE.ready, show(json))
      await w.readyAgain(launches, { failOnFailed: true })
      return childPage(w.host)
    }
    const mainInstall = () => mainChange(ROUTE.install, { spec: NAME.main, requestId: 'fbtest-main-install' })

    r('CI-UC-01', 'handover', 'the launch folder holds the main DSH\'s pnpm invocation, private: the main\'s HOME, and nothing secret-named', async () => {
      const [launch] = child().launchDirs()
      const file = path.join(w.home, ...CHILD.launches, launch, FILE.packageManager)
      assert.equal(modeOf(file), FILE.mode)
      const { env: given } = readJson(file)
      assert.equal(given.HOME, ownerHome)
      assert.deepEqual(Object.keys(given).filter((name) => given[name] !== null && /KEY|PASSWORD|SECRET|TOKEN|^DSH_/i.test(name)), [])
    })
    r('CI-ST-01', 'main first', 'the main DSH installs for Fishball from the owner\'s registry → the child restarts and runs it', async () => {
      const page = await mainInstall()
      assert.deepEqual(await page.answer(NAME.main), answerOf())
    })

    // Every install below links into the node_modules the main DSH's pnpm has just written.
    for (const [part, name, spec] of [
      ['tarball', NAME.tarball, () => tarball],
      ['registry', NAME.registry, () => NAME.registry + '@' + V1],
      ['folder', NAME.folder, () => folder],
    ]) {
      r('CI-DT-01', part, 'the child installs it on its own page → declared, selected and running at once, in the same launch', async (page) => {
        const before = treeState(folder)
        await change(page, part, 'installBundle', { spec: spec() })
        assert.deepEqual(declared(name), PRESENT)
        assert.deepEqual(await page.answer(name), answerOf())
        assert.deepEqual(treeState(folder), before, 'the owner\'s folder changed')
      })
    }
    r('CI-DT-01', 'update', 'the child updates the registry package to its newer version → the new version runs at once', async (page) => {
      const listed = await page.call('listVersions', { name: NAME.registry })
      assert.deepEqual([listed.status, listed.versions?.map(({ version }) => version)], ['listed', [V2]], show(listed))
      await change(page, 'update', 'updateBundle', { name: NAME.registry, version: V2 }, (value) => {
        assert.deepEqual([value.from, value.to, value.step], [V1, V2, 'install'], show(value))
        return value.result
      })
      assert.deepEqual(declared(NAME.registry), PRESENT)
      assert.deepEqual(await page.answer(NAME.registry), answerOf(V2))
    })

    r('CI-ST-01', 'restart', 'after a child restart every plugin still runs, at the version the child installed; core is last again', async () => {
      const page = await restartChild()
      for (const [name, version] of [[NAME.main, V1], [NAME.tarball, V1], [NAME.registry, V2], [NAME.folder, V1]]) assert.deepEqual(await page.answer(name), answerOf(version), name)
      assert.equal(child().bundles().at(-1), SET.core, show(child().bundles()))
    })

    for (const [part, name] of [['tarball', NAME.tarball], ['registry', NAME.registry], ['folder', NAME.folder]]) {
      r('CI-DT-02', part, 'the child uninstalls it on its own page → stopped at once; no dependency or bundle entry left; the owner\'s folder is unchanged', async (page) => {
        const before = treeState(folder)
        await change(page, part, 'removeBundle', { name })
        assert.deepEqual({ ...declared(name), present: false }, GONE)
        assert.equal(await page.answer(name), undefined)
        assert.deepEqual(treeState(folder), before, 'the owner\'s folder changed')
      })
    }
    for (const [part, name] of [['tarball', NAME.tarball], ['registry', NAME.registry]]) {
      r('CI-DT-03', part, 'nothing of the uninstalled package is left in the child\'s node_modules', async () => {
        assert.equal(linkOf(name), undefined)
      })
    }
    r('CI-ST-01', 'main after', 'the main DSH uninstalls its plugin and installs it again after the child\'s runs; what the child uninstalled stays gone', async () => {
      const without = await mainChange(ROUTE.uninstall, { name: NAME.main })
      assert.equal(await without.answer(NAME.main), undefined)
      const page = await mainInstall()
      assert.deepEqual(await page.answer(NAME.main), answerOf())
      for (const name of [NAME.tarball, NAME.registry, NAME.folder]) {
        assert.deepEqual(declared(name), GONE, name)
        assert.equal(await page.answer(name), undefined, name)
        assert.equal(linkOf(name), undefined, name)
      }
    })

    // R-BND-02: the next start places the set again, and keeps the owner's switch off.
    r('CI-ST-02', 'core', 'fishball-core uninstalled in the child → the next start declares it, switched off; enabled there → served, and still on after a restart', async (page) => {
      const removed = await page.call('removeBundle', { name: SET.core })
      assert.equal(removed.changed, true, show(removed))
      assert.notEqual(removed.application, 'failed', show(removed))
      assert.deepEqual({ ...declared(SET.core), present: undefined }, { ...GONE, present: undefined })

      const off = await restartChild()
      assert.deepEqual(declared(SET.core), { ...PRESENT, bundle: false })
      const served = async ({ origin, cookie }) => (await graphIds(origin, cookie)).includes(SET.core)
      assert.equal(await served(off), false, 'served while off')
      const enabled = await off.call('setBundleEnabled', { name: SET.core, enabled: true })
      applied(enabled, 'enable')
      assert.equal(child().bundles().includes(SET.core), true)
      assert.equal(await served(off), true, 'not served after enabling')
      assert.equal(await served(await restartChild()), true, 'not served after a restart')
    })
  })
})
