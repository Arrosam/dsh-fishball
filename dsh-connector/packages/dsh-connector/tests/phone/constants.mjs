/**
 * Vocabulary for the phone cases after the token-first redesign (docs/design/zero-config-pairing/ARCH.md §1, §4, §5,
 * §8; the lead's items 1, 2 and 5, 2026-12-11): the QR v1 payload, the ticket redemption and the tunnel door's route
 * map, what the redesign removed (the zero-config machinery, then the named tunnel, the Public MCP URL and the
 * Connection mode), and the one phone setting left (phone.cloudflared).
 *
 * Product values are the design's and the requirements' (expected values, written here once), or K1's (`mcp-schema`).
 * The modules' own layout (SUBJECT) is the surface the lead relayed; nothing else of `src/phone/`,
 * `src/tokens/registry.js`, `src/mcp/oauth/token-endpoint.js` or `src/settings-page/` is read. The rest is fixture
 * data and harness timing, which are not product values.
 */
import path from 'node:path'
import { REPO } from 'dsh-connector-test-helpers/legacy'
import {
  CLIENT_AUTH, FAILURE_LIMIT, HOSTS, HTTP_STATUS, OAUTH_ERROR, OAUTH_METADATA, PATHS, SCOPE, TOKEN_RESPONSE_HEADERS, TOKEN_VALUE,
  oauthUrls, tokenResponse,
} from '../../mcp-schema/index.js'

export { CLIENT_AUTH, FAILURE_LIMIT, HOSTS, HTTP_STATUS, OAUTH_ERROR, OAUTH_METADATA, PATHS, SCOPE, TOKEN_RESPONSE_HEADERS, TOKEN_VALUE, oauthUrls, tokenResponse }

const CONNECTOR = path.join(REPO, 'packages', 'dsh-connector')
const SRC = path.join(CONNECTOR, 'src')

/** The relayed module surface (task brief M3, 2026-12-09; token-first items 1, 2 and 5). */
export const SUBJECT = Object.freeze({
  phone: path.join(SRC, 'phone', 'index.js'),
  phoneConstants: path.join(SRC, 'phone', 'constants.js'),
  qr: path.join(SRC, 'phone', 'qr.js'),
  /** The quick-tunnel supervisor (item 3): createTunnel, hostnameIn. */
  tunnel: path.join(SRC, 'phone', 'tunnel.js'),
  redeem: path.join(SRC, 'phone', 'redeem.js'),
  routes: path.join(SRC, 'phone', 'routes.js'),
  httpIndex: path.join(SRC, 'mcp', 'http', 'index.js'),
  exports: Object.freeze({
    phone: Object.freeze(['createPhoneRedemption', 'doorRoutes', 'pairingPayload', 'qrSvg']),
    /** The tunnel door's route map (item 2): src/phone/routes.js, re-exported by src/phone/index.js. */
    routes: Object.freeze(['doorRoutes']),
    qr: Object.freeze(['pairingPayload', 'qrSvg']),
    redeem: Object.freeze(['createPhoneRedemption']),
    httpIndex: Object.freeze(['createHostTrust', 'createRequestGate']),
    phoneConstants: Object.freeze([]),
    /** What item 3 adds to src/phone/index.js (the lead's R1–R3, R5, 2026-12-11). */
    item3: Object.freeze(['createTunnel', 'TUNNEL_REASON', 'TUNNEL_STATE', 'createTunnelDoor', 'createRequestMarks', 'tunnelAwareGate', 'tunnelGateFor', 'createPhone']),
    tunnel: Object.freeze(['createTunnel', 'hostnameIn']),
  }),
  /** The token endpoint's shared-pipeline route maker (design §5.3 "one implementation, two routes"). */
  formRoute: 'formRoute',
  /** A DSH WebRoute's kind for an exact path. */
  exactRoute: 'exact',
})

