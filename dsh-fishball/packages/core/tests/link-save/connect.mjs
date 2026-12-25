/**
 * F-LINK-SAVE, Connect (USE-CASES.md): begin → the owner approves → the code exchange → one grant
 * saved → the link reconnects on it; refresh and its failures; the attempt cancelled, forged or
 * overtaken; and when core tells the link to reconnect. Rows: REM-UC-04 Connect main, A3, A4,
 * E3–E7, E9; REM-ST-01 14–19 and the replayed callback; FLS-EP-03 2–3, FLS-EP-04 2, FLS-DT-01
 * rule 1, FLS-DT-03, FLS-BVA-03; X-11 code exchange and refresh; RFIX-F10-* (the grant's
 * principal) and RFIX-F16-* (settings changed during begin).
 *
 * Level: integration, the world of subject.mjs (DSH's real credential store and authorization,
 * F-PAIR's pairing, the helpers' Connect fake and its scripted owner `approvalBrowser`). Rows that
 * share one setup run as one walk; table rows with a quiet window run side by side
 * (link-driver sideBySide), each in its own world.
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { approvalBrowser } from 'fishball-test-helpers/fake-connector'
import { sideBySide } from '../link/link-driver.mjs'
import { CONNECT, FIXTURE, HARNESS, HOSTED_IMPORT, IDENTITY, K1, MCP, OAUTH, REDIRECT, REDIRECT_STATUSES, RFIX, SUBJECT, WEB } from './constants.mjs'
import { C, CODE_GRANTS, S, assertNoLeak, authorize, connected, hostedSaved, lastListenVia, liveGrants, untilAttemptEnded, untilSaved } from './flows.mjs'
import { linkSaveWorld, untilTrue } from './subject.mjs'

/** The record payloads as text, to compare before and after. */
const payloads = (grants) => grants.map((g) => [g.key, JSON.stringify(g.record?.payload ?? null)])
/** The user saves `identity.id`; F-WIRE tells the link (F-PAIR: `link.reconnect()`). */
const setId = (w, id) => { w.settings.set(IDENTITY.idKey, id); w.link.reconnect() }
/** Whether a recorded MCP body is a JSON-RPC notification (no `id`): the old connection's own teardown. */
const isNotification = (r) => { try { return JSON.parse(r.body).id === undefined } catch { return false } }
/**
 * Requests carrying a credential sent since index `from`: token requests, and MCP requests with an
 * Authorization header. Closing the previous connection (its `notifications/cancelled`) is a
 * teardown, not a use of the grant for the new id, so notifications are not counted.
 */
const credentialedSince = (w, from) => w.f.requests.slice(from).filter((r) => r.listener === WEB.webListener && (r.path === MCP.paths.token || (r.headers.authorization !== undefined && !isNotification(r))))
/** begin() parked on discovery: the fake holds its protected-resource answer until `release()`. */
async function heldInDiscovery(w) {
  const release = Promise.withResolvers()
  w.f.script.discoveryHold = release.promise
  const begun = w.connect.begin().then((v) => ({ v }), (e) => ({ e }))
  assert.ok(await untilTrue(() => w.f.stepRequests(REDIRECT.step.protectedResource).length > 0), 'harness: begin() never reached discovery')
  return { begun, release: () => { w.f.script.discoveryHold = undefined; release.resolve() } }
}
/** Every request to the target's origin answers a 403 without a challenge until `stop()`. */
function forbidAll(t, w) {
  const real = globalThis.fetch
  const { origin } = new URL(w.settings.get('target'))
  const stop = () => { globalThis.fetch = real }
  t.after(stop)
  globalThis.fetch = async (input, init) => (new URL(String(input?.url ?? input)).origin === origin ? new Response(null, { status: K1.HTTP_STATUS.forbidden }) : real(input, init))
  return { stop }
}
/** F16: the three settings whose change fences an attempt, each to a valid other value. */
const CHANGES = [
  { label: 'target', change: (w) => w.settings.set('target', w.f.url(FIXTURE.host.other)) },
  { label: 'identity.id', change: (w) => w.settings.set(IDENTITY.idKey, RFIX.otherId) },
  { label: 'connect.clientMetadataUrl', change: (w) => w.settings.set('cimd', RFIX.otherCimd) },
]

