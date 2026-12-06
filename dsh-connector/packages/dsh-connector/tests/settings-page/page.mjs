/**
 * The settings-page area's openers over the shared world (../support/settings-world.mjs): the world with the
 * connector's namespace served (and both members, so every tab has its cards), and the page opened in either host.
 */
import { settingsWorld } from '../support/settings-world.mjs'
import { PAGE, WORLD } from '../support/settings-constants.mjs'

/** The world (options as settingsWorld's), the connector row and both members served. */
export const pageWorld = (t, sdk, options = {}) => settingsWorld(t, { sdk, members: { [WORLD.ns.adapter]: {}, [WORLD.ns.watchdog]: {} }, ...options })

/** Opens the page on the Plugins page (view page) at `tab`; answers {w, v}. */
export async function openPlugin(t, sdk, { tab, ...options } = {}) {
  const w = await pageWorld(t, sdk, options)
  const v = await w.mount(PAGE.pluginSlot, (e) => e.options.key === PAGE.pluginKey, { view: PAGE.view.page })
  await w.until(() => w.reads(WORLD.route.state) > 0)
  if (tab) await v.selectTab(tab)
  return { w, v }
}

/** Opens the page as the Settings section's editor (DSH renders the section's editor slot entry). */
export async function openSettings(t, sdk, { tab, ...options } = {}) {
  const w = await pageWorld(t, sdk, options)
  const v = await w.mount(PAGE.editorSlot, (e) => e.options.id === PAGE.editorId)
  await w.until(() => w.reads(WORLD.route.state) > 0)
  if (tab) await v.selectTab(tab)
  return { w, v }
}
