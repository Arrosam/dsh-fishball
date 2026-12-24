/**
 * The page services a scripted DSH page provides to client plugins: dsh-test-support's `slots` and
 * `locale` (./page-services there), plus `layout` (panel info, selectPanel), which the connector's
 * pages use. Re-renders go through the React shim's `rerender`.
 */
import { pageServices as slotsAndLocale } from 'dsh-test-support/page-services'

export { FIBER, servedSource } from './boot.mjs'

/** @param shim - a createReactShim() instance; @param lang - the page language. */
export function pageServices(shim, lang) {
  let active = null
  const layout = {
    panelInfo: { getSnapshot: () => ({ activePanelId: active }), subscribe: () => () => {} },
    selectPanel(id) { active = id; shim.rerender() },
    toggleSidebar() {},
  }
  return { ...slotsAndLocale(shim, lang), layout }
}

/**
 * A method of DSH's `remote.pluginManager` as a page calls it: DSH's client API (dsh-api-gateway) refuses any
 * other argument count, so an optional argument has to be passed too.
 */
export const remoteMethod = (name, count, answer) => async (...args) => {
  if (args.length !== count) throw new Error(`client api: pluginManager/${name} expected ${count} argument(s), got ${args.length}`)
  return answer(...args)
}
