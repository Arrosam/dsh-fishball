/**
 * fishball-board's settings beside the heartbeat's live settings (R2/R3 of the amenities' settings
 * pages, the lead 2026-11-22; old test/v3/fishball-amenities/heartbeat live-cases.mjs): the heartbeat's
 * fields became volatile, so DSH's settings service serves its namespace. fishball-board's settings
 * were removed (the user, 2026-11-28): its row exports no Config at all, so DSH serves no
 * fishball-board namespace. The heartbeat half is fishball-heartbeat's own tests; this half needs
 * fishball-board present beside it.
 *
 * Techniques: EP (HB-LC-SC-02: the schema partition "no Config export"; HB-LC-EP-01 row 3: the
 * served-namespace partition "no schema → not served").
 * Observed: fishball-board's published row module (its "." export, bound to the current DSH), read
 * through DSH's own dsh-settings SettingsForms (fishball-test-helpers/settings servedNamespace).
 */
import assert from 'node:assert/strict'
import { rowModule } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { exportPath } from 'fishball-test-helpers/packages'
import { servedNamespace } from 'fishball-test-helpers/settings'
import { PKG } from '../support/packages.mjs'

/** fishball-board's settings after the user's removal (2026-11-28): no `Config` export. */
export const BOARD_SETTINGS = Object.freeze({ configExport: 'Config' })
const boardRow = () => rowModule(exportPath(PKG.board.name))

/**
 * The runtime of a row with no Config, as servedNamespace can take it. The helper builds the fiber's
 * effective config by calling `Config(raw)`, so it needs a callable; DSH's SettingsForms.schema()
 * reads `runtime.Config` and treats a value without `toJSON` exactly as an absent one (no schema, no
 * namespace; dsh-settings lib/index.js `schema(entry)`). This identity has no `toJSON`, so DSH
 * takes the same branch it takes for the board's real, absent Config.
 */
const NO_SCHEMA = (raw) => raw

export function registerBoardSettingsCases() {
  caseTest('HB-LC-SC-02', 'board', `${PKG.board.name} exports no ${BOARD_SETTINGS.configExport} (its settings were removed)`, async () => {
    const mod = await boardRow()
    assert.equal(BOARD_SETTINGS.configExport in mod, false, `${PKG.board.name} exports no ${BOARD_SETTINGS.configExport}: ${JSON.stringify(Object.keys(mod))}`)
  })
  caseTest('HB-LC-EP-01', 3, `DSH's settings service serves no ${PKG.board.name} namespace (no Config)`, async () => {
    const { Config } = await boardRow()
    // Only an absent Config is modelled by NO_SCHEMA; a real one is read as it is.
    assert.equal(await servedNamespace({ id: PKG.board.name, Config: Config ?? NO_SCHEMA, raw: {} }), undefined)
  })
}
