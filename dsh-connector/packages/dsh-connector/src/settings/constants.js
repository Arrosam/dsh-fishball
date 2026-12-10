/**
 * The connector row's V3 settings: their paths in the row's config, the approval port's range, and
 * the log lines (task C-WIRE; design §5.1, §5.9, R-TOK-08, R-OA-20 Q-OA-7, R-CON-10; C-WIRE-2).
 * The default port is K1's (APPROVAL_LISTENER.defaultPort) and the item shape K1d's
 * (TokenSettingsItem); both are imported where used, never restated.
 */

/**
 * Where each V3 setting sits in the row's config (DSH's settings service addresses it by path).
 * - `tokens`: the token list, `{label, enabled, key, sidebar?, displayName?}` items (K1d TokenSettingsItem);
 * - `approval.port`: the approval listener's port (R-OA-20, Q-OA-7 A);
 * - `approval.dshName`: the raw base of the MCP server name and the approval page's DSH name;
 *   unset or whitespace-only uses `node:os.hostname()` (MULTI-2);
 * - `phone.*`: phone pairing (docs/design/connector-mcp-qr §3.3). The credentials setting is the
 *   *location* of the file `cloudflared tunnel create` wrote: the tunnel secret stays in that file
 *   and never enters the settings document (owner decision Q1, 2026-12-09).
 * The `requests` section is gone (the user, 2026-11-30, final): `requests.autoEscalatePermissions`
 * went with `escalate` (NO-DIRECT-TO-USER amendment, part 2, mcp-schema README),
 * `requests.allowHighRisk` with the connector's owner switch (HIGH-RISK-APPROVAL amendment; the
 * switch now lives on the managing agent's side, e.g. Fishball's own setting), and
 * `requests.autoRejectIncompleteArguments` because incomplete arguments are always rejected now.
 * A stored value of any of them is ignored: the row's Schema.object keeps unknown keys, unread.
 * `disabledOverrides` (the v1 tool overrides' owner switches) went with v1: name shadowing has no
 * switches (docs/design/override-name-shadowing ARCH §6.2); a stored value is inert the same way.
 * C-WIRE-2 withdrew `routing.agentToken`, the designated agent (the user's answer q5, 2026-11-17:
 * "Remove agentToken entirely").
 */
export const SETTING = Object.freeze({
  tokens: Object.freeze(['tokens']),
  approvalPort: Object.freeze(['approval', 'port']),
  dshName: Object.freeze(['approval', 'dshName']),
  // Phone pairing (docs/design/connector-mcp-qr §3.3): the Public MCP URL the QR carries, the
  // cloudflared credentials file the supervised tunnel runs with, and the cloudflared program.
  publicMcpUrl: Object.freeze(['phone', 'publicMcpUrl']),
  tunnelCredentialsFile: Object.freeze(['phone', 'tunnelCredentialsFile']),
  cloudflared: Object.freeze(['phone', 'cloudflared']),
  // Zero-config pairing (docs/design/connector-mcp-qr/zero-config-pairing.md §6.3): the connection
  // mode (default automatic, so nothing needs choosing) and the hostname of the owner's Cloudflare
  // named tunnel, the Internet path (§6; it runs with the credentials file and program above).
  connection: Object.freeze(['phone', 'connection']),
  tunnelHostname: Object.freeze(['phone', 'tunnelHostname']),
})

/** DSH's settings-service path edits (dsh-settings SettingsPathOp). */
export const PATH_OP = Object.freeze({ set: 'set', unset: 'unset' })

/** The connector's own DSH services read with `ctx.get` (not injected, so the row loads without them). */
export const SETTINGS_SERVICE = Object.freeze({
  settings: 'settings',
  /** dsh-hmr's service (index.js `outsideHmr`). */
  hmr: 'hmr',
})

/** dsh-hmr's private transaction store field on its service (index.js `outsideHmr`; both SDKs). */
export const HMR_TRANSACTION_FIELD = 'executing'

/** Descriptions shown by DSH's native form (R-CON-10). Model-free, user-facing. */
export const SETTING_TEXT = Object.freeze({
  tokens: 'Token entries for the agents that connect to this DSH. Create one with New token on the connector\'s settings page.',
  tokenLabel: 'A name for the entry; it is shown, not secret.',
  tokenEnabled: 'Off: the agent using this token is refused until it is switched on again.',
  tokenKey: 'The entry\'s key, written when it was created. Do not edit it.',
  // The design's copy (settings redesign copy.js 'cn.sidebar.show').
  tokenSidebar: 'All agents are shown by default. A link appears while the agent is connected and has a URL to open; offline agents stay listed, greyed out, and keep this choice.',
  // The settings page's copy ('t.cn.sidebar.displayName').
  tokenDisplayName: 'The name this sidebar shows for the agent. It does not rename the agent or its token.',
  approvalPort: 'The port of the approval page that browser agents sign in on. It binds the same host as DSH.',
  dshName: 'The DSH name shown on the approval page and advertised over MCP with -DSH appended. Empty: the OS device name.',
  publicMcpUrl: 'The public https URL of this DSH\'s MCP endpoint (https://<host>/api/agent/mcp) that a paired phone uses. Its host is the name the connector\'s Cloudflare tunnel publishes; add it to DSH\'s --trusted-host.',
  tunnelCredentialsFile: 'The credentials file cloudflared tunnel create wrote (~/.cloudflared/<tunnel id>.json). The connector runs that tunnel while a phone is paired or a pairing code is valid.',
  cloudflared: 'The cloudflared program. Empty: cloudflared from PATH.',
  connection: 'How a paired phone reaches this DSH: auto (same Wi-Fi first, then the internet through the Cloudflare tunnel), lan (same Wi-Fi only) or internet (the tunnel only).',
  tunnelHostname: 'The hostname your Cloudflare named tunnel publishes for phones on other networks (e.g. phone.example.com; cloudflared tunnel route dns). The connector runs that tunnel with the credentials file below. Empty: same Wi-Fi only.',
})

/** Programming errors (thrown, never shown to a user). */
export const MISUSE = Object.freeze({
  noSettings: 'dsh-connector settings: DSH\'s settings service is not available',
})

/** Log lines (`logger.warn(LOG.format, line, code)`): codes only, never a value or a label. */
export const LOG = Object.freeze({
  format: '%s (%s)',
  applyFailed: 'settings: the token list could not be applied',
  listenerFailed: 'settings: a settings listener failed',
})
