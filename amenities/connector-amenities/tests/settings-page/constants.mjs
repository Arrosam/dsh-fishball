/**
 * Oracle values of the umbrella settings-page cases (R4, R5), from the requirements the lead relayed
 * on 2026-11-22 (with the lead's addition on the adapter list rules) and the page's public hooks the
 * implementer relayed the same day (dictionary keys, data attributes, roles). Member Configs are the
 * members' real ones (index.js exports Config); client.js runs in a scripted page (page.mjs).
 */
import { versionsDir } from 'dsh-connector-test-helpers/config'
import path from 'node:path'
import { PRODUCT } from 'dsh-connector-test-helpers/static/constants'

/** Freezes a test table and everything in it, so no case can change another's oracle. */
const frozen = (value) => {
  if (value !== null && typeof value === 'object') for (const child of Object.values(value)) frozen(child)
  return Object.freeze(value)
}

export const UMBRELLA = frozen({
  id: 'dsh-connector-amenities',
  client: path.join(PRODUCT.amenities.dir, 'client.js'),
  manifest: path.join(PRODUCT.amenities.dir, 'package.json'),
  /** The configurable member rows, in the umbrella patch's order: key "<umbrella>#<row id>". */
  rows: [
    { id: 'dsh-connector-adapter', configModule: path.join(PRODUCT.adapter.dir, 'index.js') },
    { id: 'dsh-connector-watchdog', configModule: path.join(PRODUCT.watchdog.dir, 'index.js') },
  ],
  /** Rows that must never get a configure entry, even when DSH serves a namespace of that id. */
  excluded: ['preset-watchdog', 'dsh-connector-amenities'],
  inject: ['slots', 'locale', 'configForms', 'settingsSchema'],
  clientInject: '@deepseek-ai/dsh-client-ui-settings',
  /** R5: the members and the umbrella depend on and bundle the DSH side's library. */
  library: 'dsh-connector-shared',
  libraryUsers: [PRODUCT.adapter.dir, PRODUCT.watchdog.dir, PRODUCT.amenities.dir],
})

export const PAGE = frozen({
  versionsDir,
  baseURI: 'http://127.0.0.1:4100/',
  lang: { en: 'en', zh: 'zh' },
  require: { react: 'react', primitives: '@deepseek-ai/dsh-client-ui-primitives' },
  slot: { bundle: 'plugins.bundle.config', row: 'plugins.row.config', editor: 'fishball.settings.editor' },
  rowKey: (rowId) => 'dsh-connector-amenities#' + rowId,
  view: { summary: 'summary', page: 'page' },
  status: { ready: 'ready', unavailable: 'unavailable' },
  op: { set: 'set', unset: 'unset' },
  /** The implementer's DOM hooks. */
  attr: { setting: 'data-amenities-setting', list: 'data-amenities-list', item: 'data-amenities-list-item', model: 'data-amenities-model', modelSelect: 'data-amenities-model-select' },
  /** The implementer's dictionary keys (namespace = the umbrella id). */
  key: {
    hint: 'hint', unavailable: 'unavailable', save: 'save', reset: 'reset', add: 'add', remove: 'remove', discard: 'discard',
    modelDisabled: 'modelDisabled', modelInherited: 'modelInherited', modelNone: 'modelNone', modelFailed: 'modelFailed', modelSaveFailed: 'modelSaveFailed',
    field: (name) => 'field.' + name, item: (list, name) => 'field.' + list + '.' + name,
  },
  /** The first revision the scripted Host serves (non-zero, so an omitted revision shows). */
  firstRevision: 5,
  /** A namespace field used for a served namespace that is not a member's (excluded rows). */
  otherField: 'fbtestOther',
  /** A field no dictionary labels (R4: it renders with its name). */
  unlabelledField: 'fbtestUnlabelledLimit',
  settleRounds: 60,
  testMs: 60_000,
})

const url = (name) => 'https://' + name + '.fbtest.example/api/agent/mcp'
const loopback = (host) => 'http://' + host + ':4123/api/agent/mcp'
const server = (serverName, u = url(serverName)) => ({ serverName, url: u })

/**
 * Each configurable row's form as R4 and the members' Configs (R2) give it: the served order, the
 * scalar settings (number fields with their bounds, text fields with a sample) and the list fields
 * with the list rules (R4 and the lead's addition: unique serverName; https, or http on 127.0.0.1 /
 * [::1] / localhost only). Every field's exact bounds are the member schema suites'.
 */
export const FORMS = frozen([
  {
    row: 'dsh-connector-adapter',
    order: ['clientMetadataUrl', 'servers'],
    settings: [{ name: 'clientMetadataUrl', kind: 'text', sample: 'https://agent.example/fbtest-cimd.json' }],
    lists: [{
      name: 'servers',
      item: ['serverName', 'url'],
      start: [server('m'), server('n2')],
      added: server('o3'),
      otherField: 'clientMetadataUrl',
      otherValue: 'https://agent.example/fbtest-other.json',
      refused: [
        { label: 'empty serverName', entry: server('', url('p1')), why: 'serverName is required and matches 1..32 characters' },
        { label: 'bad pattern', entry: server('bad name!', url('p2')), why: 'serverName pattern' },
        { label: 'serverName 33', entry: server('n'.repeat(33), url('p3')), why: 'serverName longer than 32' },
        { label: 'missing url', entry: server('p4', ''), why: 'url is required' },
        { label: 'duplicate serverName', entry: server('m', url('p5')), why: 'a serverName already in the list', invalid: 'serverName' },
        { label: 'http public host', entry: server('p6', 'http://example.com/api/agent/mcp'), why: 'http off loopback', invalid: 'url' },
        { label: 'ftp', entry: server('p7', 'ftp://example.com/api/agent/mcp'), why: 'neither https nor http', invalid: 'url' },
        { label: 'not a URL', entry: server('p8', 'not a url'), why: 'not a URL', invalid: 'url' },
      ],
      accepted: [
        { label: 'serverName 32', entry: server('n'.repeat(32), url('q1')), why: 'serverName of exactly 32' },
        { label: 'http 127.0.0.1', entry: server('q2', loopback('127.0.0.1')), why: 'http on 127.0.0.1' },
        { label: 'http [::1]', entry: server('q3', loopback('[::1]')), why: 'http on [::1]' },
        { label: 'http localhost', entry: server('q4', loopback('localhost')), why: 'http on localhost' },
      ],
    }],
  },
  {
    row: 'dsh-connector-watchdog',
    order: ['model', 'minCheckIntervalSeconds', 'readMaxMessages', 'readMaxBytes', 'checkTimeoutSeconds'],
    settings: [
      { name: 'minCheckIntervalSeconds', kind: 'number', min: 60, max: 86_400 },
      { name: 'readMaxMessages', kind: 'number', min: 1, max: 100 },
    ],
    lists: [],
  },
])

/** Fake DSH model catalog for model-selector cases. */
export const CATALOG = frozen({
  default: { groups: [{ id: 'cheap', name: 'Cheap', models: [{ id: 'mini', name: 'Mini' }, { id: 'mini-reason', name: 'Mini Reason', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } }] }] },
  empty: { groups: [] },
  plainSelection: { provider: 'cheap', model: 'mini' },
  effortSelection: { provider: 'cheap', model: 'mini-reason', reasoningEffort: 'low' },
  staleSelection: { provider: 'removed', model: 'old-mini', reasoningEffort: 'medium' },
})
