/**
 * The token endpoint and the two metadata documents (task C-OAUTH; K1b `GrantRegistry` /
 * `GrantHandler`; R-OA-01, R-OA-02, R-OA-03, R-OA-17, R-TOK-02, R-TOK-06; design §5.5).
 *
 * One token request, in order (nothing past a refusal runs):
 * 1. `RequestGate.check(req, 'token')`: 405, 403 (`Host`, `Origin`), 503 (C-HTTP's gate). A `Host`
 *    the gate passed but no origin can be built from is 403 too.
 * 2. `client_secret` or `access_token` in the URL query: 400 `invalid_request` (R-TOK-02, RFC 6750
 *    §2.3). Before the body is read, so a secret in the URL is refused even with a valid form.
 * 3. The body: the form media type, at most TOKEN_ENDPOINT_LIMITS.formBodyBytes, no repeated
 *    parameter (RFC 6749 §3.2), else 400 `invalid_request`. An empty value counts as omitted (§3.1).
 * 4. Client authentication: two methods at once is 400 `invalid_request` (§2.3).
 * 5. RATE_LIMITS.tokenRequestsPerWindow per (address, client id), counting **granted** requests
 *    only: a refused request never adds to it, so a stranger naming another client's id cannot
 *    fill it. It bounds how many tokens one client mints (the access-token map's memory).
 * 6. `grant_type`: missing is 400 `invalid_request`; with no handler 400 `unsupported_grant_type`.
 * 6a. A signed client assertion (`private_key_jwt`) makes the handler fetch the caller's own address
 *    before anything can be proved, so those requests share
 *    RATE_LIMITS.tokenRequestsPerAddressPerWindow per address, counted before the handler. A client
 *    id that was granted a token this way since the start is exempt: a flood never locks it out.
 * 7. The grant's handler. A success is written at once: a valid credential is never refused by
 *    FAILURE_LIMIT or by the address ceiling (X-SEC X-03, C-WIRE-2, security review 2026-12-08
 *    F1), so a stranger's requests on a shared address (loopback, the user's tunnel) never lock out
 *    another client, the hosted agent included. A counted failure is answered with FAILURE_LIMIT's
 *    429 while its key or address is already limited (uncounted), else recorded and written
 *    unchanged (Fishball 2026-11-14), with `WWW-Authenticate: Basic` on `invalid_client` after
 *    Basic. A throw is 500 `server_error`. FAILURE_LIMIT's values are kept (#19, #21).
 * The address ceiling (RATE_LIMITS.tokenRequestsPerAddressPerWindow) counts every **refused**
 * request of an address (steps 2–4, 6 and 7) but a refused credential, which FAILURE_LIMIT alone
 * counts (step 7): the anonymous bucket a flood lands in. While it is
 * full a refusal is answered 429 instead, uncounted; a request with a valid credential still
 * reaches its grant and succeeds. Before the 2026-12-08 review it counted every request before its
 * body was read, which let an unauthenticated flood through the user's tunnel (one shared address)
 * refuse every agent's token requests. A request is now read before it can be judged, which the
 * form cap (TOKEN_ENDPOINT_LIMITS.formBodyBytes) keeps bounded.
 * Over a limit (5, 7 or the ceiling): 429, `Retry-After` in whole seconds, `temporarily_unavailable`;
 * a 429 counts toward no limit.
 *
 * Steps 5–7 run one request at a time per (address, client id): a handler that awaits (the
 * durable `putRefresh` of C-OAUTH-WEB's grants) would otherwise let parallel requests of one key
 * all pass the success and failure checks before any of them is recorded, overshooting
 * RATE_LIMITS.tokenRequestsPerWindow or FAILURE_LIMIT.perKeyPerWindow. Different keys still run
 * in parallel.
 */
import {
  BEARER_CHALLENGE, CIMD_LIMITS, CLIENT_AUTH, GATE_SURFACE, GRANT_DISPATCH, HTTP_STATUS, OAUTH_ERROR, OAUTH_METADATA, PATHS, RATE_LIMITS,
  TIME_UNIT, TOKEN_ENDPOINT_LIMITS, authorizationServerMetadata, protectedResourceMetadata,
} from '../../../mcp-schema/index.js'
import { diagnosticOf } from '../../errors.js'
import { clientAuthOf } from './client-auth.js'
import { createClientCredentialsGrant } from './client-credentials.js'
import {
  EMPTY_VALUE, HEADER, HEADER_VALUE, LOG, MISUSE, ROUTE_KIND, SILENT_LOGGER, TEXT_ENCODING, TOKEN_FORM, UNKNOWN_ADDRESS,
  URL_BASE,
} from './constants.js'
import { limitKeyOf } from './failure-limiter.js'
import { originOf } from './origin.js'
import { writeHostRefused, writeJson, writeOAuthError, writeRefusal, writeServerError, writeToken } from './respond.js'
import { createWindowLog } from './window-log.js'

