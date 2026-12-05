/**
 * The members' Configure pages (plugins.row.config, keyed dsh-agent-connector#<row>) over the shared world
 * (../support/settings-world.mjs), and their staged cards (../support/staged.mjs).
 */
import { settingsWorld } from '../support/settings-world.mjs'
import { stagedCard } from '../support/staged.mjs'
import { PAGE, WORLD } from '../support/settings-constants.mjs'

/** Only `row` served (the connector row not), at `values`; its Configure page opened. */
export async function openConfigure(t, sdk, row, values = {}, options = {}) {
  const w = await settingsWorld(t, { sdk, connector: null, members: { [row]: values }, ...options })
  const v = await w.mount(PAGE.rowSlot, (e) => e.options.key === PAGE.rowKey(row), { view: PAGE.view.page })
  return { w, v }
}

/** A card of a member row: fields by their label, or by `attr` (a data attribute naming the field). */
export function memberCard(w, v, k, row, attr) {
  return stagedCard(w, v, k, row, (card, name) => (attr ? v.one(v.byAttr(attr, name, card), name) : v.field(name, card)))
}

export const ROW = Object.freeze({ watchdog: WORLD.ns.watchdog, adapter: WORLD.ns.adapter })
