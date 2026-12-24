/**
 * What a driver child (child-driver.mjs, manager-driver.mjs) reads of its launch: the lifecycle row the
 * launch overlay names, the child profile and the installation of the runtime's own record.
 */
import fs from 'node:fs'
import path from 'node:path'
import { DRIVER, MODULE } from './constants.mjs'

export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

/** {row, reportFile, home, dir, installAnchor} of the driver process's own launch. */
export function ownLaunch() {
  const [overlayFile, reportFile] = process.argv.slice(2)
  const row = readJson(overlayFile).flatMap((op) => op.insert ?? []).find((entry) => entry.id === MODULE.overlayRow)
  const home = process.env.DSH_HOME
  const { installAnchor } = readJson(path.join(row.config.mainHome, ...DRIVER.runtime, DRIVER.active))
  return { row, reportFile, home, dir: path.join(home, ...DRIVER.profile), installAnchor }
}
