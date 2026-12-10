/**
 * Expected values of the zero-config pairing cases (docs/design/connector-mcp-qr/zero-config-pairing.md, the
 * approved design; the lead's relay of the module surface, 2026-12-10). Product values are the design's, written
 * here once; the rest is fixture data or harness timing, marked as such. Nothing of src/phone/ is read beyond the
 * export names in ZCP_SUBJECT.
 */
import path from 'node:path'
import { REPO } from 'dsh-connector-test-helpers/legacy'
import { HTTP_STATUS, OAUTH_ERROR, PATHS, REQUEST_GATE } from '../../mcp-schema/index.js'

export { HTTP_STATUS, OAUTH_ERROR, PATHS, REQUEST_GATE }

const PHONE_SRC = path.join(REPO, 'packages', 'dsh-connector', 'src', 'phone')
const file = (name) => path.join(PHONE_SRC, name + '.js')

/** The relayed module surface (one row per module: file and the exports a case needs). */
export const ZCP_SUBJECT = Object.freeze({
  cert: Object.freeze({ file: file('cert'), names: Object.freeze(['selfSignedCertificate', 'fingerprintOf']) }),
  identity: Object.freeze({ file: file('identity'), names: Object.freeze(['createIdentityStore']) }),
  addresses: Object.freeze({ file: file('addresses'), names: Object.freeze(['lanAddresses']) }),
  codes: Object.freeze({ file: file('codes'), names: Object.freeze(['createPairingCodes']) }),
  qr: Object.freeze({ file: file('qr'), names: Object.freeze(['pairingPayload', 'endpointText']) }),
  mdns: Object.freeze({ file: file('mdns'), names: Object.freeze(['encodeName', 'serviceNames', 'responsePacket', 'questionsOf', 'asksFor', 'createMdnsResponder']) }),
  gate: Object.freeze({ file: file('gate'), names: Object.freeze(['createRequestMarks', 'phoneAwareGate', 'phoneGateFor', 'virtualHostOf']) }),
  origin: Object.freeze({ file: file('tunnel-origin'), names: Object.freeze(['createTunnelOrigin', 'acceptKeyOf', 'encodeFrame', 'decodeFrame', 'webSocketStream', 'addressBucketOf']) }),
  exchange: Object.freeze({ file: file('exchange'), names: Object.freeze(['createPairingExchange']) }),
  link: Object.freeze({ file: file('link'), names: Object.freeze(['createPhoneLink']) }),
  listen: Object.freeze({ file: file('listen'), names: Object.freeze(['listenOn']) }),
  index: Object.freeze({ file: file('index'), names: Object.freeze(['createPhone', 'createPairingCodes', 'createPhoneLink', 'createTunnelOrigin', 'tunnelHostnameOf', 'CONNECTION_MODE', 'PAIR_REFUSAL', 'PAIRING_STATE', 'LINK_STATE']) }),
  codesMembers: Object.freeze(['issue', 'take', 'paired', 'restore', 'drop', 'list', 'pending', 'close']),
  linkMembers: Object.freeze(['configure', 'endpoints', 'gate', 'identity', 'origin', 'status', 'close']),
  originMembers: Object.freeze(['listen', 'port', 'service', 'close']),
})

/** §3.2: the certificate and the fingerprint. */
export const CERT = Object.freeze({
  subject: 'CN=fishball',
  notAfterIso: '9999-12-31T23:59:59.000Z',
  pemHeader: '-----BEGIN CERTIFICATE-----',
  keyPemHeader: '-----BEGIN PRIVATE KEY-----',
  curve: 'prime256v1',
  keyType: 'ec',
  /** X.509 v3: [0] EXPLICIT INTEGER 2. */
  v3Version: Buffer.from([0xa0, 0x03, 0x02, 0x01, 0x02]),
  /** ecdsa-with-SHA256, 1.2.840.10045.4.3.2, as a DER OID. */
  ecdsaSha256Oid: Buffer.from([0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]),
  /** base64url (no padding) of a 32-byte SHA-256. */
  fingerprintPattern: /^[A-Za-z0-9_-]{43}$/,
  hash: 'sha256',
  /** Harness: certificates made to hit a random leading-byte edge (about 1 in 256 each) with near certainty. */
  sampleSize: 3000,
  spki: Object.freeze({ type: 'spki', format: 'der' }),
  /** R8 (the lead, 2026-12-11): notBefore = now - 1 day, UTCTime through 2049, GeneralizedTime from 2050 (RFC 5280 §4.1.2.5). */
  backdateMs: 86400000,
  utcTimeTag: 0x17,
  generalizedTimeTag: 0x18,
  lastUtcTimeYear: 2049,
  uuidPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
})

