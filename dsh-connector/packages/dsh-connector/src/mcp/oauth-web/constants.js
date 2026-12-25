/**
 * Constants of the connector's browser authorization (task C-OAUTH-WEB; design §5.5a; R-OA-11…20;
 * spike V3-S7b `141ac3b`). Every tunable (lifetimes, CIMD limits, the approval listener's port, retry
 * and headers, the id grammar, the PKCE method, the gate's routes) is K1's and is imported from
 * `../../../mcp-schema`; this file holds only this module's own wire names, protocol grammars,
 * page copy and log lines.
 */
import { AUTHORIZE_EXTENSION, CIMD_LIMITS } from '../../../mcp-schema/index.js'

/**
 * The query parameters of `GET /authorize` [spec: RFC 6749 §4.1.1, RFC 7636 §4.3, RFC 8707 §2],
 * plus K1's extension parameter that carries the agent's own id (R-OA-22; RFC 6749 §3.1 lets an
 * authorization server define request parameters). Each is refused when repeated.
 */
export const AUTHORIZE_PARAM = Object.freeze({
  responseType: 'response_type',
  clientId: 'client_id',
  redirectUri: 'redirect_uri',
  codeChallenge: 'code_challenge',
  codeChallengeMethod: 'code_challenge_method',
  resource: 'resource',
  state: 'state',
  agentId: AUTHORIZE_EXTENSION.agentIdParam,
})

/** The authorization response's query parameters [spec: RFC 6749 §4.1.2, §4.1.2.1; RFC 9207 `iss`]. */
export const RESPONSE_PARAM = Object.freeze({ code: 'code', state: 'state', iss: 'iss', error: 'error' })

/** The token request's form fields the two grants read [spec: RFC 6749 §4.1.3, §6; RFC 7636 §4.5; RFC 8707]. */
export const TOKEN_FIELD = Object.freeze({
  code: 'code',
  codeVerifier: 'code_verifier',
  redirectUri: 'redirect_uri',
  clientId: 'client_id',
  resource: 'resource',
  refreshToken: 'refresh_token',
})

/**
 * The approval form's fields and its two buttons' values (R-OA-11). There is no id field
 * (requirements 1.32 R13): the agent passes its id in the authorization request (AUTHORIZE_PARAM.agentId).
 */
export const FORM_FIELD = Object.freeze({
  request: 'request',
  nonce: 'form',
  token: 'token',
  name: 'name',
  action: 'action',
})
export const FORM_ACTION = Object.freeze({ authorize: 'authorize', cancel: 'cancel' })

/**
 * PKCE grammars [spec: RFC 7636 §4.1 (verifier: 43–128 unreserved characters), §4.2 (an S256
 * challenge is the unpadded base64url of a SHA-256 digest: exactly 43 characters)].
 */
export const PKCE_RULES = Object.freeze({
  verifier: Object.freeze(/^[A-Za-z0-9._~-]{43,128}$/),
  challenge: Object.freeze(/^[A-Za-z0-9_-]{43}$/),
  digestAlgorithm: 'sha256',
  verifierEncoding: 'ascii',
  challengeEncoding: 'base64url',
})

/** How codes, refresh tokens, access tokens, pending ids and form nonces are minted and held. */
export const SECRET_ENCODING = Object.freeze({
  // The opaque value's text form (RFC 6749 §A: any visible ASCII; base64url needs no URL escaping).
  value: 'base64url',
  // Every text the module hashes or reads from a body is UTF-8.
  text: 'utf8',
  // OAuthTokenStore keys: lowercase hex SHA-256 (64 characters, K1 WIRE.digestHexChars), the
  // convention agreed with C-OAUTH through Fishball (2026-11-14), so a bearer the verifier hashes
  // finds the access token this module stored.
  digest: 'hex',
})

/** The HTTP request and response facts of the CIMD and JWKS JSON fetches (R-OA-13; CIMD draft §4.4). */
export const CIMD_HTTP = Object.freeze({
  method: 'GET',
  accept: 'application/json',
  // `application/json` or any `+json` type, with optional parameters.
  jsonType: Object.freeze(/^application\/([a-z0-9.+-]*\+)?json\s*(;|$)/i),
  okStatus: 200,
  // Every fetch opens its own connection to the addresses just checked: a pooled keep-alive socket
  // would reach an address no check of this fetch ran on.
  agent: false,
  // Redirects are refused, never followed (R-OA-13).
  redirectStatuses: Object.freeze({ min: 300, max: 399 }),
  headers: Object.freeze({ accept: 'accept', contentType: 'content-type', cacheControl: 'cache-control' }),
  // RFC 9111 §5.2.2: these forbid reuse of the stored response without revalidation.
  noReuseDirectives: Object.freeze(/(^|,)\s*(no-store|no-cache|private)\s*(=|,|$)/i),
  maxAge: Object.freeze(/(^|,)\s*max-age\s*=\s*"?(\d+)"?\s*(,|$)/i),
  // The document's fields this module reads [spec: CIMD draft §4.1].
  clientIdField: 'client_id',
  clientNameField: 'client_name',
  redirectUrisField: 'redirect_uris',
  authMethodField: 'token_endpoint_auth_method',
  authMethodsField: 'token_endpoint_auth_methods_supported',
  jwksUriField: 'jwks_uri',
})

