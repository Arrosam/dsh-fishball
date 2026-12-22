/**
 * dsh-connector's browser half (task C-TOKENS-REVEAL; design §5.9, §28; requirements 1.27, 1.28 R2;
 * R-ARCH-03, R-CON-10, R-TOK-03, R-TOK-11). It does four things, and works with dsh-connector-ui
 * uninstalled:
 * 1. its own settings page (docs/design/settings-redesign, approved 2026-12-06), one page with the settings kit's
 *    tabs (Access tokens, Sidebar, Watchdog, Tool overrides, Advanced, About), in two hosts: the Plugins page's
 *    `plugins.bundle.config` entry keyed `dsh-agent-connector`, and its own "Fishball connector" section of DSH's
 *    Settings window (Decision 5; the generated section shell client.fishball-settings.js), while DSH serves the
 *    row's settings;
 * 2. the marks part (client.marks.js): Hand over / Take back, "Managed by <agent>" and the managed
 *    row mark (DESIGN.md §28);
 * 3. the one home of the browser helpers over the connector UI backend (`UI_CLIENT`, exported as
 *    `ui`): the snapshot stream, the POST helper and the value store. The marks part and
 *    dsh-connector-ui's shell and attention part all draw from it, so a page opens one stream;
 * 4. the amenities part (client.amenities.js): the cards and Configure pages of its bundled members
 *    dsh-connector-adapter and dsh-connector-watchdog (packaging-bundle, 2026-12-05).
 *
 * Tokens: Access tokens manages tokens only (create, rename, revoke, delete, delete unused); the Sidebar tab holds each
 * paired agent's display name (the token entry's `displayName`, never its label), Override URL, order (the token order) and Show in sidebar (the
 * token's `sidebar` field, absent = shown). Every list change is one write of the row's `tokens` list through
 * DSH's config form, fenced by the revision it was read at, so a list changed meanwhile refuses the write instead
 * of being overwritten. Override URLs use the connector's quick-access route.
 *
 * The reveal (R-TOK-11): Create POSTs `{label}` to the owner-only create route; its one answer carries the value.
 * The value lives only in the reveal panel's state (docs/design/phone-pairing-ui), shown once with Copy and, under
 * it, 用手机连接：隧道 (the tunnel QR, drawn only once the tunnel is ready); 完成, where 新建 token was, drops it and
 * nothing re-opens it. It is never put in a URL, the settings document, the console or storage; it leaves the
 * page only to the owner-only phone/qr route that exposes the token the owner just saw.
 */
/**
 * The package's npm name (the user, 2026-11-17: `dsh-connector` is taken on npm). The Loader
 * registers a package's client under it (dsh-client-modules graphRow), and the settings slot key
 * starts with it; the row id below did not change.
 */
const PACKAGE_NAME = 'dsh-agent-connector'

