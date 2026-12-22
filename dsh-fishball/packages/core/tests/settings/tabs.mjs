/**
 * Requirement (1): the page is five tabs, General / Connections / Approvals & wake / Add-ons / Plugins
 * ([data-settings-tab]), with the active section's purpose line under the tabs and one tabpanel.
 *
 * Residue (lead, 2026-12-22, R7): the Sidebar logo setting is gone from the page's copy in both languages; General's
 * purpose line names the main session's appearance instead.
 *
 * Techniques: EP (the tab list and the first tab's panel; the page's languages), ST (each tab selected in turn → its panel).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { caseTest } from 'fishball-test-helpers/cases'
import { RETIRED_LOGO, SUBJECT, TABS } from './constants.mjs'
import { settingsPage, textOf } from './page.mjs'

/** The tabpanel's role and its purpose line (the panel's first paragraph). */
function panelOf(page) {
  const panel = page.panel()
  const purpose = page.within(panel, (n) => n.tag === 'p')[0]
  return { role: panel.props.role, purpose: purpose ? textOf(purpose) : null }
}

export function registerTabCases() {
  caseTest('SET4-TAB-EP-01', 'five tabs', 'five tabs in order with their labels; the first (General) is selected and its tabpanel carries General\'s purpose line', async (t) => {
    const page = await settingsPage(t)
    assert.deepEqual(page.tabs().map((tab) => [tab.props['data-settings-tab'], textOf(tab)]), TABS.map((tab) => [tab.id, tab.label]))
    assert.deepEqual(page.activeTab(), [TABS[0].id])
    assert.deepEqual(panelOf(page), { role: 'tabpanel', purpose: TABS[0].purpose })
  })
  caseTest('SET4-TAB-ST-01', 'each tab', 'selecting each tab in turn (nothing staged) makes it the one selected tab, and the tabpanel shows that section\'s purpose line', async (t) => {
    const page = await settingsPage(t)
    for (const tab of [...TABS.slice(1), TABS[0]]) {
      await page.selectTab(tab.id)
      assert.deepEqual(page.activeTab(), [tab.id])
      assert.deepEqual(panelOf(page), { role: 'tabpanel', purpose: tab.purpose }, tab.id)
    }
  })
  for (const [lang, named] of Object.entries(RETIRED_LOGO.replacedBy)) {
    caseTest('SET4-TAB-EP-02', 'no logo copy, ' + lang, 'in ' + lang + ' General\'s purpose line names ' + named + ', and no tab shows the retired Sidebar logo wording', async (t) => {
      const page = await settingsPage(t, { lang })
      assert.ok(panelOf(page).purpose.includes(named), panelOf(page).purpose)
      for (const tab of TABS) {
        await page.selectTab(tab.id)
        assert.deepEqual(page.visibleStrings().filter((text) => RETIRED_LOGO.words.test(text)), [], tab.id)
      }
    })
  }
  caseTest('SET4-TAB-EP-03', 'no logo keys', 'the page\'s shipped scripts hold neither the retired copy keys nor their wording (a tooltip is drawn only on hover)', () => {
    for (const file of SUBJECT.pageScripts) {
      const source = fs.readFileSync(file, 'utf8')
      for (const residue of [RETIRED_LOGO.words, RETIRED_LOGO.keys]) assert.equal(residue.exec(source)?.[0], undefined, file)
    }
  })
}