const QUERY_SECRETS = Object.freeze([BEARER_CHALLENGE.queryClientSecret, BEARER_CHALLENGE.queryParameter])
const TOO_LARGE = Symbol('too-large')
/** The form's parse failures, all one answer: 400 `invalid_request`. */
const BAD_FORM = Symbol('bad-form')

const GRANT_ERRORS = new Set([OAUTH_ERROR.invalidRequest, OAUTH_ERROR.invalidClient, OAUTH_ERROR.invalidGrant, OAUTH_ERROR.invalidTarget])

/** Whether a handler's answer is a K1b `GrantResult`; anything else is treated as a throw. */
function isGrantResult(result) {
  if (result === null || typeof result !== 'object') return false
  if (result.ok === true) return result.body !== null && typeof result.body === 'object'
  return result.ok === false && GRANT_ERRORS.has(result.error) && typeof result.countedFailure === 'boolean'
    && (result.description === undefined || typeof result.description === 'string')
}

/**
 * The request body as text, or TOO_LARGE once it passes `maxBytes`. Reading stops there: only
 * this reader's own listener is removed, and the caller closes the connection (`writeUnread`),
 * so the rest of the body is never drained.
 */
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    function onData(chunk) {
      size += chunk.length
      if (size <= maxBytes) { chunks.push(chunk); return }
      req.off('data', onData)
      req.pause()
      resolve(TOO_LARGE)
    }
    req.on('data', onData)
    req.on('end', () => resolve(Buffer.concat(chunks).toString(TEXT_ENCODING)))
    req.on('error', reject)
  })
}

/** Whether a declared `Content-Length` already says the body is over `maxBytes`. */
function declaredTooLarge(req, maxBytes) {
  const declared = Number(req.headers[HEADER.contentLength])
  return Number.isFinite(declared) && declared > maxBytes
}

/** Whether the `Content-Type` names the form media type (parameters such as `charset` ignored). */
function isFormMediaType(contentType) {
  if (typeof contentType !== 'string') return false
  return contentType.split(TOKEN_FORM.mediaTypeParameterSeparator)[0].trim().toLowerCase() === TOKEN_FORM.mediaType
}

/**
 * The form as a frozen record of single values, or BAD_FORM when a parameter repeats (RFC 6749
 * §3.2). Parameters with an empty value are omitted (§3.1), and a repeat is judged among the
 * present ones. A null-prototype record, so a `__proto__` field is just a field.
 */
function parseForm(body) {
  const form = Object.create(null)
  for (const [name, value] of new URLSearchParams(body)) {
    if (value === EMPTY_VALUE) continue
    if (name in form) return BAD_FORM
    form[name] = value
  }
  return Object.freeze(form)
}

/** The request URL (Node's `req.url` is the path and query only). */
const urlOf = (req) => new URL(req.url, URL_BASE)

/**
 * The K1b `GateRequest` of a Node request: its method, its path without the query, its headers.
 * A Node request (and DSH's webServer, which passes it unchanged) has no `path` of its own.
 */
const gateRequestOf = (req) => Object.freeze({ method: req.method, path: urlOf(req).pathname, headers: req.headers })

const retryAfterSeconds = (retryAfterMs) => String(Math.ceil(retryAfterMs / TIME_UNIT.msPerSecond))

/**
 * An OAuth error for a request whose body is left unread: `Connection: close`, and the request is
 * destroyed once the answer is out, so Node never drains an unbounded body on a kept-alive socket.
 */
function writeUnread(req, res, error, headers = {}) {
  res.on('finish', () => req.destroy())
  writeOAuthError(res, error, { ...headers, [HEADER.connection]: HEADER_VALUE.close })
}

/**
 * Runs `task` after every earlier task of `key` has settled; tasks of other keys run in parallel.
 * A key leaves the map when its last task ends, so the map holds only keys with work in flight.
 */
function createKeyedQueue() {
  const tails = new Map()
  return function enqueue(key, task) {
    const run = (tails.get(key) ?? Promise.resolve()).then(task)
    const tail = run.catch(() => {})
    tails.set(key, tail)
    tail.then(() => { if (tails.get(key) === tail) tails.delete(key) })
    return run
  }
}

