/**
 * Vocabulary of the connector's settings pages (support/settings-world.mjs and the areas that use it): DSH's
 * client contracts the world models, the connector's public surfaces (routes, slots, settings names, data
 * attributes, the kit's data-settings-* hooks) and the design's English copy (settings-redesign copy.js and
 * mockup.js words). Fixture values are marked as such; none is a product value of its own.
 */
import path from 'node:path'

const CONNECTOR = path.join(import.meta.dirname, '..', '..')

export const WORLD = Object.freeze({
  lang: 'en',
  baseURI: 'http://dsh.test/',
  moduleId: 'dsh-agent-connector',
  client: path.join(CONNECTOR, 'client.js'),
  frontendAssets: Object.freeze(['@deepseek-ai', 'dsh-web-frontend', 'dist', 'assets']),
  ns: Object.freeze({ connector: 'dsh-connector', adapter: 'dsh-connector-adapter', watchdog: 'dsh-connector-watchdog' }),
  tokensField: 'tokens',
  op: Object.freeze({ set: 'set', unset: 'unset' }),
  status: Object.freeze({ ready: 'ready', unavailable: 'unavailable' }),
  source: Object.freeze({ override: 'override', agent: 'agent', local: 'local', none: 'none' }),
  route: Object.freeze({
    state: '/api/dsh-connector/settings/state',
    notice: '/api/dsh-connector/tokens/notice',
    create: '/api/dsh-connector/tokens/create',
    quickAccess: '/api/dsh-connector/settings/quick-access',
  }),
  get: 'GET',
  post: 'POST',
  json: 'application/json',
  http: Object.freeze({ ok: 200, conflict: 409, notFound: 404 }),
  service: Object.freeze({ plugins: 'remote.pluginManager', session: 'remote.session' }),
  readmeFound: 'found',
  readmeMissing: 'missing',
  /** Fixture: the approval listener as the state route answers it. */
  approval: Object.freeze({ status: 'ok', port: 47615, defaultPort: 47615 }),
  /** Fixture: DSH's model catalog (one provider, one plain model, one with efforts). */
  catalog: Object.freeze({ groups: Object.freeze([Object.freeze({ id: 'fbtest-provider', name: 'Provider', models: Object.freeze([
    Object.freeze({ id: 'plain', name: 'Plain' }),
    Object.freeze({ id: 'thinker', name: 'Thinker', reasoning: Object.freeze({ efforts: Object.freeze([Object.freeze({ id: 'low', name: 'Low' }), Object.freeze({ id: 'high', name: 'High' })]), defaultEffort: 'low' }) }),
  ]) })]) }),
  revision: 1,
  /** Fixture: what the scripted create route makes. */
  createdKey: (n) => 'fbtest-created-' + n,
  createdValue: (n) => 'dsht_fbtestcreatedvalue' + n,
  role: Object.freeze({ switch: 'switch', radiogroup: 'radiogroup', radio: 'radio', menu: 'menu', menuitem: 'menuitem', alert: 'alert', status: 'status', dialog: 'dialog' }),
  menuItem: 'data-fbtest-menu-item',
  menuClose: 'data-fbtest-menu-close',
  /** The kit's public hooks. */
  mark: Object.freeze({ tab: 'data-settings-tab', section: 'data-settings-section', card: 'data-settings-card', save: 'data-settings-save', discard: 'data-settings-discard', discardConfirm: 'data-settings-discard-confirm', tip: 'data-settings-tip' }),
  savedMark: '✓',
  dotClass: 'fbk-dot',
  /** The kit's greyed-out list row (offline agents, design Decision 3). */
  dimClass: 'fbk-dim',
  settleRounds: 40,
  waitMs: 3000,
  pollMs: 50,
})

