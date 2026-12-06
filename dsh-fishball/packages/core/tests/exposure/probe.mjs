/**
 * POST api/fishball/exposure/test {url} (kept, now the Quick access URL's Test): any http(s) URL without a user or
 * password, query and fragment allowed → 200 {ok: true, result}; blank, not a string, not http(s) or with
 * credentials → 400 {ok: false, code: 'invalid-url'}. The probe requests the URL with its query and fragment
 * removed (so a ?token= is never presented) and resolves the client-script marker against that stripped URL.
 * unreachable: no answer, or a gateway's 502 / 503 / 504 / 530; not-fishball: the HEAD of fishball-core's own
 * client script does not answer 200; blocks-framing: CSP frame-ancestors allowing only 'none' / 'self', else
 * X-Frame-Options DENY / SAMEORIGIN; else reachable. No cookie or credential sent, no redirect followed, bounded
 * in time. GET api/fishball/exposure is removed: 404.
 *
 * System level: one standalone Fishball DSH with core (../wire/world.mjs) shared by the rows, and a fake site
 * (./world.mjs) whose page answer each row scripts.
 *
 * Techniques: DT (page status × client script answer × framing headers → result; first matching rule wins),
 * BVA (gateway statuses vs 500 / 501 / 505), EP (URL partitions: query / fragment / public http accepted,
 * refused ones → 400), ST (no answer: refused connection, a hanging page).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { FIXTURE, HARNESS, HTTP, RESULT, ROUTE } from './constants.mjs'
import { closedUrl, exposureWorld, fakeSite, testExposure } from './world.mjs'

const T = { timeout: HARNESS.boot + HARNESS.hangBoundMs * 2 }
const show = (v) => JSON.stringify(v)
let shared
/** The one standalone world of this file (booted by the first row that needs it). */
const world = () => (shared ??= exposureWorld()({}))
const answered = (got) => [got.status, got.json]
const okResult = (result) => [ROUTE.ok, { ok: true, result }]

const page = (status, headers = {}) => ({ status, headers })
const csp = (policy) => ({ [HTTP.csp]: policy })
const xfo = (value) => ({ [HTTP.frameOptions]: value })
const ROWS = Object.freeze([
  ['page 200, this Fishball', page(HTTP.ok), 'forward', RESULT.reachable],
  ['page 401 (sign-in), this Fishball', page(401), 'forward', RESULT.reachable],
  ...HTTP.gatewayDown.map((status) => ['page ' + status, page(status), 'forward', RESULT.unreachable]),
  ...HTTP.otherErrors.map((status) => ['page ' + status, page(status), 'forward', RESULT.reachable]),
  ['client script 404 (another site)', page(HTTP.ok), HTTP.notFound, RESULT.notFishball],
  ['client script 404 but page gateway 502', page(502), HTTP.notFound, RESULT.unreachable],
  ['client script 404 and framing blocked', page(HTTP.ok, xfo('DENY')), HTTP.notFound, RESULT.notFishball],
  ['CSP frame-ancestors none', page(HTTP.ok, csp("frame-ancestors 'none'")), 'forward', RESULT.blocksFraming],
  ['CSP frame-ancestors self', page(HTTP.ok, csp("default-src 'self'; frame-ancestors 'self'")), 'forward', RESULT.blocksFraming],
  ['CSP frame-ancestors self and an origin', page(HTTP.ok, csp("frame-ancestors 'self' https://main.example")), 'forward', RESULT.reachable],
  ['CSP frame-ancestors *', page(HTTP.ok, csp('frame-ancestors *')), 'forward', RESULT.reachable],
  ['X-Frame-Options DENY', page(HTTP.ok, xfo('DENY')), 'forward', RESULT.blocksFraming],
  ['X-Frame-Options sameorigin', page(HTTP.ok, xfo('sameorigin')), 'forward', RESULT.blocksFraming],
  ['X-Frame-Options ALLOW-FROM', page(HTTP.ok, xfo('ALLOW-FROM https://main.example')), 'forward', RESULT.reachable],
  ['CSP frame-ancestors * over X-Frame-Options DENY', page(HTTP.ok, { ...csp('frame-ancestors *'), ...xfo('DENY') }), 'forward', RESULT.reachable],
  ['CSP without frame-ancestors, X-Frame-Options DENY', page(HTTP.ok, { ...csp("default-src 'self'"), ...xfo('DENY') }), 'forward', RESULT.blocksFraming],
  ['a redirect (not followed)', page(HTTP.found, { [HTTP.location]: FIXTURE.elsewhere }), 'forward', RESULT.reachable],
])
/** The URL's tail after the site's page path: what the probe must strip before it asks. */
const TAILS = Object.freeze([['a query', FIXTURE.query], ['a fragment', FIXTURE.fragment], ['a query and a fragment', FIXTURE.query + FIXTURE.fragment]])
const REFUSED = Object.freeze([
  ['blank', { url: '' }], ['ftp', { url: 'ftp://fb.example/' }], ['a user and password', { url: 'https://user:secret@fb.example/' }],
  ['a user', { url: 'https://user@fb.example/' }], ['no url', {}], ['not a string', { url: 443 }],
])
const noCredentials = (site) => site.requests.filter((r) => r.headers[HTTP.cookie] !== undefined || r.headers[HTTP.authorization] !== undefined)

