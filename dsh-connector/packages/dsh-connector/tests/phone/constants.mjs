/**
 * Vocabulary for the M3 phone cases (docs/design/connector-mcp-qr/README.md §3–§6, §9): the Public
 * MCP URL rule, the shared host trust, the tunnel's origin service, generated config and
 * supervisor, the phone readiness / sync / pairing, the QR payload, and the redemption route.
 *
 * Product values are the design's and the task brief's (expected values, written here once), or
 * K1's (`mcp-schema`). The modules' own layout (SUBJECT) is the surface the lead relayed; nothing
 * else of `src/phone/`, `src/tokens/registry.js`, `src/mcp/oauth/token-endpoint.js` or
 * `src/settings-page/` is read. The rest is fixture data and harness timing, which are not product
 * values.
 */
import path from 'node:path'
import { REPO } from 'dsh-connector-test-helpers/legacy'
import {
  CLIENT_AUTH, FAILURE_LIMIT, HOSTS, HTTP_STATUS, OAUTH_ERROR, OAUTH_ERROR_STATUS, OAUTH_METADATA, PATHS, RATE_LIMITS, REQUEST_GATE, SCOPE, TOKEN_RESPONSE_HEADERS, TOKEN_VALUE,
  authorizationServerMetadata, oauthErrorBody, oauthUrls, tokenResponse,
} from '../../mcp-schema/index.js'

export {
  CLIENT_AUTH, FAILURE_LIMIT, HOSTS, HTTP_STATUS, OAUTH_ERROR, OAUTH_ERROR_STATUS, OAUTH_METADATA, PATHS, RATE_LIMITS, REQUEST_GATE, SCOPE, TOKEN_RESPONSE_HEADERS, TOKEN_VALUE,
  authorizationServerMetadata, oauthErrorBody, oauthUrls, tokenResponse,
}

const CONNECTOR = path.join(REPO, 'packages', 'dsh-connector')
const SRC = path.join(CONNECTOR, 'src')

/** The relayed module surface (task brief M3, 2026-12-09). */
export const SUBJECT = Object.freeze({
  phone: path.join(SRC, 'phone', 'index.js'),
  publicUrl: path.join(SRC, 'phone', 'public-url.js'),
  tunnel: path.join(SRC, 'phone', 'tunnel.js'),
  qr: path.join(SRC, 'phone', 'qr.js'),
  redeem: path.join(SRC, 'phone', 'redeem.js'),
  gate: path.join(SRC, 'mcp', 'http', 'gate.js'),
  httpIndex: path.join(SRC, 'mcp', 'http', 'index.js'),
  exports: Object.freeze({
    phone: Object.freeze(['parsePublicMcpUrl', 'originService', 'PHONE_PATHS', 'createPhone', 'createTunnel', 'READY_REASON', 'TUNNEL_STATE', 'TUNNEL_REASON']),
    publicUrl: Object.freeze(['parsePublicMcpUrl']),
    tunnel: Object.freeze(['configText', 'createTunnel']),
    qr: Object.freeze(['pairingPayload', 'qrSvg']),
    redeem: Object.freeze(['createPhoneRedemption']),
    gate: Object.freeze(['createHostTrust', 'createRequestGate']),
    httpIndex: Object.freeze(['createHostTrust', 'createRequestGate']),
  }),
  /** createTunnel's answer and createPhone's answer. */
  tunnelMembers: Object.freeze(['configure', 'status', 'close']),
  phoneMembers: Object.freeze(['state', 'sync', 'pair']),
  /** The token endpoint's shared-pipeline route maker (design §5.3 "one implementation, two routes"). */
  formRoute: 'formRoute',
  /** A DSH WebRoute's kind for an exact path. */
  exactRoute: 'exact',
})

/** The settings' phone section (design §3.3): config path and its three optional fields. */
export const PHONE_SETTINGS = Object.freeze({
  section: 'phone',
  fields: Object.freeze(['publicMcpUrl', 'tunnelCredentialsFile', 'cloudflared']),
  /** Zero-config pairing (zero-config-pairing.md §6.3, §6.4): the Connection mode (default auto) and the optional tunnel hostname. */
  zeroConfigDefaults: Object.freeze({ connection: 'auto', tunnelHostname: undefined }),
  /** The state route's phone block key (task brief D). */
  stateKey: 'phone',
  /** Each state entry's marker (task brief D). */
  entryKey: 'phone',
})

