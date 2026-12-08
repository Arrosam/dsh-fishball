/**
 * PHONE-READY, PHONE-SYNC, PHONE-PAIR and PHONE-QR: the phone module's readiness, tunnel wish and
 * pairing (design §3.2 "Wanted", §3.3, §4.1, §5.1–§5.2; task brief A.6).
 *
 * - state(): Decision Table over URL (unset / invalid / valid) × trusted × credentials, in the
 *   brief's precedence (one test per rule).
 * - sync(): Decision Table over URL validity × credentials × phone entries (enabled, disabled,
 *   non-phone) → configure(plan) or configure(undefined); Equivalence Partitioning on the plan's
 *   fields (program default, '~/' expansion, TLS listener, hostname without port).
 * - pair(): Use Case (main: a ready phone; E1: each not-ready reason; E2: the create fails).
 * - qr.js: Equivalence Partitioning on the payload's characters; the SVG is the qrcode drawing of
 *   exactly the payload.
 * Level: unit over src/phone/index.js and src/phone/qr.js with fake ports (fakes.mjs).
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import QRCode from 'qrcode'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { settle } from 'dsh-connector-test-helpers/wait'
import { FIXTURE, PAIRING, PHONE_PATH_LIST, PHONE_STATE_KEYS, PUBLIC_URL, READY_REASON, TUNNEL_STATE } from './constants.mjs'
import { phoneDeps, tokenValue } from './fakes.mjs'
import { makePhone, phoneModule, qrModule } from './subject.mjs'

const ID = Object.freeze({
  ready: 'PHONE-READY-DT-01', readyEp: 'PHONE-READY-EP-01', sync: 'PHONE-SYNC-DT-01', plan: 'PHONE-SYNC-EP-01', pair: 'PHONE-PAIR-UC-01', qr: 'PHONE-QR-EP-01',
})
/** A ready phone's settings (valid URL, credentials set). */
const READY = Object.freeze({ publicMcpUrl: PUBLIC_URL.valid, tunnelCredentialsFile: FIXTURE.credentialsFile })
const PHONE_ON = Object.freeze({ phone: true, enabled: true })
/** A status the fake tunnel answers, to show state() passes it through. */
const TUNNEL_SEEN = Object.freeze({ state: TUNNEL_STATE.restarting, reason: 'exited', restarts: 2 })
const qrcodeSvg = (payload) => QRCode.toString(payload, { ...PAIRING.qrOptions })

/** [rule, phone settings, trusted, expected fields] — precedence: URL unset, invalid, untrusted, no credentials. */
const READY_TABLE = Object.freeze([
  ['1 unset URL', { tunnelCredentialsFile: FIXTURE.credentialsFile }, true, { publicMcpUrl: null, valid: false, host: null, credentialsSet: true, ready: false, reason: READY_REASON.noUrl }],
  ['1 blank URL', { publicMcpUrl: '   ', tunnelCredentialsFile: FIXTURE.credentialsFile }, true, { publicMcpUrl: null, valid: false, host: null, ready: false, reason: READY_REASON.noUrl }],
  ['1 unset URL, nothing else either', {}, false, { publicMcpUrl: null, valid: false, host: null, credentialsSet: false, ready: false, reason: READY_REASON.noUrl }],
  ['2 invalid URL', { publicMcpUrl: PUBLIC_URL.invalid[0][1], tunnelCredentialsFile: FIXTURE.credentialsFile }, true, { publicMcpUrl: PUBLIC_URL.invalid[0][1], valid: false, host: null, ready: false, reason: READY_REASON.invalidUrl }],
  ['2 invalid URL, untrusted, no credentials', { publicMcpUrl: PUBLIC_URL.invalid[0][1] }, false, { publicMcpUrl: PUBLIC_URL.invalid[0][1], valid: false, host: null, credentialsSet: false, ready: false, reason: READY_REASON.invalidUrl }],
  ['3 host not trusted', { ...READY }, false, { publicMcpUrl: PUBLIC_URL.valid, valid: true, host: PUBLIC_URL.validHost, trusted: false, credentialsSet: true, ready: false, reason: READY_REASON.untrusted }],
  ['3 host not trusted, no credentials', { publicMcpUrl: PUBLIC_URL.valid }, false, { valid: true, trusted: false, credentialsSet: false, ready: false, reason: READY_REASON.untrusted }],
  ...FIXTURE.blanks.map(([part, blank]) => [`4 credentials ${part}`, { publicMcpUrl: PUBLIC_URL.valid, tunnelCredentialsFile: blank }, true, { valid: true, host: PUBLIC_URL.validHost, trusted: true, credentialsSet: false, ready: false, reason: READY_REASON.noCredentials }]),
  ['5 ready', { ...READY }, true, { publicMcpUrl: PUBLIC_URL.valid, valid: true, host: PUBLIC_URL.validHost, trusted: true, credentialsSet: true, ready: true, reason: null }],
])
/** The not-ready inputs of pair(), one per reason. */
const NOT_READY = Object.freeze([
  [READY_REASON.noUrl, { tunnelCredentialsFile: FIXTURE.credentialsFile }, true],
  [READY_REASON.invalidUrl, { ...READY, publicMcpUrl: PUBLIC_URL.invalid[0][1] }, true],
  [READY_REASON.untrusted, { ...READY }, false],
  [READY_REASON.noCredentials, { publicMcpUrl: PUBLIC_URL.valid }, true],
])
const pick = (object, keys) => Object.fromEntries(keys.map((k) => [k, object[k]]))

