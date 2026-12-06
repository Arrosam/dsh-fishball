/**
 * fishball-heartbeat's add-on settings card (settings redesign, approved design on branch design/fb-exposed-url;
 * contracts in docs/design/settings-redesign/IMPLEMENTATION.md), as the lead relayed the requirements on 2026-12-06:
 * client.js loads client.settings-kit.js and registers one card in both add-on slots (order 10), always, and the
 * same card as its Configure page under 'fishball-heartbeat#fishball-heartbeat' and
 * 'fishball-core#fishball-heartbeat'; no Settings editor entry. Fields (copy.js labels): Interval (optional, empty
 * = off, whole 1…max timer), Most in a row (optional, ≥ 1), Compact above (optional, ≥ 1, empty = the default
 * 256000, shown as placeholder). client.js runs unread in fishball-test-helpers/addon-card.
 */
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { ADDON_PAGE, addonWorld, loadAddonPage } from 'fishball-test-helpers/addon-card'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')
const ROW = 'fishball-heartbeat'
// The largest delay setTimeout accepts (2^31 − 1 ms), in whole seconds (the row's max timer).
const MAX_TIMER_SECONDS = Math.floor((2 ** 31 - 1) / 1000)

export const CARD = Object.freeze({
  row: ROW,
  client: Object.freeze({ id: ROW, file: path.join(PACKAGE_DIR, 'client.js') }),
  order: 10,
  configureKeys: Object.freeze([ROW, 'fishball-core'].map((bundle) => ADDON_PAGE.rowKey(bundle, ROW)).sort()),
  /** copy.js fb.card.heartbeat. */
  title: 'Heartbeat',
  purpose: 'Keeps Fishball\'s prompt cache warm while it is idle, with short useful turns.',
  maxTimerSeconds: MAX_TIMER_SECONDS,
  compactDefault: 256_000,
})

/** The three fields: setting name and copy.js label. */
export const FIELD = Object.freeze({
  interval: Object.freeze({ name: 'intervalSeconds', label: 'Interval' }),
  inARow: Object.freeze({ name: 'maxConsecutive', label: 'Most in a row' }),
  compact: Object.freeze({ name: 'compactThresholdTokens', label: 'Compact above' }),
})

export const set = (field, value) => ({ op: 'set', path: [FIELD[field].name], value })
export const unset = (field) => ({ op: 'unset', path: [FIELD[field].name] })
export const show = (value) => JSON.stringify(value)
export const cardCase = (id, part, title, fn) => caseTest(id, part, title, { timeout: ADDON_PAGE.testMs }, fn)

/**
 * The loaded page with the card opened in an add-on slot (or under a Configure key).
 * @param options.user - the user's own layer of the row's namespace (the served value adds the compact default).
 * @param options.served - DSH serves the row's namespace (default true).
 * @param options.enabled - the plugin row is switched on (default: served).
 */
export async function openCard(t, { user = {}, served = true, enabled = served, slot, configure } = {}) {
  const world = addonWorld({
    client: CARD.client, rows: [{ rowId: ROW, enabled }],
    namespaces: served ? { [ROW]: { value: { [FIELD.compact.name]: CARD.compactDefault, ...user }, user } } : {},
  })
  const page = await loadAddonPage(t, world)
  const view = configure ? await page.openConfigure(configure) : await page.openAddon(ROW, slot)
  const card = () => view.card(ROW)
  return { page, view, card, input: (field) => view.field(FIELD[field].label, card()) }
}