/** Design §3.3: the Public MCP URL rule. */
export const PUBLIC_URL = Object.freeze({
  valid: 'https://dsh.example.org/api/agent/mcp',
  validHost: 'dsh.example.org',
  withPort: 'https://h.example:8443/api/agent/mcp',
  withPortHost: 'h.example:8443',
  withPortHostname: 'h.example',
  /** Unset: not a string, or blank. */
  unset: Object.freeze([
    ['undefined', undefined], ['null', null], ['number', 42], ['boolean', true], ['object', Object.freeze({})], ['array', Object.freeze([])],
    ['empty', ''], ['spaces', '   '], ['tab and newline', '\t\n'],
  ]),
  /** Set but invalid (one row per class). */
  invalid: Object.freeze([
    ['http scheme', 'http://dsh.example.org/api/agent/mcp'],
    ['other scheme', 'ftp://dsh.example.org/api/agent/mcp'],
    ['trailing slash', 'https://dsh.example.org/api/agent/mcp/'],
    ['upper-case path', 'https://dsh.example.org/api/agent/MCP'],
    ['root path', 'https://dsh.example.org/'],
    ['no path', 'https://dsh.example.org'],
    ['other path', 'https://dsh.example.org/api/agent/oauth/token'],
    ['longer path', 'https://dsh.example.org/api/agent/mcp/x'],
    ['query', 'https://dsh.example.org/api/agent/mcp?a=1'],
    ['empty query', 'https://dsh.example.org/api/agent/mcp?'],
    ['fragment', 'https://dsh.example.org/api/agent/mcp#x'],
    ['empty fragment', 'https://dsh.example.org/api/agent/mcp#'],
    ['user', 'https://user@dsh.example.org/api/agent/mcp'],
    ['user and password', 'https://user:pw@dsh.example.org/api/agent/mcp'],
    ['unparseable', 'not a url'],
    ['relative', '/api/agent/mcp'],
  ]),
  /** The parse answers (task brief A.1). */
  unsetAnswer: Object.freeze({ set: false, valid: false }),
  invalidAnswer: Object.freeze({ set: true, valid: false }),
})

/** Host trust (design §3.3, gate.js hostTrust; task brief A.2). The listener is non-loopback TLS so that only the Host decides. */
export const TRUST = Object.freeze({
  facts: Object.freeze({ host: '192.0.2.10', secure: true, trustedHosts: Object.freeze(['tunnel.example', 'pinned.example:8443']) }),
  approvalPort: 47615,
  /** [row, authority, trusted] */
  table: Object.freeze([
    ['loopback localhost', 'localhost', true],
    ['loopback localhost, port', 'localhost:1234', true],
    ['loopback v4', '127.0.0.1', true],
    ['loopback v4, port', '127.0.0.1:80', true],
    ['loopback v6', '[::1]', true],
    ['loopback v6, port', '[::1]:8080', true],
    ['bind address', '192.0.2.10', true],
    ['bind address, port', '192.0.2.10:47615', true],
    ['port-less entry', 'tunnel.example', true],
    ['port-less entry, a port', 'tunnel.example:443', true],
    ['port-less entry, another port', 'tunnel.example:8443', true],
    ['entry with port, exact', 'pinned.example:8443', true],
    ['entry with port, bare host', 'pinned.example', false],
    ['entry with port, other port', 'pinned.example:9443', false],
    ['unknown host', 'evil.example', false],
    ['unknown host, port', 'evil.example:8443', false],
    ['subdomain of an entry', 'sub.tunnel.example', false],
    ['suffix of an entry', 'eviltunnel.example', false],
    ['other loopback address', '127.0.0.2', false],
    ['other address', '192.0.2.11', false],
    ['empty', '', false],
    ['userinfo', 'user@tunnel.example', false],
    ['userinfo on loopback', 'user@localhost', false],
    ['path', 'tunnel.example/x', false],
    ['leading space', ' tunnel.example', false],
    ['trailing space', 'tunnel.example ', false],
    ['inner space', 'tunnel .example', false],
  ]),
})

/** originService (design §3.2 "its bound address, 127.0.0.1 for a wildcard bind"). */
export const ORIGIN = Object.freeze({
  port: 47999,
  wildcards: Object.freeze([['empty', ''], ['0.0.0.0', '0.0.0.0'], ['::', '::'], ['[::]', '[::]'], ['undefined', undefined]]),
  wildcardAuthority: '127.0.0.1',
  /** [row, host, expected authority] */
  kept: Object.freeze([['localhost', 'localhost', 'localhost'], ['127.0.0.1', '127.0.0.1', '127.0.0.1'], ['IPv6 ::1', '::1', '[::1]']]),
  scheme: Object.freeze({ plain: 'http', tls: 'https' }),
  service: (scheme, authority, port) => `${scheme}://${authority}:${port}`,
})

/**
 * K1 PATHS of the phone routes the M3 rule publishes (design §3.2 table), in the brief's order. The lead, 2026-12-11
 * (audit round, R7): the QR v1 ticket route is gone, so PATHS.ticket is no longer published (it stays in K1).
 */
