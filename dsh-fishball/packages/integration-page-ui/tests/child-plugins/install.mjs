// R2: DSH's install entries on the Plugins page (Add plugin, Discover, Uninstall, every Update) and the Host's rows.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { BUNDLES, CONTRIBUTED_UPDATE, DETAIL_ACTION, DSH, LANG, MODE, NOTICE, PAGE, VERSIONS } from './constants.mjs'
import { ADD, DETAIL_KEPT, FULL_PAGE, count, fullPkg, hidden, shown, updateMarks, view } from './fixture.mjs'
import { applyNodeHalf, hostRows, panelMark, patches, tabMark } from './subject.mjs'

/** R2 follow-up decision table: the bundle page's Update controls × busy. */
const UPDATE_PAGES = Object.freeze([
  ['head Update only', {}],
  ['head Update + Update to', { headVersion: VERSIONS.head }],
  ['head + Versions list', FULL_PAGE],
].flatMap(([name, parts]) => [false, true].map((busy) => [name + (busy ? ', busy' : ''), { ...BUNDLES[0], ...parts, busy, detailAction: DETAIL_ACTION }])))

export function registerInstallCases({ cpTest, pageOf, launched }) {
  cpTest('CP-R2-01…03', 'loaded, loading, menu open', 'instance-run: Add plugin, its group and its menu anchor stay hidden; the rest of the toolbar is not', async () => {
    const page = await pageOf(LANG.en)
    const loaded = await view(page, LANG.en)
    hidden(loaded, ADD, 'loaded list')
    shown(loaded, ['refresh', 'title', PAGE.toolbarMarker], 'loaded list')
    hidden(await view(page, LANG.en, { disabled: true }), ADD, 'loading list (disabled)')
    hidden(await view(page, LANG.en, { menuOpen: true }), ADD, 'menu open')
  })
  cpTest('CP-R2-04', BUNDLES.map((pkg) => pkg.row).join(', '), 'Uninstall is hidden on every bundle page; its other controls stay', async () => {
    const page = await pageOf(LANG.en)
    for (const pkg of BUNDLES) {
      const seen = await view(page, LANG.en, { view: 'detail', pkg: { ...pkg, detailAction: DETAIL_ACTION } })
      hidden(seen, ['uninstall', 'update'], pkg.title)
      shown(seen, DETAIL_KEPT, pkg.title)
    }
  })
  cpTest('CP-R2-05', 'standalone', 'without the row (standalone) the same page shows every control and no notice (the control row)', async () => {
    const page = await pageOf(LANG.en, MODE.standalone)
    const list = await view(page, LANG.en, { tabs: [DSH.discoverId] })
    shown(list, [...ADD, 'tabs', tabMark(DSH.discoverId)], 'standalone')
    assert.equal(count(list.notice, NOTICE.en), 0, 'standalone notice: ' + list.notice)
    shown(await view(page, LANG.en, { tabs: [DSH.discoverId], selected: DSH.discoverId }), [panelMark(DSH.discoverId)], 'standalone')
    const pkg = fullPkg()
    shown(await view(page, LANG.en, { view: 'detail', pkg }), ['uninstall', ...updateMarks(pkg), ...DETAIL_KEPT], 'standalone')
  })
  // Runs without Chromium: composition and the Node half only.
  caseTest('CP-R2-06', 'host', 'nothing on the Host refuses an install: DSH\'s plugin management rows are as DSH composes them, and the row\'s Node half reads no Host service', async () => {
    const { rows, rowDir } = await launched(MODE.instanceRun)
    assert.deepEqual(JSON.stringify(hostRows(rows)), JSON.stringify(hostRows(await patches.compose())), 'plugin management rows changed')
    const { read } = await applyNodeHalf(rowDir)
    assert.deepEqual(read, [], 'the Node half read ' + JSON.stringify(read))
  })
  // R2 follow-up: the Update controls run pnpm in the child. One row per mode over every page × busy state.
  for (const [mode, check, title] of [[MODE.instanceRun, hidden, 'every Update button is hidden; the other controls stay'], [MODE.standalone, shown, 'standalone shows every Update button']]) {
    cpTest('CP-R2-07', mode.name, title, async () => {
      const page = await pageOf(LANG.en, mode)
      for (const [row, pkg] of UPDATE_PAGES) {
        const seen = await view(page, LANG.en, { view: 'detail', pkg })
        check(seen, updateMarks(pkg), row)
        shown(seen, DETAIL_KEPT, row)
      }
    })
  }
  // CP-R2-08 (Update hidden in zh, ja, en → zh) is CP-R5-01, -04 and -02: each checks the full bundle page.
  cpTest('CP-R2-09', 'text only', 'a contributed action reading "Update notes" stays visible', async () => {
    const pkg = fullPkg(CONTRIBUTED_UPDATE)
    const seen = await view(await pageOf(LANG.en), LANG.en, { view: 'detail', pkg })
    shown(seen, DETAIL_KEPT, 'text only')
    hidden(seen, updateMarks(pkg), 'text only')
  })
}
