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
  /** FBTEST_CONNECTOR_CLIENT: another client.js (a base-commit copy beside the same chunks), for a regression check. */
  client: process.env.FBTEST_CONNECTOR_CLIENT ?? path.join(CONNECTOR, 'client.js'),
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
    /** The reveal panel's tunnel QR route (ARCH §7.2): POST exactly {entryKey, value}. */
    phoneQr: '/api/dsh-connector/phone/qr',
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
  /** More timers fired in one advance than this is a page that keeps rescheduling at once (a harness guard). */
  clockGuard: 10000,
  consoleLevels: Object.freeze(['error', 'warn', 'log', 'info', 'debug', 'trace', 'dir', 'table']),
  consoleError: 'error',
  storageAreas: Object.freeze(['localStorage', 'sessionStorage']),
  /** Fixture: what a refused clipboard write throws. */
  clipboardRefusal: 'fbtest: the clipboard refused the write',
  /**
   * The scripted phone/qr route (ARCH §7.2, §7.3): its refusal code, the tunnel state that draws a QR, the tunnel a
   * state route without a phone block stands for, and fixture answers (an svg naming its hostname, no quotes, so a
   * serialized tree can be searched for it; the v1 MCP URL; a DSH name).
   */
  qr: Object.freeze({
    notExposable: 'not-exposable',
    ready: 'ready',
    offTunnel: Object.freeze({ state: 'off', reason: null, hostname: null, since: null, restarts: 0 }),
    svg: (hostname) => '<svg><title>fbtest-qr for ' + hostname + '</title></svg>',
    mcpUrl: (hostname) => 'https://' + hostname + '/api/agent/mcp',
    dshName: 'Fishball lab',
  }),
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
    /** M3: the Pair phone button and the dialog's QR (both removed by token-first item 1, R1.6: asserted absent), the Phone tag and the Phone card (= the tunnel state). */
    pairPhone: 'data-dsh-connector-pair-phone', phoneQr: 'data-dsh-connector-phone-qr', phone: 'data-dsh-connector-phone',
    /** The owner's pencil (2026-12-10): a token row's rename button (= its entry key) and the inline label editor it opens. */
    rename: 'data-dsh-connector-rename-token', labelEditor: 'data-dsh-connector-label-editor',
    /** The owner (2026-12-10): a Sidebar row's plain tag while no Display name is saved. */
    displayNameUnset: 'data-dsh-connector-display-name-unset',
    /**
     * The token-first reveal panel (docs/design/phone-pairing-ui; the lead's brief P1–P6, 2026-12-11): the toolbar's one
     * button (New token / Cancel / Done), the panel (= its entry key), the value, the phone zone, the Tunnel choice, and
     * the tunnel status line (= its state; its reason or '').
     */
    panelToggle: 'data-dsh-connector-panel-toggle', revealValue: 'data-dsh-connector-reveal-value', phoneZone: 'data-dsh-connector-phone-zone',
    tunnelChoice: 'data-dsh-connector-tunnel-choice', tunnel: 'data-dsh-connector-tunnel', tunnelReason: 'data-dsh-connector-tunnel-reason',
  }),
  group: Object.freeze({ connected: 'connected', offline: 'offline', unused: 'unused' }),
  /** A long group shows this many rows before "Show {n} more" (design mockup.js UNUSED_SHOWN). */
  groupShown: 4,
  path: Object.freeze({
    port: Object.freeze(['approval', 'port']), dshName: Object.freeze(['approval', 'dshName']),
    /** The one phone setting left (token-first item 5, R5.4). */
    cloudflared: Object.freeze(['phone', 'cloudflared']),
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
  /** M3 phone words (the lead's relay of design §3.3 / §4.1, 2026-12-09): the Phone tag and the cloudflared field stay. */
  phoneTag: 'Phone', cloudflared: 'cloudflared',
  /**
   * Phone words the token-first redesign removed, asserted absent: Pair phone (item 1); the Connection control and its
   * modes, the three tunnel fields, the trust line and the tunnel line (item 5); the Internet link line (item 1).
   */
  removedPhone: Object.freeze({
    pairPhone: 'Pair phone',
    connection: 'Connection',
    connectionModes: Object.freeze(['Automatic', 'Same Wi-Fi']),
    fields: Object.freeze(['Tunnel hostname', 'Public MCP URL', 'Tunnel credentials file']),
    trusts: 'DSH trusts',
    relayPrefix: 'Internet: ',
    /** The tunnel line's frames (review 2026-12-09). */
    tunnel: Object.freeze(['restarting (', 'failed: ', '; retrying']),
  }),
  /** The pencil's accessible name (the owner's request, 2026-12-10); zh: 重命名 · <label>. */
  rename: (label) => 'Rename · ' + label,
  renameZh: (label) => '重命名 · ' + label,
  /** The token-first reveal panel and the tunnel status line, en / zh (the lead's brief P1–P7, 2026-12-11). */
  reveal: Object.freeze({
    en: Object.freeze({
      newToken: 'New token', cancel: 'Cancel', done: 'Done', shownOnce: 'Shown once', tokenCaption: 'Token', copy: 'Copy', copied: 'Copied',
      copyFailed: 'Copy failed; select the token and copy it by hand.', connectPhone: 'Connect a phone', tunnel: 'Tunnel', tunnelChosen: '✓ Tunnel',
      advanced: 'Advanced → Phone', back: 'Back', notOffered: (code) => 'The tunnel could not be offered for this token (' + code + ').',
      starting: 'Starting', off: 'Tunnel off (it runs while a switched-on token has chosen the tunnel)', failed: 'Failed to start',
      disconnected: 'Tunnel disconnected', retrying: (fix) => fix + ' · retrying automatically', connected: 'Tunnel connected',
      hostnameCaption: 'Tunnel hostname', waiting: 'Waiting for the phone to scan', qrLabel: 'QR code to connect a phone',
      paired: 'Paired', notYou: 'Not you? Delete', revoked: 'Revoked',
      reasons: Object.freeze({
        'cloudflared-missing': Object.freeze(['cloudflared is missing', 'install cloudflared, or set its path under Advanced → Phone']),
        exited: Object.freeze(['cloudflared exited', 'check the cloudflared process']),
        'spawn-failed': Object.freeze(['cloudflared could not be started', 'check that cloudflared may be executed']),
        'config-unwritable': Object.freeze(['the tunnel config cannot be written', 'check that the temporary folder is writable']),
        'no-hostname': Object.freeze(['no tunnel address was received', "check this computer's internet connection"]),
        'door-unavailable': Object.freeze(['the local entry for the tunnel could not open', 'check that a loopback port can be opened']),
      }),
    }),
    zh: Object.freeze({
      newToken: '新建 token', cancel: '取消', done: '完成', shownOnce: '只显示一次', copy: '复制', copied: '已复制',
      copyFailed: '复制失败；请选中 token 手动复制。', connectPhone: '用手机连接', tunnel: '隧道', tunnelChosen: '✓ 隧道',
      advanced: '高级 → 手机', back: '返回', notOffered: (code) => '无法为此 token 提供隧道（' + code + '）。',
      starting: '正在启动', off: '隧道未运行（有启用且选择了隧道的 token 时运行）', failed: '启动失败',
      disconnected: '隧道已断开', retrying: (fix) => fix + ' · 自动重试中', connected: '隧道已连接',
      hostnameCaption: '隧道主机名', waiting: '等待手机扫码', qrLabel: '手机连接二维码',
      paired: '已配对', notYou: '不是你？删除', revoked: '已撤销',
      reasons: Object.freeze({
        'cloudflared-missing': Object.freeze(['缺少 cloudflared', '安装 cloudflared，或在「高级 → 手机」中设置它的路径']),
        exited: Object.freeze(['cloudflared 已退出', '检查 cloudflared 进程']),
        'spawn-failed': Object.freeze(['无法启动 cloudflared', '检查 cloudflared 的执行权限']),
        'config-unwritable': Object.freeze(['无法写入隧道配置', '检查临时目录的写入权限']),
        'no-hostname': Object.freeze(['没有得到隧道地址', '检查本机的互联网连接']),
        'door-unavailable': Object.freeze(['无法打开隧道的本机入口', '检查本机能否打开回环端口']),
      }),
    }),
  }),
})