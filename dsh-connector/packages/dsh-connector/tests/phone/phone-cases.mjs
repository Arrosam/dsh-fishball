/**
 * PHONE-READY, PHONE-SYNC, PHONE-MODE and PHONE-CLOSE: the phone module's readiness, tunnel wish and lifecycle
 * (design §3.2 "Wanted", §3.3; task brief A.6), as the token-first item 1 leaves it (R1.7, the lead 2026-12-11):
 * createPhone({readSettings, tokens, hostTrust, listener, tunnel, logger}) → {sync, state, close}; no pair(), no link,
 * no codes, no DSH name.
 *
 * - state(): Decision Table over URL (unset / invalid / valid) × trusted × credentials, in the brief's precedence (one
 *   test per rule); the key set is exactly the eight M3 keys (no connection, relay, tunnelHost, link, pairings).
 * - sync(): Decision Table over URL validity × credentials × phone entries (enabled, disabled, non-phone) →
 *   configure(plan) or configure(undefined); Decision Table over phone.connection (auto / internet publish, lan
 *   publishes nothing); Equivalence Partitioning on the plan's fields (program default, '~/' expansion, TLS listener,
 *   hostname without port). The plan is {credentialsFile, program, rules: [M3's rule]}.
 * - close(): State Transition (open → closed): the tunnel is closed.
 * The QR drawing moved to qr-cases.mjs (QR v1). Level: unit over src/phone/index.js with fake ports (fakes.mjs).
 */
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { CONNECTION, FIXTURE, PAIRING, PHONE_PATH_LIST, PHONE_STATE_KEYS, PUBLIC_URL, READY_REASON, SUBJECT, TUNNEL_STATE } from './constants.mjs'
import { phoneDeps } from './fakes.mjs'
import { makePhone, phoneModule } from './subject.mjs'

