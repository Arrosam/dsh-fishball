/**
 * The hosted child without a DSH: spawned by the real runtime with the environment, working folder,
 * lifetime pipe and preload it gives a child, it applies the launch's own lifecycle row (native-child.js
 * of the snapshot the overlay names) to a minimal Cordis-like context, and becomes ready at once. Before
 * that, when the row provides its service, it writes what the row has put on DSH's profileContext and its
 * own environment to the report file.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DRIVER, MODULE, UNDEFINED } from './constants.mjs'

const [overlayFile, reportFile] = process.argv.slice(2)
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const row = readJson(overlayFile).flatMap((op) => op.insert ?? []).find((entry) => entry.id === MODULE.overlayRow)
const home = process.env.DSH_HOME
const dir = path.join(home, ...DRIVER.profile)
const { installAnchor } = readJson(path.join(row.config.mainHome, ...DRIVER.runtime, DRIVER.active))
const disposers = []
const ctx = {
  profileContext: { home, dir, installAnchor },
  pluginPackages: { resolution: { profileDir: dir, entries: [] } },
  get: () => ({}),
  appReady: { onReady(fn) { const timer = setImmediate(fn); return () => clearImmediate(timer) } },
  async appExit(code) { for (const dispose of disposers.splice(0)) await dispose(); process.exit(code) },
  effect(fn) { disposers.push(fn()) },
  provide(name, service) {
    if (name !== DRIVER.serviceName) return
    const { command, args, env } = ctx.profileContext.packageManager ?? {}
    fs.writeFileSync(reportFile, JSON.stringify({
      command, args, env: env && Object.fromEntries(Object.entries(env).map(([key, value]) => [key, value === undefined ? UNDEFINED : value])), own: process.env,
    }))
    service.publishWeb(() => DRIVER.origin)
  },
}
const { apply } = await import(pathToFileURL(row.name).href)
await apply(ctx, row.config)
