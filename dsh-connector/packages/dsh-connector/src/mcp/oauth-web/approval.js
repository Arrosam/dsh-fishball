/**
 * The approval listener's two routes (R-OA-11…15, R-OA-17, R-OA-20; design §5.5a steps 2–7; S7b):
 * `GET /authorize` validates the request and shows the token page; `POST /authorize/decision`
 * handles Authorize and Cancel. Every request first passes K1b `RequestGate.check` on the
 * `approval` surface (405 per path, 403 Host/Origin, 503 insecure listener); after it, a path the
 * surface does not list is 404.
 *
 * Pending requests live in memory only (R-OA-15: none survives a restart). A token value is read
 * from the POST body, matched, and dropped: it is never stored, logged, rendered or redirected.
 *
 * The agent's id is fixed when the request is created (R-OA-22; requirements 1.32 R13, 1.33 Q-A1 B):
 * the `agent_id` it passed, or the id derived from its client id URL. The page asks for none, so the
 * person at the page can never type one. Authorize binds an unpaired entry at once, or reconnects
 * a bound one whose pair holds that same id (Q-A2 A); no refresh chain's age plays a part (R-OA-23).
 *
 * Behind the owner's tunnel every browser and agent arrives from one address (security review
 * 2026-12-08 F1). So the address-wide ceiling of `GET /authorize` counts only requests naming a
 * client id this page has not validated recently (each one costs a CIMD fetch); a validated client
 * id is limited per (address, client id) instead. Pending requests are capped per client id as
 * well as in all, and a live one is never evicted, so a page already shown stays usable. A valid
 * token typed on the page is never refused by a limit (`authorizeDecision`).
 * What remains (no request is authenticated before the token is typed): a flood that names the
 * owner's own client id can use up that id's rate and pending cap, and floods under 16 or more
 * validated client ids can fill the overall cap; the owner's new requests are then refused until
 * the flood's expire, though an open page still works.
 */
import {
  APPROVAL_LISTENER, CIMD_LIMITS, GATE_SURFACE, HTTP_STATUS, ID_REFUSAL, LIFETIME, OAUTH_ERROR, PATHS, RATE_LIMITS, REFUSAL,
  RESPONSE_TYPE, TIME_UNIT, normaliseName, oauthUrls, principalLabel,
} from '../../../mcp-schema/index.js'
import { diagnosticOf } from '../../errors.js'
import { requestedAgentId } from './agent-id.js'
import { liveBinding } from './issue.js'
import { authMethodOf, clientNameOf, isAllowedRedirect, isLoopbackOnly, redirectUrisOf } from './client-rules.js'
import {
  ADDRESS, AUTHORIZE_PARAM, FORM_ACTION, FORM_FIELD, LOG, PAGE_HTTP, PAGE_TEXT, RESPONSE_PARAM,
  URL_RULES,
} from './constants.js'
import { limitKeyOf } from '../oauth/failure-limiter.js'
import { createWindowLog } from '../oauth/window-log.js'
import { SILENT_LOGGER, readCapped } from './io.js'
import { issuerOriginFor } from './origin.js'
import { errorPage, fill, formPage, principalHtml } from './page.js'
import { digestOf, isS256Challenge, mintOpaque, sameSecret } from './secrets.js'

/** The page's message for each refusal of `PairStore.bindFromPage` but `already-paired` (shown with its pair). */
const BIND_MESSAGE = Object.freeze({
  [ID_REFUSAL.idInvalid]: PAGE_TEXT.idInvalid,
  [REFUSAL.idTaken]: PAGE_TEXT.idTaken,
  [REFUSAL.nameInvalid]: PAGE_TEXT.nameInvalid,
  [REFUSAL.nameTaken]: PAGE_TEXT.nameTaken,
})

// ---- responses ---------------------------------------------------------------------------------

function send(res, status, headers, body) {
  res.writeHead(status, headers)
  res.end(body)
}
/** Every answer of the page's own routes carries the page headers (no-store, same-origin referrer, CSP; R-OA-11/12, X-01). */
const sendEmpty = (res, status, extra = {}) => send(res, status, { ...APPROVAL_LISTENER.headers, ...extra })
const sendHtml = (res, status, html, extra = {}) => send(res, status, { ...APPROVAL_LISTENER.headers, ...PAGE_HTTP.contentType, ...extra }, html)

