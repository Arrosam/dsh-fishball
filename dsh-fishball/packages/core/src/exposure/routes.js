/**
 * The Quick access URL Test's owner-only route (single sidebar URL), on DSH's authenticated
 * `connection.fetch` like core's other routes: POST `EXPOSURE.route.test` `{url}`: 200
 * `{ok: true, result}` (probe.js), or 400 `{ok: false, code: 'invalid-url'}` for a body without a URL
 * the Quick access rule accepts (http(s), no user or password). The probe gets the URL without its
 * query and fragment: the URL may carry the owner's `?token=`, and a Test must never present it.
 */
import { HTTP as ROUTE_HTTP, jsonResponse as json, RouteRegistrationHelper } from '../http/routes.js'
import { EXPOSURE } from './constants.js'
import { probeExposedUrl } from './probe.js'

const ROUTE = EXPOSURE.route
const INVALID = Object.freeze({ ok: false, code: EXPOSURE.refusal.invalidUrl })
/** Bodies other routes read the same way: anything unreadable is no body. */
const bodyOf = (request) => request.json().catch(() => undefined)

/** The URL to probe: an accepted URL without its query and fragment, else `undefined`. */
function probedUrlOf(value) {
  let url
  try { url = new URL(typeof value === 'string' ? value.trim() : undefined) } catch { return undefined }
  if (!EXPOSURE.url.schemes.includes(url.protocol) || url.username !== '' || url.password !== '') return undefined
  url.search = ''
  url.hash = ''
  return url.href
}

/**
 * @param {object} ctx core's main row context (`connection.fetch`)
 * @param {{clientModules: () => object | undefined}} deps DSH's client-module registry, read on use (probe.js)
 * @returns {() => Promise<void>} withdraws the route
 */
export function registerExposureRoutes(ctx, { clientModules }) {
  const test = async (request) => {
    const url = probedUrlOf((await bodyOf(request))?.[ROUTE.field])
    if (url === undefined) return json(EXPOSURE.http.badRequest, INVALID)
    return json(ROUTE_HTTP.ok, { ok: true, result: await probeExposedUrl(url, { clientModules: clientModules() }) })
  }
  return new RouteRegistrationHelper(ctx.connection.fetch).install([{ path: ROUTE.test, methods: [ROUTE_HTTP.post], fetch: test }])
}