/**
 * Addresses a CIMD or JWKS fetch never connects to, checked after resolution (R-OA-13; [spec] CIMD
 * draft §6.5; S7b's list): unspecified, private (RFC 1918), shared CGNAT, loopback, link-local,
 * IETF-protocol, benchmarking, multicast and reserved IPv4; unspecified, loopback, unique-local,
 * link-local and multicast IPv6. Node's BlockList also matches an IPv4-mapped IPv6 address against
 * the IPv4 rules, so `::ffff:127.0.0.1` is refused too. The IPv6 forms that carry an IPv4 address
 * whose real destination this check cannot see are refused whole (Fishball 2026-11-14, review item
 * B, beyond S7b's list; as DSH's own dsh-web-fetch-http does): IPv4-compatible `::/96`, NAT64
 * `64:ff9b::/96` (RFC 6052), 6to4 `2002::/16` (RFC 3056) and SIIT `::ffff:0:0:0/96` (RFC 6145).
 * Documentation ranges are deliberately not listed: they are not private, and S7b's simulated
 * public client host used one.
 */
export const BLOCKED_SUBNETS = Object.freeze({
  ipv4: Object.freeze([
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ]),
  ipv6: Object.freeze([
    ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
    ['::', 96], ['64:ff9b::', 96], ['2002::', 16], ['::ffff:0:0:0', 96],
  ]),
  family: Object.freeze({ ipv4: 'ipv4', ipv6: 'ipv6' }),
})

/** Why a CIMD fetch or validation failed (internal only: the page shows one message, never these). */
export const CIMD_REFUSAL = Object.freeze({
  clientIdInvalid: 'client-id-invalid',
  unresolvable: 'unresolvable',
  privateAddress: 'private-address',
  redirect: 'redirect',
  status: 'status',
  notJson: 'not-json',
  tooLarge: 'too-large',
  timeout: 'timeout',
  fetchFailed: 'fetch-failed',
  documentInvalid: 'document-invalid',
  clientIdMismatch: 'client-id-mismatch',
  clientNameMissing: 'client-name-missing',
  redirectUrisInvalid: 'redirect-uris-invalid',
  secretNotAllowed: 'secret-not-allowed',
  jwksUriInvalid: 'jwks-uri-invalid',
})

/**
 * The JWKS fetch (RFC 7523 §3, RFC 7517): a key set can be larger than a CIMD document, but uses
 * the same 3 s time bound, 1 day cache cap and 256-entry cache as CIMD. `maxKeys` caps signature
 * attempts on an attacker-supplied key set.
 */
export const JWKS_LIMITS = Object.freeze({
  maxBytes: 64 * 1024,
  timeoutMs: CIMD_LIMITS.timeoutMs,
  maxCacheMs: CIMD_LIMITS.maxCacheMs,
  cacheEntriesMax: CIMD_LIMITS.cacheEntriesMax,
  maxKeys: 32,
})

/** Why a JWKS fetch or validation failed (internal diagnostics only, never shown to a client). */
export const JWKS_REFUSAL = Object.freeze({
  urlInvalid: 'jwks-url-invalid',
  unresolvable: 'jwks-unresolvable',
  privateAddress: 'jwks-private-address',
  redirect: 'jwks-redirect',
  status: 'jwks-status',
  notJson: 'jwks-not-json',
  tooLarge: 'jwks-too-large',
  timeout: 'jwks-timeout',
  fetchFailed: 'jwks-fetch-failed',
  documentInvalid: 'jwks-invalid',
})

/**
 * The agents that may sign in at the token endpoint with `private_key_jwt` (the user, 2026-12-25).
 * Verifying an assertion fetches the caller's own client document and key set before anything is
 * proved, so a client that is not listed is refused with nothing fetched. The approval page's
 * documents are not limited by this list.
 * - clientIds: the exact addresses of the agent's own client documents (`client_id`)
 * - keyOrigins: where that document's `jwks_uri` may point
 * - source: the agent's own documentation the entry was taken from (read 2026-12-25)
 */
