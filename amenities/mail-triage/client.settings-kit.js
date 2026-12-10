// Generated from dsh-fishball/packages/core/client.settings-kit.js; run node scripts/client-stamps.mjs.
/**
 * The settings kit (docs/design/settings-redesign, approved 2026-12-06; contracts in IMPLEMENTATION.md): one
 * look, one save rule and one motion for every Fishball and connector settings page, in both hosts (DSH's
 * Settings window and its Plugins page). Authored here once; scripts/client-stamps.mjs copies it byte for byte
 * into each package whose page uses it (DSH serves only package-local chunks; there is no runtime cross-package
 * import). A page starts it with `settingsKit(ctx, namespace)` inside its plugin's apply.
 *
 * COPY is the design's own text: copy.js (labels l., purposes p., tooltips t.) and mockup.js `T` (short words
 * w.), plus the design's validation phrases (v.) and Test results (x.). Pages draw no other new words; the owner
 * edits wording in the design's copy.js and this table is refreshed from it.
 *
 * Built on DSH's primitives (Button, Switch, SegmentedControl, Tooltip, Tag, Checkbox, Modal, StateDot), so focus,
 * hover, disabled and both themes are DSH's. What DSH has no primitive for is drawn here with DSH's theme tokens:
 * the tab strip (an underline that slides), the card, the label/control row, the staged footer, the saved tag,
 * the restart bar and the collapse. Motion is CSS transitions on transform, opacity and grid rows only, with the
 * design's tokens; prefers-reduced-motion scales every duration to ~0.
 */
