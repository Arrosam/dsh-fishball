/**
 * The two hosts of core's one settings page (settings redesign, IMPLEMENTATION.md "Shared settings kit"; design
 * README §1): DSH's Settings window (Settings → Fishball, the settings.section entry that renders core's editor)
 * and DSH's Plugins page (Plugins → fishball-core). Both show the same tabbed page; each renders its own add-on
 * slot (requirement 6: 'fishball.settings.addon' in the Settings window, 'fishball.plugins.addon' on the plugin
 * page); a value saved in one host is the value the other shows (one namespace); the Settings window offers
 * Plugin details (closes Settings, opens core's bundle) only when DSH's plugin navigation exists.
 *
 * Techniques: UC (open Settings → Fishball), DT (host → its add-on slot), ST (save in one host → read in the
 * other), EP (plugin navigation present / absent).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ADDON, CARD, CORE, DSH, FIXTURE, MARK, PATH, TAB, TABS, WORD } from './settings/constants.mjs'
import { loadSettings, set, settingsWorld, textOf } from './settings/page.mjs'

const DETAILS = 'Plugin details'
const OCCUPANT = 'data-fbtest-addon'
const STORED_URL = 'https://owner.example/old.json'
const NEW_URL = 'https://owner.example/new.json'

/** A page with core installed in the plugin manager and one test occupant in each add-on slot. */
async function hostsPage(t, { navigation = true } = {}) {
  const world = settingsWorld({ navigation, core: { connect: { clientMetadataUrl: STORED_URL } } })
  world.manager.bundles = [{ name: CORE.bundle, official: false, availability: 'profile', installed: true, enabled: true, rows: [], overrides: [] }]
  for (const slot of [ADDON.settingsSlot, ADDON.pluginSlot]) {
    world.services.slots.register({ name: slot, id: FIXTURE.addon }, () => world.React.createElement('div', { [OCCUPANT]: slot }))
  }
  return loadSettings(t, world)
}
const WINDOW = DSH.settingsSection
const details = (page) => page.find((n) => (n.tag === 'button' || n.tag === 'a') && textOf(n).trim() === DETAILS, page.tree(WINDOW))
const metadataField = (page, nodes) => page.field(page.find((n) => n.props[MARK.card] === CARD.advanced, nodes)[0], WORD.label.clientMetadataUrl)

caseTest('SET4-HOSTS-UC-01', 'Settings window', "Settings → Fishball shows core's page once, with the five tabs; opening it writes nothing", async (t) => {
  const page = await hostsPage(t)
  await page.openWindow()
  assert.equal(page.byAttr(MARK.page, undefined, page.tree(WINDOW)).length, 1)
  assert.deepEqual(page.tabs().map((tab) => textOf(tab)), TABS.map((tab) => tab.label))
  assert.deepEqual(page.world.mutations, [])
  assert.deepEqual(page.world.errors, [])
})
for (const [host, slot] of [['Settings window', ADDON.settingsSlot], ['plugin page', ADDON.pluginSlot]]) {
  caseTest('SET4-HOSTS-DT-01', host, 'the ' + host + ' Add-ons tab renders the occupants of ' + slot + ' only', async (t) => {
    const page = await hostsPage(t)
    await (host === 'plugin page' ? page.openPlugin() : page.openWindow())
    await page.selectTab(TAB.addons)
    assert.deepEqual(page.byAttr(OCCUPANT).map((n) => n.props[OCCUPANT]), [slot])
  })
}
caseTest('SET4-HOSTS-ST-01', 'one namespace', "a client metadata URL saved in the Settings window is what the plugin page shows, written once to core's namespace", async (t) => {
  const page = await hostsPage(t)
  await page.openWindow()
  await page.selectTab(TAB.connections)
  await page.type(metadataField(page, page.tree(WINDOW)), NEW_URL)
  await page.press(page.find((n) => n.props[MARK.save] !== undefined && page.shown(n), page.tree(WINDOW))[0])
  await page.unmount(WINDOW)
  await page.openPlugin()
  await page.selectTab(TAB.connections)
  assert.equal(metadataField(page, page.tree()).props.value, NEW_URL)
  assert.deepEqual(page.writes(), [{ ns: CORE.namespace, ops: [set(PATH.clientMetadataUrl, NEW_URL)] }])
})
caseTest('SET4-HOSTS-EP-01', 'navigation', 'with DSH plugin navigation, Plugin details closes Settings and opens the fishball-core bundle', async (t) => {
  const page = await hostsPage(t)
  await page.openWindow()
  assert.equal(details(page).length, 1)
  await page.press(details(page)[0])
  assert.equal(page.world.closed, 1)
  assert.deepEqual(page.world.openBundle, [CORE.bundle])
})
caseTest('SET4-HOSTS-EP-01', 'no navigation', 'without plugin navigation there is no Plugin details, and the page is still there and editable', async (t) => {
  const page = await hostsPage(t, { navigation: false })
  await page.openWindow()
  assert.equal(details(page).length, 0)
  await page.selectTab(TAB.connections)
  assert.equal(metadataField(page, page.tree(WINDOW)).props.value, STORED_URL)
})