export const SIGNED_CLIENTS = Object.freeze([
  // ChatGPT: one stable document, or one per connection (`/oauth/{callback_id}/client.json`). "The
  // JWKS is served from `/oauth/jwks.json` on the metadata origin."
  Object.freeze({
    clientIds: Object.freeze([/^https:\/\/chatgpt\.com\/oauth\/(?:[A-Za-z0-9_-]+\/)?client\.json$/]),
    keyOrigins: Object.freeze(['https://chatgpt.com']),
    source: 'https://developers.openai.com/plugins/build/auth.md',
  }),
])

/**
 * `private_key_jwt` client assertions (RFC 7523 §2.2, §3; OIDC Core §9; RFC 7515/7517/7519).
 * Only asymmetric JWS algorithms tied to a JWK key type are accepted: `none` and HMAC are refused
 * so a published public key can never be used as a shared verification secret.
 */
export const ASSERTION_RULES = Object.freeze({
  type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
  parts: 3,
  segment: Object.freeze({ header: 0, payload: 1, signature: 2 }),
  base64url: Object.freeze(/^[A-Za-z0-9_-]+$/),
  encoding: 'base64url',
  textEncoding: 'utf8',
  algorithms: Object.freeze({
    RS256: Object.freeze({ kty: 'RSA', hash: 'sha256' }),
    RS384: Object.freeze({ kty: 'RSA', hash: 'sha384' }),
    RS512: Object.freeze({ kty: 'RSA', hash: 'sha512' }),
    PS256: Object.freeze({ kty: 'RSA', hash: 'sha256', pss: true }),
    PS384: Object.freeze({ kty: 'RSA', hash: 'sha384', pss: true }),
    PS512: Object.freeze({ kty: 'RSA', hash: 'sha512', pss: true }),
    ES256: Object.freeze({ kty: 'EC', hash: 'sha256', crv: 'P-256', dsaEncoding: 'ieee-p1363' }),
    ES384: Object.freeze({ kty: 'EC', hash: 'sha384', crv: 'P-384', dsaEncoding: 'ieee-p1363' }),
    ES512: Object.freeze({ kty: 'EC', hash: 'sha512', crv: 'P-521', dsaEncoding: 'ieee-p1363' }),
    EdDSA: Object.freeze({ kty: 'OKP', hash: null, crv: Object.freeze(['Ed25519', 'Ed448']) }),
  }),
  keyUse: 'sig',
  keyOp: 'verify',
  claims: Object.freeze({ issuer: 'iss', subject: 'sub', audience: 'aud', expires: 'exp', jti: 'jti', issuedAt: 'iat' }),
  header: Object.freeze({ alg: 'alg', kid: 'kid' }),
  // Replay cache bound: at most this many live jtis are remembered, expired ones pruned first.
  maxJtiEntries: 4096,
})

