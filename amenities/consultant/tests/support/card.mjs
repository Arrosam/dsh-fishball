/**
 * fishball-consultant's add-on settings card (settings redesign, approved design on branch design/fb-exposed-url;
 * contracts in docs/design/settings-redesign/IMPLEMENTATION.md), as the lead relayed the requirements on 2026-12-06:
 * client.js loads client.settings-kit.js and registers one card in both add-on slots (order 20), always, and the
 * same card as its Configure page under 'fishball-consultant#fishball-consultant' and
 * 'fishball-core#fishball-consultant'; no Settings editor entry. The card: Consultant model (copy.js), a select
 * whose unset choice '—' turns the consultant off, with a Reasoning effort control when the chosen model offers
 * efforts; each choice is saved at once (✓ Saved); a failed save shows the failure line. client.js runs unread in
 * fishball-test-helpers/addon-card.
 */
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { ADDON_PAGE, addonWorld, loadAddonPage } from 'fishball-test-helpers/addon-card'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')
const ROW = 'fishball-consultant'

export const CARD = Object.freeze({
  row: ROW,
  client: Object.freeze({ id: ROW, file: path.join(PACKAGE_DIR, 'client.js') }),
  order: 20,
  configureKeys: Object.freeze([ROW, 'fishball-core'].map((bundle) => ADDON_PAGE.rowKey(bundle, ROW)).sort()),
  /** copy.js fb.card.consultant and its rows. */
  title: 'Consultant',
  purpose: 'A second model Fishball can ask for an opinion. It gives advice only.',
  modelLabel: 'Consultant model',
  /** The select's unset choice. */
  unset: Object.freeze({ value: '', label: '—' }),
  field: 'model',
})

/** DSH's model catalog (test data): one model with efforts and a default, one without. */
const EFFORTS = Object.freeze([Object.freeze({ id: 'low', name: 'Low' }), Object.freeze({ id: 'high', name: 'High' })])
export const CATALOG = Object.freeze({
  groups: Object.freeze([Object.freeze({ id: 'fbtest-p', name: 'Fbtest Provider', models: Object.freeze([
    Object.freeze({ id: 'm-think', name: 'Fbtest Think', reasoning: Object.freeze({ efforts: EFFORTS, defaultEffort: 'high' }) }),
    Object.freeze({ id: 'm-plain', name: 'Fbtest Plain' }),
  ]) })]),
})
export const EFFORT = Object.freeze({ ids: Object.freeze(EFFORTS.map((e) => e.id)), names: Object.freeze(EFFORTS.map((e) => e.name)) })
const [GROUP] = CATALOG.groups
/** A model's route and its catalog label. */
export const MODEL = Object.freeze(Object.fromEntries(GROUP.models.map((m) => [m.id, Object.freeze({ route: Object.freeze({ provider: GROUP.id, model: m.id }), label: GROUP.name + ' / ' + m.name })])))

export const show = (value) => JSON.stringify(value)
export const cardCase = (id, part, title, fn) => caseTest(id, part, title, { timeout: ADDON_PAGE.testMs }, fn)

/**
 * The loaded page with the card opened in an add-on slot (or under a Configure key).
 * @param options.model - the saved model route (absent: unset).
 * @param options.served - DSH serves the row's namespace (default true).
 * @param options.enabled - the plugin row is switched on (default: served).
 */
export async function openCard(t, { model, served = true, enabled = served, configure } = {}) {
  const value = model === undefined ? {} : { [CARD.field]: model }
  const world = addonWorld({ client: CARD.client, rows: [{ rowId: ROW, enabled }], catalog: CATALOG, namespaces: served ? { [ROW]: { value } } : {} })
  const page = await loadAddonPage(t, world)
  const view = configure ? await page.openConfigure(configure) : await page.openAddon(ROW)
  const card = () => view.card(ROW)
  const select = () => view.field(CARD.modelLabel, card())
  return {
    page, view, card, select,
    /** The shown effort control (a segmented control offering the efforts), or undefined. */
    effort: () => view.segmented(EFFORT.names[0], card()),
    /** The label of the select's chosen option. */
    chosen: () => view.options(select()).find((o) => o.value === select().props.value)?.label,
    /** Choose the option labelled 'label'. */
    async pick(label) { await view.choose(select(), view.options(select()).find((o) => o.label === label).value) },
  }
}
