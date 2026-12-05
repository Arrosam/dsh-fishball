/**
 * What every CHILD-PLUGINS area shares: the suite's mode launches (one composition per mode), a fresh
 * child page per case, one drawn page state read back from Chromium, and the visibility assertions.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { BROWSER, chromeBinary, stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BUNDLES, DETAIL_ACTION, DSH, LANG, MODE, NOTICE, TABS, VERSIONS } from './constants.mjs'
import { ModeFixtureHelper, childPage, moduleClasses, pageBody, panelMark, show, tabMark, versionMark } from './subject.mjs'

const json = (value) => JSON.stringify(value)
export const ADD = Object.freeze(['addGroup', 'addPrimary', 'addMore'])
export const DETAIL_KEPT = Object.freeze(['crumb', 'detailTitle', 'switch', 'detailAction'])
/** R2 follow-up: a bundle page with every Update control DSH draws (the head's two and the Versions rows). */
export const FULL_PAGE = Object.freeze({ headVersion: VERSIONS.head, versions: VERSIONS.newer.map((version) => ({ version })), installed: VERSIONS.installed })
export const updateMarks = (pkg) => [...(pkg.headUpdate === false ? [] : ['update']), ...(pkg.headVersion === undefined ? [] : ['headVersion']), ...(pkg.versions ?? []).map((v) => versionMark(v.version))]
export const fullPkg = (detailAction = DETAIL_ACTION) => ({ ...BUNDLES[0], ...FULL_PAGE, detailAction })
export const count = (text, part) => text.split(part).length - 1
export const notices = (seen) => ({ en: count(seen.notice, NOTICE.en), zh: count(seen.notice, NOTICE.zh) })

/** Draw one page state with the page's current words and sheets, and read what Chromium shows. */
export async function view(page, lang, options = {}) {
  const words = page.words()
  const cls = moduleClasses(page.dshSheets())
  const tabs = (options.tabs ?? []).map((tab) => (tab === DSH.discoverId ? { id: DSH.discoverId, label: words.discover } : tab))
  const seen = await show(page.sheets(), pageBody({ t: words.t, cls, ...options, tabs }), lang)
  return { ...seen, notice: [seen.text, ...seen.generated].join('\n') }
}
const visibleAs = (expected) => (seen, names, why) => {
  for (const name of names) assert.equal(seen.visible[name], expected, why + ': ' + name + ' should be ' + (expected ? 'visible' : 'hidden') + '; seen ' + json(seen.visible))
}
export const hidden = visibleAs(false)
export const shown = visibleAs(true)
/** The tab bar's visibility. */
export const bar = (seen, visible, why) => visibleAs(visible)(seen, ['tabs'], why)

/** The R2 list and detail controls in one language, as drawn by DSH in that language. */
export async function assertInstallEntriesHidden(page, lang, why) {
  const list = await view(page, lang)
  hidden(list, ADD, why)
  shown(list, ['refresh', 'title'], why)
  const tabs = await view(page, lang, { tabs: [DSH.discoverId, TABS.other] })
  hidden(tabs, [tabMark(DSH.discoverId)], why)
  shown(tabs, ['tabs', tabMark(DSH.installedTab), tabMark(TABS.other.id)], why)
  hidden(await view(page, lang, { tabs: [DSH.discoverId, TABS.other], selected: DSH.discoverId }), [panelMark(DSH.discoverId)], why)
  const pkg = fullPkg()
  const detail = await view(page, lang, { view: 'detail', pkg })
  hidden(detail, ['uninstall', ...updateMarks(pkg)], why)
  shown(detail, DETAIL_KEPT, why)
}

/**
 * The suite: `cpTest` (skips without Chromium), `launched(mode)` (checked: the composed row runs exactly
 * in an instance-run child), `pageOf(lang, mode)` a fresh page of that mode, `inJa()` an en page switched to ja.
 */
export function childPluginSuite() {
  after(stopBrowser)
  const options = chromeBinary() ? {} : { skip: BROWSER.skipNoChrome }
  const modes = new ModeFixtureHelper()
  async function launched(mode) {
    const run = await modes.launch(mode)
    assert.equal(run.runs, mode === MODE.instanceRun, 'precondition: core\'s patch runs fishball-child-plugins ' + (run.runs ? 'in' : 'outside') + ' ' + mode.name)
    return run
  }
  const pageOf = async (lang, mode = MODE.instanceRun) => childPage(await launched(mode), { lang })
  return {
    launched, pageOf,
    cpTest: (id, row, title, fn) => caseTest(id, row, title, options, fn),
    async inJa() { const page = await pageOf(LANG.en); page.addLanguage(LANG.ja); await page.setLang(LANG.ja.id); return page },
  }
}
