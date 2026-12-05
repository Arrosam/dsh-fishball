/**
 * The packages these rows read, each found BY NAME in fishball-test-helpers/packages' catalogue (never
 * by a folder string), as frozen records `{name, dir, manifest}`: `dir` is the canonical folder
 * (realpath, for containment), `manifest` the catalogue's own snapshot (read, never written). The three amenities and their
 * umbrella, fishball-core (the icon family's reference), fishball-ui (its shipped icon asset) and the
 * library fishball-shared; all are this package's dependencies, so the independence check admits them.
 */
import fs from 'node:fs'
import { packageByName } from 'fishball-test-helpers/packages'

const record = (name, extra = {}) => {
  const { abs, manifest } = packageByName(name)
  return Object.freeze({ name, dir: fs.realpathSync(abs), manifest, ...extra })
}

export const PKG = Object.freeze({
  amenities: record('fishball-amenities'),
  heartbeat: record('fishball-heartbeat'),
  taskboard: record('fishball-taskboard'),
  consultant: record('fishball-consultant'),
  core: record('fishball-core'),
  /**
   * fishball-ui (core's inner package) declares no manifest icon; it ships this asset (its manifest
   * `files` lists it), the family's other drawn icon. The old suite named the same path.
   */
  ui: record('fishball-ui', { asset: 'assets/fishball-ui-icon.svg' }),
  shared: record('fishball-shared'),
})
/**
 * The icon subjects (the amenities umbrella and its members) and the family reference. The consultant
 * is not an icon subject here (only AM-EP-07 reads it); fishball-board was deleted (the user, 2026-11-30).
 */
export const SUBJECTS = Object.freeze([PKG.amenities, PKG.heartbeat, PKG.taskboard])
export const REFERENCE = PKG.core
