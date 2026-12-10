/**
 * ZCP-CODE, ZCP-QR, ZCP-EXCH: the one-time pairing codes (design §4, §5), the QR v2 payload (§4) and the pairing
 * exchange (§5).
 *
 * - codes.js: Boundary Value on the 5-minute life (expiresAt - 1 / expiresAt), State Transition of one code
 *   (waiting → used → paired → gone; waiting → expired → gone; waiting → dropped), Equivalence Partitioning on take()'s
 *   input.
 * - qr.js: Equivalence Partitioning over endpoint lists (LAN only, relay only, both, special characters).
 * - exchange.js: the design's Decision Table (§5 rows), one test per rule, plus the failure rows (refusal / create
 *   failure after the entry was made).
 * Level: unit with the fake clock (fakes.mjs fakeTime) and fake ports.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { FakePhoneTokens, fakeTime, recordingLogger } from './fakes.mjs'
import { CODE, ENDPOINT, EXCHANGE, QR2, ZCP_SUBJECT, ZF } from './zcp-constants.mjs'
import { zcp } from './zcp-subject.mjs'

const ID = Object.freeze({
  issue: 'ZCP-CODE-EP-01', life: 'ZCP-CODE-BVA-01', take: 'ZCP-CODE-EP-02', st: 'ZCP-CODE-ST-01', qr: 'ZCP-QR-EP-01', ex: 'ZCP-EXCH-DT-01', exFail: 'ZCP-EXCH-DT-02',
})
const MS = 1
const MINUTE = 60000
/** A form without the code field. */
const NO_CODE = Symbol('no code')

/** createPairingCodes over a fake clock; `changes` counts onChange calls. */
export async function codesWorld(sdk) {
  const time = fakeTime(ZF.t0)
  const world = { time, changes: 0 }
  world.codes = (await zcp(sdk, 'codes')).createPairingCodes({ now: time.now, timers: time.timers, onChange: () => { world.changes += 1 } })
  for (const member of ZCP_SUBJECT.codesMembers) assert.equal(typeof world.codes[member], 'function', 'the codes have no ' + member + '()')
  return world
}
const listed = (codes, id) => codes.list().find((p) => p.id === id)

/** The token pipeline's parsed form (a frozen null-prototype object). */
export const formOf = (fields) => Object.freeze(Object.assign(Object.create(null), fields))
const ctxOf = (clientId, now = ZF.t0) => ({ origin: 'https://' + ZF.lanA + ':' + ZF.port, client: { clientId, method: 'none' }, failureKey: 'fbtest-failure-key', now })
/** The redemption's success body (fixture). */
const REDEEMED = Object.freeze({ access_token: 'fbtest-access', token_type: 'Bearer', expires_in: 3600, scope: 'full', name: EXCHANGE.label, mcp_url: 'https://' + ZF.lanA + ':' + ZF.port + '/api/agent/mcp' })

/** The redemption's answer for an id another pair holds (R9: the pair store's bind is the one judge of it). */
const ID_TAKEN = Object.freeze({ ok: false, error: EXCHANGE.invalidGrant, countedFailure: false, description: EXCHANGE.idTaken })

/**
 * The exchange over real codes and fake tokens / redemption, recording every call. The fake redemption binds each id to
 * the first secret it redeems (as the pair store's bind does, atomically after a tick so two exchanges can interleave);
 * an id bound to another secret, or listed in `taken`, answers ID_TAKEN.
 */
async function exchangeWorld(sdk, { taken = [], refuse = false, failCreate = false } = {}) {
  const w = await codesWorld(sdk)
  w.tokens = new FakePhoneTokens()
  w.tokens.failCreate = failCreate
  w.redemptions = []
  w.removed = []
  const binds = new Map(taken.map((id, i) => [id, 'fbtest-other-' + i]))
  w.exchange = (await zcp(sdk, 'exchange')).createPairingExchange({
    codes: w.codes,
    tokens: w.tokens,
    redemption: { handle: async (form, ctx) => {
      w.redemptions.push({ form: { ...form }, ctx: structuredClone(ctx) })
      await new Promise((resolve) => setImmediate(resolve))
      if (refuse) return { ok: false, error: EXCHANGE.invalidClient, countedFailure: true }
      const holder = binds.get(ctx.client.clientId)
      if (holder !== undefined && holder !== ctx.client.secret) return ID_TAKEN
      binds.set(ctx.client.clientId, ctx.client.secret)
      return { ok: true, body: { ...REDEEMED, client_id: ctx.client.clientId } }
    } },
    removeToken: async (entryKey) => { w.removed.push(entryKey) },
    logger: recordingLogger(),
  })
  w.issued = w.codes.issue()
  w.send = (clientId, code = w.issued.code) => w.exchange.handle(formOf(code === NO_CODE ? { client_id: clientId } : { client_id: clientId, code }), ctxOf(clientId, w.time.now()))
  return w
}