/** §4 / §5: the one-time code. */
export const CODE = Object.freeze({
  bytes: 16,
  ttlMs: 300000,
  pairedVisibleMs: 300000,
  pattern: /^[A-Za-z0-9_-]{22}$/,
  state: Object.freeze({ waiting: 'waiting', paired: 'paired' }),
})

/** §4: QR v2. */
export const QR2 = Object.freeze({
  prefix: 'fishball://pair?v=2',
  version: '2',
  keys: Object.freeze(['v', 'id', 'eps', 'fp', 'code', 'n']),
  listSeparator: ',',
  typeSeparator: '@',
  /** The payload as the design spells it, every value encodeURIComponent-ed. */
  payload: ({ instanceId, endpoints, fingerprint, code, dshName }) => 'fishball://pair?v=2'
    + '&id=' + encodeURIComponent(instanceId)
    + '&eps=' + encodeURIComponent(endpoints.map((e) => e.type + '@' + e.address).join(','))
    + '&fp=' + encodeURIComponent(fingerprint)
    + '&code=' + encodeURIComponent(code)
    + '&n=' + encodeURIComponent(dshName),
})

/** §6.3: connection modes and endpoint types. */
export const MODE = Object.freeze({ auto: 'auto', lan: 'lan', internet: 'internet' })
export const ENDPOINT = Object.freeze({ lan: 'lan', relay: 'relay' })
export const PAIR_ANSWER = Object.freeze({
  keys: Object.freeze(['ok', 'pairingId', 'payload', 'svg', 'expiresAt', 'endpoints', 'dshName']),
  noEndpoint: 'no-endpoint',
  operationFailed: 'operation-failed',
})
export const LINK = Object.freeze({ off: 'off', starting: 'starting', on: 'on', failed: 'failed', unavailable: 'unavailable' })

/** §5: the exchange's decision table answers. */
export const EXCHANGE = Object.freeze({
  invalidRequest: 'invalid_request',
  invalidClient: 'invalid_client',
  invalidGrant: 'invalid_grant',
  idTaken: 'id-taken',
  codeField: 'code',
  clientIdField: 'client_id',
  clientSecretField: 'client_secret',
  label: 'Fishball Mobile',
  /** §5 Success: the 200 body's fields. */
  successKeys: Object.freeze(['access_token', 'token_type', 'expires_in', 'scope', 'client_id', 'name', 'mcp_url', 'client_secret']),
  /** §8 step 8: the renewal grant; any other grant is refused on the phone listener. */
  renewGrant: 'client_credentials',
  otherGrant: 'authorization_code',
})

/** §3.5: mDNS. */
export const MDNS = Object.freeze({
  service: '_fishball._tcp.local',
  instance: (id) => 'fishball-' + id + '._fishball._tcp.local',
  host: (id) => 'fishball-' + id + '.local',
  txt: (id) => Object.freeze(['v=2', 'id=' + id]),
  responseFlags: 0x8400,
  type: Object.freeze({ A: 1, PTR: 12, TXT: 16, AAAA: 28, SRV: 33, ANY: 255 }),
  ttl: Object.freeze({ PTR: 4500, TXT: 4500, SRV: 120, A: 120 }),
  group: '224.0.0.251',
  port: 5353,
  state: Object.freeze({ off: 'off', on: 'on', failed: 'failed' }),
})

/** §3.3: the phone listener's Host rule. */
export const PHONE_HOST = Object.freeze({
  virtualSuffix: '.fishball.invalid',
  surfaces: Object.freeze(['mcp', 'token']),
  routes: Object.freeze([PATHS.mcp, PATHS.token, PATHS.pairExchange]),
})

/**
 * §6.2: the tunnel origin (a loopback WebSocket origin the Cloudflare tunnel publishes). The phone dials
 * `wss://<tunnel host>/v1/connect?id=<instance id>`; the QR lists `relay@wss://<tunnel host>`; cloudflared reaches the
 * origin as `http://127.0.0.1:<port>`.
 */