window.__ModuleLoader__.load({
  id: PACKAGE_NAME,
  factory(require) {
    const React = require('react')
    const { Menu, Modal, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular, IconEditOutlineRegular, IconPlusOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    /**
     * The bundle's identity (design §5.9): the plugin page fills `plugins.bundle.config`, whose key is the bundle's
     * package name. The row id is the settings namespace DSH serves and stays `dsh-connector`. `section` is the
     * connector's own Settings window section (the shared shell's options; its editor slot is the connector's own,
     * since child slot names are global).
     */
    const PAGE = Object.freeze({
      id: 'dsh-connector',
      packageName: PACKAGE_NAME,
      slot: 'plugins.bundle.config',
      locale: 'dsh-connector-tokens',
      kit: 'dsh-connector-settings-kit',
      members: 'dsh-connector-members',
      tokensField: 'tokens',
      pageView: 'page',
      section: Object.freeze({
        chunk: './client.fishball-settings.js',
        options: Object.freeze({
          namespace: 'dsh-connector', id: 'dsh-connector', order: 26, editorSlot: 'dsh-connector.settings.editor', locale: 'dsh-connector-settings',
          // The package's shipped title (locale/*.json meta.title).
          title: Object.freeze({ en: 'Fishball connector', zh: 'Fishball 连接器' }),
          editors: Object.freeze(['dsh-connector']),
          // Plugin details opens the root bundle's page when the connector came with it, else its own.
          bundles: Object.freeze(['dsh-fishball-bundle', PACKAGE_NAME]), bundledDetails: 'dsh-fishball-bundle',
        }),
      }),
      kitChunk: './client.settings-kit.js',
      /** ConfigFormSnapshot.status values. */
      status: Object.freeze({ unavailable: 'unavailable', loading: 'loading' }),
      tabs: Object.freeze({ tokens: 'tokens', sidebar: 'sidebar', watchdog: 'watchdog', overrides: 'overrides', advanced: 'advanced', about: 'about' }),
      effect: Object.freeze({ locale: 'dsh-connector: settings page words', page: 'dsh-connector: settings page' }),
    })
    /**
     * The host half's routes, page-relative: the same paths as src/settings-page/constants.js
     * without the leading `/`. A browser chunk cannot import that Node module, so they are written
     * here once more: change both together.
     */
    const ROUTE = Object.freeze({
      create: 'api/dsh-connector/tokens/create',
      notice: 'api/dsh-connector/tokens/notice',
      state: 'api/dsh-connector/settings/state',
      quickAccess: 'api/dsh-connector/settings/quick-access',
      phoneQr: 'api/dsh-connector/phone/qr',
      post: Object.freeze({ method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: Object.freeze({ 'content-type': 'application/json' }) }),
      get: Object.freeze({ method: 'GET', cache: 'no-store', credentials: 'same-origin' }),
      /** The answer that could not be read: shown as this code. */
      unreadable: 'request-failed',
      invalidArguments: 'invalid-arguments',
    })
    const OP = Object.freeze({ set: 'set', unset: 'unset' })
    /** The other settings, by their path in the row's config (src/settings/constants.js SETTING; keep in step). */
    const SETTING_PATH = Object.freeze({
      approvalPort: Object.freeze(['approval', 'port']),
      dshName: Object.freeze(['approval', 'dshName']),
      cloudflared: Object.freeze(['phone', 'cloudflared']),
    })
    /** The Phone card's one field (docs/design/zero-config-pairing/ARCH.md §7.5), with its copy key. */
    const PHONE_FIELD = Object.freeze({ field: 'cloudflared', k: 'cn.phone.cloudflared' })
    /**
     * The tunnel's states (src/phone TUNNEL_STATE; ARCH §3.7), each with its badge's word key and tone, and the
     * reason's copy-key prefixes (src/phone TUNNEL_REASON values follow them). A browser chunk cannot import the
     * Node module: change both together.
     */
    const TUNNEL = Object.freeze({
      off: 'off', starting: 'starting', ready: 'ready',
      exitedReason: 'exited',
      word: Object.freeze({ off: 'phone.state.off', starting: 'phone.state.starting', ready: 'phone.state.ready', restarting: 'phone.state.restarting', failed: 'phone.state.failed' }),
      tone: Object.freeze({ off: 'plain', starting: 'warn', ready: 'ok', restarting: 'bad', failed: 'bad' }),
      why: 'phone.why.',
      fix: 'phone.fix.',
    })
    /**
     * The reveal panel's layout (docs/design/phone-pairing-ui settings.css: the dashed token line, the phone zone
     * under a rule, the QR in a white frame with its quiet zone in both themes, the details beside it and under it
     * when narrow).
     */
    const REVEAL_STYLE = Object.freeze({
      body: Object.freeze({ display: 'grid', gap: '14px' }),
      tokenField: Object.freeze({ display: 'grid', gap: '6px' }),
      tokenLine: Object.freeze({ padding: '8px 10px', borderRadius: 'var(--dsw-radius-sm)', border: '.5px dashed var(--dsw-alias-border-l4)', background: 'var(--dsw-alias-bg-layer-3)' }),
      tokenValue: Object.freeze({ userSelect: 'all', overflowWrap: 'anywhere' }),
      phoneZone: Object.freeze({ display: 'grid', gap: '10px', paddingTop: '14px', borderTop: '.5px solid var(--dsw-alias-settings-card-stroke)' }),
      statusBox: Object.freeze({ padding: '12px 14px', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-layer-3)' }),
      qrLayout: Object.freeze({ display: 'flex', flexWrap: 'wrap', gap: '24px', alignItems: 'center', padding: '16px', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-layer-3)' }),
      qrFrame: Object.freeze({ width: '240px', height: '240px', padding: '8px', boxSizing: 'border-box', background: '#ffffff', borderRadius: 'var(--dsw-radius-sm)' }),
      // Beside the code while there is room (the owner checks the host while the phone points at the code), under it when narrow.
      qrDetails: Object.freeze({ display: 'grid', gap: '6px', justifyItems: 'start', flex: '1 1 180px', minWidth: 0 }),
      hostname: Object.freeze({ overflowWrap: 'anywhere' }),
    })
    /** The chosen connection method's mark before its word (the design's ✓ 隧道). */
    const CHOSEN_MARK = '✓ '
    /** One reveal panel per created entry: a new Create mounts a fresh panel (its value, QR and choice start over). */
    const REVEAL_KEY = 'reveal:'
    /** A destructive text button's colour (Delete unused, 不是你？删除). */
    const DANGER_TEXT = Object.freeze({ color: 'var(--dsw-alias-state-error-primary)' })
    /** The `approval.port` bounds (src/settings/constants.js PORT_RANGE). */
    const PORT_RANGE = Object.freeze({ min: 0, max: 65535 })
    /** The approval listener's healthy status (mcp/oauth-web LISTENER_STATUS.ok); any other is shown by its words. */
    const LISTENER_OK = 'ok'
    /**
     * The connector's limits, in src/config.js LIMITS order, with the design's copy key of each. A browser chunk
     * cannot import that Node module: change both together.
     */
    const LIMITS = Object.freeze([
      Object.freeze({ field: 'maxQueuedInputs', k: 'cn.limit.queue' }),
      Object.freeze({ field: 'argumentExcerptBytes', k: 'cn.limit.callBytes' }),
      Object.freeze({ field: 'maxMessageBytes', k: 'cn.limit.messageBytes' }),
      Object.freeze({ field: 'readSessionMessages', k: 'cn.limit.readMessages' }),
      Object.freeze({ field: 'readSessionBytes', k: 'cn.limit.readBytes' }),
      Object.freeze({ field: 'approvalPendingPerClient', k: 'cn.limit.approvalPending' }),
    ])
    /**
     * Tool override rows (docs/design/override-name-shadowing UI.md §2.2): the states of src/contrib
     * constants.js SHADOW.state, each with its StateLine tone; `active` uses the kit's word, the others this page's.
     * The built-in row's sub line names the connector's package, which owns the built-in tools.
     */
    const OVERRIDE = Object.freeze({
      active: 'active', stateKey: 'overrideState.', builtInPackage: 'dsh-connector',
      tone: Object.freeze({ active: 'ok', shadowed: 'idle', quarantined: 'bad' }),
    })
    /** Scripting hooks (data attributes) for the page's parts. */
    const DATA = Object.freeze({
      root: 'data-dsh-connector-tokens',
      row: 'data-dsh-connector-token-row',
      group: 'data-dsh-connector-token-group',
      newToken: 'data-dsh-connector-new-token',
      panelToggle: 'data-dsh-connector-panel-toggle',
      notice: 'data-dsh-connector-notice',
      reveal: 'data-dsh-connector-reveal',
      agent: 'data-dsh-connector-sidebar-agent',
      displayNameUnset: 'data-dsh-connector-display-name-unset',
      approval: 'data-dsh-connector-approval',
      limits: 'data-dsh-connector-limits',
      override: 'data-dsh-connector-override',
      phone: 'data-dsh-connector-phone',
      revealValue: 'data-dsh-connector-reveal-value',
      phoneZone: 'data-dsh-connector-phone-zone',
      phoneQr: 'data-dsh-connector-phone-qr',
      tunnel: 'data-dsh-connector-tunnel',
      tunnelReason: 'data-dsh-connector-tunnel-reason',
      tunnelChoice: 'data-dsh-connector-tunnel-choice',
      renameToken: 'data-dsh-connector-rename-token',
      labelEditor: 'data-dsh-connector-label-editor',
    })
    /**
     * How often the page re-reads the connector's read-only state (pair rows, the approval
     * listener) while it is mounted and the document is visible (review UI-04): pairing, a
     * connection, last-seen and a listener retry change it without any config change. Once a
     * second, as embed-UI's window re-reads its child's status (dsh-connector-ui FRAME_UI.pollMs).
     */
    const STATE_POLL_MS = 1000
    /** The read-only state's three conditions: not read yet, read, or its last read failed. */
    const STATE_READ = Object.freeze({ loading: 'loading', ok: 'ok', failed: 'failed' })
    /** The kit Card's `state` values this page sets (client.settings-kit.js Card). */
    const CARD_STATE = Object.freeze({ loading: 'loading', unavailable: 'unavailable', readonly: 'readonly' })
    /** A token's group by its pair state: the keys of GROUP below. */
    const GROUP_ID = Object.freeze({ connected: 'connected', offline: 'offline', unused: 'unused' })
    /**
     * A token's group on Access tokens and the filter's values: by its pair state (design: Connected, Offline,
     * Never paired), with the copy key of each group's label and tip and the tone of its state dot.
     */
    const GROUP = Object.freeze({
      [GROUP_ID.connected]: Object.freeze({ k: 'cn.token.connected', tone: 'ok' }),
      [GROUP_ID.offline]: Object.freeze({ k: 'cn.token.offline', tone: 'bad' }),
      [GROUP_ID.unused]: Object.freeze({ k: 'cn.token.unused', tone: 'idle' }),
    })
    const ALL = 'all'
    /** A long group shows this many rows, then "Show {n} more" (mockup.js UNUSED_SHOWN). */
    const GROUP_SHOWN = 4
    /** The Sidebar row's source words (src/ui/constants.js SIDEBAR_SOURCE → the kit's words). */
    const SOURCE_WORD = Object.freeze({ override: 'override', agent: 'fromAgent', local: 'localDefault', none: 'notSet' })
    /** SIDEBAR_SOURCE.none: an entry the state route did not describe (yet). */
    const NO_SOURCE = 'none'
    /** The design's placeholder for a URL that is not set (mockup.js sidebarItem). */
    const NO_URL = '—'
    const SEPARATOR = ' · '
    /** The ⋯ menu's two items. */
    const MENU = Object.freeze({ toggle: 'toggle', remove: 'remove', glyph: '⋯' })
    /**
     * The order buttons: a step and the arrow each one draws. The design gives the buttons no words, so each
     * button's accessible name is the copy's 'Order' label, the agent's name and its arrow (read out as "up
     * arrow" / "down arrow"), which keeps every button's name distinct without new words.
     */
    const MOVE = Object.freeze({ up: Object.freeze({ step: -1, arrow: '↑' }), down: Object.freeze({ step: 1, arrow: '↓' }) })
    const ICON = 14
    /** The key that closes an inline editor without saving. */
    const KEY = Object.freeze({ escape: 'Escape' })
    /** A row child that takes a line of its own under the row (the kit's item wraps). */
    const OWN_LINE = Object.freeze({ flex: '1 1 100%' })
    /** The marks part's chunk (beside this file: DSH serves only client.<name>.js there), its effect label and its load-failure line. */
    const MARKS = Object.freeze({ chunk: './client.marks.js', effect: 'dsh-connector: marks part', unavailable: 'dsh-connector: part unavailable' })
    /** The bundled members' cards and Configure pages (client.amenities.js), started with the kit. */
    const AMENITIES = Object.freeze({ chunk: './client.amenities.js', effect: 'dsh-connector: settings parts', unavailable: MARKS.unavailable })

    /** The shipped words this page still uses (refusals, notices, the reveal); every other word is the kit's copy. */
    const en = {
      lang: 'en',
      summary: 'Tokens for agents that connect to this DSH.',
      labelEmpty: 'No label',
      // The sidebar's hosted row without a name reads this (dsh-connector-ui client.shell.js hostedTitle).
      hostedTitle: 'Fishball',
      rename: 'Rename',
      idPrefix: 'ID:',
      // Marks the Sidebar row's token label as auxiliary: the row is named by its sidebar button (the owner, 2026-12-10).
      tokenPrefix: 'Token:',
      // Tags a Sidebar row whose title is the agent's own name because no Display name is saved.
      displayNameUnset: 'No display name',
      saveFailed: 'The settings were not saved.',
      stateFailed: 'The connector\'s status could not be read ({code}).',
      quickAccessClearFailed: 'Could not restore the Fishball URL.',
      quickAccessFailed: 'Could not save the override.',
      quickAccessInvalid: 'Enter an absolute HTTP(S) URL without credentials.',
      createFailed: 'No token was created ({code}).',
      notice: 'These tokens are duplicated or were added by hand, so they refuse service until this is fixed: {labels}. Delete them and create new ones.',
      noticeSeparator: '; ',
      labelSeparator: ', ',
      copied: 'Copied',
      copyFailed: 'Copy failed; select the token and copy it by hand.',
      'approval.approval-port-in-use': 'the port is in use; it is tried again every 30 seconds. Choose another port or free this one.',
      'overrideState.shadowed': 'Shadowed',
      'overrideState.quarantined': 'Quarantined',
      'phone.tokenField': 'Token',
      'phone.connect': 'Connect a phone',
      'phone.tunnel': 'Tunnel',
      'phone.settings': 'Advanced → Phone',
      'phone.back': 'Back',
      'phone.qrAlt': 'QR code to connect a phone',
      'phone.qrFailed': 'The tunnel could not be offered for this token ({code}).',
      'phone.hostname': 'Tunnel hostname',
      'phone.waiting': 'Waiting for the phone to scan',
      'phone.retrying': 'retrying automatically',
      'phone.paired': 'Paired',
      'phone.notYou': 'Not you? Delete',
      'phone.revoked': 'Revoked',
      'phone.state.off': 'Tunnel off (it runs while a switched-on token has chosen the tunnel)',
      'phone.state.starting': 'Starting',
      'phone.state.ready': 'Tunnel connected',
      'phone.state.restarting': 'Tunnel disconnected',
      'phone.state.failed': 'Failed to start',
      'phone.why.exited': 'cloudflared exited',
      'phone.why.cloudflared-missing': 'cloudflared is missing',
      'phone.why.spawn-failed': 'cloudflared could not be started',
      'phone.why.config-unwritable': 'the tunnel config cannot be written',
      'phone.why.no-hostname': 'no tunnel address was received',
      'phone.why.door-unavailable': 'the local entry for the tunnel could not open',
      'phone.fix.exited': 'check the cloudflared process',
      'phone.fix.cloudflared-missing': 'install cloudflared, or set its path under Advanced → Phone',
      'phone.fix.spawn-failed': 'check that cloudflared may be executed',
      'phone.fix.config-unwritable': 'check that the temporary folder is writable',
      'phone.fix.no-hostname': 'check this computer\'s internet connection',
      'phone.fix.door-unavailable': 'check that a loopback port can be opened',
    }
    const zh = {
      lang: 'zh',
      summary: '连接到此 DSH 的 agent 所用的 token。',
      labelEmpty: '无标签',
      hostedTitle: 'Fishball',
      rename: '重命名',
      idPrefix: 'ID:',
      tokenPrefix: 'Token:',
      displayNameUnset: '未设置显示名称',
      saveFailed: '设置没有保存。',
      stateFailed: '无法读取连接器的状态（{code}）。',
      quickAccessClearFailed: '未能恢复 Fishball URL。',
      quickAccessFailed: '无法保存覆盖 URL。',
      quickAccessInvalid: '请输入不含凭据的绝对 HTTP(S) URL。',
      createFailed: '没有创建 token（{code}）。',
      notice: '这些 token 重复或是手动添加的，在修复之前拒绝服务：{labels}。请删除它们并新建。',
      noticeSeparator: '；',
      labelSeparator: '、',
      copied: '已复制',
      copyFailed: '复制失败；请选中 token 手动复制。',
      'approval.approval-port-in-use': '端口被占用；每 30 秒重试一次。请换一个端口或释放此端口。',
      'overrideState.shadowed': '被遮蔽',
      'overrideState.quarantined': '已隔离',
      'phone.tokenField': 'Token',
      'phone.connect': '用手机连接',
      'phone.tunnel': '隧道',
      'phone.settings': '高级 → 手机',
      'phone.back': '返回',
      'phone.qrAlt': '手机连接二维码',
      'phone.qrFailed': '无法为此 token 提供隧道（{code}）。',
      'phone.hostname': '隧道主机名',
      'phone.waiting': '等待手机扫码',
      'phone.retrying': '自动重试中',
      'phone.paired': '已配对',
      'phone.notYou': '不是你？删除',
      'phone.revoked': '已撤销',
      'phone.state.off': '隧道未运行（有启用且选择了隧道的 token 时运行）',
      'phone.state.starting': '正在启动',
      'phone.state.ready': '隧道已连接',
      'phone.state.restarting': '隧道已断开',
      'phone.state.failed': '启动失败',
      'phone.why.exited': 'cloudflared 已退出',
      'phone.why.cloudflared-missing': '缺少 cloudflared',
      'phone.why.spawn-failed': '无法启动 cloudflared',
      'phone.why.config-unwritable': '无法写入隧道配置',
      'phone.why.no-hostname': '没有得到隧道地址',
      'phone.why.door-unavailable': '无法打开隧道的本机入口',
      'phone.fix.exited': '检查 cloudflared 进程',
      'phone.fix.cloudflared-missing': '安装 cloudflared，或在「高级 → 手机」中设置它的路径',
      'phone.fix.spawn-failed': '检查 cloudflared 的执行权限',
      'phone.fix.config-unwritable': '检查临时目录的写入权限',
      'phone.fix.no-hostname': '检查本机的互联网连接',
      'phone.fix.door-unavailable': '检查本机能否打开回环端口',
    }

    const routeUrl = (path) => new URL(path, document.baseURI).toString()

    /**
     * The connector UI backend's routes, page-relative: src/ui/constants.js UI_ROUTE without the
     * leading `/` (K3 host-services/ui.d.ts). A browser chunk cannot import that Node module, so they
     * are written here once more: change both together. Embed UI reads the same paths from its host
     * half's `services` answer; both resolve to one URL, so they share one store (uiSnapshots).
     */
    const UI_ROUTE = Object.freeze({
      state: 'api/dsh-connector/ui/state',
      events: 'api/dsh-connector/ui/events',
      handOver: 'api/dsh-connector/ui/handover',
      takeBack: 'api/dsh-connector/ui/takeback',
      dismiss: 'api/dsh-connector/ui/notice/dismiss',
      opened: 'api/dsh-connector/ui/opened',
    })
    /**
     * The snapshot streams' reopen rule (eventStore): EventSource's `readyState` CLOSED, and the
     * wait before a new stream. 2 s: soon enough to follow a connector reload, slow enough not to
     * hammer a DSH whose connector is gone for good.
     */
    const STREAM = Object.freeze({ closed: 2, reopenMs: 2000 })
    const VISIBILITY_EVENT = 'visibilitychange'
    const JSON_HEADERS = Object.freeze({ 'content-type': 'application/json' })
    /**
     * The connector UI backend's snapshot before its first frame (src/ui/state.js `snapshot()`):
     * nothing managed, no target, the light off, no notice. Without the backend's routes (the
     * connector row not loaded) it stays this, so nothing is drawn and nothing is logged.
     */
    const EMPTY_UI = Object.freeze({
      marks: Object.freeze([]), targets: Object.freeze([]),
      attention: Object.freeze({ count: 0, important: false }), notice: null, light: Object.freeze({ on: false, important: false }),
    })

    /** One value components share and follow (dialog requests, seats); set() notifies them. */
    function valueStore(initial) {
      let current = initial
      const listeners = new Set()
      return {
        get: () => current,
        set: (next) => { current = next; for (const listener of listeners) listener() },
        subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
      }
    }

    /**
     * One shared EventSource at `path` while the page is visible and has subscribers. Hidden tabs
     * must release their HTTP/1.1 connection for host requests (DSH also streams per tab). Opening
     * the route sends a whole current snapshot, so a resumed tab needs no replay or polling.
     *
     * EventSource retries a dropped connection by itself, but gives up for good when an answer is
     * not a 200 event stream, as while the connector row reloads and its routes are briefly gone.
     * Then the store shows `initial` (nothing it showed is still known to be true) and opens a new
     * stream after STREAM.reopenMs while anyone still follows it, so the UI comes back live
     * without a page reload (R-UI-05, R-UI-10).
     */
    function eventStore(path, initial) {
      let snapshot = initial
      const listeners = new Set()
      let source
      let reopen
      const notify = () => { for (const listener of listeners) listener() }
      const stop = () => {
        const previous = source
        source = undefined
        previous?.close()
        clearTimeout(reopen)
        reopen = undefined
        // A notice or owner can change while disconnected. Don't offer its old action on resume.
        if (snapshot !== initial) { snapshot = initial; notify() }
      }
      const open = () => {
        if (document.hidden || !listeners.size || source || reopen !== undefined) return
        const current = new EventSource(routeUrl(path))
        source = current
        current.onmessage = (event) => {
          if (source !== current) return
          let next
          try { next = JSON.parse(event.data) } catch { return }
          snapshot = next
          notify()
        }
        current.onerror = () => {
          if (source !== current || current.readyState !== STREAM.closed) return
          source = undefined
          snapshot = initial
          if (!document.hidden) reopen = setTimeout(() => { reopen = undefined; open() }, STREAM.reopenMs)
          notify()
        }
      }
      const followVisibility = () => { if (document.hidden) stop(); else open() }
      return {
        subscribe(listener) {
          if (!listeners.size) document.addEventListener?.(VISIBILITY_EVENT, followVisibility)
          listeners.add(listener)
          open()
          return () => {
            listeners.delete(listener)
            if (listeners.size > 0) return
            document.removeEventListener?.(VISIBILITY_EVENT, followVisibility)
            stop()
          }
        },
        get: () => snapshot,
      }
    }
    /**
     * The one store of the backend's `events` route, keyed by its resolved URL and shared by every
     * part of either package, so a page opens one stream however many parts draw.
     */
    const uiStores = new Map()
    function uiSnapshots(path) {
      const url = routeUrl(path)
      if (!uiStores.has(url)) uiStores.set(url, eventStore(path, EMPTY_UI))
      return uiStores.get(url)
    }
    /**
     * The hook a part draws the backend's snapshot with, followed live (R-UI-05, R-UI-10: no
     * reload). @param routes - the backend's page-relative routes (UI_ROUTE, or Embed UI's `ui`).
     */
    const snapshotHook = (routes) => function useSnapshot() {
      const store = uiSnapshots(routes.events)
      return React.useSyncExternalStore(store.subscribe, store.get)
    }
    /**
     * The same shared store outside React (`{subscribe, get}`), for a part that registers slot
     * entries from the snapshot (dsh-connector-ui's one sidebar entry per agent window). While the
     * stream is closed or dropped, `get` answers the empty state, which has no `windows`.
     */
    const snapshotStore = (routes) => uiSnapshots(routes.events)

    /** POST one command to the Host. @returns { ok, code, answer } (the Host's refusal code and the whole answer). */
    async function send(path, body, signal) {
      try {
        const response = await fetch(routeUrl(path), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), signal })
        if (response.ok) return { ok: true, code: null, answer: await response.json().catch(() => ({})) }
        const answer = await response.json().catch(() => ({}))
        return { ok: false, code: typeof answer.code === 'string' ? answer.code : null, answer }
      } catch {
        return { ok: false, code: null, answer: null }
      }
    }

    /**
     * The browser helpers over the connector UI backend, exported as `ui` on this entry. Their one
     * home (DESIGN.md §28): this package's marks part and dsh-connector-ui's shell and attention
     * part use them, so neither package keeps a copy. dsh-connector-ui reaches them through
     * `require.async('dsh-agent-connector')` (its `dsh.client.external`).
     */
    const UI_CLIENT = Object.freeze({ routes: UI_ROUTE, apiUrl: routeUrl, snapshotHook, snapshotStore, send, valueStore, visibilityEvent: VISIBILITY_EVENT })
    /** One call to the host half: its JSON answer, or `{ok: false, code}` when it cannot be read. */
    async function call(path, init) {
      try {
        const answer = await (await fetch(routeUrl(path), init)).json()
        if (answer !== null && typeof answer === 'object' && typeof answer.ok === 'boolean') return answer
      } catch { /* unreachable or unreadable: the code below */ }
      return { ok: false, code: ROUTE.unreadable }
    }

    /** The settings list as the page edits it: `{label, enabled, key}` items, a boolean `sidebar` and a string `displayName` kept as saved. */
    const listOf = (value) => (Array.isArray(value?.[PAGE.tokensField]) ? value[PAGE.tokensField] : [])
      .map((item) => ({
        label: typeof item?.label === 'string' ? item.label : '', enabled: item?.enabled === true, key: typeof item?.key === 'string' ? item.key : '',
        ...(typeof item?.sidebar === 'boolean' ? { sidebar: item.sidebar } : {}),
        ...(typeof item?.displayName === 'string' ? { displayName: item.displayName } : {}),
      }))
    const valueAt = (value, path) => path.reduce((node, key) => node?.[key], value)
    /** One op for a path: '' or undefined clears it (the row's default comes back). */
    const op = (path, value) => (value === '' || value === undefined ? { op: OP.unset, path: [...path] } : { op: OP.set, path: [...path], value })
    const groupOf = (entry) => (entry?.paired !== true ? GROUP_ID.unused : entry.connected ? GROUP_ID.connected : GROUP_ID.offline)
    /** The agent's own name as the pair state gives it, else its bound id. */
    const agentName = (t, entry) => (entry?.paired ? entry.name ?? (entry.id ? t('idPrefix') + ' ' + entry.id : null) : null)

    /**
     * The connector's read-only state (the state route: pair rows, the approval listener, the overrides), read
     * while `active` at once and every STATE_POLL_MS while the document is visible (review UI-04). A poll is
     * skipped while one is in flight; `read()` always asks. Only the newest read's answer is kept, and a failed
     * read keeps the last good value so a draft does not lose its rows.
     */
    function useRuntimeState(active) {
      const [state, setState] = React.useState({ status: STATE_READ.loading })
      const latest = React.useRef(0)
      const inFlight = React.useRef(0)
      const read = React.useCallback(async () => {
        const ticket = ++latest.current
        inFlight.current++
        let answer
        try { answer = await call(ROUTE.state, ROUTE.get) } finally { inFlight.current-- }
        if (ticket !== latest.current) return
        setState((current) => {
          const next = answer.ok ? { status: STATE_READ.ok, value: answer }
            : { status: STATE_READ.failed, code: answer.code ?? ROUTE.unreadable, value: current.value }
          return JSON.stringify(current) === JSON.stringify(next) ? current : next
        })
      }, [])
      React.useEffect(() => {
        if (!active) return undefined
        void read()
        const timer = setInterval(() => { if (!document.hidden && inFlight.current === 0) void read() }, STATE_POLL_MS)
        return () => { clearInterval(timer); latest.current++ }
      }, [active, read])
      return { state, read }
    }

    /**
     * The page's shared context: the row's config form (the Plugins page may hand its own `form`, plugin-manager
     * ConfigPageForm; else DSH's `configForms`), the token list and its one write, the read-only state, the card
     * state the form implies, and the duplicate notice.
     */
    function usePageContext(ctx, kit, t, configForm, hostForm) {
      const live = React.useSyncExternalStore((listener) => configForm.subscribe(listener), () => configForm.getSnapshot())
      const snapshot = hostForm?.state ?? live
      const mutate = hostForm?.mutate ?? ((ops, revision) => configForm.mutate(ops, revision))
      const served = snapshot !== undefined && snapshot.status !== PAGE.status.unavailable
      const runtime = useRuntimeState(served)
      const [notice, setNotice] = React.useState(null)
      const refreshNotice = React.useCallback(async () => {
        const [answer] = await Promise.all([call(ROUTE.notice, ROUTE.get), runtime.read()])
        setNotice(answer.ok ? answer.notice ?? null : null)
      }, [runtime.read])
      React.useEffect(() => { if (served) void refreshNotice() }, [refreshNotice, served, snapshot?.revision])
      const cardState = !served ? CARD_STATE.unavailable : snapshot.status === PAGE.status.loading || snapshot.value === undefined ? CARD_STATE.loading : snapshot.writable ? undefined : CARD_STATE.readonly
      /** Writes ops fenced by the revision read now; true when DSH accepted them. */
      const write = async (ops) => {
        let accepted = false
        try { accepted = Boolean(await mutate(ops, snapshot.revision)) } catch { accepted = false }
        await refreshNotice()
        return accepted
      }
      const list = listOf(snapshot?.value)
      const known = runtime.state.status === STATE_READ.ok
      // A list card waits for both the form and the first state read (its rows need the pair states).
      const listState = cardState ?? (known ? undefined : CARD_STATE.loading)
      const state = runtime.state.value
      return {
        ctx, kit, t, value: snapshot?.value ?? {}, list, cardState, listState, disabled: cardState !== undefined, write, runtime, known, notice,
        entryOf: (key) => state?.entries?.find((entry) => entry.key === key),
        state,
        /** One write of the whole token list, changed by `change(items)`. */
        writeList: (change) => write([{ op: OP.set, path: [PAGE.tokensField], value: change(list.map((item) => ({ ...item }))) }]),
      }
    }

    /**
     * A card whose controls save at once: ✓ Saved after an accepted write, the failure line (the shipped
     * saveFailed) after a refused one. `run(write)` checks the write's answer.
     */
    function useImmediate(page) {
      const [saved, flash] = page.kit.useSavedFlash()
      const [failed, setFailed] = React.useState(false)
      const run = async (write) => {
        const ok = await write()
        setFailed(!ok)
        if (ok) flash()
        return ok
      }
      return { saved, run, error: failed ? h(page.kit.FieldError, { text: page.t('saveFailed') }) : null }
    }

    /** The failed state read, once for the page, with Retry (review UI-04). */
    function StateFailure({ page }) {
      const { runtime, kit, t } = page
      if (runtime.state.status !== STATE_READ.failed) return null
      return h(kit.Line, null, h('div', { className: kit.css.grow }, h(kit.FieldError, { text: t('stateFailed', { code: runtime.state.code }) })),
        h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', onClick: () => void runtime.read() }, kit.copy.word('retry')))
    }

    /** The duplicate notice (R3, R5): labels only, one group per problem. */
    function Notice({ page }) {
      const { notice, t, kit } = page
      if (notice === null) return null
      const labels = notice.labels.map((group) => group.join(t('labelSeparator'))).join(t('noticeSeparator'))
      return h('p', { className: kit.css.error, role: 'alert', [DATA.notice]: notice.code }, t('notice', { labels }))
    }

    // ---------------------------------------------------------------- Access tokens

    /**
     * New token: a form that folds open under the filters: name and Create (the owner-only create route, R-TOK-11).
     * Its one answer opens the reveal panel (`onCreated` gets `{entryKey, label, value}`); the toolbar's button
     * cancels the form.
     */
    function NewTokenForm({ page, open, onCreated }) {
      const { kit, t } = page
      const [name, setName] = React.useState('')
      const [problem, setProblem] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const input = React.useRef(null)
      const id = React.useId()
      React.useEffect(() => { if (open) input.current?.focus(); else { setName(''); setProblem(null) } }, [open])
      const create = async (event) => {
        event?.preventDefault()
        if (busy || name.trim() === '') { input.current?.focus(); return }
        setBusy(true)
        setProblem(null)
        const answer = await call(ROUTE.create, { ...ROUTE.post, body: JSON.stringify({ label: name.trim() }) })
        setBusy(false)
        if (!answer.ok || typeof answer.value !== 'string' || typeof answer.entryKey !== 'string') { setProblem(t('createFailed', { code: answer.code ?? ROUTE.unreadable })); return }
        onCreated({ entryKey: answer.entryKey, label: answer.label ?? name.trim(), value: answer.value })
        await page.runtime.read()
      }
      return h(kit.Collapse, { open },
        h('form', { onSubmit: (event) => void create(event), style: { display: 'grid', gap: '10px', padding: '12px 16px', border: '1px dashed var(--dsw-alias-border-l4)', borderRadius: 'var(--dsw-radius-xl)' }, [DATA.newToken]: true },
          h(kit.Line, null,
            h('div', { className: kit.css.grow }, h(kit.TextInput, { ref: input, id, value: name, placeholder: kit.copy.word('tokenName'), 'aria-label': kit.copy.word('tokenName'), disabled: page.disabled || busy,
              invalid: Boolean(problem), errorId: id + '-error', onChange: (event) => { setName(event.target.value); setProblem(null) } })),
            h(kit.Button, { type: 'submit', size: 'sm', variant: 'primary', disabled: page.disabled || busy || name.trim() === '' }, kit.copy.word('create'))),
          h(kit.FieldError, { id: id + '-error', text: problem })))
    }

    /**
     * The tunnel's state as one status line (the reveal panel while it waits, and Advanced → Phone): its badge,
     * and for a failure the reason, what fixes it and that it retries by itself (docs/design/phone-pairing-ui
     * DESIGN.md 状态判定). A `starting` that still carries a reason is a retry after that failure, so the failure
     * stays on screen instead of flickering. `off` is said only where asked (`showOff`).
     */
    function TunnelStatus({ page, tunnel, showOff = false }) {
      const { kit, t } = page
      if (!tunnel || (tunnel.state === TUNNEL.off && !showOff)) return null
      const failing = tunnel.reason !== null && tunnel.reason !== undefined && tunnel.state !== TUNNEL.ready
      const badge = failing ? (tunnel.reason === TUNNEL.exitedReason ? TUNNEL.word.restarting : TUNNEL.word.failed) : TUNNEL.word[tunnel.state] ?? TUNNEL.word.failed
      return h(kit.Line, { role: 'status', [DATA.tunnel]: tunnel.state, [DATA.tunnelReason]: tunnel.reason ?? '' },
        h(kit.KitTag, { tone: failing ? 'bad' : TUNNEL.tone[tunnel.state] ?? 'bad' }, t(badge)),
        failing ? h('strong', null, t(TUNNEL.why + tunnel.reason)) : null,
        failing ? h('span', { className: kit.css.muted }, t(TUNNEL.fix + tunnel.reason) + SEPARATOR + t('phone.retrying')) : null)
    }

    /**
     * The one reveal (docs/design/phone-pairing-ui DESIGN.md; ARCH.md §2, §7.5): the new token's text with Copy,
     * and under it "用手机连接：隧道". Choosing 隧道 exposes this token (the phone/qr route); the QR appears under
     * the text only while the panel still holds the value, the entry is enabled and unpaired, and the tunnel is
     * ready with the hostname the QR was drawn for; in any other state no scannable code is shown. A paired entry
     * replaces the reveal with its pair and "不是你？删除"; an entry switched off or deleted elsewhere replaces it
     * with 已撤销. The toolbar's 完成 drops the value and the QR; it never revokes the entry.
     */
    function RevealPanel({ page, reveal }) {
      const { kit, t } = page
      const [copied, setCopied] = React.useState(null)
      const [exposed, setExposed] = React.useState(false)
      const [qr, setQr] = React.useState(null)
      const [problem, setProblem] = React.useState(null)
      const [inline, setInline] = React.useState(false)
      const asking = React.useRef(false)
      const immediate = useImmediate(page)
      const entry = page.entryOf(reveal.entryKey)
      const tunnel = page.state?.phone?.tunnel
      // Revoked only once the state has listed the entry: right after Create the state may predate it.
      const seen = React.useRef(false)
      if (entry !== undefined) seen.current = true
      const revoked = page.known && seen.current && (entry === undefined || !entry.enabled)
      const paired = exposed && entry?.paired === true
      const ready = tunnel?.state === TUNNEL.ready
      // Every condition must be known to hold now: a failed state read hides the code too.
      const shown = page.known && exposed && !revoked && !paired && ready && qr !== null && qr.hostname === tunnel.hostname
      // One request at a time; a waiting answer only marks the choice (the state poll follows the tunnel).
      const ask = React.useCallback(async () => {
        if (asking.current) return
        asking.current = true
        const answer = await call(ROUTE.phoneQr, { ...ROUTE.post, body: JSON.stringify({ entryKey: reveal.entryKey, value: reveal.value }) })
        asking.current = false
        if (!answer.ok) { setProblem(t('phone.qrFailed', { code: answer.code ?? ROUTE.unreadable })); return }
        setProblem(null)
        setExposed(true)
        if (answer.ready === true && typeof answer.svg === 'string') setQr({ svg: answer.svg, hostname: answer.hostname })
        await page.runtime.read()
      }, [reveal.entryKey, reveal.value, t, page.runtime.read])
      // A ready tunnel without a QR for its hostname (first ready, or a new hostname after a restart) is asked again.
      React.useEffect(() => {
        if (exposed && !revoked && !paired && ready && qr?.hostname !== tunnel.hostname) void ask()
      }, [exposed, revoked, paired, ready, tunnel?.hostname, qr?.hostname, ask])
      const copy = async () => {
        try { await navigator.clipboard.writeText(reveal.value); setCopied(true) } catch { setCopied(false) }
      }
      const remove = () => immediate.run(() => page.writeList((items) => items.filter((item) => item.key !== reveal.entryKey)))
      const result = revoked ? h(kit.Line, null, h(kit.KitTag, { tone: 'bad' }, t('phone.revoked')), h('span', null, reveal.label))
        : paired ? h(kit.Line, null, h(kit.KitTag, { tone: 'ok' }, t('phone.paired')), h('span', null, agentName(t, entry) ?? kit.copy.word('phone')),
          h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', disabled: page.disabled, onClick: () => void remove(), style: DANGER_TEXT }, t('phone.notYou')))
          : null
      // Ready but no QR for this hostname yet: still "starting" to the owner, never an old code.
      const waiting = ready ? { ...tunnel, state: TUNNEL.starting } : tunnel
      const status = inline ? h(PhoneCard, { page })
        : !exposed ? null
          : shown ? h('div', { style: REVEAL_STYLE.qrLayout },
            h('div', { [DATA.phoneQr]: qr.hostname, role: 'img', 'aria-label': t('phone.qrAlt'), style: REVEAL_STYLE.qrFrame, dangerouslySetInnerHTML: { __html: qr.svg } }),
            h('div', { style: REVEAL_STYLE.qrDetails },
              h(TunnelStatus, { page, tunnel }),
              h('span', { className: kit.css.muted }, t('phone.hostname')),
              h('span', { className: kit.css.mono, style: REVEAL_STYLE.hostname }, qr.hostname),
              h('span', { className: kit.css.muted }, t('phone.waiting'))))
            : h('div', { style: REVEAL_STYLE.statusBox }, h(TunnelStatus, { page, tunnel: waiting, showOff: true }))
      return h(kit.Card, { title: reveal.label, purpose: null, [DATA.reveal]: reveal.entryKey, end: result ? null : h(kit.KitTag, { tone: 'warn' }, kit.copy.word('tokenOnce')) },
        result ?? h('div', { style: REVEAL_STYLE.body },
          h('div', { style: REVEAL_STYLE.tokenField },
            h('span', { className: kit.css.muted }, t('phone.tokenField')),
            h(kit.Line, { style: REVEAL_STYLE.tokenLine },
              h('span', { className: kit.css.mono + ' ' + kit.css.grow, style: REVEAL_STYLE.tokenValue, [DATA.revealValue]: true }, reveal.value),
              h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', onClick: () => void copy() }, copied === true ? t('copied') : kit.copy.word('copy'))),
            copied === false ? h(kit.FieldError, { text: t('copyFailed') }) : null),
          h('section', { style: REVEAL_STYLE.phoneZone, [DATA.phoneZone]: true },
            h(kit.Line, null,
              h('strong', null, t('phone.connect')),
              h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', 'aria-pressed': exposed, disabled: page.disabled || exposed || inline, onClick: () => void ask(), [DATA.tunnelChoice]: true },
                (exposed ? CHOSEN_MARK : '') + t('phone.tunnel')),
              h('span', { className: kit.css.end }, h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', 'aria-expanded': inline, onClick: () => setInline(!inline) }, t(inline ? 'phone.back' : 'phone.settings')))),
            h(kit.FieldError, { text: problem }),
            status),
          immediate.error))
    }

    /**
     * The token label's inline editor (the pencil): Save or Enter writes the trimmed label at once, Cancel or
     * Escape closes it unchanged. A blank label cannot be saved (the registry and the create route require one).
     * `save(label)` answers whether the write was accepted; the editor stays open after a refused one.
     */
    function LabelEditor({ page, value, save, close }) {
      const { kit } = page
      const [draft, setDraft] = React.useState(value)
      const [busy, setBusy] = React.useState(false)
      const input = React.useRef(null)
      // Focus on open and again after a refused write (the input is disabled, so blurred, while it runs).
      React.useEffect(() => { if (!busy) input.current?.focus() }, [busy])
      const label = draft.trim()
      const submit = async (event) => {
        event.preventDefault()
        if (busy || label === '') return
        setBusy(true)
        const ok = await save(label)
        setBusy(false)
        if (ok) close()
      }
      // Not while a write runs (its answer would land on a closed editor), and not while an IME composes
      // (Escape then drops the candidate). stopPropagation keeps the enclosing dialog open.
      const escape = (event) => {
        if (event.key !== KEY.escape || event.nativeEvent.isComposing) return
        event.stopPropagation()
        if (!busy) close()
      }
      return h('form', { onSubmit: (event) => void submit(event), onKeyDown: escape, [DATA.labelEditor]: true },
        h(kit.Line, null,
          h('div', { className: kit.css.grow }, h(kit.TextInput, { ref: input, value: draft, 'aria-label': kit.copy.word('tokenName'), disabled: page.disabled || busy, onChange: (event) => setDraft(event.target.value) })),
          h(kit.Button, { type: 'submit', size: 'sm', variant: 'primary', disabled: page.disabled || busy || label === '' }, busy ? kit.copy.word('saving') : kit.copy.word('save')),
          h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', disabled: busy, onClick: close }, kit.copy.word('cancel'))))
    }

    /**
     * One token row: label with its pencil (sub: the agent's name), Hosted or Phone, its state, the enabled switch
     * and the ⋯ menu. The label is the token's own name; the sidebar's Display name never changes it, and renaming
     * the token never changes the sidebar (the owner, 2026-12-09).
     */
    function TokenRow({ page, immediate, item, index, fresh }) {
      const { kit, t } = page
      const [menu, setMenu] = React.useState(false)
      const [renaming, setRenaming] = React.useState(false)
      // The pencil stays mounted (disabled while editing) so focus returns to it when the editor closes.
      const pencilBox = React.useRef(null)
      const wasRenaming = React.useRef(false)
      React.useEffect(() => {
        if (wasRenaming.current && !renaming) pencilBox.current?.querySelector('[' + DATA.renameToken + ']')?.focus()
        wasRenaming.current = renaming
      }, [renaming])
      const entry = page.entryOf(item.key)
      const group = GROUP[groupOf(entry)]
      const label = item.label || t('labelEmpty')
      const setEnabled = (enabled) => immediate.run(() => page.writeList((items) => { items[index] = { ...items[index], enabled }; return items }))
      // An unchanged label (both trimmed) writes nothing.
      const rename = (next) => (next === item.label.trim() ? true : immediate.run(() => page.writeList((items) => { items[index] = { ...items[index], label: next }; return items })))
      const pencil = h('span', { ref: pencilBox }, h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', 'aria-label': t('rename') + SEPARATOR + label, disabled: page.disabled || renaming, onClick: () => setRenaming(true), [DATA.renameToken]: item.key },
        h(IconEditOutlineRegular, { size: ICON })))
      const remove = () => immediate.run(() => page.writeList((items) => items.filter((_, position) => position !== index)))
      const trigger = h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', 'aria-label': kit.copy.word('edit'), 'aria-haspopup': 'menu', 'aria-expanded': menu, disabled: page.disabled, onClick: () => setMenu(!menu) }, MENU.glyph)
      return h(kit.Item, {
        name: label, sub: agentName(t, entry), className: kit.css.item + (fresh ? ' ' + kit.css.enter : ''), [DATA.row]: item.key,
        // The pencil sits in the tags slot, beside the name: the name's own span clips its overflow.
        tags: h(React.Fragment, null, pencil, entry?.hosted ? h(kit.KitTag, { tone: 'accent' }, kit.copy.word('hosted'))
          : entry?.phone ? h(kit.KitTag, { tone: 'accent', [DATA.phone]: true }, kit.copy.word('phone')) : null),
        // The editor takes a line of its own under the row (the item wraps).
        children: renaming ? h('div', { style: OWN_LINE }, h(LabelEditor, { page, value: item.label, save: rename, close: () => setRenaming(false) })) : null,
        end: h(React.Fragment, null,
          h(kit.StateLine, { tone: group.tone }, kit.copy.label(group.k)),
          h(kit.Switch, { checked: item.enabled, label: kit.copy.label('cn.token.switch') + SEPARATOR + label, disabled: page.disabled, onChange: (on) => void setEnabled(on) }),
          h(Menu, {
            open: menu, anchor: trigger, align: 'end', portal: true, selectedIds: item.enabled ? [MENU.toggle] : [], onClose: () => setMenu(false),
            items: [{ id: MENU.toggle, label: kit.copy.label('cn.token.switch') }, { id: MENU.remove, label: kit.copy.word('del'), danger: true }],
            onSelect: (id) => { setMenu(false); void (id === MENU.toggle ? setEnabled(!item.enabled) : remove()) },
          })),
      })
    }

    /** A group's head line inside a list card (the token groups, the tool override groups). */
    const GROUP_HEAD_STYLE = Object.freeze({ padding: '10px 16px 6px', borderTop: '.5px solid var(--dsw-alias-settings-card-stroke)', color: 'var(--dsw-alias-label-secondary)', font: 'var(--dsw-font-xxs-12)', fontWeight: 600 })

    /** One group (Connected, Offline, Never paired) with its count, folding open from its head; long groups show more on request. */
    function TokenGroup({ page, immediate, id, rows, fresh, onDeleteUnused }) {
      const { kit } = page
      const [open, setOpen] = React.useState(true)
      const [all, setAll] = React.useState(false)
      const k = GROUP[id].k
      const shown = all ? rows : rows.slice(0, GROUP_SHOWN)
      const toggle = () => setOpen(!open)
      return h('div', { [DATA.group]: id },
        h('div', { className: kit.css.line, style: GROUP_HEAD_STYLE },
          h('button', { type: 'button', 'aria-expanded': open, onClick: toggle, style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: 0, border: 0, background: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer' } },
            h(open ? IconChevronDownOutlineRegular : IconChevronUpOutlineRegular, { size: ICON }), kit.copy.label(k) + SEPARATOR + rows.length),
          h(kit.InfoTip, { k }),
          onDeleteUnused ? h('span', { className: kit.css.end }, h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', disabled: page.disabled, onClick: onDeleteUnused, style: DANGER_TEXT },
            kit.copy.label('cn.deleteUnused')), h(kit.InfoTip, { k: 'cn.deleteUnused' })) : null),
        h(kit.Collapse, { open },
          shown.map(({ item, index }) => h(TokenRow, { key: item.key + ':' + index, page, immediate, item, index, fresh: fresh.has(item.key) })),
          rows.length > shown.length ? h('div', { className: kit.css.item }, h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', onClick: () => setAll(true) }, kit.copy.word('moreRows', { n: rows.length - shown.length }))) : null))
    }

    function TokensTab({ page }) {
      const { kit } = page
      const [query, setQuery] = React.useState('')
      const [filter, setFilter] = React.useState(ALL)
      const [creating, setCreating] = React.useState(false)
      // The one reveal `{entryKey, label, value}`: the value lives only here, until 完成 (R-TOK-11).
      const [reveal, setReveal] = React.useState(null)
      const [confirm, setConfirm] = React.useState(false)
      const [fresh, setFresh] = React.useState(() => new Set())
      const immediate = useImmediate(page)
      const needle = query.trim().toLowerCase()
      const rows = page.list.map((item, index) => ({ item, index, entry: page.entryOf(item.key) }))
        .filter(({ item, entry }) => needle === '' || [item.label, entry?.name ?? ''].join(' ').toLowerCase().includes(needle))
      const groups = Object.keys(GROUP).filter((id) => filter === ALL || filter === id)
        .map((id) => [id, rows.filter((row) => groupOf(row.entry) === id)]).filter(([, members]) => members.length > 0)
      const unused = new Set(page.list.filter((item) => groupOf(page.entryOf(item.key)) === GROUP_ID.unused).map((item) => item.key))
      const open = creating || reveal !== null
      const toggle = () => { if (open) { setCreating(false); setReveal(null) } else setCreating(true) }
      const created = (next) => {
        setReveal(next)
        if (typeof next.entryKey === 'string') setFresh((current) => new Set([...current, next.entryKey]))
      }
      const deleteUnused = async () => {
        setConfirm(false)
        await immediate.run(() => page.writeList((items) => items.filter((item) => !unused.has(item.key))))
      }
      return [
        h(kit.Line, { key: 'filters' },
          h('div', { className: kit.css.grow }, h(kit.TextInput, { type: 'search', value: query, placeholder: kit.copy.word('search'), 'aria-label': kit.copy.word('search'), onChange: (event) => setQuery(event.target.value) })),
          h(kit.Segmented, { id: 'dsh-connector-token-filter', label: kit.copy.label('cn.card.tokens'), value: filter, onChange: setFilter,
            options: [{ value: ALL, label: kit.copy.word('all') }, ...Object.entries(GROUP).map(([id, group]) => ({ value: id, label: kit.copy.label(group.k) }))] }),
          // One button where 新建 token is: 取消 while the name form is open, 完成 while a value is shown
          // (it drops the value and the QR, never the entry; docs/design/phone-pairing-ui DESIGN.md).
          h('span', { className: kit.css.check },
            h(kit.Button, { type: 'button', size: 'sm', variant: 'primary', disabled: page.disabled && !open, 'aria-expanded': open, onClick: toggle, [DATA.panelToggle]: true },
              reveal !== null ? kit.copy.word('done') : creating ? kit.copy.word('cancel') : h(React.Fragment, null, h(IconPlusOutlineRegular, { size: ICON }), kit.copy.label('cn.newToken'))),
            open ? null : h(kit.InfoTip, { k: 'cn.newToken' }))),
        h(NewTokenForm, { key: 'new', page, open: creating && reveal === null, onCreated: created }),
        reveal === null ? null : h(RevealPanel, { key: REVEAL_KEY + reveal.entryKey, page, reveal }),
        h(Notice, { key: 'notice', page }),
        h(kit.Card, { key: 'tokens', k: 'cn.card.tokens', state: page.listState, saved: immediate.saved, end: h('span', { className: kit.css.muted }, String(page.list.length)), [DATA.root]: true },
          immediate.error,
          groups.length === 0 ? h('span', { className: kit.css.muted }, kit.copy.word('noTokens'))
            : h('div', { className: kit.css.list, style: { margin: '0 -16px -16px' } },
              groups.map(([id, members]) => h(TokenGroup, { key: id, page, immediate, id, rows: members, fresh, onDeleteUnused: id === GROUP_ID.unused ? () => setConfirm(true) : undefined })))),
        confirm ? h(Modal, {
          key: 'confirm', open: true, onClose: () => setConfirm(false), title: kit.copy.label('cn.deleteUnused'), description: kit.copy.tip('cn.deleteUnused'), closeLabel: kit.copy.word('cancel'),
          footer: h(React.Fragment, null,
            h(kit.Button, { type: 'button', variant: 'outline', onClick: () => setConfirm(false) }, kit.copy.word('cancel')),
            h(kit.Button, { type: 'button', variant: 'primary', onClick: () => void deleteUnused(), 'data-dsh-connector-delete-unused': true }, kit.copy.word('del'))),
        }) : null,
      ]
    }

    // ---------------------------------------------------------------- Sidebar

    /**
     * One paired agent's sidebar row: order, the name its sidebar button shows now (the state route's
     * sidebar `name`, kept live by its poll; the owner, 2026-12-10) as its title and accessible name, the token label
     * only as an aid on the sub line (display name first; the owner, 2026-12-10), Hosted, the URL its entry opens and its source, Show in
     * sidebar, and Edit, which folds open the drawer (display name, Override URL; for the hosted Fishball also the
     * Quick access URL it sent and whether the override wins). Offline agents are dimmed but keep every control.
     */
    function AgentRow({ page, immediate, item, index, position, count, move }) {
      const { kit, t } = page
      const entry = page.entryOf(item.key)
      const [open, setOpen] = React.useState(false)
      const override = entry?.quickAccessOverride ?? ''
      // The quick-access route admits an override only for an enabled, connected pair (wire/index.js setQuickAccess).
      const urlWritable = item.enabled && entry?.connected === true
      // Display name is the sidebar button's name only (the token entry's `displayName`): it never
      // touches `label`, the pairing token's name (the owner, 2026-12-09). Blank clears it.
      const displayName = item.displayName ?? ''
      const staged = kit.useStaged({
        id: 'cn.sidebar:' + item.key, values: { name: displayName, url: override }, rules: { url: kit.rules.webUrl },
        save: async (draft) => {
          if (draft.url !== override) {
            const answer = await call(ROUTE.quickAccess, { ...ROUTE.post, body: JSON.stringify({ entryKey: item.key, url: draft.url || null }) })
            if (!answer.ok) return { url: t(draft.url === '' ? 'quickAccessClearFailed' : answer.code === ROUTE.invalidArguments ? 'quickAccessInvalid' : 'quickAccessFailed') }
            await page.runtime.read()
          }
          // Stored trimmed, so padding alone is no change and writes nothing.
          const name = draft.name.trim()
          if (name !== displayName && !await page.writeList((items) => {
            const { displayName: _old, ...rest } = items[index]
            items[index] = name === '' ? rest : { ...rest, displayName: name }
            return items
          })) return { name: t('saveFailed') }
          // The row's name is the state route's: read it now rather than at the next poll.
          if (name !== displayName) await page.runtime.read()
          return true
        },
      })
      const sidebar = entry?.sidebar ?? { show: item.sidebar !== false, url: null, source: NO_SOURCE }
      const show = (on) => immediate.run(() => page.writeList((items) => {
        const { sidebar: _hidden, ...rest } = items[index]
        items[index] = on ? rest : { ...rest, sidebar: false }
        return items
      }))
      const label = item.label || t('labelEmpty')
      // The saved Display name comes first from the settings list itself, so the row names the agent by it
      // even when the state route's sidebar `name` is absent (a connector server not yet restarted onto it)
      // or one poll behind a save. Otherwise as the sidebar draws it: the agent's own name, a hosted row
      // without one reads "Fishball", another agent its bound id.
      const shownName = displayName || (sidebar.name ?? (entry?.hosted ? t('hostedTitle') : agentName(t, entry) ?? label))
      const close = () => { staged.discard(); setOpen(false) }
      const save = async () => { if (await staged.submit()) setOpen(false) }
      const orderButton = ({ step, arrow }, Icon) => h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', 'aria-label': [kit.copy.label('cn.sidebar.order'), shownName, arrow].join(SEPARATOR),
        disabled: page.disabled || position + step < 0 || position + step >= count, onClick: () => move(position, step), style: { height: '16px', padding: 0 } }, h(Icon, { size: 10 }))
      return h('div', { 'data-flip': item.key, [DATA.agent]: item.key },
        h(kit.Item, {
          name: h('span', null, h('span', { style: { display: 'inline-flex', flexDirection: 'column', verticalAlign: 'middle', marginInlineEnd: '8px' } },
            orderButton(MOVE.up, IconChevronUpOutlineRegular), orderButton(MOVE.down, IconChevronDownOutlineRegular)), shownName),
          sub: t('tokenPrefix') + ' ' + label + SEPARATOR + (sidebar.url ?? NO_URL) + SEPARATOR + kit.copy.word(SOURCE_WORD[sidebar.source] ?? SOURCE_WORD.none),
          dim: entry?.connected !== true,
          // Without a saved Display name the title is not the owner's choice: say so rather than pass it off as one.
          tags: h(React.Fragment, null, entry?.hosted ? h(kit.KitTag, { tone: 'accent' }, kit.copy.word('hosted')) : null,
            displayName === '' ? h(kit.KitTag, { tone: 'plain', [DATA.displayNameUnset]: true }, t('displayNameUnset')) : null),
          end: h(React.Fragment, null,
            entry?.connected ? null : h(kit.StateLine, { tone: GROUP.offline.tone }, kit.copy.label(GROUP.offline.k)),
            h('span', { className: kit.css.check }, h(kit.Switch, { checked: sidebar.show, label: kit.copy.label('cn.sidebar.show') + SEPARATOR + shownName, disabled: page.disabled, onChange: (on) => void show(on) }), h(kit.InfoTip, { k: 'cn.sidebar.show' })),
            h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', 'aria-expanded': open, disabled: page.disabled, onClick: () => (open ? close() : setOpen(true)) }, kit.copy.word('edit'))),
        }),
        h(kit.Collapse, { open },
          h('div', { style: { display: 'grid', gap: '12px', padding: '12px 16px 14px', borderTop: '.5px solid var(--dsw-alias-settings-card-stroke)', background: 'color-mix(in srgb, var(--dsw-alias-bg-layer-1) 60%, transparent)' } },
            h(kit.StagedRow, { k: 'cn.sidebar.displayName', staged, field: 'name', inputProps: { placeholder: agentName(t, entry) ?? '', disabled: page.disabled } }),
            h(kit.StagedRow, { k: 'cn.sidebar.overrideUrl', staged, field: 'url', inputProps: { type: 'url', placeholder: entry?.agentUrl ?? NO_URL, disabled: page.disabled || !urlWritable } }),
            entry?.hosted && entry.agentUrl ? h(kit.Row, { label: '' }, h(kit.Line, null,
              h(kit.KitTag, { tone: 'plain' }, kit.copy.word('exposedFrom')), h('span', { className: kit.css.mono }, entry.agentUrl),
              override ? h(kit.KitTag, { tone: 'accent' }, kit.copy.word('usesOverride')) : null)) : null,
            h(kit.Line, { style: { justifyContent: 'flex-end' } },
              h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', onClick: close }, kit.copy.word('cancel')),
              h(kit.Button, { type: 'button', size: 'sm', variant: 'primary', disabled: !staged.dirty || staged.saving, onClick: () => void save() }, staged.saving ? kit.copy.word('saving') : kit.copy.word('save'))))))
    }

    function SidebarTab({ page }) {
      const { kit } = page
      const container = React.useRef(null)
      const capture = kit.useFlip(container)
      const immediate = useImmediate(page)
      const paired = page.list.map((item, index) => ({ item, index })).filter(({ item }) => page.entryOf(item.key)?.paired === true)
      // Moving among the paired agents swaps their places in the whole token list (the sidebar's order).
      const move = (position, step) => {
        const from = paired[position].index
        const to = paired[position + step].index
        capture()
        void immediate.run(() => page.writeList((items) => { [items[from], items[to]] = [items[to], items[from]]; return items }))
      }
      return h(kit.Card, { k: 'cn.card.agents', state: page.listState, saved: immediate.saved },
        immediate.error,
        paired.length === 0 ? h('span', { className: kit.css.muted }, kit.copy.word('none'))
          : h('div', { ref: container, className: kit.css.list, style: { margin: '0 -16px -16px' } },
            paired.map(({ item, index }, position) => h(AgentRow, { key: item.key, page, immediate, item, index, position, count: paired.length, move }))))
    }

    // ---------------------------------------------------------------- Tool overrides

    /**
     * The plugins' shadows of built-in tools (state route `overrides`; UI.md §2), read-only: one group
     * per shadowed built-in name, its rows in resolution order (newest plugin first, the built-in last),
     * so the one Active row is the tool agents get. Nothing here writes a setting.
     */
    function OverridesTab({ page }) {
      const { kit, t } = page
      const groups = page.state?.overrides ?? []
      const stateWord = (state) => (state === OVERRIDE.active ? kit.copy.word('active') : t(OVERRIDE.stateKey + state))
      const row = (entry) => h(kit.Item, {
        // One present registration per plugin and name (ARCH §2.2), so the package names the row.
        key: entry.builtIn ? OVERRIDE.builtInPackage : entry.plugin,
        name: entry.builtIn ? kit.copy.word('builtIn') : entry.plugin,
        sub: h('span', { className: kit.css.mono }, entry.builtIn ? OVERRIDE.builtInPackage : entry.version),
        dim: entry.state !== OVERRIDE.active,
        end: h(kit.StateLine, { tone: OVERRIDE.tone[entry.state] }, stateWord(entry.state)),
      })
      return h(kit.Card, { k: 'cn.card.overrides', state: page.listState },
        groups.length === 0 ? h('span', { className: kit.css.muted }, kit.copy.word('noOverrides'))
          : h('div', { className: kit.css.list, style: { margin: '0 -16px -16px' } }, groups.map((group) => h('div', { key: group.tool, [DATA.override]: group.tool },
            h('div', { className: kit.css.line, style: GROUP_HEAD_STYLE }, h('span', { className: kit.css.mono }, group.tool)),
            group.rows.map(row)))))
    }

    // ---------------------------------------------------------------- Advanced

    /** The approval page (R-OA-20): its port and the DSH name it shows, staged; the listener's status under the port. */
    function ApprovalCard({ page }) {
      const { kit, t } = page
      const approval = page.known ? page.state.approval : undefined
      const saved = { port: String(valueAt(page.value, SETTING_PATH.approvalPort) ?? ''), name: valueAt(page.value, SETTING_PATH.dshName) ?? '' }
      const staged = kit.useStaged({
        id: 'cn.card.approval', values: saved, rules: { port: kit.rules.range(PORT_RANGE.min, PORT_RANGE.max, true) },
        // The DSH name is kept exactly as typed (D06: no sanitising); only an all-blank name unsets it.
        verbatim: ['name'],
        save: async (draft) => (await page.write([
          ...(draft.port === saved.port ? [] : [op(SETTING_PATH.approvalPort, draft.port === '' ? '' : Number(draft.port))]),
          ...(draft.name === saved.name ? [] : [op(SETTING_PATH.dshName, draft.name.trim() === '' ? '' : draft.name)]),
        ])) || { port: t('saveFailed') },
      })
      const ok = approval?.status === LISTENER_OK
      const status = approval === undefined ? null : h(kit.StateLine, { tone: ok ? 'ok' : 'bad' }, ok ? kit.copy.word('listening', { p: approval.port }) : t('approval.' + approval.status))
      return h(kit.Card, { k: 'cn.card.approval', state: page.cardState, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, [DATA.approval]: approval?.status ?? '' },
        h(kit.StagedRow, { k: 'cn.approval.port', staged, field: 'port', input: kit.NumberInput, inputProps: { placeholder: String(approval?.defaultPort ?? ''), disabled: page.disabled } }),
        status ? h(kit.Row, { label: '' }, h(kit.Line, null, status)) : null,
        h(kit.StagedRow, { k: 'cn.approval.dshName', staged, field: 'name', inputProps: { disabled: page.disabled } }))
    }

    /**
     * Advanced → Phone: the cloudflared program, saved trimmed (blank unsets: cloudflared from PATH), and the
     * tunnel's status under it (ARCH §7.5). Also drawn inside the reveal panel (「高级 → 手机」), so a missing
     * cloudflared can be fixed without leaving the token that is being shown.
     */
    function PhoneCard({ page }) {
      const { kit, t } = page
      const { field, k } = PHONE_FIELD
      const saved = { [field]: valueAt(page.value, SETTING_PATH[field]) ?? '' }
      const staged = kit.useStaged({
        id: 'cn.card.phone', values: saved,
        // Saved trimmed: a stray space would make the path unrunnable; blank unsets.
        save: async (draft) => (await page.write([op(SETTING_PATH[field], draft[field].trim())])) || { [field]: t('saveFailed') },
      })
      const tunnel = page.known ? page.state.phone?.tunnel : undefined
      return h(kit.Card, { k: 'cn.card.phone', state: page.cardState, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, [DATA.phone]: tunnel?.state ?? '' },
        h(kit.StagedRow, { k, staged, field, inputProps: { disabled: page.disabled } }),
        tunnel ? h(kit.Row, { label: '' }, h(TunnelStatus, { page, tunnel, showOff: true })) : null)
    }

    /** The safety limits, staged together; each a whole number of 1 or more. */
    function LimitsCard({ page }) {
      const { kit, t } = page
      const saved = Object.fromEntries(LIMITS.map(({ field }) => [field, String(page.value[field] ?? '')]))
      const staged = kit.useStaged({
        id: 'cn.card.limits', values: saved, rules: Object.fromEntries(LIMITS.map(({ field }) => [field, kit.rules.n1])),
        save: async (draft) => (await page.write(LIMITS.filter(({ field }) => draft[field] !== saved[field]).map(({ field }) => op([field], Number(draft[field])))))
          || { [LIMITS[0].field]: t('saveFailed') },
      })
      return h(kit.Card, { k: 'cn.card.limits', state: page.cardState, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, [DATA.limits]: true },
        h(kit.Grid, null, LIMITS.map(({ field, k }) => h(kit.StagedField, { key: field, k, staged, field, input: kit.NumberInput, inputProps: { disabled: page.disabled, 'data-dsh-connector-limit': field } }))))
    }

    // ---------------------------------------------------------------- About

    /** Version and package; the README folded away (read through DSH's plugin manager, shown as plain text). */
    function AboutTab({ page }) {
      const { ctx, kit, t } = page
      const [bundle, setBundle] = React.useState(undefined)
      const [readme, setReadme] = React.useState(undefined)
      const [open, setOpen] = React.useState(false)
      const unwrap = (answer) => (answer?.ok === true ? answer.value : answer)
      React.useEffect(() => {
        let live = true
        Promise.resolve().then(() => ctx.get(REMOTE_PLUGINS).listBundles()).then((answer) => {
          if (live) setBundle((unwrap(answer) ?? []).find?.((item) => item.name === PAGE.packageName) ?? null)
        }, () => { if (live) setBundle(null) })
        return () => { live = false }
      }, [])
      const show = async () => {
        setOpen(!open)
        if (readme !== undefined) return
        try {
          const detail = unwrap(await ctx.get(REMOTE_PLUGINS).readBundleDetail(PAGE.packageName, t('lang')))
          setReadme(detail?.status === README_FOUND ? detail.markdown : null)
        } catch { setReadme(null) }
      }
      return [
        h(kit.Card, { key: 'about', k: 'cn.about', purpose: null, state: bundle === undefined ? CARD_STATE.loading : undefined },
          h(kit.Row, { k: 'cn.about.version' }, h('span', null, bundle?.version ?? NO_URL)),
          h(kit.Row, { k: 'cn.about.package' }, h('span', { className: kit.css.mono }, PAGE.packageName))),
        // Without a listed bundle (the connector came with the root bundle) DSH has no README to give here.
        bundle ? h(kit.Card, { key: 'readme', k: 'cn.about.readme' },
          h(kit.Line, null, h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', 'aria-expanded': open, onClick: () => void show() }, kit.copy.word('readme'))),
          h(kit.Collapse, { open: open && typeof readme === 'string' },
            h('pre', { className: kit.css.muted, style: { margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'var(--dsw-font-xxs-12)' } }, readme ?? '')),
          open && readme === null ? h(kit.StateLine, { tone: 'bad' }, kit.copy.word('unavailable')) : null) : null,
      ]
    }
    const REMOTE_PLUGINS = 'remote.pluginManager'
    const README_FOUND = 'found'

    // ---------------------------------------------------------------- the page

    function ConnectorSettings({ ctx, kit, t, members, configForm, hostForm }) {
      kit.useLanguage()
      const page = usePageContext(ctx, kit, t, configForm, hostForm)
      const T = PAGE.tabs
      const sections = [
        { id: T.tokens, key: 'cn.tokens', render: () => h(TokensTab, { page }) },
        { id: T.sidebar, key: 'cn.sidebar', render: () => h(SidebarTab, { page }) },
        { id: T.watchdog, key: 'cn.watchdog', render: () => h(members.Watchdog) },
        { id: T.overrides, key: 'cn.overrides', render: () => h(OverridesTab, { page }) },
        { id: T.advanced, key: 'cn.advanced', render: () => [h(ApprovalCard, { key: 'approval', page }), h(PhoneCard, { key: 'phone', page }), h(LimitsCard, { key: 'limits', page }), h(members.Adapter, { key: 'adapter' })] },
        { id: T.about, key: 'cn.about', render: () => h(AboutTab, { page }) },
      ]
      return h(kit.SettingsPage, { sections, label: kit.copy.word('settings'), before: h(StateFailure, { page }), dataset: { 'data-dsh-connector-settings': true } })
    }

    /** The page in both hosts, registered while DSH serves the row's settings (a deployment without the row shows no trace). */
    const pagePlugin = (kitModule, amenities) => Object.freeze({
      name: PAGE.packageName + ': settings page',
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        const t = ctx.locale.bind(PAGE.locale)
        ctx.effect(() => ctx.locale.register(PAGE.locale, { en, zh }), PAGE.effect.locale)
        const kit = kitModule.settingsKit(ctx, PAGE.kit)
        const members = amenities.memberCards(ctx, kit, PAGE.members)
        ctx.effect(() => {
          const configForm = ctx.configForms.get(PAGE.id)
          const page = (props) => h(ConnectorSettings, { ctx, kit, t, members, configForm, hostForm: props?.form })
          return ctx.configForms.whileServed([PAGE.id], () => {
            const plugin = ctx.slots.inject(PAGE.slot, () => ctx.slots.register({ name: PAGE.slot, key: PAGE.packageName, locale: PAGE.locale },
              (props) => (props.view !== PAGE.pageView ? t('summary') : page(props))))
            const settings = ctx.slots.inject(PAGE.section.options.editorSlot, () => ctx.slots.register({
              name: PAGE.section.options.editorSlot, id: PAGE.id, label: () => kit.copy.word('connectorTitle'), locale: PAGE.locale,
            }, () => page()))
            return () => { settings(); plugin() }
          })
        }, PAGE.effect.page)
      },
    })

    /**
     * A part loaded from this package's chunks, started as a sub-plugin while this row runs: the load is held by an
     * effect, so chunks that arrive after the row stopped start nothing, and a chunk that fails to load loses only
     * that part, logged once.
     */
    function startPart(ctx, part, chunks, start) {
      ctx.effect(() => {
        let live = true
        Promise.all(chunks.map((chunk) => require.async(chunk))).then((modules) => { if (live) start(...modules) })
          .catch((error) => { ctx.logger?.warn?.(part.unavailable, chunks.join(), error) })
        return () => { live = false }
      }, part.effect)
    }

    function apply(ctx) {
      startPart(ctx, MARKS, [MARKS.chunk], (module) => ctx.plugin(module.marksPart(UI_CLIENT)))
      startPart(ctx, AMENITIES, [PAGE.kitChunk, AMENITIES.chunk, PAGE.section.chunk], (kit, amenities, section) => {
        ctx.plugin(amenities.amenitiesPart(PAGE.packageName, kit))
        ctx.plugin(pagePlugin(kit, amenities))
        // The Settings window section: its own plugin, so a host without that window keeps the page.
        ctx.plugin(section.sectionPlugin(PAGE.section.options))
      })
    }

    // `ui` rides on the plugin object the Loader applies (it reads name, inject and apply only), so
    // a consumer that loads this entry gets the same, already materialized helpers.
    return { name: PAGE.id, inject: ['slots', 'locale', 'configForms'], apply, ui: UI_CLIENT }
  },
})
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): b4ceabda13728ee2 */