/** A fresh fake site in front of the shared world, scripted by `script`. */
async function siteWith(script) {
  const w = await world()
  const site = await fakeSite(w.h.origin)
  Object.assign(site.script, script)
  return { w, site }
}

export function registerProbeCases() {
  for (const [part, answer, marker, result] of ROWS) {
    caseTest('EXPOSE-TEST-DT-01', part, 'the site answers its page ' + show(answer) + ' and the client script ' + (marker === 'forward' ? 'as this Fishball' : marker) + ' → 200 {ok: true, result: ' + result + '}; no cookie or credential sent; no redirect followed', T, async () => {
      const { w, site } = await siteWith({ page: answer, marker })
      assert.deepEqual(answered(await testExposure(w, { url: site.url })), okResult(result))
      assert.ok(site.requests.some((r) => r.path === '/'), 'the page was not requested')
      assert.deepEqual(noCredentials(site), [], 'credentials sent')
      assert.equal(site.requests.some((r) => r.path === FIXTURE.elsewhere), false, 'a redirect was followed')
    })
  }
  for (const [part, tail] of TAILS) {
    caseTest('EXPOSE-TEST-EP-02', part, 'a URL with ' + part + ' (' + show(FIXTURE.pagePath + tail) + ') is accepted → reachable; the page is asked at ' + FIXTURE.pagePath + ' with no query; no request carries the URL\'s query or fragment', T, async () => {
      const { w, site } = await siteWith({ pagePath: FIXTURE.pagePath })
      const got = await testExposure(w, { url: new URL(FIXTURE.pagePath, site.url).href + tail })
      assert.deepEqual(answered(got), okResult(RESULT.reachable), got.text)
      const paths = site.requests.map((r) => r.path)
      const pages = paths.filter((p) => new URL(p, site.url).pathname === FIXTURE.pagePath)
      assert.ok(pages.length > 0 && pages.every((p) => p === FIXTURE.pagePath), 'the page asked with a query: ' + show(paths))
      // The client-script marker has DSH's own query (plugins/??…&rev=); only the Test URL's parts must never appear.
      assert.deepEqual(paths.filter((p) => [FIXTURE.query.slice(1), FIXTURE.fragment.slice(1)].some((part) => p.includes(part))), [], "the URL's query or fragment was sent")
    })
  }
  caseTest('EXPOSE-TEST-EP-02', 'http on a public host', 'an http URL off loopback is accepted: ' + FIXTURE.unresolvable + ' (never resolves) → 200 unreachable', T, async () => {
    assert.deepEqual(answered(await testExposure(await world(), { url: FIXTURE.unresolvable })), okResult(RESULT.unreachable))
  })
  caseTest('EXPOSE-TEST-ST-01', 'refused connection', 'nothing listens at the URL → unreachable', T, async () => {
    assert.deepEqual(answered(await testExposure(await world(), { url: await closedUrl() })), okResult(RESULT.unreachable))
  })
  caseTest('EXPOSE-TEST-ST-01', 'hanging page', 'the page never answers → unreachable, answered within a bound', T, async () => {
    const { w, site } = await siteWith({ page: 'hang' })
    const started = Date.now()
    assert.deepEqual(answered(await testExposure(w, { url: site.url })), okResult(RESULT.unreachable))
    assert.ok(Date.now() - started < HARNESS.hangBoundMs, 'not bounded: ' + (Date.now() - started) + ' ms')
  })
  for (const [part, body] of REFUSED) {
    caseTest('EXPOSE-TEST-EP-01', part, 'POST ' + show(body) + ' → 400 {ok: false, code: invalid-url}', T, async () => {
      assert.deepEqual(answered(await testExposure(await world(), body)), [ROUTE.badRequest, { ok: false, code: ROUTE.invalidUrl }])
    })
  }
  caseTest('EXPOSE-READ-01', 'removed', 'GET api/fishball/exposure is not served → 404', T, async () => {
    assert.equal((await (await world()).h.request(ROUTE.read)).status, ROUTE.notFound)
  })
}