export function registerConnectCases() {
  // ================================================================ REM-UC-04 Connect main flow (first)
  caseTest('REM-UC-04', 'main (Connect) 1–2 / REM-ST-01 14', `begin() answers the approval URL: code + PKCE S256, state, resource, ${MCP.oauth.agentIdParameter}=identity.id, the CIMD URL as client id, a loopback ${CONNECT.callback.loopbackPath}; ${C.authorizing} with nothing exchanged, and a second begin answers the same URL`, async (t) => {
    const w = await linkSaveWorld(t)
    await w.untilConnect(C.needsAuthorization)
    const b = await w.connect.begin()
    assert.equal(b?.outcome, SUBJECT.outcome.approvalUrl, `begin() answered ${JSON.stringify(b)}`)
    const url = new URL(b.url)
    const p = url.searchParams
    const redirect = new URL(p.get(OAUTH.redirectUri))
    assert.equal(url.pathname, K1.PATHS.authorize)
    assert.deepEqual({
      responseType: p.get(OAUTH.responseType), method: p.get(OAUTH.codeChallengeMethod), challenge: Boolean(p.get(OAUTH.codeChallenge)), state: Boolean(p.get(OAUTH.state)),
      resource: p.get(OAUTH.resource), agentId: p.get(MCP.oauth.agentIdParameter), clientId: p.get(OAUTH.clientId),
      redirect: `${redirect.protocol}//${redirect.hostname}${redirect.pathname}`, port: Number(redirect.port) > 0,
    }, {
      responseType: MCP.oauth.responseType, method: MCP.oauth.pkceMethod, challenge: true, state: true,
      resource: w.settings.get('target'), agentId: FIXTURE.coreId, clientId: FIXTURE.cimd.valid,
      redirect: `${K1.HOSTS.loopbackScheme}//${WEB.callbackHost}${CONNECT.callback.loopbackPath}`, port: true,
    })
    await w.untilConnect(C.authorizing)
    assert.deepEqual(w.f.codeRequests(), [], 'a code was exchanged before the owner approved')
    assert.deepEqual(await w.connect.begin(), b)
  })

  caseTest('REM-UC-04', 'main (Connect) 3–6 / REM-ST-01 18, invalid (callback replayed)', `the owner approves: the code is exchanged with no secret, one grant is saved, Connect is ${C.authorized}, the link reconnects on the grant; pair answers already-paired with idMatches (no warning, no set_name); a replayed callback changes nothing; after a restart Connect is ${C.authorized} with no browser and no pair`, async (t) => {
    const { w, e, followed } = await connected(t)
    const grants = await liveGrants(w)
    assert.equal(grants.length, 1, `grant records: ${JSON.stringify((await w.grants()).map((g) => g.key))}`)
    assert.equal(grants[0].kind, HOSTED_IMPORT.savedRecord.kind)
    assert.equal(w.recordWrites(grants[0].key), 1, 'the grant was not saved exactly once after the code exchange')
    assert.ok(w.reconnects >= 1, 'core did not tell the link to reconnect after the grant was saved')
    assert.ok(CODE_GRANTS.includes(lastListenVia(w)), `the link listens with ${lastListenVia(w)}, not the Connect grant`)
    assert.deepEqual(w.f.clientCredentialRequests(), [], 'Connect sent a client_credentials request')
    assert.equal(await w.refConfigured(), false, 'Connect wrote the reference')
    assertNoLeak(w, [e.secret])
    // main 6: pairing after Connect.
    await w.untilView('paired')
    const pairs = w.f.callsOf(K1.TOOL.pair)
    assert.ok(pairs.every((c) => c.result?.code === MCP.refusal.alreadyPaired && c.result?.bound?.idMatches === true), `pair results: ${JSON.stringify(pairs.map((c) => c.result))}`)
    assert.equal(w.view().warning ?? null, null, 'the already-paired warning is shown for core\'s own Connect grant')
    assert.deepEqual(w.f.callsOf(K1.TOOL.setName), [], 'set_name was sent although the page set a name')
    assert.equal(w.f.pairs.list()[0].name, FIXTURE.pageName)
    // invalid: the callback replayed after Connect completed.
    const events = w.events.length
    await globalThis.fetch(followed.location, { redirect: 'manual' }).then((r) => r.arrayBuffer()).catch(() => undefined)
    await sleep(HARNESS.quietMs)
    assert.equal(w.recordWrites(grants[0].key, events), 0, 'a replayed callback wrote the grant again')
    assert.equal(w.f.codeRequests().length, 1)
    // 18: restart on the saved grant.
    const pages = w.f.approvalRequests().length
    const pairCount = w.f.callsOf(K1.TOOL.pair).length
    await w.restart()
    await w.untilConnect(C.authorized)
    await w.untilStatus(S.connected)
    await w.untilView('paired')
    assert.equal(w.f.approvalRequests().length, pages)
    assert.equal(w.f.callsOf(K1.TOOL.pair).length, pairCount, 'pair was called again after a restart on the same grant')
  })

  caseTest('REM-UC-04', 'A3', 'the hosted copy for an origin is refused; a Connect that completes for that origin replaces it', async (t) => {
    const { w, a } = await hostedSaved(t)
    // While the hosted copy works Connect is authorized (connect.d.ts); once its entry is retired,
    // the owner connects with a new entry's token.
    w.f.retireEntry(a.entryKey)
    await w.untilStatus(S.refused)
    await w.untilConnect(C.needsAuthorization)
    await authorize(w, { token: w.f.addEntry().secret })
    assert.ok(await untilTrue(async () => !w.holdsValue(await w.hosted(), a.secret)), 'the hosted copy for this origin is still saved after Connect completed')
    assert.equal((await liveGrants(w)).length, 1)
    assert.ok(await untilTrue(() => CODE_GRANTS.includes(lastListenVia(w))), `the link still uses ${lastListenVia(w)}`)
  })

  caseTest('REM-UC-04', 'A4 / FLS-EP-04 2', `an accepted reference token replaces the Connect grant for that origin; core's records (the grant, then the hosted copy) are only under its own scope ${CONNECT.grantRecordScope}`, async (t) => {
    const { w, e } = await connected(t)
    const outside = async () => (await w.recordKeys()).filter((k) => !k.startsWith(CONNECT.grantRecordScope + '/'))
    assert.deepEqual(await outside(), [])
    // The instance's succession retires the old entry (design §5.4), so the new one can take core's id.
    w.f.retireEntry(e.entryKey)
    const b = w.f.addEntry()
    await w.importToken(b.secret)
    await untilSaved(w, b.secret)
    assert.deepEqual(await outside(), [])
    assert.ok(await untilTrue(async () => (await liveGrants(w)).length === 0), 'a Connect grant for this origin is still saved')
    await w.untilStatus(S.connected)
    await w.untilConnect(C.authorized)
  })

  caseTest('REM-UC-04', 'E3 (R12 = B) / FLS-EP-01 1', `connect.clientMetadataUrl unset: ${C.needsConfiguration} / ${CONNECT.configuration.metadataUrlMissing}; begin() sends nothing`, async (t) => {
    const w = await linkSaveWorld(t, { cimd: undefined })
    // R12 = B: a missing setting is known without any request, so status() says so before begin().
    await w.untilConnect(C.needsConfiguration)
    assert.deepEqual(await w.connect.begin(), { outcome: SUBJECT.outcome.needsConfiguration, code: CONNECT.configuration.metadataUrlMissing })
    assert.deepEqual([...w.f.approvalRequests(), ...w.f.codeRequests()], [])
    assert.deepEqual(w.connectStatus(), { state: C.needsConfiguration, code: CONNECT.configuration.metadataUrlMissing })
  })

  caseTest('REM-UC-04', 'E4 / REM-ST-01 17', `the owner cancels on the page: ${C.failed} (code ${K1.OAUTH_ERROR.accessDenied} or null), nothing saved; then begin → approved → ${C.authorized} and the link connects`, async (t) => {
    const w = await linkSaveWorld(t)
    const b = await w.connect.begin()
    await approvalBrowser.approve(b.url, { decision: OAUTH.decision.cancel })
    await untilAttemptEnded(w)
    assert.deepEqual(await w.grants(), [])
    assert.deepEqual(w.f.codeRequests(), [])
    const status = await w.untilConnect(C.failed)
    assert.ok([K1.OAUTH_ERROR.accessDenied, null].includes(status.code), `failed code ${status.code} (connect.d.ts: the OAuth error or null)`)
    await authorize(w, { token: w.f.addEntry().secret })
    await w.untilStatus(S.connected)
  })

  caseTest('REM-UC-04', 'E5 / FLS-EP-03 3', `the code exchange is refused (${K1.OAUTH_ERROR.invalidGrant}): ${C.failed}, nothing saved, the link is not told to reconnect; with a refused reference token too, no value is in any log or status`, async (t) => {
    const w = await linkSaveWorld(t)
    const e = w.f.addEntry()
    w.f.script.codeError = K1.OAUTH_ERROR.invalidGrant
    const b = await w.connect.begin()
    await approvalBrowser.approve(b.url, { token: e.secret })
    await untilAttemptEnded(w)
    assert.deepEqual(await w.grants(), [])
    assert.equal(w.reconnects, 0)
    const status = await w.untilConnect(C.failed)
    assert.ok([K1.OAUTH_ERROR.invalidGrant, null].includes(status.code), `failed code ${status.code} (connect.d.ts: the OAuth error or null)`)
    await w.importToken(w.f.unknownToken())
    await w.untilStatus(S.refused)
    assertNoLeak(w, [e.secret])
  })

  const FORGED = [
    { label: 'E6 (iss): a wrong iss on the callback', mutate: (location) => location.searchParams.set(OAUTH.iss, FIXTURE.wrong.otherOrigin + MCP.paths.issuer) },
    { label: 'E7 (state): a wrong state on the callback', mutate: (location) => location.searchParams.set(OAUTH.state, location.searchParams.get(OAUTH.state) + 'x') },
  ]
  caseTest('REM-UC-04', 'E6 (iss), E7 (state)', 'a wrong iss or state on the callback: the code is not exchanged, nothing is saved, Connect is not authorized', (t) => sideBySide(FORGED, async ({ mutate }) => {
    const w = await linkSaveWorld(t)
    const e = w.f.addEntry()
    const b = await w.connect.begin()
    await approvalBrowser.approve(b.url, { token: e.secret, mutate })
    await untilTrue(() => w.connectStatus()?.state !== C.authorizing, HARNESS.quietMs)
    await sleep(HARNESS.quietMs)
    assert.notEqual(w.connectStatus()?.state, C.authorized)
    assert.deepEqual(w.f.codeRequests(), [], 'the code was exchanged')
    assert.deepEqual(await w.grants(), [])
  }))

  caseTest('REM-UC-04', 'E9', `refresh answers ${K1.OAUTH_ERROR.invalidGrant}: tokens dropped, Connect shows ${C.needsAuthorization} once, no retry loop`, async (t) => {
    const { w } = await connected(t)
    w.f.script.refreshError = K1.OAUTH_ERROR.invalidGrant
    const changes = w.connectChanges.length
    w.f.dropAccess()
    await w.untilConnect(C.needsAuthorization)
    const refreshes = w.f.refreshRequests().length
    await sleep(HARNESS.quietMs * 2)
    assert.equal(w.f.refreshRequests().length, refreshes, 'core kept refreshing after invalid_grant')
    assert.equal(w.connectChanges.slice(changes).filter((s) => s.state === C.needsAuthorization).length, 1, `Connect changes: ${JSON.stringify(w.connectChanges.slice(changes))}`)
    assert.notEqual(w.status()?.state, S.connected)
    assert.deepEqual((await liveGrants(w)).map((g) => g.key), [], 'the dead refresh token is still saved')
  })

  // ================================================================ refresh: REM-ST-01 19 and R14's unbounded chain (FLS-BVA-03)
  const REFRESHES = [
    { label: 'REM-ST-01 19: the access token dies', skewMs: 0 },
    { label: 'FLS-BVA-03 1: a grant ten years old (no chain-age cap)', skewMs: FIXTURE.farFutureMs },
  ]
  caseTest('REM-DT-01', 'rules 2, 4 with a Connect grant', `every answer is a bare 403 (a gate or a proxy, no challenge) → ${S.unreachable}, the grant keeps its tokens, and the link comes back by itself without a new approval; on the open link a bare 403 fails only the call`, async (t) => {
    const { w } = await connected(t)
    const before = payloads(await liveGrants(w))
    assert.equal(before.length, 1, 'harness: one live grant')
    const answerBare403 = forbidAll(t, w)
    await assert.rejects(w.link.callTool(K1.TOOL.approvalAnswer, {}))
    await sleep(HARNESS.quietMs)
    assert.equal(w.status()?.state, S.connected, 'a bare 403 to one call ended the link')
    w.link.reconnect()
    await w.untilStatus(S.unreachable)
    await sleep(HARNESS.quietMs)
    assert.deepEqual(payloads(await liveGrants(w)), before, 'the grant lost its tokens')
    assert.equal(w.connectStatus()?.state, C.authorized)
    answerBare403.stop()
    await w.untilStatus(S.connected)
  })
  caseTest('REM-ST-01', '19 / FLS-BVA-03 1 / FLS-EP-03 2', `Connect ${C.authorized} → the access token dies (also for a grant ten years old: no chain-age cap) → single-flight refresh rotates the grant in place; still ${C.authorized}; no code, verifier, access or refresh token outside the credential store and the typed connector token nowhere`, (t) => sideBySide(REFRESHES, async ({ skewMs }) => {
    const { w, e } = await connected(t)
    w.skew(skewMs)
    const keys = (await w.grants()).map((g) => g.key)
    const issued = w.f.refreshIssued.length
    w.f.dropAccess()
    assert.ok(await untilTrue(() => w.f.refreshIssued.length > issued), 'no refresh after the access token died')
    await w.untilStatus(S.connected)
    const newest = w.f.refreshIssued.at(-1)
    assert.ok(await untilTrue(async () => (await w.grants()).some((g) => w.holdsValue(g.record, newest))), 'the rotated refresh token was not saved')
    assert.deepEqual((await w.grants()).map((g) => g.key), keys, 'refresh wrote another record instead of rotating in place')
    await w.untilConnect(C.authorized)
    assertNoLeak(w, [e.secret])
  }))

  // ================================================================ X-11: no OAuth request of Connect or its token manager follows a redirect
  // (design §6.3). The Location is the fake's trap, another origin: any request there is a followed redirect.
  caseTest('X-11', `${REDIRECT.step.codeExchange} ${REDIRECT_STATUSES.join(', ')}`, `${REDIRECT.step.codeExchange} answered ${REDIRECT_STATUSES.join(' or ')}: the code and code_verifier never reach the Location; nothing saved; Connect ends ${C.failed}`, (t) => sideBySide(REDIRECT_STATUSES, async (status) => {
    const w = await linkSaveWorld(t)
    const e = w.f.addEntry()
    w.f.script.redirect = { step: REDIRECT.step.codeExchange, status }
    const b = await w.connect.begin()
    assert.equal(b?.outcome, SUBJECT.outcome.approvalUrl, `begin() answered ${JSON.stringify(b)}`)
    await approvalBrowser.approve(b.url, { token: e.secret })
    assert.ok(await untilTrue(() => w.f.codeRequests().length > 0), 'precondition: the code was never sent to the token endpoint')
    await w.untilConnect(C.failed)
    await sleep(HARNESS.quietMs)
    assert.deepEqual(w.f.trapRequests().map((r) => `${r.method} ${r.path}`), [], 'the code exchange followed a redirect')
    assert.deepEqual(await w.grants(), [], 'a grant was saved')
    assert.equal(w.reconnects, 0, 'the link was told to reconnect')
  }))
  caseTest('X-11', `${REDIRECT.step.refresh} ${REDIRECT_STATUSES.join(', ')}`, `${REDIRECT.step.refresh} answered ${REDIRECT_STATUSES.join(' or ')}: the refresh_token never reaches the Location; no new token is stored`, (t) => sideBySide(REDIRECT_STATUSES, async (status) => {
    const { w } = await connected(t)
    const before = await w.grants()
    const from = w.f.stepRequests(REDIRECT.step.refresh).length
    w.f.script.redirect = { step: REDIRECT.step.refresh, status }
    w.f.dropAccess()
    assert.ok(await untilTrue(() => w.f.stepRequests(REDIRECT.step.refresh).length > from), 'precondition: no refresh after the access token died')
    await sleep(HARNESS.quietMs)
    assert.deepEqual(w.f.trapRequests().map((r) => `${r.method} ${r.path}`), [], 'the refresh followed a redirect')
    assert.deepEqual(payloads(await w.grants()), payloads(before), 'the saved grant changed after a redirected refresh')
  }))

  // ================================================================ FLS-DT-03: when core tells the link to reconnect (relayed onChange)
  const ON_CHANGE = [
    { label: 'rule 1: a new value in the reference', act: async (w) => { const a = w.f.addEntry(); await w.importToken(a.secret); await untilSaved(w, a.secret) } },
    { label: 'rule 2: a Connect grant saved', act: (w) => authorize(w, { token: w.f.addEntry().secret }) },
  ]
  caseTest('FLS-DT-03', 'rules 1, 2 / FLS-DT-01 rule 1', 'nothing saved and no reference → nothing sent, not connected; a new reference value (core\'s own unset after the save adds none) or a saved Connect grant → onChange once', (t) => sideBySide(ON_CHANGE, async ({ act }) => {
    const w = await linkSaveWorld(t)
    await sleep(HARNESS.quietMs)
    assert.deepEqual(w.f.clientCredentialRequests(), [], 'FLS-DT-01 rule 1: something was presented with nothing saved and no reference')
    assert.notEqual(w.status()?.state, S.connected)
    const before = w.reconnects
    await act(w)
    await sleep(HARNESS.quietMs)
    assert.equal(w.reconnects - before, 1)
  }))

  caseTest('FLS-DT-03', 'rule 4 / RFIX-F16-ST-01 begin after dispose', 'after dispose(), begin() starts no attempt (no request, no approval URL) and a new reference value fires nothing', async (t) => {
    const w = await linkSaveWorld(t)
    let fired = 0
    const dispose = w.core.onChange(() => { fired += 1 })
    await w.core.dispose()
    const from = w.f.requests.length
    const outcome = await w.connect.begin().then((v) => ({ v }), (e) => ({ e }))
    await w.importToken(w.f.addEntry().secret)
    await sleep(HARNESS.quietMs)
    dispose()
    assert.equal(fired, 0)
    assert.notEqual(outcome.v?.outcome, SUBJECT.outcome.approvalUrl, 'a disposed Connect answered an approval URL')
    assert.deepEqual(w.f.requests.slice(from).map((r) => `${r.method} ${r.path}`), [], 'a disposed core sent requests')
  })

  // ================================================================ R-FIX-CORE F10: the grant's principal
  // identity.id leaves the grant's agentId (live, back again, then across a restart) and the grant is
  // no credential; a grant with no agentId and a paired record of another id is not used at all
  // (MULTI-0 security amendment: "All four binding members must match before use").
  caseTest('RFIX-F10-ST-01', 'id changed, id set back, restart with another id / RFIX-F10-DT-01 record id ≠ attempt id, full scope', `identity.id changes after Connect → link ${S.unset}, nothing sent with the grant, Connect ${C.needsAuthorization}; set back → connected, ${C.authorized}; edited while core is down → ${S.unset} after restart; a grant without agentId and a paired record of another id → no pair, no listen, not connected`, async (t) => {
    const { w } = await connected(t)
    await w.untilView('paired')
    // Harness: the connection's own connect-time listen and poll are over before the change is made.
    assert.ok(await untilTrue(() => w.f.eventListens().length > 0 && w.f.callsOf(K1.TOOL.inboxPoll).length > 0), 'harness: the connection never listened and polled')
    const from = w.f.requests.length
    setId(w, RFIX.otherId)
    await w.untilStatus(S.unset)
    await w.untilConnect(C.needsAuthorization)
    await sleep(HARNESS.quietMs)
    assert.deepEqual(credentialedSince(w, from).map((r) => `${r.method} ${r.path} ${r.body.slice(0, 80)}`), [], 'a request carried the grant after the id changed')
    setId(w, FIXTURE.coreId)
    await w.untilStatus(S.connected)
    await w.untilConnect(C.authorized)
    await w.stop()
    w.settings.set(IDENTITY.idKey, RFIX.otherId)
    await w.start()
    await w.untilStatus(S.unset)
    await w.untilConnect(C.needsAuthorization)
    // DT-01: a grant from before agentId was stored (the same record without it).
    await w.stop()
    const [grant] = await w.grants()
    assert.equal(typeof grant?.record?.payload, 'object', 'harness: the grant payload is not an object: ' + typeof grant?.record?.payload)
    const entry = (await w.ctx.credentials.listRecords()).find((e) => String(e.key) === grant.key)
    await w.ctx.credentials.modifyRecord(entry.key, async (current) => {
      const { agentId: _dropped, ...payload } = current.payload
      return { ...current, payload }
    })
    const pairs = w.f.callsOf(K1.TOOL.pair).length
    const listens = w.f.listens.length
    await w.start()
    await sleep(HARNESS.quietMs)
    assert.equal(w.f.callsOf(K1.TOOL.pair).length, pairs, 'pair was called for a mismatched record')
    assert.equal(w.f.listens.length, listens, 'the link listened while held id-mismatch')
    assert.notEqual(w.status()?.state, S.connected)
  })

  // ================================================================ R-FIX-CORE F16: a change while begin() works
  caseTest('RFIX-F16-DT-01', 'target, identity.id, connect.clientMetadataUrl during discovery / RFIX-F16-ST-01 dispose during discovery', `a settings change (or dispose()) while begin() awaits discovery → begin rejects (gives no approval URL after dispose); no authorization request; Connect not ${C.authorizing}`, (t) => sideBySide([
    ...CHANGES.map((row) => ({ ...row, rejects: true })),
    { label: 'dispose()', change: (w) => w.core.dispose(), rejects: false },
  ], async ({ change, rejects }) => {
    const w = await linkSaveWorld(t)
    const held = await heldInDiscovery(w)
    await change(w)
    held.release()
    const outcome = await held.begun
    if (rejects) assert.ok('e' in outcome, 'begin() resolved after a settings change during discovery: ' + JSON.stringify(outcome.v))
    else assert.notEqual(outcome.v?.outcome, SUBJECT.outcome.approvalUrl, 'a disposed Connect answered an approval URL')
    await sleep(HARNESS.quietMs)
    assert.deepEqual(w.f.approvalRequests(), [], 'an authorization request reached the approval page')
    assert.notEqual(w.connectStatus()?.state, C.authorizing)
  }))

  caseTest('RFIX-F16-DT-01', 'target, identity.id, connect.clientMetadataUrl while pending / REM-ST-01 15', `a settings change while the attempt is ${C.authorizing} → the next status() is not ${C.authorizing}; cancel() → ${C.needsAuthorization} or ${C.failed}; the old URL saves nothing`, (t) => sideBySide([
    ...CHANGES.map((row) => ({ ...row, after: (s) => s !== C.authorizing })),
    { label: 'cancel()', change: (w) => w.connect.cancel(), after: (s) => [C.needsAuthorization, C.failed].includes(s) },
  ], async ({ change, after }) => {
    const w = await linkSaveWorld(t)
    const e = w.f.addEntry()
    const b = await w.connect.begin()
    await w.untilConnect(C.authorizing)
    change(w)
    assert.ok(await untilTrue(() => after(w.connectStatus()?.state)), `after the change: ${JSON.stringify(w.connectStatus())}`)
    await approvalBrowser.approve(b.url, { token: e.secret }).catch(() => undefined)
    await sleep(HARNESS.quietMs)
    assert.deepEqual(await w.grants(), [], 'a grant was saved for an overtaken attempt')
    assert.notEqual(w.connectStatus()?.state, C.authorized)
  }))
}
