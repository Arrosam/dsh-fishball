/**
 * Requirement (6), the Add-ons tab: it renders the add-on slot of its host ('fishball.plugins.addon' on the plugin
 * page; the Settings window's 'fishball.settings.addon' is in ../native-fishball-settings.test.mjs) with the props
 * {registry, hosted, requestRestart}; requestRestart() in a hosted child shows the Restart needed bar. The task
 * board's card ([data-fishball-addon="fishball-taskboard"]) appears only while the fishball-taskboard row exists
 * (DSH's plugin manager lists it among a bundle's rows).
 * Requirement (7), the Plugins tab: the installed, non-official bundles, each with its switch; fishball-core shows
 * Built in and no switch; a switch turns its bundle on or off through DSH's plugin manager. A bundle that is not
 * enabled and whose every row id is also a row of some enabled bundle (a member fishball-core carries, e.g.
 * fishball-heartbeat) is not listed; an enabled bundle is always listed.
 *
 * Techniques: DT (host hosted / not → props and the bar; taskboard row present / absent → card; member enabled /
 * not × every row carried / not → listed), EP (bundle partitions: core, installed non-official, official, not
 * installed), UC (a switch toggled).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { ADDON, CORE, FIXTURE, MARK, ROUTE, TAB, WORD } from './constants.mjs'
import { loadSettings, settingsWorld, show, textOf } from './page.mjs'

/** A DSH BundleInfo (test data: only the fields the page may read). */
const bundle = (name, extra = {}) => ({ name, official: false, availability: 'profile', version: '1.0.0', enabled: true, installed: true, optional: false, removable: true, rows: [], overrides: [], ...extra })
const TASKBOARD = () => bundle(ADDON.taskboardRow, { rows: [{ rowId: ADDON.taskboardRow, moduleName: ADDON.taskboardRow, entryId: FIXTURE.entry }] })
/** A member bundle's rows: one an enabled carrier also inserts (as fishball-core inserts fishball-heartbeat), one only it has. */
const MEMBER = Object.freeze({ bundle: 'fbtest-member', carriedRow: 'fbtest-member', ownRow: 'fbtest-member-own' })
const rowsOf = (...rowIds) => rowIds.map((rowId) => ({ rowId }))
/** The test occupant's marker in an add-on slot. */
const OCCUPANT = 'data-fbtest-addon'

/** A page whose plugin manager lists bundles (and the task board's plugin entry), with add-on occupants recorded. */
async function addonsPage(t, { hosted = false, bundles = [], tab = TAB.addons, prepare } = {}) {
  const world = settingsWorld({ hosted })
  prepare?.(world)
  world.manager.bundles = bundles
  world.manager.plugins = [{ entryId: FIXTURE.entry, enabled: true, patchId: FIXTURE.entry }]
  world.launch = { requestedPort: null, port: FIXTURE.busyPort, busy: false, trustedHost: null }
  const seen = { [ADDON.pluginSlot]: [], [ADDON.settingsSlot]: [] }
  for (const slot of Object.keys(seen)) {
    world.services.slots.register({ name: slot, id: FIXTURE.addon }, (props) => { seen[slot].push(props); return world.React.createElement('div', { [OCCUPANT]: slot }) })
  }
  const page = await loadSettings(t, world)
  await page.openPlugin()
  await page.selectTab(tab)
  return { page, seen }
}

