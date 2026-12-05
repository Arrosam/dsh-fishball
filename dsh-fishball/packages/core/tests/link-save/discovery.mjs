/**
 * F-LINK-SAVE, Connect's discovery and configuration checks, before any authorization request
 * (USE-CASES.md): the CIMD URL classes (R12 = B; FLS-EP-01, FLS-BVA-02), the connector check
 * (FLS-EP-02), endpoint pinning (X-12), PKCE S256 (X-13) and no redirect followed during discovery
 * (X-11); plus the fixture's own row FLS-FIXTURE 1 (both advertised names reach the fake, so no
 * row can contact an unowned port).
 *
 * Level: integration, the world of subject.mjs; every row is fast (no quiet window), one labelled
 * table per oracle, each row in its own world side by side (link-driver sideBySide).
 */
import assert from 'node:assert/strict'
import { tracingChannel } from 'node:diagnostics_channel'
import { get } from 'node:http'
import { text } from 'node:stream/consumers'
import { caseTest } from 'fishball-test-helpers/cases'
import { startConnectFake } from 'fishball-test-helpers/fake-connector'
import { sideBySide } from '../link/link-driver.mjs'
import { CONNECT, ENDPOINT, FIXTURE, HARNESS, K1, MCP, OAUTH, PKCE_METHODS, REDIRECT, REDIRECT_STATUSES, SUBJECT } from './constants.mjs'
import { C, assertNeedsConfiguration, authorize } from './flows.mjs'
import { linkSaveWorld } from './subject.mjs'

const NOT_A_CONNECTOR = CONNECT.configuration.notAConnector
/** Where each advertised name must land: localhost on the IPv6 loopback, 127.0.0.1 on IPv4 (fixture data). */
const ROUTE = Object.freeze({ ipv6: Object.freeze({ address: '::1', family: 6 }), ipv4: Object.freeze({ address: '127.0.0.1', family: 4 }) })
const routes = [
  { host: FIXTURE.host.first, ...ROUTE.ipv6 },
  { host: FIXTURE.host.other, ...ROUTE.ipv4 },
]
/** A world whose fake answers discovery as `script` says (`{metadata}`, `{authorizationServer}`, `{redirect}`). */
async function scripted(t, script = {}, options) {
  const w = await linkSaveWorld(t, options)
  Object.assign(w.f.script, script)
  return w
}
/** The authorization server's document with `fields` overridden (`fields(origin)` may read the target origin). */
const asDoc = (fields) => ({ authorizationServer: typeof fields === 'function' ? fields : () => fields })
/** begin() gives no approval URL (it may reject); Connect ends failed; no authorization request. */
async function assertFailedBeforeAuthorization(w) {
  const b = await w.connect.begin().catch((error) => ({ rejected: String(error) }))
  assert.notEqual(b?.outcome, SUBJECT.outcome.approvalUrl, `begin() answered ${JSON.stringify(b)}`)
  await w.untilConnect(C.failed)
  assert.deepEqual([...w.f.approvalRequests(), ...w.f.codeRequests()], [], 'an authorization request was made')
}