/**
 * @param deps.gate - C-HTTP's K1b `RequestGate` (`check` only: the token endpoint keeps its own
 *   RATE_LIMITS and FAILURE_LIMIT, K1b)
 * @param deps.failureLimiter - the shared K1a `FailureLimiter`
 * @param deps.tokenStore, deps.tokenRegistry, deps.pairStore - for the built-in grant
 * @param deps.secure - whether DSH's listener is TLS (`webServer.protocol`), for `originOf`
 * @param deps.approvalOrigin - `(req, origin) => string`: where the approval listener answers for
 *   this client (C-WIRE / C-OAUTH-WEB know the approval port; design §5.5a item 8)
 * @param deps.now - injected clock
 * @param deps.logger - background log
 * @param deps.addressOf - `(req) => string | undefined`: the caller's address when the socket's peer
 *   is not the caller (the tunnel door's mark, docs/design/zero-config-pairing/ARCH.md §3.4: every
 *   tunnel request comes from cloudflared on loopback); undefined falls back to the socket's peer.
 *   Used for the failure limiter's keys only, never for a trust decision
 * @returns `{register(handler), formRoute(path, handler), grantRoute(path, grantTypes), handleToken(req, res), handleProtectedResource(req, res),
 *   handleAuthorizationServer(req, res), routes}`: `register` is the K1b `GrantRegistry`; `routes`
 *   are the three DSH `WebRoute`s (exact) for `webServer.register`; `formRoute` builds one more
 *   route on the same pipeline with a fixed handler (the phone redemption at PATHS.ticket).
 */