export const TUNNEL_ORIGIN = Object.freeze({
  path: '/v1/connect',
  idParam: 'id',
  loopback: '127.0.0.1',
  service: (port) => 'http://127.0.0.1:' + port,
  endpoint: (host) => 'wss://' + host,
  /** The ingress path regex the design spells for the origin rule. */
  pathRegex: '^(/v1/connect)$',
})

/** RFC 6455 as the origin applies it (design §6.2 "Stream"; the lead's relay of the limits, 2026-12-10). */
export const WS = Object.freeze({
  guid: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',
  version: '13',
  keyBytes: 16,
  /** RFC 6455 §1.3's own example. */
  rfcKey: 'dGhlIHNhbXBsZSBub25jZQ==',
  rfcAccept: 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=',
  op: Object.freeze({ continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa }),
  /** Opcodes RFC 6455 reserves: the lowest and highest of the data and the control ranges. */
  unknownOps: Object.freeze([0x3, 0x7, 0xb, 0xf]),
  rsv: Object.freeze([['RSV1', 0x40], ['RSV2', 0x20], ['RSV3', 0x10]]),
  closeCode: Object.freeze({ normal: 1000, protocol: 1002, unsupported: 1003, tooBig: 1009 }),
  maxControlPayload: 125,
  maxPayload: 1048576,
  /** The length-field boundaries (7-bit, 16-bit, 64-bit forms). */
  len7Max: 125,
  len16Marker: 126,
  len16Max: 65535,
  len64Marker: 127,
  pingIntervalMs: 30000,
  /** The lead, 2026-12-11: at most this many WebSockets at once; one more upgrade is refused 503. */
  maxSockets: 32,
  /**
   * The lead, 2026-12-11 (R1): at most this many WebSockets at once from one client address (cf-connecting-ip); one
   * more from that address is refused 429; the overall cap is judged first.
   */
  maxSocketsPerAddress: 8,
  /** Close codes a peer may not send (RFC 6455 §7.4: below 1000, reserved 1005 / 1006, above 4999). */
  invalidCloseCodes: Object.freeze([999, 1004, 1005, 1006, 1015, 5000]),
  /** The edges of the codes a peer may send (RFC 6455 §7.4.1–7.4.2). */
  validCloseCodes: Object.freeze([1000, 1003, 1007, 1014, 3000, 4999]),
  status: Object.freeze({ switching: 101, badRequest: 400, forbidden: 403, notFound: 404, tooMany: 429, unavailable: 503 }),
  /** The lead, 2026-12-11 (audit round, R4a): a peer that sent no frame through this many pings is dropped at the next tick. */
  idlePings: 2,
  /** R4c: at most this many connections not yet upgraded at once; one more is destroyed at once. */
  maxPlainConnections: 32,
  /** R4c: a connection not yet upgraded and inactive this long is destroyed. */
  plainIdleMs: 10000,
})

/**
 * R1 (the lead, 2026-12-11): the edge's client address header. An upgrade must carry a node:net isIP address there; the
 * accepted stream's remoteAddress is exactly that value. Addresses are documentation ranges (fixture data).
 */