/** `Retry-After` in whole seconds (RATE_LIMITS) for a 429 of this page. */
const retryAfterHeaders = (ms) => ({ [RATE_LIMITS.retryAfterHeader]: String(Math.ceil(ms / TIME_UNIT.msPerSecond)) })

/** `validateAndShow`'s answer when a pending cap refused the request (its 429 is uncounted). */
const BUSY = Symbol('busy')

/** A gate refusal exactly as the gate built it: its status and headers, a JSON body or none. */
const sendRefusal = (res, refusal) => send(res, refusal.status, refusal.headers, refusal.body === null ? undefined : JSON.stringify(refusal.body))

/**
 * The authorization response (R-OA-14, R-OA-15): always `iss`, `state` when the request sent one,
 * and a 303 (APPROVAL_LISTENER.redirectStatus: RFC 9700 §4.12 after the form POST; a 303 after the
 * GET is the same browser behaviour). It never carries a token value.
 */
function redirect(res, redirectUri, params, request) {
  const url = new URL(redirectUri)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  if (request.state !== undefined) url.searchParams.set(RESPONSE_PARAM.state, request.state)
  url.searchParams.set(RESPONSE_PARAM.iss, request.iss)
  sendEmpty(res, APPROVAL_LISTENER.redirectStatus, { [PAGE_HTTP.locationHeader]: url.href })
}

/** The form body up to APPROVAL_LISTENER.decisionBodyBytes; `undefined` once it is larger. */
async function readForm(req) {
  const text = await readCapped(req, APPROVAL_LISTENER.decisionBodyBytes)
  return text === undefined ? undefined : new URLSearchParams(text)
}

/**
 * The request target's path and query, split at the first `?` (RFC 9112 §3.2.1 origin-form). Not
 * parsed with `new URL`, which would read a target such as `//authorize` as a host.
 */
function target(req) {
  const at = req.url.indexOf(URL_RULES.querySeparator)
  return at < 0 ? { path: req.url, query: new URLSearchParams() } : { path: req.url.slice(0, at), query: new URLSearchParams(req.url.slice(at + 1)) }
}

/** One query parameter: its value, `undefined` when absent, or REPEATED [spec: RFC 6749 §3.1, parameters MUST NOT repeat]. */
const REPEATED = Symbol('repeated')
function single(query, name) {
  const values = query.getAll(name)
  return values.length > 1 ? REPEATED : values[0]
}

/**
 * The name field as `PairStore.bindFromPage` takes it: `undefined` for an empty field or one that
 * normalises to nothing (R-OA-12 (3) checks a non-empty name only; AUTH-DT-08 rules 5, 5f).
 */
function typedName(form) {
  const raw = form.get(FORM_FIELD.name)
  return raw === null || normaliseName(raw) === '' ? undefined : raw
}

const lastSeenText = (lastSeenAt) => (lastSeenAt === null ? PAGE_TEXT.neverSeen : new Date(lastSeenAt).toISOString())

/** R-OA-12 (2): `already-paired` with the bound pair's name and last-seen time (the token was verified). */
const alreadyPairedHtml = (pair) => `${fill(PAGE_TEXT.alreadyPaired)} ${
  fill(PAGE_TEXT.boundTo, { lastSeen: lastSeenText(pair.lastSeenAt) }, { name: principalHtml(principalLabel(pair.name, pair.id)) })}`

