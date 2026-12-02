/**
 * The host half's own Fetch routes (tasks U-SHELL, U-DRAW; design §4.1, §4.2; R-UI-02, R-UI-03,
 * R-HOST-06; requirements 1.38 Q-U1; UIM-EP-02). They re-serve the instance locator
 * `dshInstanceChild` to embed-UI's web client, which can never call a host-only service itself.
 * The services are looked up per request, so a route always answers for what is provided now:
 * without a local connector every route but `services` answers REFUSAL.connectorMissing (Q-U1:
 * embed-UI does not work without one), and without a usable locator REFUSAL.unavailable. There is
 * no Retry route and no model-sync route: both are on the instance's own settings page (R-UI-03
 * amended by 1.33; R-HOST-07 amended by 1.41 Q-G7, moved there by I-HOST).
 *
 * Security (R-UI-02, R-UI-06; K3 child.d.ts `admit`):
 * - DSH's `connection.fetch` is owner-only and applies its Host/Origin fence first;
 * - admit's hostname is the main page's own request Host, never a client field, so the ticket is
 *   bound to the name the page was opened under; any name but the three loopback names is refused
 *   here, before the locator is called (`hostname-refused`);
 * - the admission URL goes only into the admit answer: it is never logged, stored or put in an error;
 * - a locator failure without a K3 code answers REFUSAL.failed and never echoes its message.
 */
import { ADMIT, BOARD_ADMIT, FETCH, HTTP, LOG, LOOPBACK, REFUSAL, ROUTE, ROUTE_PREFIX, SERVICE } from './constants.js'
import { requestHostname } from 'dsh-connector-shared/request-host'
import { availability, hasConnector, usable } from './services.js'

const json = (status, value) => new Response(JSON.stringify(value), { status, headers: HTTP.headers })
const refused = (status, code) => json(status, { ok: false, code })
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * The main page's hostname from its request's Host header (dsh-connector-shared's one rule), if it
 * is one of the loopback names; else undefined.
 */
export function loopbackHostname(request) {
  const hostname = requestHostname(request)
  return LOOPBACK.hostnames.includes(hostname) ? hostname : undefined
}

/** The request body as JSON, or undefined when unreadable, over the bound or not JSON. */
async function jsonBody(request) {
  let text
  try { text = await request.text() } catch { return undefined }
  if (Buffer.byteLength(text) > HTTP.maxBodyBytes) return undefined
  try { return JSON.parse(text) } catch { return undefined }
}

const hasExactly = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))

/** Admit's closed body `{view, lang}` with K3's values, or undefined. */
function admitBody(value) {
  if (!hasExactly(value, ADMIT.bodyKeys)) return undefined
  return ADMIT.views.includes(value.view) && ADMIT.langs.includes(value.lang) ? { view: value.view, lang: value.lang } : undefined
}

/** A K3 admit rejection keeps its code (409); anything else is REFUSAL.failed (502). */
const admitRefusal = (error) => (Object.values(ADMIT.code).includes(error?.code)
  ? refused(HTTP.conflict, error.code)
  : refused(HTTP.badGateway, REFUSAL.failed))

/** A route path as the browser resolves it against DSH's page (ROUTE_PREFIX dropped). */
const pageRelative = (path) => path.slice(ROUTE_PREFIX.length)
/** Every route, by its ROUTE key, page-relative. */
const pageRoutes = Object.freeze(Object.fromEntries(Object.entries(ROUTE).map(([key, path]) => [key, pageRelative(path)])))

/**
 * Runs `answer(child)` with the usable locator, or answers REFUSAL.connectorMissing without a
 * local connector and REFUSAL.unavailable without a locator. A throw is REFUSAL.failed with no
 * detail (it may name a path or a URL).
 */
function withChild(ctx, answer) {
  return async (request) => {
    if (!hasConnector(ctx)) return refused(HTTP.unavailable, REFUSAL.connectorMissing)
    const child = usable(ctx, SERVICE.child)
    if (child === undefined) return refused(HTTP.unavailable, REFUSAL.unavailable)
    try { return await answer(child, request) } catch { return refused(HTTP.badGateway, REFUSAL.failed) }
  }
}

/** The child's status as the window shows it beside its Retry link (decided #77): no token, no origin. */
const statusOf = (child) => ({ ok: true, status: child.status(), target: child.targetStatus() })


/**
 * The Fetch bridge's request.url is internal, including when a TLS proxy is in front of DSH.
 * DSH already fences browser Origin against the trusted Host. Require it here as an exact HTTP(S)
 * origin (not an optional browser marker), and compare under its scheme as DSH does.
 */
