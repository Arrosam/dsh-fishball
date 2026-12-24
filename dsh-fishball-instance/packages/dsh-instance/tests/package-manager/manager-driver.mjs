/**
 * The hosted child without a DSH, but with DSH's own plugin manager: spawned by the real runtime as
 * child-driver.mjs is, it mounts the installation's real PluginManager on a real Cordis context, as DSH's
 * base row does, then the launch's own lifecycle row on the same context. Once that row is up, and before
 * the child is ready, it asks the manager what its Plugins page would (its calls, no internals) and writes
 * the answers to the report file.
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DRIVER, DSH, MANAGED } from './constants.mjs'
import { ownLaunch, readJson } from './launch.mjs'

const { row, reportFile, home, dir, installAnchor } = ownLaunch()
const manifestFile = path.join(dir, MANAGED.manifest)
const selected = () => readJson(manifestFile).dsh.profile.bundles
const { resolve } = createRequire(fs.realpathSync(installAnchor))
const imported = (name) => import(pathToFileURL(fs.realpathSync(resolve(name))).href)
const [{ PluginManager }, { Context }] = await Promise.all([imported(DSH.manager), imported(DSH.cordis)])

const root = new Context()
root.provide('loader', { config: [], entries: () => [], list: () => [] })
root.provide('profileContext', {
  name: MANAGED.profileName, home, cwd: process.cwd(), dir, patchPath: path.join(dir, MANAGED.patch), installAnchor,
  startedBundles: selected(), overlayPaths: [], telemetryDisabledEnv: '1',
})
root.provide('pluginPackages', { resolution: { profileDir: dir, entries: [] }, metaOf: () => undefined, refresh: async () => {} })
for (const name of DRIVER.baseServices) root.provide(name, {})
root.provide('appReady', { onReady(fn) { const timer = setImmediate(fn); return () => clearImmediate(timer) } })
root.provide('appExit', async (code) => { await root.fiber.dispose(); process.exit(code) })

await root.plugin(PluginManager, PluginManager.Config({}))
await root.plugin(await import(pathToFileURL(row.name).href), row.config)

/** `call`'s answer, with whether the profile manifest is byte for byte what it was. */
async function asked(call) {
  const before = fs.readFileSync(manifestFile, 'utf8')
  const answer = await call(root.pluginManager)
  return { answer, unchanged: fs.readFileSync(manifestFile, 'utf8') === before }
}
const report = { listed: await root.pluginManager.listBundles(), names: {} }
for (const name of MANAGED.asked) {
  report.names[name] = {
    versions: await asked((manager) => manager.listVersions(name)),
    update: await asked((manager) => manager.updateBundle(name, MANAGED.newer)),
    remove: await asked((manager) => manager.removeBundle(name)),
    off: await asked((manager) => manager.setBundleEnabled(name, false)),
  }
  // Switched on again from the off state, which only the bundle list can hold for a protected one.
  const manifest = readJson(manifestFile)
  manifest.dsh.profile.bundles = selected().filter((bundle) => bundle !== name)
  fs.writeFileSync(manifestFile, JSON.stringify(manifest))
  report.names[name].on = await asked((manager) => manager.setBundleEnabled(name, true))
  report.names[name].selected = selected().includes(name)
  report.names[name].offAgain = await asked((manager) => manager.setBundleEnabled(name, false))
}
fs.writeFileSync(reportFile, JSON.stringify(report))
root.nativeRuntime.publishWeb(() => DRIVER.origin)
