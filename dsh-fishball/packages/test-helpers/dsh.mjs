/**
 * Which installed DSH the tests run on.
 *
 * Day to day: the current DSH, the one this machine's DSH launcher starts (`<data>/.bin/dsh` names
 * `versions/<version>/`). Release: every version of RELEASE_MATRIX, one run each
 * (scripts/test-release.mjs). The runner resolves the version once and hands it to every test process
 * as FBTEST_DSH_VERSION, so a run never mixes two versions. Importing this module requires an
 * installed DSH; an SDK-optional suite uses ./sdk-location instead.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DSH_ENV, LAUNCHER, VERSIONS_DIR, entryOf, isInstalled, launcherVersion, runtimeOf } from './sdk-location.mjs'

export { DSH_ENV, VERSIONS_DIR, isInstalled, launcherVersion, runtimeOf }
const LAYOUT = Object.freeze({ scope: '@deepseek-ai' })

/**
 * The DSH versions a release is tested on: the versions the root README supports, and the current
 * one (added when it is not among them). Change this list with the README's "Supported DSH versions".
 */
export const SUPPORTED = Object.freeze(['0.2.2-rc.3'])

/** The version this process tests on: FBTEST_DSH_VERSION, else the launcher's. Throws when neither is installed. */
export function currentVersion() {
  const version = process.env[DSH_ENV.version] ?? launcherVersion()
  if (!version) throw new Error('no current DSH: set ' + DSH_ENV.version + ' or install DSH (' + LAUNCHER.file + ' is missing)')
  if (!isInstalled(version)) throw new Error('DSH ' + version + ' is not installed under ' + VERSIONS_DIR)
  return version
}

export const RELEASE_MATRIX = Object.freeze([...new Set([...SUPPORTED, ...(launcherVersion() ? [launcherVersion()] : [])])])

/** The folder of one installed DSH package (`@deepseek-ai/<name>`). */
export const dshPackageDir = (name, version = currentVersion()) => path.join(runtimeOf(version), LAYOUT.scope, name)
/**
 * Import one installed DSH package by its own manifest's ESM entry (as Node would resolve the bare
 * name from inside that DSH), or a named file of it. Most DSH packages use `lib/index.js`; some
 * (schemastery) name another entry, so the manifest decides.
 */
export async function importDsh(name, file, version = currentVersion()) {
  const dir = dshPackageDir(name, version)
  return import(pathToFileURL(path.join(dir, file ?? entryOf(dir))).href)
}

/** The current version, read once per process (case names carry it). */
export const DSH_VERSION = currentVersion()
export const DSH_RUNTIME = runtimeOf(DSH_VERSION)
