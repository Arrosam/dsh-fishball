/**
 * Both sides change Fishball's plugins at once (dsh-fishball DESIGN §28, "Both sides at once"): a real
 * host and hosted child with the installed pnpm. The main DSH updates one registry plugin through the
 * instance's routes while the child's own plugin manager installs another one as its Plugins page does.
 * The registry holds a tarball until both sides have started, so the two runs always overlap.
 *
 * One host; the rows run in order, each with its own two plugins.
 *
 * | Case | Technique | What |
 * |---|---|---|
 * | CIR-DT-01 | DT: who runs pnpm first (main, child) × the update (succeeds, its tarball is refused) | the child's plugin is installed; the updated one is at its new version, or failed and at its old one; no recovery is required |
 * | CIR-ST-01 | ST | after a child restart both plugins run, at those versions |
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { eachSdk } from '@dsh-instance/test-helpers/cases'
import { FOLDER_PLUGIN as PLUGIN, packFolder, writeDependency } from '@dsh-instance/test-helpers/folder-plugin'
import { tempRoot } from '@dsh-instance/test-helpers/scratch'
import { childPage, writePlugin } from '../support/child-page.mjs'
import { caseSignal, untilValue } from '../support/deadline.mjs'
import { heldRegistry } from '../support/held-registry.mjs'
import { CHILD, ROUTE, STATE, hostedWorld, perSdk, readJson, show } from '../support/hosted-child.mjs'

const UPDATE = Object.freeze({ check: '/api/dsh-instance/plugins/check', update: '/api/dsh-instance/plugins/update', updates: '/api/dsh-instance/plugins/updates' })
const ITEM = Object.freeze({ staged: 'staged', failed: 'failed' })
const DONE = Object.freeze(['applied', 'restart-required'])
/** How long the second side is given to come for the lock while the first one's tarball is held. */
const OVERLAP_MS = 2_000
const { version: V1, published: V2 } = PLUGIN
const FIRST = Object.freeze({ main: 'main first', child: 'child first' })
/** [part, who runs pnpm first, whether the update's tarball is served, the updated plugin, the one the child installs] */
const ROWS = Object.freeze([[FIRST.main, true], [FIRST.child, true], [FIRST.main, false], [FIRST.child, false]].map(([first, served], index) => Object.freeze({
  part: first + (served ? ', update succeeds' : ', update fails'), first, served, updated: 'fbtest-race-updated-' + index, installed: 'fbtest-race-installed-' + index,
})))