/** The settings' phone section after item 5 (R5.1): one optional field, cloudflared. */
export const PHONE_SETTINGS = Object.freeze({
  section: 'phone',
  fields: Object.freeze(['cloudflared']),
  /** The four keys item 5 removed: a stored profile may still carry them; nothing reads them. */
  removedFields: Object.freeze(['publicMcpUrl', 'tunnelCredentialsFile', 'connection', 'tunnelHostname']),
  /** The state route's phone block key (removed by item 5, R5.3; back with item 3, R7: {tunnel, cloudflaredSet}). */
  stateKey: 'phone',
  /** Each state entry's marker (task brief D; kept). */
  entryKey: 'phone',
})

/** Pairing (design §4, §5.2; ARCH §4, §5). */
export const PAIRING = Object.freeze({
  label: 'Fishball Mobile',
  /** qrcode's call the design names (§5.2: an SVG string, error correction M). */
  qrOptions: Object.freeze({ type: 'svg', errorCorrectionLevel: 'M' }),
  /** An SVG document: optional whitespace and XML prolog, then the svg element. */
  svgStart: /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b/,
  /** The pinned QR drawer, imported for real by the QR rows (a missing package fails the run, never a skip). */
  qrcode: 'qrcode',
})

/**
 * The QR payload v1 and the installed app's published parsing rules (item 1, R1.1; ARCH §1, §4), restated here as
 * the independent decoder of qr-cases.mjs.
 */
export const QR_V1 = Object.freeze({
  prefix: 'fishball://pair?',
  scheme: 'fishball:',
  host: 'pair',
  version: '1',
  /** The fields in their fixed order. */
  field: Object.freeze({ version: 'v', mcp: 'mcp', token: 't', name: 'n' }),
  order: Object.freeze(['v', 'mcp', 't', 'n']),
  mcpScheme: 'https:',
  /** A quick-tunnel-like host (fixture). */
  tunnelHost: 'abc-def.trycloudflare.com',
})

/**
 * The phone module after item 3 (the lead's R8, 2026-12-11, superseding item 5's "exactly the four"): the four the
 * token-first flow kept plus what item 3 brings back (the quick-tunnel supervisor, the door, the request marks, the
 * tunnel gate, createPhone), and what stays gone — files, exports of src/phone/index.js and of src/phone/constants.js.
 * listen.js and gate.js are item 3's again (the door's listen step and the tunnel gate), so item 1's list no longer
 * names them; tunnel.js is back as the quick-tunnel supervisor.
 */
export const PHONE_SURFACE = Object.freeze({
  exports: Object.freeze(['createPhoneRedemption', 'doorRoutes', 'pairingPayload', 'qrSvg', ...SUBJECT.exports.item3]),
  removedExports: Object.freeze([
    'createPairingCodes', 'createPairingExchange', 'createTunnelOrigin', 'createPhoneLink', 'openPhoneIdentity', 'createMdnsResponder',
    'LINK_STATE', 'PAIRING_STATE', 'PAIR_REFUSAL', 'tunnelHostnameOf', 'phoneAwareGate', 'phoneGateFor', 'virtualHostOf',
  ]),
  removedFiles: Object.freeze(['codes.js', 'exchange.js', 'tunnel-origin.js', 'link.js', 'identity.js', 'cert.js', 'addresses.js', 'mdns.js']),
  /** What item 5 removed and item 3 does not bring back (R8): the named tunnel's Public MCP URL and vocabulary. */
  item5: Object.freeze({
    removedFiles: Object.freeze(['public-url.js']),
    removedExports: Object.freeze(['parsePublicMcpUrl', 'tunnelHostnameOf', 'CONNECTION_MODE', 'READY_REASON', 'PHONE_PATHS', 'originService']),
    /** src/phone/constants.js still exports none of these. */
    removedConstants: Object.freeze(['READY_REASON', 'CONNECTION_MODE', 'PUBLISHING_MODES', 'TUNNEL_CONFIG', 'ORIGIN_SERVICE', 'HOME_PREFIX']),
  }),
  dir: path.join(SRC, 'phone'),
  /** src/tokens/index.js no longer exports this; the registry has no createPhone (R1.5). */
  removedTokenExport: 'PHONE_TOKEN',
  removedRegistryMember: 'createPhone',
})

