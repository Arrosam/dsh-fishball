/**
 * ZCP-PHONE: the phone module's zero-config parts (design §2, §3.1 "Opens / Stays open / Closes", §4, §6.3):
 * pair(), state() and sync() over a fake phone link and the real pairing codes.
 *
 * - pair(): Use Case (main: a QR v2 of the link's endpoints and identity, no token entry made; E1 no endpoint;
 *   E2 the link fails; E3 no QR renderer). Rows that draw a QR need the qrcode package and are skipped with the
 *   reason when this checkout lacks it; E3 is the row that runs exactly then.
 * - state(): Equivalence Partitioning on phone.connection (each mode / missing / invalid) and phone.tunnelHostname ×
 *   the credentials file (valid / padded upper case / invalid / unset; credentials set / not); state().link.relay by
 *   Decision Table over the link's relay × the tunnel's state; state().pairings passes the codes' answer through.
 * - tunnelHostnameOf: Equivalence Partitioning and Boundary Value (labels of 63 / 64, 253 / 254 in all).
 * - sync(): Decision Table over (enabled phone entry) × (pending code) → the link opened with the mode's plan or closed;
 *   the order link → tunnel (also when the link fails); the tunnel plan by Decision Table over credentials × the
 *   link's origin × M3's Public MCP URL rule (design §6.2 Ingress); pair() opens the tunnel too. R11 (owner decision
 *   M2, 2026-12-11): Decision Table mode × URL × tunnel host — lan publishes nothing, auto / internet as before.
 * Level: unit over src/phone/index.js with fakes (fakes.mjs, zcp-fakes.mjs fakeLink).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { settle } from 'dsh-connector-test-helpers/wait'
import { fakeTime, phoneDeps, recordingLogger } from './fakes.mjs'
import { FIXTURE, PAIRING, PHONE_PATH_LIST, TUNNEL_STATE } from './constants.mjs'
import { CODE, ENDPOINT, HOSTNAME, LINK, MODE, PAIR_ANSWER, QR2, TUNNEL_LINK, TUNNEL_ORIGIN, ZCP_SETTINGS, ZF } from './zcp-constants.mjs'
import { fakeLink } from './zcp-fakes.mjs'
import { qrcodeMissing, zcp } from './zcp-subject.mjs'

const ID = Object.freeze({
  pair: 'ZCP-PHONE-UC-01', mode: 'ZCP-PHONE-EP-01', relay: 'ZCP-PHONE-EP-02', pass: 'ZCP-PHONE-EP-03', sync: 'ZCP-PHONE-DT-01',
  host: 'ZCP-PHONE-EP-04', hostBva: 'ZCP-PHONE-BVA-01', order: 'ZCP-PHONE-ST-01', plan: 'ZCP-PHONE-DT-02', relayState: 'ZCP-PHONE-DT-03', modePlan: 'ZCP-PHONE-DT-04',
})
const FINGERPRINT = 'q1w2e3r4t5y6u7i8o9p0-_ASDFGHJKLZXCVBNMqwertyu'
const LAN_EPS = Object.freeze([Object.freeze({ type: ENDPOINT.lan, address: ZF.lanA + ':' + ZF.port })])
/** What the fake link's status() answers (passed through by state()). */
const LINK_STATUS = Object.freeze({ open: true, lan: Object.freeze({ state: LINK.on, port: ZF.port, addresses: Object.freeze([ZF.lanA]) }), mdns: LINK.on, relay: LINK.unavailable })
const PHONE_ON = Object.freeze({ phone: true, enabled: true })
/** DSH's listener as phoneDeps gives it (fakes.mjs). */
const FIXTURE_LISTENER = FIXTURE.listener

/** The tunnel origin as a bound link reports it (fixture). */
const ORIGIN = Object.freeze({ service: TUNNEL_ORIGIN.service(ZF.originPort), host: ZF.tunnelHost })

