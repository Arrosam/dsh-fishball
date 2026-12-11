/**
 * Phone pairing's own constants (docs/design/connector-mcp-qr; owner decisions Q1–Q7, 2026-12-09).
 * Paths, schemes and loopback names are K1's (`../../mcp-schema`) and are imported where used.
 */

/** Why M3's tunnel rule cannot publish DSH's paths (design §3.3); `null` when it can. */
export const READY_REASON = Object.freeze({
  noPublicUrl: 'no-public-url',
  invalidPublicUrl: 'invalid-public-url',
  hostNotTrusted: 'host-not-trusted',
  noCredentials: 'no-credentials',
})

/**
 * The QR payload, v1 (docs/design/zero-config-pairing/ARCH.md §4): the only shape the installed
 * Fishball app reads (its `PairingLinks.read` refuses any other `v`). A `fishball://` deep link, not
 * `https`, so a camera that opens a browser never puts the token in its history. `field` is also the
 * LAN round's seam: it may add `fp`, which installed apps ignore (they only look fields up); `v`
 * stays '1' and `mcp` stays the tunnel URL.
 */
export const QR = Object.freeze({
  prefix: 'fishball://pair?',
  version: '1',
  /** In the payload's order. */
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
export const PHONE_AGENT = Object.freeze({ name: 'Fishball Mobile' })

/** The fields the redemption adds to the standard token response (design §5.3). */
export const REDEEM_FIELD = Object.freeze({ clientId: 'client_id', name: 'name', mcpUrl: 'mcp_url' })
/** The redemption's refusal descriptions (OAuth `error_description`; ARCH §5 T4). */
export const REDEEM_REFUSAL = Object.freeze({ idTaken: 'id-taken' })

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
 * YAML double-quoted scalar). Ingress publishes only the phone's paths (M3 §3.2: its paths on
 * DSH's listener) and answers everything else 404: DSH's own UI and the approval port are never
 * routed. `noTLSVerify` is set only for a TLS origin (DSH's listener when it is TLS), and only for
 * the loopback hop to it.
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

/**
 * The `phone.connection` setting's values. M3's rule (./index.js) publishes DSH's paths only in
 * `PUBLISHING_MODES`: Same Wi-Fi turns the public exposure off completely (owner 2026-12-11, M2).
 */
export const CONNECTION_MODE = Object.freeze({ auto: 'auto', lan: 'lan', internet: 'internet' })
export const PUBLISHING_MODES = Object.freeze([CONNECTION_MODE.auto, CONNECTION_MODE.internet])

/** Log lines (`logger.warn(LOG.format, line, code)`): codes only, never a path, a host or cloudflared output. */
export const LOG = Object.freeze({
  format: '%s (%s)',
  tunnelDown: 'phone tunnel: cloudflared is not running; retrying',
  cleanupFailed: 'phone tunnel: removing the generated config failed',
})
