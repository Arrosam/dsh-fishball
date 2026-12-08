import { CREATE_ERROR } from '../tokens/constants.js'

/**
 * Phone pairing's own constants (docs/design/connector-mcp-qr; owner decisions Q1–Q7, 2026-12-09).
 * Paths, schemes and loopback names are K1's (`../../mcp-schema`) and are imported where used.
 */

/** Why the settings page's **Pair phone** is unavailable (design §3.3); `null` when it is ready. */
export const READY_REASON = Object.freeze({
  noPublicUrl: 'no-public-url',
  invalidPublicUrl: 'invalid-public-url',
  hostNotTrusted: 'host-not-trusted',
  noCredentials: 'no-credentials',
})

/**
 * The QR payload (design §5.2): a `fishball://` deep link, not `https`, so a camera that opens a
 * browser never puts the token in its history. `v` lets the app refuse a payload it does not know.
 */
export const QR = Object.freeze({
  prefix: 'fishball://pair?',
  version: '1',
  field: Object.freeze({ version: 'v', mcp: 'mcp', token: 't', name: 'n' }),
  assign: '=',
  join: '&',
  /** `qrcode`'s options: an SVG string, error correction M (15 %, enough for a screen). */
  options: Object.freeze({ type: 'svg', errorCorrectionLevel: 'M' }),
})

/**
 * The paired phone (owner decision Q2: id + token, the existing machine-client way). The redemption
 * asks for this agent name; a clash gets a generated one by the pair store's rule.
 */
// Equal to the settings label (src/tokens PHONE_TOKEN.label) by choice, but a different thing: the
// label is the owner's to edit, the agent name is the pair's and unique among agents.
export const PHONE_AGENT = Object.freeze({ name: 'Fishball Mobile' })

/** The fields the redemption adds to the standard token response (design §5.3). */
export const REDEEM_FIELD = Object.freeze({ clientId: 'client_id', name: 'name', mcpUrl: 'mcp_url' })

/** Why `pair()` made nothing: the token registry could not write the entry, or no QR can be drawn (its K3 code). */
export const PAIR_FAILED = CREATE_ERROR.operationFailed

/** A generated token's encoding after its prefix (src/tokens VALUE_ENCODING; the stand-in must match its length). */
export { VALUE_ENCODING as TOKEN_ENCODING } from '../tokens/constants.js'

/** A setting that is absent, not a string or only whitespace reads as unset. */
export const UNSET_TEXT = ''

/** A credentials path written `~/…` is taken under the user's home folder (cloudflared's own default place). */
export const HOME_PREFIX = '~/'

/**
 * The supervised cloudflared (design §3.2, owner decision Q1).
 * - `program`: run from PATH when the setting is empty;
 * - `args(configFile, tunnelId)`: a locally managed named tunnel run with the generated config
 *   (`--no-autoupdate`: DSH, not cloudflared, decides when the program changes);
 * - `backoff`: a restart waits `firstMs`, then twice as long each time up to `maxMs`; a run that
 *   stayed up `stableMs` resets the wait. The values are the design's (§3.2);
 * - `stopGraceMs`: SIGTERM, then SIGKILL after this;
 * - `connectedMarker`: the line cloudflared writes to stderr once the edge accepted a connection
 *   (its only output the connector reads; nothing of it is logged);
 * - `credentialsIdField`: the field of the credentials JSON (`cloudflared tunnel create`) that
 *   names the tunnel; the secret fields are never read;
 * - the generated config lives in a fresh private temporary folder (mkdtemp makes it 0700), as one
 *   0600 file, removed when the run ends.
 */
/**
 * cloudflared's own drain time after SIGTERM, below TUNNEL.stopGraceMs (5 s): its default (30 s)
 * would always end in SIGKILL.
 */
const CLOUDFLARED_GRACE = '3s'

export const TUNNEL = Object.freeze({
  program: 'cloudflared',
  args: (configFile, tunnelId) => Object.freeze(['tunnel', '--no-autoupdate', '--grace-period', CLOUDFLARED_GRACE, '--config', configFile, 'run', tunnelId]),
  backoff: Object.freeze({ firstMs: 1000, factor: 2, maxMs: 60000, stableMs: 60000 }),
  stopGraceMs: 5000,
  signal: Object.freeze({ stop: 'SIGTERM', kill: 'SIGKILL' }),
  connectedMarker: 'Registered tunnel connection',
  lineSeparator: '\n',
  /** The longest unfinished stderr line kept between chunks (the marker's line is far shorter). */
  maxPendingChars: 4096,
  processExitEvent: 'exit',
  credentialsIdField: 'TunnelID',
  tempPrefix: 'dsh-connector-tunnel-',
  configFile: 'config.yml',
  configMode: 0o600,
  textEncoding: 'utf8',
  /** stdin and stdout ignored; stderr read for `connectedMarker`. */
  stdio: Object.freeze(['ignore', 'ignore', 'pipe']),
  /** A spawn error with this code: the program is not there. */
  missingCode: 'ENOENT',
})

/**
 * The generated cloudflared config (YAML; every value written as a JSON string, which is a valid
 * YAML double-quoted scalar). Ingress publishes only the phone's paths on the public host and
 * answers everything else 404 (design §3.2): DSH's own UI and the approval port are never routed.
 * `noTLSVerify` is set only when DSH's listener is TLS, and only for the loopback hop to it.
 */
export const TUNNEL_CONFIG = Object.freeze({
  tunnel: 'tunnel',
  credentialsFile: 'credentials-file',
  ingress: 'ingress',
  hostname: 'hostname',
  path: 'path',
  service: 'service',
  originRequest: 'originRequest',
  noTLSVerify: 'noTLSVerify',
  notFoundService: 'http_status:404',
  itemIndent: '  - ',
  fieldIndent: '    ',
  nestedIndent: '      ',
  keySeparator: ': ',
  trueValue: 'true',
  /** The path rule matches one whole path of the list: `^(a|b|…)$`. */
  pathOpen: '^(',
  pathJoin: '|',
  pathClose: ')$',
  // Not frozen: a global regexp's `lastIndex` is written by `replace`.
  regexSpecial: /[.*+?^${}()|[\]\\]/g,
  regexEscape: '\\$&',
})

/** Where the tunnel sends requests: DSH's own listener (a wildcard bind is reached on loopback). */
export const ORIGIN_SERVICE = Object.freeze({
  wildcardHosts: Object.freeze(['', '0.0.0.0', '::', '[::]']),
  loopbackHost: '127.0.0.1',
  ipv6Mark: ':',
  ipv6Open: '[',
  ipv6Close: ']',
  schemeSuffix: '//',
  portSeparator: ':',
})

/** The supervisor's states and reasons, as the settings page shows them (design §3.2). */
export const TUNNEL_STATE = Object.freeze({ off: 'off', starting: 'starting', connected: 'connected', restarting: 'restarting', failed: 'failed' })
export const TUNNEL_REASON = Object.freeze({
  exited: 'exited',
  missing: 'cloudflared-missing',
  spawnFailed: 'spawn-failed',
  credentials: 'credentials-unreadable',
  config: 'config-unwritable',
})

/** Log lines (`logger.warn(LOG.format, line, code)`): codes only, never a path, a host or cloudflared output. */
export const LOG = Object.freeze({
  format: '%s (%s)',
  tunnelDown: 'phone tunnel: cloudflared is not running; retrying',
  cleanupFailed: 'phone tunnel: removing the generated config failed',
  syncFailed: 'phone pairing: the tunnel could not follow the new phone entry',
})
