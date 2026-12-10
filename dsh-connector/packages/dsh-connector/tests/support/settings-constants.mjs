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
    /** M3 (docs/design/connector-mcp-qr §4.2): Pair phone. */
    phonePair: '/api/dsh-connector/phone/pair',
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
  /**
   * Fixture: the state route's phone block when a case sets none: nothing configured (M3: tunnel off, not ready;
   * zero-config pairing: Connection automatic, no relay, the phone link closed, no pairing code).
   */
  phone: Object.freeze({
    publicMcpUrl: null, valid: false, host: null, trusted: false, credentialsSet: false, ready: false, reason: 'no-public-url',
    tunnel: Object.freeze({ state: 'off', reason: null, restarts: 0 }),
    connection: 'auto', relay: false, tunnelHost: null, pairings: Object.freeze([]),
    link: Object.freeze({ open: false, lan: Object.freeze({ state: 'off', port: null, addresses: Object.freeze([]) }), mdns: 'off', relay: 'off' }),
  }),
  /** Fixture: what the scripted Pair phone route answers when a case scripts nothing. */
  pairUnscripted: Object.freeze({ ok: false, code: 'operation-failed' }),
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
    phone: 'cn.card.phone',
  }),
  /** The cards each tab shows, in order. */
  tabCards: Object.freeze({
    tokens: Object.freeze(['cn.card.tokens']), sidebar: Object.freeze(['cn.card.agents']), watchdog: Object.freeze(['cn.card.watchdog', 'cn.card.wdlimits']),
    overrides: Object.freeze(['cn.card.overrides']), advanced: Object.freeze(['cn.card.approval', 'cn.card.phone', 'cn.card.limits', 'cn.card.adapter']), about: Object.freeze(['cn.about']),
  }),
  attr: Object.freeze({
    row: 'data-dsh-connector-token-row', group: 'data-dsh-connector-token-group', newToken: 'data-dsh-connector-new-token', reveal: 'data-dsh-connector-reveal',
    agent: 'data-dsh-connector-sidebar-agent', override: 'data-dsh-connector-override', limit: 'data-dsh-connector-limit',
    watchdogLimit: 'data-dsh-connector-watchdog-limit', adapterServer: 'data-dsh-connector-adapter-server', deleteUnused: 'data-dsh-connector-delete-unused',
    /** M3: the Pair phone button, the dialog's QR (= its entry key), the Phone tag and the Phone card (= the tunnel state). */
    pairPhone: 'data-dsh-connector-pair-phone', phoneQr: 'data-dsh-connector-phone-qr', phone: 'data-dsh-connector-phone',
    /** The owner's pencil (2026-12-10): a token row's rename button (= its entry key) and the inline label editor it opens. */
    rename: 'data-dsh-connector-rename-token', labelEditor: 'data-dsh-connector-label-editor',
    /** The owner (2026-12-10): a Sidebar row's plain tag while no Display name is saved. */
    displayNameUnset: 'data-dsh-connector-display-name-unset',
  }),
  group: Object.freeze({ connected: 'connected', offline: 'offline', unused: 'unused' }),
  /** A long group shows this many rows before "Show {n} more" (design mockup.js UNUSED_SHOWN). */
  groupShown: 4,
  path: Object.freeze({
    port: Object.freeze(['approval', 'port']), dshName: Object.freeze(['approval', 'dshName']),
    connection: Object.freeze(['phone', 'connection']), tunnelHostname: Object.freeze(['phone', 'tunnelHostname']),
    publicMcpUrl: Object.freeze(['phone', 'publicMcpUrl']), tunnelCredentialsFile: Object.freeze(['phone', 'tunnelCredentialsFile']), cloudflared: Object.freeze(['phone', 'cloudflared']),
  }),
  limits: Object.freeze(['maxQueuedInputs', 'argumentExcerptBytes', 'maxMessageBytes', 'readSessionMessages', 'readSessionBytes']),
})

