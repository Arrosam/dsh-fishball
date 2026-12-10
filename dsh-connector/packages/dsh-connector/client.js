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
 * The value lives only in the new-token panel's state, shown once with Copy and Done; Done drops it and nothing
 * re-opens it. It is never put in a URL, the settings document, the console or storage.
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
      phonePair: 'api/dsh-connector/phone/pair',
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
      publicMcpUrl: Object.freeze(['phone', 'publicMcpUrl']),
      tunnelCredentialsFile: Object.freeze(['phone', 'tunnelCredentialsFile']),
      cloudflared: Object.freeze(['phone', 'cloudflared']),
      connection: Object.freeze(['phone', 'connection']),
      tunnelHostname: Object.freeze(['phone', 'tunnelHostname']),
    })
    /**
     * Phone pairing (docs/design/connector-mcp-qr §4.1): the supervised tunnel's healthy state (src/phone
     * TUNNEL_STATE.connected) and the Phone fields, in their card's order, with their copy keys. A browser chunk
     * cannot import the Node module: change both together.
     */
    const PHONE = Object.freeze({
      /** Each tunnel state's dot tone (the kit's StateLine tones). */
      tone: Object.freeze({ off: 'idle', starting: 'idle', connected: 'ok', restarting: 'bad', failed: 'bad' }),
      /** The QR's drawn size, in CSS pixels: large enough for a phone camera across a desk. */
      qrSizePx: 240,
      emptyBody: '{}',
      /** The connection modes (src/phone CONNECTION_MODE), in the control's order; automatic is the default. */
      modes: Object.freeze(['auto', 'lan', 'internet']),
      defaultMode: 'auto',
      /** A link that is up or failed (src/phone LINK_STATE); the Internet path's other states are shown by their words. */
      linkOn: 'on',
      linkFailed: 'failed',
      linkOff: 'off',
      linkUnavailable: 'unavailable',
      /** Each link state's dot tone; an Internet path that is merely absent or connecting is not an error. */
      linkTone: Object.freeze({ on: 'ok', starting: 'idle', unavailable: 'idle', failed: 'bad', off: 'idle' }),
      /** The Internet path's "unavailable" line is shown only where it is the sole way (Internet mode). */
      relayOnlyMode: 'internet',
      fields: Object.freeze([
        Object.freeze({ field: 'tunnelHostname', k: 'cn.phone.tunnelHostname' }),
        Object.freeze({ field: 'publicMcpUrl', k: 'cn.phone.publicUrl' }),
        Object.freeze({ field: 'tunnelCredentialsFile', k: 'cn.phone.credentials' }),
        Object.freeze({ field: 'cloudflared', k: 'cn.phone.cloudflared' }),
      ]),
    })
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
      notice: 'data-dsh-connector-notice',
      reveal: 'data-dsh-connector-reveal',
      agent: 'data-dsh-connector-sidebar-agent',
      displayNameUnset: 'data-dsh-connector-display-name-unset',
      approval: 'data-dsh-connector-approval',
      limits: 'data-dsh-connector-limits',
      override: 'data-dsh-connector-override',
      pairPhone: 'data-dsh-connector-pair-phone',
      phoneQr: 'data-dsh-connector-phone-qr',
      phone: 'data-dsh-connector-phone',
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
      revealHint: 'Copy it now: this is the only time it is shown. If you lose it, delete the token and create a new one.',
      copied: 'Copied',
      copyFailed: 'Copy failed; select the token and copy it by hand.',
      'approval.approval-port-in-use': 'the port is in use; it is tried again every 30 seconds. Choose another port or free this one.',
      'overrideState.shadowed': 'Shadowed',
      'overrideState.quarantined': 'Quarantined',
      'phone.reason.no-public-url': 'Set the Public MCP URL under Advanced → Phone first.',
      'phone.reason.invalid-public-url': 'The Public MCP URL must be https://<host>/api/agent/mcp (Advanced → Phone).',
      'phone.reason.host-not-trusted': 'DSH does not trust {host}: start DSH with --trusted-host {host}.',
      'phone.reason.no-credentials': 'Set the tunnel credentials file under Advanced → Phone first.',
      'phone.trusted': 'DSH trusts {host}',
      'phone.tunnel.off': 'Tunnel off (it runs while a phone token is switched on)',
      'phone.tunnel.starting': 'Tunnel starting',
      'phone.tunnel.connected': 'Tunnel connected',
      'phone.tunnel.restarting': 'Tunnel restarting ({reason})',
      'phone.tunnel.failed': 'Tunnel failed: {reason}; retrying',
      'phone.why.exited': 'cloudflared stopped',
      'phone.why.cloudflared-missing': 'cloudflared was not found',
      'phone.why.spawn-failed': 'cloudflared could not be started',
      'phone.why.credentials-unreadable': 'the credentials file cannot be read',
      'phone.why.config-unwritable': 'the tunnel config cannot be written',
      'phone.revoked': 'This phone\'s token was switched off or deleted.',
      'phone.title': 'Pair phone',
      'phone.scan': 'Scan this code with the Fishball app to pair it with {name}.',
      'phone.expires': 'Valid until {time}, once',
      'phone.expired': 'This code has expired. Press Pair phone again.',
      'phone.via.lan': 'Same Wi-Fi',
      'phone.via.relay': 'Internet',
      'phone.creating': 'Making a pairing code…',
      'phone.failed': 'No pairing code was made ({code}).',
      'phone.failed.no-endpoint': 'No way to reach this computer: connect it to a network, or choose another Connection under Advanced → Phone.',
      'phone.lan.on': 'Same Wi-Fi: port {port} on {addresses}',
      'phone.lan.failed': 'Same Wi-Fi: the listener could not start',
      'phone.relay.on': 'Internet: Cloudflare tunnel connected',
      'phone.relay.starting': 'Internet: Cloudflare tunnel connecting',
      'phone.relay.failed': 'Internet: Cloudflare tunnel down; retrying',
      'phone.relay.unavailable': 'Internet: set the tunnel hostname and credentials file first',
      'phone.waiting': 'Waiting for the phone…',
      'phone.paired': 'Paired: {name}',
      'phone.notYou': 'Not you? Remove',
      'phone.close': 'Close',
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
      revealHint: '请现在复制：它只显示这一次。如果丢失，请删除该 token 并新建一个。',
      copied: '已复制',
      copyFailed: '复制失败；请选中 token 手动复制。',
      'approval.approval-port-in-use': '端口被占用；每 30 秒重试一次。请换一个端口或释放此端口。',
      'overrideState.shadowed': '被遮蔽',
      'overrideState.quarantined': '已隔离',
      'phone.reason.no-public-url': '请先在“高级 → 手机”中设置公网 MCP URL。',
      'phone.reason.invalid-public-url': '公网 MCP URL 必须是 https://<主机>/api/agent/mcp（高级 → 手机）。',
      'phone.reason.host-not-trusted': 'DSH 不信任 {host}：请用 --trusted-host {host} 启动 DSH。',
      'phone.reason.no-credentials': '请先在“高级 → 手机”中设置隧道凭据文件。',
      'phone.trusted': 'DSH 信任 {host}',
      'phone.tunnel.off': '隧道未运行（有启用的手机 token 时运行）',
      'phone.tunnel.starting': '隧道启动中',
      'phone.tunnel.connected': '隧道已连接',
      'phone.tunnel.restarting': '隧道重启中（{reason}）',
      'phone.tunnel.failed': '隧道失败：{reason}；正在重试',
      'phone.why.exited': 'cloudflared 已退出',
      'phone.why.cloudflared-missing': '找不到 cloudflared',
      'phone.why.spawn-failed': '无法启动 cloudflared',
      'phone.why.credentials-unreadable': '无法读取凭据文件',
      'phone.why.config-unwritable': '无法写入隧道配置',
      'phone.revoked': '这台手机的 token 已关闭或删除。',
      'phone.title': '配对手机',
      'phone.scan': '用 Fishball App 扫描此码，与 {name} 配对。',
      'phone.expires': '有效至 {time}，仅可使用一次',
      'phone.expired': '此码已过期，请再次点击“配对手机”。',
      'phone.via.lan': '同一 Wi-Fi',
      'phone.via.relay': '互联网',
      'phone.creating': '正在生成配对码…',
      'phone.failed': '没有生成配对码（{code}）。',
      'phone.failed.no-endpoint': '手机无法连到这台电脑：请连接网络，或在“高级 → 手机”中选择其他连接方式。',
      'phone.lan.on': '同一 Wi-Fi：{addresses} 的端口 {port}',
      'phone.lan.failed': '同一 Wi-Fi：监听无法启动',
      'phone.relay.on': '互联网：Cloudflare 隧道已连接',
      'phone.relay.starting': '互联网：Cloudflare 隧道连接中',
      'phone.relay.failed': '互联网：Cloudflare 隧道断开；正在重试',
      'phone.relay.unavailable': '互联网：请先设置隧道主机名和凭据文件',
      'phone.waiting': '等待手机…',
      'phone.paired': '已配对：{name}',
      'phone.notYou': '不是你？删除',
      'phone.close': '关闭',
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
     * New token: a panel that folds open under the filters: name, Create (the owner-only create route), then the
     * value once with Copy and Done (R-TOK-11). Done drops the value and closes the panel; the new row rises in
     * under Never paired (`onCreated` marks its key).
     */
    function NewTokenPanel({ page, open, close, onCreated }) {
      const { kit, t } = page
      const [name, setName] = React.useState('')
      const [value, setValue] = React.useState(null)
      const [problem, setProblem] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [copied, setCopied] = React.useState(null)
      const input = React.useRef(null)
      const id = React.useId()
      React.useEffect(() => { if (open) input.current?.focus() }, [open])
      const reset = () => { setName(''); setValue(null); setProblem(null); setCopied(null); close() }
      const create = async (event) => {
        event?.preventDefault()
        if (busy || name.trim() === '') { input.current?.focus(); return }
        setBusy(true)
        setProblem(null)
        const answer = await call(ROUTE.create, { ...ROUTE.post, body: JSON.stringify({ label: name.trim() }) })
        setBusy(false)
        if (!answer.ok || typeof answer.value !== 'string') { setProblem(t('createFailed', { code: answer.code ?? ROUTE.unreadable })); return }
        if (typeof answer.entryKey === 'string') onCreated(answer.entryKey)
        setValue(answer.value)
        await page.runtime.read()
      }
      const copy = async () => {
        try { await navigator.clipboard.writeText(value); setCopied(true) } catch { setCopied(false) }
      }
      return h(kit.Collapse, { open },
        h('form', { onSubmit: (event) => void create(event), style: { display: 'grid', gap: '10px', padding: '12px 16px', border: '1px dashed var(--dsw-alias-border-l4)', borderRadius: 'var(--dsw-radius-xl)' }, [DATA.newToken]: true },
          h(kit.Line, null,
            h('div', { className: kit.css.grow }, h(kit.TextInput, { ref: input, id, value: name, placeholder: kit.copy.word('tokenName'), 'aria-label': kit.copy.word('tokenName'), disabled: page.disabled || value !== null || busy,
              invalid: Boolean(problem), errorId: id + '-error', onChange: (event) => { setName(event.target.value); setProblem(null) } })),
            value === null ? h(kit.Button, { type: 'submit', size: 'sm', variant: 'primary', disabled: page.disabled || busy || name.trim() === '' }, kit.copy.word('create')) : null,
            value === null ? h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', onClick: reset }, kit.copy.word('cancel')) : null),
          h(kit.FieldError, { id: id + '-error', text: problem }),
          h(kit.Collapse, { open: value !== null },
            value === null ? null : h('div', { style: { display: 'grid', gap: '8px' } },
              h(kit.Line, { style: { padding: '8px 10px', borderRadius: 'var(--dsw-radius-sm)', border: '.5px dashed var(--dsw-alias-border-l4)', background: 'var(--dsw-alias-bg-layer-3)' } },
                h('span', { className: kit.css.mono + ' ' + kit.css.grow, style: { userSelect: 'all' }, [DATA.reveal]: true }, value),
                h(kit.KitTag, { tone: 'warn' }, kit.copy.word('tokenOnce')),
                h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', onClick: () => void copy() }, kit.copy.word('copy')),
                h(kit.Button, { type: 'button', size: 'sm', variant: 'primary', onClick: reset }, kit.copy.word('done'))),
              h('p', { className: kit.css.purpose, role: 'status' }, copied === null ? t('revealHint') : t(copied ? 'copied' : 'copyFailed'))))))
    }

    /** The supervised tunnel's state as one status line (Phone card, pair dialog); nothing before the first state read. */
    function TunnelStatus({ page }) {
      const { kit, t } = page
      const tunnel = page.state?.phone?.tunnel
      if (!tunnel) return null
      const reason = tunnel.reason ? t('phone.why.' + tunnel.reason) : ''
      return h(kit.StateLine, { tone: PHONE.tone[tunnel.state] ?? PHONE.tone.failed }, t('phone.tunnel.' + tunnel.state, { reason }))
    }

    /** Pair refusals with their own words (src/phone PAIR_REFUSAL); any other code is shown as itself. */
    const PAIR_FAILURE = Object.freeze({ 'no-endpoint': 'phone.failed.no-endpoint' })

    /** The phone link's LAN and Internet (Cloudflare tunnel) lines (Phone card), or null while the link is closed or before the first state read. */
    function linkLines(page) {
      const { kit, t } = page
      const phone = page.state?.phone
      const link = phone?.link
      if (!link?.open) return null
      const lan = link.lan.state === PHONE.linkOn ? h(kit.StateLine, { tone: PHONE.linkTone.on }, t('phone.lan.on', { port: link.lan.port, addresses: link.lan.addresses.join(SEPARATOR) }))
        : link.lan.state === PHONE.linkFailed ? h(kit.StateLine, { tone: PHONE.linkTone.failed }, t('phone.lan.failed')) : null
      const hidden = link.relay === PHONE.linkOff || (link.relay === PHONE.linkUnavailable && phone.connection !== PHONE.relayOnlyMode)
      const relay = hidden ? null : h(kit.StateLine, { tone: PHONE.linkTone[link.relay] ?? PHONE.linkTone.failed }, t('phone.relay.' + link.relay))
      return lan || relay ? h(kit.Line, null, lan, relay) : null
    }

    /** Why the tunnel cannot run (state route `phone.reason`), in the page's words; null when it can. */
    const phoneReason = (t, phone) => (phone?.reason ? t('phone.reason.' + phone.reason, { host: phone.host ?? '' }) : null)

    /**
     * Pair phone (docs/design/connector-mcp-qr §4.1): `pairing` is the pair route's answer (`{pending: true}`
     * while it runs). The QR (an SVG the connector drew) lives only in this state; closing drops it and nothing
     * re-opens it. Once the new entry is paired the dialog says so, with Done and "Not you? Remove", which
     * deletes the entry at once.
     */
    function PairPhoneDialog({ page, pairing, close }) {
      const { kit, t } = page
      const immediate = useImmediate(page)
      // The code's entry, once the phone exchanged it (state route `phone.pairings`); kept after the code leaves the list.
      const record = pairing.ok ? (page.state?.phone?.pairings ?? []).find((each) => each.id === pairing.pairingId) : undefined
      const [entryKey, setEntryKey] = React.useState(null)
      React.useEffect(() => { if (record?.entryKey) setEntryKey(record.entryKey) }, [record?.entryKey])
      const entry = entryKey === null ? undefined : page.entryOf(entryKey)
      const paired = entry?.paired === true
      // Switched off or deleted elsewhere while open (once the state lists it at all).
      const revoked = entryKey !== null && page.known && (entry === undefined || !entry.enabled)
      // Expiry by the pair answer's own time: right after the answer the state may not list the code yet.
      // A code that leaves the list unpaired before then (its exchange failed) counts as expired too.
      const [listed, setListed] = React.useState(false)
      React.useEffect(() => { if (record !== undefined) setListed(true) }, [record !== undefined])
      const expired = pairing.ok && entryKey === null && (Date.now() >= pairing.expiresAt || (listed && page.known && record === undefined))
      const remove = async () => {
        if (await immediate.run(() => page.writeList((items) => items.filter((item) => item.key !== entryKey)))) close()
      }
      const failure = PAIR_FAILURE[pairing.code]
      const via = pairing.ok ? [...new Set(pairing.endpoints.map((endpoint) => endpoint.type))].map((type) => t('phone.via.' + type)).join(SEPARATOR) : ''
      const body = pairing.pending ? h('p', { className: kit.css.purpose, role: 'status' }, t('phone.creating'))
        : !pairing.ok ? h(kit.FieldError, { text: failure ? t(failure) : t('phone.failed', { code: pairing.code ?? ROUTE.unreadable }) })
          : revoked ? h(kit.StateLine, { tone: 'bad' }, t('phone.revoked'))
          : paired ? h(kit.StateLine, { tone: 'ok' }, t('phone.paired', { name: agentName(t, entry) ?? kit.copy.word('phone') }))
          : expired ? h(kit.StateLine, { tone: 'bad' }, t('phone.expired'))
            : h('div', { style: { display: 'grid', gap: '10px', justifyItems: 'center' } },
              h('div', { [DATA.phoneQr]: pairing.pairingId, role: 'img', 'aria-label': t('phone.title'), style: { width: PHONE.qrSizePx + 'px', height: PHONE.qrSizePx + 'px' },
                dangerouslySetInnerHTML: { __html: pairing.svg } }),
              h('p', { className: kit.css.purpose }, t('phone.scan', { name: pairing.dshName })),
              h(kit.Line, null, h(kit.StateLine, { tone: 'idle' }, via), h(kit.StateLine, { tone: 'idle' }, t('phone.expires', { time: new Date(pairing.expiresAt).toLocaleTimeString() }))),
              h(kit.StateLine, { tone: 'idle' }, t('phone.waiting')))
      // Not closable while the token is being made: its answer is the only time its QR can be shown.
      const closeNow = pairing.pending ? () => {} : close
      return h(Modal, {
        open: true, onClose: closeNow, closeLabel: t('phone.close'), title: t('phone.title'),
        footer: pairing.pending ? null : paired && !revoked ? h(React.Fragment, null,
          h(kit.Button, { type: 'button', variant: 'ghost', disabled: page.disabled, onClick: () => void remove(), style: { color: 'var(--dsw-alias-state-error-primary)' } }, t('phone.notYou')),
          h(kit.Button, { type: 'button', variant: 'primary', onClick: close }, kit.copy.word('done')))
          : h(kit.Button, { type: 'button', variant: 'outline', onClick: close }, t('phone.close')),
      }, body, immediate.error)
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
          onDeleteUnused ? h('span', { className: kit.css.end }, h(kit.Button, { type: 'button', size: 'sm', variant: 'ghost', disabled: page.disabled, onClick: onDeleteUnused, style: { color: 'var(--dsw-alias-state-error-primary)' } },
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
      const [confirm, setConfirm] = React.useState(false)
      const [fresh, setFresh] = React.useState(() => new Set())
      const [pairing, setPairing] = React.useState(null)
      const immediate = useImmediate(page)
      // Created on the press, not in the dialog's effect, so a re-mounted dialog never makes a second token.
      const pairPhone = async () => {
        setPairing({ pending: true })
        const answer = await call(ROUTE.phonePair, { ...ROUTE.post, body: PHONE.emptyBody })
        setPairing(answer)
        await page.runtime.read()
      }
      const needle = query.trim().toLowerCase()
      const rows = page.list.map((item, index) => ({ item, index, entry: page.entryOf(item.key) }))
        .filter(({ item, entry }) => needle === '' || [item.label, entry?.name ?? ''].join(' ').toLowerCase().includes(needle))
      const groups = Object.keys(GROUP).filter((id) => filter === ALL || filter === id)
        .map((id) => [id, rows.filter((row) => groupOf(row.entry) === id)]).filter(([, members]) => members.length > 0)
      const unused = new Set(page.list.filter((item) => groupOf(page.entryOf(item.key)) === GROUP_ID.unused).map((item) => item.key))
      const deleteUnused = async () => {
        setConfirm(false)
        await immediate.run(() => page.writeList((items) => items.filter((item) => !unused.has(item.key))))
      }
      return [
        h(kit.Line, { key: 'filters' },
          h('div', { className: kit.css.grow }, h(kit.TextInput, { type: 'search', value: query, placeholder: kit.copy.word('search'), 'aria-label': kit.copy.word('search'), onChange: (event) => setQuery(event.target.value) })),
          h(kit.Segmented, { id: 'dsh-connector-token-filter', label: kit.copy.label('cn.card.tokens'), value: filter, onChange: setFilter,
            options: [{ value: ALL, label: kit.copy.word('all') }, ...Object.entries(GROUP).map(([id, group]) => ({ value: id, label: kit.copy.label(group.k) }))] }),
          h('span', { className: kit.css.check },
            h(kit.Button, { type: 'button', size: 'sm', variant: 'primary', disabled: page.disabled, 'aria-expanded': creating, onClick: () => setCreating(true) },
              h(IconPlusOutlineRegular, { size: ICON }), kit.copy.label('cn.newToken')),
            h(kit.InfoTip, { k: 'cn.newToken' })),
          // Always available (zero-config pairing, design §2): nothing has to be set up first.
          h('span', { className: kit.css.check },
            h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', disabled: page.disabled || pairing !== null, [DATA.pairPhone]: true, onClick: () => void pairPhone() },
              kit.copy.label('cn.pairPhone')),
            h(kit.InfoTip, { k: 'cn.pairPhone' }))),
        h(NewTokenPanel, { key: 'new', page, open: creating, close: () => setCreating(false), onCreated: (key) => setFresh((current) => new Set([...current, key])) }),
        pairing ? h(PairPhoneDialog, { key: 'pair', page, pairing, close: () => setPairing(null) }) : null,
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
     * Phone pairing (docs/design/connector-mcp-qr §3.3): the Public MCP URL, the tunnel credentials file and the
     * cloudflared program, staged together and saved trimmed (blank unsets); under them the connector's judgement
     * (URL invalid, host trusted or not) and the tunnel's state.
     */
    function PhoneCard({ page }) {
      const { kit, t } = page
      const phone = page.known ? page.state.phone : undefined
      const saved = Object.fromEntries(PHONE.fields.map(({ field }) => [field, valueAt(page.value, SETTING_PATH[field]) ?? '']))
      const staged = kit.useStaged({
        id: 'cn.card.phone', values: saved,
        // Saved trimmed: a stray space would make a path unreadable; blank unsets.
        save: async (draft) => (await page.write(PHONE.fields.filter(({ field }) => draft[field] !== saved[field])
          .map(({ field }) => op(SETTING_PATH[field], draft[field].trim())))) || { [PHONE.fields[0].field]: t('saveFailed') },
      })
      // A set URL is judged: invalid, or its host trusted or not (an unset one needs no line).
      const trust = phone?.publicMcpUrl == null ? null
        : phone.valid && phone.trusted ? h(kit.StateLine, { tone: 'ok' }, t('phone.trusted', { host: phone.host })) : h(kit.StateLine, { tone: 'bad' }, phoneReason(t, phone))
      const immediate = useImmediate(page)
      const mode = valueAt(page.value, SETTING_PATH.connection) ?? PHONE.defaultMode
      const setMode = (next) => immediate.run(() => page.write([op(SETTING_PATH.connection, next)]))
      const lines = linkLines(page)
      return h(kit.Card, { k: 'cn.card.phone', state: page.cardState, dirty: staged.dirty, saved: staged.saved || immediate.saved, footer: staged.footer, [DATA.phone]: phone?.tunnel?.state ?? '' },
        immediate.error,
        h(kit.Row, { k: 'cn.phone.connection' }, h(kit.Segmented, { id: 'dsh-connector-phone-connection', label: kit.copy.label('cn.phone.connection'), value: mode, disabled: page.disabled, onChange: (next) => void setMode(next),
          options: PHONE.modes.map((value) => ({ value, label: kit.copy.label('cn.phone.connection.' + value) })) })),
        lines ? h(kit.Row, { label: '' }, lines) : null,
        PHONE.fields.map(({ field, k }) => h(kit.StagedRow, { key: field, k, staged, field, inputProps: { disabled: page.disabled } })),
        trust ? h(kit.Row, { label: '' }, h(kit.Line, null, trust)) : null,
        phone ? h(kit.Row, { label: '' }, h(kit.Line, null, h(TunnelStatus, { page }))) : null)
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
/* Side-chunk stamp (DSH revisions client.*.js by client.js alone; scripts/client-stamps.mjs): 6c797bdc0e2a3c6e */