eachSdk((sdk) => {
  const env = {}
  const w = hostedWorld('hc-race', { env })
  const cleanup = []
  let registry
  const world = {
    evidence: w.evidence,
    async close() {
      try { await Promise.all([w.close(), registry?.close()]) } finally { for (const remove of cleanup.splice(0)) await remove() }
    },
  }
  /** The registry of every plugin, which only the owner's .npmrc names. */
  async function prepare() {
    const root = tempRoot({ defer: (remove) => cleanup.push(remove) })
    const pack = async (source) => ({ manifest: readJson(path.join(source, CHILD.manifest)), tarball: await packFolder(source, path.join(root, 'packed')) })
    const source = (name, version = V1) => writePlugin(path.join(root, 'sources', name, version), name, { version, revision: version, installed: false })
    const dependency = path.join(root, 'sources', PLUGIN.dependency.name)
    writeDependency(dependency)
    const sources = [dependency, ...ROWS.flatMap(({ updated, installed }) => [source(updated), source(updated, V2), source(installed)])]
    registry = await heldRegistry(await Promise.all(sources.map(pack)))
    const ownerHome = path.join(root, 'owner home')
    fs.mkdirSync(ownerHome)
    fs.writeFileSync(path.join(ownerHome, '.npmrc'), 'registry=' + registry.url + '\n')
    // The runner's npm_config_userconfig would hide the .npmrc of HOME: this host gets none.
    Object.assign(env, { HOME: ownerHome, npm_config_userconfig: undefined })
  }

  perSdk(sdk, 'both sides at once', world, (row) => {
    const r = (id, part, title, fn) => row(id, part, title, async () => {
      if (!registry) await prepare()
      const status = await w.start(sdk)
      assert.equal(status?.state, STATE.ready, 'precondition: ' + show(status))
      await fn(await childPage(w.host))
    })
    const stateOf = (name) => ({
      dependency: Object.hasOwn(w.child.deps(), name), bundle: w.child.bundles().includes(name),
      version: readJson(path.join(w.child.copy(name, CHILD.nodeModules), CHILD.manifest))?.version,
    })
    const at = (version) => ({ dependency: true, bundle: true, version })
    const install = async (page, name) => {
      const result = await page.call('installBundle', { spec: name + '@' + V1 })
      assert.ok(DONE.includes(result.application) && result.changed === true, 'install ' + name + ': ' + show(result))
    }
    const updatesUntil = (done) => untilValue(async () => {
      const { json } = await w.host.get(UPDATE.updates)
      return done(json) && json
    })
    const accepted = async (route, body) => {
      const { json } = await w.host.post(route, body)
      assert.equal(json?.ok, true, route + ': ' + show(json))
    }
    const checked = async (name) => {
      await accepted(UPDATE.check, {})
      const { rows } = await updatesUntil(({ checking }) => checking === false)
      assert.deepEqual([rows[name]?.status, rows[name]?.target], ['update', V2], 'precondition: ' + show(rows))
    }
    const update = async (name) => {
      await accepted(UPDATE.update, { names: [name] })
      return { ended: updatesUntil(({ job }) => job?.running === false) }
    }
    const overlap = () => delay(OVERLAP_MS, undefined, { signal: caseSignal() })

    /** Runs both sides, each started before the other one's pnpm run may end; answers the update's end. */
    const RACE = Object.freeze({
      async [FIRST.main](page, { updated, installed, served }) {
        const tarball = registry.hold(updated, V2)
        const { ended } = await update(updated)
        await tarball.arrived
        const theirs = install(page, installed)
        await Promise.race([overlap(), theirs])
        assert.equal(registry.asked(installed, V1), 0, 'the child\'s pnpm ran beside the main DSH\'s')
        tarball.answer(served)
        return (await Promise.all([ended, theirs]))[0]
      },
      async [FIRST.child](page, { updated, installed, served }) {
        registry.hold(updated, V2).answer(served)
        const tarball = registry.hold(installed, V1)
        const theirs = install(page, installed)
        await Promise.race([tarball.arrived, theirs])
        const asked = registry.asked(updated)
        const { ended } = await update(updated)
        await untilValue(() => registry.asked(updated) > asked)
        await overlap()
        assert.equal(registry.asked(updated, V2), 0, 'the main DSH\'s pnpm ran beside the child\'s')
        tarball.answer(true)
        return (await Promise.all([ended, theirs]))[0]
      },
    })

    for (const facts of ROWS) {
      const { part, first, served, updated, installed } = facts
      const version = served ? V2 : V1
      r('CIR-DT-01', part, 'the main DSH updates one plugin while the child installs another: the child\'s stays installed, the update ' + (served ? 'is staged' : 'fails and its plugin is back at the old version'), async (page) => {
        await install(page, updated)
        await checked(updated)
        const { job, recovery } = await RACE[first](page, facts)
        assert.deepEqual(stateOf(installed), at(V1), 'the child\'s install, after ' + show(job))
        assert.deepEqual(stateOf(updated), at(version), show(job))
        assert.deepEqual(job.items.map(({ name, state }) => [name, state]), [[updated, served ? ITEM.staged : ITEM.failed]], show(job))
        assert.equal(recovery, null, show(recovery))
      })
      r('CIR-ST-01', part, 'after a child restart both run, the updated one at ' + version, async () => {
        assert.deepEqual([stateOf(updated), stateOf(installed)], [at(version), at(V1)], 'precondition')
        const launches = w.child.launchDirs()
        const { json } = await w.host.post(ROUTE.restart, {})
        assert.equal(json?.state, STATE.ready, show(json))
        await w.readyAgain(launches, { failOnFailed: true })
        const page = await childPage(w.host)
        assert.deepEqual([(await page.answer(updated))?.version, (await page.answer(installed))?.version], [version, V1])
      })
    }
  })
})