/** The design's English words (copy.js labels, mockup.js T words; the connector's shipped strings). */
export const WORD = Object.freeze({
  search: 'Search', all: 'All', connected: 'Connected', offline: 'Offline', unused: 'Never paired',
  newToken: 'New token', tokenName: 'Name', create: 'Create', copy: 'Copy', done: 'Done', cancel: 'Cancel', shownOnce: 'Shown once',
  enabled: 'Enabled', del: 'Delete', deleteUnused: 'Delete unused', more: (n) => 'Show ' + n + ' more', menu: 'Edit', noTokens: 'No tokens',
  show: 'Show in sidebar', order: 'Order', edit: 'Edit', save: 'Save', discard: 'Discard', displayName: 'Display name', overrideUrl: 'Override URL',
  /** A Sidebar row's title without a name (the owner, 2026-12-10; as the sidebar draws it): hosted, another agent. */
  hostedTitle: 'Fishball', idTitle: (id) => 'ID: ' + id,
  /** A Sidebar row's sub line opens with its token label (the owner, 2026-12-10; the same literal prefix in en and zh). */
  token: (label) => 'Token: ' + label, noLabel: Object.freeze({ en: 'No label', zh: '无标签' }),
  /** The tag of a Sidebar row with no Display name saved (the owner, 2026-12-10). */
  displayNameUnset: Object.freeze({ en: 'No display name', zh: '未设置显示名称' }),
  hosted: 'Hosted', hostedFrom: 'From Fishball', overrideWins: 'Override wins', noUrl: '—', separator: ' · ', up: '↑', down: '↓',
  source: Object.freeze({ override: 'Override', agent: 'From agent', local: 'Local default', none: 'Not set' }),
  /** The source word the single sidebar URL removed (the Exposed URL): never shown. */
  removedSource: 'Exposed URL',
  saveFailed: 'The settings were not saved.',
  createFailed: (code) => 'No token was created (' + code + ').',
  copied: 'Copied',
  version: 'Version', packageLabel: 'Package', readme: 'Show README', unavailable: 'Unavailable',
  patrol: 'Patrol interval', judgeTime: 'Judgement time limit', msgs: 'Messages per check', bytes: 'Bytes per check',
  /** "Supervise new sessions" (the owner, 2026-12-09) replaced "Supervise all starts" and the "Default scope" row, which is never shown. */
  superviseAll: 'Supervise new sessions', superviseAllZh: '监督新会话', removedScope: 'Default scope', judgeModel: 'Judge model',
  /** The tip under name shadowing (docs/design/override-name-shadowing UI.md §3, "proposed"). */
  superviseAllTip: Object.freeze({
    en: "On: agents' session_start is Watchdog's. It starts the session as the built-in one does and supervises it, with title and message as purpose. Handed-over sessions and sessions started in DSH are not supervised. Default on.",
    zh: '开启：agent 使用的 session_start 是 Watchdog 的。它像内置的一样启动会话，并以标题和消息为目的监督该会话；移交的会话和在 DSH 中启动的会话不受监督。默认开启。',
  }),
  /** The Tool overrides tab under name shadowing (UI.md §2.2, §2.4): read-only groups of a built-in tool's registrations. */
  overrides: Object.freeze({
    purpose: Object.freeze({
      en: "Plugin tools registered under a built-in tool's name. Only the last registered is exposed.",
      zh: '以内置工具同名注册的插件工具。只暴露最后注册的一个。',
    }),
    state: Object.freeze({
      active: Object.freeze({ en: 'Active', zh: '生效' }),
      shadowed: Object.freeze({ en: 'Shadowed', zh: '被遮蔽' }),
      quarantined: Object.freeze({ en: 'Quarantined', zh: '已隔离' }),
    }),
    builtIn: Object.freeze({ en: 'Built in', zh: '内置' }),
    /** The Built in row's sub line: the connector's own package label. */
    builtInSub: 'dsh-connector',
    none: Object.freeze({ en: 'No overrides', zh: '没有覆盖' }),
    /** Removed by UI.md §2.4 / D2: the v1 tab purpose, the card's purpose line and the Mode tag. */
    removed: Object.freeze([
      "Plugins that hook the connector's built-in tools. Switch one off to skip it.",
      'Each plugin hook on a connector tool, with its own switch.',
      'Mode',
    ]),
  }),
  metadataUrl: 'Client metadata URL', port: 'Port', dshName: 'DSH name',
  invalid: Object.freeze({ range: (min, max) => min + '–' + max, n1: '≥ 1', useHttps: 'Use https', notUrl: 'Not a URL', noUser: 'No user or password' }),
  discardQ: 'Discard changes?', keep: 'Keep editing', readOnly: 'Read-only', add: 'Add', remove: 'Remove',
  serverName: 'Server name', mcpUrl: 'MCP URL', notSetModel: '—', effortNotSet: 'Not set',
  listInvalid: 'Not a valid value.', listUnique: 'Each entry needs its own name.',
  /** M3 phone words (the lead's relay of design §3.3 / §4.1, 2026-12-09). */
  pairPhone: 'Pair phone', phoneTag: 'Phone', close: 'Close', waitingPhone: 'Waiting for the phone…',
  paired: (name) => 'Paired: ' + name, notYou: 'Not you? Remove',
  /** Zero-config pairing (zero-config-pairing.md §5, §6.3; the lead's relay of the copy, 2026-12-10). */
  creatingPhone: 'Making a pairing code…',
  phoneFailed: (code) => 'No pairing code was made (' + code + ').',
  noEndpoint: 'No way to reach this computer: connect it to a network, or choose another Connection under Advanced → Phone.',
  expired: 'This code has expired. Press Pair phone again.',
  connection: 'Connection',
  connectionModes: Object.freeze([['auto', 'Automatic'], ['lan', 'Same Wi-Fi'], ['internet', 'Internet']]),
  tunnelHostname: 'Tunnel hostname',
  /** The Internet (Cloudflare tunnel) line by the link's relay state (zero-config-pairing.md §6.3; the lead's relay of the copy, 2026-12-10). */
  relayLine: Object.freeze({
    on: 'Internet: Cloudflare tunnel connected',
    starting: 'Internet: Cloudflare tunnel connecting',
    failed: 'Internet: Cloudflare tunnel down; retrying',
    unavailable: 'Internet: set the tunnel hostname and credentials file first',
  }),
  relayPrefix: 'Internet: ',
  publicUrl: 'Public MCP URL', credentials: 'Tunnel credentials file', cloudflared: 'cloudflared', trusts: (host) => 'DSH trusts ' + host,
  /** The tunnel line: restarting and failed name their reason in words (review 2026-12-09), so only the frame is fixed. */
  tunnel: Object.freeze({ off: 'off', starting: 'starting', connected: 'connected', restarting: Object.freeze(['restarting (']), failed: Object.freeze(['failed: ', '; retrying']) }),
  revoked: 'This phone\'s token was switched off or deleted.',
  /** The pencil's accessible name (the owner's request, 2026-12-10); zh: 重命名 · <label>. */
  rename: (label) => 'Rename · ' + label,
  renameZh: (label) => '重命名 · ' + label,
})