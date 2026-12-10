/**
 * ZCP-PHONE: the phone module's zero-config parts (design §2, §3.1 "Opens / Stays open / Closes", §4, §6.3):
 * pair(), state() and sync() over a fake phone link and the real pairing codes.
 *
 * - pair(): Use Case (main: a QR v2 of the link's endpoints and identity, no token entry made; E1 no endpoint;
 *   E2 the link fails; E3 no QR renderer). Rows that draw a QR need the qrcode package and are skipped with the
 *   reason when this checkout lacks it; E3 is the row that runs exactly then.
 * - state(): Equivalence Partitioning on phone.connection (each mode / missing / invalid) and phone.relayUrl
 *   (wss / ws / comma / unset); state().link and state().pairings pass the link's and the codes' answers through.
 * - sync(): Decision Table over (enabled phone entry) × (pending code) → the link opened with the mode's plan or closed.
 * Level: unit over src/phone/index.js with fakes (fakes.mjs, this file's fake link).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { settle } from 'dsh-connector-test-helpers/wait'
import { fakeTime, phoneDeps, recordingLogger } from './fakes.mjs'
import { CODE, ENDPOINT, LINK, MODE, PAIR_ANSWER, QR2, ZCP_SETTINGS, ZF } from './zcp-constants.mjs'
import { fakeLink } from './zcp-fakes.mjs'
import { qrcodeMissing, zcp } from './zcp-subject.mjs'

const ID = Object.freeze({ pair: 'ZCP-PHONE-UC-01', mode: 'ZCP-PHONE-EP-01', relay: 'ZCP-PHONE-EP-02', pass: 'ZCP-PHONE-EP-03', sync: 'ZCP-PHONE-DT-01' })
const FINGERPRINT = 'q1w2e3r4t5y6u7i8o9p0-_ASDFGHJKLZXCVBNMqwertyu'
const LAN_EPS = Object.freeze([Object.freeze({ type: ENDPOINT.lan, address: ZF.lanA + ':' + ZF.port })])
/** What the fake link's status() answers (passed through by state()). */
const LINK_STATUS = Object.freeze({ open: true, lan: Object.freeze({ state: LINK.on, port: ZF.port, addresses: Object.freeze([ZF.lanA]) }), mdns: LINK.on, relay: LINK.unavailable })
const PHONE_ON = Object.freeze({ phone: true, enabled: true })

async function phoneWorld(sdk, { phone = {}, entries = [], endpoints } = {}) {
  const env = phoneDeps({ phone, entries, dshName: ZF.dshName })
  const time = fakeTime(ZF.t0)
  env.time = time
  env.link = fakeLink({ endpoints: endpoints ?? LAN_EPS, identity: { instanceId: ZF.instanceId, fingerprint: FINGERPRINT }, status: LINK_STATUS })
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
  const RELAY_TABLE = Object.freeze([
    ['unset (no built-in relay yet)', {}, false, null],
    ['wss', { relayUrl: ZF.relayUrl }, true, ZF.relayUrl],
    ['ws', { relayUrl: 'ws://relay.example/fishball' }, false, null],
    ['comma', { relayUrl: 'wss://relay.example/a,b' }, false, null],
    ['blank', { relayUrl: '   ' }, false, null],
  ])
  for (const [part, phone, usable, planned] of RELAY_TABLE) {
    caseTest(sdk, ID.relay, part, `phone.relayUrl ${JSON.stringify(phone.relayUrl)} → state().relay ${usable}; the link plan's relayUrl ${planned}`, async () => {
      const env = await phoneWorld(sdk, { phone, entries: [PHONE_ON] })
      assert.equal(env.phone.state().relay, usable)
      await env.phone.sync()
      await settle()
      assert.equal(lastPlan(env)?.relayUrl, planned)
    })
  }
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
      else { await env.link.configure({ mode: MODE.auto, relayUrl: null }) }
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