/** The connector's page surfaces: slots, keys, the Settings section and its data attributes. */
export const PAGE = Object.freeze({
  pluginSlot: 'plugins.bundle.config',
  pluginKey: 'dsh-agent-connector',
  rowSlot: 'plugins.row.config',
  rowKey: (row) => 'dsh-agent-connector#' + row,
  section: 'settings.section',
  sectionId: 'dsh-connector',
  sectionTitle: 'Fishball connector',
  editorSlot: 'dsh-connector.settings.editor',
  editorId: 'dsh-connector',
  view: Object.freeze({ page: 'page', summary: 'summary' }),
  tabs: Object.freeze(['tokens', 'sidebar', 'watchdog', 'overrides', 'advanced', 'about']),
  tabLabels: Object.freeze(['Access tokens', 'Sidebar', 'Watchdog', 'Tool overrides', 'Advanced', 'About']),
  card: Object.freeze({
    tokens: 'cn.card.tokens', agents: 'cn.card.agents', watchdog: 'cn.card.watchdog', wdlimits: 'cn.card.wdlimits',
    overrides: 'cn.card.overrides', approval: 'cn.card.approval', limits: 'cn.card.limits', adapter: 'cn.card.adapter', about: 'cn.about', readme: 'cn.about.readme',
  }),
  /** The cards each tab shows, in order. */
  tabCards: Object.freeze({
    tokens: Object.freeze(['cn.card.tokens']), sidebar: Object.freeze(['cn.card.agents']), watchdog: Object.freeze(['cn.card.watchdog', 'cn.card.wdlimits']),
    overrides: Object.freeze(['cn.card.overrides']), advanced: Object.freeze(['cn.card.approval', 'cn.card.limits', 'cn.card.adapter']), about: Object.freeze(['cn.about']),
  }),
  attr: Object.freeze({
    row: 'data-dsh-connector-token-row', group: 'data-dsh-connector-token-group', newToken: 'data-dsh-connector-new-token', reveal: 'data-dsh-connector-reveal',
    agent: 'data-dsh-connector-sidebar-agent', override: 'data-dsh-connector-override', limit: 'data-dsh-connector-limit',
    watchdogLimit: 'data-dsh-connector-watchdog-limit', adapterServer: 'data-dsh-connector-adapter-server', deleteUnused: 'data-dsh-connector-delete-unused',
  }),
  group: Object.freeze({ connected: 'connected', offline: 'offline', unused: 'unused' }),
  /** A long group shows this many rows before "Show {n} more" (design mockup.js UNUSED_SHOWN). */
  groupShown: 4,
  path: Object.freeze({ port: Object.freeze(['approval', 'port']), dshName: Object.freeze(['approval', 'dshName']), disabledOverrides: Object.freeze(['disabledOverrides']) }),
  limits: Object.freeze(['maxQueuedInputs', 'argumentExcerptBytes', 'maxMessageBytes', 'readSessionMessages', 'readSessionBytes']),
})

/** The design's English words (copy.js labels, mockup.js T words; the connector's shipped strings). */
export const WORD = Object.freeze({
  search: 'Search', all: 'All', connected: 'Connected', offline: 'Offline', unused: 'Never paired',
  newToken: 'New token', tokenName: 'Name', create: 'Create', copy: 'Copy', done: 'Done', cancel: 'Cancel', shownOnce: 'Shown once',
  enabled: 'Enabled', del: 'Delete', deleteUnused: 'Delete unused', more: (n) => 'Show ' + n + ' more', menu: 'Edit', noTokens: 'No tokens',
  show: 'Show in sidebar', order: 'Order', edit: 'Edit', save: 'Save', discard: 'Discard', displayName: 'Display name', overrideUrl: 'Override URL',
  hosted: 'Hosted', hostedFrom: 'From Fishball', overrideWins: 'Override wins', noUrl: '—', separator: ' · ', up: '↑', down: '↓',
  source: Object.freeze({ override: 'Override', agent: 'From agent', local: 'Local default', none: 'Not set' }),
  /** The source word the single sidebar URL removed (the Exposed URL): never shown. */
  removedSource: 'Exposed URL',
  saveFailed: 'The settings were not saved.',
  createFailed: (code) => 'No token was created (' + code + ').',
  copied: 'Copied',
  version: 'Version', packageLabel: 'Package', readme: 'Show README', unavailable: 'Unavailable',
  patrol: 'Patrol interval', judgeTime: 'Judgement time limit', msgs: 'Messages per check', bytes: 'Bytes per check',
  superviseAll: 'Supervise all starts', defaultScope: 'Default scope', judgeModel: 'Judge model',
  metadataUrl: 'Client metadata URL', port: 'Port', dshName: 'DSH name',
  invalid: Object.freeze({ range: (min, max) => min + '–' + max, n1: '≥ 1', useHttps: 'Use https', notUrl: 'Not a URL', noUser: 'No user or password' }),
  discardQ: 'Discard changes?', keep: 'Keep editing', readOnly: 'Read-only', add: 'Add', remove: 'Remove',
  serverName: 'Server name', mcpUrl: 'MCP URL', notSetModel: '—', effortNotSet: 'Not set',
  listInvalid: 'Not a valid value.', listUnique: 'Each entry needs its own name.',
})