const ID = Object.freeze({
  ready: 'PHONE-READY-DT-01', readyEp: 'PHONE-READY-EP-01', sync: 'PHONE-SYNC-DT-01', plan: 'PHONE-SYNC-EP-01', mode: 'PHONE-MODE-DT-01', close: 'PHONE-CLOSE-ST-01', shape: 'PHONE-SHAPE-EP-01',
})
/** A ready phone's settings (valid URL, credentials set). */
const READY = Object.freeze({ publicMcpUrl: PUBLIC_URL.valid, tunnelCredentialsFile: FIXTURE.credentialsFile })
const PHONE_ON = Object.freeze({ phone: true, enabled: true })
/** A status the fake tunnel answers, to show state() passes it through. */
const TUNNEL_SEEN = Object.freeze({ state: TUNNEL_STATE.restarting, reason: 'exited', restarts: 2 })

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
  /** A phone over exactly the R1.7 ports (fakes.mjs phoneDeps): nothing else is handed to createPhone. */
  const world = async (options) => {
    const env = phoneDeps(options)
    env.phone = await makePhone(sdk, env.deps)
    return env
  }
  /**
   * The plan sync() should hand the tunnel for `phone` settings and `listener` (task brief A.6; {credentialsFile,
   * program, rules}: M3's rule is the only one). `override` replaces plan fields (credentialsFile, program) and the
   * rule's hostname.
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

  // ---------------------------------------------------------------- the phone's shape (R1.7)
  caseTest(sdk, ID.shape, 'members', `createPhone(...) answers exactly {${SUBJECT.phoneMembers.join(', ')}} as functions: no pair()`, async () => {
    const env = await world()
    const names = new Set()
    for (let o = env.phone; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const n of Object.getOwnPropertyNames(o)) if (n !== 'constructor' && typeof env.phone[n] === 'function') names.add(n)
    const members = [...names].sort()
    assert.deepEqual(members, [...SUBJECT.phoneMembers].sort())
    assert.equal(env.phone.pair, undefined, 'the phone still has pair()')
  })
  caseTest(sdk, ID.shape, 'state keys', `state() has exactly the keys ${PHONE_STATE_KEYS.join(', ')} (no connection, relay, tunnelHost, link, pairings)`, async () => {
    const env = await world({ phone: { ...READY, connection: CONNECTION.internet, tunnelHostname: FIXTURE.otherHostname }, entries: [PHONE_ON] })
    await env.phone.sync()
    assert.deepEqual(Object.keys(env.phone.state()).sort(), [...PHONE_STATE_KEYS].sort())
  })

  // ---------------------------------------------------------------- state()
  caseTest(sdk, ID.readyEp, 'reasons', 'READY_REASON is exactly the four reason words', async () => {
    assert.deepEqual(Object.values((await phoneModule(sdk)).READY_REASON).sort(), Object.values(READY_REASON).sort())
  })
  for (const [rule, phone, trusted, expected] of READY_TABLE) {
    caseTest(sdk, ID.ready, rule, `state() → ${JSON.stringify(expected)}; tunnel is tunnel.status()`, async () => {
      const env = await world({ phone, trusted, status: TUNNEL_SEEN })
      const state = env.phone.state()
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
  // R11 kept (owner decision M2, 2026-12-11): Same Wi-Fi publishes nothing; auto and internet publish M3's rule.
  const MODES = Object.freeze([[CONNECTION.auto, true], [CONNECTION.internet, true], [CONNECTION.lan, false]])
  for (const [mode, wanted] of MODES) {
    caseTest(sdk, ID.mode, mode, `phone.connection ${mode}, a valid URL, credentials and an enabled phone entry: sync() → configure(${wanted ? 'plan' : 'undefined'})`, async () => {
      const phone = { ...READY, [CONNECTION.field]: mode }
      const env = await world({ phone, entries: [PHONE_ON] })
      await env.phone.sync()
      if (wanted) assert.deepEqual(lastConfigure(env), await expectedPlan(phone))
      else assert.equal(lastConfigure(env), undefined)
    })
  }
  caseTest(sdk, ID.mode, 'lan → auto', 'phone.connection lan, then auto (the next sync): configure(undefined), then configure(plan)', async () => {
    const env = await world({ phone: { ...READY, [CONNECTION.field]: CONNECTION.lan }, entries: [PHONE_ON] })
    await env.phone.sync()
    assert.equal(lastConfigure(env), undefined)
    env.settings.phone[CONNECTION.field] = CONNECTION.auto
    await env.phone.sync()
    assert.deepEqual(lastConfigure(env), await expectedPlan(env.settings.phone))
  })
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
  caseTest(sdk, ID.plan, 'tunnel hostname ignored', 'phone.tunnelHostname set (kept as a setting until item 5, read by nothing): the plan is M3\'s alone', async () => {
    const phone = { ...READY, [CONNECTION.tunnelHostname]: FIXTURE.otherHostname }
    const env = await world({ phone, entries: [PHONE_ON] })
    await env.phone.sync()
    assert.deepEqual(lastConfigure(env), await expectedPlan(phone))
  })
  caseTest(sdk, ID.sync, 'last entry off', 'planned for an enabled phone entry; the entry switched off: the next sync() → configure(undefined)', async () => {
    const env = await world({ phone: { ...READY }, entries: [PHONE_ON] })
    await env.phone.sync()
    assert.notEqual(lastConfigure(env), undefined)
    env.tokens.entries = env.tokens.entries.map((e) => Object.freeze({ ...e, enabled: false }))
    await env.phone.sync()
    assert.equal(lastConfigure(env), undefined)
  })

  // ---------------------------------------------------------------- close()
  caseTest(sdk, ID.close, 'closes the tunnel', 'a synced phone, then close(): the tunnel is closed once', async () => {
    const env = await world({ phone: { ...READY }, entries: [PHONE_ON] })
    await env.phone.sync()
    assert.equal(env.tunnel.closes, 0)
    await env.phone.close()
    assert.equal(env.tunnel.closes, 1)
  })
}
