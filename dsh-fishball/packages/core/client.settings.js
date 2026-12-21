/**
 * fishball-core's own settings page, browser half (task F-SETTINGS; requirements 1.34 item 4; R-FB-03 as amended
 * by 1.33 Q-B2). A package-local chunk of core's client (client.js starts `settingsPlugin(kit)` once this chunk
 * and the settings kit, client.settings-kit.js, are loaded).
 *
 * The settings redesign (docs/design/settings-redesign, approved 2026-12-06; contracts in IMPLEMENTATION.md):
 * one page, the same in both hosts (Fishball → Settings → Fishball, and Plugins → fishball-core), as five tabs:
 * - General: the DSH default model and effort Fishball follows, the sidebar logo with its live preview, the identity (name, id);
 * - Connections: the DSH targets (MULTI-1: add, per target its URL, its own write-only token, Connect / Cancel /
 *   Retry, Remove; a URL change to another endpoint and a removal ask first, Q07), in a hosted child the Exposed
 *   URL with its Test and the Fishball port, the quick access URL and the client metadata URL, and the bounds on a
 *   target's own tool text (SEC-M1);
 * - Approvals & wake: the high-risk switch, the wake delay and the notice journal's limits;
 * - Add-ons: the cards other packages register into this page's add-on slot (heartbeat, consultant, mail triage);
 * - Plugins: Fishball's own plugins with their switches.
 * Saving follows the kit's rule: switches, segmented controls and selects outside staged cards save at once
 * through DSH's own form (configForms); text and number fields are staged per card. A token goes to DSH's
 * credential store under its target's reference only; the targets go through core's target routes.
 */