export function registerAddonCases() {
  for (const hosted of [true, false]) {
    caseTest('SET4-ADD-DT-01', hosted ? 'hosted' : 'standalone', 'the plugin page Add-ons tab renders the occupants of ' + ADDON.pluginSlot + ' (not ' + ADDON.settingsSlot + ') with {registry, hosted: ' + hosted + ', requestRestart}; requestRestart() ' + (hosted ? 'shows' : 'shows no') + ' Restart needed bar', async (t) => {
      const { page, seen } = await addonsPage(t, { hosted })
      assert.deepEqual(page.byAttr(OCCUPANT).map((n) => n.props[OCCUPANT]), [ADDON.pluginSlot])
      assert.equal(seen[ADDON.settingsSlot].length, 0)
      const props = seen[ADDON.pluginSlot].at(-1)
      for (const key of ADDON.props) assert.ok(key in props, 'no prop ' + key)
      assert.equal(props.hosted, hosted)
      assert.equal(typeof props.requestRestart, 'function')
      props.requestRestart()
      await page.settled()
      const bar = page.byAttr(MARK.restart).find((n) => page.shown(n))
      assert.equal(Boolean(bar), hosted)
      if (hosted) assert.ok(page.text([bar]).includes(WORD.restartNeeded))
    })
  }
  for (const [part, bundles, present] of [['row present', [TASKBOARD()], true], ['row absent', [bundle(FIXTURE.plugin)], false]]) {
    caseTest('SET4-ADD-DT-02', part, 'the fishball-taskboard ' + part + ' → its Add-ons card is ' + (present ? 'shown' : 'absent'), async (t) => {
      const { page } = await addonsPage(t, { bundles })
      assert.equal(page.byAttr(MARK.addon, ADDON.taskboardRow).length, present ? 1 : 0)
    })
  }

  // The owner's report (2026-12-07): after a pick the Auto-update model select still showed "—" (saved, never re-read).
  const TB = ADDON.taskboard
  const PICKED = Object.freeze({ provider: 'fbtest-provider', model: 'fbtest-model' })
  const PICKED_LABEL = 'FB Test / FB Test Model'
  /** The task board's routes over one stored updater model, which a settings POST replaces. */
  const taskboardRoutes = (stored) => (world) => {
    const ok = (json) => ({ status: ROUTE.ok, json })
    world.route(TB.board, () => ok({ ok: true, updater: { model: stored } }), { method: ROUTE.get })
    world.route(TB.models, () => ok({ ok: true, models: [{ ...PICKED, providerName: 'FB Test', name: 'FB Test Model' }] }), { method: ROUTE.get })
    world.route(TB.settings, (call) => { stored = call.json()[TB.modelKey]; return ok({ ok: true }) }, { method: ROUTE.post })
  }
  const shownModel = (page) => {
    const select = page.byAttr(MARK.model, TB.field)[0]
    return textOf(page.within(select, (n) => n.tag === 'option' && n.props.value === select.props.value)[0] ?? '')
  }
  for (const [part, stored, choose, expected] of [
    ['off → a model', null, PICKED_LABEL, PICKED_LABEL],
    ['a model → off', PICKED, TB.off, TB.off],
  ]) {
    caseTest('SET4-ADD-ST-01', part, 'picking "' + choose + '" in the task board card\'s Auto-update model posts it and the select then shows "' + expected + '"', async (t) => {
      const { page } = await addonsPage(t, { bundles: [TASKBOARD()], prepare: taskboardRoutes(stored) })
      await page.until(() => shownModel(page) === (stored ? PICKED_LABEL : TB.off))
      const select = page.byAttr(MARK.model, TB.field)[0]
      const option = page.within(select, (n) => n.tag === 'option' && textOf(n) === choose)[0]
      select.props.onChange({ target: { value: option.props.value } })
      await page.settled()
      assert.deepEqual(page.posts(TB.settings), [{ [TB.modelKey]: choose === TB.off ? null : PICKED }])
      await page.until(() => shownModel(page) === expected)
      assert.equal(shownModel(page), expected)
    })
  }

  caseTest('SET4-PLG-EP-01', 'bundle partitions', 'Plugins lists only installed non-official bundles, in order: fishball-core with Built in and no switch, every other with its switch showing its state', async (t) => {
    const bundles = [bundle(CORE.bundle), bundle(FIXTURE.officialPlugin, { official: true }), bundle(FIXTURE.plugin, { enabled: false }), bundle(FIXTURE.notInstalled, { installed: false })]
    const { page } = await addonsPage(t, { bundles, tab: TAB.plugins })
    const items = page.byAttr(MARK.plugin)
    assert.deepEqual(items.map((n) => n.props[MARK.plugin]), [CORE.bundle, FIXTURE.plugin])
    const switchOf = (item) => page.within(item, (n) => n.props[MARK.primitive] === MARK.switch)[0]
    assert.ok(page.text([items[0]]).includes(WORD.builtIn), 'core is not Built in')
    assert.equal(switchOf(items[0]), undefined, 'core has a switch')
    assert.equal(switchOf(items[1])?.props.checked, false, show(switchOf(items[1])?.props))
  })
  for (const [part, enabled, rowIds, listed] of [
    ['disabled, every row carried', false, [MEMBER.carriedRow], false],
    ['disabled, a row not carried', false, [MEMBER.carriedRow, MEMBER.ownRow], true],
    ['enabled, every row carried', true, [MEMBER.carriedRow], true],
  ]) {
    caseTest('SET4-PLG-DT-01', part, 'a member bundle ' + part + ' by the enabled fishball-core → Plugins ' + (listed ? 'lists it with its switch showing ' + enabled : 'does not list it'), async (t) => {
      const bundles = [bundle(CORE.bundle, { rows: rowsOf(CORE.bundle, MEMBER.carriedRow) }), bundle(MEMBER.bundle, { enabled, rows: rowsOf(...rowIds) })]
      const { page } = await addonsPage(t, { bundles, tab: TAB.plugins })
      assert.deepEqual(page.byAttr(MARK.plugin).map((n) => n.props[MARK.plugin]), listed ? [CORE.bundle, MEMBER.bundle] : [CORE.bundle])
      if (!listed) return
      const toggle = page.within(page.byAttr(MARK.plugin, MEMBER.bundle)[0], (n) => n.props[MARK.primitive] === MARK.switch)[0]
      assert.equal(toggle?.props.checked, enabled, show(toggle?.props))
    })
  }
  caseTest('SET4-PLG-UC-01', 'switch', 'turning a plugin switch on asks the plugin manager of DSH to enable that bundle', async (t) => {
    const { page } = await addonsPage(t, { bundles: [bundle(CORE.bundle), bundle(FIXTURE.plugin, { enabled: false })], tab: TAB.plugins })
    const item = page.byAttr(MARK.plugin, FIXTURE.plugin)[0]
    page.within(item, (n) => n.props[MARK.primitive] === MARK.switch)[0].props.onChange(true)
    await page.settled()
    assert.deepEqual(page.world.manager.calls.filter((c) => c.name === 'setBundleEnabled').map((c) => c.args), [[FIXTURE.plugin, true]])
  })
}