export const PHONE_PATH_LIST = Object.freeze([PATHS.mcp, PATHS.token, PATHS.protectedResourcePrefix + PATHS.mcp, PATHS.authorizationServerPrefix + PATHS.issuer])

/** The generated cloudflared config (design §3.2; task brief A.4). */
export const CONFIG = Object.freeze({
  tunnelKey: 'tunnel',
  credentialsKey: 'credentials-file',
  ingressKey: 'ingress',
  originRequestKey: 'originRequest',
  noTlsVerifyKey: 'noTLSVerify',
  catchAll: 'http_status:404',
  ruleKeys: Object.freeze(['hostname', 'path', 'service']),
  /** Paths the published rule must refuse (exact match only; the dot is literal). */
  notPublished: Object.freeze([
    '/', '', '/api/agent/mcpx', '/api/agent/mcp/', '/x/api/agent/mcp', '/api/agent/oauth', '/api/agent/oauth/tokens', '/api/agent/oauth/ticketx', PATHS.ticket,
    '/.well-knownXoauth-protected-resource/api/agent/mcp', '/Xwell-known/oauth-authorization-server/api/agent/oauth',
    '/.well-known/oauth-protected-resource/api/agent/mcpx', '/api/agentXmcp', '/api/dsh-connector/settings/state', '/api/agent/mcp/api/agent/mcp',
  ]),
  /** cloudflared's own checker (optional rows, skipped when it is not on PATH). */
  cloudflared: 'cloudflared',
  validateArgs: (file) => ['tunnel', '--config', file, 'ingress', 'validate'],
  ruleArgs: (file, url) => ['tunnel', '--config', file, 'ingress', 'rule', url],
  matchedRule: (n) => new RegExp(`Matched rule #${n}\\b`),
  publishedRule: 0,
  catchAllRule: 1,
  tempPrefix: 'fbtest-phone-cf-',
  configFile: 'config.yml',
  probeScheme: 'https://',
})

/** The tunnel supervisor's frozen values (task brief A.5; src/phone/constants.js TUNNEL, written here from the brief). */
export const TUNNEL = Object.freeze({
  backoff: Object.freeze({ firstMs: 1000, factor: 2, maxMs: 60000, stableMs: 60000 }),
  stopGraceMs: 5000,
  signal: Object.freeze({ stop: 'SIGTERM', kill: 'SIGKILL' }),
  connectedMarker: 'Registered tunnel connection',
  credentialsIdField: 'TunnelID',
  /** Review 2026-12-09: cloudflared gets a 3 s grace of its own, inside the supervisor's stop grace. */
  args: (configFile, tunnelId) => ['tunnel', '--no-autoupdate', '--grace-period', '3s', '--config', configFile, 'run', tunnelId],
  /** Review 2026-12-09: an unfinished stderr line is kept to its last this many characters. */
  maxPendingChars: 4096,
  configMode: 0o600,
  configFile: 'config.yml',
})
export const TUNNEL_STATE = Object.freeze({ off: 'off', starting: 'starting', connected: 'connected', restarting: 'restarting', failed: 'failed' })
export const TUNNEL_REASON = Object.freeze({ exited: 'exited', missing: 'cloudflared-missing', spawnFailed: 'spawn-failed', credentials: 'credentials-unreadable', config: 'config-unwritable' })
export const TUNNEL_OFF = Object.freeze({ state: TUNNEL_STATE.off, reason: null, restarts: 0 })

/** Readiness (design §3.3 Pair phone enabled; task brief A.6), in precedence order. */
export const READY_REASON = Object.freeze({ noUrl: 'no-public-url', invalidUrl: 'invalid-public-url', untrusted: 'host-not-trusted', noCredentials: 'no-credentials' })
export const PHONE_STATE_KEYS = Object.freeze(['publicMcpUrl', 'valid', 'host', 'trusted', 'credentialsSet', 'ready', 'reason', 'tunnel'])

/** Pairing (design §4, §5.2). The v1 payload and the M3 answer shape were superseded by zero-config pairing (zcp-constants.mjs QR2, PAIR_ANSWER). */
export const PAIRING = Object.freeze({
  label: 'Fishball Mobile',
  /** qrcode's call the design names (§5.2: an SVG string, error correction M). */
  qrOptions: Object.freeze({ type: 'svg', errorCorrectionLevel: 'M' }),
  svgStart: '<svg',
  operationFailed: 'operation-failed',
  defaultProgram: 'cloudflared',
  homePrefix: '~/',
  qrcode: 'qrcode',
  /** Why a QR row fails when qrcode does not resolve (a test-run failure, never a skip: see zcp-subject.mjs requireQrcode). */
  qrcodeNotInstalled: 'the pinned dependency qrcode is not installed in this checkout: run npm install',
})

