/**
 * Oracle values of fishball-heartbeat's settings-page cases. The page is the former fishball-amenities
 * client (R4, R5, relayed by the lead on 2026-11-22, with the implementer's public hooks of the same
 * day: dictionary keys, data attributes, roles), moved into this package on 2026-12-05 with its
 * behaviour unchanged except for its placement (the lead, 2026-12-05): ModuleLoader id and locale
 * namespace 'fishball-heartbeat'; plugins.row.config under both 'fishball-heartbeat#fishball-heartbeat'
 * (installed alone) and 'fishball-core#fishball-heartbeat' (installed through fishball-core) while the
 * namespace is served; one fishball.settings.editor entry, id 'fishball-heartbeat', order 20; no
 * plugins.bundle.config hint; dsh.client {platform web, inject locale, ui-settings, ui-plugin-manager},
 * exports ./client → ./client.js, files include client.js. The row's Config is this package's real one
 * (index.js). client.js was not read; it runs in the scripted page (page.mjs).
 */
import path from 'node:path'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')
const ROW = 'fishball-heartbeat'

export const CLIENT = Object.freeze({
  /** The ModuleLoader id, the locale namespace and the row (namespace) the page configures. */
  id: ROW,
  file: path.join(PACKAGE_DIR, 'client.js'),
  manifest: path.join(PACKAGE_DIR, 'package.json'),
  /** The row's own entry, whose published Config the Host serves. */
  entry: path.join(PACKAGE_DIR, 'index.js'),
  /** The configurable rows (one: this package's own). */
  rows: Object.freeze([ROW]),
  /** Bundles whose Plugins page lists the row: the package installed alone, or through fishball-core. */
  bundles: Object.freeze([ROW, 'fishball-core']),
  /** Namespaces that must never get an entry from this client, even when DSH serves them. */
  excluded: Object.freeze(['fishball-core', 'fishball-taskboard', 'fishball-consultant']),
  inject: Object.freeze(['slots', 'locale', 'configForms', 'settingsSchema']),
  /** The Settings page's editor entry. */
  editor: Object.freeze({ id: ROW, order: 20 }),
  /** The manifest's browser half (F2). */
  dshClient: Object.freeze({ platform: 'web', inject: Object.freeze(['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-settings', '@deepseek-ai/dsh-client-ui-plugin-manager']) }),
  exportKey: './client',
  exportFile: './client.js',
  shippedFile: 'client.js',
})

export const PAGE = Object.freeze({
  lang: Object.freeze({ en: 'en', zh: 'zh' }),
  require: Object.freeze({ react: 'react', primitives: '@deepseek-ai/dsh-client-ui-primitives' }),
  /** The Plugins page's slots, and the Settings page's editor slot (an entry per row, by `id`). */
  slot: Object.freeze({ bundle: 'plugins.bundle.config', row: 'plugins.row.config', editor: 'fishball.settings.editor' }),
  /** A row's Configure keys, one per bundle that lists it: "<bundle>#<row id>". */
  rowKeys: (rowId) => CLIENT.bundles.map((bundle) => bundle + '#' + rowId),
  rowOfKey: (key) => key.split('#')[1],
  view: Object.freeze({ summary: 'summary', page: 'page' }),
  status: Object.freeze({ ready: 'ready', unavailable: 'unavailable' }),
  op: Object.freeze({ set: 'set', unset: 'unset' }),
  /** A setting's kind in FORMS: number boundaries (min−1, max+1, a fraction, text) apply to numbers only. */
  kind: Object.freeze({ number: 'number' }),
  /** The settings service a page reads (configForms) and the schema helper (settingsSchema). */
  services: Object.freeze({ configForms: 'configForms', settingsSchema: 'settingsSchema' }),
  /** The implementer's DOM hooks. */
  attr: Object.freeze({ setting: 'data-amenities-setting', list: 'data-amenities-list' }),
  /** The implementer's dictionary keys (namespace = CLIENT.id). */
  key: Object.freeze({ title: (rowId) => 'title.' + rowId, unavailable: 'unavailable', save: 'save', field: (name) => 'field.' + name }),
  /** The first revision the scripted Host serves (non-zero, so an omitted revision shows). */
  firstRevision: 5,
  /** A namespace field used for a served namespace that is not this row's (excluded rows). */
  otherField: 'fbtestOther',
  /** A field no dictionary labels (R4: it renders with its name). */
  unlabelledField: 'fbtestUnlabelledLimit',
  unlabelledDescription: 'fbtest unlabelled',
  /** A value no number field accepts (BVA: text). */
  text: 'fbtest',
  /** A fraction step added to a minimum (BVA: an integer field refuses it). */
  fraction: 0.5,
  mountPrefix: 'fbtest-settings-',
  testMs: 60_000,
})

/**
 * The one configurable row's form (R2, R4): three number fields, no list. compactThresholdTokens
 * came with feat/heartbeat-compact (merged 2026-11-22); it has a default, so it has no max here.
 * `unsetPartitions`: emptying a field is one partition per kind, a timer field without a default
 * (intervalSeconds; maxConsecutive behaves the same) and a defaulted field (compactThresholdTokens).
 */
export const FORMS = Object.freeze([
  Object.freeze({
    row: ROW,
    order: Object.freeze(['intervalSeconds', 'maxConsecutive', 'compactThresholdTokens']),
    settings: Object.freeze([
      Object.freeze({ name: 'intervalSeconds', kind: 'number', min: 1, max: 2_147_483 }),
      Object.freeze({ name: 'maxConsecutive', kind: 'number', min: 1 }),
      Object.freeze({ name: 'compactThresholdTokens', kind: 'number', min: 0 }),
    ]),
    unsetPartitions: Object.freeze(['intervalSeconds', 'compactThresholdTokens']),
  }),
])
