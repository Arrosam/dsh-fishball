// Connector-side acceptance through the paired offer, owner issue, and paired
// redeem/validate ports. Fixtures impersonate the host stores, not the registry.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { createBoardAdmission } from '../src/ui/board-admission.js'

const PROFILE = Object.freeze({ base: 'https://fishball.example.test/team/', parentOrigin: 'https://connector.example.test' })
const OTHER_ORIGIN = 'https://other-connector.example.test'
const PATH = '/api/fishball-board-embed/page'
const TIME = Object.freeze({ startMs: 1_800_000_000_000, ticketMs: 60_000 })
const CALLER = Object.freeze({
  scope: 'agent', principalKey: 'paired:test-agent', entryKey: 'entry-a', clientId: 'test-agent',
  audience: PROFILE.parentOrigin + '/api/agent/mcp', generation: 1,
})
const newOffer = () => ({ ...PROFILE, offerId: randomBytes(16).toString('base64url') })

function event() {
  const listeners = new Set()
  return {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    emit: (...args) => { for (const listener of listeners) listener(...args) },
  }
}

function registry(t) {
  const pairEvent = event()
  const revokeEvent = event()
  const presenceEvent = event()
  const { entryKey, principalKey, clientId: id } = CALLER
  let connected = true
  let generation = CALLER.generation
  let now = TIME.startMs
  const api = createBoardAdmission({
    pairs: { byPrincipal: (key) => key === principalKey ? { entryKey, principalKey, id } : undefined, onChange: pairEvent.subscribe },
    tokens: { get: (key) => key === entryKey ? { enabled: true, status: 'ok', generation } : undefined, onRevoked: revokeEvent.subscribe },
    presence: { isConnected: (key) => key === principalKey && connected, onChange: presenceEvent.subscribe },
    now: () => now,
  })
  t.after(() => api.close())
  return {
    api,
    setConnected(value) { connected = value; presenceEvent.emit(principalKey, value) },
    rotateToken() { generation += 1; revokeEvent.emit(entryKey) },
    advance(ms) { now += ms },
  }
}

const ownerIssue = (api, parentOrigin = PROFILE.parentOrigin, nonce = randomUUID()) => ({
  nonce, result: api.admit({ key: CALLER.principalKey, parentOrigin, nonce }),
})
const assertOk = (result) => assert.equal(result.ok, true)
const assertRefused = (result) => assert.equal(result.ok, false)

function advertiseAndIssue(api, caller = CALLER, offer = newOffer()) {
  assertOk(api.offer(offer, caller))
  const { nonce, result } = ownerIssue(api, offer.parentOrigin)
  assertOk(result)
  assert.equal(result.origin, new URL(offer.base).origin)
  const page = new URL(result.url)
  assert.equal(page.pathname, new URL(offer.base).pathname.slice(0, -1) + PATH)
  assert.deepEqual(Object.fromEntries(page.searchParams), { parent: offer.parentOrigin, nonce })
  assert.ok(!result.url.includes(result.ticket), 'ticket is delivered outside the URL')
  return { ...offer, nonce, ticket: result.ticket }
}

function redeemed(api, input, caller = CALLER) {
  const result = api.redeem(input, caller)
  assertOk(result)
  return { grantId: result.grantId, offerId: input.offerId }
}

test('only a current full paired caller can offer; owner issue is tied to the advertised exact parent', (t) => {
  const { api } = registry(t)
  const offer = newOffer()
  assertRefused(ownerIssue(api).result)
  for (const caller of [
    { ...CALLER, scope: 'agent:pair' },
    { ...CALLER, principalKey: 'paired:another-agent' },
    { ...CALLER, generation: CALLER.generation - 1 },
  ]) assertRefused(api.offer(offer, caller))
  assertOk(api.offer(offer, CALLER))
  assertRefused(ownerIssue(api, OTHER_ORIGIN).result)
  const input = advertiseAndIssue(api, CALLER, offer)
  for (const change of [{ nonce: randomUUID() }, { parentOrigin: OTHER_ORIGIN }, { base: PROFILE.base + 'other/' }]) {
    assertRefused(api.redeem({ ...input, ...change }, CALLER))
  }
  const grant = redeemed(api, input)
  assertRefused(api.redeem(input, CALLER))
  assertOk(api.valid(grant, CALLER))
  assertRefused(api.valid(grant, { ...CALLER, scope: 'agent:pair' }))
})

test('owner ticket is usable just before its deadline and not at the deadline', (t) => {
  const { api, advance } = registry(t)
  const offered = advertiseAndIssue(api)
  const { nonce, result } = ownerIssue(api)
  assertOk(result)
  advance(TIME.ticketMs - 1)
  redeemed(api, offered)
  advance(1)
  assertRefused(api.redeem({ ...offered, nonce, ticket: result.ticket }, CALLER))
})

test('disconnect, token rotation, and changed offer each revoke both ticket and grant', (t) => {
  const { api, setConnected, rotateToken } = registry(t)
  const revisedCaller = { ...CALLER, generation: CALLER.generation + 1 }
  const states = [
    { caller: CALLER, revoke() { setConnected(false); setConnected(true) } },
    { caller: CALLER, revoke() { rotateToken() } },
    { caller: revisedCaller, revoke() { assertOk(api.offer({ ...newOffer(), base: PROFILE.base + 'changed/' }, revisedCaller)) } },
  ]
  for (const { caller, revoke } of states) {
    const offered = advertiseAndIssue(api, caller)
    const grant = redeemed(api, offered, caller)
    const { nonce, result } = ownerIssue(api)
    assertOk(result)
    assertOk(api.valid(grant, caller))
    revoke()
    assertRefused(api.valid(grant, caller))
    assertRefused(api.redeem({ ...offered, nonce, ticket: result.ticket }, caller))
  }
})
