/**
 * Oracle values of the Adapter + Watchdog settings-page cases. The page moved from the deleted
 * dsh-connector-amenities umbrella into dsh-agent-connector (owner decision 2026-12-05): the
 * connector's client.amenities.js exports `amenitiesPart(bundleId)`, the connector's client.js starts
 * it with its own package name, and the all-in-one bundle ships a generated copy started with
 * `dsh-fishball-bundle`. The editing behaviour is unchanged from the umbrella's (R4, R5 relayed by
 * the lead on 2026-11-22 with the lead's addition on the adapter list rules; the page's public hooks
 * the implementer relayed the same day). Member Configs are the members' real ones (index.js exports
 * Config); the chunk runs in a scripted page (page.mjs).
 */
import path from 'node:path'
import { versionsDir } from 'dsh-connector-test-helpers/config'
import { MONOREPO } from 'dsh-connector-test-helpers/repo'
import { PRODUCT } from 'dsh-connector-test-helpers/static/constants'

/** Freezes a test table and everything in it, so no case can change another's oracle. */
const frozen = (value) => {
  if (value !== null && typeof value === 'object') for (const child of Object.values(value)) frozen(child)
  return Object.freeze(value)
}

const CHUNK = 'client.amenities.js'

/** The page's home: the connector's chunk, the entry that starts it, and the member rows it edits. */
export const AMENITIES = frozen({
  /** The connector's client entry (it starts the part while its row runs, as it starts client.marks.js). */
  entry: path.join(PRODUCT.connector.dir, 'client.js'),
  chunk: path.join(PRODUCT.connector.dir, CHUNK),
  chunkName: CHUNK,
  /** The ModuleLoader id of the connector's client and its chunks: its npm name. */
  loaderId: PRODUCT.connector.name,
  exportName: 'amenitiesPart',
  /** The configurable member rows, in the connector patch's order, with their settings-card order. */
  rows: [
    { id: 'dsh-connector-adapter', configModule: path.join(PRODUCT.adapter.dir, 'index.js'), order: 30 },
    { id: 'dsh-connector-watchdog', configModule: path.join(PRODUCT.watchdog.dir, 'index.js'), order: 40 },
  ],
  /** Namespaces that must never get a configure entry from this part, even when DSH serves them. */
  excluded: ['preset-watchdog', 'dsh-connector', 'dsh-connector-amenities'],
  inject: ['slots', 'locale', 'configForms', 'settingsSchema'],
  /** The text of the withdrawn umbrella hint ("This installs the DSH Connector amenities…"). */
  withdrawnHint: /installs the DSH Connector amenities/i,
})

/**
 * Decision table bundleId → identity of what the part registers. The connector's own copy outranks
 * nothing (priority 1); the all-in-one bundle's copy wins the shared settings-card ids (priority 0,
 * DSH's slots render the lowest priority). Neither registers a plugins.bundle.config entry.
 */
export const OWNERS = frozen({
  connector: { label: 'connector', bundleId: PRODUCT.connector.name, priority: 1, locale: PRODUCT.connector.name + '-amenities' },
  bundle: { label: 'all-in-one bundle', bundleId: 'dsh-fishball-bundle', priority: 0, locale: 'dsh-fishball-bundle-amenities' },
})

/** How a page loads the part: the chunk's export applied directly, or the connector's client entry. */
export const VIA = frozen({ part: 'part', entry: 'entry' })

