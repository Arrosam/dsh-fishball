// R3: Discover is the one tab that hides; the tab bar hides only when Discover is the only extra tab.
import assert from 'node:assert/strict'
import { DSH, LANG, TABS } from './constants.mjs'
import { bar, hidden, shown, view } from './fixture.mjs'
import { panelMark, tabMark } from './subject.mjs'

/** DT rules 3–6 and the three-tab boundary: [tabs], selected. */
const WITH_OTHER = Object.freeze([
  ['03 on Installed', [DSH.discoverId, TABS.other], DSH.installedTab],
  ['04 on the other tab', [DSH.discoverId, TABS.other], TABS.other.id],
  ['05 on Discover', [DSH.discoverId, TABS.other], DSH.discoverId],
  ['06 Discover last', [TABS.other, DSH.discoverId], DSH.installedTab],
  ['07 three extra tabs', [DSH.discoverId, TABS.other, TABS.other2], DSH.installedTab],
])

export function registerTabCases({ cpTest, pageOf }) {
  const enView = async (options) => view(await pageOf(LANG.en), LANG.en, options)
  cpTest('CP-R3-01', '[Discover] on Installed', 'Discover the only extra tab, Installed selected: the tab bar is hidden', async () => {
    const seen = await enView({ tabs: [DSH.discoverId] })
    bar(seen, false, 'rule 1')
    shown(seen, [panelMark(DSH.installedTab)], 'rule 1')
  })
  cpTest('CP-R3-02', '[Discover] on Discover', 'Discover selected: the bar and Installed stay reachable; Discover and its panel are hidden', async () => {
    const seen = await enView({ tabs: [DSH.discoverId], selected: DSH.discoverId })
    bar(seen, true, 'rule 2')
    shown(seen, [tabMark(DSH.installedTab)], 'rule 2')
    hidden(seen, [tabMark(DSH.discoverId), panelMark(DSH.discoverId)], 'rule 2')
  })
  cpTest('CP-R3-03…07', WITH_OTHER.map(([row]) => row.slice(3)).join(', '), 'another contributed tab present: only Discover hides', async () => {
    const page = await pageOf(LANG.en)
    for (const [row, tabs, selected] of WITH_OTHER) {
      const seen = await view(page, LANG.en, { tabs, selected })
      bar(seen, true, row)
      shown(seen, [tabMark(DSH.installedTab), ...tabs.filter((tab) => tab !== DSH.discoverId).map((tab) => tabMark(tab.id))], row)
      hidden(seen, [tabMark(DSH.discoverId)], row)
      if (selected === DSH.discoverId) hidden(seen, [panelMark(DSH.discoverId)], row)
      else shown(seen, [panelMark(selected)], row)
    }
  })
  cpTest('CP-R3-08', '[other] alone', 'no Discover: the bar and every tab stay', async () => {
    const seen = await enView({ tabs: [TABS.other] })
    bar(seen, true, 'rule 7')
    shown(seen, [tabMark(DSH.installedTab), tabMark(TABS.other.id)], 'rule 7')
  })
  cpTest('CP-R3-09', 'alone, beside Discover', 'a contributed tab whose id ends in "-discover" is not Discover: it and the bar stay', async () => {
    const page = await pageOf(LANG.en)
    for (const [row, tabs] of [['alone', [TABS.nearMiss]], ['beside Discover', [DSH.discoverId, TABS.nearMiss]]]) {
      const seen = await view(page, LANG.en, { tabs })
      bar(seen, true, row)
      shown(seen, [tabMark(TABS.nearMiss.id)], row)
      if (tabs.includes(DSH.discoverId)) hidden(seen, [tabMark(DSH.discoverId)], row)
    }
  })
  cpTest('CP-R3-10', 'Installed → Discover → Installed', 'the bar shows only while Discover is selected', async () => {
    const page = await pageOf(LANG.en)
    const states = []
    for (const selected of [DSH.installedTab, DSH.discoverId, DSH.installedTab]) states.push((await view(page, LANG.en, { tabs: [DSH.discoverId], selected })).visible.tabs)
    assert.deepEqual(states, [false, true, false])
  })
}