export function createTokenEndpoint({ gate, failureLimiter, tokenStore, tokenRegistry, pairStore, secure, approvalOrigin, now, logger = SILENT_LOGGER, addressOf = () => undefined }) {
  const remoteAddressOf = (req) => addressOf(req) ?? req.socket?.remoteAddress ?? UNKNOWN_ADDRESS
  const handlers = new Map()
  const builtIn = [createClientCredentialsGrant({ tokenStore, tokenRegistry, pairStore })]
  for (const handler of builtIn) handlers.set(handler.grantType, handler)
  /** Granted requests per (address, client id): step 5. */
  const granted = createWindowLog(RATE_LIMITS.windowMs)
  /** Refused requests per address: the address ceiling, the bucket an anonymous flood lands in. */
  const refused = createWindowLog(RATE_LIMITS.windowMs)
  /** Signed-assertion requests of clients not in `proven`, per address: step 6a. */
  const unprovenAssertions = createWindowLog(RATE_LIMITS.windowMs)
  /** Client ids granted with a signed assertion, least recently used first, at most CIMD_LIMITS.cacheEntriesMax. */
  const proven = new Map()
  function markProven(clientId) {
    proven.delete(clientId)
    while (proven.size >= CIMD_LIMITS.cacheEntriesMax) proven.delete(proven.keys().next().value)
    proven.set(clientId, true)
  }
  const perKey = createKeyedQueue()

  /** K1b `GrantRegistry.register`: a wiring bug (built-in, duplicate or unsupported type) throws. */
  function register(handler) {
    if (handler === null || typeof handler !== 'object' || typeof handler.handle !== 'function') throw new TypeError(MISUSE.handler)
    const type = handler.grantType
    const supported = OAUTH_METADATA.authorizationServer.grant_types_supported.includes(type)
    if (!supported || GRANT_DISPATCH.builtIn.includes(type) || handlers.has(type)) throw new TypeError(MISUSE.grantType)
    handlers.set(type, handler)
  }

  /** Runs the gate; writes its refusal, or a 403 for an unusable `Host`. @returns the origin, or `undefined` when refused. */
  function gated(req, res) {
    const checked = gate.check(gateRequestOf(req), GATE_SURFACE.token)
    if (!checked.pass) { writeRefusal(res, checked); return undefined }
    const origin = originOf(req, { secure })
    if (origin === undefined) writeHostRefused(res)
    return origin
  }

  const rateLimitedHeaders = (retryAfterMs) => ({ [RATE_LIMITS.retryAfterHeader]: retryAfterSeconds(retryAfterMs) })

  /**
   * Writes a refusal through the address ceiling (see the header): while the address's refusals
   * fill RATE_LIMITS.tokenRequestsPerAddressPerWindow, `writeLimited(headers)` answers 429
   * uncounted; otherwise the refusal is counted and `write()` answers it.
   */
  function refuse(address, at, write, writeLimited) {
    const waitMs = refused.retryAfterMs(address, at, RATE_LIMITS.tokenRequestsPerAddressPerWindow)
    if (waitMs > 0) return writeLimited(rateLimitedHeaders(waitMs))
    refused.add(address, at)
    return write()
  }

  /** A refusal written before or instead of reading the body (`writeUnread`), through the ceiling. */
  const refuseUnread = (req, res, address, at, error) => refuse(address, at,
    () => writeUnread(req, res, error),
    (headers) => writeUnread(req, res, OAUTH_ERROR.temporarilyUnavailable, headers))

  /** A refusal after the body was read, through the ceiling. */
  const refuseRead = (res, address, at, error, headers = {}, description = undefined) => refuse(address, at,
    () => writeOAuthError(res, error, headers, description),
    (limitedHeaders) => writeOAuthError(res, OAUTH_ERROR.temporarilyUnavailable, limitedHeaders))

  /**
   * Step 6 of the token route: the handler for the form's `grant_type`, or the OAuth error that
   * refuses it. A `formRoute` replaces this with its one fixed handler.
   */
  function grantHandlerOf(form) {
    const grantType = form[GRANT_DISPATCH.formField]
    if (grantType === undefined) return { error: OAUTH_ERROR.invalidRequest }
    const handler = handlers.get(grantType)
    return handler === undefined ? { error: OAUTH_ERROR.unsupportedGrantType } : { handler }
  }

  /** Steps 5–7, one at a time per key (see the header). `handlerOf(form)` is step 6. */
  async function grant(res, form, auth, failureKey, origin, handlerOf) {
    const at = now()
    const address = failureKey.remoteAddress
    const key = limitKeyOf(failureKey)
    // Only grants fill this log, so the client named here can be limited by its own successes
    // only. The 429 says no more than that this key was granted that often in the window.
    const waitMs = granted.retryAfterMs(key, at, RATE_LIMITS.tokenRequestsPerWindow)
    if (waitMs > 0) return writeOAuthError(res, OAUTH_ERROR.temporarilyUnavailable, rateLimitedHeaders(waitMs))

    const { handler, error } = handlerOf(form)
    if (handler === undefined) return refuseRead(res, address, at, error)

    const asserted = auth.client.method === CLIENT_AUTH.privateKeyJwt
    if (asserted && !proven.has(auth.client.clientId)) {
      const assertionWaitMs = unprovenAssertions.retryAfterMs(address, at, RATE_LIMITS.tokenRequestsPerAddressPerWindow)
      if (assertionWaitMs > 0) return writeOAuthError(res, OAUTH_ERROR.temporarilyUnavailable, rateLimitedHeaders(assertionWaitMs))
      unprovenAssertions.add(address, at)
    }

    let result
    try {
      result = await handler.handle(form, Object.freeze({ origin, client: auth.client, failureKey, now: at }))
    } catch (error) {
      logger.warn(LOG.format, LOG.grantFailed, diagnosticOf(error))
      return writeServerError(res)
    }
    if (!isGrantResult(result)) {
      logger.warn(LOG.format, LOG.grantFailed, MISUSE.grantResult)
      return writeServerError(res)
    }
    if (result.ok) {
      granted.add(key, at)
      if (asserted && auth.client.clientId !== undefined) markProven(auth.client.clientId)
      return writeToken(res, HTTP_STATUS.ok, result.body)
    }
    // RFC 6749 §5.2: a 401 `invalid_client` after Basic names the scheme the client used (K1 basicScheme).
    const basic = result.error === OAUTH_ERROR.invalidClient && auth.client.method === CLIENT_AUTH.basic
    const headers = basic ? { [HEADER.wwwAuthenticate]: BEARER_CHALLENGE.basicScheme } : {}
    // A refused credential goes through FAILURE_LIMIT alone (with its own per-address ceiling), not
    // the address ceiling: were the ceiling full of a stranger's junk, its uncounted 429 would
    // answer every guess without FAILURE_LIMIT ever recording one, an unlimited wrong/right oracle.
    if (result.countedFailure) {
      const limited = failureLimiter.check(failureKey, at)
      if (limited.limited) return writeOAuthError(res, OAUTH_ERROR.temporarilyUnavailable, rateLimitedHeaders(limited.retryAfterMs))
      failureLimiter.recordFailure(failureKey, at)
      return writeOAuthError(res, result.error, headers, result.description)
    }
    return refuseRead(res, address, at, result.error, headers, result.description)
  }

  /** Steps 2–7 of one form request; `handlerOf` picks its handler (step 6). */
  const serveForm = (handlerOf) => async (req, res, origin) => {
    const address = remoteAddressOf(req)
    const at = now()
    const query = urlOf(req).searchParams
    if (QUERY_SECRETS.some((name) => query.has(name))) return refuseUnread(req, res, address, at, OAUTH_ERROR.invalidRequest)
    if (!isFormMediaType(req.headers[HEADER.contentType])) return refuseUnread(req, res, address, at, OAUTH_ERROR.invalidRequest)
    if (declaredTooLarge(req, TOKEN_ENDPOINT_LIMITS.formBodyBytes)) return refuseUnread(req, res, address, at, OAUTH_ERROR.invalidRequest)
    const body = await readBody(req, TOKEN_ENDPOINT_LIMITS.formBodyBytes)
    if (body === TOO_LARGE) return refuseUnread(req, res, address, now(), OAUTH_ERROR.invalidRequest)
    const form = parseForm(body)
    if (form === BAD_FORM) return refuseRead(res, address, now(), OAUTH_ERROR.invalidRequest)
    const auth = clientAuthOf(req.headers[HEADER.authorization], form)
    if (auth.twoMethods) return refuseRead(res, address, now(), OAUTH_ERROR.invalidRequest)

    const failureKey = Object.freeze({ remoteAddress: address, ...(auth.client.clientId === undefined ? {} : { clientId: auth.client.clientId }) })
    return perKey(limitKeyOf(failureKey), () => grant(res, form, auth, failureKey, origin, handlerOf))
  }

  /** Wraps a route body: a throw past the gate is 500 `server_error`, never an unhandled rejection. */
  const guarded = (serve) => async (req, res) => {
    try {
      const origin = gated(req, res)
      if (origin !== undefined) await serve(req, res, origin)
    } catch (error) {
      logger.warn(LOG.format, LOG.requestFailed, diagnosticOf(error))
      writeServerError(res)
    }
  }

  const handleToken = guarded(serveForm(grantHandlerOf))
  /** An exact WebRoute at `path` on the form pipeline, its handler chosen per form by `handlerOf`. */
  const formPipelineRoute = (path, handlerOf) => Object.freeze({ kind: ROUTE_KIND, path, handler: guarded(serveForm(handlerOf)) })

  /**
   * Another form route on this pipeline with one fixed handler (the phone redemption at
   * PATHS.ticket, docs/design/zero-config-pairing/ARCH.md §5): the same gate on the `token` surface, form
   * rules, client authentication, limits and queue, so the rules are written once. The handler
   * answers a K1b GrantResult; it is not a grant type and is never advertised.
   * @returns a DSH `WebRoute` (exact) for `webServer.register`
   */
  function formRoute(path, handler) {
    if (handler === null || typeof handler !== 'object' || typeof handler.handle !== 'function') throw new TypeError(MISUSE.handler)
    const fixed = Object.freeze({ handler })
    return formPipelineRoute(path, () => fixed)
  }
  /**
   * The token route limited to `grantTypes` (the tunnel door serves client_credentials renewal
   * only, docs/design/zero-config-pairing/ARCH.md §3.3): another grant type is
   * `unsupported_grant_type`, as an unregistered one is; everything else is the token route's.
   * @returns a WebRoute (exact)
   */
  function grantRoute(path, grantTypes) {
    const handlerOf = (form) => {
      const grantType = form[GRANT_DISPATCH.formField]
      return grantType === undefined || grantTypes.includes(grantType) ? grantHandlerOf(form) : { error: OAUTH_ERROR.unsupportedGrantType }
    }
    return formPipelineRoute(path, handlerOf)
  }
  const handleProtectedResource = guarded((req, res, origin) => writeJson(res, HTTP_STATUS.ok, {}, protectedResourceMetadata(origin)))
  const handleAuthorizationServer = guarded((req, res, origin) =>
    writeJson(res, HTTP_STATUS.ok, {}, authorizationServerMetadata(origin, approvalOrigin(req, origin))))

  return Object.freeze({
    register,
    formRoute,
    grantRoute,
    handleToken,
    handleProtectedResource,
    handleAuthorizationServer,
    routes: Object.freeze([
      Object.freeze({ kind: ROUTE_KIND, path: PATHS.token, handler: handleToken }),
      Object.freeze({ kind: ROUTE_KIND, path: PATHS.protectedResourcePrefix + PATHS.mcp, handler: handleProtectedResource }),
      Object.freeze({ kind: ROUTE_KIND, path: PATHS.authorizationServerPrefix + PATHS.issuer, handler: handleAuthorizationServer }),
    ]),
  })
}