async function phoneWorld(sdk, { phone = {}, entries = [], endpoints, origin, linkStatus = LINK_STATUS, tunnelStatus } = {}) {
  const env = phoneDeps({ phone, entries, dshName: ZF.dshName, ...(tunnelStatus ? { status: tunnelStatus } : {}) })
  const time = fakeTime(ZF.t0)
  env.time = time
  env.calls = []
  const configureTunnel = env.tunnel.configure
  env.tunnel.configure = async (plan) => { env.calls.push('tunnel'); return configureTunnel(plan) }
  env.link = fakeLink({ endpoints: endpoints ?? LAN_EPS, identity: { instanceId: ZF.instanceId, fingerprint: FINGERPRINT }, status: linkStatus, origin, calls: env.calls })
  env.codes = (await zcp(sdk, 'codes')).createPairingCodes({ now: time.now, timers: time.timers })
  env.phone = (await zcp(sdk, 'index')).createPhone({ ...env.deps, link: env.link, codes: env.codes, logger: recordingLogger() })
  return env
}
const lastPlan = (env) => env.link.plans.filter(Boolean).at(-1)

export function registerPhoneZcpCases(sdk) {
  const qrNeeded = async (t) => { const reason = await qrcodeMissing(); if (reason) t.skip(reason); return reason !== undefined }

  // ---------------------------------------------------------------- pair()
  caseTest(sdk, ID.pair, 'main', 'nothing configured (empty phone settings, no entries): {ok, pairingId, payload, svg, expiresAt, endpoints, dshName}; payload = QR v2 of the link identity, its endpoints and a fresh code; expiresAt = now + 5 min; no token entry; the code is listed waiting; the link is open', async (t) => {
    if (await qrNeeded(t)) return
    const env = await phoneWorld(sdk)
    const answer = await env.phone.pair()
    assert.deepEqual(Object.keys(answer).sort(), [...PAIR_ANSWER.keys].sort())
    assert.equal(answer.ok, true)
    const code = new URL(answer.payload).searchParams.get('code')
    assert.equal(answer.payload, QR2.payload({ instanceId: ZF.instanceId, endpoints: LAN_EPS, fingerprint: FINGERPRINT, code, dshName: ZF.dshName }))
    assert.ok(answer.svg.startsWith('<svg'))
    assert.deepEqual([answer.expiresAt, answer.dshName], [ZF.t0 + CODE.ttlMs, ZF.dshName])
    assert.deepEqual(answer.endpoints.map((e) => ({ ...e })), LAN_EPS.map((e) => ({ ...e })))
    assert.equal(env.tokens.createCalls, 0, 'pair() made a token entry')
    assert.deepEqual(env.codes.list().map((p) => [p.id, p.state]), [[answer.pairingId, CODE.state.waiting]])
    assert.equal(lastPlan(env).mode, MODE.auto)
    assert.equal(env.link.open(), true)
  })
  caseTest(sdk, ID.pair, 'A1 two presses', 'two presses: two pending codes, two different payloads', async (t) => {
    if (await qrNeeded(t)) return
    const env = await phoneWorld(sdk)
    const [a, b] = [await env.phone.pair(), await env.phone.pair()]
    assert.notEqual(a.payload, b.payload)
    assert.notEqual(a.pairingId, b.pairingId)
  })
  caseTest(sdk, ID.pair, 'E1 no endpoint', 'the link has no endpoint for the mode: {ok: false, code: no-endpoint}; no code stays pending; the link is closed again (no phone entry)', async (t) => {
    if (await qrNeeded(t)) return
    const env = await phoneWorld(sdk, { endpoints: [] })
    assert.deepEqual(await env.phone.pair(), { ok: false, code: PAIR_ANSWER.noEndpoint })
    await settle()
    assert.equal(env.codes.pending(), false)
    assert.equal(env.link.open(), false)
  })
  caseTest(sdk, ID.pair, 'E2 link fails', 'the link cannot be configured: {ok: false, code: operation-failed}; no code stays pending', async (t) => {
    if (await qrNeeded(t)) return
    const env = await phoneWorld(sdk)
    env.link.failConfigure = true
    assert.deepEqual(await env.phone.pair(), { ok: false, code: PAIR_ANSWER.operationFailed })
    assert.equal(env.codes.pending(), false)
  })
  caseTest(sdk, ID.pair, 'E3 no QR renderer', 'qrcode is not installed: {ok: false, code: operation-failed}; no code issued, no token entry (runs only when qrcode is missing)', async (t) => {
    if (await qrcodeMissing() === undefined) { t.skip('qrcode is installed: the main rows cover pair()'); return }
    const env = await phoneWorld(sdk)
    assert.deepEqual(await env.phone.pair(), { ok: false, code: PAIR_ANSWER.operationFailed })
    assert.deepEqual(env.codes.list(), [])
    assert.equal(env.tokens.createCalls, 0)
  })

  // ---------------------------------------------------------------- state(): connection and relay
  const MODE_TABLE = Object.freeze([
    ['missing (default)', {}, MODE.auto],
    ['auto', { connection: MODE.auto }, MODE.auto],
    ['lan', { connection: MODE.lan }, MODE.lan],
    ['internet', { connection: MODE.internet }, MODE.internet],
    ['unknown word', { connection: 'bluetooth' }, MODE.auto],
    ['upper case', { connection: 'LAN' }, MODE.auto],
    ['empty', { connection: '' }, MODE.auto],
    ['number', { connection: 1 }, MODE.auto],
  ])
  for (const [part, phone, mode] of MODE_TABLE) {
    caseTest(sdk, ID.mode, part, `phone.connection ${JSON.stringify(phone.connection)} → state().connection ${mode}; the link is opened with mode ${mode}`, async () => {
      const env = await phoneWorld(sdk, { phone, entries: [PHONE_ON] })
      assert.equal(env.phone.state()[ZCP_SETTINGS.connection], mode)
      await env.phone.sync()
      await settle()
      assert.equal(lastPlan(env)?.mode, mode)
    })
  }
  const TUNNEL_HOST_TABLE = Object.freeze([
    ['valid, credentials', { tunnelHostname: ZF.tunnelHost, tunnelCredentialsFile: ZF.tunnelCredentials }, ZF.tunnelHost],
    ['upper case and padded, credentials', { tunnelHostname: '  Phone.Example.ORG ', tunnelCredentialsFile: ZF.tunnelCredentials }, ZF.tunnelHost],
    ['valid, no credentials', { tunnelHostname: ZF.tunnelHost }, null],
    ['valid, blank credentials', { tunnelHostname: ZF.tunnelHost, tunnelCredentialsFile: '   ' }, null],
    ['invalid (a scheme), credentials', { tunnelHostname: 'wss://' + ZF.tunnelHost, tunnelCredentialsFile: ZF.tunnelCredentials }, null],
    ['invalid (one label), credentials', { tunnelHostname: 'phone', tunnelCredentialsFile: ZF.tunnelCredentials }, null],
    ['unset, credentials', { tunnelCredentialsFile: ZF.tunnelCredentials }, null],
    ['nothing set', {}, null],
  ])
  for (const [part, phone, host] of TUNNEL_HOST_TABLE) {
    caseTest(sdk, ID.relay, part, `phone ${JSON.stringify(phone)} → state().relay ${host !== null}, state().tunnelHost ${host}; the link plan's tunnelHost ${host}`, async () => {
      const env = await phoneWorld(sdk, { phone, entries: [PHONE_ON] })
      const state = env.phone.state()
      assert.deepEqual([state.relay, state.tunnelHost], [host !== null, host])
      await env.phone.sync()
      await settle()
      assert.equal(lastPlan(env)?.tunnelHost, host)
    })
  }

  // ---------------------------------------------------------------- tunnelHostnameOf
  for (const [part, value, expected] of HOSTNAME.valid) {
    caseTest(sdk, value.length > 200 || part.includes('63') ? ID.hostBva : ID.host, part, `tunnelHostnameOf(${JSON.stringify(value).slice(0, 60)}) → ${expected.slice(0, 60)}`, async () => {
      assert.equal((await zcp(sdk, 'index')).tunnelHostnameOf(value), expected)
    })
  }
  for (const [part, value] of [...HOSTNAME.invalid, ...HOSTNAME.unset]) {
    caseTest(sdk, part.includes('64') || part.includes('254') ? ID.hostBva : ID.host, part, `tunnelHostnameOf(${JSON.stringify(value)?.slice(0, 60)}) → undefined`, async () => {
      assert.equal((await zcp(sdk, 'index')).tunnelHostnameOf(value), undefined)
    })
  }

  // ---------------------------------------------------------------- state().link.relay
  const RELAY_STATE_TABLE = Object.freeze([
    ...Object.entries(TUNNEL_LINK).map(([tunnel, shown]) => ['link on, tunnel ' + tunnel, LINK.on, tunnel, shown]),
    ...[LINK.off, LINK.unavailable, LINK.starting, LINK.failed].map((relay) => ['link ' + relay + ', tunnel connected', relay, TUNNEL_STATE.connected, relay]),
    ['link unavailable, tunnel failed', LINK.unavailable, TUNNEL_STATE.failed, LINK.unavailable],
  ])
  for (const [part, relay, tunnel, shown] of RELAY_STATE_TABLE) {
    caseTest(sdk, ID.relayState, part, `the link reports relay ${relay}, the tunnel is ${tunnel} → state().link.relay ${shown}; the rest of the link's status unchanged`, async () => {
      const linkStatus = { ...LINK_STATUS, relay }
      const env = await phoneWorld(sdk, { linkStatus, tunnelStatus: { state: tunnel, reason: null, restarts: 0 } })
      assert.deepEqual(env.phone.state().link, { ...linkStatus, relay: shown })
    })
  }

  // ---------------------------------------------------------------- sync(): order and the tunnel plan
  const SET_UP = Object.freeze({ tunnelHostname: ZF.tunnelHost, tunnelCredentialsFile: ZF.tunnelCredentials })
  caseTest(sdk, ID.order, 'link then tunnel', 'sync() configures the link first, then the tunnel', async () => {
    const env = await phoneWorld(sdk, { phone: SET_UP, entries: [PHONE_ON], origin: ORIGIN })
    await env.phone.sync()
    await settle()
    assert.deepEqual(env.calls, ['link', 'tunnel'])
  })
  caseTest(sdk, ID.order, 'link fails', 'the link rejects its plan: the tunnel is still configured after it', async () => {
    const env = await phoneWorld(sdk, { phone: SET_UP, entries: [PHONE_ON], origin: ORIGIN })
    env.link.failConfigure = true
    await env.phone.sync().catch(() => {})
    await settle()
    assert.deepEqual(env.calls, ['link', 'tunnel'])
  })
  const originRule = Object.freeze({ hostname: ORIGIN.host, paths: Object.freeze([TUNNEL_ORIGIN.path]), service: ORIGIN.service, tls: false })
  const m3Rule = async () => ({ hostname: ZF.publicHost, paths: [...PHONE_PATH_LIST], service: (await zcp(sdk, 'index')).originService(FIXTURE_LISTENER), tls: FIXTURE_LISTENER.secure === true })
  const PLAN_TABLE = Object.freeze([
    ['no credentials', { tunnelHostname: ZF.tunnelHost, publicMcpUrl: ZF.publicMcpUrl }, [PHONE_ON], ORIGIN, false, null],
    ['origin only', SET_UP, [PHONE_ON], ORIGIN, false, ['origin']],
    ['origin and M3', { ...SET_UP, publicMcpUrl: ZF.publicMcpUrl }, [PHONE_ON], ORIGIN, false, ['origin', 'm3']],
    ['M3 only (no origin)', { ...SET_UP, publicMcpUrl: ZF.publicMcpUrl }, [PHONE_ON], undefined, false, ['m3']],
    ['neither', SET_UP, [PHONE_ON], undefined, false, null],
    // The lead, 2026-12-11: M3's rule is wanted whenever the URL is valid and the link is wanted (an enabled phone entry or a pending code).
    ['origin and M3, no phone entry (a code)', { ...SET_UP, publicMcpUrl: ZF.publicMcpUrl }, [], ORIGIN, true, ['origin', 'm3']],
    ['origin and M3, a disabled phone entry and a code', { ...SET_UP, publicMcpUrl: ZF.publicMcpUrl }, [{ phone: true, enabled: false }], ORIGIN, true, ['origin', 'm3']],
    ['M3 only, a code (no origin)', { ...SET_UP, publicMcpUrl: ZF.publicMcpUrl }, [], undefined, true, ['m3']],
    ['nothing wanted (no entry, no code), origin and a valid URL', { ...SET_UP, publicMcpUrl: ZF.publicMcpUrl }, [], ORIGIN, false, ['origin']],
    ['origin, an invalid URL', { ...SET_UP, publicMcpUrl: 'http://dsh.example.org/api/agent/mcp' }, [PHONE_ON], ORIGIN, false, ['origin']],
  ])
  for (const [part, phone, entries, origin, code, rules] of PLAN_TABLE) {
    caseTest(sdk, ID.plan, part, `sync() → tunnel.configure(${rules === null ? 'undefined' : '{credentialsFile, program, rules: [' + rules.join(', ') + ']}'})`, async () => {
      const env = await phoneWorld(sdk, { phone, entries, origin })
      if (code) env.codes.issue()
      await env.phone.sync()
      await settle()
      assert.ok(env.tunnel.configures.length > 0, 'sync never configured the tunnel')
      const want = rules === null ? undefined : { credentialsFile: ZF.tunnelCredentials, program: PAIRING.defaultProgram, rules: await Promise.all(rules.map(async (r) => (r === 'origin' ? { ...originRule, paths: [...originRule.paths] } : m3Rule()))) }
      assert.deepEqual(env.tunnel.configures.at(-1), want)
    })
  }
  // R11 (the lead, 2026-12-11; owner decision M2): Same Wi-Fi publishes nothing through the tunnel. Decision table over
  // mode × Public MCP URL × tunnel hostname (credentials set, an enabled phone entry); the fake link reports an origin
  // as a real one would (bound only when the mode uses the Internet and a tunnel host is set).
  const MODE_PLAN_TABLE = Object.freeze([MODE.auto, MODE.lan, MODE.internet].flatMap((mode) => [false, true].flatMap((url) => [false, true].map((host) => {
    const rules = mode === MODE.lan ? [] : [...(host ? ['origin'] : []), ...(url ? ['m3'] : [])]
    return [mode, url, host, rules.length === 0 ? null : rules]
  }))))
  for (const [mode, url, host, rules] of MODE_PLAN_TABLE) {
    const part = `mode ${mode}, URL ${url ? 'valid' : 'unset'}, tunnel host ${host ? 'set' : 'unset'}`
    caseTest(sdk, ID.modePlan, part, `sync() → tunnel.configure(${rules === null ? 'undefined' : '{credentialsFile, program, rules: [' + rules.join(', ') + ']}'})`, async () => {
      const phone = { connection: mode, tunnelCredentialsFile: ZF.tunnelCredentials, ...(host ? { tunnelHostname: ZF.tunnelHost } : {}), ...(url ? { publicMcpUrl: ZF.publicMcpUrl } : {}) }
      const env = await phoneWorld(sdk, { phone, entries: [PHONE_ON], origin: host && mode !== MODE.lan ? ORIGIN : undefined })
      await env.phone.sync()
      await settle()
      assert.ok(env.tunnel.configures.length > 0, 'sync never configured the tunnel')
      const want = rules === null ? undefined : { credentialsFile: ZF.tunnelCredentials, program: PAIRING.defaultProgram, rules: await Promise.all(rules.map(async (r) => (r === 'origin' ? { ...originRule, paths: [...originRule.paths] } : m3Rule()))) }
      assert.deepEqual(env.tunnel.configures.at(-1), want)
    })
  }
  for (const [part, entries, code] of [['a pending code, no entry', [], true], ['a disabled phone entry and a code', [{ phone: true, enabled: false }], true]]) {
    caseTest(sdk, ID.modePlan, 'mode lan, URL valid, tunnel host set, ' + part, 'the link is wanted by a code: sync() → tunnel.configure(undefined) all the same (lan publishes nothing)', async () => {
      const env = await phoneWorld(sdk, { phone: { ...SET_UP, connection: MODE.lan, publicMcpUrl: ZF.publicMcpUrl }, entries })
      if (code) env.codes.issue()
      await env.phone.sync()
      await settle()
      assert.ok(env.tunnel.configures.length > 0, 'sync never configured the tunnel')
      assert.equal(env.tunnel.configures.at(-1), undefined)
    })
  }
  caseTest(sdk, ID.pair, 'pair opens the tunnel', 'nothing paired yet, the tunnel set up: pair() configures the tunnel with the origin rule (Pair phone reaches the phone over the internet too)', async (t) => {
    if (await qrNeeded(t)) return
    const env = await phoneWorld(sdk, { phone: SET_UP, origin: ORIGIN })
    assert.equal((await env.phone.pair()).ok, true)
    await settle()
    assert.deepEqual(env.tunnel.configures.at(-1), { credentialsFile: ZF.tunnelCredentials, program: PAIRING.defaultProgram, rules: [{ ...originRule, paths: [...originRule.paths] }] })
  })
  caseTest(sdk, ID.pass, 'link and pairings', 'state().link is the link\'s status(); state().pairings is the codes\' list()', async () => {
    const env = await phoneWorld(sdk)
    const issued = env.codes.issue()
    const state = env.phone.state()
    assert.deepEqual(state.link, LINK_STATUS)
    assert.deepEqual(state.pairings, env.codes.list())
    assert.equal(state.pairings[0].id, issued.id)
  })

  // ---------------------------------------------------------------- sync()
  const SYNC_TABLE = Object.freeze([
    ['enabled phone entry, no code', [PHONE_ON], false, true],
    ['enabled phone entry and a code', [PHONE_ON], true, true],
    ['no entry, a pending code', [], true, true],
    ['disabled phone entry, no code', [{ phone: true, enabled: false }], false, false],
    ['enabled non-phone entry, no code', [{ phone: false, enabled: true }], false, false],
    ['no entry, no code', [], false, false],
  ])
  for (const [part, entries, code, open] of SYNC_TABLE) {
    caseTest(sdk, ID.sync, part, `sync() → the link ${open ? 'opened with a plan' : 'closed'}`, async () => {
      const env = await phoneWorld(sdk, { entries })
      if (code) env.codes.issue()
      else { await env.link.configure({ mode: MODE.auto, tunnelHost: null }) }
      await env.phone.sync()
      await settle()
      assert.equal(env.link.open(), open, JSON.stringify(env.link.plans))
    })
  }
  caseTest(sdk, ID.sync, 'last entry off', 'open for an enabled phone entry; the entry switched off and no code: sync() closes the link', async () => {
    const env = await phoneWorld(sdk, { entries: [PHONE_ON] })
    await env.phone.sync()
    await settle()
    assert.equal(env.link.open(), true)
    env.tokens.entries = env.tokens.entries.map((e) => ({ ...e, enabled: false }))
    await env.phone.sync()
    await settle()
    assert.equal(env.link.open(), false)
  })
}
