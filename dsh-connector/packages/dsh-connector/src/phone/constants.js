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
 * The QR payload (docs/design/connector-mcp-qr/zero-config-pairing.md §4): a `fishball://` deep link,
 * not `https`, so a camera that opens a browser never puts the code in its history. `v` lets the app
 * refuse a payload it does not know; `eps` is a comma-joined list of `<type>@<address>` items.
 */
export const QR = Object.freeze({
  prefix: 'fishball://pair?',
  version: '2',
  field: Object.freeze({ version: 'v', id: 'id', endpoints: 'eps', fingerprint: 'fp', code: 'code', name: 'n' }),
  assign: '=',
  join: '&',
  endpointJoin: ',',
  typeSeparator: '@',
  hostPortSeparator: ':',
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

// ---------------------------------------------------------------------------------------------
// Zero-config pairing (docs/design/connector-mcp-qr/zero-config-pairing.md; owner 2026-12-10:
// LAN direct + relay planned together, the connection user-selectable, nothing to configure).
// ---------------------------------------------------------------------------------------------

/** The `phone.connection` setting (design §6.3): which endpoints the QR lists and which links run. */
export const CONNECTION_MODE = Object.freeze({ auto: 'auto', lan: 'lan', internet: 'internet' })
/** Modes per link: the LAN bind (+ mDNS) and the relay link each run only in these. */
export const MODE_USES = Object.freeze({
  lan: Object.freeze([CONNECTION_MODE.auto, CONNECTION_MODE.lan]),
  relay: Object.freeze([CONNECTION_MODE.auto, CONNECTION_MODE.internet]),
})

/** An endpoint of the QR's `eps` list: `<type>@<address>` (design §4). */
export const ENDPOINT_TYPE = Object.freeze({ lan: 'lan', relay: 'relay' })

/**
 * The one-time pairing code (design §5): 128 random bits; valid for `ttlMs` (the owner's range was
 * 2–5 min: the upper end, since installing the app may come first); a paired code stays listed for
 * `pairedVisibleMs` so the open dialog's 1 s poll always sees "paired".
 */
export const PAIR_CODE = Object.freeze({ bytes: 16, encoding: 'base64url', ttlMs: 300000, pairedVisibleMs: 300000, digest: 'sha256' })
export const PAIRING_STATE = Object.freeze({ waiting: 'waiting', paired: 'paired' })
/** Why **Pair phone** made no code: no endpoint the connection mode can list (design §6.3). */
export const PAIR_REFUSAL = Object.freeze({ noEndpoint: 'no-endpoint' })

/** The exchange's form fields and answer fields (design §5). */
export const EXCHANGE_FIELD = Object.freeze({ code: 'code', clientSecret: 'client_secret' })
/** The exchange's refusal descriptions (OAuth `error_description`). */
export const EXCHANGE_REFUSAL = Object.freeze({ idTaken: 'id-taken' })

/**
 * The phone's identity (design §3.2): one record in the connector's own storage domain. The key is
 * ECDSA P-256; the certificate is self-signed and valid "forever" (RFC 5280 §4.1.2.5's 99991231235959Z):
 * the phone pins the key, never the dates or a host name.
 */
export const IDENTITY = Object.freeze({
  domain: 'dsh_connector_phone',
  version: 1,
  layout: 'per-record',
  table: 'identity',
  recordKey: 'self',
  keyType: 'ec',
  curve: 'P-256',
  commonName: 'fishball',
  notAfter: '99991231235959Z',
  backdateMs: 86400000,
  /** Bytes of the random serial number (positive: the top bit is cleared). */
  serialBytes: 16,
  signHash: 'sha256',
  fingerprintHash: 'sha256',
  fingerprintEncoding: 'base64url',
  privateExport: Object.freeze({ type: 'pkcs8', format: 'pem' }),
  spkiExport: Object.freeze({ type: 'spki', format: 'der' }),
})

/**
 * The phone listener (design §3.1, §3.3): all IPv4 interfaces; the OS picks the first port; the
 * relay's virtual host `<instance id><virtualHostSuffix>` (`.invalid` never resolves, RFC 2606);
 * the addresses are re-read every `addressRefreshMs` (Node has no address-change event).
 */
export const PHONE_LISTENER = Object.freeze({
  bindHost: '0.0.0.0',
  anyPort: 0,
  addressRefreshMs: 10000,
  virtualHostSuffix: '.fishball.invalid',
  family: 'IPv4',
  portInUse: 'EADDRINUSE',
  listeningEvent: 'listening',
  errorEvent: 'error',
  /** A relay stream joins the server as one more connection (tls.Server accepts any Duplex). */
  connectionEvent: 'connection',
  closeEvent: 'close',
})
/** The LAN bind's, mDNS's and the relay link's states as the settings page shows them. */
export const LINK_STATE = Object.freeze({ off: 'off', starting: 'starting', on: 'on', failed: 'failed', unavailable: 'unavailable' })

/** mDNS / DNS-SD (RFC 6762, 6763; design §3.5). TTLs are RFC 6762 §10's recommendations. */
export const MDNS = Object.freeze({
  group: '224.0.0.251',
  port: 5353,
  socketType: 'udp4',
  multicastTtl: 255,
  serviceType: '_fishball._tcp.local',
  instancePrefix: 'fishball-',
  localSuffix: '.local',
  txt: Object.freeze({ version: 'v', id: 'id' }),
  txtAssign: '=',
  hostTtlS: 120,
  otherTtlS: 4500,
  goodbyeTtlS: 0,
  announceCount: 2,
  announceGapMs: 1000,
  type: Object.freeze({ a: 1, ptr: 12, txt: 16, srv: 33, any: 255 }),
  classIn: 1,
  cacheFlush: 0x8000,
  /** QU bit of a question's class (RFC 6762 §5.4), masked off before comparing the class. */
  unicastResponse: 0x8000,
  responseFlags: 0x8400,
  queryFlagMask: 0x8000,
  headerBytes: 12,
  pointerMask: 0xc0,
  pointerOffsetMask: 0x3fff,
  maxPointerHops: 16,
  labelSeparator: '.',
  messageEvent: 'message',
  textEncoding: 'utf8',
  u16Bytes: 2,
  u32Bytes: 4,
  srvPriority: 0,
  srvWeight: 0,
  /** RFC 6762 §6: a shared answer waits a random 20–120 ms. */
  answerDelayMs: Object.freeze({ min: 20, max: 120 }),
})

/**
 * The relay link (design §6.4). `defaultUrl` is empty until the Fishball relay service is deployed
 * (design O2): until then a relay runs only with `phone.relayUrl` set.
 */
export const RELAY = Object.freeze({
  defaultUrl: '',
  schemes: Object.freeze(['wss:']),
  path: Object.freeze({ host: '/v1/host', accept: '/v1/accept', connect: '/v1/connect' }),
  query: Object.freeze({ id: 'id', stream: 'stream' }),
  message: Object.freeze({ challenge: 'challenge', hello: 'hello', ready: 'ready', open: 'open' }),
  field: Object.freeze({ type: 't', nonce: 'nonce', spki: 'spki', sig: 'sig', stream: 'stream' }),
  signedPrefix: 'fishball-relay-host-v1:',
  signedSeparator: ':',
  binaryType: 'arraybuffer',
  /** ECDSA signature encoding of the hello (DER), as design §6.4 states for the relay. */
  signatureEncoding: 'der',
  /** Streams accepted at once: far above one phone's needs, a bound on a misbehaving relay. */
  maxStreams: 32,
  /** A write waits while the socket holds more than this, checking every `drainPollMs`. */
  sendBufferBytes: 1048576,
  drainPollMs: 10,
  /** WebSocket readyState OPEN: past it (closing, closed) a write no longer waits. */
  openState: 1,
  backoff: Object.freeze({ firstMs: 1000, factor: 2, maxMs: 60000 }),
  /** A relay base URL must not carry a comma: it is one item of the QR's comma-joined list. */
  forbiddenChar: ',',
})

/** Log lines (`logger.warn(LOG.format, line, code)`): codes only, never a path, a host or cloudflared output. */
export const LOG = Object.freeze({
  format: '%s (%s)',
  tunnelDown: 'phone tunnel: cloudflared is not running; retrying',
  cleanupFailed: 'phone tunnel: removing the generated config failed',
  syncFailed: 'phone pairing: the tunnel could not follow the new phone entry',
  lanFailed: 'phone listener: the LAN bind failed',
  mdnsFailed: 'phone listener: mDNS is unavailable',
  relayDown: 'phone relay: the link is down; retrying',
  exchangeRollbackFailed: 'phone pairing: removing the entry of a failed exchange failed',
})