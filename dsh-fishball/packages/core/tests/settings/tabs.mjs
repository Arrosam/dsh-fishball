/**
 * Requirement (1): the page is five tabs, General / Connections / Approvals & wake / Add-ons / Plugins
 * ([data-settings-tab]), with the active section's purpose line under the tabs and one tabpanel.
 *
 * Techniques: EP (the tab list and the first tab's panel), ST (each tab selected in turn → its panel).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { TABS } from './constants.mjs'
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
}
