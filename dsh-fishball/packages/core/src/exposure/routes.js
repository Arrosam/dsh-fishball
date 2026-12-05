/**
 * The Exposed URL's owner-only routes (IMPLEMENTATION.md "Fishball side"), on DSH's authenticated
 * `connection.fetch` like core's other routes:
 * - GET `EXPOSURE.route.read`: 200 `{version: 1, url, delivery: {state, target}}`. `url` is the
 *   Exposed URL in force (normalised; `null` for blank or an invalid stored value, the local
 *   default). `delivery.state` is `none` without a URL or without a running parent, else the
 *   parent's `set_page_url` offer state (`sent` / `waiting` / `refused`); `target` is the parent's
 *   name whenever a parent runs and has one, else `null`;
 * - POST `EXPOSURE.route.test` `{url}`: 200 `{ok: true, result}` (probe.js), or 400
 *   `{ok: false, code: 'invalid-url'}` for a body without a URL the rule accepts (url.js).
 */
import { HTTP as ROUTE_HTTP, jsonResponse as json, RouteRegistrationHelper } from '../http/routes.js'
import { EXPOSURE } from './constants.js'
import { probeExposedUrl } from './probe.js'
import { checkExposedUrl } from './url.js'

const ROUTE = EXPOSURE.route
const DELIVERY = EXPOSURE.delivery
const INVALID = Object.freeze({ ok: false, code: EXPOSURE.refusal.invalidUrl })
/** Bodies other routes read the same way: anything unreadable is no body. */
const bodyOf = (request) => request.json().catch(() => undefined)

/**
 * @param {object} ctx core's main row context (`connection.fetch`)
 * @param {object} deps
 * @param {() => string | null} deps.url the Exposed URL in force
 * @param {() => {state: string, name: string | null} | undefined} deps.parent the parent's delivery (targets `parentPageUrl`)
 * @param {() => object | undefined} deps.clientModules DSH's client-module registry, read on use (probe.js)
 * @returns {() => Promise<void>} withdraws both routes
 */
export function registerExposureRoutes(ctx, { url, parent, clientModules }) {
  const read = () => {
    const current = url()
    const delivery = parent()
    const state = current === null || delivery === undefined ? DELIVERY.none : delivery.state
    return json(ROUTE_HTTP.ok, { version: EXPOSURE.snapshotVersion, url: current, delivery: { state, target: delivery?.name ?? null } })
  }
  const test = async (request) => {
    const body = await bodyOf(request)
    const checked = checkExposedUrl(typeof body?.[ROUTE.field] === 'string' ? body[ROUTE.field] : undefined)
    if (!checked.ok || checked.url === null) return json(EXPOSURE.http.badRequest, INVALID)
    return json(ROUTE_HTTP.ok, { ok: true, result: await probeExposedUrl(checked.url, { clientModules: clientModules() }) })
  }
  return new RouteRegistrationHelper(ctx.connection.fetch).install([
    { path: ROUTE.read, methods: [ROUTE_HTTP.get], fetch: read },
    { path: ROUTE.test, methods: [ROUTE_HTTP.post], fetch: test },
  ])
}
