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
 * YAML double-quoted scalar). Ingress publishes only the phone's paths (zero-config-pairing.md §6:
 * the tunnel origin's WebSocket path; M3 §3.2: its paths on DSH's listener) and answers everything
 * else 404: DSH's own UI and the approval port are never routed. `noTLSVerify` is set only for a TLS
 * origin (DSH's listener when it is TLS), and only for the loopback hop to it.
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

/** The certificate writer's (./cert.js) DER tags and object identifiers (X.690, RFC 5280, RFC 5758). */
export const DER = Object.freeze({
  integer: 0x02, bitString: 0x03, oid: 0x06, utf8String: 0x0c, utcTime: 0x17, generalizedTime: 0x18, sequence: 0x30, set: 0x31,
  explicitVersion: 0xa0, version3: 2, longLengthFlag: 0x80, shortLengthMax: 0x7f, byteBits: 8, byteMask: 0xff,
  signBit: 0x80, positiveMask: 0x7f, noUnusedBits: 0,
  /** A serial's first byte is set into 0x40–0x7f: positive and non-zero, so its INTEGER is minimal DER (strict parsers such as BoringSSL refuse a needless leading zero). */
  serialFirstBit: 0x40,
  oidEcdsaSha256: '2a8648ce3d040302',
  oidCommonName: '550403',
  hex: 'hex',
  /**
   * YYYYMMDDHHMMSSZ: ISO without separators and fraction. RFC 5280 §4.1.2.5: a validity date through
   * `utcTimeLastYear` is UTCTime (the century dropped), a later one GeneralizedTime.
   */
  isoStrip: /[-:T]|\.\d+/g,
  centuryChars: 2,
  utcTimeLastYear: 2049,
  pemLabel: 'CERTIFICATE',
  pemLineChars: 64,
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
  /** IPv4's family as a number: node:net `isIP`'s answer, and `family` as Node 18.0–18.3 reported it (both spellings are accepted). */
  familyNumber: 4,
  /** A dotted IPv4 address: four octets, each 0–255. */
  ipv4Separator: '.',
  ipv4OctetRange: 256,
  portInUse: 'EADDRINUSE',
  errorEvent: 'error',
  /** A LAN socket joins the bind (net.Server 'connection'); a tunnel stream is injected into the stream server the same way (any Duplex). */
  connectionEvent: 'connection',
  closeEvent: 'close',
  /** TLSSocket's event once the handshake is done, and net.Socket's inactivity event. */
  secureEvent: 'secure',
  timeoutEvent: 'timeout',
  requestEvent: 'request',
  /** A ServerResponse's event once it is fully handed to the socket. */
  finishEvent: 'finish',
  /**
   * LAN connections at once (TCP sockets of the bind): far above one phone's needs (a few racing
   * attempts plus one MCP stream), a bound on a LAN host that opens sockets and does nothing.
   */
  maxConnections: 32,
  /**
   * A tunnel stream is TLS-terminated by the link itself (so its per-client address can be set on
   * the TLS socket, see link.js). It lives in turns of this length, counted in all and not from the
   * last byte: the first from the stream's start, each next one from the end of a vouched response
   * (`vouchedStatus`); a stream whose turn runs out with no answer pending is dropped. So a stranger
   * with no credential holds one of the origin's WebSockets about this long at most, however it spends
   * it (a trickle, a partial body, a 404 or 401 every few seconds; re-audit MED-A).
   */
  tunnelTurnMs: 30000,
  /** The statuses that vouch for a tunnel caller: a success, which every phone route gives only to a caller it authenticated. */
  vouchedStatus: Object.freeze({ min: 200, max: 299 }),
  /** The TLS socket field the request handlers read as the caller's address (net.Socket's). */
  remoteAddressField: 'remoteAddress',
})
/** net.Socket `setTimeout`'s value for "no inactivity timeout". */
export const SOCKET_TIMEOUT = Object.freeze({ none: 0 })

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
 * The Internet path (design §6, owner 2026-12-10: “用 Cloudflare 免费隧道”): a Cloudflare **named** tunnel,
 * run by the supervised cloudflared (TUNNEL), publishes one path on the owner's tunnel hostname and
 * sends it to this loopback-only WebSocket origin. Each phone WebSocket carries the phone's TLS,
 * pinned to this instance's key, and is handed to the phone listener as one more connection, so
 * Cloudflare sees only ciphertext. Loopback only: no firewall prompt, nothing on the LAN.
 * - `path`, `query.id`: the phone dials `wss://<hostname><path>?id=<instance id>` (the QR's
 *   `relay@wss://<hostname>`, the phone contract unchanged from the relay design);
 * - `endpointScheme`: the QR's relay base URL is this scheme + the tunnel hostname;
 * - `serviceScheme`: cloudflared reaches the origin in plain HTTP on loopback (the bytes inside are TLS).
 */
export const TUNNEL_ORIGIN = Object.freeze({
  bindHost: '127.0.0.1',
  anyPort: 0,
  path: '/v1/connect',
  query: Object.freeze({ id: 'id' }),
  endpointScheme: 'wss://',
  serviceScheme: 'http://',
  portSeparator: ':',
  upgradeEvent: 'upgrade',
  connectionEvent: 'connection',
  timeoutEvent: 'timeout',
  errorEvent: 'error',
  closeEvent: 'close',
  dataEvent: 'data',
  endEvent: 'end',
  /**
   * WebSockets open at once: far above one phone's needs (the removed relay's cap), a bound on a
   * stranger who knows the hostname and the id.
   */
  maxSockets: 32,
  /**
   * WebSockets one client address (`clientAddressHeader`) may hold at once: a phone needs a few (an
   * MCP listen stream, a request connection, a token renewal); a quarter of `maxSockets`, so one
   * address alone cannot take every slot and leave the owner's phone a 503.
   */
  maxSocketsPerAddress: 8,
  /**
   * IPv6 text, for the cap's address buckets (tunnel-origin.js `addressBucketOf`): an address counts
   * as its first `prefixGroups` 16-bit groups (a /64, the smallest block a host is handed, RFC 4291
   * §2.5.1 / RFC 6177), written as `<groups>::/64`.
   */
  ipv6: Object.freeze({
    family: 6, groups: 8, prefixGroups: 4, radix: 16, zeroGroup: '0',
    groupSeparator: ':', elision: '::', zoneSeparator: '%', ipv4Tail: '.', prefixSuffix: '::/64',
  }),
  /**
   * Plain (not yet upgraded) connections at once, and how long one may stay silent: cloudflared pools
   * a few origin connections, a stranger could open many and send nothing. Upgraded sockets leave
   * this count (they are bounded by `maxSockets` and the WebSocket idle rule).
   */
  maxPlainConnections: 32,
  plainIdleTimeoutMs: 10000,
  /**
   * The phone's own address, set by Cloudflare's edge on every request it forwards (a client cannot
   * set it through the edge). Every tunnel stream arrives from cloudflared on loopback, so without it
   * all Internet callers would share one address bucket of the token and MCP limits.
   */
  clientAddressHeader: 'cf-connecting-ip',
  /** node:net `isIP`'s answer for a string that is no IP address. */
  notAnIp: 0,
  /** A browser always sends `Origin` on a WebSocket; the phone never does (design §3.3's rule). */
  originHeader: 'origin',
})

/**
 * RFC 6455, server side, as far as the origin needs it (Node has a WebSocket client but no server,
 * and the connector adds no dependency for this, as for its certificate writer): binary and
 * continuation frames are one byte stream (message boundaries mean nothing to TLS), ping is answered,
 * close is echoed, text and unknown opcodes end the socket. `pingIntervalMs`: the origin pings every
 * WebSocket on this period (busy or not: simpler, and a ping is 2 bytes) so Cloudflare's edge does not
 * drop a quiet long-lived MCP listen stream (its idle limit is ~100 s).
 */
export const WEBSOCKET = Object.freeze({
  guid: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',
  version: '13',
  acceptHash: 'sha1',
  keyEncoding: 'base64',
  keyBytes: 16,
  header: Object.freeze({ upgrade: 'upgrade', version: 'sec-websocket-version', key: 'sec-websocket-key' }),
  upgradeToken: 'websocket',
  getMethod: 'GET',
  switching: 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ',
  headEnd: '\r\n\r\n',
  /** A refused upgrade: the status line, then the connection is closed. */
  refusal: Object.freeze({ notFound: 'HTTP/1.1 404 Not Found', badRequest: 'HTTP/1.1 400 Bad Request', forbidden: 'HTTP/1.1 403 Forbidden', busy: 'HTTP/1.1 503 Service Unavailable', tooMany: 'HTTP/1.1 429 Too Many Requests' }),
  /** Header lists (`Upgrade: websocket, …`) are comma-separated. */
  listSeparator: ',',
  refusalTail: '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
  opcode: Object.freeze({ continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa }),
  fin: 0x80,
  rsvMask: 0x70,
  opcodeMask: 0x0f,
  maskBit: 0x80,
  lengthMask: 0x7f,
  length16: 126,
  length64: 127,
  /** The largest length the 16-bit form carries. */
  maxLength16: 0xffff,
  maskKeyBytes: 4,
  /** Control frames carry at most 125 bytes (RFC 6455 §5.5). */
  maxControlBytes: 125,
  /** One frame's payload limit: far above a TLS record (16 KiB + overhead), a bound on a bad peer. */
  maxFrameBytes: 1048576,
  /** `reserved`: codes never sent in a close frame (RFC 6455 §7.4.1); `max`: the highest code a frame may carry. */
  closeCode: Object.freeze({ normal: 1000, protocol: 1002, unsupported: 1003, tooBig: 1009, reserved: Object.freeze([1004, 1005, 1006, 1015]), max: 4999 }),
  pingIntervalMs: 30000,
  /**
   * A peer from which nothing at all arrived (not even a pong) through this many ping intervals is
   * dropped at the next one: Cloudflare keeps a dead WebSocket open, and it would hold a socket slot.
   */
  idlePingIntervals: 2,
  /** Field sizes of a frame head (RFC 6455 §5.2): the 2-byte short head, then a 16- or 64-bit length; a close code is 16-bit. */
  shortHeadBytes: 2,
  u16Bytes: 2,
  u64Bytes: 8,
})

/**
 * The tunnel hostname setting (`phone.tunnelHostname`): a DNS name of at least two labels, each 1–63
 * of `[a-z0-9-]` not starting or ending with `-`, at most 253 characters; compared lowercase.
 */
export const TUNNEL_HOSTNAME = Object.freeze({
  maxLength: 253,
  minLabels: 2,
  labelSeparator: '.',
  label: /^(?!-)[a-z0-9-]{1,63}(?<!-)$/,
})

/**
 * The phone link's Internet state (LINK_STATE) from the supervised cloudflared's (TUNNEL_STATE),
 * while the origin is bound: the phone reaches this computer only once the tunnel is connected.
 */
export const TUNNEL_LINK_STATE = Object.freeze({
  [TUNNEL_STATE.off]: LINK_STATE.starting,
  [TUNNEL_STATE.starting]: LINK_STATE.starting,
  [TUNNEL_STATE.connected]: LINK_STATE.on,
  [TUNNEL_STATE.restarting]: LINK_STATE.failed,
  [TUNNEL_STATE.failed]: LINK_STATE.failed,
})

/** Log lines (`logger.warn(LOG.format, line, code)`): codes only, never a path, a host or cloudflared output. */
export const LOG = Object.freeze({
  format: '%s (%s)',
  tunnelDown: 'phone tunnel: cloudflared is not running; retrying',
  cleanupFailed: 'phone tunnel: removing the generated config failed',
  syncFailed: 'phone pairing: the tunnel could not follow the new phone entry',
  lanFailed: 'phone listener: the LAN bind failed',
  mdnsFailed: 'phone listener: mDNS is unavailable',
  originFailed: 'phone tunnel: the loopback origin could not listen',
  serverFailed: 'phone link: a listening server reported an error; it keeps listening',
  exchangeRollbackFailed: 'phone pairing: removing the entry of a failed exchange failed',
})
