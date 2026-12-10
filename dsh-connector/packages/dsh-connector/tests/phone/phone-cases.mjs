/**
 * PHONE-READY, PHONE-SYNC, PHONE-PAIR and PHONE-QR: the phone module's readiness, tunnel wish and
 * pairing (design §3.2 "Wanted", §3.3, §4.1, §5.1–§5.2; task brief A.6).
 *
 * - state(): Decision Table over URL (unset / invalid / valid) × trusted × credentials, in the
 *   brief's precedence (one test per rule).
 * - sync(): Decision Table over URL validity × credentials × phone entries (enabled, disabled,
 *   non-phone) → configure(plan) or configure(undefined); Equivalence Partitioning on the plan's
 *   fields (program default, '~/' expansion, TLS listener, hostname without port). Amended by zero-config pairing
 *   (§6.2): the plan is {credentialsFile, program, rules}; with no tunnel origin M3's rule is the only one.
 * - pair() and the QR payload: superseded by zero-config pairing (zero-config-pairing.md §2, §4): Pair phone no
 *   longer needs readiness, makes no token entry and draws QR v2; see zcp-phone-cases.mjs and zcp-codes-cases.mjs.
 *   The readiness rows stay: the M3 tunnel card (Advanced → Phone) still shows them; they gate nothing.
 * - qr.js: the SVG is the qrcode drawing of exactly the payload (skipped when this checkout lacks qrcode).
 * Level: unit over src/phone/index.js and src/phone/qr.js with fake ports (fakes.mjs).
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, PAIRING, PHONE_PATH_LIST, PHONE_STATE_KEYS, PUBLIC_URL, READY_REASON, TUNNEL_STATE } from './constants.mjs'
import { phoneDeps } from './fakes.mjs'
import { fakeLink, idleCodes } from './zcp-fakes.mjs'
import { qrcodeMissing } from './zcp-subject.mjs'
import { makePhone, phoneModule, qrModule } from './subject.mjs'

const ID = Object.freeze({
  ready: 'PHONE-READY-DT-01', readyEp: 'PHONE-READY-EP-01', sync: 'PHONE-SYNC-DT-01', plan: 'PHONE-SYNC-EP-01', qr: 'PHONE-QR-EP-01',
})
/** A ready phone's settings (valid URL, credentials set). */
const READY = Object.freeze({ publicMcpUrl: PUBLIC_URL.valid, tunnelCredentialsFile: FIXTURE.credentialsFile })
const PHONE_ON = Object.freeze({ phone: true, enabled: true })
/** A status the fake tunnel answers, to show state() passes it through. */
const TUNNEL_SEEN = Object.freeze({ state: TUNNEL_STATE.restarting, reason: 'exited', restarts: 2 })
/** qrcode's own drawing of `payload` (the package is loaded only by the rows that need it). */
const qrcodeSvg = async (payload) => (await import(PAIRING.qrcode)).default.toString(payload, { ...PAIRING.qrOptions })
/** A payload to draw (fixture data). */
const SAMPLE_PAYLOAD = 'fishball://pair?v=2&id=x&eps=lan%40192.0.2.1%3A1&fp=y&code=z&n=Studio%20DSH'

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
const pick = (object, keys) => Object.fromEntries(keys.map((k) => [k, object[k]]))

export function registerPhoneCases(sdk) {
  const world = async (options) => {
    const env = phoneDeps(options)
    env.phone = await makePhone(sdk, { ...env.deps, link: fakeLink(), codes: idleCodes() })
    return env
  }
  /**
   * The plan sync() should hand the tunnel for `phone` settings and `listener` (task brief A.6; zero-config-pairing.md
   * §6.2: {credentialsFile, program, rules}). The link has no tunnel origin here, so M3's rule is the only one.
   * `override` replaces plan fields (credentialsFile, program) and rule fields (hostname).
   */
  const expectedPlan = async (phone, listener = FIXTURE.listener, { hostname, ...top } = {}) => ({
    credentialsFile: phone.tunnelCredentialsFile,
    program: phone.cloudflared ?? PAIRING.defaultProgram,
    rules: [{
      hostname: hostname ?? new URL(phone.publicMcpUrl).hostname,
      paths: [...PHONE_PATH_LIST],
      service: (await phoneModule(sdk)).originService(listener),
      tls: listener.secure === true,
    }],
    ...top,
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
      // Amended by zero-config pairing: state() also carries connection, relay, link and pairings (zcp-phone-cases.mjs).
      for (const key of PHONE_STATE_KEYS) assert.ok(Object.hasOwn(state, key), 'state() has no ' + key)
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
    caseTest(sdk, ID.plan, part, 'the plan: credentialsFile, program and one rule {hostname, paths, service, tls}', async () => {
      const env = await world({ phone, entries: [PHONE_ON], listener })
      await env.phone.sync()
      assert.deepEqual(lastConfigure(env), await expectedPlan(phone, listener, override))
    })
  }

  // ---------------------------------------------------------------- qr.js (the drawing)
  const qrRow = (part, title, fn) => caseTest(sdk, ID.qr, part, title, async (t) => {
    const reason = await qrcodeMissing()
    if (reason) { t.skip(reason); return }
    await fn()
  })
  qrRow('svg', 'qrSvg(payload) resolves the qrcode SVG (error correction M) of exactly the payload', async () => {
    const svg = await (await qrModule(sdk)).qrSvg(SAMPLE_PAYLOAD)
    assert.ok(svg.startsWith(PAIRING.svgStart))
    assert.equal(svg, await qrcodeSvg(SAMPLE_PAYLOAD))
  })
  qrRow('renderer', 'loadQrRenderer() resolves a drawer whose SVG equals qrSvg\'s', async () => {
    const mod = await qrModule(sdk)
    assert.equal(typeof mod.loadQrRenderer, 'function', 'qr.js exports no loadQrRenderer()')
    const draw = await mod.loadQrRenderer()
    assert.equal(await draw(SAMPLE_PAYLOAD), await mod.qrSvg(SAMPLE_PAYLOAD))
  })
}