window.__ModuleLoader__.load({
  id: 'fishball-mail-triage',
  chunk: 'client.settings-kit.js',
  factory(require) {
    const React = require('react')
    const {
      Button, Checkbox, Input, Modal, SegmentedControl, StateDot, Switch, Tag, Tooltip,
      IconCopyOutlineRegular, IconCheckOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    const KIT = Object.freeze({
      style: 'fishball-settings-kit-style-',
      prefix: Object.freeze({ label: 'l.', purpose: 'p.', tip: 't.', word: 'w.', valid: 'v.', test: 'x.' }),
      /** How long the ✓ Saved tag stays before it fades (the mockup's flashSaved). */
      savedMs: 1400,
      tipMaxWidth: 280,
      tipSide: 'bottom',
      iconSize: 14,
      /** The narrowest a row keeps its label beside its control; below it the row stacks (README §2). */
      stackBelowPx: 560,
      /** Cards entering a section are staggered up to this many; later ones enter with the last delay. */
      staggerMax: 8,
      language: Object.freeze({ fallback: 'en', zh: 'zh' }),
      /** DSH's Tag tones and StateDot states for the design's four tones. */
      tagTone: Object.freeze({ ok: 'success', warn: 'warning', bad: 'danger', accent: 'info', plain: 'neutral' }),
      dot: Object.freeze({ ok: 'done', warn: 'warning', bad: 'error', idle: 'idle', busy: 'ongoing' }),
      button: Object.freeze({ primary: 'primary', outline: 'outline', ghost: 'ghost', size: 'sm' }),
      loopback: Object.freeze(['localhost', '127.0.0.1', '[::1]']),
      protocol: Object.freeze({ https: 'https:', http: 'http:' }),
      /** The connector's set_access_url form (quick-access.js WEB_URL): `https?://` then a host, so `https:host` is refused here too. */
      webUrl: /^https?:\/\/[^/\\\s?#]/i,
      id: /^[A-Za-z0-9_-]{1,64}$/,
      digits: /^\d+$/,
      escape: 'Escape',
      /** DSH's remote faces, looked up on use (a page that did not inject them must still render). */
      service: Object.freeze({ session: 'remote.session', plugins: 'remote.pluginManager' }),
      catalog: Object.freeze({ loading: 'loading', ready: 'ready', failed: 'failed' }),
      /** The model select's empty option: no model saved (the owner's default, or the feature off). */
      unset: '',
      /** setPluginEnabled's answer that the change applies at the next start (dsh-plugin-manager ChangeResult). */
      restartRequired: 'restart-required',
    })
    /**
     * A card's or a plugin row's state words, shared by every page (Card's `state` prop, usePluginRow's `state`).
     * FORM is DSH's ConfigFormSnapshot.status words the kit reads.
     */
    const STATE = Object.freeze({ loading: 'loading', unavailable: 'unavailable', readonly: 'readonly', ready: 'ready', absent: 'absent', busy: 'busy' })
    const FORM = Object.freeze({ loading: 'loading', unavailable: 'unavailable' })
    /** The add-on slots core's page declares (its Add-ons tab), one per host: DSH's Settings window and the Plugins page. */
    const ADDON_SLOTS = Object.freeze(['fishball.settings.addon', 'fishball.plugins.addon'])
    const CSS = Object.freeze({
      page: 'fbk-page', tabs: 'fbk-tabs', tab: 'fbk-tab', ink: 'fbk-ink', dot: 'fbk-dot', purpose: 'fbk-purpose', section: 'fbk-section',
      card: 'fbk-card', head: 'fbk-head', title: 'fbk-title', end: 'fbk-end', body: 'fbk-body', foot: 'fbk-foot', dirty: 'fbk-dirty',
      row: 'fbk-row', label: 'fbk-label', control: 'fbk-control', field: 'fbk-field', grid: 'fbk-grid', line: 'fbk-line', grow: 'fbk-grow',
      error: 'fbk-error', info: 'fbk-info', unit: 'fbk-unit', select: 'fbk-select', input: 'fbk-input', bad: 'fbk-bad', mono: 'fbk-mono', muted: 'fbk-muted',
      collapse: 'fbk-collapse', shut: 'fbk-shut', inner: 'fbk-inner', bar: 'fbk-bar', progress: 'fbk-progress', skeleton: 'fbk-skel',
      fade: 'fbk-fade', off: 'fbk-off', enter: 'fbk-enter', list: 'fbk-list', item: 'fbk-item', name: 'fbk-name', sub: 'fbk-sub', dim: 'fbk-dim',
      state: 'fbk-state', empty: 'fbk-empty', check: 'fbk-check',
    })
    // "w.refused" is the README's delivery word (§6: Sent / Waiting / Refused), and the four x.* Test results are the
    // mockup's (RESULT_TONE): the design gives them in English only, so zh shows them in English until the owner adds them.
    const COPY = {
      en: {
        "l.fb.general": "General",
        "p.fb.general": "Fishball's model, sidebar logo and the identity it shows to each DSH.",
        "l.fb.connections": "Connections",
        "p.fb.connections": "The DSHs Fishball manages, how it signs in, and how they open Fishball.",
        "l.fb.approvals": "Approvals & wake",
        "p.fb.approvals": "When Fishball must ask you first, and how events wake it.",
        "l.fb.addons": "Add-ons",
        "p.fb.addons": "Optional helpers that run inside Fishball, each with its own switch.",
        "l.fb.plugins": "Plugins",
        "p.fb.plugins": "Plugins installed in Fishball's own DSH. Any change restarts Fishball.",
        "l.cn.tokens": "Access tokens",
        "p.cn.tokens": "Tokens that let agents such as Fishball manage this DSH's sessions.",
        "l.cn.sidebar": "Sidebar",
        "p.cn.sidebar": "What this DSH's sidebar shows for Fishball and other connected agents.",
        "l.cn.watchdog": "Watchdog",
        "p.cn.watchdog": "A helper that supervises managed sessions and decides in-scope permission requests.",
        "l.cn.overrides": "Tool overrides",
        "p.cn.overrides": "Plugin tools registered under a built-in tool's name. Only the last registered is exposed.",
        "l.cn.advanced": "Advanced",
        "p.cn.advanced": "Approval page, phone pairing, safety limits, and the adapter for other DSHs' connectors.",
        "l.cn.about": "About",
        "p.cn.about": "Version, components and the package README.",
        "l.fb.card.model": "Fishball's model",
        "p.fb.card.model": "The model Fishball's own session thinks with.",
        "l.fb.card.logo": "Sidebar logo",
        "p.fb.card.logo": "How Fishball's logo looks in the sidebar. Looks only.",
        "l.fb.card.identity": "Identity",
        "p.fb.card.identity": "How Fishball introduces itself to every DSH it connects to.",
        "l.fb.card.targets": "DSH targets",
        "p.fb.card.targets": "Every DSH Fishball manages, one card each: state, token and Connect.",
        "l.fb.card.links": "Sidebar links",
        "p.fb.card.links": "A page of yours that connected DSHs can open from their sidebar.",
        "l.fb.card.advanced": "Advanced",
        "p.fb.card.advanced": "What Connect (sign-in through a browser) needs.",
        "l.fb.card.approvals": "Approvals",
        "p.fb.card.approvals": "Whether high-risk permission requests need your answer first.",
        "l.fb.card.wake": "Waking Fishball",
        "p.fb.card.wake": "Events are collected and handed over together, so Fishball wakes less often.",
        "l.fb.card.events": "Per event type",
        "p.fb.card.events": "Choose which events wake Fishball and which are only recorded.",
        "l.fb.card.journal": "Notice journal",
        "p.fb.card.journal": "How many delivered notices Fishball remembers so the same notice is not delivered twice, and how large its file may grow.",
        "l.fb.card.heartbeat": "Heartbeat",
        "p.fb.card.heartbeat": "Keeps Fishball's prompt cache warm while it is idle, with short useful turns.",
        "l.fb.card.consultant": "Consultant",
        "p.fb.card.consultant": "A second model Fishball can ask for an opinion. It gives advice only.",
        "l.fb.card.taskboard": "Task board",
        "p.fb.card.taskboard": "Fishball's tasks and the sessions working on them.",
        "l.fb.card.mail": "Mail triage",
        "p.fb.card.mail": "Experimental, separate package: watches your inbox and wakes Fishball for important mail.",
        "l.fb.card.plugins": "Fishball plugins",
        "p.fb.card.plugins": "Install, switch, update or remove Fishball's plugins. Fishball then restarts.",
        "l.cn.card.tokens": "Access tokens",
        "p.cn.card.tokens": "One token per agent. Whoever holds a token can manage this DSH's sessions.",
        "l.cn.card.entry": "Fishball entry",
        "p.cn.card.entry": "What the Fishball entry in this DSH's sidebar opens.",
        "l.cn.card.agents": "Agents in sidebar",
        "p.cn.card.agents": "Which agents get their own sidebar link, their names and their order.",
        "l.cn.card.watchdog": "Watchdog",
        "p.cn.card.watchdog": "The judge model, and which sessions Watchdog supervises.",
        "l.cn.card.wdlimits": "Limits",
        "p.cn.card.wdlimits": "How often Watchdog checks a session, how much it reads each time and how long a reason it passes on.",
        "l.cn.card.overrides": "Tool overrides",
        "l.cn.card.phone": "Phone",
        "p.cn.card.phone": "How the Fishball phone app reaches this DSH. Pairing needs no setup; the tunnel fields are optional.",
        "l.cn.card.approval": "Approval page",
        "p.cn.card.approval": "The page where browser clients sign in with a token (Connect).",
        "l.cn.card.limits": "Safety limits",
        "p.cn.card.limits": "Caps on what agents queue, send and read. Whole numbers, 1 or more.",
        "l.cn.card.adapter": "Adapter",
        "p.cn.card.adapter": "Lets this DSH sign in to another DSH's connector and use its tools.",
        "l.fb.model": "Model",
        "t.fb.model": "The model Fishball's own session uses, from Fishball's DSH model list. Until you pick one, it uses that DSH's default model. To add providers, use Check for new models on the Fishball instance page.",
        "l.fb.effort": "Reasoning effort",
        "t.fb.effort": "Shown when the chosen model offers effort levels. Higher levels usually think longer and cost more per turn.",
        "l.fb.logo": "Logo",
        "t.fb.logo": "Fishball shows the fish, DeepSeek the whale; both keep the Fishball wordmark. Only the look changes.",
        "l.fb.name": "Name",
        "t.fb.name": "The name each DSH shows for this Fishball. Names are unique per DSH, ignoring case: if it is taken there, Fishball pairs without a name and shows as ID: <id>.",
        "l.fb.id": "Fishball id",
        "t.fb.id": "Sent to each DSH as this Fishball's id: letters, digits, _ and -, up to 64. A token stays bound to the id that first paired with it, so keep it stable.",
        "l.fb.mcpUrl": "MCP URL",
        "t.fb.mcpUrl": "The DSH connector's endpoint, ending in /api/agent/mcp. Use https; http only on localhost, 127.0.0.1 or [::1]. Changing it starts over: waiting cards are voided, the saved token deleted.",
        "l.fb.token": "Token",
        "t.fb.token": "Paste a token made with New token in that DSH's connector settings. It is used at the next connection and never shown again.",
        "l.fb.connect": "Connect",
        "t.fb.connect": "Signs in on that DSH's approval page instead of a pasted token: open the page and enter a token there. Needs the client metadata URL. The sign-in survives restarts.",
        "l.fb.retry": "Retry",
        "t.fb.retry": "Tries to connect to this DSH again after a failure.",
        "l.fb.quickAccessUrl": "Quick access URL",
        "t.fb.quickAccessUrl": "Optional http(s) page each connected DSH can open from its sidebar. The main DSH's Fishball entry opens it as Fishball's own page; it may carry ?token=, and every connected DSH receives the URL. The page must allow framing. Empty removes it.",
        "l.fb.clientMetadataUrl": "Client metadata URL",
        "t.fb.clientMetadataUrl": "Needed for Connect: the public https URL, with a path, of the OAuth client metadata document you host. Private and loopback addresses are refused.",
        "l.fb.highRisk": "Ask before high-risk",
        "t.fb.highRisk": "On (default): before Fishball allows a request it rates high-risk, it asks you on its question card; without your yes the allow is refused. Off: Fishball decides alone.",
        "l.fb.quietWindow": "Quiet window",
        "t.fb.quietWindow": "Each waking event restarts this wait; Fishball wakes once none has come for this long. Default 10 s; 0 = next idle moment. Raise it for fewer wake-ups. Your messages never wait.",
        "l.fb.largestBatch": "Largest batch",
        "t.fb.largestBatch": "When this many waking events are waiting, they go to Fishball at once, without the quiet window. Default 20, minimum 1. Lower it to react sooner when busy.",
        "l.fb.card.toolText": "Target tool text",
        "p.fb.card.toolText": "What a DSH target's server writes about its tools reaches Fishball as data, never as instructions, and within these limits.",
        "l.fb.descriptionChars": "Description length",
        "t.fb.descriptionChars": "A tool description longer than this many characters is cut. Default 2000; 0 = show none. Applies at the target's next tools list or reconnect.",
        "l.fb.schemaChars": "Input schema length",
        "t.fb.schemaChars": "A tool whose input schema is longer than this many characters (as JSON) is not offered to Fishball. Default 8000, minimum 1. Applies at the target's next tools list or reconnect.",
        "l.fb.journalKeys": "Remembered notices",
        "t.fb.journalKeys": "Delivered notices kept to recognise a repeat. Older ones are forgotten; mail and held notices are always kept. Default 10000, minimum 1.",
        "l.fb.journalSlack": "Cleanup slack",
        "t.fb.journalSlack": "How far past the limit, and by how many outdated lines, the journal may grow before one cleanup rewrites it. Higher means fewer full rewrites and a larger file. Default 25 %, minimum 1.",
        "l.fb.journalMax": "Largest journal at start",
        "t.fb.journalMax": "A larger journal file is not read at start-up: notices stay unavailable until a restart with a higher limit, and the log names the file. Default 128 MiB, minimum 1.",
        "l.fb.wake.wake": "Wake",
        "t.fb.wake.wake": "Events of this type wake Fishball for a turn, after the quiet window.",
        "l.fb.wake.quiet": "Quiet",
        "t.fb.wake.quiet": "Recorded without waking Fishball, then listed as one summary line in its next delivery.",
        "l.fb.event.permission": "Permission",
        "t.fb.event.permission": "A managed session asks to use a tool. Only Fishball (or Watchdog) decides, so on Quiet the session waits until Fishball wakes for something else. Default: Wake.",
        "l.fb.event.question": "Question",
        "t.fb.event.question": "A managed session asks a question. Your own card also opens in the session; the first answer counts. Default: Wake.",
        "l.fb.event.planReview": "Plan review",
        "t.fb.event.planReview": "A managed session's plan waits for review. Your own card also opens in the session; the first answer counts. Default: Wake.",
        "l.fb.event.turnFinished": "Turn finished",
        "t.fb.event.turnFinished": "A managed session came to a stop, with its final reply (up to 4 KB) or why it stopped. Not sent when Fishball stopped it itself. Default: Wake.",
        "l.fb.event.handover": "Handover",
        "t.fb.event.handover": "You handed a session to Fishball with Hand over, with an optional note. Default: Wake.",
        "l.fb.event.takeback": "Takeback",
        "t.fb.event.takeback": "You took a session back from Fishball with Take back. Default: Wake.",
        "l.fb.event.message": "Message",
        "t.fb.event.message": "A managed session wrote to Fishball with its message_agent tool. Default: Wake.",
        "l.fb.event.notice": "Notice",
        "t.fb.event.notice": "A notice from the connector, e.g. a session's question call ended while the question stays open for Fishball. Default: Wake.",
        "l.fb.event.ask": "Ask",
        "t.fb.event.ask": "Kept for compatibility; current connectors no longer send it. Default: Wake.",
        "l.fb.event.watchdogDrift": "Watchdog drift",
        "t.fb.event.watchdogDrift": "Watchdog stopped a supervised session's turn because it drifted from its purpose. Default: Wake.",
        "l.fb.event.state": "State",
        "t.fb.event.state": "A session's running state. Current connectors no longer send it; Quiet keeps an older connector's from waking Fishball. Default: Quiet.",
        "l.fb.event.settlement": "Settlement",
        "t.fb.event.settlement": "A request was decided by you or by a delegate such as Watchdog. Fishball's own answers send none. Default: Quiet.",
        "l.fb.event.retirement": "Retirement",
        "t.fb.event.retirement": "A waiting request was withdrawn and no longer needs Fishball's answer. Default: Quiet.",
        "l.fb.hb.interval": "Interval",
        "t.fb.hb.interval": "Seconds with no Fishball turn before a heartbeat turn is sent. Set it below your model's cache lifetime, e.g. 240 for a 5-minute cache. Empty turns heartbeats off.",
        "l.fb.hb.inARow": "Most in a row",
        "t.fb.hb.inARow": "Heartbeat turns allowed with no other turn between them; then the cache cools until a real turn. Each one is a paid model turn. Empty turns heartbeats off.",
        "l.fb.hb.compactAbove": "Compact above",
        "t.fb.hb.compactAbove": "When heartbeats stop and the cache cools, Fishball's context is compacted once if it is longer than this. Default 256000 tokens.",
        "l.fb.consultant.model": "Consultant model",
        "t.fb.consultant.model": "The model Fishball asks for a second opinion, from Fishball's DSH model list, with an effort if offered. No default: empty turns the consultant off.",
        "l.fb.tb.autoModel": "Auto-update model",
        "t.fb.tb.autoModel": "When set, each time a task's session returns, its report and the tasks' titles, notes and status go to this model, which adds notes, never statuses. Off: no request; Fishball still wakes.",
        "l.fb.mail.enabled": "Enabled",
        "l.fb.mail.model": "Triage model",
        "l.fb.mail.modelTimeout": "Model timeout",
        "l.fb.mail.mailbox": "Mailbox",
        "t.fb.mail.mailbox": "Only INBOX is supported. The mail account is bound outside this page.",
        "l.fb.mail.digestTime": "Digest time",
        "t.fb.mail.digestTime": "When the daily digest of held mail goes to Fishball, as HH:MM in the time zone below. Default 09:00.",
        "l.fb.mail.timeZone": "Time zone",
        "l.cn.pairPhone": "Pair phone",
        "t.cn.pairPhone": "Shows a QR code for the Fishball app. It holds a one-time code valid for 5 minutes; the phone gets its own token when it scans. On the same Wi-Fi your computer may ask once whether to allow incoming connections: allow it, or the phone uses the internet (your Cloudflare tunnel, when set up).",
        "l.cn.phone.connection": "Connection",
        "t.cn.phone.connection": "Automatic: same Wi-Fi first, the internet (your Cloudflare tunnel) when that fails. Same Wi-Fi: only the local network. Internet: only the tunnel (no firewall prompt).",
        "l.cn.phone.connection.auto": "Automatic",
        "l.cn.phone.connection.lan": "Same Wi-Fi",
        "l.cn.phone.connection.internet": "Internet",
        "l.cn.phone.tunnelHostname": "Tunnel hostname",
        "t.cn.phone.tunnelHostname": "The hostname your Cloudflare named tunnel publishes for phones on other networks, e.g. phone.example.com (cloudflared tunnel route dns). It runs with the credentials file below. Empty: same Wi-Fi only.",
        "l.cn.phone.publicUrl": "Public MCP URL",
        "t.cn.phone.publicUrl": "https://<host>/api/agent/mcp, the address the phone uses. The host is the name your Cloudflare tunnel publishes; start DSH with --trusted-host <host>.",
        "l.cn.phone.credentials": "Tunnel credentials file",
        "t.cn.phone.credentials": "The file cloudflared tunnel create wrote, e.g. ~/.cloudflared/<tunnel id>.json. The connector reads only the tunnel id; the secret stays in the file.",
        "l.cn.phone.cloudflared": "cloudflared",
        "t.cn.phone.cloudflared": "The cloudflared program. Empty: cloudflared from PATH. The connector runs it while a phone is paired or a pairing code is valid.",
        "l.cn.newToken": "New token",
        "t.cn.newToken": "Creates a token for one agent. Its value (dsht_…) is shown once, so copy it then. Lost it? Delete it and create a new one.",
        "l.cn.token.switch": "Enabled",
        "t.cn.token.switch": "Off refuses this token's agent until you switch it back on. Its sessions return to you, and requests waiting for it show in their sessions.",
        "l.cn.token.connected": "Connected",
        "t.cn.token.connected": "The agent is listening for events now.",
        "l.cn.token.offline": "Offline",
        "t.cn.token.offline": "Paired with an agent that is not connected now.",
        "l.cn.token.unused": "Never paired",
        "t.cn.token.unused": "No agent has used this token yet. The first agent to pair with it keeps it.",
        "l.cn.deleteUnused": "Delete unused",
        "t.cn.deleteUnused": "Deletes every token no agent has paired with, after you confirm. Paired tokens stay.",
        "l.cn.entry.pageUrl": "Page URL",
        "t.cn.entry.pageUrl": "What the Fishball entry opens now, and where it comes from: Fishball's Quick access URL, your Override URL, or the local default.",
        "l.cn.entry.overrideUrl": "Override URL",
        "t.cn.entry.overrideUrl": "Set on this DSH; wins over Fishball's Quick access URL. Empty: follow Fishball. The page must sign visitors in itself and allow framing; use https when this DSH uses https.",
        "l.cn.sidebar.show": "Show in sidebar",
        "t.cn.sidebar.show": "All agents are shown by default. A link appears while the agent is connected and has a URL to open; offline agents stay listed, greyed out, and keep this choice.",
        "l.cn.sidebar.displayName": "Display name",
        "t.cn.sidebar.displayName": "The name this sidebar shows for the agent. It does not rename the agent or its token.",
        "l.cn.sidebar.overrideUrl": "Override URL",
        "t.cn.sidebar.overrideUrl": "The address this agent's link opens, set on this DSH. Wins over the URL the agent sends (for the hosted Fishball too); empty follows the agent. An absolute http(s) URL with no user or password.",
        "l.cn.about.version": "Version",
        "l.cn.about.package": "Package",
        "l.cn.about.readme": "README",
        "p.cn.about.readme": "The package documentation, folded away from the settings.",
        "l.cn.sidebar.order": "Order",
        "t.cn.sidebar.order": "The order of the agents' links in the sidebar.",
        "l.cn.wd.model": "Judge model",
        "t.cn.wd.model": "The model Watchdog judges with, independent of DSH's default. Watchdog is off while it is unset; if the model becomes unusable, judgements fail and never fall back.",
        "l.cn.wd.superviseAll": "Supervise new sessions",
        "t.cn.wd.superviseAll": "On: agents' session_start is Watchdog's. It starts the session as the built-in one does and supervises it, with title and message as purpose. Handed-over sessions and sessions started in DSH are not supervised. Default on.",
        "l.cn.wd.patrol": "Patrol interval",
        "t.cn.wd.patrol": "Seconds between two checks of one supervised session. Default 1740, range 60–86400. A check reads only new messages. Lower catches drift sooner but uses more model calls.",
        "l.cn.wd.judgeTime": "Judgement time limit",
        "t.cn.wd.judgeTime": "Seconds one judgement may take; a late one passes the request to the managing agent. Default 120, range 30–900.",
        "l.cn.wd.msgs": "Messages per check",
        "t.cn.wd.msgs": "Most new messages one judgement reads. Default 8, range 1–100; the connector's own caps still apply.",
        "l.cn.wd.bytes": "Bytes per check",
        "t.cn.wd.bytes": "Most bytes of new messages one judgement reads. Default 8192, range 1024–1048576. Raise it for long replies; it costs more tokens.",
        "l.cn.wd.reasonChars": "Reason length",
        "t.cn.wd.reasonChars": "Most characters of the judge's reason sent to the supervised session (on a reject) and to the managing agent; a longer reason is cut. Default 1000, range 100–1500.",
        "l.cn.approval.port": "Port",
        "t.cn.approval.port": "Port of the approval page, on the same host as DSH. Default 47615; 0 lets the system choose. If the port is busy, the connector retries every 30 s.",
        "l.cn.approval.dshName": "DSH name",
        "t.cn.approval.dshName": "Shown on the approval page and advertised over MCP as <name>-DSH. Empty: this device's name. A rename needs no re-pairing.",
        "l.cn.limit.queue": "Queued events",
        "t.cn.limit.queue": "Events an agent has not taken yet (messages, finish notices, contributed events); more are refused. Default 200. Permission requests, questions and outcomes are never refused.",
        "l.cn.limit.callBytes": "Tool call excerpt",
        "t.cn.limit.callBytes": "Bytes of a requested tool call the agent sees. Default 8192. A longer request is rejected automatically unless a grant covers it; raise it to let longer calls through.",
        "l.cn.limit.messageBytes": "Message size",
        "t.cn.limit.messageBytes": "Largest message to or from a managed session, in bytes. Default 65536.",
        "l.cn.limit.readMessages": "Read messages",
        "t.cn.limit.readMessages": "Messages one session_read returns. Default 12.",
        "l.cn.limit.readBytes": "Read size",
        "t.cn.limit.readBytes": "Bytes one session_read returns. Default 12288.",
        "l.cn.limit.approvalPending": "Open sign-in requests per client",
        "t.cn.limit.approvalPending": "Sign-in requests one client can have open on the approval page at once; each expires after 10 minutes. One more is refused until one ends. Default 16.",
        "l.cn.adapter.metadataUrl": "Client metadata URL",
        "t.cn.adapter.metadataUrl": "The https URL of the Client ID Metadata Document you host. No default; until it is set, every connector below reports needs-configuration.",
        "l.cn.adapter.signIn": "Connectors",
        "t.cn.adapter.signIn": "Each entry is a name and a connector's MCP URL (https, or http on loopback). Its tools appear as mcp__<name>__<tool>; the agent signs in with dsh_connector_sign_in.",
        "w.save": "Save",
        "w.discard": "Discard",
        "w.saving": "Saving",
        "w.saved": "Saved",
        "w.cancel": "Cancel",
        "w.test": "Test",
        "w.testing": "Testing",
        "w.add": "Add",
        "w.addDsh": "Add DSH",
        "w.openInDsh": "Open in DSH",
        "w.connect": "Connect",
        "w.retry": "Retry",
        "w.remove": "Remove",
        "w.newToken": "New token",
        "w.create": "Create",
        "w.copy": "Copy",
        "w.done": "Done",
        "w.tokenName": "Name",
        "w.tokenOnce": "Shown once",
        "w.search": "Search",
        "w.all": "All",
        "w.edit": "Edit",
        "w.del": "Delete",
        "w.moreRows": "Show {n} more",
        "w.restartNeeded": "Restart needed",
        "w.restartFishball": "Restart Fishball",
        "w.restarting": "Restarting Fishball",
        "w.unavailable": "Unavailable",
        "w.readOnly": "Read-only",
        "w.noTargets": "No DSH targets",
        "w.noTokens": "No tokens",
        "w.noOverrides": "No overrides",
        "w.thisDsh": "This DSH",
        "w.hosted": "Hosted",
        "w.phone": "Phone",
        "w.connected": "Connected",
        "w.offline": "Offline",
        "w.failed": "Failed",
        "w.running": "Running",
        "w.waiting": "Waiting",
        "w.localDefault": "Local default",
        "w.override": "Override",
        "w.fromAgent": "From agent",
        "w.notSet": "Not set",
        "w.listening": "Listening on {p}",
        "w.modelNotSet": "Model not set",
        "w.consentNeeded": "Consent needed",
        "w.discardQ": "Discard changes?",
        "w.keep": "Keep editing",
        "w.settings": "Settings",
        "w.plugins": "Plugins",
        "w.back": "Plugins",
        "w.install": "Install",
        "w.updates": "Check for updates",
        "w.builtIn": "Built in",
        "w.update": "Update {v}",
        "w.openBoard": "Open task board",
        "w.active": "Active",
        "w.off": "Off",
        "w.readme": "Show README",
        "w.none": "None",
        "w.exposedFrom": "From Fishball",
        "w.usesOverride": "Override wins",
        "v.n0": "≥ 0",
        "v.n1": "≥ 1",
        "v.range": "{min}–{max}",
        "v.id": "A–Z a–z 0–9 _ -",
        "v.notUrl": "Not a URL",
        "v.noUser": "No user or password",
        "v.useHttps": "Use https",
        "w.refused": "Refused",
        "x.reachable": "Reachable",
        "x.unreachable": "Not reachable",
        "x.not-fishball": "Not Fishball",
        "x.blocks-framing": "Blocks framing",
        "w.connectorTitle": "Fishball connector",
      },
      zh: {
        "l.fb.general": "常规",
        "p.fb.general": "Fishball 的模型、侧边栏标志，以及它向各 DSH 显示的身份。",
        "l.fb.connections": "连接",
        "p.fb.connections": "Fishball 管理哪些 DSH、如何登录，以及这些 DSH 如何打开 Fishball。",
        "l.fb.approvals": "批准与唤醒",
        "p.fb.approvals": "何时须先征求你的同意，以及事件如何唤醒 Fishball。",
        "l.fb.addons": "附加功能",
        "p.fb.addons": "在 Fishball 内运行的可选助手，各有自己的开关。",
        "l.fb.plugins": "插件",
        "p.fb.plugins": "Fishball 自己的 DSH 中安装的插件。任何更改都会重启 Fishball。",
        "l.cn.tokens": "访问 token",
        "p.cn.tokens": "让 Fishball 等 agent 管理此 DSH 会话的 token。",
        "l.cn.sidebar": "侧边栏",
        "p.cn.sidebar": "此 DSH 的侧边栏为 Fishball 和其他已连接的 agent 显示什么。",
        "l.cn.watchdog": "Watchdog",
        "p.cn.watchdog": "监督受管会话、并处理范围内权限请求的助手。",
        "l.cn.overrides": "工具覆盖",
        "p.cn.overrides": "以内置工具同名注册的插件工具。只暴露最后注册的一个。",
        "l.cn.advanced": "高级",
        "p.cn.advanced": "授权页面、手机配对、安全限制，以及使用其他 DSH 的 connector 所需的 adapter。",
        "l.cn.about": "关于",
        "p.cn.about": "版本、组件和软件包 README。",
        "l.fb.card.model": "Fishball 的模型",
        "p.fb.card.model": "Fishball 自身会话思考所用的模型。",
        "l.fb.card.logo": "侧边栏标志",
        "p.fb.card.logo": "Fishball 在侧边栏中的标志样式，只影响外观。",
        "l.fb.card.identity": "身份",
        "p.fb.card.identity": "Fishball 向它连接的每个 DSH 介绍自己的方式。",
        "l.fb.card.targets": "DSH 目标",
        "p.fb.card.targets": "Fishball 管理的每个 DSH 各一张卡片：状态、token 和 Connect。",
        "l.fb.card.links": "侧边栏链接",
        "p.fb.card.links": "你指定的一个页面，已连接的 DSH 可从侧边栏打开它。",
        "l.fb.card.advanced": "高级",
        "p.fb.card.advanced": "Connect（通过浏览器登录）所需的设置。",
        "l.fb.card.approvals": "批准",
        "p.fb.card.approvals": "高风险权限请求是否须先得到你的回答。",
        "l.fb.card.wake": "唤醒 Fishball",
        "p.fb.card.wake": "事件先汇集再一起交付，减少 Fishball 被唤醒的次数。",
        "l.fb.card.events": "按事件类型",
        "p.fb.card.events": "选择哪些事件唤醒 Fishball，哪些只记录。",
        "l.fb.card.journal": "通知记录",
        "p.fb.card.journal": "Fishball 记住多少条已交付的通知以免重复交付，以及记录文件最大可以多大。",
        "l.fb.card.heartbeat": "心跳",
        "p.fb.card.heartbeat": "Fishball 空闲时用简短而有用的轮次保持提示缓存的热度。",
        "l.fb.card.consultant": "顾问",
        "p.fb.card.consultant": "Fishball 可以征求意见的第二个模型。它只给建议。",
        "l.fb.card.taskboard": "任务板",
        "p.fb.card.taskboard": "Fishball 的任务，以及在做这些任务的会话。",
        "l.fb.card.mail": "邮件分拣",
        "p.fb.card.mail": "实验功能（独立软件包）：监控收件箱，遇到重要邮件时唤醒 Fishball。",
        "l.fb.card.plugins": "Fishball 插件",
        "p.fb.card.plugins": "安装、开关、更新或卸载 Fishball 的插件，之后 Fishball 会重启。",
        "l.cn.card.tokens": "访问 token",
        "p.cn.card.tokens": "每个 agent 一个 token。持有 token 的人即可管理此 DSH 的会话。",
        "l.cn.card.entry": "Fishball 入口",
        "p.cn.card.entry": "此 DSH 侧边栏中的 Fishball 入口打开什么页面。",
        "l.cn.card.agents": "侧边栏中的 agent",
        "p.cn.card.agents": "哪些 agent 在侧边栏有自己的链接，以及它们的名称和顺序。",
        "l.cn.card.watchdog": "Watchdog",
        "p.cn.card.watchdog": "判断模型，以及 Watchdog 监督哪些会话。",
        "l.cn.card.wdlimits": "限制",
        "p.cn.card.wdlimits": "Watchdog 多久检查一次会话、每次读取多少内容，以及转达的理由有多长。",
        "l.cn.card.overrides": "工具覆盖",
        "l.cn.card.phone": "手机",
        "p.cn.card.phone": "Fishball 手机 App 如何连到此 DSH。配对无需任何设置；隧道各项为可选。",
        "l.cn.card.approval": "授权页面",
        "p.cn.card.approval": "浏览器客户端用 token 登录（Connect）的页面。",
        "l.cn.card.limits": "安全限制",
        "p.cn.card.limits": "agent 排队、发送和读取内容的上限。均为 1 或更大的整数。",
        "l.cn.card.adapter": "Adapter",
        "p.cn.card.adapter": "让此 DSH 登录另一个 DSH 的 connector 并使用其工具。",
        "l.fb.model": "模型",
        "t.fb.model": "Fishball 自身会话使用的模型，取自 Fishball 所在 DSH 的模型列表。选择之前使用该 DSH 的默认模型。要添加提供商，请在 Fishball instance 页面使用“检查新模型”。",
        "l.fb.effort": "推理强度",
        "t.fb.effort": "所选模型提供推理强度时显示。强度越高，每轮通常思考越久、费用越高。",
        "l.fb.logo": "标志",
        "t.fb.logo": "Fishball 显示小鱼，DeepSeek 显示鲸鱼，两者都保留 Fishball 字标。只改变外观。",
        "l.fb.name": "名字",
        "t.fb.name": "每个 DSH 为这个 Fishball 显示的名字。名字在每个 DSH 中唯一（不区分大小写）：如果已被占用，Fishball 会不带名字配对，显示为 ID: <id>。",
        "l.fb.id": "Fishball id",
        "t.fb.id": "作为这个 Fishball 的 id 发送给每个 DSH：字母、数字、_ 和 -，最多 64 个字符。token 会一直绑定到最先用它配对的 id，所以请保持不变。",
        "l.fb.mcpUrl": "MCP 地址",
        "t.fb.mcpUrl": "该 DSH 的 connector 端点，以 /api/agent/mcp 结尾。请使用 https；只有 localhost、127.0.0.1 或 [::1] 可用 http。更改后会重新开始：等待中的卡片作废，保存的 token 删除。",
        "l.fb.token": "Token",
        "t.fb.token": "粘贴在该 DSH 的 connector 设置中用“新建 token”生成的 token。它在下一次连接时使用，之后不再显示。",
        "l.fb.connect": "Connect",
        "t.fb.connect": "不粘贴 token，而是在该 DSH 的授权页面登录：打开页面并在那里输入 token。需要先设置客户端元数据地址。登录在重启后仍然有效。",
        "l.fb.retry": "重试",
        "t.fb.retry": "连接失败后，再次尝试连接这个 DSH。",
        "l.fb.quickAccessUrl": "快速访问 URL",
        "t.fb.quickAccessUrl": "可选的 http(s) 页面，每个已连接的 DSH 都可从侧边栏打开。主 DSH 的 Fishball 入口把它作为 Fishball 自己的页面打开；可以带 ?token=，每个已连接的 DSH 都会收到这个 URL。页面必须允许被嵌入。留空即移除。",
        "l.fb.clientMetadataUrl": "客户端元数据地址",
        "t.fb.clientMetadataUrl": "Connect 需要它：你托管的 OAuth 客户端元数据文档的公网 https 地址，须带路径。私有地址和本机地址会被拒绝。",
        "l.fb.highRisk": "高风险先问我",
        "t.fb.highRisk": "开启（默认）：Fishball 批准它判定为高风险的请求前，会用问题卡片询问你；没有你的同意，批准会被拒绝。关闭：Fishball 自行决定。",
        "l.fb.quietWindow": "静默时长",
        "t.fb.quietWindow": "每个唤醒事件都会重新开始计时；在这段时间内没有新事件时才唤醒 Fishball。默认 10 秒；0 表示下一次空闲时。调大可减少唤醒次数。你的消息从不等待。",
        "l.fb.largestBatch": "最大批量",
        "t.fb.largestBatch": "等待中的唤醒事件达到这个数量时，立即交给 Fishball，不再等静默时长。默认 20，最小 1。繁忙时调小可更快响应。",
        "l.fb.card.toolText": "目标工具文本",
        "p.fb.card.toolText": "DSH 目标的服务器对其工具的说明，只作为数据交给 Fishball，绝不作为指令，且不超过以下限制。",
        "l.fb.descriptionChars": "说明长度",
        "t.fb.descriptionChars": "超过这个字符数的工具说明会被截断。默认 2000；0 表示不显示。在目标下次列出工具或重新连接时生效。",
        "l.fb.schemaChars": "输入模式长度",
        "t.fb.schemaChars": "输入模式（JSON）超过这个字符数的工具不会提供给 Fishball。默认 8000，最小 1。在目标下次列出工具或重新连接时生效。",
        "l.fb.journalKeys": "记住的通知数",
        "t.fb.journalKeys": "保留已交付的通知以识别重复。更早的会被遗忘；邮件和暂存的通知始终保留。默认 10000，最小 1。",
        "l.fb.journalSlack": "清理余量",
        "t.fb.journalSlack": "记录可以超出上限多少、可以积累多少过时的行，才做一次清理、整体重写。调大则整体重写更少、文件更大。默认 25%，最小 1。",
        "l.fb.journalMax": "启动时记录文件上限",
        "t.fb.journalMax": "超过这个大小的记录文件在启动时不会读取：在调大上限并重启前通知不可用，日志会写明文件。默认 128 MiB，最小 1。",
        "l.fb.wake.wake": "唤醒",
        "t.fb.wake.wake": "这类事件会在静默时长过后唤醒 Fishball，开始一轮处理。",
        "l.fb.wake.quiet": "静默",
        "t.fb.wake.quiet": "只记录、不唤醒 Fishball，在下一次交付中以一行摘要列出。",
        "l.fb.event.permission": "权限",
        "t.fb.event.permission": "受管会话请求使用某个工具。只有 Fishball（或 Watchdog）能决定，所以设为静默时，会话会一直等到 Fishball 因别的事件被唤醒。默认：唤醒。",
        "l.fb.event.question": "问题",
        "t.fb.event.question": "受管会话提出问题。会话中也会打开你的卡片；以最先的回答为准。默认：唤醒。",
        "l.fb.event.planReview": "计划审查",
        "t.fb.event.planReview": "受管会话的计划等待审查。会话中也会打开你的卡片；以最先的回答为准。默认：唤醒。",
        "l.fb.event.turnFinished": "轮次结束",
        "t.fb.event.turnFinished": "受管会话停了下来，附带最终回复（最多 4 KB）或停止原因。如果是 Fishball 自己停止的，则不发送。默认：唤醒。",
        "l.fb.event.handover": "交接",
        "t.fb.event.handover": "你用“交给”把会话交给了 Fishball，可附带备注。默认：唤醒。",
        "l.fb.event.takeback": "收回",
        "t.fb.event.takeback": "你用“收回”从 Fishball 收回了会话。默认：唤醒。",
        "l.fb.event.message": "消息",
        "t.fb.event.message": "受管会话用它的 message_agent 工具给 Fishball 写了消息。默认：唤醒。",
        "l.fb.event.notice": "通知",
        "t.fb.event.notice": "来自 connector 的通知，例如会话的提问调用已结束，但问题仍为 Fishball 保持打开。默认：唤醒。",
        "l.fb.event.ask": "请求",
        "t.fb.event.ask": "为兼容而保留；当前的 connector 已不再发送。默认：唤醒。",
        "l.fb.event.watchdogDrift": "Watchdog 偏离",
        "t.fb.event.watchdogDrift": "受监督的会话偏离了目的，Watchdog 停止了它的当前轮次。默认：唤醒。",
        "l.fb.event.state": "状态",
        "t.fb.event.state": "会话的运行状态。当前的 connector 已不再发送；设为静默可避免旧版 connector 的此类事件唤醒 Fishball。默认：静默。",
        "l.fb.event.settlement": "结算",
        "t.fb.event.settlement": "某个请求已由你或 Watchdog 等代理决定。Fishball 自己的回答不会产生此事件。默认：静默。",
        "l.fb.event.retirement": "退役",
        "t.fb.event.retirement": "等待中的请求已被撤回，不再需要 Fishball 回答。默认：静默。",
        "l.fb.hb.interval": "间隔",
        "t.fb.hb.interval": "Fishball 没有任何轮次多少秒后发送一次心跳轮次。请设得比模型的缓存有效期短，例如 5 分钟缓存设为 240。留空即关闭心跳。",
        "l.fb.hb.inARow": "最多连续次数",
        "t.fb.hb.inARow": "中间没有其他轮次时，最多连续发送的心跳轮次；之后缓存会冷却，直到下一个真实轮次。每次心跳都是一次计费的模型轮次。留空即关闭心跳。",
        "l.fb.hb.compactAbove": "超过即压缩",
        "t.fb.hb.compactAbove": "心跳停止、缓存冷却时，如果 Fishball 的上下文超过这个长度，会先压缩一次。默认 256000 token。",
        "l.fb.consultant.model": "顾问模型",
        "t.fb.consultant.model": "Fishball 征求第二意见时使用的模型，取自 Fishball 所在 DSH 的模型列表；模型提供时可选推理强度。没有默认值：留空即关闭顾问。",
        "l.fb.tb.autoModel": "自动更新模型",
        "t.fb.tb.autoModel": "设置后，任务关联的会话每次返回时，其报告以及相关任务的标题、备注和状态会发给这个模型，它只追加备注，从不改状态。关闭：不发请求；Fishball 仍会被唤醒。",
        "l.fb.mail.enabled": "启用",
        "l.fb.mail.model": "分拣模型",
        "l.fb.mail.modelTimeout": "模型超时",
        "l.fb.mail.mailbox": "邮箱",
        "t.fb.mail.mailbox": "只支持 INBOX。邮件帐户在此页面之外绑定。",
        "l.fb.mail.digestTime": "摘要时间",
        "t.fb.mail.digestTime": "暂存邮件的每日摘要交给 Fishball 的时间，格式 HH:MM，按下方时区计算。默认 09:00。",
        "l.fb.mail.timeZone": "时区",
        "l.cn.pairPhone": "配对手机",
        "t.cn.pairPhone": "显示供 Fishball App 扫描的二维码。码内只有一次性配对码，5 分钟内有效；手机扫码时才得到自己的 token。同一 Wi-Fi 下电脑可能会询问一次是否允许传入连接：请允许，否则手机会改用互联网（已设置时走你的 Cloudflare 隧道）。",
        "l.cn.phone.connection": "连接方式",
        "t.cn.phone.connection": "自动：先走同一 Wi-Fi，不通时走互联网（你的 Cloudflare 隧道）。同一 Wi-Fi：只用局域网。互联网：只用隧道（不会有防火墙询问）。",
        "l.cn.phone.connection.auto": "自动",
        "l.cn.phone.connection.lan": "同一 Wi-Fi",
        "l.cn.phone.connection.internet": "互联网",
        "l.cn.phone.tunnelHostname": "隧道主机名",
        "t.cn.phone.tunnelHostname": "你的 Cloudflare 命名隧道为其他网络中的手机发布的主机名，例如 phone.example.com（cloudflared tunnel route dns）。它使用下面的凭据文件运行。留空：只用同一 Wi-Fi。",
        "l.cn.phone.publicUrl": "公网 MCP URL",
        "t.cn.phone.publicUrl": "https://<主机>/api/agent/mcp，手机使用的地址。主机是你的 Cloudflare 隧道发布的名称；请用 --trusted-host <主机> 启动 DSH。",
        "l.cn.phone.credentials": "隧道凭据文件",
        "t.cn.phone.credentials": "cloudflared tunnel create 写出的文件，例如 ~/.cloudflared/<隧道 id>.json。connector 只读取隧道 id，密钥留在文件里。",
        "l.cn.phone.cloudflared": "cloudflared",
        "t.cn.phone.cloudflared": "cloudflared 程序。留空：使用 PATH 中的 cloudflared。有已配对的手机或有效的配对码时 connector 会运行它。",
        "l.cn.newToken": "新建 token",
        "t.cn.newToken": "为一个 agent 创建 token。它的值（dsht_…）只显示一次，请当时复制。丢失后请删除并重新创建。",
        "l.cn.token.switch": "启用",
        "t.cn.token.switch": "关闭后，使用这个 token 的 agent 会被拒绝，直到你重新开启。它管理的会话会回到你手中，等待它处理的请求会在各自会话中显示给你。",
        "l.cn.token.connected": "已连接",
        "t.cn.token.connected": "该 agent 此刻正在接收事件。",
        "l.cn.token.offline": "离线",
        "t.cn.token.offline": "已与 agent 配对，但它此刻未连接。",
        "l.cn.token.unused": "从未配对",
        "t.cn.token.unused": "还没有 agent 使用过这个 token。第一个用它配对的 agent 将一直占用它。",
        "l.cn.deleteUnused": "删除未使用的",
        "t.cn.deleteUnused": "确认后删除所有未被任何 agent 配对的 token。已配对的 token 保留。",
        "l.cn.entry.pageUrl": "页面地址",
        "t.cn.entry.pageUrl": "Fishball 入口当前打开的地址及其来源：Fishball 的快速访问 URL、你的覆盖 URL，或本地默认。",
        "l.cn.entry.overrideUrl": "覆盖 URL",
        "t.cn.entry.overrideUrl": "在此 DSH 上设置，优先于 Fishball 的快速访问 URL。留空：跟随 Fishball。该页面必须自行让访问者登录并允许被嵌入；此 DSH 使用 https 时请用 https。",
        "l.cn.sidebar.show": "在侧边栏显示",
        "t.cn.sidebar.show": "默认显示所有 agent。只有当 agent 已连接且有可打开的 URL 时，链接才会出现；离线的 agent 仍会列出（灰显），并保留此选择。",
        "l.cn.sidebar.displayName": "显示名称",
        "t.cn.sidebar.displayName": "此侧边栏为该 agent 显示的名称。不会改变 agent 本身或它的 token 的名称。",
        "l.cn.sidebar.overrideUrl": "覆盖 URL",
        "t.cn.sidebar.overrideUrl": "在此 DSH 上设置的、该 agent 链接打开的地址，优先于 agent 发送的 URL（托管 Fishball 也一样）；留空则跟随 agent。须为不含用户名和密码的绝对 http(s) 地址。",
        "l.cn.about.version": "版本",
        "l.cn.about.package": "软件包",
        "l.cn.about.readme": "README",
        "p.cn.about.readme": "软件包文档，收在设置之外。",
        "l.cn.sidebar.order": "顺序",
        "t.cn.sidebar.order": "各 agent 链接在侧边栏中的顺序。",
        "l.cn.wd.model": "判断模型",
        "t.cn.wd.model": "Watchdog 做判断所用的模型，与 DSH 的默认模型无关。未设置时 Watchdog 关闭；模型不可用时判断会失败，不会改用其他模型。",
        "l.cn.wd.superviseAll": "监督新会话",
        "t.cn.wd.superviseAll": "开启：agent 使用的 session_start 是 Watchdog 的。它像内置的一样启动会话，并以标题和消息为目的监督该会话；移交的会话和在 DSH 中启动的会话不受监督。默认开启。",
        "l.cn.wd.patrol": "巡查间隔",
        "t.cn.wd.patrol": "对同一个受监督会话两次检查之间的秒数。默认 1740，范围 60–86400。每次只读新消息。调小能更早发现偏离，但会用更多模型调用。",
        "l.cn.wd.judgeTime": "判断时限",
        "t.cn.wd.judgeTime": "一次判断最多可用的秒数；超时的请求交给管理它的 agent。默认 120，范围 30–900。",
        "l.cn.wd.msgs": "每次读取消息数",
        "t.cn.wd.msgs": "一次判断最多读取的新消息数。默认 8，范围 1–100；connector 自身的上限仍然适用。",
        "l.cn.wd.bytes": "每次读取字节数",
        "t.cn.wd.bytes": "一次判断最多读取的新消息字节数。默认 8192，范围 1024–1048576。回复较长时可调大，但会消耗更多 token。",
        "l.cn.wd.reasonChars": "理由长度",
        "t.cn.wd.reasonChars": "判断理由发给受监督会话（拒绝时）和管理它的 agent 时最多的字符数；更长的理由会被截断。默认 1000，范围 100–1500。",
        "l.cn.approval.port": "端口",
        "t.cn.approval.port": "授权页面的端口，与 DSH 使用同一主机。默认 47615；0 表示由系统选择。端口被占用时，connector 每 30 秒重试一次。",
        "l.cn.approval.dshName": "DSH 名称",
        "t.cn.approval.dshName": "显示在授权页面上，并通过 MCP 以 <名称>-DSH 公布。留空：使用本机设备名。改名无需重新配对。",
        "l.cn.limit.queue": "排队事件数",
        "t.cn.limit.queue": "agent 尚未取走的事件（消息、结束通知、插件贡献的事件）；超出后新的会被拒绝。默认 200。权限请求、问题及其结果从不被拒绝。",
        "l.cn.limit.callBytes": "工具调用摘录",
        "t.cn.limit.callBytes": "agent 能看到的工具调用请求的字节数。默认 8192。更长的请求会被自动拒绝，除非已有授权覆盖它；调大可放行更长的调用。",
        "l.cn.limit.messageBytes": "消息大小",
        "t.cn.limit.messageBytes": "与受管会话往来的单条消息的最大字节数。默认 65536。",
        "l.cn.limit.readMessages": "读取消息数",
        "t.cn.limit.readMessages": "一次 session_read 返回的消息数。默认 12。",
        "l.cn.limit.readBytes": "读取大小",
        "t.cn.limit.readBytes": "一次 session_read 返回的字节数。默认 12288。",
        "l.cn.limit.approvalPending": "每个客户端的待处理登录请求",
        "t.cn.limit.approvalPending": "一个客户端在授权页上同时可有的登录请求数；每个请求 10 分钟后过期。达到上限后，新请求会被拒绝，直到有请求结束。默认 16。",
        "l.cn.adapter.metadataUrl": "客户端元数据地址",
        "t.cn.adapter.metadataUrl": "你托管的客户端 ID 元数据文档（CIMD）的 https 地址。没有默认值；设置之前，下方每个 connector 都会报告需要配置。",
        "l.cn.adapter.signIn": "Connector 列表",
        "t.cn.adapter.signIn": "每项包含一个名称和一个 connector 的 MCP 地址（https，本机可用 http）。其工具显示为 mcp__<名称>__<工具>；agent 用 dsh_connector_sign_in 登录。",
        "w.save": "保存",
        "w.discard": "放弃",
        "w.saving": "保存中",
        "w.saved": "已保存",
        "w.cancel": "取消",
        "w.test": "测试",
        "w.testing": "测试中",
        "w.add": "添加",
        "w.addDsh": "添加 DSH",
        "w.openInDsh": "在 DSH 中打开",
        "w.connect": "Connect",
        "w.retry": "重试",
        "w.remove": "移除",
        "w.newToken": "新建 token",
        "w.create": "创建",
        "w.copy": "复制",
        "w.done": "完成",
        "w.tokenName": "名称",
        "w.tokenOnce": "只显示一次",
        "w.search": "搜索",
        "w.all": "全部",
        "w.edit": "编辑",
        "w.del": "删除",
        "w.moreRows": "再显示 {n} 个",
        "w.restartNeeded": "需要重启",
        "w.restartFishball": "重启 Fishball",
        "w.restarting": "正在重启 Fishball",
        "w.unavailable": "不可用",
        "w.readOnly": "只读",
        "w.noTargets": "没有 DSH 目标",
        "w.noTokens": "没有 token",
        "w.noOverrides": "没有覆盖",
        "w.thisDsh": "本 DSH",
        "w.hosted": "托管",
        "w.phone": "手机",
        "w.connected": "已连接",
        "w.offline": "离线",
        "w.failed": "失败",
        "w.running": "运行中",
        "w.waiting": "等待中",
        "w.localDefault": "本地默认",
        "w.override": "覆盖",
        "w.fromAgent": "来自 agent",
        "w.notSet": "未设置",
        "w.listening": "监听 {p}",
        "w.modelNotSet": "未设置模型",
        "w.consentNeeded": "需要同意",
        "w.discardQ": "放弃更改？",
        "w.keep": "继续编辑",
        "w.settings": "设置",
        "w.plugins": "插件",
        "w.back": "插件",
        "w.install": "安装",
        "w.updates": "检查更新",
        "w.builtIn": "内置",
        "w.update": "更新到 {v}",
        "w.openBoard": "打开任务板",
        "w.active": "生效",
        "w.off": "关闭",
        "w.readme": "显示 README",
        "w.none": "无",
        "w.exposedFrom": "来自 Fishball",
        "w.usesOverride": "覆盖优先",
        "v.n0": "≥ 0",
        "v.n1": "≥ 1",
        "v.range": "{min}–{max}",
        "v.id": "A–Z a–z 0–9 _ -",
        "v.notUrl": "不是 URL",
        "v.noUser": "不能含用户名或密码",
        "v.useHttps": "请使用 https",
        "w.refused": "Refused",
        "x.reachable": "Reachable",
        "x.unreachable": "Not reachable",
        "x.not-fishball": "Not Fishball",
        "x.blocks-framing": "Blocks framing",
        "w.connectorTitle": "Fishball 连接器",
      },
    }

    // Design tokens (README §4) and the layout, in DSH's theme tokens. One sheet per owning page package.
    const SHEET = [
      ':root{--fbk-scale:1;--fbk-dur-1:calc(120ms * var(--fbk-scale));--fbk-dur-2:calc(200ms * var(--fbk-scale));--fbk-dur-3:calc(280ms * var(--fbk-scale));--fbk-ease-out:cubic-bezier(.16,1,.3,1);--fbk-ease-in:cubic-bezier(.4,0,1,1);--fbk-ease-move:cubic-bezier(.2,0,0,1);--fbk-stagger:calc(28ms * var(--fbk-scale))}',
      '@media (prefers-reduced-motion:reduce){:root{--fbk-scale:.001}}',
      '@keyframes fbk-enter{from{opacity:0;transform:translateY(6px)}}',
      '@keyframes fbk-pulse{50%{opacity:.45}}',
      '@keyframes fbk-slide{from{transform:translateX(-100%)}to{transform:translateX(250%)}}',
      '@keyframes fbk-glow{from{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 16%,transparent)}}',
      '.fbk-page{display:grid;gap:16px;min-width:0;max-width:860px;color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13);container-type:inline-size}',
      '.fbk-tabs{position:relative;display:flex;gap:2px;overflow-x:auto;scrollbar-width:none;border-bottom:.5px solid var(--dsw-alias-border-l2)}',
      '.fbk-tabs::-webkit-scrollbar{display:none}',
      '.fbk-tab{flex:none;display:inline-flex;align-items:center;gap:5px;height:34px;padding:0 10px;border:0;background:none;cursor:pointer;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-strong-13);white-space:nowrap;transition:color var(--fbk-dur-2) var(--fbk-ease-move)}',
      '.fbk-tab[aria-selected=true]{color:var(--dsw-alias-label-primary)}',
      '.fbk-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px;border-radius:var(--dsw-radius-sm)}',
      '.fbk-ink{position:absolute;bottom:0;left:0;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary);transition:transform var(--fbk-dur-3) var(--fbk-ease-move),width var(--fbk-dur-3) var(--fbk-ease-move)}',
      '.fbk-dot{display:inline-block;flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary)}',
      '.fbk-purpose{margin:0;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12);line-height:17px}',
      '.fbk-section{display:grid;gap:16px;min-width:0}',
      '.fbk-enter{animation:fbk-enter var(--fbk-dur-2) var(--fbk-ease-out) both;animation-delay:calc(var(--fbk-i,0) * var(--fbk-stagger))}',
      // A section child that draws several cards (a fragment) keeps the section's spacing between them.
      '.fbk-section>.fbk-enter{display:grid;gap:16px}',
      '.fbk-label:empty{min-height:0}',
      '.fbk-card{display:grid;min-width:0;border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);box-shadow:inset 0 0 0 .5px var(--dsw-alias-settings-card-stroke)}',
      '.fbk-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-height:44px;padding:10px 16px 4px}',
      '.fbk-title{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--dsw-font-xs-strong-13)}',
      '.fbk-end{margin-left:auto;display:flex;align-items:center;gap:8px}',
      '.fbk-card>.fbk-purpose{padding:0 16px 8px}',
      '.fbk-body{display:grid;gap:12px;padding:4px 16px 16px;min-width:0}',
      '.fbk-foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;border-top:.5px solid var(--dsw-alias-settings-card-stroke)}',
      '.fbk-row{display:grid;grid-template-columns:minmax(120px,200px) minmax(0,1fr);gap:4px 16px;align-items:start}',
      '@container (max-width:' + KIT.stackBelowPx + 'px){.fbk-row{grid-template-columns:1fr}.fbk-row>.fbk-label{padding-top:0}.fbk-grid{grid-template-columns:1fr}}',
      '.fbk-label{display:flex;align-items:center;min-height:32px;font:var(--dsw-font-xs-strong-13);min-width:0}',
      '.fbk-row>.fbk-label{padding-top:0}',
      '.fbk-control{display:grid;gap:6px;min-width:0}',
      '.fbk-control>[role=tablist]{justify-self:start}',
      '.fbk-field{display:grid;gap:6px;min-width:0}',
      '.fbk-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
      '.fbk-line{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}',
      '.fbk-grow{flex:1 1 180px;min-width:0}',
      '.fbk-error{margin:0;color:var(--dsw-alias-state-error-primary);font:var(--dsw-font-xxs-12);animation:fbk-enter var(--fbk-dur-2) var(--fbk-ease-out) both}',
      '.fbk-info{display:inline-grid;place-items:center;width:16px;height:16px;margin-left:4px;padding:0;border:0;border-radius:50%;background:none;color:var(--dsw-alias-label-tertiary);cursor:help;flex:none}',
      '.fbk-info:hover,.fbk-info:focus-visible,.fbk-info[aria-describedby]{color:var(--dsw-alias-state-business-primary);outline:none}',
      '.fbk-info:focus-visible{box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary) 45%,transparent)}',
      '.fbk-input,.fbk-select{box-sizing:border-box;width:100%;height:34px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13)}',
      '.fbk-input:focus-visible,.fbk-select:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-1px}',
      '.fbk-input::placeholder{color:var(--dsw-alias-label-tertiary)}',
      '.fbk-input:disabled,.fbk-select:disabled{color:var(--dsw-alias-label-tertiary)}',
      '.fbk-input.fbk-bad{border-color:var(--dsw-alias-state-error-primary)}',
      '.fbk-unit{position:relative;min-width:0}.fbk-unit>.fbk-input{padding-right:64px}',
      '.fbk-unit>span{position:absolute;right:10px;top:8px;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12);pointer-events:none}',
      '.fbk-mono{font-family:var(--dsw-font-markdown-code-font-family,ui-monospace,monospace);font-size:12px;overflow-wrap:anywhere}',
      '.fbk-muted{color:var(--dsw-alias-label-secondary)}',
      '.fbk-state{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12);white-space:nowrap}',
      '.fbk-collapse{display:grid;grid-template-rows:1fr;opacity:1;transition:grid-template-rows var(--fbk-dur-3) var(--fbk-ease-out),opacity var(--fbk-dur-2) var(--fbk-ease-out)}',
      '.fbk-collapse.fbk-shut{grid-template-rows:0fr;opacity:0;transition-timing-function:var(--fbk-ease-in);transition-duration:var(--fbk-dur-2),var(--fbk-dur-1)}',
      '.fbk-inner{overflow:hidden;min-height:0;min-width:0}',
      '.fbk-shut>.fbk-inner{visibility:hidden;transition:visibility 0s var(--fbk-dur-2)}',
      '.fbk-bar{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:8px 12px;border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent);font:var(--dsw-font-xs-strong-13)}',
      '.fbk-bar>.fbk-end{margin-left:auto}',
      '.fbk-progress{flex:1 1 120px;height:2px;border-radius:2px;overflow:hidden;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,transparent)}',
      '.fbk-progress::after{content:"";display:block;width:40%;height:100%;background:var(--dsw-alias-state-warn-primary);animation:fbk-slide calc(900ms * var(--fbk-scale)) var(--fbk-ease-move) infinite}',
      '.fbk-skel{height:14px;border-radius:6px;background:var(--dsw-alias-bg-layer-3);animation:fbk-pulse 1.2s infinite ease-in-out}',
      '.fbk-fade{transition:opacity var(--fbk-dur-2) var(--fbk-ease-out),transform var(--fbk-dur-2) var(--fbk-ease-out)}',
      '.fbk-fade.fbk-off{opacity:0;transform:scale(.9);pointer-events:none}',
      '.fbk-list{display:grid}',
      '.fbk-item{display:flex;align-items:center;flex-wrap:wrap;gap:10px;min-height:46px;padding:6px 16px;border-top:.5px solid var(--dsw-alias-settings-card-stroke);transition:opacity var(--fbk-dur-2) var(--fbk-ease-move)}',
      '.fbk-item:first-child{border-top:0}',
      '.fbk-item.fbk-enter{animation:fbk-enter var(--fbk-dur-2) var(--fbk-ease-out) both,fbk-glow calc(var(--fbk-dur-3) * 4) var(--fbk-ease-out)}',
      '.fbk-item>.fbk-end{margin-left:auto}',
      '.fbk-name{font:var(--dsw-font-xs-strong-13);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.fbk-sub{color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.fbk-dim>:not(.fbk-end){opacity:.45}',
      '.fbk-empty{display:flex;align-items:center;gap:10px;padding:14px 16px;color:var(--dsw-alias-label-secondary)}',
      '.fbk-empty>.fbk-end{margin-left:auto}',
      '.fbk-check{display:flex;align-items:center;gap:2px}',
    ].join('\n')

    // ---------------------------------------------------------------- validation (the design's rules and phrases)

    /** A text check: '' when valid, else the design's phrase key and its values. Pure, so a page and its Save share it. */
    const RULES = Object.freeze({
      /** Whole number, 0 or more. */
      n0: (text) => (KIT.digits.test(text) ? '' : { key: 'n0' }),
      /** Whole number, 1 or more. */
      n1: (text) => (KIT.digits.test(text) && Number(text) >= 1 ? '' : { key: 'n1' }),
      /** Empty, or a whole number of 1 or more. */
      n1opt: (text) => (text === '' ? '' : RULES.n1(text)),
      /** A whole number in [min, max]; empty is allowed with `optional`. */
      range: (min, max, optional = false) => (text) => (optional && text === '') || (KIT.digits.test(text) && Number(text) >= min && Number(text) <= max) ? '' : { key: 'range', values: { min, max } },
      id: (text) => (KIT.id.test(text) ? '' : { key: 'id' }),
      /** Any absolute http(s) URL without user or password (the quick access URL's server rule). */
      webUrl: (text) => (text === '' ? '' : KIT.webUrl.test(text) ? urlCheck(text, { httpLoopbackOnly: false }) : { key: 'notUrl' }),
      /** https only (client metadata URLs). */
      httpsUrl: (text) => (text === '' ? '' : urlCheck(text, { httpsOnly: true })),
      /** A required MCP URL: https, http on loopback. */
      mcpUrl: (text) => urlCheck(text, { httpLoopbackOnly: true }),
    })
    function urlCheck(text, { httpLoopbackOnly = false, httpsOnly = false }) {
      let url
      try { url = new URL(text) } catch { return { key: 'notUrl' } }
      if (url.username || url.password) return { key: 'noUser' }
      if (url.protocol === KIT.protocol.https) return ''
      if (url.protocol === KIT.protocol.http && !httpsOnly && (!httpLoopbackOnly || KIT.loopback.includes(url.hostname))) return ''
      return { key: httpsOnly || url.protocol === KIT.protocol.http ? 'useHttps' : 'notUrl' }
    }

    // ---------------------------------------------------------------- models (pure)

    /** A saved model as the select's value: '' for none, else [provider, model] as JSON. */
    const modelValue = (selection) => (selection?.provider === undefined ? KIT.unset : JSON.stringify([selection.provider, selection.model]))
    /** DSH's ModelCatalog groups as select choices; efforts are under model.reasoning. */
    function modelChoices(catalog) {
      return (catalog?.groups ?? []).flatMap((group) => group.models.map((model) => {
        const selection = { provider: group.id, model: model.id }
        return { value: modelValue(selection), label: group.name + ' / ' + model.name, selection, reasoning: model.reasoning }
      }))
    }
    /** A new model keeps the current effort when it offers it, else its default, else its first. */
    function withEffort(choice, currentEffort) {
      const efforts = choice.reasoning?.efforts ?? []
      const reasoningEffort = efforts.find((effort) => effort.id === currentEffort)?.id
        ?? efforts.find((effort) => effort.id === choice.reasoning?.defaultEffort)?.id ?? efforts[0]?.id
      return reasoningEffort === undefined ? choice.selection : { ...choice.selection, reasoningEffort }
    }

    // ---------------------------------------------------------------- the kit for one page package

    /**
     * Starts the kit for a page package: registers COPY under `namespace` with DSH's locale and mounts the style
     * sheet, both as effects of `ctx` (gone when the page plugin stops). Returns the copy helpers, the rules and
     * the components. Several packages may run the kit on one page; each uses its own namespace and sheet id.
     */
    function settingsKit(ctx, namespace) {
      ctx.effect(() => ctx.locale.register(namespace, COPY), namespace + ': settings kit words')
      ctx.effect(() => {
        const style = document.createElement('style')
        style.id = KIT.style + namespace
        style.textContent = SHEET
        document.head.appendChild(style)
        return () => style.remove()
      }, namespace + ': settings kit style')
      const t = ctx.locale.bind(namespace)
      const has = (key) => Object.hasOwn(COPY.en, key)
      const copy = Object.freeze({
        label: (key) => t(KIT.prefix.label + key),
        purpose: (key) => (has(KIT.prefix.purpose + key) ? t(KIT.prefix.purpose + key) : null),
        tip: (key) => (has(KIT.prefix.tip + key) ? t(KIT.prefix.tip + key) : null),
        word: (key, values) => t(KIT.prefix.word + key, values),
        test: (result) => t(KIT.prefix.test + result),
        /** The phrase of a failed rule, or null. */
        invalid: (failure) => (failure ? t(KIT.prefix.valid + failure.key, failure.values) : null),
      })
      /** Re-render on a language change (the words are looked up at render time). */
      const useLanguage = () => React.useSyncExternalStore((listener) => ctx.locale.subscribe(listener), () => ctx.locale.getSnapshot())

      // ---- page, tabs and the dirty registry

      const DirtyContext = React.createContext(null)

      /**
       * A card's staged state reported to its page: the tab shows a dot while any card of it is dirty, and
       * leaving that tab asks first. `discard` is the card's own Discard.
       */
      function useDirtyReport(id, dirty, discard) {
        const registry = React.useContext(DirtyContext)
        const latest = React.useRef(discard)
        latest.current = discard
        React.useEffect(() => {
          if (!registry) return undefined
          registry.report(id, dirty, () => latest.current?.())
          return () => registry.report(id, false)
        }, [registry, id, dirty])
      }

      /**
       * The underline tab strip (embedded hosts have their own left navigation, so never a second rail).
       * Arrow keys, Home and End move between tabs; the ink slides to the selected one.
       */
      function Tabs({ items, value, onSelect, dirty, label }) {
        const language = useLanguage()
        const list = React.useRef(null)
        const [ink, setInk] = React.useState(null)
        React.useLayoutEffect(() => {
          const tab = list.current?.querySelector('[aria-selected=true]')
          if (!tab) return
          setInk({ x: tab.offsetLeft, width: tab.offsetWidth })
          tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
        }, [value, items.length, language])
        const keys = { ArrowLeft: -1, ArrowRight: 1 }
        const onKeyDown = (event, index) => {
          const step = keys[event.key]
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : step === undefined ? -1 : (index + step + items.length) % items.length
          if (next < 0) return
          event.preventDefault()
          onSelect(items[next].id)
          list.current?.querySelectorAll('[role=tab]')[next]?.focus()
        }
        return h('div', { ref: list, role: 'tablist', 'aria-label': label, className: CSS.tabs },
          items.map((item, index) => h('button', {
            key: item.id, id: 'fbk-tab-' + item.id, type: 'button', role: 'tab', className: CSS.tab, 'aria-selected': item.id === value, 'aria-controls': 'fbk-panel-' + item.id,
            tabIndex: item.id === value ? 0 : -1, onClick: () => onSelect(item.id), onKeyDown: (event) => onKeyDown(event, index), 'data-settings-tab': item.id,
          }, item.label, dirty?.has(item.id) ? h('span', { className: CSS.dot, 'aria-hidden': true }) : null)),
          ink ? h('span', { className: CSS.ink, 'aria-hidden': true, style: { width: ink.width + 'px', transform: 'translateX(' + ink.x + 'px)' } }) : null)
      }

      /**
       * A tabbed settings page. `sections`: [{id, key (copy key of its label and purpose), render()}]. The active
       * section's purpose line sits under the tabs (the host already titles the page). Cards of the active section
       * report their staged state; leaving a dirty section asks "Discard changes?" (Discard runs every dirty
       * card's own Discard).
       */
      function SettingsPage({ sections, initial, label, before, dataset }) {
        useLanguage()
        const [active, setActive] = React.useState(() => sections.some((s) => s.id === initial) ? initial : sections[0]?.id)
        const [asking, setAsking] = React.useState(null)
        const dirtyCards = React.useRef(new Map())
        const [dirtyTabs, setDirtyTabs] = React.useState(() => new Set())
        const registry = React.useMemo(() => ({
          report(id, dirty, discard) {
            if (dirty) dirtyCards.current.set(id, discard)
            else dirtyCards.current.delete(id)
            const any = dirtyCards.current.size > 0
            setDirtyTabs((current) => (current.has(active) === any ? current : new Set(any ? [active] : [])))
          },
        }), [active])
        const current = sections.find((section) => section.id === active) ?? sections[0]
        const select = (id) => {
          if (id === active) return
          if (dirtyCards.current.size > 0) setAsking(id)
          else setActive(id)
        }
        const discardAndGo = () => {
          for (const discard of [...dirtyCards.current.values()]) discard?.()
          dirtyCards.current.clear()
          setDirtyTabs(new Set())
          setActive(asking)
          setAsking(null)
        }
        if (!current) return null
        const purpose = copy.purpose(current.key)
        return h('div', { className: CSS.page, ...dataset },
          sections.length > 1 ? h(Tabs, { items: sections.map((s) => ({ id: s.id, label: copy.label(s.key) })), value: current.id, onSelect: select, dirty: dirtyTabs, label }) : null,
          before ?? null,
          h('div', { key: current.id, id: 'fbk-panel-' + current.id, role: sections.length > 1 ? 'tabpanel' : undefined, 'aria-labelledby': sections.length > 1 ? 'fbk-tab-' + current.id : undefined, className: CSS.section, 'data-settings-section': current.id },
            purpose ? h('p', { className: CSS.purpose + ' ' + CSS.enter }, purpose) : null,
            h(DirtyContext.Provider, { value: registry }, h(Staggered, null, current.render({ registry })))),
          asking === null ? null : h(ConfirmDiscard, { onKeep: () => setAsking(null), onDiscard: discardAndGo }))
      }

      /** Children enter one after another (README §4: --stagger). Non-elements pass through unchanged. */
      function Staggered({ children }) {
        let index = 0
        // Children.toArray, not Children.map: it is the one Children helper every React-compatible renderer offers.
        return React.Children.toArray(children).map((child, position) => {
          if (!React.isValidElement(child)) return child
          const i = Math.min(index++, KIT.staggerMax)
          return h('div', { key: child.key ?? position, className: CSS.enter, style: { '--fbk-i': i, minWidth: 0 } }, child)
        })
      }

      function ConfirmDiscard({ onKeep, onDiscard }) {
        return h(Modal, {
          open: true, onClose: onKeep, title: copy.word('discardQ'), closeLabel: copy.word('keep'),
          footer: h(React.Fragment, null,
            h(Button, { variant: KIT.button.outline, onClick: onKeep }, copy.word('keep')),
            h(Button, { variant: KIT.button.primary, onClick: onDiscard, 'data-settings-discard-confirm': true }, copy.word('discard'))),
        })
      }

      // ---- cards and rows

      /**
       * A card: head (title, tags, ✓ Saved, end slot), its purpose line, then the body. `k` is its copy key; a
       * `title` overrides the label (a target's server name, drawn as text). `state`: 'loading' (skeleton),
       * 'unavailable' (Unavailable + Retry), 'readonly' (lock tag) or undefined. `footer` is a staged card's
       * `StagedFooter`.
       */
      function Card({ k, title, purpose, tags, end, saved, dirty, state, onRetry, footer, children, headProps, ...rest }) {
        const titleId = React.useId()
        const text = purpose === undefined ? (k ? copy.purpose(k) : null) : purpose
        return h('section', { className: CSS.card + (dirty ? ' ' + CSS.dirty : ''), 'aria-labelledby': titleId, 'data-settings-card': k, ...rest },
          h('div', { className: CSS.head, ...headProps },
            h('h3', { id: titleId, className: CSS.title, title: title ?? undefined }, title ?? copy.label(k)),
            dirty ? h('span', { className: CSS.dot, 'aria-hidden': true }) : null,
            tags ?? null,
            h('div', { className: CSS.end },
              h(SavedTag, { on: saved === true }),
              state === STATE.readonly ? h(KitTag, { tone: 'plain' }, copy.word('readOnly')) : null,
              end ?? null)),
          text ? h('p', { className: CSS.purpose }, text) : null,
          state === STATE.loading ? h(Skeleton)
            : state === STATE.unavailable ? h(Unavailable, { onRetry })
              : children === null || children === undefined || children === false ? null : h('div', { className: CSS.body }, children),
          footer ?? null)
      }

      /** A label (with its (i) when the copy has a tip) and its control side by side; stacked when narrow. */
      function Row({ k, label, htmlFor, children, ...rest }) {
        return h('div', { className: CSS.row, ...rest },
          h(Label, { k, label, htmlFor }),
          h('div', { className: CSS.control }, children))
      }

      /** A label over its control, for the two-column grid of short fields. */
      function Field({ k, label, htmlFor, children, ...rest }) {
        return h('div', { className: CSS.field, ...rest }, h(Label, { k, label, htmlFor }), children)
      }

      const Grid = ({ children }) => h('div', { className: CSS.grid }, children)
      const Line = ({ children, ...rest }) => h('div', { className: CSS.line, ...rest }, children)

      function Label({ k, label, htmlFor }) {
        const text = label ?? copy.label(k)
        // A row with no label (a status line under a field) keeps the control column, without a label's height.
        if (text === '' && !k) return h('span', { className: CSS.label })
        return h('span', { className: CSS.label },
          htmlFor ? h('label', { htmlFor }, text) : h('span', null, text),
          k ? h(InfoTip, { k, label: text }) : null)
      }

      /** The (i) of a field: DSH's Tooltip opens on hover, on focus and on tap, and Esc closes it (role=tooltip). */
      function InfoTip({ k, label }) {
        const tip = copy.tip(k)
        if (!tip) return null
        return h(Tooltip, { label: tip, openOnClick: true, side: KIT.tipSide, maxWidth: KIT.tipMaxWidth, portal: true },
          h('button', { type: 'button', className: CSS.info, 'aria-label': label ?? copy.label(k), 'data-settings-tip': k },
            h('svg', { width: KIT.iconSize, height: KIT.iconSize, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, 'aria-hidden': true },
              h('circle', { cx: 8, cy: 8, r: 6.2 }), h('path', { d: 'M8 7.2v4' }), h('circle', { cx: 8, cy: 4.9, r: 0.5, fill: 'currentColor' }))))
      }

      /** One short phrase under a field (validation or a server refusal), announced. */
      const FieldError = ({ id, text }) => (text ? h('p', { id, className: CSS.error, role: 'alert' }, text) : null)

      // ---- controls

      /** A text input in the kit's look; `invalid` marks it and links its error. */
      const TextInput = React.forwardRef(function TextInput({ invalid, errorId, className, ...props }, ref) {
        return h('input', { ref, type: 'text', className: CSS.input + (invalid ? ' ' + CSS.bad : '') + (className ? ' ' + className : ''), 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? errorId : undefined, ...props })
      })

      /** A number field with its unit inside; the default shows as the placeholder (README §2). */
      const NumberInput = React.forwardRef(function NumberInput({ unit, ...props }, ref) {
        return h('div', { className: CSS.unit }, h(TextInput, { ref, inputMode: 'numeric', ...props }), unit ? h('span', { 'aria-hidden': true }, unit) : null)
      })

      /** The one select style. `options`: [{value, label, disabled}]. */
      function Select({ options, className, ...props }) {
        return h('select', { className: CSS.select + (className ? ' ' + className : ''), ...props },
          options.map((option) => h('option', { key: option.value, value: option.value, disabled: option.disabled, hidden: option.hidden }, option.label)))
      }

      /** 2–3 choices: DSH's SegmentedControl. */
      const Segmented = (props) => h(SegmentedControl, props)

      /** A tag in one of the design's tones (ok, warn, bad, accent, plain). */
      const KitTag = ({ tone = 'plain', children, ...rest }) => h('span', rest, h(Tag, { tone: KIT.tagTone[tone] ?? KIT.tagTone.plain }, children))

      /** A state line: DSH's StateDot and its word. */
      const StateLine = ({ tone = 'idle', children, ...rest }) => h('span', { className: CSS.state, role: 'status', ...rest }, h(StateDot, { state: KIT.dot[tone] ?? KIT.dot.idle }), children)

      /** ✓ Saved, faded in after an immediate save (useSavedFlash). */
      const SavedTag = ({ on }) => h('span', { className: CSS.fade + (on ? '' : ' ' + CSS.off), 'aria-hidden': !on, role: on ? 'status' : undefined },
        h(Tag, { tone: KIT.tagTone.ok }, '✓ ' + copy.word('saved')))

      /** `[on, flash]`: flash shows ✓ Saved for a moment. */
      function useSavedFlash() {
        const [on, setOn] = React.useState(false)
        const timer = React.useRef(null)
        React.useEffect(() => () => clearTimeout(timer.current), [])
        const flash = React.useCallback(() => {
          clearTimeout(timer.current)
          setOn(true)
          timer.current = setTimeout(() => setOn(false), KIT.savedMs)
        }, [])
        return [on, flash]
      }

      /** Grid-row collapse (0fr ↔ 1fr): appears and leaves with the design's motion. */
      const Collapse = ({ open, children }) => h('div', { className: CSS.collapse + (open ? '' : ' ' + CSS.shut), 'aria-hidden': !open || undefined }, h('div', { className: CSS.inner }, children))

      /** A copy-to-clipboard icon button for a read-only value. */
      function CopyButton({ text }) {
        const [done, setDone] = React.useState(false)
        const copyText = async () => {
          try { await navigator.clipboard.writeText(text); setDone(true) } catch { setDone(false) }
        }
        return h(Button, { type: 'button', size: KIT.button.size, variant: KIT.button.ghost, 'aria-label': copy.word('copy'), onClick: () => void copyText() },
          h(done ? IconCheckOutlineRegular : IconCopyOutlineRegular, { size: KIT.iconSize }))
      }

      const Skeleton = () => h('div', { className: CSS.body, 'aria-busy': true }, [70, 45, 60].map((width) => h('div', { key: width, className: CSS.skeleton, style: { width: width + '%' } })))
      const Unavailable = ({ onRetry }) => h('div', { className: CSS.empty },
        h(StateLine, { tone: 'bad' }, copy.word('unavailable')),
        onRetry ? h('div', { className: CSS.end }, h(Button, { type: 'button', size: KIT.button.size, variant: KIT.button.outline, onClick: onRetry }, copy.word('retry'))) : null)

      /** A section's warning bar (README §3): one line at the top of a section, with an optional action at its end. */
      const Bar = ({ open, children, ...rest }) => h(Collapse, { open }, h('div', { className: CSS.bar, role: 'status', ...rest }, children))

      /** Restart needed: one bar at the top of a section, with Restart Fishball (progress while restarting). */
      function RestartBar({ open, restarting, onRestart }) {
        return h(Bar, { open, 'data-settings-restart': true },
            restarting ? copy.word('restarting') : copy.word('restartNeeded'),
            restarting ? h('div', { className: CSS.progress }) : h('div', { className: CSS.end },
              h(Button, { type: 'button', size: KIT.button.size, variant: KIT.button.primary, onClick: onRestart, 'data-settings-restart-button': true }, copy.word('restartFishball'))))
      }

      /** Discard / Save, sliding in while the card is dirty. */
      function StagedFooter({ open, saving, disabled, onDiscard, onSave }) {
        return h(Collapse, { open },
          h('div', { className: CSS.foot },
            h(Button, { type: 'button', size: KIT.button.size, variant: KIT.button.outline, disabled: saving, onClick: onDiscard, 'data-settings-discard': true }, copy.word('discard')),
            h(Button, { type: 'button', size: KIT.button.size, variant: KIT.button.primary, disabled: saving || disabled, onClick: onSave, 'data-settings-save': true }, saving ? copy.word('saving') : copy.word('save'))))
      }

      /**
       * A staged card's draft (README §3). `values`: the saved texts by field; `rules`: field → RULES check;
       * `save(draft)`: resolves to true, or to {field: phrase} for server refusals shown in the same slot.
       * Errors show on blur and on Save; Save focuses the first invalid field. A change of the saved values
       * (another writer) resets an untouched draft only. `writeOnly` fields (secrets) are never read back, so a
       * successful Save empties them itself.
       */
      function useStaged({ id, values, rules = {}, save, extraDirty = false, onDiscard, writeOnly = [], verbatim = [] }) {
        const [draft, setDraft] = React.useState(values)
        const [shown, setShown] = React.useState({})
        const [refused, setRefused] = React.useState({})
        const [saving, setSaving] = React.useState(false)
        const [saved, flash] = useSavedFlash()
        const refs = React.useRef({})
        const key = JSON.stringify(values)
        const touched = React.useRef(false)
        React.useEffect(() => { if (!touched.current) setDraft(values) }, [key])
        const fields = Object.keys(values)
        const dirty = extraDirty || fields.some((field) => draft[field] !== values[field])
        const failure = (field) => rules[field]?.(String(draft[field] ?? '').trim()) || ''
        const errorOf = (field) => refused[field] ?? (shown[field] ? copy.invalid(failure(field)) : null)
        const discard = () => {
          touched.current = false
          setDraft(values)
          setShown({})
          setRefused({})
          onDiscard?.()
        }
        useDirtyReport(id, dirty, discard)
        const edit = (field, text) => {
          touched.current = true
          setDraft((current) => ({ ...current, [field]: text }))
          setRefused((current) => (field in current ? { ...current, [field]: undefined } : current))
        }
        const blur = (field) => setShown((current) => ({ ...current, [field]: true }))
        const submit = async () => {
          const bad = fields.filter((field) => failure(field))
          if (bad.length) {
            setShown(Object.fromEntries(fields.map((field) => [field, true])))
            refs.current[bad[0]]?.focus()
            return false
          }
          setSaving(true)
          let answer = false
          // A `verbatim` field is saved exactly as typed (e.g. the connector's DSH name, kept with its spaces, D06).
          const text = (field) => String(draft[field] ?? '')
          try { answer = await save(Object.fromEntries(fields.map((field) => [field, verbatim.includes(field) ? text(field) : text(field).trim()]))) } catch { answer = false }
          setSaving(false)
          if (answer === true) {
            touched.current = false
            if (writeOnly.length) setDraft((current) => ({ ...current, ...Object.fromEntries(writeOnly.map((field) => [field, values[field]])) }))
            setShown({})
            setRefused({})
            flash()
            return true
          }
          if (answer && typeof answer === 'object') {
            setRefused(answer)
            refs.current[Object.keys(answer)[0]]?.focus()
          }
          return false
        }
        /** Props for one field's input: value, change, blur, error wiring and the focus ref. */
        const bind = (field, errorId) => ({
          value: draft[field] ?? '', invalid: Boolean(errorOf(field)), errorId,
          ref: (element) => { refs.current[field] = element },
          onChange: (event) => edit(field, event.target.value), onBlur: () => blur(field),
        })
        return { draft, edit, blur, bind, errorOf, dirty, saving, saved, flash, discard, submit,
          footer: h(StagedFooter, { open: dirty, saving, onDiscard: discard, onSave: () => void submit() }) }
      }

      /** A value field of a staged card: its row, its input, its error. */
      function StagedRow({ k, staged, field, input = TextInput, inputProps, children }) {
        const id = React.useId()
        const error = staged.errorOf(field)
        return h(Row, { k, htmlFor: id },
          children ? h(Line, null, h('div', { className: CSS.grow }, h(input, { id, ...staged.bind(field, id + '-error'), ...inputProps })), children)
            : h(input, { id, ...staged.bind(field, id + '-error'), ...inputProps }),
          h(FieldError, { id: id + '-error', text: error }))
      }

      /** The same as a grid field (label over input). */
      function StagedField({ k, staged, field, input = TextInput, inputProps }) {
        const id = React.useId()
        return h(Field, { k, htmlFor: id },
          h(input, { id, ...staged.bind(field, id + '-error'), ...inputProps }),
          h(FieldError, { id: id + '-error', text: staged.errorOf(field) }))
      }

      /** A list row: name, sub line, end tools; `dim` greys it (offline agents, Decision 3). */
      const Item = ({ name, sub, tags, end, dim, children, ...rest }) => h('div', { className: CSS.item + (dim ? ' ' + CSS.dim : ''), ...rest },
        h('div', { style: { minWidth: 0, flex: '1 1 160px' } },
          h('div', { className: CSS.line }, h('span', { className: CSS.name, title: typeof name === 'string' ? name : undefined }, name), tags ?? null),
          sub ? h('div', { className: CSS.sub }, sub) : null),
        end ? h('div', { className: CSS.end }, end) : null,
        children ?? null)

      /**
       * FLIP for a keyed list (README §4: reorder slides): call `capture()` before the order changes; after the
       * next render every `[data-flip]` child slides from its old place.
       */
      function useFlip(container) {
        const before = React.useRef(null)
        React.useLayoutEffect(() => {
          const old = before.current
          before.current = null
          if (!old || !container.current) return
          for (const element of container.current.querySelectorAll('[data-flip]')) {
            const top = old.get(element.dataset.flip)
            const dy = top === undefined ? 0 : top - element.getBoundingClientRect().top
            if (!dy) continue
            element.style.transition = 'none'
            element.style.transform = 'translateY(' + dy + 'px)'
            void element.offsetHeight
            element.style.transition = 'transform var(--fbk-dur-3) var(--fbk-ease-move)'
            element.style.transform = ''
          }
        })
        return () => {
          if (!container.current) return
          before.current = new Map([...container.current.querySelectorAll('[data-flip]')].map((element) => [element.dataset.flip, element.getBoundingClientRect().top]))
        }
      }


      // ---- models (one picker for every model field: Fishball, consultant, watchdog, triage, task board)

      /** DSH's model catalog (remote.session.modelCatalog, both SDKs), read once per mount. */
      function useModelCatalog() {
        const [catalog, setCatalog] = React.useState({ status: KIT.catalog.loading })
        React.useEffect(() => {
          let live = true
          Promise.resolve().then(() => ctx.get(KIT.service.session).modelCatalog()).then((answer) => {
            if (live) setCatalog(answer?.ok === true ? { status: KIT.catalog.ready, value: answer.value } : { status: KIT.catalog.failed })
          }, () => { if (live) setCatalog({ status: KIT.catalog.failed }) })
          return () => { live = false }
        }, [])
        return catalog
      }

      /**
       * A model row and, when the chosen model offers efforts, its effort row (segmented: Not set + the efforts).
       * `value`: the saved {provider, model, reasoningEffort} or undefined; `onChange(selection | undefined)`.
       * `groups`: a catalog's groups ([{id, name, models:[{id, name, reasoning}]}]); default: DSH's own catalog.
       * A saved model missing from the catalog stays visible, disabled, so the page never shows another as saved.
       */
      function ModelRows({ k, effortKey, value, onChange, unsetLabel, disabled, groups, status }) {
        const own = useModelCatalog()
        const source = groups === undefined ? own : { status: status ?? KIT.catalog.ready, value: { groups } }
        const id = React.useId()
        const choices = source.status === KIT.catalog.ready ? modelChoices(source.value) : []
        const current = modelValue(value)
        const selected = choices.find((choice) => choice.value === current)
        const efforts = selected?.reasoning?.efforts ?? []
        const effortSaved = efforts.some((effort) => effort.id === value?.reasoningEffort) ? value.reasoningEffort : KIT.unset
        const options = [
          { value: KIT.unset, label: unsetLabel },
          ...(current !== KIT.unset && !selected ? [{ value: current, label: value.provider + ' / ' + value.model, disabled: true }] : []),
          ...choices.map((choice) => ({ value: choice.value, label: choice.label })),
        ]
        const pick = (next) => {
          const choice = choices.find((entry) => entry.value === next)
          if (choice) onChange(withEffort(choice, value?.reasoningEffort))
          else if (next === KIT.unset) onChange(undefined)
        }
        return h(React.Fragment, null,
          h(Row, { k, htmlFor: id },
            h(Select, { id, value: current, options, disabled: disabled || source.status === KIT.catalog.loading, onChange: (event) => pick(event.target.value), 'data-settings-model': k }),
            source.status === KIT.catalog.failed ? h(StateLine, { tone: 'bad' }, copy.word('unavailable')) : null),
          efforts.length === 0 || !effortKey ? null : h(Row, { k: effortKey },
            h(Segmented, {
              id: id + '-effort', label: copy.label(effortKey), value: effortSaved, disabled,
              options: [{ value: KIT.unset, label: copy.word('notSet'), disabled: true }, ...efforts.map((effort) => ({ value: effort.id, label: effort.name }))],
              onChange: (effort) => onChange({ ...selected.selection, reasoningEffort: effort }),
            })))
      }

      // ---- plugin rows (an add-on's switch)

      /**
       * One plugin row's on/off through DSH's plugin manager (setPluginEnabled on the row's entry, found by its
       * row id in the bundle list). `state`: 'loading' | 'ready' | 'absent'. `set(on)` answers true when
       * the change needs a restart, false when applied, undefined when refused.
       */
      function usePluginRow(rowId) {
        const [view, setView] = React.useState({ state: STATE.loading })
        const read = React.useCallback(async () => {
          try {
            const manager = ctx.get(KIT.service.plugins)
            const [bundles, plugins] = await Promise.all([manager.listBundles(), manager.listPlugins()])
            const unwrap = (answer) => (answer?.ok === true ? answer.value : Array.isArray(answer) ? answer : [])
            const entryId = unwrap(bundles).flatMap((bundle) => bundle.rows ?? []).find((row) => row.rowId === rowId)?.entryId
            const plugin = unwrap(plugins).find((entry) => entry.entryId === entryId)
            setView(plugin ? { state: STATE.ready, entryId, enabled: plugin.enabled, locked: plugin.readOnlyReason !== undefined } : { state: STATE.absent })
          } catch { setView({ state: STATE.absent }) }
        }, [rowId])
        React.useEffect(() => { void read() }, [read])
        const set = async (on) => {
          if (view.state !== STATE.ready) return undefined
          setView((current) => ({ ...current, enabled: on }))
          let answer
          try { answer = await ctx.get(KIT.service.plugins).setPluginEnabled(view.entryId, on) } catch { answer = undefined }
          const result = answer?.ok === true ? answer.value : answer
          await read()
          return result?.application === undefined || result.application === 'failed' || result.application === 'cancelled' ? undefined : result.application === KIT.restartRequired
        }
        return { ...view, set }
      }

      // ---- add-ons (cards other packages draw into core's Add-ons tab)

      /** A settings form's card state: loading, unavailable, read-only, or undefined when editable. */
      const formCardState = (snapshot) => (snapshot.status === FORM.loading || (snapshot.value === undefined && snapshot.status !== FORM.unavailable) ? STATE.loading
        : snapshot.status === FORM.unavailable ? STATE.unavailable : snapshot.writable ? undefined : STATE.readonly)

      /**
       * An add-on card's state from its form and its plugin row. The card stays while the row is off or unloaded
       * (its namespace not served), so the row can be switched back on: it then has no body, or Unavailable while
       * the row is on. `hidden`: installed without a row or settings, so nothing to switch or edit.
       */
      function addonCardState(snapshot, row) {
        if (snapshot.status !== FORM.unavailable) return { state: formCardState(snapshot), body: true, hidden: false }
        return {
          state: row.state === STATE.loading ? STATE.loading : row.enabled === true ? STATE.unavailable : undefined,
          body: row.enabled === true, hidden: row.state === STATE.absent,
        }
      }

      /** An add-on's on/off in its card head: its plugin row (usePluginRow); a change that needs a restart asks for one. */
      function AddonSwitch({ k, row, requestRestart }) {
        if (row.state !== STATE.ready) return null
        const toggle = async (on) => { if (await row.set(on)) requestRestart?.() }
        return h(Switch, { checked: row.enabled === true, label: copy.label(k), disabled: row.locked, onChange: (on) => void toggle(on) })
      }

      /**
       * Registers an add-on card into both add-on slots, always (a switched-off add-on's switch is the way back on),
       * wrapped so its staged edits report to the page's registry. `render(props)` gets the slot's
       * `{hosted, requestRestart}`. Run inside an effect; returns its disposer.
       */
      function registerAddon({ id, order, locale, render }) {
        const card = ({ registry, ...props }) => h(DirtyBridge, { registry }, render(props))
        const offs = ADDON_SLOTS.map((name) => ctx.slots.inject(name, () => ctx.slots.register({ name, id, order, locale }, card)))
        return () => { for (const off of offs) off() }
      }

      /** Lets cards drawn by another package's kit report to this page (a page passes its registry through a slot). */
      const DirtyBridge = ({ registry, children }) => h(DirtyContext.Provider, { value: registry ?? null }, children)

      return Object.freeze({
        DirtyBridge, ModelRows, useModelCatalog, usePluginRow, modelValue, modelChoices,
        state: STATE, catalog: KIT.catalog, addonSlots: ADDON_SLOTS, formCardState, addonCardState, AddonSwitch, registerAddon,
        copy, rules: RULES, css: CSS, useLanguage, useDirtyReport, useSavedFlash, useStaged, useFlip,
        SettingsPage, Tabs, Card, Row, Field, Grid, Line, Label, InfoTip, FieldError, TextInput, NumberInput, Select, Segmented,
        Switch, Checkbox, Button, Input, KitTag, StateLine, SavedTag, Collapse, CopyButton, Skeleton, Unavailable, RestartBar,
        StagedFooter, StagedRow, StagedField, ConfirmDiscard, Item, Bar,
      })
    }

    return { settingsKit }
  },
})
