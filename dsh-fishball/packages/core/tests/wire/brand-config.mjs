/**
 * LOGO-FIX: the persisted brand config (core's top-level `brandStyle`) → the status snapshot's
 * `brand.style`. A malformed stored value must neither abort core's startup nor change the art.
 *
 * - Unit rows (BRAND-CONFIG-DT-01, every partition): core's own main-row Config schema, applied to
 *   the stored config as DSH's loader applies it at a cold start, read through core's `valueAt` into
 *   core's status (createStatus over a bare host: no set check, no targets). Imported bound to the
 *   current DSH.
 * - System rows: one malformed cold start (an object, the shape a string schema is least likely to
 *   tolerate) and BRAND-CONFIG-ST-01, which cold-starts with deepseek (DT-01's valid non-default
 *   partition at system level) and then walks every malformed value through live reconciles; both
 *   use the installed main row through a persisted patch on disk (the home's cordis.patch.yml).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { SEAM_BRAND } from 'fishball-shared/ui-seam'
import { corePatch } from '../support/core-world.mjs'
import { SEAM_TARGETS } from '../support/targets-oracle.mjs'
import { C } from './constants.mjs'
import { bootWire } from './world.mjs'

const FISH = 'fishball'
const WHALE = 'deepseek'
const INVALID = Object.freeze([
  ['null', null], ['empty string', ''], ['unknown', 'orca'], ['wrong case', 'DeepSeek'],
  ['number', 7], ['array', [WHALE]], ['object', { style: WHALE }],
])
/** The malformed value the system cold-start row stores. */
const SYSTEM_INVALID = 'object'
const configured = (brandStyle) => ({ brandStyle })
/** Every stored partition and the style the snapshot must show. */
const PARTITIONS = Object.freeze([
  ['absent', {}, FISH], [FISH, configured(FISH), FISH], [WHALE, configured(WHALE), WHALE],
  ...INVALID.map(([part, value]) => [part, configured(value), FISH]),
])
const current = async (host) => (await host.call('snapshot'))?.brand?.style
const coreModule = (...file) => importBound(path.join(C.coreDir, 'src', ...file))
/** A host with none of DSH's services: the status reads its ports only. */
const BARE_HOST = Object.freeze({ get: () => undefined, on: () => () => {} })
const NO_TARGETS = Object.freeze({ list: () => ({ version: SEAM_TARGETS.snapshotVersion, targets: [] }) })

/** The style core's status shows for `stored`, parsed by core's main-row schema. */
async function styleOf(stored) {
  const [{ Config, valueAt }, { createStatus }] = await Promise.all([coreModule('main', 'config.js'), coreModule('status', 'status.js')])
  const config = Config(stored)
  const status = createStatus(BARE_HOST, { targets: NO_TARGETS, brand: () => valueAt(config, [SEAM_BRAND.setting]) })
  try { return status.snapshot().brand.style } finally { status.close() }
}

const T = Object.freeze({ timeout: C.budget.boot + C.budget.call })

export function registerBrandConfigCases() {
  const start = async (t, coreConfig) => {
    const h = await bootWire({ homePatch: corePatch(coreConfig) })
    t.after(() => h.stop())
    return h
  }
  for (const [part, raw, expected] of PARTITIONS) {
    caseTest('BRAND-CONFIG-DT-01', part, `persisted ${part} parsed by core's main-row schema → status ${expected}`, T, async () => {
      assert.equal(await styleOf(raw), expected)
    })
  }
  caseTest('BRAND-CONFIG-DT-01', SYSTEM_INVALID + ', cold start', `cold start of a real DSH with persisted ${SYSTEM_INVALID} → ${FISH}`, T, async (t) => {
    assert.equal(await current(await start(t, configured(INVALID.find(([part]) => part === SYSTEM_INVALID)[1]))), FISH)
  })
  caseTest('BRAND-CONFIG-ST-01', 'live', `cold start with persisted ${WHALE} → ${WHALE} (BRAND-CONFIG-DT-01 ${WHALE}, cold start); each malformed live edit falls back to Fishball; later valid edits still work`, T, async (t) => {
    const h = await start(t, configured(WHALE))
    assert.equal(await current(h), WHALE)
    for (const [part, value] of INVALID) {
      await h.call('setCorePatch', { config: configured(value) })
      assert.equal(await current(h), FISH, `after ${part}`)
      // Exercise the same update path in both directions; a no-op reconcile cannot pass.
      for (const valid of [FISH, WHALE]) {
        await h.call('setCorePatch', { config: configured(valid) })
        assert.equal(await current(h), valid, `recover after ${part}`)
      }
    }
  })
}