/** The redemption endpoint (design §5.3; ARCH §5). */
export const REDEEM = Object.freeze({
  /** T4: the error_description of an id another entry holds. */
  idTaken: 'id-taken',
  /** The success body beyond K1's token fields. */
  extraKeys: Object.freeze(['client_id', 'name', 'mcp_url']),
  clientId: 'client_id',
  clientSecret: 'client_secret',
  basic: 'Basic',
  bearer: 'Bearer',
})

/** The settings page's former Pair phone route (task brief D), removed by item 1 (R1.6). */
export const PAIR_ROUTE = Object.freeze({
  path: '/api/dsh-connector/phone/pair',
  key: 'phonePair',
  /** An unregistered path beside it, the control the removed route must answer like. */
  unregistered: '/api/dsh-connector/phone/fbtest-unregistered',
})

/** HTTP's own vocabulary (RFC 9110, RFC 6749 §2.3.1), not product values. */
export const HTTP = Object.freeze({
  post: 'POST',
  get: 'GET',
  contentType: 'content-type',
  cacheControl: 'cache-control',
  allow: 'allow',
  authorization: 'authorization',
  origin: 'origin',
  form: 'application/x-www-form-urlencoded',
  jsonType: 'application/json',
  basicSeparator: ':',
})

/** The listener trust facts the redemption world's gate uses (K1b GateListenerFacts.approvalPort). */
export const TRUST = Object.freeze({ approvalPort: 47615 })

/** Fixture data: not product values. */
export const FIXTURE = Object.freeze({
  t0: Date.UTC(2026, 11, 9),
  dshName: 'Studio DSH',
  agentId: 'fbm-0123456789abcdef',
  otherAgentId: 'fbm-fedcba9876543210',
  thirdAgentId: 'fbm-third',
  badIds: Object.freeze([['dot', 'fbm.1'], ['space', 'fbm 1'], ['65 chars', 'a'.repeat(65)], ['slash', 'a/b'], ['non-ASCII', 'é']]),
  edgeIds: Object.freeze([['1 char', 'a'], ['64 chars', 'a'.repeat(64)]]),
  nameClash: 'FISHBALL MOBILE',
  trustedHost: 'fb.example',
  untrustedHost: 'evil.example',
  foreignOrigin: 'https://evil.example',
})

/**
 * The wired connector (connector-world): a DSH started with --trusted-host wire-tunnel.example (worker.mjs). The four
 * removed phone keys are still stored in its profile (item 5, R5.1: a stored profile carrying them still loads).
 */
export const WIRE = Object.freeze({
  scenario: 'phone',
  publicMcpUrl: 'https://wire-tunnel.example/api/agent/mcp',
  host: 'wire-tunnel.example',
  /** A credentials file that does not exist (a removed key's value, fixture). */
  missingCredentials: '/nonexistent/fbtest-phone-creds.json',
  mcpProbe: Object.freeze({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} }),
  mcpAccept: 'application/json, text/event-stream',
  /** A path beside the OAuth routes that nothing registers (the control of a retired route). */
  unregisteredPath: '/api/agent/oauth/fbtest-unregistered',
})

/** The four removed phone keys, as an old profile stored them (fixture values, "valid" by the old rules). */
export const LEGACY_PHONE = Object.freeze({
  publicMcpUrl: WIRE.publicMcpUrl,
  connection: 'internet',
  tunnelHostname: 'fbtest-legacy-tunnel.example',
})

/**
 * The quick-tunnel supervisor (token-first item 3, the lead's R1, 2026-12-11): what it writes and runs, its timing
 * and its status vocabulary, written here as the requirement spells them (expected values, not read from src/).
 */
