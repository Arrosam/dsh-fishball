/**
 * Phone pairing's own constants (docs/design/connector-mcp-qr; owner decisions Q1–Q7, 2026-12-09;
 * token first: docs/design/zero-config-pairing/ARCH.md). Paths, schemes and loopback names are K1's
 * (`../../mcp-schema`) and are imported where used.
 */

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

/** A setting that is absent, not a string or only whitespace reads as unset. */
export const UNSET_TEXT = ''

/**
 * cloudflared's own drain time after SIGTERM, below TUNNEL.stopGraceMs (5 s): its default (30 s)
 * would always end in SIGKILL.
 */
const CLOUDFLARED_GRACE = '3s'

/**
 * The supervised cloudflared, a Quick Tunnel (docs/design/zero-config-pairing/ARCH.md §3.5; owner
 * decision D2: no Cloudflare account, no named-tunnel config, no credentials file).
 * - `program`: run from PATH when `phone.cloudflared` is empty;
 * - `args(configFile, service)`: a quick tunnel to the door (`--url`), with the run's private config
 *   (`--no-autoupdate`: DSH, not cloudflared, decides when the program changes);
 * - `backoff`: a restart waits `firstMs`, then twice as long each time up to `maxMs`; a run that
 *   stayed up `stableMs` resets the wait (the design's values, DESIGN.md "重试从 1 秒起倍增，上限 60 秒");
 * - `stopGraceMs`: SIGTERM, then SIGKILL after this;
 * - `connectedMarker`: the stderr line cloudflared writes once the edge accepted a connection;
 * - the private config lives in a fresh temporary folder (mkdtemp makes it 0700), as one 0600 file,
 *   removed when the run ends. Its only job is to keep cloudflared from loading
 *   `~/.cloudflared/config.yml`, whose `ingress` or `tunnel:` (an owner's named tunnel) breaks a quick
 *   tunnel. `configText` is one harmless key: the P0 check (cloudflared 2026.10.7, 2026-12-11) found
 *   that a comment-only file logs "Configuration file … was empty" as an error line.
 */
export const TUNNEL = Object.freeze({
  program: 'cloudflared',
  args: (configFile, service) => Object.freeze(['tunnel', '--no-autoupdate', '--grace-period', CLOUDFLARED_GRACE, '--config', configFile, '--url', service]),
  backoff: Object.freeze({ firstMs: 1000, factor: 2, maxMs: 60000, stableMs: 60000 }),
  stopGraceMs: 5000,
  signal: Object.freeze({ stop: 'SIGTERM', kill: 'SIGKILL' }),
  connectedMarker: 'Registered tunnel connection',
  lineSeparator: '\n',
  /** The longest unfinished stderr line kept between chunks (the lines read here are far shorter). */
  maxPendingChars: 4096,
  processExitEvent: 'exit',
  tempPrefix: 'dsh-connector-tunnel-',
  configFile: 'config.yml',
  configText: 'no-autoupdate: true\n',
  configMode: 0o600,
  textEncoding: 'utf8',
  /** stdin and stdout ignored; stderr read for the hostname and `connectedMarker`. */
  stdio: Object.freeze(['ignore', 'ignore', 'pipe']),
  /** A spawn error with this code: the program is not there. */
  missingCode: 'ENOENT',
})

/** Node event names the supervisor and the door listen to. */
export const NODE_EVENT = Object.freeze({ error: 'error', exit: 'exit', data: 'data', close: 'close', connection: 'connection' })

/**
 * The quick tunnel's hostname (ARCH §3.5): the first stderr URL of this shape in a run (cloudflared
 * prints it in a box; its other URLs, such as its terms page, are on cloudflare.com and never match).
 * A run not ready (hostname and connected marker) within `readyTimeoutMs` is killed and retried.
 */
export const QUICK_TUNNEL = Object.freeze({
  // No global flag: `exec` then keeps no `lastIndex`, so the one shared object is safe.
  // The URL must end the token (whitespace, cloudflared's box border or the line end): a URL with a
  // path, such as an error line naming cloudflared's own API host, never matches.
  hostnamePattern: /https:\/\/([a-z0-9-]{1,63}\.trycloudflare\.com)(?=\s|\||$)/i,
  hostnameGroup: 1,
  readyTimeoutMs: 30000,
})

