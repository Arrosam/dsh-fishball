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
  relay: Object.freeze({ file: file('relay'), names: Object.freeze(['isRelayUrl', 'relayEndpoint', 'helloText', 'socketStream', 'createRelayLink']) }),
  exchange: Object.freeze({ file: file('exchange'), names: Object.freeze(['createPairingExchange']) }),
  link: Object.freeze({ file: file('link'), names: Object.freeze(['createPhoneLink']) }),
  index: Object.freeze({ file: file('index'), names: Object.freeze(['createPhone', 'createPairingCodes', 'createPhoneLink', 'CONNECTION_MODE', 'PAIR_REFUSAL', 'PAIRING_STATE', 'LINK_STATE']) }),
  codesMembers: Object.freeze(['issue', 'take', 'paired', 'restore', 'drop', 'list', 'pending', 'close']),
  linkMembers: Object.freeze(['configure', 'endpoints', 'gate', 'identity', 'status', 'close']),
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

/** §6.4: the relay protocol. */
export const RELAY = Object.freeze({
  hostPath: '/v1/host',
  acceptPath: '/v1/accept',
  helloPrefix: 'fishball-relay-host-v1:',
  message: Object.freeze({ challenge: 'challenge', hello: 'hello', ready: 'ready', open: 'open' }),
  backoff: Object.freeze({ firstMs: 1000, factor: 2, maxMs: 60000 }),
  state: Object.freeze({ starting: 'starting', on: 'on', failed: 'failed', off: 'off' }),
  hash: 'sha256',
})

/** Settings (§6.3): the phone section's new fields. */
export const ZCP_SETTINGS = Object.freeze({ connection: 'connection', relayUrl: 'relayUrl', defaultConnection: 'auto' })

/** Fixture data: not product values. */
export const ZF = Object.freeze({
  t0: Date.UTC(2026, 11, 10, 9, 0, 0),
  instanceId: '0b6f2d1e-3c4a-4f5b-8e9d-112233445566',
  otherInstanceId: '9a8b7c6d-5e4f-4a3b-9c2d-aabbccddeeff',
  lanA: '192.168.1.20',
  lanB: '10.0.0.7',
  port: 47321,
  otherPort: 47322,
  relayUrl: 'wss://relay.example/fishball',
  otherRelayUrl: 'wss://relay2.example/base',
  dshName: 'Studio DSH',
  unicodeDshName: 'Studio DSH & ünï/?=#,@',
  agentId: 'fbm-0123456789abcdef',
  otherAgentId: 'fbm-fedcba9876543210',
  badIds: Object.freeze([['empty', ''], ['dot', 'fbm.1'], ['space', 'fbm 1'], ['65 chars', 'a'.repeat(65)], ['slash', 'a/b'], ['non-ASCII', 'é']]),
  edgeIds: Object.freeze([['1 char', 'a'], ['64 chars', 'a'.repeat(64)]]),
  approvalPort: 47615,
  nonce: 'bm9uY2UtZmJ0ZXN0',
  stream: 'fbtest-stream-1',
  wrongCode: 'AAAAAAAAAAAAAAAAAAAAAA',
  loopback: '127.0.0.1',
  foreignHost: 'evil.example',
  foreignOrigin: 'https://evil.example',
  unknownPath: '/api/agent/elsewhere',
  /** A path beside the exchange that no listener registers (the control of an unregistered route). */
  unknownOauthPath: '/api/agent/oauth/fbtest-unregistered',
  guiPaths: Object.freeze(['/', '/api/dsh-connector/settings/state']),
})

/** Harness timing (ms): not product values. */
export const ZWAIT = Object.freeze({ eventuallyMs: 5000, pollMs: 20, socketMs: 4000 })