function boardParentOrigin(request) {
  const origin = request.headers.get(BOARD_ADMIT.headers.origin)
  const host = request.headers.get(BOARD_ADMIT.headers.host)
  if (!origin || !host) return undefined
  try {
    const url = new URL(origin)
    if (!BOARD_ADMIT.schemes.includes(url.protocol) || url.origin !== origin) return undefined
    const authority = new URL(url.protocol + '//' + host)
    if (authority.href === authority.origin + '/' && authority.origin === origin) return origin
  } catch { /* not an HTTP(S) origin or authority */ }
}

function boardAdmissionAnswer(answer, parentOrigin, nonce) {
  if (answer?.ok !== true || typeof answer.url !== 'string' || typeof answer.ticket !== 'string' || !answer.ticket) return undefined
  const url = new URL(answer.url)
  const query = BOARD_ADMIT.query
  // No redirect URL, credentials or ticket-bearing parameter may enter the frame address.
  if (!BOARD_ADMIT.schemes.includes(url.protocol) || url.origin === parentOrigin || url.origin !== answer.origin ||
      !url.pathname.endsWith(BOARD_ADMIT.pagePath) || url.href !== url.origin + url.pathname + url.search ||
      url.searchParams.size !== Object.keys(query).length ||
      url.searchParams.get(query.parent) !== parentOrigin || url.searchParams.get(query.nonce) !== nonce) return undefined
  return { ok: true, url: url.href, origin: url.origin, ticket: answer.ticket }
}

async function admitBoard(ctx, request) {
  const ui = usable(ctx, SERVICE.ui)
  if (!ui) return refused(HTTP.unavailable, REFUSAL.connectorMissing)
  if (typeof ui.boardAdmission !== 'function') return refused(HTTP.unavailable, REFUSAL.boardUnavailable)
  const parentOrigin = boardParentOrigin(request)
  const body = await jsonBody(request)
  if (!parentOrigin || !hasExactly(body, BOARD_ADMIT.bodyKeys) || typeof body.key !== 'string' || !body.key ||
      typeof body.nonce !== 'string' || !BOARD_ADMIT.nonce.test(body.nonce)) return refused(HTTP.badRequest, REFUSAL.invalid)
  try {
    const answer = await ui.boardAdmission({ key: body.key, nonce: body.nonce, parentOrigin })
    if (answer?.ok === false) return refused(HTTP.conflict, REFUSAL.boardUnavailable)
    const admission = boardAdmissionAnswer(answer, parentOrigin, body.nonce)
    if (admission) return json(HTTP.ok, admission)
  } catch { /* never expose an exception that may contain connection details or credentials */ }
  return refused(HTTP.badGateway, REFUSAL.failed)
}

/** The routes, as `{path, methods, fetch}`. */
export function routes(ctx) {
  return [
    { path: ROUTE.services, methods: [FETCH.get], fetch: () => json(HTTP.ok, { ok: true, ...availability(ctx, pageRelative), routes: pageRoutes }) },
    { path: ROUTE.status, methods: [FETCH.get], fetch: withChild(ctx, (child) => json(HTTP.ok, statusOf(child))) },
    { path: ROUTE.boardAdmit, methods: [FETCH.post], fetch: (request) => admitBoard(ctx, request) },
    {
      path: ROUTE.admit,
      methods: [FETCH.post],
      fetch: withChild(ctx, async (child, request) => {
        const hostname = loopbackHostname(request)
        if (hostname === undefined) return refused(HTTP.conflict, ADMIT.code.hostnameRefused)
        const body = admitBody(await jsonBody(request))
        if (body === undefined) return refused(HTTP.badRequest, REFUSAL.invalid)
        let admitted
        try { admitted = await child.admit({ ...body, hostname }) } catch (error) { return admitRefusal(error) }
        return typeof admitted?.url === 'string' ? json(HTTP.ok, { ok: true, url: admitted.url }) : refused(HTTP.badGateway, REFUSAL.failed)
      }),
    },
  ]
}

/**
 * Registers every route for the row's life. An absent registry, or a path another row already
 * claimed, leaves that route out and logs it (the client then reads "unavailable"); it never
 * fails the row, as the instance's own routes do (dsh-instance src/host/fetch-routes.js).
 */
export function registerRoutes(ctx, logger) {
  for (const route of routes(ctx)) {
    try { ctx.connection.fetch.register({ ...route, requestBody: FETCH.body }) } catch (error) { logger.warn(LOG.routeUnavailable, route.path, error?.message ?? String(error)) }
  }
}
