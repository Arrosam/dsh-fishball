/** The package-manager area's worlds: the main process's environment for a case, and a real start with a driver child. */
import { spawn as spawnProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { cleanups, modeOf, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { fakeFishball, installAnchor, useFishballRepo } from '../placement/subject.mjs'
import { importInstance } from '../support/instance.mjs'
import { MODULE as SHARED } from '../support/constants.mjs'
import { DRIVER, FILE, MAIN_ENV, MODULE } from './constants.mjs'

/** Adds MAIN_ENV to this process's environment until the scope's cleanup. */
export function useMainEnv(scope) {
  const before = { ...process.env }
  Object.assign(process.env, MAIN_ENV.kept, MAIN_ENV.dropped)
  scope.defer(() => {
    for (const name of Object.keys(process.env)) if (!Object.hasOwn(before, name)) delete process.env[name]
    Object.assign(process.env, before)
  })
}

/** {installation, mainPackageManager} of the package bound to `sdk`, over the installed DSH. */
export async function installationOf(sdk) {
  const { mainPackageManager, resolveInstallation } = await importInstance(sdk, MODULE.installation)
  return { mainPackageManager, installation: await resolveInstallation(installAnchor(sdk)) }
}

/**
 * A real runtime on a scratch main home whose child is child-driver.mjs, launched exactly as the runtime
 * spawns DSH (same executable, environment, folder, pipes and preload; only DSH's own bin is replaced by
 * `driver`). `beforeSpawn(profile)` may change the child profile once the start has placed the set.
 */
export async function startWorld(t, sdk, { packageManager, driver = DRIVER.file, beforeSpawn = () => {} } = {}) {
  const scope = cleanups(t)
  const root = tempRoot(scope, DRIVER.tempPrefix)
  useFishballRepo(scope, fakeFishball(root).repo)
  useMainEnv(scope)
  const mainHome = path.join(root, DRIVER.home)
  fs.mkdirSync(mainHome)
  const report = path.join(root, DRIVER.report)
  const launches = path.join(mainHome, ...DRIVER.runtime, DRIVER.launches)
  const { createNativeRuntime } = await importInstance(sdk, SHARED.runtime)
  const atSpawn = []
  const spawn = (command, args, options) => {
    if (command === DRIVER.ps) return spawnProcess(command, args, options)
    const overlay = args[args.indexOf(DRIVER.patch) + 1]
    const file = path.join(path.dirname(overlay), FILE.name)
    atSpawn.push({ file, exists: fs.existsSync(file), childEnv: options.env })
    beforeSpawn(path.join(options.env.DSH_HOME, ...DRIVER.profile))
    const preload = args.slice(args.lastIndexOf(DRIVER.preload)).slice(0, 2)
    return spawnProcess(command, [...preload, path.join(import.meta.dirname, driver), overlay, report], options)
  }
  const runtime = createNativeRuntime({ mainHome, installAnchor: installAnchor(sdk), packageManager }, { spawn })
  scope.defer(() => runtime.shutdown())
  return {
    runtime, atSpawn, launches,
    /** The file of the launch spawned last: what a start wrote. */
    written: () => { const { file } = atSpawn.at(-1); return { file, mode: modeOf(file), value: JSON.parse(fs.readFileSync(file, 'utf8')) } },
    /** Every package-manager.json left below the runtime's launches. */
    leftover: () => (fs.existsSync(launches) ? fs.readdirSync(launches, { recursive: true }).filter((name) => path.basename(name) === FILE.name) : []),
    report: () => JSON.parse(fs.readFileSync(report, 'utf8')),
  }
}
