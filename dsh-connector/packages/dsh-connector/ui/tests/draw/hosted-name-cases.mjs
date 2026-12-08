/**
 * HOSTED-ROW-NAME (the user, 2026-12-09): the DSH main sidebar's hosted Fishball row ('fishball:hosted', registered
 * by the shell client) shows the connected hosted Fishball's name (its Identity "Name", the pair's name the connector
 * states as the UI snapshot's `hosted.name`, host-services/ui.d.ts), e.g. "鱼丸"; with no name known (null, the
 * field absent, empty, no hosted stated) it falls back to "Fishball". A new snapshot renames the row live; a hidden
 * entry (show false) still has no row. Techniques: a decision table of the stated hosted name, a state transition
 * of the name and show over the host's real sidebar (native-sidebar.mjs). The world's quick access service states
 * the hosted entry (world.mjs `options.hosted`, `publishHosted`) through the real connector UI backend.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { world } from './cases.mjs'
import { PORTAL, SLOT, WAIT } from './constants.mjs'
import { mountNativeSidebar } from './native-sidebar.mjs'

export const HOSTED_NAME = Object.freeze({
  /** The local default label (the row's title without a name). */
  fallback: 'Fishball',
  name: '鱼丸',
  renamed: 'Navigator',
  /** R2c (the user, 2026-12-09): no capitalisation; names shown exactly as spelled. */
  spelled: Object.freeze(['iFish', 'fishball-dev']),
  /** The host sidebar's reference row the native sidebar helper adds beside ours. */
  plugins: 'Plugins',
})
const rowCase = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)
const hostedRows = (page) => page.entries(SLOT.fish).filter((e) => e.options.id === PORTAL.panelId)
/** A slot label as DSH resolves it (dsh-client-ui-slots resolveSlotLabel: a function is called). */
const labelOf = (entry) => (typeof entry.options.label === 'function' ? entry.options.label() : entry.options.label)
const shown = (name) => ({ show: true, url: null, ...(name === undefined ? {} : { name }) })

/** [label, the hosted entry the snapshot states (undefined: not stated), the row's label]. */
const NAME_ROWS = Object.freeze([
  ['named', shown(HOSTED_NAME.name), HOSTED_NAME.name],
  ['name null (unpaired or nameless)', shown(null), HOSTED_NAME.fallback],
  ['no name field', shown(), HOSTED_NAME.fallback],
  ['empty name', shown(''), HOSTED_NAME.fallback],
  ['hosted not stated', undefined, HOSTED_NAME.fallback],
])

export function registerHostedNameCases(sdk) {
  for (const name of HOSTED_NAME.spelled) {
    rowCase(sdk, 'HOSTED-ROW-NAME-EP-01', name, 'the snapshot states the name ' + JSON.stringify(name) + ' → the host\'s real sidebar row reads exactly ' + JSON.stringify(name) + ' (no capitalisation)', async (t) => {
      const { page } = await world(t, sdk, { host: { hosted: shown(name) }, quickAccess: false })
      assert.ok(await page.waitFor(() => hostedRows(page).length === 1 && labelOf(hostedRows(page)[0]) === name), 'row label: ' + JSON.stringify(hostedRows(page).map(labelOf)))
      const sidebar = await mountNativeSidebar(t, sdk, page, HOSTED_NAME.plugins)
      await sidebar.sync()
      assert.deepEqual(sidebar.buttons().map((b) => b.props['aria-label']).filter((l) => l !== HOSTED_NAME.plugins), [name])
    })
  }
  for (const [label, hosted, want] of NAME_ROWS) {
    rowCase(sdk, 'HOSTED-ROW-NAME-DT-01', label, 'the snapshot states ' + JSON.stringify(hosted) + ' → one hosted Fishball row labelled ' + JSON.stringify(want), async (t) => {
      const { page } = await world(t, sdk, { host: { hosted }, quickAccess: false })
      assert.ok(await page.waitFor(() => hostedRows(page).length === 1), 'hosted rows: ' + hostedRows(page).length)
      assert.ok(await page.waitFor(() => labelOf(hostedRows(page)[0]) === want), 'row label: ' + JSON.stringify(labelOf(hostedRows(page)[0])))
    })
  }
  // No hosted entry (null): the requirement fixes the fallback label, not whether the row shows, so only a shown row is checked.
  rowCase(sdk, 'HOSTED-ROW-NAME-DT-01', 'no hosted entry (null)', 'the snapshot states hosted null → any hosted Fishball row is labelled "Fishball"', async (t) => {
    const { page } = await world(t, sdk, { host: { hosted: null }, quickAccess: false })
    await page.settle()
    for (const entry of hostedRows(page)) assert.equal(labelOf(entry), HOSTED_NAME.fallback)
  })
  rowCase(sdk, 'HOSTED-ROW-NAME-ST-01', '鱼丸 → renamed → nameless → hidden → shown named', 'in the host\'s real sidebar the row reads 鱼丸, follows a rename to Navigator, falls back to Fishball for a null name, leaves while show is false and comes back named 鱼丸', async (t) => {
    const { w, page } = await world(t, sdk, { host: { hosted: shown(HOSTED_NAME.name) }, quickAccess: false })
    const sidebar = await mountNativeSidebar(t, sdk, page, HOSTED_NAME.plugins)
    /** The visible labels of the sidebar rows other than the reference row, after the host re-reads its slot. */
    const labels = async () => { await sidebar.sync(); return sidebar.buttons().map((b) => b.props['aria-label']).filter((l) => l !== HOSTED_NAME.plugins) }
    const expectLabels = async (want, what) => {
      let last
      const ok = await page.waitFor(async () => JSON.stringify(last = await labels()) === JSON.stringify(want))
      assert.ok(ok, what + ': sidebar rows ' + JSON.stringify(last))
    }
    await expectLabels([HOSTED_NAME.name], 'named')
    w.publishHosted(shown(HOSTED_NAME.renamed))
    await expectLabels([HOSTED_NAME.renamed], 'renamed')
    w.publishHosted(shown(null))
    await expectLabels([HOSTED_NAME.fallback], 'nameless')
    w.publishHosted({ show: false, url: null, name: HOSTED_NAME.name })
    await expectLabels([], 'hidden')
    w.publishHosted(shown(HOSTED_NAME.name))
    await expectLabels([HOSTED_NAME.name], 'shown again')
  })
}