/** The redemption endpoint (design §5.3). */
export const REDEEM = Object.freeze({
  /** The success body beyond K1's token fields. */
  extraKeys: Object.freeze(['client_id', 'name', 'mcp_url']),
  clientId: 'client_id',
  clientSecret: 'client_secret',
  basic: 'Basic',
  bearer: 'Bearer',
})

/** Settings-page phone route (task brief D). */
export const PAIR_ROUTE = Object.freeze({
  path: '/api/dsh-connector/phone/pair',
  key: 'phonePair',
  ok: 200,
  conflict: 409,
  serverError: 500,
})

/** HTTP's own vocabulary (RFC 9110, RFC 6749 §2.3.1), not product values. */
export const HTTP = Object.freeze({
  post: 'POST',
  get: 'GET',
  put: 'PUT',
  contentType: 'content-type',
  cacheControl: 'cache-control',
  allow: 'allow',
  authorization: 'authorization',
  origin: 'origin',
  date: 'date',
  form: 'application/x-www-form-urlencoded',
  jsonType: 'application/json',
  noStore: /\bno-store\b/i,
  json: /^application\/json\b/i,
  basicSeparator: ':',
})

/** Fixture data: not product values. */
export const FIXTURE = Object.freeze({
  t0: Date.UTC(2026, 11, 9),
  tmpdir: '/fbtest-tmp',
  tunnelId: 'fbtest-tunnel-0001',
  otherTunnelId: 'fbtest-tunnel-0002',
  /** A credentials path and hostname that must never be logged (design §3.2). */
  credentialsFile: '/Users/owner/.cloudflared/fbtest-secret-creds.json',
  otherCredentialsFile: '/Users/owner/.cloudflared/fbtest-other-creds.json',
  hostname: 'fbtest-secret-host.example.org',
  otherHostname: 'fbtest-other-host.example.org',
  program: '/opt/fbtest/bin/cloudflared',
  service: 'http://127.0.0.1:47999',
  stderrSecret: 'fbtest-stderr-secret-line',
  /** A credentials path YAML would misread unquoted. */
  awkwardCredentialsFile: '/Users/o w/.cloudflared/a: b #c.json',
  notJson: '{TunnelID: oops',
  noIdJson: JSON.stringify({ AccountTag: 'fbtest-account' }),
  emptyIdJson: JSON.stringify({ TunnelID: '' }),
  errno: Object.freeze({ missing: 'ENOENT', denied: 'EACCES', spawnClose: -2 }),
  exitCode: 1,
  failedWrite: 'fbtest: the write failed',
  listener: Object.freeze({ host: '0.0.0.0', port: 47999, secure: false }),
  dshName: 'Studio DSH',
  unicodeDshName: 'Studio DSH & ünï/?=#',
  /** A '~/' credentials setting and the part after it. */
  homeCredentials: '~/.cloudflared/fbtest.json',
  homeRest: '.cloudflared/fbtest.json',
  tildeInside: '/srv/~/fbtest.json',
  blanks: Object.freeze([['empty', ''], ['spaces', '   '], ['undefined', undefined]]),
  agentId: 'fbm-0123456789abcdef',
  otherAgentId: 'fbm-fedcba9876543210',
  thirdAgentId: 'fbm-third',
  badIds: Object.freeze([['dot', 'fbm.1'], ['space', 'fbm 1'], ['65 chars', 'a'.repeat(65)], ['slash', 'a/b'], ['non-ASCII', 'é']]),
  edgeIds: Object.freeze([['1 char', 'a'], ['64 chars', 'a'.repeat(64)]]),
  nameClash: 'FISHBALL MOBILE',
  trustedHost: 'fb.example',
  untrustedHost: 'evil.example',
  foreignOrigin: 'https://evil.example',
  tempPrefix: 'fbtest-phone-',
  ownerLabel: 'Agent A',
})

/** The wired connector (connector-world): a DSH started with --trusted-host wire-tunnel.example (worker.mjs). */
export const WIRE = Object.freeze({
  scenario: 'phone',
  publicMcpUrl: 'https://wire-tunnel.example/api/agent/mcp',
  host: 'wire-tunnel.example',
  /** A credentials file that does not exist: the tunnel fails before any spawn, so no cloudflared runs. */
  missingCredentials: '/nonexistent/fbtest-phone-creds.json',
  mcpProbe: Object.freeze({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} }),
  mcpAccept: 'application/json, text/event-stream',
  /** A path beside the OAuth routes that nothing registers (the control of a retired route). */
  unregisteredPath: '/api/agent/oauth/fbtest-unregistered',
})

/** Harness timing (ms): not product values. */
export const WAIT = Object.freeze({ testMs: 60000, eventuallyMs: 5000, pollMs: 20 })