export const PAGE = frozen({
  versionsDir,
  baseURI: 'http://127.0.0.1:4100/',
  lang: { en: 'en', zh: 'zh' },
  require: { react: 'react', primitives: '@deepseek-ai/dsh-client-ui-primitives' },
  slot: { bundle: 'plugins.bundle.config', row: 'plugins.row.config', editor: 'fishball.settings.editor' },
  rowKey: (bundleId, rowId) => bundleId + '#' + rowId,
  /** DSH's slots treat an entry without a priority as priority 0. */
  defaultPriority: 0,
  view: { summary: 'summary', page: 'page' },
  status: { ready: 'ready', unavailable: 'unavailable' },
  op: { set: 'set', unset: 'unset' },
  /** The implementer's DOM hooks. */
  attr: { setting: 'data-amenities-setting', list: 'data-amenities-list', item: 'data-amenities-list-item', model: 'data-amenities-model', modelSelect: 'data-amenities-model-select' },
  /** The implementer's dictionary keys (namespace = the owner's locale). */
  key: {
    unavailable: 'unavailable', save: 'save', reset: 'reset', add: 'add', remove: 'remove', discard: 'discard',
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

/**
 * Packaging of the part's host (owner decision 2026-12-05): dsh-agent-connector depends on and
 * bundles its members and the DSH side's library, pinning the internal packages to its own version,
 * and its patch inserts the members' rows unchanged after its own. Owner, 2026-12-06: the adapter's
 * MCP client stays a plain dependency and is no longer bundled (bundling it carried its closure,
 * zod included, into the connector's tarball).
 */
export const PACKAGING = frozen({
  name: PRODUCT.connector.name,
  dir: PRODUCT.connector.dir,
  clientInject: '@deepseek-ai/dsh-client-ui-settings',
  /** Internal packages pinned to the connector's own version. */
  internal: [PRODUCT.adapter.name, PRODUCT.watchdog.name, PRODUCT.shared.name],
  /** Third-party packages with their exact pins (the client is the adapter's own pin). */
  external: { '@modelcontextprotocol/client': '2.4.0', '@modelcontextprotocol/node': '2.1.2', '@modelcontextprotocol/server': '2.4.0' },
  /** Third-party packages depended on at a range. */
  ranged: ['hono'],
  bundled: [PRODUCT.adapter.name, PRODUCT.shared.name, PRODUCT.watchdog.name],
  shippedFile: CHUNK,
  /** The library the members and the connector depend on and bundle. */
  library: PRODUCT.shared.name,
  libraryUsers: [PRODUCT.connector.dir, PRODUCT.adapter.dir, PRODUCT.watchdog.dir],
  /** The connector patch's rows in order: its own two, then each member's own patch rows. */
  ownRows: [
    { id: 'dsh-connector', name: PRODUCT.connector.name },
    { id: 'dsh-connector-ui', name: './ui/index.js' },
  ],
  members: [PRODUCT.adapter.dir, PRODUCT.watchdog.dir],
  memberRowIds: ['dsh-connector-adapter', 'preset-watchdog', 'dsh-connector-watchdog'],
  /** The all-in-one bundle at the repository root, whose patch inserts the same member rows. */
  rootBundle: MONOREPO,
})

const url = (name) => 'https://' + name + '.fbtest.example/api/agent/mcp'
const loopback = (host) => 'http://' + host + ':4123/api/agent/mcp'
const server = (serverName, u = url(serverName)) => ({ serverName, url: u })

/**
 * Each configurable row's form as R4 and the members' Configs (R2) give it: the served order, the
 * served fields the page does not draw (undrawn) or label (unlabelled) — gaps that predate the move,
 * recorded as todo cases (GAP) — the
 * scalar settings (number fields with their bounds, text fields with a sample) and the list fields
 * with the list rules (R4 and the lead's addition: unique serverName; https, or http on 127.0.0.1 /
 * [::1] / localhost only). Every field's exact bounds are the member schema suites'.
 */
export const FORMS = frozen([
  {
    row: 'dsh-connector-adapter',
    order: ['clientMetadataUrl', 'servers'],
    undrawn: [],
    unlabelled: [],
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
    order: ['model', 'minCheckIntervalSeconds', 'readMaxMessages', 'readMaxBytes', 'checkTimeoutSeconds', 'superviseAllStarts', 'defaultScope'],
    /**
     * Served fields the page draws no control for: the boolean superviseAllStarts (889f7628) predates
     * the move and has none; its case is a todo until the owner decides (lead, 2026-12-06).
     */
    undrawn: ['superviseAllStarts'],
    /** Served fields the dictionary does not label (defaultScope, 889f7628): shown under their name (R4), todo. */
    unlabelled: ['defaultScope'],
    settings: [
      { name: 'minCheckIntervalSeconds', kind: 'number', min: 60, max: 86_400 },
      { name: 'readMaxMessages', kind: 'number', min: 1, max: 100 },
    ],
    lists: [],
  },
])

/** The todo reasons of the FORMS gaps (lead, 2026-12-06: the owner decides; outside the packaging move). */
export const GAP = frozen({
  undrawn: (field) => field + ' (boolean, 889f7628) has no control on the Adapter+Watchdog page; owner to decide',
  unlabelled: (field) => field + ' (889f7628) has no dictionary label on the Adapter+Watchdog page; owner to decide',
})

/** Fake DSH model catalog for model-selector cases. */
export const CATALOG = frozen({
  default: { groups: [{ id: 'cheap', name: 'Cheap', models: [{ id: 'mini', name: 'Mini' }, { id: 'mini-reason', name: 'Mini Reason', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } }] }] },
  empty: { groups: [] },
  plainSelection: { provider: 'cheap', model: 'mini' },
  effortSelection: { provider: 'cheap', model: 'mini-reason', reasoningEffort: 'low' },
  staleSelection: { provider: 'removed', model: 'old-mini', reasoningEffort: 'medium' },
})