export const CLIENT_IP = Object.freeze({
  header: 'cf-connecting-ip',
  v4: '203.0.113.7',
  otherV4: '198.51.100.23',
  v6: '2001:db8::7',
  mapped: '::ffff:203.0.113.7',
  /** Fixture: the i-th of many distinct client addresses (TEST-NET-3), for the caps across addresses. */
  nth: (i) => '203.0.113.' + (100 + i),
  /** Fixture (MED-A): the i-th distinct address inside the /64 `prefix64` (documentation range 2001:db8::/32). */
  inPrefix: (i) => '2001:db8:1:2:0:0:0:' + (i + 1).toString(16),
  prefix64: '2001:db8:1:2::/64',
  /** Fixture: an address in the next /64. */
  nextPrefix: '2001:db8:1:3::1',
  /**
   * MED-A: [row, address, its per-address cap bucket]. IPv4 → itself; IPv6 → its /64 as the first 4 groups in
   * lowercase hex without leading zeros + '::/64'; an IPv6 with a dotted IPv4 tail stays as written.
   */
  buckets: Object.freeze([
    ['IPv4', '203.0.113.7', '203.0.113.7'],
    ['IPv4 other', '198.51.100.23', '198.51.100.23'],
    ['IPv6 uncompressed, upper case, leading zeros', '2001:0DB8:0001:0002:FFFF:0000:0000:0001', '2001:db8:1:2::/64'],
    ['IPv6 elided tail, upper case, leading zeros (the relay example)', '2001:0DB8:0001:0002:ffff::1', '2001:db8:1:2::/64'],
    ['IPv6 compressed inside the prefix', '2001:db8::1', '2001:db8:0:0::/64'],
    ['IPv6 elision spanning the prefix end', '2001:db8:1::2:3', '2001:db8:1:0::/64'],
    ['IPv6 loopback', '::1', '0:0:0:0::/64'],
    ['IPv6 unspecified', '::', '0:0:0:0::/64'],
    ['IPv6 mixed-case groups with leading zeros', '2001:0db8:00A0:000b::', '2001:db8:a0:b::/64'],
    ['IPv6 link-local upper case', 'FE80::ABCD', 'fe80:0:0:0::/64'],
    ['/64 first address', '2001:db8:1:2::', '2001:db8:1:2::/64'],
    ['/64 last address', '2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:db8:1:2::/64'],
    ['next /64 first address', '2001:db8:1:3::', '2001:db8:1:3::/64'],
    ['previous /64 last address', '2001:db8:1:1:ffff:ffff:ffff:ffff', '2001:db8:1:1::/64'],
    ['dotted IPv4 tail', '::ffff:1.2.3.4', '::ffff:1.2.3.4'],
    ['dotted IPv4 tail, upper case', '::FFFF:1.2.3.4', '::FFFF:1.2.3.4'],
    ['dotted IPv4 tail after full groups', '2001:db8:1:2:3:4:1.2.3.4', '2001:db8:1:2:3:4:1.2.3.4'],
  ]),
  /** [row, value]: not an IP address for node:net isIP. */
  invalid: Object.freeze([
    ['empty', ''],
    ['a word', 'phone'],
    ['with a port', '203.0.113.7:443'],
    ['octet 256', '203.0.113.256'],
    ['three octets', '203.0.113'],
    ['bracketed IPv6', '[2001:db8::7]'],
    ['two addresses', '203.0.113.7, 198.51.100.23'],
  ]),
})

/** R2 / R3 (the lead, 2026-12-11): the phone listener's limits. */
export const PHONE_LISTENER = Object.freeze({
  maxConnections: 32,
  /**
   * Re-audit MED-A (the lead, 2026-12-11): a tunnel stream lives in turns of this, each counted in total from its start
   * (bytes do not extend it). The first starts at accept(); a new one starts only when a vouched (2xx) response finishes.
   * At a turn's end the stream is dropped unless a wholly arrived request's response is still open; that response's end
   * then starts a new turn when vouched, else drops the stream at once.
   */
  tunnelTurnMs: 30000,
  /** MED-A: the statuses that vouch for the caller (every phone route answers 2xx only to an authenticated caller). */
  vouchedStatus: Object.freeze({ min: 200, max: 299 }),
  /** Fixture: 2xx statuses inside the vouched range (HTTP_STATUS names neither). */
  otherVouched: Object.freeze({ accepted: 202, noContent: 204 }),
})

/** R3 (the lead, 2026-12-11): a listening server's later 'error' is logged as logger.warn(format, serverFailed, code). */
export const LOG = Object.freeze({
  format: '%s (%s)',
  serverFailed: 'phone link: a listening server reported an error; it keeps listening',
})

/** §6.3: the link's Internet state while the origin is bound, from the supervised cloudflared's state. */
export const TUNNEL_LINK = Object.freeze({ off: 'starting', starting: 'starting', connected: 'on', restarting: 'failed', failed: 'failed' })

/** Settings (§6.3): the phone section's new fields. */
export const ZCP_SETTINGS = Object.freeze({ connection: 'connection', tunnelHostname: 'tunnelHostname', defaultConnection: 'auto' })

/**
 * §6.3 / the lead's relay of tunnelHostnameOf: a hostname of at least two labels, each 1–63 of [a-z0-9-] not starting or
 * ending with '-', at most 253 characters in all, no scheme, port or path; trimmed and lowercased. Built here from
 * those rules (fixture data).
 */
