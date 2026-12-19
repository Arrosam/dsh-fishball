/**
 * The Fishball page's manager-session route (CHILD-WEB §5.4: read X0-C/X1 live; this route never
 * owns manager identity). Core publishes it itself since I-HOST: it reads core's own
 * `fishballInstance.manager`, so it is Fishball-side code, and fishball-ui's page reads it in a
 * standalone DSH and in a hosted child alike. Until I-HOST the hosted child's instance row served
 * it (dsh-instance `session-route.js`), so a hosted child had no Fishball page from fishball-ui.
 */
import { HTTP, jsonResponse } from '../http/routes.js'
import { MAIN } from '../main/constants.js'

const SESSION_ROUTE = Object.freeze({
  path: '/api/fishball/session',
  read: HTTP.get,
  ensure: HTTP.post,
  service: MAIN.service,
  readMember: 'sessionId',
  ensureMember: 'ensureSession',
  // The one `fishballInstance` version core provides (MULTI-0: 2), defined once by the main row.
  apiVersion: MAIN.apiVersion,
  event: 'connection/request',
  methodNotAllowed: 405,
  unavailable: 503,
  methodCode: 'METHOD_NOT_ALLOWED',
  unavailableCode: 'MANAGER_UNAVAILABLE',
  allowSeparator: ', ',
  /** GET query selecting one conversation's direct-reply boundary (main or a live Project session). */
  sessionQuery: 'sessionId',
  /** Base for parsing request URLs that may be origin-relative; only the query is read. */
  urlBase: 'http://fishball.invalid',
  headers: Object.freeze({ 'content-type': 'application/json', 'cache-control': 'no-store' }),
})
const METHODS = Object.freeze([SESSION_ROUTE.read, SESSION_ROUTE.ensure])

function isSessionId(value) { return typeof value === 'string' && value.trim() !== '' }

const json = (status, body) => jsonResponse(status, body, SESSION_ROUTE.headers)

/** Resolve per request: service replacement, absence and manager changes must not be cached. */
function manager(ctx, member) {
  const instance = ctx.get(SESSION_ROUTE.service)
  if (instance?.apiVersion !== SESSION_ROUTE.apiVersion || typeof instance.manager?.[member] !== 'function') throw new Error()
  return instance.manager
}

/** The boundary is additive, private to the native authenticated Fishball page route. */
async function sessionView(ctx, ensure, requested) {
  if (requested !== undefined) {
    // Read-only per-session boundary lookup for a Project conversation (GET only; POST still ensures main).
    const instance = ctx.get(SESSION_ROUTE.service)
    if (instance?.apiVersion !== SESSION_ROUTE.apiVersion) throw new Error()
    const lookup = instance[MAIN.sessionDirectReply]
    if (typeof lookup !== 'function') throw new Error()
    const boundary = lookup(requested)
    if (boundary !== null && boundary !== undefined && (typeof boundary !== 'object' || boundary.sessionId !== requested)) throw new Error()
    return { sessionId: requested, directReply: boundary ?? null }
  }
  const owner = manager(ctx, ensure ? SESSION_ROUTE.ensureMember : SESSION_ROUTE.readMember)
  const sessionId = ensure ? await owner.ensureSession() : owner.sessionId()
  if ((ensure || sessionId !== undefined) && !isSessionId(sessionId)) throw new Error()
  const directReply = sessionId === undefined ? undefined : owner.directReply?.()
  return { sessionId: sessionId ?? null, directReply: directReply && directReply.sessionId === sessionId ? directReply : null }
}

/** The optional `sessionId` query: absent for the manager route; a non-blank string for a per-session lookup. */
function requestedSession(request) {
  let url
  try { url = new URL(request.url ?? '', SESSION_ROUTE.urlBase) } catch { throw new Error() }
  const value = url.searchParams.get(SESSION_ROUTE.sessionQuery)
  if (value === null) return undefined
  if (!isSessionId(value)) throw new Error()
  return value
}

/**
 * GET /api/fishball/session -> 200 {sessionId: string|null, directReply: Cutover|null}, read-only.
 * GET /api/fishball/session?sessionId=<id> -> 200 {sessionId: id, directReply: Cutover|null}, read-only
 *   per-session boundary lookup (PS1): main's attached manager or a live composed Project session;
 *   a blank query is invalid (503), and an absent boundary is null so the page fails closed.
 * POST /api/fishball/session -> 200 {sessionId: string, directReply: Cutover|null}; ensures THE manager
 *   session via manager.ensureSession(), without starting a turn. Idempotent; request body and
 *   query are ignored. Concurrent callers (page, notices, handover) share X0-C's one activation.
 * Either method: missing/incompatible/throwing/invalid X1 or ensureSession -> 503
 *   {code:"MANAGER_UNAVAILABLE"}.
 * Other methods -> 405 {code:"METHOD_NOT_ALLOWED"}, Allow: GET, POST (HEAD has no body).
 * Native authentication precedes all handlers. No admission capability is exposed here.
 */
export function registerSessionRoute(ctx) {
  // Fetch's public method union is GET/HEAD/POST. The authenticated waterfall handles
  // all other HTTP verbs too, without inventing unsupported Fetch registration methods
  // or bypassing Connection's Host/Origin and browser authentication policy.
  ctx.on(SESSION_ROUTE.event, async (request, response, next) => {
    const pathname = request.url?.split('?')[0]
    if (pathname !== SESSION_ROUTE.path || METHODS.includes(request.method)) return next()
    response.writeHead(SESSION_ROUTE.methodNotAllowed, { ...SESSION_ROUTE.headers, allow: METHODS.join(SESSION_ROUTE.allowSeparator) })
    response.end(JSON.stringify({ code: SESSION_ROUTE.methodCode }))
  })
  ctx.connection.fetch.register({
    path: SESSION_ROUTE.path,
    methods: METHODS,
    requestBody: HTTP.requestBody,
    async fetch(request) {
      try {
        const ensure = request.method === SESSION_ROUTE.ensure
        const requested = ensure ? undefined : requestedSession(request)
        return json(HTTP.ok, await sessionView(ctx, ensure, requested))
      } catch {
        // Never serialize SDK exceptions, service objects or private native admission values.
        return json(SESSION_ROUTE.unavailable, { code: SESSION_ROUTE.unavailableCode })
      }
    },
  })
}

/** Core's row for the route (`cordis.patch.yml` `fishball-core-session`, the package subpath `fishball-core/session-route`). */
export const name = 'fishball-core-session'
export const inject = ['connection']
export function apply(ctx) { registerSessionRoute(ctx) }
