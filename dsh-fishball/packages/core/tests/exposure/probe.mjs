/**
 * Requirement C, POST api/fishball/exposure/test {url}: {ok: true, result} or 400 {ok: false, code:
 * 'invalid-url'} for a URL rule A refuses. unreachable: no answer, or a gateway's 502 / 503 / 504 / 530;
 * not-fishball: a HEAD of fishball-core's own client script (its URL in DSH's client-module graph), resolved
 * against the URL, does not answer 200; blocks-framing: CSP frame-ancestors allowing only 'none' / 'self', else
 * X-Frame-Options DENY / SAMEORIGIN; else reachable. The probe sends no cookie or credential, follows no
 * redirect and is bounded in time. Also requirement B's none for a child with no parent: a standalone Fishball
 * with a URL stored reads {url, delivery: {state: none, target: null}}.
 *
 * System level: one standalone Fishball DSH with core (../wire/world.mjs) shared by the rows, and a fake site
 * (./world.mjs) whose page answer each row scripts; the site forwards the client script request to the DSH, as a
 * tunnel in front of this Fishball does, or answers it itself (another site).
 *
 * Techniques: DT (page status × client script answer × framing headers → result; first matching rule wins),
 * BVA (gateway statuses vs their neighbours 500 / 501 / 505), EP (refused URLs → 400), ST (no answer: refused
 * connection, a hanging page).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { DELIVERY, FIXTURE, HARNESS, HTTP, RESULT, ROUTE } from './constants.mjs'
import { closedUrl, exposureWorld, fakeSite, readExposure, testExposure } from './world.mjs'

const T = { timeout: HARNESS.boot + HARNESS.hangBoundMs * 2 }
const show = (v) => JSON.stringify(v)
let shared
/** The one standalone world of this file (booted by the first row that needs it). */
const world = () => (shared ??= exposureWorld(FIXTURE.url)({}))

const page = (status, headers = {}) => ({ status, headers })
const csp = (policy) => ({ [HTTP.csp]: policy })
const xfo = (value) => ({ [HTTP.frameOptions]: value })
const ROWS = Object.freeze([
  ['page 200, this Fishball', page(HTTP.ok), 'forward', RESULT.reachable],
  ['page 401 (sign-in), this Fishball', page(401), 'forward', RESULT.reachable],
  ...HTTP.gatewayDown.map((status) => ['page ' + status, page(status), 'forward', RESULT.unreachable]),
  ...HTTP.otherErrors.map((status) => ['page ' + status, page(status), 'forward', RESULT.reachable]),
  ['client script 404 (another site)', page(HTTP.ok), HTTP.notFound, RESULT.notFishball],
  ['client script 200 elsewhere but page gateway 502', page(502), HTTP.notFound, RESULT.unreachable],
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
const noCredentials = (site) => site.requests.filter((r) => r.headers[HTTP.cookie] !== undefined || r.headers[HTTP.authorization] !== undefined)

export function registerProbeCases() {
  for (const [part, answer, marker, result] of ROWS) {
    caseTest('EXPOSE-TEST-DT-01', part, 'the site answers its page ' + show(answer) + ' and the client script ' + (marker === 'forward' ? 'as this Fishball' : marker) + ' → 200 {ok: true, result: ' + result + '}; no cookie or credential sent; no redirect followed', T, async () => {
      const w = await world()
      const site = await fakeSite(w.h.origin)
      Object.assign(site.script, { page: answer, marker })
      const got = await testExposure(w, { url: site.url })
      assert.equal(got.status, ROUTE.ok, got.text)
      assert.deepEqual(got.json, { ok: true, result })
      assert.ok(site.requests.some((r) => r.path === '/'), 'the page was not requested')
      assert.deepEqual(noCredentials(site), [], 'credentials sent')
      assert.equal(site.requests.some((r) => r.path === FIXTURE.elsewhere), false, 'a redirect was followed')
    })
  }
  caseTest('EXPOSE-TEST-ST-01', 'refused connection', 'nothing listens at the URL → unreachable', T, async () => {
    const got = await testExposure(await world(), { url: await closedUrl() })
    assert.deepEqual([got.status, got.json], [ROUTE.ok, { ok: true, result: RESULT.unreachable }])
  })
  caseTest('EXPOSE-TEST-ST-01', 'hanging page', 'the page never answers → unreachable, answered within a bound', T, async () => {
    const w = await world()
    const site = await fakeSite(w.h.origin)
    site.script.page = 'hang'
    const started = Date.now()
    const got = await testExposure(w, { url: site.url })
    assert.deepEqual([got.status, got.json], [ROUTE.ok, { ok: true, result: RESULT.unreachable }])
    assert.ok(Date.now() - started < HARNESS.hangBoundMs, 'not bounded: ' + (Date.now() - started) + ' ms')
  })
  for (const [part, body] of [['ftp', { url: 'ftp://fb.example/' }], ['http on a public host', { url: 'http://fb.example/' }], ['a query', { url: 'https://fb.example/?a=1' }], ['no url', {}], ['not a string', { url: 443 }]]) {
    caseTest('EXPOSE-TEST-EP-01', part, 'POST ' + show(body) + ' → 400 {ok: false, code: invalid-url}', T, async () => {
      const got = await testExposure(await world(), body)
      assert.deepEqual([got.status, got.json], [ROUTE.badRequest, { ok: false, code: ROUTE.invalidUrl }])
    })
  }
  caseTest('EXPOSE-DLV-DT-01', 'no parent', 'a standalone Fishball (no parent) with an Exposed URL stored: GET api/fishball/exposure → {version: 1, url (normalised), delivery: {state: none, target: null}}', T, async () => {
    const got = await readExposure(await world())
    assert.deepEqual([got.status, got.json], [ROUTE.ok, { version: ROUTE.version, url: FIXTURE.urlNormalised, delivery: { state: DELIVERY.none, target: null } }])
  })
}