const label = (n, c = 'a') => c.repeat(n)
export const HOSTNAME = Object.freeze({
  /** [row, value, expected] */
  valid: Object.freeze([
    ['two labels', 'phone.example.org', 'phone.example.org'],
    ['shortest (two 1-char labels)', 'a.b', 'a.b'],
    ['upper case', 'Phone.Example.ORG', 'phone.example.org'],
    ['padded', '  phone.example.org\t', 'phone.example.org'],
    ['inner hyphen and digits', 'ph-1.ex4mple.org', 'ph-1.ex4mple.org'],
    ['punycode label', 'xn--bcher-kva.example', 'xn--bcher-kva.example'],
    ['label of 63', label(63) + '.example', label(63) + '.example'],
    ['253 in all', [label(63), label(63), label(63), label(61)].join('.'), [label(63), label(63), label(63), label(61)].join('.')],
  ]),
  invalid: Object.freeze([
    ['one label', 'localhost'],
    ['label of 64', label(64) + '.example'],
    ['254 in all', [label(63), label(63), label(63), label(62)].join('.')],
    ['leading hyphen', '-phone.example.org'],
    ['trailing hyphen', 'phone-.example.org'],
    ['empty label', 'phone..example.org'],
    ['trailing dot', 'phone.example.org.'],
    ['leading dot', '.phone.example.org'],
    ['underscore', 'pho_ne.example.org'],
    ['non-ASCII', 'phöne.example.org'],
    ['inner space', 'phone .example.org'],
    ['scheme', 'wss://phone.example.org'],
    ['https scheme', 'https://phone.example.org'],
    ['port', 'phone.example.org:443'],
    ['path', 'phone.example.org/v1/connect'],
    ['user', 'user@phone.example.org'],
  ]),
  unset: Object.freeze([['undefined', undefined], ['null', null], ['empty', ''], ['spaces', '   '], ['number', 42], ['object', Object.freeze({})]]),
})

/** Fixture data: not product values. */
export const ZF = Object.freeze({
  t0: Date.UTC(2026, 11, 10, 9, 0, 0),
  instanceId: '0b6f2d1e-3c4a-4f5b-8e9d-112233445566',
  otherInstanceId: '9a8b7c6d-5e4f-4a3b-9c2d-aabbccddeeff',
  lanA: '192.168.1.20',
  lanB: '10.0.0.7',
  port: 47321,
  otherPort: 47322,
  /** A relay endpoint's address as the QR lists it (wss://<tunnel host>). */
  relayUrl: 'wss://relay.example',
  tunnelHost: 'phone.example.org',
  otherTunnelHost: 'phone2.example.org',
  originPort: 47901,
  tunnelCredentials: '/Users/owner/.cloudflared/fbtest-zcp.json',
  publicMcpUrl: 'https://dsh.example.org/api/agent/mcp',
  publicHost: 'dsh.example.org',
  dshName: 'Studio DSH',
  unicodeDshName: 'Studio DSH & ünï/?=#,@',
  agentId: 'fbm-0123456789abcdef',
  otherAgentId: 'fbm-fedcba9876543210',
  badIds: Object.freeze([['empty', ''], ['dot', 'fbm.1'], ['space', 'fbm 1'], ['65 chars', 'a'.repeat(65)], ['slash', 'a/b'], ['non-ASCII', 'é']]),
  edgeIds: Object.freeze([['1 char', 'a'], ['64 chars', 'a'.repeat(64)]]),
  approvalPort: 47615,
  wrongCode: 'AAAAAAAAAAAAAAAAAAAAAA',
  loopback: '127.0.0.1',
  foreignHost: 'evil.example',
  foreignOrigin: 'https://evil.example',
  unknownPath: '/api/agent/elsewhere',
  /** A path beside the exchange that no listener registers (the control of an unregistered route). */
  unknownOauthPath: '/api/agent/oauth/fbtest-unregistered',
  guiPaths: Object.freeze(['/', '/api/dsh-connector/settings/state']),
  /** R3: the code of a server error after listening (an accept failure). */
  acceptErrorCode: 'EMFILE',
  /** R5: the on-link interface of the mDNS cases (fake asker 192.0.2.99 of zcp-fakes.mjs is inside it). */
  mdnsLink: Object.freeze({ address: '192.0.2.10', netmask: '255.255.255.0', asker: '192.0.2.99' }),
})

/** Harness timing (ms): not product values. */
export const ZWAIT = Object.freeze({ eventuallyMs: 5000, pollMs: 20, socketMs: 4000, quietMs: 100 })