/** URL facts of the redirect and approval-origin rules. */
export const URL_RULES = Object.freeze({
  querySeparator: '?',
  fragment: '#',
  rootPath: '/',
  // `<scheme>//<authority>`, as C-OAUTH's `originOf` returns it.
  origin: Object.freeze(/^([a-z][a-z0-9+.-]*:)\/\/(.+)$/i),
  // An authority's host (a bracketed IPv6 literal or a name) and optional port.
  authority: Object.freeze(/^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/),
  schemeSeparator: '//',
  portSeparator: ':',
  // A URL authority without a port uses its scheme's default (RFC 9110 §4.2).
  defaultPorts: Object.freeze({ 'http:': 80, 'https:': 443 }),
  // IPv4 loopback is the whole 127.0.0.0/8 (RFC 1122 §3.2.1.3), not only 127.0.0.1.
  ipv4Loopback: Object.freeze(/^127(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/),
})

/** A FailureLimiter key needs an address; a socket that already closed has none (never shared with a real address). */
export const ADDRESS = Object.freeze({ unknown: 'unknown' })

/** Response facts of the approval listener beyond K1's APPROVAL_LISTENER.headers. */
export const PAGE_HTTP = Object.freeze({
  contentType: Object.freeze({ 'content-type': 'text/html; charset=utf-8' }),
  locationHeader: 'location',
  fetchSiteHeader: 'sec-fetch-site',
  // A browser's own marker of a cross-site form POST (S7b: refused 403 with the form nonce check).
  crossSite: 'cross-site',
})

/**
 * The page's copy (R-OA-11, R-OA-12, R-OA-15; S7b's wording). English only, as the rest of the
 * connector's server-side text. `{…}` slots are filled by `page.js` after HTML escaping.
 */
export const PAGE_TEXT = Object.freeze({
  lang: 'en',
  // The line above the title beside the connector's mark (UI-POLISH-D): the connector's Plugins
  // card title (locale/en.json meta.title), so the page names what is asking.
  brand: 'Fishball connector',
  title: 'Authorize {client} (unverified)',
  errorTitle: 'Authorization error',
  client: 'Client: {client} (unverified), client id host {host}.',
  redirectHost: 'Redirect host: {host}.',
  localhostOnly: 'Warning: this client only redirects to this computer (localhost). Any program on it could claim this name.',
  dsh: 'DSH: {dsh}, {resource}.',
  rights: 'Authorizing gives this agent full manager rights over this DSH\'s sessions, delegated approvals and questions included.',
  oneAgent: 'One token, one agent: a token can be used for one agent only.',
  tokenLabel: 'Token',
  nameLabel: 'Name (optional)',
  authorize: 'Authorize',
  cancel: 'Cancel',
  invalidToken: 'This token is not valid.',
  enterToken: 'Enter a token.',
  rateLimited: 'Too many attempts. Wait a minute and try again.',
  alreadyPaired: 'This token is already used by an agent. Create a new token in the connector\'s settings.',
  boundTo: 'Bound to {name}, last seen {lastSeen}.',
  neverSeen: 'never',
  // The id is the agent's, never typed here (R-OA-22): the one its authorization request passed, or
  // the id derived from its client id URL when it passed none, so the copy names neither source.
  idInvalid: 'id-invalid: the id this agent connects with must be 1-64 characters of A-Z, a-z, 0-9, _ or -.',
  idTaken: 'id-taken: another agent on this DSH already uses the id this agent connects with.',
  nameInvalid: 'name-invalid: the name must be 1-64 characters with no control or invisible characters.',
  nameTaken: 'name-taken: another agent on this DSH already uses this name.',
  // R-OA-15's wording.
  expired: 'This request has expired, start again from your agent.',
  badClient: 'The client id is not a valid client metadata document URL, or its document could not be used.',
  badRedirect: 'The redirect URI is not registered for this client.',
  // A pending-request cap is full (security review 2026-12-08 F1): the new request is refused, so
  // pages already open stay usable.
  busy: 'Too many authorization requests are open for this client or on this DSH. Finish or wait out an open one, then start again from your agent.',
})

/**
 * HTML attributes of the page (R-OA-11: the token is masked, never autofilled or echoed). Browsers
 * ignore `autocomplete="off"` on a password input, so the token field asks for `new-password`,
 * which they never fill (Fishball 2026-11-14, review item C); the other fields keep `off`.
 */
export const FORM_INPUT = Object.freeze({
  password: 'password',
  text: 'text',
  hidden: 'hidden',
  autocompleteOff: 'off',
  autocompleteNewPassword: 'new-password',
})
export const PAGE_ROLE = Object.freeze({ alert: 'alert', note: 'note' })

/** Background log lines (never a token, code, id, name or URL; diagnostic codes only). */
export const LOG = Object.freeze({
  format: '%s (%s)',
  bindFailed: 'approval listener: could not bind its port; status approval-port-in-use',
  handlerFailed: 'approval listener: a request failed',
  listenerFailed: 'approval listener: a bind or close failed',
  assertionRefused: 'client assertion: refused',
})

/** Programming-error messages (wiring misuse, never shown to a client). */
export const MISUSE = Object.freeze({
  port: 'fishball approval listener: the port must be an integer from 0 to 65535',
})

/**
 * The approval listener's status (R-OA-20, AUTH-DT-09 "Status"): `ok` while open; K1's
 * CONNECTOR_STATUS.approvalPortInUse while it cannot bind (any listen error, Fishball 2026-11-14,
 * item 11). The status column is C-WIRE's; it reads this.
 */
export const LISTENER_STATUS = Object.freeze({ ok: 'ok' })

/**
 * RFC 4648 §6 base32 as DERIVED_AGENT_ID uses it: each 5 bits of the digest's 8-bit bytes picks one
 * character of DERIVED_AGENT_ID.alphabet (`agent-id.js`).
 */
export const BASE32 = Object.freeze({ bitsPerByte: 8, bitsPerChar: 5 })

/** Node event names the listener (net.Server) and the CIMD request (ClientRequest) handle. */
export const SERVER_EVENT = Object.freeze({ error: 'error', listening: 'listening' })

/** The TCP port range a port setting must fall in. */
export const PORT_RANGE = Object.freeze({ min: 0, max: 65535 })