window.__ModuleLoader__.load({
  id: 'fishball-core',
  chunk: 'client.settings.js',
  factory(require) {
    const React = require('react')
    const { Modal, IconPlusOutlineRegular, IconRightUpOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    // Copied from fishball-ui's src/drawn-icon.js and src/main-appearance.js by scripts/client-stamps.mjs: edit them there.
    // #region drawn-icon
    // #endregion drawn-icon
    // #region main-appearance
    /**
     * The main session's chosen icon and theme colour:
     * - `setting` / `field`: core's config field `appearance: {icon, color}`, saved by one form op so the two never
     *   apply apart; `legacy`: the retired Logo setting (`brandStyle`), read only to show an unsaved owner's current
     *   look (its DeepSeek theme's blue becomes a Custom colour; its whale is gone);
     * - `icons`: the preset order; `drawing`: the icon key of main's latest valid drawing (set_project_icon), a
     *   candidate that never replaces a saved choice;
     * - `colors`: the presets; `magenta` is fishball-ui's BRAND.accent.fishball.color (the fish eye and the tag's
     *   hard shadow), not the count pill's darker #D40063; `hex`: what a Custom colour accepts, on the raw text;
     * - `scheme` / `mix`: a tile's surface and ink. The drawn-icon palette's four colours keep their own pairs
     *   (DRAWN_ICON.tones); every other colour is mixed into the mode's paper and text colour (the mockup's
     *   --paper / --ink and its 16% / 40% shares), so a very light or dark Custom colour still has a clear glyph;
     * - `tilePx`: the tile's side (the glyph is DRAWN_ICON.tile.glyph of it, the mockup's 16px on 24px);
     * - `glyphs`: each preset's shapes on the 24-unit grid, in the drawn icon's `{tag, attrs}` form (SVG names);
     *   an `accent` shape takes the accent as its fill (the fish's eye). Chat is outlined in the presets' weight
     *   so it stays readable at the sidebar's 16px.
     */
    const APPEARANCE_PAINT = Object.freeze({ ink: 'currentColor', none: 'none' })
    const appearanceFilled = (d) => Object.freeze({ tag: 'path', attrs: Object.freeze({ d, fill: APPEARANCE_PAINT.ink, stroke: APPEARANCE_PAINT.none }) })
    const MAIN_APPEARANCE = Object.freeze({
      setting: 'appearance',
      field: Object.freeze({ icon: 'icon', color: 'color' }),
      legacy: Object.freeze({ setting: 'brandStyle', deepseek: 'deepseek', deepseekColor: '#4D6BFE' }),
      icons: Object.freeze(['fishball', 'chat', 'folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
      defaultIcon: 'fishball',
      drawing: 'drawing',
      colors: Object.freeze({
        magenta: '#EC0A6E', coral: '#DE5946', amber: '#D78017', leaf: '#579538',
        mint: '#009579', blue: '#3974ED', violet: '#8756CB', slate: '#697991',
      }),
      defaultColor: 'magenta',
      custom: 'custom',
      hex: /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i,
      /** A short hex's digit count (each digit doubles), and a channel's two digits in base 16. */
      shortHex: 3, channelDigits: 2, radix: 16, channelMax: 255,
      scheme: Object.freeze({
        light: Object.freeze({ paper: '#ffffff', ink: '#1c2028' }),
        dark: Object.freeze({ paper: '#202226', ink: '#f2f4fa' }),
      }),
      mix: Object.freeze({ surface: 0.16, ink: 0.4 }),
      tilePx: 24,
      viewBox: Object.freeze([0, 0, 24, 24]),
      glyphs: Object.freeze({
        fishball: Object.freeze([
          appearanceFilled('M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z'),
          Object.freeze({ ...appearanceFilled('M14.6 7.4 h2 v2 h-2 Z'), accent: true }),
        ]),
        chat: Object.freeze([
          Object.freeze({ tag: 'path', attrs: Object.freeze({
            d: 'M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-6 4v-4.2A3 3 0 0 1 3 14V7a3 3 0 0 1 3-3Z',
            fill: APPEARANCE_PAINT.none, stroke: APPEARANCE_PAINT.ink, 'stroke-width': '2.4', 'stroke-linejoin': 'round',
          }) }),
          appearanceFilled('M7 9.5h2v2H7z M11 9.5h2v2h-2z M15 9.5h2v2h-2z'),
        ]),
        folder: Object.freeze([appearanceFilled('M3 6h6l2 2h10v10H3z')]),
        flag: Object.freeze([appearanceFilled('M5 3h2v18H5z M7.5 4h10l-2.2 3.5L17.5 11h-10z')]),
        rocket: Object.freeze([appearanceFilled('M12 2c2.8 2 4.2 5 4.2 8.2L19 13l-1.1 2.1-3.1-1H9.2l-3.1 1L5 13l2.8-2.8C7.8 7 9.2 4 12 2z M10.4 16h3.2l-.8 5h-1.6z')]),
        book: Object.freeze([appearanceFilled('M4 4h7v15H6a2 2 0 01-2-2z M13 4h7v13a2 2 0 01-2 2h-5z')]),
        wrench: Object.freeze([appearanceFilled('M14.5 3a5 5 0 00-4.9 6.3L3 15.9V21h5.1l6.6-6.6A5 5 0 0021 9.5l-2.8 2.8-2.7-.4-.4-2.7L17.9 6.4A5 5 0 0014.5 3z')]),
        flask: Object.freeze([appearanceFilled('M9 3h6v2h-1v4.2l4.2 7.4A2 2 0 0116.5 20h-9a2 2 0 01-1.7-3.4L10 9.2V5H9z M8.5 14h7l1.5 2.6a1 1 0 01-.9 1.4h-8.2a1 1 0 01-.9-1.4z')]),
      }),
    })
    /** Whether `text` is a Custom colour as typed: `#` and 3 or 6 hex digits, either case, nothing around it. */
    const isAppearanceHex = (text) => typeof text === 'string' && MAIN_APPEARANCE.hex.test(text)
    /** A colour token (a preset key or a Custom hex) as lowercase `#rrggbb`, or null for anything else. */
    function appearanceHexOf(color) {
      const hex = Object.hasOwn(MAIN_APPEARANCE.colors, color) ? MAIN_APPEARANCE.colors[color] : isAppearanceHex(color) ? color : null
      if (hex === null) return null
      const digits = hex.slice(1).toLowerCase()
      return '#' + (digits.length === MAIN_APPEARANCE.shortHex ? [...digits].map((digit) => digit + digit).join('') : digits)
    }
    /** `a` mixed into `b` by `share` of `a`, channel by channel in sRGB (CSS color-mix in srgb); both `#rrggbb`. */
    function appearanceMix(a, b, share) {
      const channels = (hex) => [0, 1, 2].map((index) => parseInt(hex.slice(1 + index * MAIN_APPEARANCE.channelDigits, 1 + (index + 1) * MAIN_APPEARANCE.channelDigits), MAIN_APPEARANCE.radix))
      const [from, to] = [channels(a), channels(b)]
      return '#' + from.map((value, index) => Math.min(MAIN_APPEARANCE.channelMax, Math.round(value * share + to[index] * (1 - share)))
        .toString(MAIN_APPEARANCE.radix).padStart(MAIN_APPEARANCE.channelDigits, '0')).join('')
    }
    /**
     * The chosen `{icon, color}` the settings card shows: core's stored `appearance` (`settings` is core's config
     * form value) field by field, else the owner's current look before this setting existed: main's drawing (`drawn`,
     * drawnIconOf's output, or null) with its palette colour, else the Logo setting's colour. A stored `drawing`
     * without a drawing reads as the default icon. Colour never follows the icon once one is stored.
     */
    function appearanceChoiceOf(settings, drawn) {
      const M = MAIN_APPEARANCE
      const stored = settings !== null && typeof settings === 'object' && settings[M.setting] !== null && typeof settings[M.setting] === 'object' ? settings[M.setting] : {}
      const icon = M.icons.includes(stored[M.field.icon]) ? stored[M.field.icon] : drawn ? M.drawing : M.defaultIcon
      const color = appearanceHexOf(stored[M.field.color]) !== null ? stored[M.field.color]
        : Object.hasOwn(M.colors, drawn?.color) ? drawn.color
          : settings?.[M.legacy.setting] === M.legacy.deepseek ? M.legacy.deepseekColor : M.defaultColor
      return Object.freeze({ icon, color })
    }
    /**
     * What a choice looks like: the icon shown (`drawing` only while a drawing exists), the accent (`#rrggbb`) and
     * the tile's surface and ink in each mode (MAIN_APPEARANCE `scheme` / `mix`, or the palette's own pair).
     */
    function appearanceLookOf(choice, drawn) {
      const M = MAIN_APPEARANCE
      const icon = choice.icon === M.drawing ? (drawn ? M.drawing : M.defaultIcon) : M.icons.includes(choice.icon) ? choice.icon : M.defaultIcon
      const accent = appearanceHexOf(choice.color) ?? appearanceHexOf(M.defaultColor)
      const tone = Object.hasOwn(DRAWN_ICON.tones, choice.color) ? DRAWN_ICON.tones[choice.color] : null
      const pair = (scheme, at) => Object.freeze(tone ? { surface: tone[at.surface], ink: tone[at.ink] }
        : { surface: appearanceMix(accent, scheme.paper, M.mix.surface), ink: appearanceMix(accent, scheme.ink, M.mix.ink) })
      return Object.freeze({ icon, accent, light: pair(M.scheme.light, DRAWN_ICON.tone.light), dark: pair(M.scheme.dark, DRAWN_ICON.tone.dark) })
    }
    /** A look's glyph as `{viewBox, shapes}` (SVG attribute names): main's drawing, or the preset with the accent filled in. */
    function appearanceGlyphOf(look, drawn) {
      if (look.icon === MAIN_APPEARANCE.drawing && drawn) return Object.freeze({ viewBox: drawn.viewBox, shapes: drawn.shapes })
      const shapes = MAIN_APPEARANCE.glyphs[look.icon].map((shape) => (shape.accent ? { tag: shape.tag, attrs: { ...shape.attrs, fill: look.accent } } : shape))
      return Object.freeze({ viewBox: MAIN_APPEARANCE.viewBox, shapes })
    }
    /**
     * The tile's style rules: `.tileClass` paints `vars.surface` / `vars.ink` of the light mode, and DSH's dark
     * palette (DRAWN_ICON.dark) the dark pair; each tile sets the four variables (appearanceTileStyle).
     */
    function appearanceTileRules({ tileClass, vars }) {
      return [
        `.${tileClass}{display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:${DRAWN_ICON.tile.radiusCss};background:var(${vars.light.surface});color:var(${vars.light.ink})}`,
        `${DRAWN_ICON.dark} .${tileClass}{background:var(${vars.dark.surface});color:var(${vars.dark.ink})}`,
      ]
    }
    /** A tile's inline custom properties for `look` (the names in `vars`, as appearanceTileRules reads them). */
    const appearanceTileStyle = (look, vars) => ({
      [vars.light.surface]: look.light.surface, [vars.light.ink]: look.light.ink, [vars.dark.surface]: look.dark.surface, [vars.dark.ink]: look.dark.ink,
    })
    /**
     * The React tile (`h` is React.createElement): a `size` square (default MAIN_APPEARANCE.tilePx) in `tileClass`
     * with the glyph at DRAWN_ICON.tile.glyph of it in the tile's ink; `rest` are the tile's own attributes.
     */
    function appearanceTileView(h, { tileClass, vars }) {
      return function AppearanceTile({ look, drawn, size = MAIN_APPEARANCE.tilePx, style, ...rest }) {
        const glyph = appearanceGlyphOf(look, drawn)
        const side = size * DRAWN_ICON.tile.glyph
        return h('span', { className: tileClass, style: { width: size, height: size, ...appearanceTileStyle(look, vars), ...style }, ...rest },
          h('svg', { width: side, height: side, viewBox: glyph.viewBox.join(' '), 'aria-hidden': 'true', focusable: 'false' },
            glyph.shapes.map(({ tag, attrs }, index) => h(tag, { key: index, ...Object.fromEntries(Object.entries(attrs).map(([name, value]) => [DRAWN_ICON.reactName[name] ?? name, value])) }))))
      }
    }
    // #endregion main-appearance

    /**
     * Names this page shares with the Node side. A browser chunk cannot import core's Node modules, so each is
     * restated here from its one owner (keep them in step):
     * - `bundle`: core's bundle name (`GUARDS.bundleName`), the plugin page's slot key;
     * - `namespace`: core's row settings namespace (`SETTINGS.namespace`); nested paths as the row's Config;
     * - `tokenRef`: a target's token entry (MULTI-0 `TARGETS.credentials`, `HOSTED_IMPORT.credentialRef`);
     * - `targets`: `fishball-shared/ui-seam` `SEAM_TARGETS`; `connectState` / `configuration`: K3a `CONNECT`;
     * - `wake`: `contracts/constants.js` `WAKE_QUEUE.delay`; `highRisk`: src/asks/high-risk.js; `brand`: `SEAM_BRAND`;
     * - `toolText`: src/bridge/constants.js `TOOL_TEXT`;
     * - `noticeJournal`: src/manager/journal-limits.js `NOTICE_JOURNAL`;
     * - `exposure`: the Quick access URL Test route (src/exposure/routes.js);
     * - `hosted`: the instance's child-side row namespace and its launch routes (IMPLEMENTATION.md, Instance).
     */
    const SHARED = Object.freeze({
      bundle: 'fishball-core',
      namespace: 'fishball-core',
      tokenRef: Object.freeze({ parentId: 'parent', parent: 'DSH_AGENT_TOKEN', prefix: 'FISHBALL_TARGET_TOKEN_', separator: '__', replaced: '-', replacement: '_' }),
      targets: Object.freeze({
        list: 'api/fishball/targets', connect: 'api/fishball/targets/connect', cancel: 'api/fishball/targets/cancel', retry: 'api/fishball/targets/retry',
        add: 'api/fishball/targets/add', remove: 'api/fishball/targets/remove', url: 'api/fishball/targets/url',
        targetIdField: 'targetId', fields: Object.freeze({ url: 'url', confirmed: 'confirmed' }),
        kind: Object.freeze({ parent: 'parent', remote: 'remote' }),
        state: Object.freeze({ connected: 'connected', connecting: 'connecting', failed: 'failed', notSet: 'not-set' }),
        refusal: Object.freeze({ unknownTarget: 'unknown-target', targetDuplicate: 'target-duplicate', targetReserved: 'target-reserved', confirmationRequired: 'confirmation-required' }),
        snapshotVersion: 1,
      }),
      linkCode: Object.freeze({ insecure: 'target-insecure', invalid: 'target-invalid' }),
      control: Object.freeze({ connect: 'connect', cancel: 'cancel' }),
      connectState: Object.freeze({ needsConfiguration: 'needs-configuration', needsAuthorization: 'needs-authorization', authorizing: 'authorizing', authorized: 'authorized', failed: 'failed' }),
      configuration: Object.freeze(['metadata-url-missing', 'metadata-url-not-https', 'metadata-url-root-path', 'not-a-connector', 'web-callback-insecure']),
      path: Object.freeze({
        clientMetadataUrl: Object.freeze(['connect', 'clientMetadataUrl']),
        identityName: Object.freeze(['identity', 'name']),
        identityId: Object.freeze(['identity', 'id']),
        quickAccessUrl: Object.freeze(['quickAccessUrl']),
        highRisk: Object.freeze(['approvals', 'highRiskNeedsUser']),
        brand: Object.freeze(['brandStyle']),
        wake: Object.freeze(['wake']),
        toolText: Object.freeze(['toolText']),
        noticeJournal: Object.freeze(['noticeJournal']),
      }),
      highRiskDefault: true,
      wake: Object.freeze({
        delay: 'quietWindowSeconds', minSeconds: 0, maxSeconds: 2_147_483,
        defaults: Object.freeze({ quietWindowSeconds: 10 }),
      }),
      /** SEC-M1: src/bridge/constants.js `TOOL_TEXT` (its defaults, keep them in step; the smallest values are the n0 / n1 rules). */
      toolText: Object.freeze({
        descriptionChars: 'descriptionChars', schemaChars: 'schemaChars',
        defaults: Object.freeze({ descriptionChars: 2000, schemaChars: 8000 }),
      }),
      noticeJournal: Object.freeze({
        keys: 'keys', slackPercent: 'slackPercent', maxMiB: 'maxMiB',
        defaults: Object.freeze({ keys: 10000, slackPercent: 25, maxMiB: 128 }),
      }),
      brand: Object.freeze({ default: 'fishball', style: Object.freeze({ fishball: 'fishball', deepseek: 'deepseek' }) }),
      exposure: Object.freeze({ test: 'api/fishball/exposure/test' }),
      /** DSH's own default-model settings row (dsh-base row id `agent-default-model`); Fishball follows it. */
      defaultModel: Object.freeze({ namespace: 'agent-default-model', fields: Object.freeze({ provider: 'provider', model: 'model', reasoningEffort: 'reasoningEffort' }) }),
      hosted: Object.freeze({
        namespace: 'dsh-instance-child', launch: 'api/dsh-instance-child/launch', restart: 'api/dsh-instance-child/restart',
        // The launch answer's field naming the --trusted-host this start passed, and the restart refusals with shipped words.
        trustedHost: 'trustedHost', refusals: Object.freeze(['busy', 'recovery-required']),
      }),
      /**
       * fishball-taskboard's public routes and row (amenities/taskboard src/constants.js ROUTE; restated, keep in
       * step). The task board's Add-ons card is drawn here, from its routes, so the task board package itself is
       * not changed by the redesign; its own gear screen keeps working.
       */
      taskboard: Object.freeze({
        row: 'fishball-taskboard', board: 'api/fishball-taskboard/board', models: 'api/fishball-taskboard/models', settings: 'api/fishball-taskboard/settings',
        modelKey: 'updaterModel',
      }),
    })
    /** The Connect control's own word for "no answer from the route" (not a `CONNECT.state`). */
    const CONNECT_UNAVAILABLE = 'unavailable'
    const PAGE = Object.freeze({
      locale: 'fishball-core-settings',
      kit: 'fishball-core-settings-kit',
      slot: Object.freeze({
        bundle: 'plugins.bundle.config', editor: 'fishball.settings.editor',
        // DSH child slots are named globally even when their parents are in different surfaces, so each host has its own.

      }),
      childSlot: Object.freeze({ kind: 'list', scope: 'root' }),
      editorOrder: 10,
      /** The task board card's place among the add-on cards (heartbeat 10, consultant 20, mail triage 40). */
      taskboardOrder: 30,
      /** The design's empty choice of a feature model with no default (mockup.js sel(['—', …])). */
      noModel: '—',
      /** `plugins.bundle.config` names a summary view in its props contract; only `page` is rendered today. */
      summary: 'summary',
      mutate: Object.freeze({ set: 'set', unset: 'unset' }),
      request: Object.freeze({
        read: Object.freeze({ method: 'GET', credentials: 'same-origin', cache: 'no-store' }),
        post: Object.freeze({ method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: Object.freeze({ 'content-type': 'application/json' }) }),
      }),
      connect: Object.freeze({
        outcome: Object.freeze({ authorized: 'authorized', approvalUrl: 'approval-url', needsConfiguration: 'needs-configuration' }),
        /** The approval page opens in a new tab with no link back (noopener); its URL is also shown as a link. */
        open: Object.freeze({ target: '_blank', features: 'noopener', rel: 'noopener noreferrer' }),
        reread: 'focus',
        unavailable: CONNECT_UNAVAILABLE,
      }),
      /** The most references one `remote.credentials.describe` takes (MAX_DESCRIBE_REFS, both SDKs). */
      describeBatch: 64,
      credentialChanged: 'credentials/reference-updated',
      targetTone: Object.freeze({ connected: 'ok', connecting: 'busy', failed: 'bad', 'not-set': 'idle' }),
      connectPrimary: Object.freeze([SHARED.connectState.needsAuthorization, SHARED.connectState.failed]),
      button: Object.freeze({ primary: 'primary', outline: 'outline', ghost: 'ghost', size: 'sm' }),
      icon: 14,
      section: Object.freeze({ general: 'general', connections: 'connections', approvals: 'approvals', addons: 'addons', plugins: 'plugins' }),
      testTone: Object.freeze({ reachable: 'ok', unreachable: 'bad', 'not-fishball': 'warn', 'blocks-framing': 'warn' }),
      /** The design's add-target placeholder (mockup.js addTargetPanel). */
      addPlaceholder: 'https://host/api/agent/mcp',
      tokenPlaceholder: '•••',
      /** The loopback names the child already admits (no --trusted-host needed). */
      loopback: Object.freeze(['localhost', '127.0.0.1', '[::1]']),
      remotePlugins: 'remote.pluginManager',
      navigation: 'pluginNavigation',
    })
    /** Shipped words this page still uses (refusals, confirmations, Connect alerts, target states). New words are the kit's. */
    const en = {
      'name.unavailable': 'Name unavailable',
      'state.connected': 'Connected', 'state.connecting': 'Connecting', 'state.failed': 'Failed', 'state.not-set': 'Not set',
      targetsUnavailable: 'The targets are not available right now.',
      'refusal.target-duplicate': 'That URL is already in the list.',
      'refusal.target-invalid': 'Not a valid MCP URL.',
      'refusal.target-insecure': 'Only a loopback URL may use http; use https.',
      'refusal.target-reserved': 'This target cannot be changed here.',
      'refusal.unknown-target': 'That target is no longer in the list.',
      'refusal.unknown': 'The change was not made ({code}).',
      removeTitle: 'Remove {name}?',
      removeText: 'Its waiting cards are voided and its saved token is deleted. Its history stays, read-only. Nothing is sent to the DSH.',
      urlTitle: 'Change the URL of {name}?',
      urlText: 'This is another endpoint: Fishball connects anew. Its waiting cards are voided and its saved token is deleted. Its history stays, read-only.',
      confirmRemove: 'Remove', confirmUrl: 'Change URL', close: 'Close', cancel: 'Cancel',
      'connect.unavailable': 'Connect is not available right now.',
      'connect.openApproval': 'Open the approval page',
      'config.metadata-url-missing': 'Set the client metadata URL first.',
      'config.metadata-url-not-https': 'The client metadata URL must use https.',
      'config.metadata-url-root-path': 'The client metadata URL needs a path, not just a host.',
      'config.not-a-connector': 'The target is not a DSH connector.',
      'config.web-callback-insecure': 'Connect from this address needs https.',
      'config.unknown': 'Connect needs configuration ({code}).',
      // dsh-instance's shipped restart refusals (client.status.js), restated: the child's restart route answers the same codes.
      'restartRefused.busy': 'A Fishball plugin change is still running. Wait for it, then restart.',
      'restartRefused.recovery-required': 'A failed plugin update left Fishball\'s plugin files unverified. Use Check for updates on Plugins → Fishball first.',
      brandFishball: 'Fishball', brandDeepseek: 'DeepSeek',
      saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
    }
    const zh = {
      'name.unavailable': '名称不可用',
      'state.connected': '已连接', 'state.connecting': '连接中', 'state.failed': '失败', 'state.not-set': '未设置',
      targetsUnavailable: '目标现在不可用。',
      'refusal.target-duplicate': '这个地址已经在列表中。',
      'refusal.target-invalid': '不是有效的 MCP 地址。',
      'refusal.target-insecure': '只有本机地址可以使用 http；请使用 https。',
      'refusal.target-reserved': '这个目标不能在这里更改。',
      'refusal.unknown-target': '这个目标已经不在列表中。',
      'refusal.unknown': '没有完成更改（{code}）。',
      removeTitle: '移除 {name}？',
      removeText: '它等待中的卡片会作废，保存的 token 会删除。它的历史会保留，只读。不会向这个 DSH 发送任何内容。',
      urlTitle: '更改 {name} 的地址？',
      urlText: '这是另一个端点：Fishball 会重新连接。它等待中的卡片会作废，保存的 token 会删除。它的历史会保留，只读。',
      confirmRemove: '移除', confirmUrl: '更改地址', close: '关闭', cancel: '取消',
      'connect.unavailable': 'Connect 现在不可用。',
      'connect.openApproval': '打开授权页面',
      'config.metadata-url-missing': '请先设置客户端元数据地址。',
      'config.metadata-url-not-https': '客户端元数据地址必须使用 https。',
      'config.metadata-url-root-path': '客户端元数据地址需要路径，不能只有主机。',
      'config.not-a-connector': '目标不是 DSH connector。',
      'config.web-callback-insecure': '从这个地址使用 Connect 需要 https。',
      'config.unknown': 'Connect 需要先完成配置（{code}）。',
      'restartRefused.busy': 'Fishball 插件更改仍在进行。请等它结束后再重启。',
      'restartRefused.recovery-required': '一次失败的插件更新使 Fishball 的插件文件处于未验证状态。请先在“插件 → Fishball”中使用“检查更新”。',
      brandFishball: 'Fishball', brandDeepseek: 'DeepSeek',
      saveFailed: '部署没有接受这些值；它们已保留，供你修改。',
    }

    // ---------------------------------------------------------------- pure helpers

    const isObject = (node) => node !== null && typeof node === 'object'
    const at = (value, path) => path.reduce((node, key) => (isObject(node) ? node[key] : undefined), value)
    const text = (value) => (typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value))
    /** One form op for a path: '' or undefined clears it (absent = the default). */
    const op = (path, value) => (value === '' || value === undefined ? { op: PAGE.mutate.unset, path: [...path] } : { op: PAGE.mutate.set, path: [...path], value })

    /** A target's token entry reference: the parent's import, or the target epoch's own. */
    const tokenRefOf = (target) => (target.targetId === SHARED.tokenRef.parentId ? SHARED.tokenRef.parent
      : (SHARED.tokenRef.prefix + target.targetId + SHARED.tokenRef.separator + target.endpointEpoch).split(SHARED.tokenRef.replaced).join(SHARED.tokenRef.replacement))

    /** One call of a page-relative route; `undefined` for no answer or a body that is no JSON object. */
    async function request(path, body) {
      try {
        const init = body === undefined ? PAGE.request.read : { ...PAGE.request.post, body: JSON.stringify(body) }
        const response = await fetch(new URL(path, document.baseURI), init)
        const answer = await response.json()
        return isObject(answer) ? answer : undefined
      } catch { return undefined }
    }

    async function remoteResult(call) {
      try {
        const answer = await call()
        return answer?.ok === true ? answer : undefined
      } catch { return undefined }
    }

    /** One Connect press's answer as `{notice, approvalUrl}` (pure; the caller opens the page). */
    function pressResult(answer) {
      const { outcome } = PAGE.connect
      if (answer?.outcome === outcome.authorized) return {}
      if (answer?.outcome === outcome.approvalUrl && typeof answer.url === 'string') return { approvalUrl: answer.url }
      return { notice: answer?.outcome === outcome.needsConfiguration && typeof answer.code === 'string' ? answer.code : PAGE.connect.unavailable }
    }

    /** The message of a refused target action (`{ok: false, code}`), or null for success. */
    function refusalText(t, result) {
      if (result?.ok === true) return null
      const code = typeof result?.code === 'string' ? result.code : PAGE.connect.unavailable
      if (code === PAGE.connect.unavailable) return t('targetsUnavailable')
      return [...Object.values(SHARED.targets.refusal), ...Object.values(SHARED.linkCode)].includes(code) ? t('refusal.' + code) : t('refusal.unknown', { code })
    }

    /** The Connect alert of one target: a press's own refusal first, else its status's configuration code. */
    function connectAlert(t, connect, notice) {
      const state = connect?.state ?? PAGE.connect.unavailable
      const code = notice ?? (state === SHARED.connectState.needsConfiguration ? connect.code : null)
      if (typeof code !== 'string') return null
      if (code === PAGE.connect.unavailable) return t('connect.unavailable')
      return SHARED.configuration.includes(code) ? t('config.' + code) : t('config.unknown', { code })
    }

    const statusKey = (connect) => JSON.stringify([connect?.state ?? CONNECT_UNAVAILABLE, connect?.code ?? null])

    // ---------------------------------------------------------------- data hooks

    /** A form's live snapshot. */
    const useForm = (form) => React.useSyncExternalStore((listener) => form.subscribe(listener), () => form.getSnapshot())

    /**
     * A page-relative GET, read on mount, on window focus and on `refresh()`; `undefined` while unanswered,
     * `null` when unavailable. Only the latest read publishes, and nothing settles after unmount.
     */
    function useRoute(path, accept, enabled = true) {
      const [snapshot, setSnapshot] = React.useState(undefined)
      const sequence = React.useRef(0)
      const mounted = React.useRef(true)
      const read = React.useCallback(async () => {
        if (!enabled) return
        const mine = ++sequence.current
        const answer = await request(path)
        if (!mounted.current || mine !== sequence.current) return
        setSnapshot(accept(answer) ? answer : null)
      }, [path, enabled])
      /** An action began: an older read never publishes over the action's own follow-up read. */
      const invalidate = React.useCallback(() => { ++sequence.current }, [])
      React.useEffect(() => {
        mounted.current = true
        void read()
        window.addEventListener(PAGE.connect.reread, read)
        return () => { mounted.current = false; window.removeEventListener(PAGE.connect.reread, read) }
      }, [read])
      return [snapshot, read, invalidate]
    }
    const isTargets = (answer) => answer?.version === SHARED.targets.snapshotVersion && Array.isArray(answer.targets)
    const isLaunch = isObject

    /**
     * The token entries' store: whether a token waits under each reference (DSH's describe, never the value),
     * and its write. A value lives only in its field's draft until saved, then goes to DSH's credential store
     * under that target's reference and nowhere else.
     */
    function tokenStore(credentials) {
      let state = Object.freeze({})
      let refs = Object.freeze([])
      let sequence = 0
      const listeners = new Set()
      const read = async () => {
        const mine = ++sequence
        const batches = []
        for (let index = 0; index < refs.length; index += PAGE.describeBatch) batches.push(refs.slice(index, index + PAGE.describeBatch))
        const answers = await Promise.all(batches.map((batch) => remoteResult(() => credentials.describe(batch))))
        if (mine !== sequence) return
        const views = Object.assign({}, ...answers.map((answer) => answer?.value ?? {}))
        state = Object.freeze(Object.fromEntries(refs.map((ref) => [ref, Object.freeze({ configured: views[ref]?.configured === true, writable: views[ref]?.writable !== false })])))
        listeners.forEach((listener) => listener())
      }
      return {
        get: () => state,
        subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
        track(next) {
          if (next.length === refs.length && next.every((ref, index) => ref === refs[index])) return
          refs = Object.freeze([...next])
          void read()
        },
        knows: (ref) => refs.includes(ref),
        read,
        async write(ref, value) {
          const written = (await remoteResult(() => credentials.set(ref, value))) !== undefined
          await read()
          return written
        },
      }
    }

    /** A confirmation in DSH's own Modal (Q07): `ask(dialog)` resolves true only after its confirm button. */
    function useConfirm(kit, t) {
      const [dialog, setDialog] = React.useState(null)
      const ask = (next) => new Promise((resolve) => setDialog({ ...next, resolve }))
      const close = (answer) => { dialog?.resolve(answer); setDialog(null) }
      const element = dialog === null ? null : h(ConfirmDialog, { kit, t, ...dialog, onCancel: () => close(false), onConfirm: () => close(true) })
      return [ask, element]
    }
    function ConfirmDialog({ kit, t, title, text: description, confirmLabel, onConfirm, onCancel }) {
      return h(Modal, {
        open: true, onClose: onCancel, title, closeLabel: t('close'), description,
        footer: h(React.Fragment, null,
          h(kit.Button, { variant: PAGE.button.outline, onClick: onCancel }, t('cancel')),
          h(kit.Button, { variant: PAGE.button.primary, onClick: onConfirm, 'data-fishball-confirm': true }, confirmLabel)),
      })
    }

    // ---------------------------------------------------------------- the page

    /** One DSH settings form, its values and card state; `write` saves nested paths through DSH at once. */
    function useConfigForm(ctx, kit, namespace) {
      const form = React.useMemo(() => ctx.configForms.get(namespace), [ctx, namespace])
      const snapshot = useForm(form)
      const state = kit.formCardState(snapshot)
      /** Writes several nested paths in one save; true when DSH accepted them. */
      const write = async (ops) => {
        try { return Boolean(await form.mutate(ops)) } catch { return false }
      }
      return { form, value: snapshot.value ?? {}, state, disabled: state !== undefined, write }
    }

    /** Everything a card needs: the kit, words, the form and its state. */
    function useCardContext(ctx, kit, t) {
      return { ctx, kit, t, ...useConfigForm(ctx, kit, SHARED.namespace) }
    }

    /** A card whose control saves at once, with its ✓ Saved and a failed-save line; `write` defaults to the card's own form. */
    function useImmediate(card, write = card.write) {
      const [saved, flash] = card.kit.useSavedFlash()
      const [accepted, setAccepted] = React.useState(null)
      const save = async (ops) => {
        // A second save can start before the previous Saved flash expires.
        setAccepted(null)
        const ok = await write(ops)
        setAccepted(ok)
        if (ok) flash()
        return ok
      }
      const error = accepted === false ? h(card.kit.FieldError, { text: card.t('saveFailed') }) : null
      return { saved: saved && accepted === true, save, error }
    }

    /** A staged card over plain text fields at nested paths (identity, links, advanced). */
    /** A card of staged text fields; a field's optional `Action` component sits beside its input (`{kit, staged, field}`). */
    function TextCard({ card, k, id, fields }) {
      const { kit, value } = card
      const staged = kit.useStaged({
        id, values: Object.fromEntries(fields.map((field) => [field.name, text(at(value, field.path))])),
        rules: Object.fromEntries(fields.map((field) => [field.name, field.rule])),
        save: async (draft) => (await card.write(fields.map((field) => op(field.path, draft[field.name])))) || { [fields[0].name]: card.t('saveFailed') },
      })
      return h(kit.Card, { k, state: card.state, dirty: staged.dirty, saved: staged.saved, footer: staged.footer },
        fields.map((field) => h(kit.StagedRow, { key: field.name, k: field.k, staged, field: field.name, inputProps: { disabled: card.disabled, placeholder: field.placeholder } },
          field.Action && h(field.Action, { kit, staged, field: field.name }))))
    }

    // ---- General

    /** DSH's saved default selection as the model control's value, or undefined when incomplete. */
    function modelSelection(value) {
      const F = SHARED.defaultModel.fields
      if (!isObject(value) || typeof value[F.provider] !== 'string' || value[F.provider] === ''
        || typeof value[F.model] !== 'string' || value[F.model] === '') return undefined
      return { provider: value[F.provider], model: value[F.model],
        ...(typeof value[F.reasoningEffort] === 'string' && value[F.reasoningEffort] !== '' ? { reasoningEffort: value[F.reasoningEffort] } : {}) }
    }

    function ModelCard({ card }) {
      const { ctx, kit, t } = card
      const model = useConfigForm(ctx, kit, SHARED.defaultModel.namespace)
      const immediate = useImmediate({ kit, t, write: model.write })
      const save = (selection) => {
        const F = SHARED.defaultModel.fields
        return immediate.save([op([F.provider], selection.provider), op([F.model], selection.model), op([F.reasoningEffort], selection.reasoningEffort)])
      }
      const state = model.state ?? card.state
      return h(kit.Card, { k: 'fb.card.model', state, saved: immediate.saved },
        h(kit.ModelRows, { k: 'fb.model', effortKey: 'fb.effort', value: modelSelection(model.value), disabled: model.disabled || card.disabled,
          onChange: (selection) => { if (selection !== undefined) void save(selection) } }),
        immediate.error)
    }

    /** The sidebar logo: the two styles as a segmented control, with a mini sidebar that cross-fades (README §6). */
    function LogoCard({ card }) {
      const { kit, t } = card
      const immediate = useImmediate(card)
      const stored = at(card.value, SHARED.path.brand)
      const current = Object.values(SHARED.brand.style).includes(stored) ? stored : SHARED.brand.default
      const id = React.useId()
      return h(kit.Card, { k: 'fb.card.logo', state: card.state, saved: immediate.saved },
        h(kit.Row, { k: 'fb.logo' },
          h(kit.Line, null,
            h(kit.Segmented, { id, label: kit.copy.label('fb.logo'), value: current, disabled: card.disabled,
              options: [{ value: SHARED.brand.style.fishball, label: t('brandFishball') }, { value: SHARED.brand.style.deepseek, label: t('brandDeepseek') }],
              onChange: (style) => void immediate.save([op(SHARED.path.brand, style)]) }),
            h(LogoPreview, { style: current }))),
        immediate.error)
    }

    /** A drawing of the sidebar's top with the logo area outlined; only the chosen style is visible. */
    function LogoPreview({ style }) {
      const shown = (name) => ({ style: { opacity: style === name ? 1 : 0, transform: style === name ? 'none' : 'scale(.85)', transformOrigin: '20px 14px', transition: 'opacity var(--fbk-dur-2) var(--fbk-ease-out), transform var(--fbk-dur-2) var(--fbk-ease-out)' } })
      const fill = Object.freeze({ app: 'var(--dsw-alias-bg-layer-1)', side: 'var(--dsw-alias-bg-layer-2)', line: 'var(--dsw-alias-bg-layer-3)', ink: 'var(--dsw-alias-label-primary)', accent: 'var(--dsw-alias-state-business-primary)' })
      return h('svg', { width: 148, height: 96, viewBox: '0 0 148 96', 'aria-hidden': true, style: { flex: 'none', borderRadius: '10px', boxShadow: '0 0 0 .5px var(--dsw-alias-border-l2)' } },
        h('rect', { width: 148, height: 96, rx: 10, fill: fill.app }), h('rect', { width: 78, height: 96, rx: 10, fill: fill.side }), h('rect', { x: 70, width: 8, height: 96, fill: fill.side }),
        h('rect', { x: 6, y: 6, width: 66, height: 22, rx: 6, fill: 'none', stroke: fill.accent, strokeWidth: 1.5 }),
        h('g', shown(SHARED.brand.style.fishball), h('circle', { cx: 17, cy: 17, r: 5, fill: fill.ink }), h('path', { d: 'M21 17l5-4v8z', fill: fill.ink }),
          h('text', { x: 29, y: 20, fontSize: 8.5, fontWeight: 800, fill: fill.ink }, 'FISHBALL')),
        h('g', shown(SHARED.brand.style.deepseek), h('path', { d: 'M11 18c2-5 9-6 12-2 2-2 4-2 5-1-2 1-3 3-3 4-3 4-10 4-14-1z', fill: fill.accent }),
          h('text', { x: 30, y: 20, fontSize: 8.5, fontWeight: 700, fill: fill.ink }, 'deepseek')),
        [38, 48, 58].map((y, index) => h('rect', { key: y, x: 10, y, width: [44, 36, 40][index], height: 5, rx: 2.5, fill: fill.line })),
        h('rect', { x: 86, y: 10, width: 54, height: 8, rx: 3, fill: fill.line }), h('rect', { x: 86, y: 24, width: 40, height: 5, rx: 2.5, fill: fill.line }))
    }

    function IdentityCard({ card }) {
      const { rules } = card.kit
      return h(TextCard, { card, k: 'fb.card.identity', id: 'fb.card.identity', fields: [
        { name: 'name', k: 'fb.name', path: SHARED.path.identityName },
        { name: 'id', k: 'fb.id', path: SHARED.path.identityId, rule: (value) => (value === '' ? '' : rules.id(value)) },
      ] })
    }

    // ---- Connections

    /**
     * The targets (PLAN-MULTI §3.1): "DSH targets" with Add DSH, then one card per target. The parent is
     * listed first, open, read-only and not removable; an added target's card folds open from its head.
     */
    function TargetsBlock({ card, targets, refresh, invalidate }) {
      const { ctx, kit, t } = card
      const [token] = React.useState(() => tokenStore(ctx.remote.credentials))
      React.useEffect(() => ctx.remote.$on(PAGE.credentialChanged, (ref) => { if (token.knows(ref)) void token.read() }), [ctx, token])
      const list = targets?.targets ?? []
      React.useEffect(() => { token.track(list.map(tokenRefOf)) }, [targets])
      React.useSyncExternalStore(token.subscribe, token.get)
      const [adding, setAdding] = React.useState(false)
      return h('div', { style: { display: 'grid', gap: '12px', minWidth: 0 }, 'data-fishball-targets': true },
        h(kit.Line, null,
          h('h3', { className: kit.css.title, style: { flex: '1 1 auto' } }, kit.copy.label('fb.card.targets')),
          h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.outline, disabled: card.disabled, onClick: () => setAdding(true), 'data-fishball-target-add-open': true },
            h(IconPlusOutlineRegular, { size: PAGE.icon }), kit.copy.word('addDsh'))),
        h(AddTarget, { card, open: adding, close: () => setAdding(false), refresh, invalidate }),
        targets === null ? h(kit.Card, { k: 'fb.card.targets', state: kit.state.unavailable, onRetry: refresh })
          : targets === undefined ? h(kit.Card, { k: 'fb.card.targets', state: kit.state.loading })
            : list.length === 0 ? h(kit.Card, { k: 'fb.card.targets', purpose: null }, h(kit.Line, null, h('span', { className: kit.css.muted }, kit.copy.word('noTargets'))))
              : list.map((target) => h(TargetCard, { key: target.targetId + ':' + target.endpointEpoch, card, target, token, refresh, invalidate })))
    }

    /** Adding a target: a dashed panel that folds open under the header; Enter adds as the button does. */
    function AddTarget({ card, open, close, refresh, invalidate }) {
      const { kit, t } = card
      const [draft, setDraft] = React.useState('')
      const [error, setError] = React.useState(null)
      const input = React.useRef(null)
      const id = React.useId()
      React.useEffect(() => { if (open) input.current?.focus() }, [open])
      const cancel = () => { setDraft(''); setError(null); close() }
      const submit = async (event) => {
        event?.preventDefault()
        const failure = kit.rules.mcpUrl(draft.trim())
        if (failure) { setError(kit.copy.invalid(failure)); input.current?.focus(); return }
        invalidate()
        const result = await request(SHARED.targets.add, { [SHARED.targets.fields.url]: draft.trim() })
        setError(refusalText(t, result))
        if (result?.ok === true) cancel()
        await refresh()
      }
      return h(kit.Collapse, { open },
        h('form', { onSubmit: (event) => void submit(event), style: { display: 'grid', gap: '10px', padding: '12px 16px', border: '1px dashed var(--dsw-alias-border-l4)', borderRadius: 'var(--dsw-radius-xl)' }, 'data-fishball-target-add-form': true },
          h(kit.Line, null,
            h('div', { className: kit.css.grow }, h(kit.TextInput, { ref: input, id, value: draft, placeholder: PAGE.addPlaceholder, 'aria-label': kit.copy.label('fb.mcpUrl'), invalid: Boolean(error), errorId: id + '-error',
              disabled: card.disabled, onChange: (event) => { setDraft(event.target.value); setError(null) }, 'data-fishball-target-add-url': true })),
            h(kit.Button, { type: 'submit', size: PAGE.button.size, variant: PAGE.button.primary, disabled: card.disabled || draft.trim() === '', 'data-fishball-target-add': true }, kit.copy.word('add')),
            h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.ghost, onClick: cancel }, kit.copy.word('cancel'))),
          h(kit.FieldError, { id: id + '-error', text: error })))
    }

    /**
     * One target's card: its server-supplied name (drawn as text) or the placeholder, its state, its MCP URL
     * (read-only with Copy for the parent; staged for an added target), its own write-only token (staged), and
     * Retry, Connect (or Cancel while authorizing) and Remove. Async ownership (R-FIX-FUI): nothing settles
     * after unmount, and only the latest Connect press opens its page and shows its notice.
     */
    function TargetCard({ card, target, token, refresh, invalidate }) {
      const { kit, t } = card
      const mounted = React.useRef(true)
      const pressed = React.useRef(0)
      React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
      const [view, setView] = React.useState({})
      const show = (update) => { if (mounted.current) setView(update) }
      const [open, setOpen] = React.useState(target.kind === SHARED.targets.kind.parent)
      const [ask, dialog] = useConfirm(kit, t)
      const parent = target.kind === SHARED.targets.kind.parent
      const ref = tokenRefOf(target)
      const credential = token.get()[ref] ?? { configured: false, writable: true }
      const name = target.name ?? t('name.unavailable')
      const call = async (path, body) => {
        invalidate()
        const result = await request(path, { [SHARED.targets.targetIdField]: target.targetId, ...body })
        await refresh()
        return result
      }
      /** A change that may need confirmation (Q07): asked, then sent again confirmed. */
      const confirmed = async (path, body, dialogWords) => {
        let result = await call(path, body)
        if (result?.code === SHARED.targets.refusal.confirmationRequired && mounted.current && await ask(dialogWords)) result = await call(path, { ...body, [SHARED.targets.fields.confirmed]: true })
        return result?.code === SHARED.targets.refusal.confirmationRequired ? { ok: true } : result
      }
      const urlWords = { title: t('urlTitle', { name }), text: t('urlText'), confirmLabel: t('confirmUrl') }
      const removeWords = { title: t('removeTitle', { name }), text: t('removeText'), confirmLabel: t('confirmRemove') }
      const staged = kit.useStaged({
        id: 'target:' + target.targetId,
        values: parent ? { token: '' } : { url: target.url, token: '' },
        rules: parent ? {} : { url: kit.rules.mcpUrl },
        writeOnly: ['token'],
        save: async (draft) => {
          if (draft.token !== '' && !await token.write(ref, draft.token)) return { token: t('saveFailed') }
          if (!parent && draft.url !== target.url) {
            const result = await confirmed(SHARED.targets.url, { [SHARED.targets.fields.url]: draft.url }, urlWords)
            const refusal = refusalText(t, result)
            if (refusal) return { url: refusal }
          }
          return true
        },
      })
      const begin = async () => {
        invalidate()
        const mine = ++pressed.current
        const press = pressResult(await request(SHARED.targets.connect, { [SHARED.targets.targetIdField]: target.targetId }))
        if (!mounted.current || mine !== pressed.current) return
        if (press.approvalUrl !== undefined) window.open(press.approvalUrl, PAGE.connect.open.target, PAGE.connect.open.features)
        setView((current) => ({ ...current, notice: undefined, approvalUrl: undefined, basis: undefined, ...press }))
        await refresh()
      }
      const showRefusal = (result) => show((current) => ({ ...current, alert: refusalText(t, result) }))
      const act = async (path) => showRefusal(await call(path))
      // A press's notice lasts while the status it was shown against stays the same (R-FIX-FUI finding 6).
      const key = statusKey(target.connect)
      React.useEffect(() => {
        if (view.notice === undefined) return
        if (view.basis === undefined) setView((current) => ({ ...current, basis: key }))
        else if (view.basis !== key) setView((current) => ({ ...current, notice: undefined, basis: undefined }))
      }, [key, view.notice, view.basis])
      const connectState = target.connect?.state
      const alert = view.alert ?? connectAlert(t, target.connect, view.notice)
      const stateLine = h(kit.StateLine, { tone: PAGE.targetTone[target.state] ?? PAGE.targetTone.failed }, t('state.' + target.state))
      const button = (label, onClick, props = {}) => h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.outline, onClick, ...props }, label)
      const actions = h(kit.Line, { style: { justifyContent: 'flex-end' } },
        parent ? null : h('span', { style: { marginRight: 'auto' } }, button(kit.copy.word('remove'), () => void confirmed(SHARED.targets.remove, {}, removeWords).then(showRefusal),
          { variant: PAGE.button.ghost, disabled: card.disabled, 'data-fishball-target-remove': true })),
        h('span', { className: kit.css.check }, button(kit.copy.label('fb.retry'), () => void act(SHARED.targets.retry), { 'data-fishball-target-retry': true }), h(kit.InfoTip, { k: 'fb.retry' })),
        target.control === SHARED.control.cancel
          ? button(t('cancel'), () => void act(SHARED.targets.cancel), { 'data-fishball-target-cancel': true })
          : h('span', { className: kit.css.check }, button(kit.copy.label('fb.connect'), () => void begin(), { variant: PAGE.connectPrimary.includes(connectState) ? PAGE.button.primary : PAGE.button.outline, 'data-fishball-connect-begin': true }),
            h(kit.InfoTip, { k: 'fb.connect' })))
      const body = [
        parent
          ? h(kit.Row, { key: 'url', k: 'fb.mcpUrl' }, h(kit.Line, null, h('span', { className: kit.css.mono + ' ' + kit.css.grow }, target.url), h(kit.CopyButton, { text: target.url })))
          : h(kit.StagedRow, { key: 'url', k: 'fb.mcpUrl', staged, field: 'url', inputProps: { disabled: card.disabled, 'data-fishball-target-url': true } }),
        h(kit.StagedRow, { key: 'token', k: 'fb.token', staged, field: 'token', inputProps: { type: 'password', autoComplete: 'off', placeholder: PAGE.tokenPlaceholder, disabled: card.disabled || !credential.writable, 'data-fishball-target-token': true } },
          h(kit.KitTag, { tone: credential.configured ? 'ok' : 'plain' }, credential.configured ? '✓' : kit.copy.word('notSet'))),
        h(React.Fragment, { key: 'actions' }, actions),
        view.approvalUrl === undefined || connectState !== SHARED.connectState.authorizing ? null
          : h('a', { key: 'approval', href: view.approvalUrl, target: PAGE.connect.open.target, rel: PAGE.connect.open.rel, style: { color: 'var(--dsw-alias-link)' }, 'data-fishball-connect-approval': true },
            t('connect.openApproval'), ' ', h(IconRightUpOutlineRegular, { size: PAGE.icon })),
        h(kit.FieldError, { key: 'alert', text: alert }),
      ]
      const tags = parent ? h(kit.KitTag, { tone: 'accent' }, kit.copy.word('thisDsh'))
        : h(React.Fragment, null,
          h('span', { className: kit.css.muted, style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 0' } }, open ? null : target.url))
      return h(kit.Card, {
        k: 'fb.card.targets', title: name, purpose: parent ? undefined : null, tags, end: stateLine, dirty: staged.dirty, saved: staged.saved,
        state: card.state === kit.state.readonly ? kit.state.readonly : undefined, footer: open ? staged.footer : null,
        'data-fishball-target': target.targetId, 'data-fishball-target-state': target.state,
        headProps: parent ? undefined : { role: 'button', tabIndex: 0, 'aria-expanded': open, style: { cursor: 'pointer' }, onClick: (event) => { if (!event.target.closest('button')) setOpen(!open) },
          onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen(!open) } } },
      }, parent ? body : h(kit.Collapse, { open }, h('div', { style: { display: 'grid', gap: '12px' } }, body)), dialog)
    }

    /**
     * The Quick access URL's Test (single sidebar URL; every profile) and its result, beside the field. The main DSH's
     * Fishball entry frames this URL, which may carry the owner's `?token=`; the Test route never probes the query.
     */
    function UrlTest({ kit, staged, field }) {
      const [test, setTest] = React.useState(null)
      const url = staged.draft[field].trim()
      React.useEffect(() => setTest(null), [url])
      const runTest = async () => {
        staged.blur(field)
        if (url === '' || kit.rules.webUrl(url)) return
        setTest(kit.state.busy)
        const answer = await request(SHARED.exposure.test, { url })
        setTest(answer?.ok === true && typeof answer.result === 'string' ? answer.result : 'unreachable')
      }
      return h(React.Fragment, null,
        h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.outline, disabled: test === kit.state.busy || url === '', onClick: () => void runTest(), 'data-fishball-exposed-test': true }, kit.copy.word('test')),
        test === null ? null : test === kit.state.busy ? h(kit.StateLine, { tone: 'busy' }, kit.copy.word('testing'))
          : h(kit.KitTag, { tone: PAGE.testTone[test] ?? 'bad' }, kit.copy.test(test)))
    }

    function ConnectionsSection({ card }) {
      const [targets, refresh, invalidate] = useRoute(SHARED.targets.list, isTargets)
      return h(React.Fragment, null,
        h(TargetsBlock, { card, targets, refresh, invalidate }),
        h(TextCard, { card, k: 'fb.card.links', id: 'fb.card.links', fields: [
          { name: 'url', k: 'fb.quickAccessUrl', path: SHARED.path.quickAccessUrl, rule: card.kit.rules.webUrl, placeholder: card.kit.copy.word('notSet'), Action: UrlTest }] }),
        h(TextCard, { card, k: 'fb.card.advanced', id: 'fb.card.advanced', fields: [
          { name: 'url', k: 'fb.clientMetadataUrl', path: SHARED.path.clientMetadataUrl, rule: card.kit.rules.httpsUrl }] }))
    }

    // ---- Approvals & wake

    // rc.2 Switch already moves its thumb on aria-checked changes. Retiming that transform keeps
    // the snapshot as the sole trigger: no entrance on mount and no replay on a repeated value.
    // Sample the ask deck push spring (ζ .58, 2.7 Hz over 640 ms) at the shorter kit duration.
    const APPROVAL_MOTION = '[data-fishball-high-risk] [role=switch] > span{transition:transform var(--fbk-dur-3) linear(0,0.174,0.506,0.809,1.005,1.093,1.105,1.078,1.042,1.012,0.995,0.989,0.989,0.993,0.997,0.999,1)}'
      + '@media (prefers-reduced-motion:reduce){[data-fishball-high-risk] [role=switch] > span{transition:none}}'

    function ApprovalsCard({ card }) {
      const { kit } = card
      const immediate = useImmediate(card)
      const stored = at(card.value, SHARED.path.highRisk)
      const checked = typeof stored === 'boolean' ? stored : SHARED.highRiskDefault
      // Native disabled would blur the button. Ignore repeat activation until DSH settles
      // the mutation; keep checked (and therefore the thumb) on the actual form value.
      const writing = React.useRef(false)
      const toggle = async (on) => {
        if (writing.current || on === checked) return
        writing.current = true
        try { await immediate.save([op(SHARED.path.highRisk, on)]) }
        finally { writing.current = false }
      }
      return h(kit.Card, { k: 'fb.card.approvals', state: card.state, saved: immediate.saved, 'data-fishball-high-risk': true },
        h('style', null, APPROVAL_MOTION),
        h(kit.Row, { k: 'fb.highRisk' }, h(kit.Line, null, h(kit.Switch, { checked, label: kit.copy.label('fb.highRisk'), disabled: card.disabled, onChange: toggle }))),
        immediate.error)
    }

    /**
     * A staged card of whole-number settings under one nested path (the wake delay, the notice journal, SEC-M1's
     * tool text bounds): each field shows its stored value, or its default, which is also its placeholder; Save
     * writes them together.
     */
    function NumbersCard({ card, id, path, defaults, fields, dataset }) {
      const { kit } = card
      const stored = isObject(at(card.value, path)) ? at(card.value, path) : {}
      const numberOf = ({ name, rule }) => {
        const value = stored[name]
        return String(Number.isSafeInteger(value) && !rule(String(value)) ? value : defaults[name])
      }
      const names = fields.map((field) => field.name)
      const staged = kit.useStaged({
        id,
        values: Object.fromEntries(fields.map((field) => [field.name, numberOf(field)])),
        rules: Object.fromEntries(fields.map((field) => [field.name, field.rule])),
        save: async (draft) => (await card.write(names.map((name) => op([...path, name], Number(draft[name]))))) || { [names[0]]: card.t('saveFailed') },
      })
      return h(kit.Card, { k: id, state: card.state, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, [dataset.card]: true },
        h(kit.Grid, null, fields.map((field) => h(kit.StagedField, { key: field.name, k: field.k, staged, field: field.name, input: kit.NumberInput,
          inputProps: { unit: field.unit, placeholder: String(defaults[field.name]), disabled: card.disabled, [dataset.field]: field.name } }))))
    }

    function WakeCard({ card }) {
      const W = SHARED.wake
      return h(NumbersCard, { card, id: 'fb.card.wake', path: SHARED.path.wake, defaults: W.defaults,
        dataset: { card: 'data-fishball-wake', field: 'data-fishball-wake-setting' },
        fields: [{ name: W.delay, k: 'fb.wakeDelay', rule: card.kit.rules.range(W.minSeconds, W.maxSeconds), unit: 's' }] })
    }

    /** The notify journal's limits (NOTICE-JOURNAL): its dedupe window, compaction slack and start-up read bound. */
    function JournalCard({ card }) {
      const J = SHARED.noticeJournal
      return h(NumbersCard, { card, id: 'fb.card.journal', path: SHARED.path.noticeJournal, defaults: J.defaults,
        dataset: { card: 'data-fishball-journal', field: 'data-fishball-journal-setting' },
        fields: [{ name: J.keys, k: 'fb.journalKeys', rule: card.kit.rules.n1 }, { name: J.slackPercent, k: 'fb.journalSlack', rule: card.kit.rules.n1, unit: '%' },
          { name: J.maxMiB, k: 'fb.journalMax', rule: card.kit.rules.n1, unit: 'MiB' }] })
    }

    /**
     * SEC-M1: the bounds on a target's own tool descriptions and input schemas before Fishball's model reads them
     * (src/bridge/index.js).
     */
    function ToolTextCard({ card }) {
      const T = SHARED.toolText
      return h(NumbersCard, { card, id: 'fb.card.toolText', path: SHARED.path.toolText, defaults: T.defaults,
        dataset: { card: 'data-fishball-tool-text', field: 'data-fishball-tool-text-setting' },
        fields: [{ name: T.descriptionChars, k: 'fb.descriptionChars', rule: card.kit.rules.n0 }, { name: T.schemaChars, k: 'fb.schemaChars', rule: card.kit.rules.n1 }] })
    }

    // ---- Plugins

    /**
     * Fishball's own plugins: the installed, non-official bundles, less those another enabled bundle carries. A
     * member that fishball-core depends on and whose rows core's patch inserts (heartbeat, task board, consultant;
     * DESIGN §36) is installed as a bundle of its own but switched off as one; switching that layer on would insert
     * the same row ids twice, which stops DSH's boot. Its switch is its add-on card's (a plugin row), not here.
     */
    function ownPlugins(bundles) {
      const carried = new Set(bundles.filter((bundle) => bundle.enabled).flatMap((bundle) => (bundle.rows ?? []).map((row) => row.rowId)))
      return bundles.filter((bundle) => bundle.installed && !bundle.official
        && (bundle.enabled || !(bundle.rows ?? []).length || !(bundle.rows ?? []).every((row) => carried.has(row.rowId))))
    }

    /** Fishball's own plugins: name, version, switch (core itself cannot be switched off from its own page). */
    function PluginsCard({ card }) {
      const { ctx, kit } = card
      const [bundles, setBundles] = React.useState(undefined)
      const read = React.useCallback(async () => {
        try {
          const answer = await ctx.get(PAGE.remotePlugins).listBundles()
          setBundles(ownPlugins(answer?.ok === true ? answer.value : []))
        } catch { setBundles(null) }
      }, [])
      React.useEffect(() => { void read() }, [read])
      const [saved, flash] = kit.useSavedFlash()
      const [failed, setFailed] = React.useState(false)
      const toggle = async (name, on) => {
        setBundles((current) => current.map((bundle) => (bundle.name === name ? { ...bundle, enabled: on } : bundle)))
        let answer
        try { answer = await ctx.get(PAGE.remotePlugins).setBundleEnabled(name, on) } catch { answer = undefined }
        const ok = answer?.ok === true && answer.value?.application !== 'failed'
        setFailed(!ok)
        if (ok) flash()
        // The reread shows the real state either way.
        await read()
      }
      const open = (name) => ctx.get(PAGE.navigation)?.openBundle?.(name)
      return h(kit.Card, { k: 'fb.card.plugins', saved, state: bundles === undefined ? kit.state.loading : bundles === null ? kit.state.unavailable : undefined, onRetry: () => void read() },
        failed ? h(kit.FieldError, { text: card.t('saveFailed') }) : null,
        bundles?.length ? h('div', { className: kit.css.list, style: { margin: '0 -16px -16px' } },
          bundles.map((bundle) => h(kit.Item, {
            key: bundle.name, name: bundle.name, sub: bundle.version, 'data-fishball-plugin': bundle.name,
            tags: h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.ghost, 'aria-label': bundle.name, onClick: () => open(bundle.name) }, h(IconRightUpOutlineRegular, { size: PAGE.icon })),
            end: bundle.name === SHARED.bundle ? h(kit.KitTag, { tone: 'plain' }, kit.copy.word('builtIn'))
              : h(kit.Switch, { checked: bundle.enabled, label: bundle.name, disabled: Boolean(bundle.readOnlyReason), onChange: (on) => void toggle(bundle.name, on) }),
          }))) : null)
    }

    // ---- Add-ons: the task board

    /**
     * The task board's add-on card: its row switch and its auto-update model (the board's own settings route,
     * which accepts only a model this DSH can call now). Drawn only while the task board row exists.
     */
    function TaskboardCard({ kit, t, requestRestart }) {
      const row = kit.usePluginRow(SHARED.taskboard.row)
      const ready = row.state === kit.state.ready
      const [board, reread, invalidate] = useRoute(SHARED.taskboard.board, isObject, ready)
      const [models] = useRoute(SHARED.taskboard.models, (answer) => answer?.ok === true && Array.isArray(answer.models), ready)
      const [saved, flash] = kit.useSavedFlash()
      const [failed, setFailed] = React.useState(false)
      if (row.state === kit.state.absent) return null
      const stored = (board?.updater ?? board?.board?.updater)?.model ?? undefined
      // The board lists one entry per model; as the kit's catalog groups: one group per provider.
      const groups = []
      for (const model of models?.models ?? []) {
        let group = groups.find((entry) => entry.id === model.provider)
        if (!group) groups.push(group = { id: model.provider, name: model.providerName ?? model.provider, models: [] })
        group.models.push({ id: model.model, name: model.name ?? model.model })
      }
      const pick = async (selection) => {
        invalidate()
        const answer = await request(SHARED.taskboard.settings, { [SHARED.taskboard.modelKey]: selection ? { provider: selection.provider, model: selection.model } : null })
        setFailed(answer?.ok !== true)
        if (answer?.ok === true) flash()
        // The select shows the board's stored model, so the save is visible only after the board is read again.
        await reread()
      }
      return h(kit.Card, { k: 'fb.card.taskboard', saved, state: ready ? undefined : kit.state.loading, 'data-fishball-addon': SHARED.taskboard.row,
        end: h(kit.AddonSwitch, { k: 'fb.card.taskboard', row, requestRestart }) },
      h(kit.ModelRows, { k: 'fb.tb.autoModel', value: stored, groups, unsetLabel: PAGE.noModel,
        status: models === undefined ? kit.catalog.loading : models === null ? kit.catalog.failed : kit.catalog.ready,
        disabled: row.enabled !== true, onChange: (selection) => void pick(selection) }),
      failed ? h(kit.FieldError, { text: t('saveFailed') }) : null)
    }

    // ---- the page

    /**
     * The trusted host a saved Quick access URL needs: its authority, unless it is a loopback name (the child admits those
     * already), else null. Compared with the launch's `trustedHost`: the child reads it only at start.
     */
    function trustedHostOf(url) {
      if (url === '') return null
      try {
        const parsed = new URL(url)
        return PAGE.loopback.includes(parsed.hostname) ? null : parsed.host
      } catch { return null }
    }

    /**
     * What this start differs in from the saved settings (hosted only): the Quick access URL's trusted host, which the
     * child reads only at start (a launch that does not report it, an older instance, is not compared).
     */
    function restartReasons(value, launch) {
      return Boolean(launch) && Object.hasOwn(launch, SHARED.hosted.trustedHost)
        && trustedHostOf(text(at(value, SHARED.path.quickAccessUrl))) !== (launch.trustedHost ?? null)
    }

    function FishballSettings({ ctx, kit, t, renderSlot, addonSlot }) {
      kit.useLanguage()
      const card = useCardContext(ctx, kit, t)
      const directory = React.useMemo(() => ctx.configForms.describe(), [ctx])
      const listing = React.useSyncExternalStore((listener) => directory.subscribe(listener), () => directory.getSnapshot())
      const hosted = listing.view?.namespaces?.some(({ ns }) => ns === SHARED.hosted.namespace) === true
      const [launch] = useRoute(SHARED.hosted.launch, isLaunch, hosted)
      const [restart, setRestart] = React.useState({ asked: false, running: false, refused: null })
      const restartNeeded = (hosted && restartReasons(card.value, launch)) || restart.asked
      const runRestart = async () => {
        setRestart({ asked: true, running: true, refused: null })
        const answer = await request(SHARED.hosted.restart, {})
        if (answer?.ok !== true) setRestart({ asked: true, running: false, refused: typeof answer?.code === 'string' ? answer.code : CONNECT_UNAVAILABLE })
      }
      // A refusal the instance names (a plugin change running, recovery needed) in its own shipped words; others say Unavailable.
      const refusal = restart.refused === null ? null : SHARED.hosted.refusals.includes(restart.refused) ? t('restartRefused.' + restart.refused) : kit.copy.word('unavailable')
      const bar = hosted ? h(React.Fragment, null,
        h(kit.RestartBar, { open: restartNeeded || restart.running, restarting: restart.running, onRestart: () => void runRestart() }),
        h(kit.FieldError, { text: refusal })) : null
      const S = PAGE.section
      const sections = [
        { id: S.general, key: 'fb.general', render: () => [h(ModelCard, { key: 'model', card }), h(LogoCard, { key: 'logo', card }), h(IdentityCard, { key: 'identity', card })] },
        { id: S.connections, key: 'fb.connections', render: () => [h(ConnectionsSection, { key: 'connections', card }), h(ToolTextCard, { key: 'toolText', card })] },
        { id: S.approvals, key: 'fb.approvals', render: () => [h(ApprovalsCard, { key: 'approvals', card }), h(WakeCard, { key: 'wake', card }), h(JournalCard, { key: 'journal', card })] },
        { id: S.addons, key: 'fb.addons', render: ({ registry }) => renderSlot?.(addonSlot, { registry, hosted, requestRestart: () => setRestart((current) => ({ ...current, asked: true })) }) ?? null },
        { id: S.plugins, key: 'fb.plugins', render: () => h(PluginsCard, { card }) },
      ]
      return h(kit.SettingsPage, { sections, label: kit.copy.word('settings'), before: bar, dataset: { 'data-fishball-core-settings': true } })
    }

    /** Registered while the Host serves core's namespace: a DSH without core's row shows no page. */
    const pagePlugin = (settingsKit) => Object.freeze({
      name: 'fishball-core-settings-page',
      inject: ['slots', 'locale', 'configForms', 'remote', 'remote.credentials'],
      apply(ctx) {
        const t = ctx.locale.bind(PAGE.locale)
        ctx.effect(() => ctx.locale.register(PAGE.locale, { en, zh }), 'fishball core settings: dictionaries')
        const kit = settingsKit(ctx, PAGE.kit)
        const [addonsSettings, addonsPlugin] = kit.addonSlots
        const page = (addonSlot) => ({ view, renderSlot }) => (view === PAGE.summary ? kit.copy.purpose('fb.general') : h(FishballSettings, { ctx, kit, t, renderSlot, addonSlot }))
        ctx.effect(() => ctx.configForms.whileServed([SHARED.namespace], () => {
          const bundle = ctx.slots.inject(PAGE.slot.bundle, () => ctx.slots.register({
            name: PAGE.slot.bundle, key: SHARED.bundle, locale: PAGE.locale,
            children: { [addonsPlugin]: PAGE.childSlot },
          }, page(addonsPlugin)))
          const editor = ctx.slots.inject(PAGE.slot.editor, () => ctx.slots.register({
            name: PAGE.slot.editor, id: SHARED.namespace, order: PAGE.editorOrder,
            label: () => kit.copy.word('settings'), locale: PAGE.locale,
            children: { [addonsSettings]: PAGE.childSlot },
          }, page(addonsSettings)))
          return () => { editor(); bundle() }
        }), 'fishball core settings: page')
        // The task board's card, in both add-on slots.
        ctx.effect(() => kit.registerAddon({ id: SHARED.taskboard.row, order: PAGE.taskboardOrder, locale: PAGE.locale, render: (props) => h(TaskboardCard, { kit, t, ...props }) }),
          'fishball core settings: task board card')
      },
    })

    return { settingsPlugin: (kitModule) => Object.freeze({ name: 'fishball-core-settings', inject: ['locale'], apply: (ctx) => { ctx.plugin(pagePlugin(kitModule.settingsKit)) } }) }
  },
})