export function registerPhoneCases(sdk) {
  const world = async (options) => {
    const env = phoneDeps(options)
    env.phone = await makePhone(sdk, env.deps)
    return env
  }
  /** The plan sync() should hand the tunnel for `phone` settings and `listener` (task brief A.6). */
  const expectedPlan = async (phone, listener = FIXTURE.listener) => ({
    hostname: new URL(phone.publicMcpUrl).hostname,
    credentialsFile: phone.tunnelCredentialsFile,
    program: phone.cloudflared ?? PAIRING.defaultProgram,
    service: (await phoneModule(sdk)).originService(listener),
    tls: listener.secure === true,
    paths: [...PHONE_PATH_LIST],
  })
  const lastConfigure = (env) => {
    assert.ok(env.tunnel.configures.length > 0, 'sync never called configure')
    return env.tunnel.configures.at(-1)
  }

  // ---------------------------------------------------------------- state()
  caseTest(sdk, ID.readyEp, 'reasons', 'READY_REASON is exactly the four reason words', async () => {
    assert.deepEqual(Object.values((await phoneModule(sdk)).READY_REASON).sort(), Object.values(READY_REASON).sort())
  })
  for (const [rule, phone, trusted, expected] of READY_TABLE) {
    caseTest(sdk, ID.ready, rule, `state() → ${JSON.stringify(expected)}; tunnel is tunnel.status()`, async () => {
      const env = await world({ phone, trusted, status: TUNNEL_SEEN })
      const state = env.phone.state()
      assert.deepEqual(Object.keys(state).sort(), [...PHONE_STATE_KEYS].sort())
      assert.deepEqual(pick(state, Object.keys(expected)), expected)
      assert.deepEqual(state.tunnel, { ...TUNNEL_SEEN })
    })
  }
  caseTest(sdk, ID.readyEp, 'trust asks the URL host', 'a valid URL with a port: the host (with port) is what host trust is asked and what state shows', async () => {
    const env = await world({ phone: { ...READY, publicMcpUrl: PUBLIC_URL.withPort } })
    const state = env.phone.state()
    assert.equal(state.host, PUBLIC_URL.withPortHost)
    assert.ok(env.trustCalls.includes(PUBLIC_URL.withPortHost), 'host trust was asked ' + JSON.stringify(env.trustCalls))
    assert.equal(state.ready, true)
  })

  // ---------------------------------------------------------------- sync()
  const WANTED = Object.freeze([
    ['valid, credentials, enabled phone entry', { ...READY }, [PHONE_ON], true, true],
    ['host not trusted (trust not needed)', { ...READY }, [PHONE_ON], false, true],
    ['disabled phone entry only', { ...READY }, [{ phone: true, enabled: false }], true, false],
    ['enabled non-phone entry only', { ...READY }, [{ phone: false, enabled: true }], true, false],
    ['disabled phone and enabled non-phone', { ...READY }, [{ phone: true, enabled: false }, { phone: false, enabled: true }], true, false],
    ['no entries', { ...READY }, [], true, false],
    ['URL unset', { tunnelCredentialsFile: FIXTURE.credentialsFile }, [PHONE_ON], true, false],
    ['URL invalid', { ...READY, publicMcpUrl: PUBLIC_URL.invalid[0][1] }, [PHONE_ON], true, false],
    ...FIXTURE.blanks.map(([part, blank]) => [`credentials ${part}`, { publicMcpUrl: PUBLIC_URL.valid, tunnelCredentialsFile: blank }, [PHONE_ON], true, false]),
  ])
  for (const [rule, phone, entries, trusted, wanted] of WANTED) {
    caseTest(sdk, ID.sync, rule, `sync() → configure(${wanted ? 'plan' : 'undefined'})`, async () => {
      const env = await world({ phone, entries, trusted })
      await env.phone.sync()
      if (wanted) assert.deepEqual(lastConfigure(env), await expectedPlan(phone))
      else assert.equal(lastConfigure(env), undefined)
    })
  }
  const PLANS = Object.freeze([
    ['program set', { ...READY, cloudflared: FIXTURE.program }, FIXTURE.listener, {}],
    ...FIXTURE.blanks.map(([part, blank]) => [`program ${part}`, { ...READY, cloudflared: blank }, FIXTURE.listener, { program: PAIRING.defaultProgram }]),
    ['credentials under ~/', { ...READY, tunnelCredentialsFile: FIXTURE.homeCredentials }, FIXTURE.listener, { credentialsFile: path.join(os.homedir(), FIXTURE.homeRest) }],
    ['a ~ inside the path', { ...READY, tunnelCredentialsFile: FIXTURE.tildeInside }, FIXTURE.listener, { credentialsFile: FIXTURE.tildeInside }],
    ['URL with a port', { ...READY, publicMcpUrl: PUBLIC_URL.withPort }, FIXTURE.listener, { hostname: PUBLIC_URL.withPortHostname }],
    ['TLS listener', { ...READY }, { ...FIXTURE.listener, secure: true }, {}],
    ['localhost listener', { ...READY }, { ...FIXTURE.listener, host: 'localhost' }, {}],
  ])
  for (const [part, phone, listener, override] of PLANS) {
    caseTest(sdk, ID.plan, part, 'the plan: hostname, credentialsFile, program, service, tls, paths', async () => {
      const env = await world({ phone, entries: [PHONE_ON], listener })
      await env.phone.sync()
      assert.deepEqual(lastConfigure(env), { ...(await expectedPlan(phone, listener)), ...override })
    })
  }

  // ---------------------------------------------------------------- pair()
  for (const [reason, phone, trusted] of NOT_READY) {
    caseTest(sdk, ID.pair, `E1 (${reason})`, `not ready: {ok: false, code: ${reason}}; no token entry is created`, async () => {
      const env = await world({ phone, trusted, entries: [] })
      assert.deepEqual(await env.phone.pair(), { ok: false, code: reason })
      assert.equal(env.tokens.createCalls, 0)
      assert.deepEqual(env.tokens.list(), [])
    })
  }
  for (const [part, url, host, dshName] of [
    ['main', PUBLIC_URL.valid, PUBLIC_URL.validHost, FIXTURE.dshName],
    ['main (port, special name)', PUBLIC_URL.withPort, PUBLIC_URL.withPortHost, FIXTURE.unicodeDshName],
  ]) {
    caseTest(sdk, ID.pair, part, 'ready: one phone entry; {ok, entryKey, label, payload, svg, host, dshName}; the payload carries the URL, the new token and the DSH name; the SVG draws exactly the payload; the tunnel is re-synced with a plan', async () => {
      const env = await world({ phone: { ...READY, publicMcpUrl: url }, dshName })
      const answer = await env.phone.pair()
      assert.equal(env.tokens.createCalls, 1)
      const [made] = env.tokens.made
      assert.deepEqual(Object.keys(answer).sort(), [...PAIRING.answerKeys].sort())
      const payload = PAIRING.payload({ mcpUrl: new URL(url).href, token: made.value, dshName })
      assert.deepEqual({ ...answer, svg: undefined }, { ok: true, entryKey: made.entryKey, label: PAIRING.label, payload, svg: undefined, host, dshName })
      assert.ok(answer.svg.startsWith(PAIRING.svgStart), 'not an SVG: ' + answer.svg.slice(0, 40))
      assert.equal(answer.svg, await qrcodeSvg(payload), 'the SVG is not the QR of the payload')
      // The re-sync is fire-and-forget (review 2026-12-09): it is awaited here only as a harness settle.
      await settle()
      const plan = lastConfigure(env)
      assert.notEqual(plan, undefined, 'the tunnel was not re-synced with a plan after the phone entry was made')
      assert.equal(plan.hostname, new URL(url).hostname)
    })
  }
  caseTest(sdk, ID.pair, 'E2 (create fails)', 'tokens.createPhone rejects: {ok: false, code: operation-failed}', async () => {
    const env = await world({ phone: { ...READY } })
    env.tokens.failCreate = true
    assert.deepEqual(await env.phone.pair(), { ok: false, code: PAIRING.operationFailed })
  })
  caseTest(sdk, ID.pair, 'A1 (two presses)', 'two presses: two entries, two different tokens, two different payloads (one token = one QR)', async () => {
    const env = await world({ phone: { ...READY } })
    const [a, b] = [await env.phone.pair(), await env.phone.pair()]
    assert.equal(env.tokens.createCalls, 2)
    assert.notEqual(a.entryKey, b.entryKey)
    assert.notEqual(a.payload, b.payload)
  })

  // ---------------------------------------------------------------- qr.js
  const payloadCases = Object.freeze([
    ['plain', { mcpUrl: PUBLIC_URL.valid, token: tokenValue(), dshName: FIXTURE.dshName }],
    ['special characters', { mcpUrl: PUBLIC_URL.withPort, token: tokenValue(), dshName: FIXTURE.unicodeDshName }],
  ])
  for (const [part, input] of payloadCases) {
    caseTest(sdk, ID.qr, `payload (${part})`, 'pairingPayload is fishball://pair?v=1&mcp=…&t=…&n=… with each value encodeURIComponent-ed; a URL parser reads each value back', async () => {
      const payload = (await qrModule(sdk)).pairingPayload(input)
      assert.equal(payload, PAIRING.payload(input))
      const params = new URL(payload).searchParams
      assert.deepEqual([params.get('v'), params.get('mcp'), params.get('t'), params.get('n')], ['1', input.mcpUrl, input.token, input.dshName])
    })
  }
  caseTest(sdk, ID.qr, 'svg', 'qrSvg(payload) resolves the qrcode SVG (error correction M) of exactly the payload', async () => {
    const payload = PAIRING.payload(payloadCases[0][1])
    const svg = await (await qrModule(sdk)).qrSvg(payload)
    assert.ok(svg.startsWith(PAIRING.svgStart))
    assert.equal(svg, await qrcodeSvg(payload))
  })
  caseTest(sdk, ID.qr, 'renderer', 'loadQrRenderer() resolves a drawer whose SVG equals qrSvg\'s', async () => {
    const mod = await qrModule(sdk)
    assert.equal(typeof mod.loadQrRenderer, 'function', 'qr.js exports no loadQrRenderer()')
    const draw = await mod.loadQrRenderer()
    const payload = PAIRING.payload(payloadCases[1][1])
    assert.equal(await draw(payload), await mod.qrSvg(payload))
  })
}