export function registerDiscoveryCases() {
  caseTest('FLS-FIXTURE', 1, 'discovery reaches the fake on both names without a wildcard listener', async (t) => {
    // Observe only this fixture's startup, including any candidate listeners later closed on retry.
    const channel = tracingChannel('net.server.listen').asyncEnd
    const binds = []
    const observe = ({ server }) => {
      const bind = server.address()
      if (bind) binds.push({ server, bind })
    }
    channel.subscribe(observe)
    let fake
    try { fake = await startConnectFake() } finally { channel.unsubscribe(observe) }
    t.after(() => fake.stop())

    for (const { bind } of binds) assert.ok(routes.some((r) => r.address === bind.address), `non-loopback fixture listener: ${bind.address}`)
    for (const { host, address, family } of routes) {
      const target = new URL(fake.url(host))
      assert.equal(target.hostname, host)
      assert.equal(target.port, String(fake.port))
      assert.ok(binds.some(({ server }) => {
        const active = server.address()
        return active?.address === address && active.port === fake.port
      }), `fixture does not own ${address} on its advertised port`)
      // Pin localhost to its IPv6 loopback: no DNS ordering, fallback to IPv4, or contact with another service.
      const discovery = new URL(MCP.paths.protectedResourcePrefix + MCP.paths.mcp, target)
      const response = await new Promise((resolve, reject) => get(discovery, {
        agent: false, family, signal: AbortSignal.timeout(HARNESS.settleMs),
        lookup: (_name, _options, done) => done(null, address, family),
      }, resolve).on('error', reject))
      const body = await text(response)
      assert.equal(response.statusCode, K1.HTTP_STATUS.ok)
      assert.equal(JSON.parse(body).resource, target.href)
    }
    assert.equal(fake.stepRequests(REDIRECT.step.protectedResource).length, routes.length)
  })

  // FLS-EP-01 (R12 = B; CONNECT.configuration) and FLS-BVA-02 (the path at its boundary: "/" is
  // root, "/a" the shortest non-root path). Row 1 (absent) is REM-UC-04 E3's (connect.mjs).
  const CIMD_ROWS = [
    { label: 'FLS-EP-01 3: http: with a path', cimd: FIXTURE.cimd.notHttps, code: CONNECT.configuration.metadataUrlNotHttps },
    { label: 'FLS-EP-01 4 / FLS-BVA-02 1: https: root path "/"', cimd: FIXTURE.cimd.rootSlash, code: CONNECT.configuration.metadataUrlRootPath },
    { label: 'FLS-BVA-02 2: path "/a" (one character)', cimd: FIXTURE.cimd.shortestPath, code: undefined },
  ]
  caseTest('FLS-EP-01', '3, 4 / FLS-BVA-02 1, 2', `CIMD URL http: → ${CONNECT.configuration.metadataUrlNotHttps}; root path "/" → ${CONNECT.configuration.metadataUrlRootPath} (${C.needsConfiguration}, nothing sent); "/a" → an approval URL`, (t) => sideBySide(CIMD_ROWS, async ({ cimd, code }) => {
    const w = await scripted(t, {}, { cimd })
    if (code === undefined) return assert.equal((await w.connect.begin()).outcome, SUBJECT.outcome.approvalUrl)
    await assertNeedsConfiguration(w, code)
    assert.deepEqual(w.connectStatus(), { state: C.needsConfiguration, code })
  }))

  // FLS-EP-02 (the connector check) and X-12 (endpoint pinning: EP over the endpoint classes, BVA at
  // the loopback-name boundary 127.0.0.1 / 127.0.0.2, localhost / foo.localhost, and at "exactly":
  // another port, the other loopback name, a trailing slash) → needs-configuration / not-a-connector.
  const otherOrigin = () => [FIXTURE.wrong.otherOrigin + MCP.paths.issuer]
  const NOT_CONNECTOR_ROWS = [
    { label: 'FLS-EP-02 1: resource path is not the MCP path', script: { metadata: { resource: (origin) => origin + FIXTURE.wrong.resourcePath } } },
    { label: 'FLS-EP-02 2: first authorization server on another origin', script: { metadata: { authorizationServers: otherOrigin } } },
    { label: 'FLS-EP-02 3: first authorization server on another path', script: { metadata: { authorizationServers: (origin) => [origin + FIXTURE.wrong.issuerPath] } } },
    { label: `FLS-EP-02 4: scopes_supported without ${MCP.scope.full}`, script: { metadata: { scopes: [FIXTURE.wrong.scope] } } },
    ...ENDPOINT.authorizeRefused.map(([label, url]) => ({ label: `X-12 authorization_endpoint ${label}`, script: asDoc({ authorization_endpoint: url }) })),
    ...ENDPOINT.tokenRefused.map(([label, make]) => ({ label: `X-12 token_endpoint ${label}`, script: asDoc((origin) => ({ token_endpoint: make(origin) })) })),
  ]
  caseTest('FLS-EP-02', '1–4 / X-12 authorization_endpoint and token_endpoint refused', `a resource, authorization server or scope that is not the connector's, an http authorization_endpoint off the loopback names, or a token_endpoint other than exactly <target origin>${MCP.paths.token} → ${C.needsConfiguration} / ${NOT_A_CONNECTOR}; no approval URL, no authorization request`, (t) => sideBySide(NOT_CONNECTOR_ROWS, async ({ script }) => {
    await assertNeedsConfiguration(await scripted(t, script), NOT_A_CONNECTOR)
  }))

  // X-12 re-baselined (F-FIX requirement correction): a document the metadata schema refuses (an
  // endpoint absent, or no URL) is a failed discovery, not a connector refusal.
  caseTest('X-12', ENDPOINT.invalidDocument.map(([label]) => label).join(', '), `the authorization-server document is invalid → begin() rejects, Connect ${C.failed}; no approval URL, no authorization request`, (t) => sideBySide(ENDPOINT.invalidDocument, async ([, overrides]) => {
    const w = await scripted(t, asDoc(overrides))
    await assert.rejects(w.connect.begin(), 'begin() did not reject on an invalid authorization-server document')
    await w.untilConnect(C.failed)
    assert.deepEqual([...w.f.approvalRequests(), ...w.f.codeRequests()], [], 'an authorization request was made')
  }, ([label]) => label))

  caseTest('X-12', `authorization_endpoint ${ENDPOINT.authorizeAccepted.map(([label]) => label).join(', ')}`, 'an https authorization_endpoint on any host, or http on exactly localhost, 127.0.0.1 or [::1], is accepted: begin() answers an approval URL at that endpoint', (t) => sideBySide(ENDPOINT.authorizeAccepted, async ([, url]) => {
    const w = await scripted(t, asDoc({ authorization_endpoint: url }))
    const b = await w.connect.begin()
    assert.equal(b?.outcome, SUBJECT.outcome.approvalUrl, `begin() answered ${JSON.stringify(b)}`)
    const at = new URL(b.url)
    assert.equal(at.origin + at.pathname, new URL(url).origin + new URL(url).pathname)
    await w.untilConnect(C.authorizing)
  }, ([label]) => label))

  // X-12 "exactly" accepted, and X-13 (R-OA-02): S256 is required in code_challenge_methods_supported.
  const AUTHORIZED_ROWS = [
    { label: 'X-12 token_endpoint exactly <target origin>/api/agent/oauth/token', script: (w) => asDoc({ token_endpoint: w.origin() + MCP.paths.token }) },
    ...PKCE_METHODS.accepted.map(([label, methods]) => ({ label: `X-13 code_challenge_methods_supported ${label}`, script: () => asDoc({ code_challenge_methods_supported: methods }), s256: true })),
  ]
  caseTest('X-12', `token_endpoint exactly <target origin>/api/agent/oauth/token / X-13 code_challenge_methods_supported ${PKCE_METHODS.accepted.map(([label]) => label).join(', ')}`, 'the exact token endpoint, and S256 among the PKCE methods, are accepted: approval URL (with S256), then authorized', (t) => sideBySide(AUTHORIZED_ROWS, async ({ script, s256 }) => {
    const w = await linkSaveWorld(t)
    Object.assign(w.f.script, script(w))
    const { b } = await authorize(w, { token: w.f.addEntry().secret })
    if (s256) assert.equal(new URL(b.url).searchParams.get(OAUTH.codeChallengeMethod), MCP.oauth.pkceMethod)
  }))

  // X-13 refused, and X-11 (design §6.3: credentials are never forwarded on a redirect) during
  // discovery: each step × the kept redirect statuses; the Location is the fake's trap.
  const DISCOVERY_STEPS = [REDIRECT.step.protectedResource, REDIRECT.step.authorizationServer]
  const FAILED_ROWS = [
    ...PKCE_METHODS.refused.map(([label, methods]) => ({ label: `X-13 code_challenge_methods_supported ${label}`, script: asDoc({ code_challenge_methods_supported: methods }) })),
    ...DISCOVERY_STEPS.flatMap((step) => REDIRECT_STATUSES.map((status) => ({ label: `X-11 ${step} ${status}`, script: { redirect: { step, status } }, step }))),
  ]
  caseTest('X-13', `code_challenge_methods_supported ${PKCE_METHODS.refused.map(([label]) => label).join(', ')} / X-11 ${DISCOVERY_STEPS.join(', ')} ${REDIRECT_STATUSES.join(', ')}`, `no S256 in code_challenge_methods_supported, or a discovery step answered with a redirect (not followed: the Location gets no request) → no approval URL, no authorization request; Connect ends ${C.failed}`, (t) => sideBySide(FAILED_ROWS, async ({ script, step }) => {
    const w = await scripted(t, script)
    await assertFailedBeforeAuthorization(w)
    if (step === undefined) return
    assert.ok(w.f.stepRequests(step).length > 0, `precondition: Connect never asked for ${step}`)
    assert.deepEqual(w.f.trapRequests(), [], 'a redirect was followed')
  }))
}
