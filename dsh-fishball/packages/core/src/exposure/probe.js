/**
 * The Quick access URL Test (`POST api/fishball/exposure/test`): one probe from core's Node process to
 * the URL (without its query and fragment, routes.js), as an anonymous visitor. Each request is bounded (`EXPOSURE.probe.timeoutMs`), carries no
 * cookie or credential, and follows no redirect: a redirect is what the first request of an anonymous
 * visitor gets, and following it could leave the URL's origin. The URL itself is never logged.
 *
 * Answers, first match wins:
 * - `unreachable`: no HTTP answer to either request (DNS, TLS, refused, timeout), or a gateway's
 *   origin-down status;
 * - `not-fishball`: the URL does not serve THIS Fishball. The marker is DSH's own public, revisioned
 *   client bundle of core's package (`plugins/??fishball-core/client.js&rev=<rev>`, the row
 *   `clientModules.graph()` advertises). DSH serves it to anyone (scripts load before sign-in) and
 *   refuses any other revision with 404; the revision is derived from the installed file's
 *   metadata, so another DSH, another Fishball or the main DSH answers 404. It is read relative to
 *   the URL, as the browser's page reads it. No route is added and nothing secret is
 *   compared. Without DSH's client-module registry (no web page at all) this check is skipped;
 * - `blocks-framing`: the page's answer forbids framing by other origins (CSP `frame-ancestors`
 *   allowing only `'none'` / `'self'`, else X-Frame-Options DENY / SAMEORIGIN). It is the anonymous
 *   answer's headers (DSH's 401 before sign-in), which carry what a proxy or tunnel adds;
 * - `reachable`.
 */
import { GUARDS } from '../../contracts/constants.js'
import { EXPOSURE } from './constants.js'

const PROBE = EXPOSURE.probe
const FRAMING = EXPOSURE.framing
const RESULT = EXPOSURE.result

/** One bounded, credential-free request; `undefined` when no HTTP answer came. The body is never read. */
async function request(fetch, url, method) {
  try {
    const response = await fetch(url, { method, redirect: PROBE.redirect, credentials: PROBE.credentials, signal: AbortSignal.timeout(PROBE.timeoutMs) })
    await response.body?.cancel().catch(() => {})
    return response
  } catch { return undefined }
}

/** The document-relative URL of core's own client bundle in this DSH's boot graph, or `undefined`. */
function markerOf(clientModules) {
  return clientModules?.graph?.()?.entries?.find((entry) => entry.id === GUARDS.bundleName)?.url
}

/** Whether the headers forbid framing by another origin (the module header's rule). */
function blocksFraming(headers) {
  const ancestors = (headers.get(FRAMING.csp) ?? '').split(FRAMING.policySeparator)
    .map((policy) => policy.split(FRAMING.directiveSeparator).map((directive) => directive.trim().split(/\s+/u))
      .find(([name]) => name.toLowerCase() === FRAMING.directive))
    .filter((directive) => directive !== undefined)
  // Browsers ignore X-Frame-Options when a policy has frame-ancestors; every policy is enforced.
  if (ancestors.length > 0) return ancestors.some(([, ...sources]) => sources.every((source) => FRAMING.ownOnly.includes(source.toLowerCase())))
  return FRAMING.blockingOptions.includes((headers.get(FRAMING.frameOptions) ?? '').trim().toLowerCase())
}

/**
 * @param {string} url an http(s) URL without credentials, query or fragment (routes.js)
 * @param {{clientModules?: object, fetch?: typeof fetch}} deps DSH's client-module registry, read now
 * @returns {Promise<string>} one of `EXPOSURE.result`
 */
export async function probeExposedUrl(url, { clientModules, fetch = globalThis.fetch }) {
  const marker = markerOf(clientModules)
  const [page, own] = await Promise.all([
    request(fetch, url, PROBE.page),
    marker === undefined ? undefined : request(fetch, new URL(marker, url), PROBE.marker),
  ])
  const answered = (response) => response !== undefined && !PROBE.gatewayDown.includes(response.status)
  if (!answered(page) || (marker !== undefined && !answered(own))) return RESULT.unreachable
  if (marker !== undefined && own.status !== PROBE.found) return RESULT.notFishball
  return blocksFraming(page.headers) ? RESULT.blocksFraming : RESULT.reachable
}