export function registerCodesCases(sdk) {
  // ---------------------------------------------------------------- codes.js
  caseTest(sdk, ID.issue, 'issue', 'issue() → {id, code, expiresAt}: the code is base64url of 16 random bytes, expiresAt = now + 5 min; two issues differ; the list shows it waiting with no entry', async () => {
    const { codes } = await codesWorld(sdk)
    const a = codes.issue()
    const b = codes.issue()
    assert.match(a.code, CODE.pattern)
    assert.equal(Buffer.from(a.code, 'base64url').length, CODE.bytes)
    assert.equal(a.expiresAt, ZF.t0 + CODE.ttlMs)
    assert.notEqual(a.code, b.code)
    assert.notEqual(a.id, b.id)
    assert.deepEqual({ ...listed(codes, a.id) }, { id: a.id, state: CODE.state.waiting, entryKey: null, expiresAt: a.expiresAt })
  })
  for (const [part, offset, taken] of [['expiresAt - 1 ms', CODE.ttlMs - MS, true], ['expiresAt', CODE.ttlMs, false], ['expiresAt + 1 ms', CODE.ttlMs + MS, false]]) {
    caseTest(sdk, ID.life, part, `take() at t0 + ${offset} ms → ${taken ? 'its id' : 'undefined'}`, async () => {
      const { codes, time } = await codesWorld(sdk)
      const { id, code } = codes.issue()
      await time.advance(offset)
      assert.equal(codes.take(code), taken ? id : undefined)
    })
  }
  for (const [part, input] of [['unknown code', ZF.wrongCode], ['empty', ''], ['undefined', undefined], ['number', 42], ['code with a space', ' x']]) {
    caseTest(sdk, ID.take, part, 'take(' + JSON.stringify(input) + ') → undefined; the issued code is still pending', async () => {
      const { codes } = await codesWorld(sdk)
      codes.issue()
      assert.equal(codes.take(input), undefined)
      assert.equal(codes.pending(), true)
    })
  }
  caseTest(sdk, ID.st, 'single use', 'waiting → take → in flight: a second take → undefined; pending() stays true while in flight; paired → pending() false', async () => {
    const { codes } = await codesWorld(sdk)
    const { id, code } = codes.issue()
    assert.equal(codes.pending(), true)
    assert.equal(codes.take(code), id)
    assert.equal(codes.take(code), undefined)
    assert.equal(codes.pending(), true, 'an in-flight code is not pending')
    assert.deepEqual(pickPairing(listed(codes, id)), { state: CODE.state.waiting, entryKey: null })
    codes.paired(id, 'fbtest-phone-1')
    assert.equal(codes.pending(), false)
  })
  caseTest(sdk, ID.st, 'in flight → restore', 'take → restore(id): waiting and usable again with its original expiresAt (a later take succeeds)', async () => {
    const { codes, time } = await codesWorld(sdk)
    const { id, code, expiresAt } = codes.issue()
    codes.take(code)
    await time.advance(MINUTE)
    codes.restore(id)
    assert.deepEqual({ ...listed(codes, id) }, { id, state: CODE.state.waiting, entryKey: null, expiresAt })
    assert.equal(codes.take(code), id)
  })
  caseTest(sdk, ID.st, 'in flight → drop', 'take → drop(id): gone, not pending', async () => {
    const { codes } = await codesWorld(sdk)
    const { id, code } = codes.issue()
    codes.take(code)
    codes.drop(id)
    assert.equal(listed(codes, id), undefined)
    assert.equal(codes.pending(), false)
  })
  caseTest(sdk, ID.life, 'in flight past expiry', 'taken at expiresAt - 1 ms and never settled: still listed (in flight) at expiresAt; leaves the list at takeTime + 5 min (- 1 ms listed), onChange() called, no longer pending', async () => {
    const w = await codesWorld(sdk)
    const { id, code } = w.codes.issue()
    await w.time.advance(CODE.ttlMs - MS)
    assert.equal(w.codes.take(code), id)
    await w.time.advance(MS)
    assert.ok(listed(w.codes, id), 'an in-flight code was removed at its original expiry')
    assert.equal(w.codes.pending(), true)
    await w.time.advance(CODE.ttlMs - 2 * MS)
    assert.ok(listed(w.codes, id), 'removed before takeTime + 5 min')
    const before = w.changes
    await w.time.advance(MS)
    assert.equal(listed(w.codes, id), undefined, 'still listed at takeTime + 5 min')
    assert.ok(w.changes > before)
    assert.equal(w.codes.pending(), false)
  })
  caseTest(sdk, ID.st, 'pending with two', 'two codes: one paired, the other unused → pending() true; both paired → false', async () => {
    const { codes } = await codesWorld(sdk)
    const [a, b] = [codes.issue(), codes.issue()]
    codes.take(a.code)
    codes.paired(a.id, 'fbtest-phone-a')
    assert.equal(codes.pending(), true)
    codes.take(b.code)
    codes.paired(b.id, 'fbtest-phone-b')
    assert.equal(codes.pending(), false)
  })
  caseTest(sdk, ID.st, 'expired', 'waiting → expiry: listed at expiresAt - 1 ms; at expiresAt it leaves the list by its timer, onChange() is called, pending() false', async () => {
    const w = await codesWorld(sdk)
    const { id } = w.codes.issue()
    assert.equal(w.codes.pending(), true)
    await w.time.advance(CODE.ttlMs - MS)
    assert.ok(listed(w.codes, id), 'gone before its expiry')
    const before = w.changes
    await w.time.advance(MS)
    assert.equal(listed(w.codes, id), undefined, 'still listed at its expiry')
    assert.ok(w.changes > before, 'onChange() was not called at the expiry')
    assert.equal(w.codes.pending(), false)
  })
  for (const [part, pairedAfter] of [['paired at once', 0], ['paired 1 min in', MINUTE], ['paired at expiresAt - 1 ms', CODE.ttlMs - MS]]) {
    caseTest(sdk, ID.st, 'paired (' + part + ')', 'take → paired(id, entryKey): listed paired with the entry until pairedAt + 5 min (- 1 ms listed, at it gone), past the code\'s own expiry', async () => {
      const w = await codesWorld(sdk)
      const { id, code } = w.codes.issue()
      await w.time.advance(pairedAfter)
      assert.equal(w.codes.take(code), id)
      w.codes.paired(id, 'fbtest-phone-1')
      assert.deepEqual({ ...listed(w.codes, id) }, { id, state: CODE.state.paired, entryKey: 'fbtest-phone-1', expiresAt: ZF.t0 + CODE.ttlMs })
      await w.time.advance(CODE.pairedVisibleMs - MS)
      assert.equal(listed(w.codes, id)?.state, CODE.state.paired, 'a paired code left the list before pairedAt + 5 min')
      await w.time.advance(MS)
      assert.equal(listed(w.codes, id), undefined, 'a paired code is still listed at pairedAt + 5 min')
    })
  }
  caseTest(sdk, ID.st, 'dropped', 'waiting → drop(id): unlisted, not pending, its code no longer taken', async () => {
    const { codes } = await codesWorld(sdk)
    const { id, code } = codes.issue()
    codes.drop(id)
    assert.equal(listed(codes, id), undefined)
    assert.equal(codes.pending(), false)
    assert.equal(codes.take(code), undefined)
  })
  caseTest(sdk, ID.st, 'close', 'close(): no timer left; time passing calls onChange() no more', async () => {
    const w = await codesWorld(sdk)
    w.codes.issue()
    w.codes.close()
    assert.equal(w.time.pending(), 0, 'a timer outlived close()')
    const before = w.changes
    await w.time.advance(CODE.ttlMs * 2)
    assert.equal(w.changes, before)
  })

  // ---------------------------------------------------------------- qr.js
  const lan = (address) => ({ type: ENDPOINT.lan, address })
  const relay = (address) => ({ type: ENDPOINT.relay, address })
  const QR_TABLE = Object.freeze([
    ['LAN only', [lan(ZF.lanA + ':' + ZF.port)], ZF.dshName],
    ['two LAN', [lan(ZF.lanA + ':' + ZF.port), lan(ZF.lanB + ':' + ZF.port)], ZF.dshName],
    ['relay only', [relay(ZF.relayUrl)], ZF.dshName],
    ['LAN then relay, special name', [lan(ZF.lanA + ':' + ZF.port), relay(ZF.relayUrl)], ZF.unicodeDshName],
  ])
  for (const [part, endpoints, dshName] of QR_TABLE) {
    caseTest(sdk, ID.qr, part, 'pairingPayload → fishball://pair?v=2&id=…&eps=…&fp=…&code=…&n=… (each value encodeURIComponent-ed, eps = type@address joined by commas); a URL parser reads every value back', async () => {
      const { pairingPayload, endpointText } = await zcp(sdk, 'qr')
      const input = { instanceId: ZF.instanceId, endpoints, fingerprint: 'q1w2e3r4t5y6u7i8o9p0-_ASDFGHJKLZXCVBNMqwertyu', code: 'AbC-_dEf0123456789xyzA', dshName }
      const payload = pairingPayload(input)
      assert.equal(payload, QR2.payload(input))
      assert.ok(payload.startsWith(QR2.prefix))
      const params = new URL(payload).searchParams
      assert.deepEqual([...params.keys()], [...QR2.keys])
      assert.deepEqual([params.get('v'), params.get('id'), params.get('fp'), params.get('code'), params.get('n')], [QR2.version, input.instanceId, input.fingerprint, input.code, dshName])
      assert.deepEqual(params.get('eps').split(QR2.listSeparator), endpoints.map(endpointText))
      assert.deepEqual(endpoints.map(endpointText), endpoints.map((e) => e.type + QR2.typeSeparator + e.address))
    })
  }

  // ---------------------------------------------------------------- exchange.js
  const refused = (error, countedFailure) => ({ ok: false, error, countedFailure })
  caseTest(sdk, ID.ex, '1 no code', 'no code field → {ok: false, invalid_request, countedFailure: false}; the code stays valid', async () => {
    const w = await exchangeWorld(sdk)
    assert.deepEqual(pick(await w.send(ZF.agentId, NO_CODE)), refused(EXCHANGE.invalidRequest, false))
    assert.equal(w.codes.pending(), true)
    assert.equal(w.tokens.createCalls, 0)
  })
  for (const [part, id] of [['missing', undefined], ...ZF.badIds]) {
    caseTest(sdk, ID.ex, '2 client id ' + part, 'client id ' + JSON.stringify(id) + ' → invalid_client, not counted; no entry; the code stays valid', async () => {
      const w = await exchangeWorld(sdk)
      assert.deepEqual(pick(await w.send(id)), refused(EXCHANGE.invalidClient, false))
      assert.equal(w.codes.pending(), true)
      assert.equal(w.tokens.createCalls, 0)
    })
  }
  /** Entries the exchange made and did not remove again. */
  const standing = (w) => w.tokens.made.map((m) => m.entryKey).filter((key) => !w.removed.includes(key))
  const withDescription = (answer) => ({ ...pick(answer), description: answer?.description })
  caseTest(sdk, ID.ex, '3 id taken', 'the id is held by another pair (the redemption says id-taken) → invalid_grant, description id-taken, not counted; no entry stands; the code is NOT used up (a second try with a fresh id pairs)', async () => {
    const w = await exchangeWorld(sdk, { taken: [ZF.agentId] })
    const answer = await w.send(ZF.agentId)
    assert.deepEqual(withDescription(answer), { ...refused(EXCHANGE.invalidGrant, false), description: EXCHANGE.idTaken })
    assert.deepEqual(standing(w), [], 'an entry made for an id-taken exchange still stands')
    assert.equal(w.codes.pending(), true, 'the code was used up by an id-taken refusal')
    assert.equal((await w.send(ZF.otherAgentId)).ok, true)
    assert.equal(standing(w).length, 1)
  })
  caseTest(sdk, ID.ex, '3 id taken, repeated', 'id-taken several times over with one code: each answer is id-taken (not counted), the code stays waiting, no entry stands', async () => {
    const w = await exchangeWorld(sdk, { taken: [ZF.agentId] })
    for (let i = 0; i < 3; i += 1) assert.deepEqual(withDescription(await w.send(ZF.agentId)), { ...refused(EXCHANGE.invalidGrant, false), description: EXCHANGE.idTaken })
    assert.deepEqual(pickPairing(listed(w.codes, w.issued.id)), { state: CODE.state.waiting, entryKey: null })
    assert.deepEqual(standing(w), [])
  })
  caseTest(sdk, ID.ex, '3 race for one id', 'two codes, two exchanges at once for one fresh id: exactly one pairs, the other is invalid_grant id-taken (not counted); one entry stands; the losing code stays usable (a fresh id pairs with it)', async () => {
    const w = await exchangeWorld(sdk)
    const second = w.codes.issue()
    const answers = await Promise.all([w.send(ZF.agentId), w.send(ZF.agentId, second.code)])
    assert.deepEqual(answers.map((a) => a.ok).sort(), [false, true])
    const loser = answers.findIndex((a) => !a.ok)
    assert.deepEqual(withDescription(answers[loser]), { ...refused(EXCHANGE.invalidGrant, false), description: EXCHANGE.idTaken })
    assert.equal(standing(w).length, 1, 'entries standing: ' + JSON.stringify(standing(w)))
    const losingCode = loser === 0 ? w.issued.code : second.code
    assert.equal((await w.send(ZF.otherAgentId, losingCode)).ok, true, 'the losing code was used up')
    assert.equal(standing(w).length, 2)
  })
  caseTest(sdk, ID.ex, '3 id taken, bad code', 'the id is taken and the code unknown: the code is checked first → invalid_grant, counted', async () => {
    const w = await exchangeWorld(sdk, { taken: [ZF.agentId] })
    assert.deepEqual(pick(await w.send(ZF.agentId, ZF.wrongCode)), refused(EXCHANGE.invalidGrant, true))
  })
  for (const [part, prepare] of [
    ['unknown code', async (w) => ZF.wrongCode],
    ['expired code', async (w) => { await w.time.advance(CODE.ttlMs); return w.issued.code }],
    ['used code', async (w) => { assert.equal((await w.send(ZF.otherAgentId)).ok, true); return w.issued.code }],
  ]) {
    caseTest(sdk, ID.ex, '4 ' + part, part + ' → invalid_grant, counted (a guess); no new entry', async () => {
      const w = await exchangeWorld(sdk)
      const code = await prepare(w)
      const made = w.tokens.createCalls
      assert.deepEqual(pick(await w.send(ZF.agentId, code)), refused(EXCHANGE.invalidGrant, true))
      assert.equal(w.tokens.createCalls, made)
    })
  }
  for (const [part, id] of [['valid', ZF.agentId], ...ZF.edgeIds]) {
    caseTest(sdk, ID.ex, '5 ' + part, 'a valid code and id ' + JSON.stringify(id).slice(0, 20) + ' → one phone entry; the redemption runs with client.secret = the new value; {ok: true, body: redemption body + client_secret}; the code is used up and listed paired with the entry', async () => {
      const w = await exchangeWorld(sdk)
      const answer = await w.send(id)
      assert.equal(w.tokens.createCalls, 1)
      const [made] = w.tokens.made
      assert.equal(w.redemptions.length, 1)
      assert.equal(w.redemptions[0].ctx.client.secret, made.value)
      assert.equal(w.redemptions[0].ctx.client.clientId, id)
      assert.deepEqual(answer, { ok: true, body: { ...REDEEMED, client_id: id, [EXCHANGE.clientSecretField]: made.value } })
      assert.equal(w.codes.pending(), false)
      assert.deepEqual(pickPairing(listed(w.codes, w.issued.id)), { state: CODE.state.paired, entryKey: made.entryKey })
      assert.deepEqual(w.removed, [])
    })
  }
  caseTest(sdk, ID.ex, '5 race', 'two exchanges of one code at once: exactly one pairs, the other is invalid_grant (counted); one entry', async () => {
    const w = await exchangeWorld(sdk)
    const answers = await Promise.all([w.send(ZF.agentId), w.send(ZF.otherAgentId)])
    assert.deepEqual(answers.map((a) => a.ok).sort(), [false, true])
    assert.deepEqual(pick(answers.find((a) => !a.ok)), refused(EXCHANGE.invalidGrant, true))
    assert.equal(w.tokens.createCalls, 1)
  })
  for (const [part, options] of [['redemption refused', { refuse: true }], ['create failed', { failCreate: true }]]) {
    caseTest(sdk, ID.exFail, part, part + ' → handle() rejects; an entry made is removed again; the code is used up (a retry is invalid_grant)', async () => {
      const w = await exchangeWorld(sdk, options)
      await assert.rejects(w.send(ZF.agentId))
      assert.deepEqual(w.removed, w.tokens.made.map((m) => m.entryKey))
      if (options.refuse) assert.equal(w.removed.length, 1, 'the entry made was not removed')
      assert.deepEqual(pick(await w.send(ZF.agentId)), refused(EXCHANGE.invalidGrant, true))
    })
  }
}
const pick = (answer) => ({ ok: answer?.ok, error: answer?.error, countedFailure: answer?.countedFailure })
const pickPairing = (p) => ({ state: p?.state, entryKey: p?.entryKey })