/** The tunnel's states and reasons, as the settings page shows them (ARCH §3.7). */
export const TUNNEL_STATE = Object.freeze({ off: 'off', starting: 'starting', ready: 'ready', restarting: 'restarting', failed: 'failed' })
export const TUNNEL_REASON = Object.freeze({
  exited: 'exited',
  missing: 'cloudflared-missing',
  spawnFailed: 'spawn-failed',
  config: 'config-unwritable',
  noHostname: 'no-hostname',
  doorUnavailable: 'door-unavailable',
})

/**
 * The tunnel door (ARCH §3.1–§3.4): a loopback HTTP server cloudflared's `--url` points at, serving
 * exactly the three POST paths the installed app calls (./routes.js) and nothing else.
 * - `bindHost` / `anyPort`: loopback only, an OS-chosen port kept for the whole open period (every
 *   new cloudflared run is a new hostname, so the door never rebinds while open);
 * - `loopbackPeers`: F1, the only peers served (cloudflared runs on this computer);
 * - `maxInFlight` / `maxInFlightPerAddress`: F5, requests at once in all and per caller bucket;
 *   Cloudflare caps a quick tunnel at 200, so 32 keeps one stranger from taking the connector's
 *   handlers, and 8 per caller lets the app's tool calls and its held listen stream run together;
 * - Node's own server timers replace a hand-made deadline (slowloris): headers within 10 s, the
 *   request upload within 30 s (a held response is not affected), keep-alive 5 s;
 * - `clientAddressHeader`: the edge's caller address, used **only** to bucket limits (F4, §3.4),
 *   never as a trust input;
 * - `retryAfterSeconds`: the 429/503 answers' `Retry-After`;
 * - `ipv6`: an IPv6 caller's /64 is one bucket (`addressBucketOf`; a host usually owns its /64).
 */
export const TUNNEL_DOOR = Object.freeze({
  bindHost: '127.0.0.1',
  anyPort: 0,
  loopbackPeers: Object.freeze(['127.0.0.1', '::1', '::ffff:127.0.0.1']),
  maxInFlight: 32,
  maxInFlightPerAddress: 8,
  headersTimeoutMs: 10000,
  requestTimeoutMs: 30000,
  keepAliveTimeoutMs: 5000,
  clientAddressHeader: 'cf-connecting-ip',
  hostHeader: 'host',
  retryAfterHeader: 'retry-after',
  connectionHeader: 'connection',
  connectionClose: 'close',
  retryAfterSeconds: '1',
  serviceScheme: 'http://',
  /** The quick tunnel's public origin scheme: TLS ends at Cloudflare's edge. */
  publicScheme: 'https://',
  portSeparator: ':',
  ipv6: Object.freeze({
    family: 6, groups: 8, prefixGroups: 4, radix: 16, zeroGroup: '0',
    groupSeparator: ':', elision: '::', zoneSeparator: '%', ipv4Tail: '.', prefixSuffix: '::/64',
  }),
})

/** The door's states (`door.status().state`). */
export const DOOR_STATE = Object.freeze({ closed: 'closed', open: 'open', failed: 'failed' })

/** The phone/qr route's refusal (ARCH §7.3): no match, disabled, removed or another agent's token, one code. */
export const PHONE_ROUTE_REFUSAL = Object.freeze({ notExposable: 'not-exposable' })

/** Log lines (`logger.warn(LOG.format, line, code)`): codes only, never a path, a host, a value or cloudflared output. */
export const LOG = Object.freeze({
  format: '%s (%s)',
  tunnelDown: 'phone tunnel: cloudflared is not running; retrying',
  cleanupFailed: 'phone tunnel: removing the generated config failed',
  serverFailed: 'phone tunnel door: the server failed',
  doorFailed: 'phone tunnel door: it could not open',
  handlerFailed: 'phone tunnel door: a handler failed',
})