/**
 * @param deps.gate K1b `RequestGate` (C-HTTP's one instance)
 * @param deps.originOf C-OAUTH's `originOf(req, {secure})`: the checked origin as dialled, or undefined
 * @param deps.secure whether the approval listener speaks https (C-WIRE's `createServer` choice)
 * @param deps.cimd the CIMD fetcher (`./cimd.js`)
 * @param deps.tokens K1 `TokenRegistry`; `deps.pairs` K1 `PairStore`; `deps.store` K1 `OAuthTokenStore`
 * @param deps.limiter K1a `FailureLimiter`, the one the token endpoint shares (R-OA-17)
 * @param deps.dshName this DSH's name shown on the page: a string, or `() => string` read at each
 *   page (C-WIRE supplies one, because DSH's listener origin is known only once it has bound)
 * @param deps.dshPort `() => number`, DSH's own listener port; `deps.approvalPort` `() => number`, this listener's
 * @param deps.pendingPerClient `() => number`: the live `approvalPendingPerClient` limit (src/config.js)
 * @param deps.now `() => epoch ms`; `deps.logger` `{warn}`
 * @returns `(req, res) => Promise<void>`, a node:http request handler; it never rejects
 */
export function createApprovalHandler(deps) {
  const { gate, originOf, secure, cimd, tokens, pairs, store, limiter, dshName, dshPort, approvalPort, pendingPerClient, now, logger = SILENT_LOGGER } = deps
  /**
   * Pending requests by id, in creation order (a Map's), so the oldest is first. Bounded by
   * APPROVAL_LISTENER.pendingRequestsMax in all and by `pendingPerClient()` per client id. Expired
   * ones are dropped as new ones arrive. A live request is never evicted (security
   * review 2026-12-08 F1): evicting the oldest let a flood under any client id expire the owner's
   * open page. At either cap the new request is refused instead, so a page already shown stays
   * usable; the per-client cap keeps one client id from filling the whole map.
   */
  const pending = new Map()

  const isExpired = (request, at) => at >= request.createdAt + LIFETIME.pendingRequestMs
  const expiresAt = (request) => request.createdAt + LIFETIME.pendingRequestMs

  /**
   * Drops the expired requests, then holds `request` unless a cap is full.
   * @returns undefined when held, else milliseconds until the cap that refused it frees a place
   */
  function remember(request) {
    // Every expired one, not only those at the front: a clock that stepped back can leave an
    // expired request behind a live one. The map holds at most pendingRequestsMax.
    for (const [id, held] of [...pending]) if (isExpired(held, request.createdAt)) pending.delete(id)
    const own = [...pending.values()].filter((held) => held.clientId === request.clientId)
    const full = own.length >= pendingPerClient() ? own : pending.size >= APPROVAL_LISTENER.pendingRequestsMax ? [...pending.values()] : undefined
    if (full !== undefined) return Math.max(0, Math.min(...full.map(expiresAt)) - request.createdAt)
    pending.set(request.id, request)
    return undefined
  }

  /** Renders the form of `request` with a fresh single-use nonce (R-OA-17), so an older form is refused. */
  function showForm(res, request, messageHtml, status = HTTP_STATUS.ok, extra = {}) {
    request.nonce = mintOpaque()
    sendHtml(res, status, formPage({
      clientName: clientNameOf(request.doc),
      clientHost: new URL(request.clientId).host,
      redirectHost: new URL(request.redirectUri).hostname,
      loopbackOnly: isLoopbackOnly(redirectUrisOf(request.doc)),
      dshName: typeof dshName === 'function' ? dshName() : dshName,
      resource: request.resource,
      requestId: request.id,
      nonce: request.nonce,
    }, messageHtml), extra)
  }

  /**
   * GET /authorize's request rates (X-SEC X-04; R-OA-17: "the rate limits … apply to the approval
   * listener as to DSH's listener"), both counted before the CIMD fetch and in RATE_LIMITS' window:
   * - a client id not in `validated` (one with no usable document lately, junk and absent ids
   *   included): the token endpoint's address ceiling, RATE_LIMITS.tokenRequestsPerAddressPerWindow
   *   per address. Each such request costs a fetch, so this bounds the fetches an address causes
   *   and the anonymous flood lands here;
   * - a validated client id: RATE_LIMITS.tokenRequestsPerWindow per (address, client id), the
   *   page's FailureLimiter key, so a flood under other client ids never refuses it (security
   *   review 2026-12-08 F1: behind the owner's tunnel the address is everyone's).
   * A 429 counts toward neither.
   */
  const unvalidatedRequests = createWindowLog(RATE_LIMITS.windowMs)
  const validatedRequests = createWindowLog(RATE_LIMITS.windowMs)
  /**
   * Client ids whose document was usable at a recent request, least recently used first (a Map's
   * order), at most CIMD_LIMITS.cacheEntriesMax (CIMD's own cap on distinct documents kept). Not
   * CIMD's cache: that keeps only documents served with `max-age`, and a valid client must not
   * fall into the address ceiling for lacking one. A validated id is still fetched (or served from
   * that cache) on every request; it only skips the address ceiling.
   */
  const validated = new Map()
  function markValidated(clientId) {
    validated.delete(clientId)
    while (validated.size >= CIMD_LIMITS.cacheEntriesMax) validated.delete(validated.keys().next().value)
    validated.set(clientId, true)
  }

  async function authorize(query, res, origin, address) {
    const at = now()
    const clientId = single(query, AUTHORIZE_PARAM.clientId)
    const known = typeof clientId === 'string' && validated.has(clientId)
    const [log, key, limit] = known
      ? [validatedRequests, limitKeyOf({ remoteAddress: address, clientId }), RATE_LIMITS.tokenRequestsPerWindow]
      : [unvalidatedRequests, address, RATE_LIMITS.tokenRequestsPerAddressPerWindow]
    const waitMs = log.retryAfterMs(key, at, limit)
    if (waitMs > 0) return sendEmpty(res, HTTP_STATUS.tooManyRequests, retryAfterHeaders(waitMs))
    const answered = await validateAndShow(query, res, origin, clientId, at)
    // Counted once answered, so the pending caps' 429 (`busy`) stays uncounted, as every 429 is.
    if (answered !== BUSY) log.add(key, at)
  }

  /** The rest of GET /authorize. @returns BUSY when a pending cap refused the request */
  async function validateAndShow(query, res, origin, clientId, at) {
    // The origin passed C-OAUTH's `originOf`; one this rule cannot split into scheme, host and port
    // could only yield a broken `iss`, so it is refused before anything is fetched or redirected.
    const issuerOrigin = issuerOriginFor(origin, approvalPort(), dshPort())
    if (issuerOrigin === undefined) return sendEmpty(res, HTTP_STATUS.badRequest)
    // R-OA-14: a bad client id or redirect URI is shown on the page and never redirected.
    const fetched = typeof clientId === 'string' ? await cimd.fetch(clientId) : { ok: false }
    if (!fetched.ok) {
      validated.delete(clientId)
      return sendHtml(res, HTTP_STATUS.badRequest, errorPage(PAGE_TEXT.badClient))
    }
    markValidated(clientId)
    const redirectUri = single(query, AUTHORIZE_PARAM.redirectUri)
    if (!isAllowedRedirect(redirectUri, redirectUrisOf(fetched.doc))) return sendHtml(res, HTTP_STATUS.badRequest, errorPage(PAGE_TEXT.badRedirect))
    const urls = oauthUrls(issuerOrigin)
    const state = single(query, AUTHORIZE_PARAM.state)
    // A repeated `state` cannot be echoed unchanged, so its error goes without one.
    const request = { iss: urls.issuer, state: state === REPEATED ? undefined : state }
    const fail = (error) => redirect(res, redirectUri, { [RESPONSE_PARAM.error]: error }, request)
    const params = Object.values(AUTHORIZE_PARAM).map((name) => single(query, name))
    if (params.includes(REPEATED)) return fail(OAUTH_ERROR.invalidRequest)
    if (single(query, AUTHORIZE_PARAM.responseType) !== RESPONSE_TYPE.code) return fail(OAUTH_ERROR.unsupportedResponseType)
    const challenge = single(query, AUTHORIZE_PARAM.codeChallenge)
    if (!isS256Challenge(single(query, AUTHORIZE_PARAM.codeChallengeMethod), challenge)) return fail(OAUTH_ERROR.invalidRequest)
    if (single(query, AUTHORIZE_PARAM.resource) !== urls.resource) return fail(OAUTH_ERROR.invalidTarget)
    // `scope` is ignored: the grant's scope follows the pair (S7b §4, RFC 6749 §3.3).
    const agentId = requestedAgentId(single(query, AUTHORIZE_PARAM.agentId), clientId)
    const created = { ...request, id: mintOpaque(), clientId, agentId, doc: fetched.doc, redirectUri, challenge, resource: urls.resource, createdAt: at }
    const fullForMs = remember(created)
    if (fullForMs !== undefined) {
      sendHtml(res, HTTP_STATUS.tooManyRequests, errorPage(PAGE_TEXT.busy), retryAfterHeaders(fullForMs))
      return BUSY
    }
    return showForm(res, created)
  }

  /**
   * Mints the code of a bound or reconnected pair and sends the browser back with it (R-OA-14).
   * `entry` is the entry as the token matched it, before the bind's await. The entry must still
   * stand at that generation now (review F06): a disable or delete during the await bumped it, and
   * its revocation dropped only the codes that existed then, so a code minted here would outlive it
   * (the code record carries no generation, Fishball 2026-11-14, so its redemption cannot tell).
   * Checked with no await before `putCode`, so no revocation can fall between. The stale decision
   * then shows the form again: the person must present the token afresh, at the new generation.
   */
  function issueCode(res, request, entry, at) {
    if (liveBinding({ tokens, pairs }, entry.entryKey, request.clientId, entry.generation) === undefined) {
      return showForm(res, request, fill(PAGE_TEXT.invalidToken))
    }
    const code = mintOpaque()
    store.putCode(digestOf(code), {
      entryKey: entry.entryKey, clientId: request.clientId, redirectUri: request.redirectUri, codeChallenge: request.challenge, audience: request.resource, issuedAt: at,
      clientAuthMethod: authMethodOf(request.doc),
    })
    pending.delete(request.id)
    redirect(res, request.redirectUri, { [RESPONSE_PARAM.code]: code }, request)
  }

  /** The client facts a bind or a reconnect records against the pair (R-OA-22). */
  const clientOf = (request) => Object.freeze({ clientIdUrl: request.clientId, redirectUri: request.redirectUri })

  /**
   * A valid token whose entry is bound: a reconnect when the pair holds the request's id (R-OA-22,
   * Q-A2 A: the same principal, its name, sessions and queued events kept, so a typed name is not
   * applied; the newest client id URL and redirect URI recorded), else `already-paired` with the
   * bound pair's name and last-seen time. A reconnect first revokes every earlier chain of the entry,
   * from any client, with its access tokens and unredeemed codes (K1d-6), so only the chain of the
   * code minted here lives; a failed revocation mints no code (500). `reconnectFromPage` decides the id inside its write. An
   * entry deleted between the token match and that write (or the `already-paired` read) leaves no
   * pair, and the request fails as any storage failure does (500): the delete revoked the token anyway.
   */
  async function reconnect(res, request, entry, at) {
    const reconnected = await pairs.reconnectFromPage(entry.entryKey, request.agentId, clientOf(request))
    if (!reconnected.ok) return showForm(res, request, alreadyPairedHtml(pairs.pairOf(entry.entryKey)))
    await store.revokeEntryChains(entry.entryKey)
    return issueCode(res, request, entry, at)
  }

  /**
   * An unpaired entry is bound at once (R-OA-22). A bind that finds the entry bound meanwhile (a
   * concurrent bind) is handled as a bound entry, so the same id reconnects there too.
   */
  async function bindOrReconnect(res, request, form, entry, at) {
    if (pairs.pairOf(entry.entryKey) === undefined) {
      const bound = await pairs.bindFromPage(entry.entryKey, request.agentId, typedName(form), clientOf(request), at)
      if (bound.ok) return issueCode(res, request, entry, at)
      if (bound.code !== REFUSAL.alreadyPaired) return showForm(res, request, fill(BIND_MESSAGE[bound.code]))
    }
    return reconnect(res, request, entry, at)
  }

  async function authorizeDecision(res, request, form, failureKey, at) {
    const value = form.get(FORM_FIELD.token) ?? ''
    // AUTH-DT-08 rule 10: an empty field is not a credential, so it is not counted.
    if (value === '') return showForm(res, request, fill(PAGE_TEXT.enterToken))
    // The token is checked first (X-SEC X-03): a valid one always authorizes, so a stranger's wrong
    // guesses through a shared address (loopback, a tunnel) never lock the owner out. Only a wrong
    // value is slowed: while its key is limited it gets the limit's answer, uncounted.
    // Rules 1–4: an unknown, disabled, deleted or too-short value has one answer (match covers
    // only enabled, usable entries), counted toward the per-client limit shared with the token endpoint.
    const entry = tokens.match(value)
    if (entry === undefined) {
      const limit = limiter.check(failureKey, at)
      if (limit.limited) return showForm(res, request, fill(PAGE_TEXT.rateLimited), HTTP_STATUS.tooManyRequests, retryAfterHeaders(limit.retryAfterMs))
      limiter.recordFailure(failureKey, at)
      return showForm(res, request, fill(PAGE_TEXT.invalidToken))
    }
    return bindOrReconnect(res, request, form, entry, at)
  }

  async function decision(req, res) {
    // A browser's cross-site POST is refused like a foreign Origin (R-OA-17; S7b).
    if (req.headers[PAGE_HTTP.fetchSiteHeader] === PAGE_HTTP.crossSite) return sendEmpty(res, HTTP_STATUS.forbidden)
    const form = await readForm(req)
    if (form === undefined) return sendEmpty(res, HTTP_STATUS.payloadTooLarge)
    const at = now()
    const request = pending.get(form.get(FORM_FIELD.request) ?? '')
    if (request === undefined) return sendHtml(res, HTTP_STATUS.badRequest, errorPage(PAGE_TEXT.expired))
    // R-OA-17: the single-use form value bound to this request; a stale or forged one is refused.
    if (!sameSecret(form.get(FORM_FIELD.nonce) ?? '', request.nonce)) return sendEmpty(res, HTTP_STATUS.forbidden)
    // Used up before any await, so a concurrent POST of the same form is refused above: one form
    // value admits one decision (R-OA-17). Every outcome that keeps the request pending re-renders
    // it with a fresh value; a request whose decision failed (500) stays unusable until it expires.
    request.nonce = undefined
    // AUTH-BVA-07 rows 4–6: expired at exactly LIFETIME.pendingRequestMs.
    if (isExpired(request, at)) {
      pending.delete(request.id)
      return sendHtml(res, HTTP_STATUS.badRequest, errorPage(PAGE_TEXT.expired))
    }
    if (form.get(FORM_FIELD.action) === FORM_ACTION.cancel) {
      pending.delete(request.id)
      return redirect(res, request.redirectUri, { [RESPONSE_PARAM.error]: OAUTH_ERROR.accessDenied }, request)
    }
    // The page's FailureLimiter key (K1a): the address and the CIMD URL, never token material.
    const failureKey = Object.freeze({ remoteAddress: req.socket?.remoteAddress ?? ADDRESS.unknown, clientId: request.clientId })
    return authorizeDecision(res, request, form, failureKey, at)
  }

  return async function handle(req, res) {
    try {
      const { path, query } = target(req)
      const checked = gate.check({ method: req.method, path, headers: req.headers }, GATE_SURFACE.approval)
      if (!checked.pass) return sendRefusal(res, checked)
      if (path !== PATHS.authorize && path !== PATHS.decision) return sendEmpty(res, HTTP_STATUS.notFound)
      const origin = originOf(req, { secure })
      if (origin === undefined) return sendEmpty(res, HTTP_STATUS.badRequest)
      return await (path === PATHS.authorize ? authorize(query, res, origin, req.socket?.remoteAddress ?? ADDRESS.unknown) : decision(req, res))
    } catch (error) {
      logger.warn(LOG.format, LOG.handlerFailed, diagnosticOf(error))
      if (!res.headersSent) sendEmpty(res, HTTP_STATUS.internalServerError)
      else res.destroy()
    }
  }
}
