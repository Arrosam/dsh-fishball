// Compare real DSH sidebar clicks with the hosted action behind Plugins → Open Fishball.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forEachVersion, caseName } from 'dsh-connector-test-helpers/cases'
import { assertFramed, mountMain, one, world } from './draw/cases.mjs'
import { FIXTURE, SLOT, TAG, WAIT, WINDOW } from './draw/constants.mjs'
import { mountNativeSidebar } from './draw/native-sidebar.mjs'
import { byTag, press } from './draw/world.mjs'

const NAV = Object.freeze({ hosted: 'Fishball', plugins: 'Plugins', label: 'aria-label' })
const URL_STATES = Object.freeze([
  { label: 'blank', url: null },
  { label: 'set', url: WINDOW.url },
  { label: 'cleared', url: null },
])

forEachVersion((sdk) => {
  test(caseName(sdk, 'HOSTED-SIDEBAR', 'blank → set → cleared', 'Fishball always opens the hosted destination; connector quick access opens only its configured URL'), { timeout: WAIT.testMs }, async (t) => {
    const { w, page } = await world(t, sdk, { quickAccess: false })
    const sidebar = await mountNativeSidebar(t, sdk, page, NAV.plugins)
    const goToPlugins = () => press(page, one(sidebar.buttons(NAV.plugins), NAV.plugins))

    // This uses the instance settings action's public portal service. Tickets are one-time URLs,
    // so compare the selected panel and check each frame against its own hosted admission.
    const fromSettings = await mountMain(page)
    const hostedPanel = page.activePanel()
    assert.notEqual((await assertFramed(page, fromSettings, w)).props.src, WINDOW.url)
    await fromSettings.unmount()
    await goToPlugins()

    for (const { label, url } of URL_STATES) {
      // Publish at the connector service seam; the real backend projects the update to the page.
      w.publishAccess(FIXTURE.fishball.key, url)
      const rows = () => sidebar.buttons().filter((button) => button.props[NAV.label] !== NAV.plugins)
      // Wait for the live snapshot to arrive, not for the expected sidebar row to appear.
      const quickPanel = WINDOW.id(FIXTURE.fishball.key)
      assert.ok(await page.waitFor(() => page.entries(SLOT.main).some((e) => e.options.key === quickPanel) === Boolean(url)), label + ': connector quick-access panel follows the URL')
      await sidebar.sync()
      assert.ok(sidebar.buttons(NAV.hosted).length > 0, label + ': built-in Fishball row is missing')
      const count = rows().length
      assert.equal(count, url ? 2 : 1, label + ': only the connector row is URL-gated')

      const destinations = []
      for (let i = 0; i < count; i++) {
        // The paired agent may also be named Fishball. Click both native rows rather than
        // assuming their order or requiring a specific cosmetic label for quick access.
        const rowLabel = rows()[i].props[NAV.label]
        const admissions = w.child.admissions.length
        await press(page, rows()[i])
        const selected = page.activePanel()
        assert.ok(selected === hostedPanel || (url && selected === quickPanel), label + ': unexpected destination ' + selected)
        const view = await page.mount(SLOT.main, {}, (entry) => entry.options.key === selected)
        if (selected === hostedPanel) {
          assert.equal(rowLabel, NAV.hosted, label + ': the Fishball row opens the same panel as Open Fishball')
          const frame = await assertFramed(page, view, w)
          assert.notEqual(frame.props.src, WINDOW.url, label + ': hosted Fishball must not load the configured URL')
        } else {
          assert.equal(one(byTag(view.tree(), TAG.iframe), 'connector quick-access frame').props.src, url)
          assert.equal(w.child.admissions.length, admissions, 'connector quick access does not admit to the hosted child')
        }
        destinations.push(selected)
        await view.unmount()
        await goToPlugins()
      }
      assert.deepEqual(destinations.sort(), (url ? [hostedPanel, quickPanel] : [hostedPanel]).sort(), label + ': each destination has its own sidebar row')
    }
  })
})