export const QUICK_TUNNEL = Object.freeze({
  tempPrefix: 'dsh-connector-tunnel-',
  configFile: 'config.yml',
  configText: 'no-autoupdate: true\n',
  configMode: 0o600,
  args: (config, service) => ['tunnel', '--no-autoupdate', '--grace-period', '3s', '--config', config, '--url', service],
  stdio: Object.freeze(['ignore', 'ignore', 'pipe']),
  rmOptions: Object.freeze({ recursive: true, force: true }),
  readyMarker: 'Registered tunnel connection',
  hostSuffix: '.trycloudflare.com',
  readyTimeoutMs: 30000,
  backoff: Object.freeze({ firstMs: 1000, factor: 2, maxMs: 60000, stableMs: 60000 }),
  stopGraceMs: 5000,
  signal: Object.freeze({ stop: 'SIGTERM', kill: 'SIGKILL' }),
  /** Node's spawn error code for a missing program. */
  missing: 'ENOENT',
  /** The default program when phone.cloudflared is unset or blank (R5). */
  defaultProgram: 'cloudflared',
  /** The service the tunnel points at: the door's loopback URL (R5). */
  serviceOf: (port) => 'http://127.0.0.1:' + port,
})

/** status().state values (R1). */
export const TUNNEL_STATE = Object.freeze({ off: 'off', starting: 'starting', ready: 'ready', restarting: 'restarting', failed: 'failed' })
/** status().reason values (R1; door-unavailable is createPhone's, R5). */
export const TUNNEL_REASON = Object.freeze({
  exited: 'exited', missing: 'cloudflared-missing', spawnFailed: 'spawn-failed', config: 'config-unwritable', noHostname: 'no-hostname', doorUnavailable: 'door-unavailable',
})
/** The status of a supervisor that runs nothing. */
export const TUNNEL_OFF = Object.freeze({ state: TUNNEL_STATE.off, reason: null, hostname: null, since: null, restarts: 0 })

/** The tunnel door (R2). */
export const DOOR = Object.freeze({
  listenHost: '127.0.0.1',
  loopbackPeers: Object.freeze(['127.0.0.1', '::1', '::ffff:127.0.0.1']),
  callerHeader: 'cf-connecting-ip',
  maxInFlight: 32,
  maxInFlightPerAddress: 8,
  retryAfter: '1',
  state: Object.freeze({ closed: 'closed', open: 'open', failed: 'failed' }),
  /** Node's server timers the door sets against slowloris (ARCH §3.1). */
  timers: Object.freeze({ headersMs: 10000, requestMs: 30000, keepAliveMs: 5000 }),
})

/** The settings page's phone QR route (R6) and createPhone's answers (R5). */
export const PHONE_QR = Object.freeze({
  path: '/api/dsh-connector/phone/qr',
  notExposable: 'not-exposable',
  exposed: 'exposed',
  conflict: 409,
  keys: Object.freeze(['entryKey', 'value']),
})

/** The v1 payload the requirement spells (R5; the same rule as qr-cases.mjs). */
export const payloadOf = ({ mcpUrl, token, dshName }) => QR_V1.prefix + 'v=' + QR_V1.version + '&mcp=' + encodeURIComponent(mcpUrl) + '&t=' + encodeURIComponent(token) + '&n=' + encodeURIComponent(dshName)
/** Fixture data of the item 3 unit rows: not product values. */
export const TUNNEL_FIXTURE = Object.freeze({
  tmpdir: '/fbtest-tmp',
  program: '/opt/fbtest/bin/cloudflared',
  otherProgram: '/opt/fbtest/bin/cloudflared-2',
  service: 'http://127.0.0.1:47101',
  otherService: 'http://127.0.0.1:47102',
  hostname: 'fbtest-abc-123.trycloudflare.com',
  otherHostname: 'fbtest-def-456.trycloudflare.com',
  exitCode: 1,
  spawnClose: -2,
  failedWrite: 'fbtest: scripted file failure',
  doorPort: 47201,
  dshName: 'Studio DSH & Co',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" data-fbtest="qr"/>',
})
