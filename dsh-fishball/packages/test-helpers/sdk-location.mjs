/**
 * Where the installed DSH SDKs are, without requiring one: nothing here throws at import time or when
 * no DSH is installed, so an SDK-optional suite (one that runs pure cases without DSH and skips the
 * rest) can share the discovery ./dsh uses instead of copying it.
 *
 * DSH's data folder is found by os.userInfo(), not $HOME: the runner replaces HOME with a throwaway
 * folder, and the installed versions are still the real user's.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const DSH_ENV = Object.freeze({
  version: 'FBTEST_DSH_VERSION',
  versions: 'FBTEST_DSH_VERSIONS',
  data: 'FBTEST_DSH_DATA',
  /** The runtime folder (`versions/<v>/node_modules`): older helpers and DSH workers read it. */
  runtime: 'FBTEST_DSH_RUNTIME',
})

const DATA = process.env[DSH_ENV.data] ?? path.join(os.userInfo().homedir, 'Library', 'Application Support', 'DSH', 'data')
export const VERSIONS_DIR = process.env[DSH_ENV.versions] ?? path.join(DATA, 'versions')
export const LAUNCHER = Object.freeze({ file: path.join(DATA, '.bin', 'dsh'), version: /versions\/([^/]+)\/node_modules\// })
const LAYOUT = Object.freeze({ modules: 'node_modules', scope: '@deepseek-ai', entry: path.join('lib', 'index.js'), manifest: 'package.json' })

/** The launcher's version, or null when no launcher is installed. */
export function launcherVersion() {
  if (!fs.existsSync(LAUNCHER.file)) return null
  return LAUNCHER.version.exec(fs.readFileSync(LAUNCHER.file, 'utf8'))?.[1] ?? null
}

export const isInstalled = (version) => fs.existsSync(path.join(VERSIONS_DIR, version, LAYOUT.modules, LAYOUT.scope))

/** `versions/<v>/node_modules` of one version. */
export const runtimeOf = (version) => path.join(VERSIONS_DIR, version, LAYOUT.modules)

/** The folder of one DSH package (`@deepseek-ai/<name>`) in a runtime folder. */
export const packageDirIn = (runtime, name) => path.join(runtime, LAYOUT.scope, name)

/** The version a run selects: FBTEST_DSH_VERSION, else the launcher's; null when neither (not checked as installed). */
export const selectedVersion = () => process.env[DSH_ENV.version] ?? launcherVersion()

/** A DSH package folder's ESM entry (relative), as its own manifest names it: most use `lib/index.js`, some (schemastery) another. */
export function entryOf(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, LAYOUT.manifest), 'utf8'))
  const root = manifest.exports?.['.'] ?? manifest.exports
  const pick = (target) => (typeof target === 'string' ? target : target?.import ?? target?.default ?? (target?.node ? pick(target.node) : undefined))
  return pick(root) ?? manifest.module ?? manifest.main ?? LAYOUT.entry
}

/** The runtime folder a run names (FBTEST_DSH_RUNTIME), else the installed launcher version's, else undefined. */
export function optionalRuntime() {
  const named = process.env[DSH_ENV.runtime]
  if (process.env[DSH_ENV.version] === undefined && named && fs.existsSync(named)) return named
  const version = selectedVersion()
  return version && isInstalled(version) ? runtimeOf(version) : undefined
}

/** The file: URL of an installed DSH package's entry (`@deepseek-ai/<name>`) in optionalRuntime(), or undefined. */
export function optionalDshUrl(name) {
  const runtime = optionalRuntime()
  const dir = runtime && packageDirIn(runtime, name)
  return dir && fs.existsSync(dir) ? pathToFileURL(path.join(dir, entryOf(dir))).href : undefined
}
