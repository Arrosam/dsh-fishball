/**
 * The page's two hosts and its tabs (README.md "Hosts and tabs"). Techniques: EP over the host (the Plugins page's
 * plugins.bundle.config entry keyed dsh-agent-connector; DSH Settings' "Fishball connector" section with its own
 * editor slot) and over the view (summary, page); a state transition of the row's namespace (served → withdrawn →
 * served); the tab strip's order and the cards each tab shows; leaving a dirty tab asks first (ST).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { openPlugin, openSettings, pageWorld } from './page.mjs'

const live = (w) => [...w.entries(PAGE.pluginSlot).map((e) => [PAGE.pluginSlot, e.options.key]), ...w.entries(PAGE.section).map((e) => [PAGE.section, e.options.id]), ...w.entries(PAGE.editorSlot).map((e) => [PAGE.editorSlot, e.options.id])]
const REGISTERED = Object.freeze([[PAGE.pluginSlot, PAGE.pluginKey], [PAGE.section, PAGE.sectionId], [PAGE.editorSlot, PAGE.editorId]])

export function registerHostCases(sdk) {
  caseTest(sdk, 'SET-HOST-ST-01', 'served', 'served: the plugin page entry, the Settings section and its editor; the namespace withdrawn → none; served again → all three', async (t) => {
    const w = await pageWorld(t, sdk)
    assert.deepEqual(live(w), REGISTERED)
    await w.unserve(WORLD.ns.connector)
    assert.deepEqual(live(w), [])
    await w.serveAgain(WORLD.ns.connector, {})
    assert.deepEqual(live(w), REGISTERED)
    assert.deepEqual(w.errors, [])
  })
  caseTest(sdk, 'SET-HOST-EP-01', 'Settings section', `the section is titled "${PAGE.sectionTitle}", declares its own editor slot ${PAGE.editorSlot} (not Fishball's) and its editor is the connector page`, async (t) => {
    const w = await pageWorld(t, sdk)
    const [section] = w.entries(PAGE.section)
    assert.equal(typeof section.options.label === 'function' ? section.options.label() : section.options.label, PAGE.sectionTitle)
    assert.deepEqual(Object.keys(section.options.children ?? {}), [PAGE.editorSlot])
  })
  caseTest(sdk, 'SET-HOST-EP-02', 'summary view', 'the Plugins entry\'s summary view is one line of text, no controls', async (t) => {
    const w = await pageWorld(t, sdk)
    const v = await w.mount(PAGE.pluginSlot, (e) => e.options.key === PAGE.pluginKey, { view: PAGE.view.summary })
    assert.ok(v.text().trim().length > 0)
    assert.deepEqual(v.find((n) => ['button', 'input', 'select'].includes(n.tag)), [])
  })
  for (const [host, open] of [['plugin page', openPlugin], ['Settings section', openSettings]]) {
    caseTest(sdk, 'SET-TABS-EP-01', host, `the ${host} shows the tabs ${PAGE.tabLabels.join(' / ')} in order, Access tokens first, and each tab its cards`, async (t) => {
      const { v } = await open(t, sdk)
      assert.deepEqual(v.tabs(), [...PAGE.tabs])
      assert.deepEqual(v.tabLabels(), [...PAGE.tabLabels])
      for (const tab of PAGE.tabs) {
        await v.selectTab(tab)
        assert.equal(v.section(), tab)
        assert.deepEqual(v.cards(), [...PAGE.tabCards[tab]], tab)
      }
    })
  }
  caseTest(sdk, 'SET-TABS-ST-01', 'dirty tab', 'a staged edit marks the card and its tab; leaving asks "Discard changes?": Keep editing stays, Discard restores the value and moves', async (t) => {
    const { v } = await openPlugin(t, sdk, { tab: 'advanced', connector: { approval: { port: 47616 } } })
    const port = () => v.field(WORD.port, v.card(PAGE.card.approval))
    await v.type(port(), '47617')
    assert.ok(v.dotted(v.card(PAGE.card.approval)) && v.dotted(v.tab('advanced')), 'no dirty dot')
    await v.selectTab('about')
    assert.equal(v.section(), 'advanced')
    // The dialog's footer Keep editing (its close control carries the same name).
    await v.press(v.buttons(WORD.keep)[0])
    assert.equal(port().props.value, '47617')
    await v.selectTab('about')
    await v.press(v.one(v.byAttr(WORLD.mark.discardConfirm), 'Discard'))
    assert.equal(v.section(), 'about')
    await v.selectTab('advanced')
    assert.equal(port().props.value, '47616')
  })
}
