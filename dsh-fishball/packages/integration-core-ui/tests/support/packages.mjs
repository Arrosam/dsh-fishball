/**
 * The packages these rows integrate, found BY NAME (fishball-test-helpers/packages' catalogue): fishball-core
 * (the bundle whose patch carries fishball-ui's rows), fishball-ui (core's ./ui/ component, its own package
 * and manifest) and their library fishball-shared. A file of a package is named by its package-relative path.
 */
import fs from 'node:fs'
import path from 'node:path'
import { packageByName } from 'fishball-test-helpers/packages'

export const dirOf = (name) => fs.realpathSync(packageByName(name).abs)
export const fileOf = (name, ...parts) => path.join(dirOf(name), ...parts)
export const manifestOf = (name, ...parts) => {
  const file = fileOf(name, ...parts, 'package.json')
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
}
