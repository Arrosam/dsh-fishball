/**
 * GATE3: the tunnel-aware gate (token-first item 3, the lead's R3, 2026-12-11; ARCH §3.2).
 *
 * - tunnelAwareGate(dshGate, marks, tunnelGate): Decision Table over (request marked by the door?) × (tunnelGate()
 *   defined?) × (check / admit): unmarked → dshGate.check; marked → tunnelGate().check, or a body-less 403 when
 *   tunnelGate() is undefined; admit → dshGate.admit always. Recording fakes show which gate was asked.
 * - tunnelGateFor(hostname, {approvalPort, now}): the shared request gate for the tunnel host (127.0.0.1, secure,
 *   trustedHosts [hostname]), Equivalence Partitioning: Host = hostname passes (no 503 although not loopback), another
 *   Host 403, an Origin 403, a wrong method 405 with Allow.
 * Level: unit over src/phone/index.js with createRequestMarks real.
 */
import assert from 'node:assert/strict'
import { DOOR, FIXTURE, HTTP, PATHS, TRUST, TUNNEL_FIXTURE as F } from './constants.mjs'
import { GATE_SURFACE, REQUEST_GATE } from '../../mcp-schema/index.js'
import { item3Module } from './subject.mjs'

const ID = Object.freeze({ aware: 'GATE3-DT-01', forHost: 'GATE3-EP-01' })
const STATUS = Object.freeze({ forbidden: 403, methodNotAllowed: 405, unavailable: 503 })
/** Distinct answers of the fake gates, so a case can tell which one answered. */
const ANSWER = Object.freeze({
  dshCheck: Object.freeze({ pass: false, status: 418, headers: {}, body: null }),
  tunnelCheck: Object.freeze({ pass: true }),
  dshAdmit: Object.freeze({ pass: true, done() {} }),
})
/** A caller's cf-connecting-ip (fixture). */
const CALLER_ADDRESS = '203.0.113.7'
const CALLER = Object.freeze({ entryKey: 'fbtest-entry', clientId: 'fbm-0123456789abcdef' })

/** A recording gate answering `check` and `admit` as given. */
function fakeGate(check, admit) {
  const gate = { checks: [], admits: [] }
  gate.check = (req, surface) => { gate.checks.push({ req, surface }); return check }
  gate.admit = (req, surface, caller) => { gate.admits.push({ req, surface, caller }); return admit }
  return gate
}
/** A request as the gate reads it (method, url / path, headers). */
const request = ({ method = HTTP.post, path = PATHS.mcp, host = F.hostname, origin } = {}) => ({
  method, url: path, path, headers: { host, ...(origin === undefined ? {} : { [HTTP.origin]: origin }) }, socket: { remoteAddress: DOOR.listenHost },
})

export function registerGateCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, fn)
  /** The aware gate over fresh fakes; `withTunnel`: tunnelGate() answers the fake tunnel gate, else undefined. */
  const aware = async (withTunnel = true) => {
    const mod = await item3Module(sdk)
    const marks = mod.createRequestMarks()
    const dsh = fakeGate(ANSWER.dshCheck, ANSWER.dshAdmit)
    const tunnel = fakeGate(ANSWER.tunnelCheck, ANSWER.dshAdmit)
    const gate = mod.tunnelAwareGate(dsh, marks, () => (withTunnel ? tunnel : undefined))
    const marked = () => { const req = request(); marks.mark(req, { address: CALLER_ADDRESS }); return req }
    return { gate, dsh, tunnel, marks, marked }
  }

  row(ID.aware, 'unmarked → DSH gate', 'an unmarked request: dshGate.check(req, surface) answers; the tunnel gate is not asked', async () => {
    const w = await aware()
    const req = request()
    assert.equal(w.gate.check(req, GATE_SURFACE.mcp), ANSWER.dshCheck)
    assert.deepEqual(w.dsh.checks.map((c) => [c.req, c.surface]), [[req, GATE_SURFACE.mcp]])
    assert.deepEqual(w.tunnel.checks, [])
  })
  row(ID.aware, 'marked → tunnel gate', 'a request the door marked: tunnelGate().check(req, surface) answers; the DSH gate is not asked', async () => {
    const w = await aware()
    const req = w.marked()
    assert.equal(w.gate.check(req, GATE_SURFACE.token), ANSWER.tunnelCheck)
    assert.deepEqual(w.tunnel.checks.map((c) => [c.req, c.surface]), [[req, GATE_SURFACE.token]])
    assert.deepEqual(w.dsh.checks, [])
  })
  row(ID.aware, 'marked, no tunnel gate', 'a marked request while tunnelGate() is undefined → {pass: false, status: 403} with no body; neither gate asked', async () => {
    const w = await aware(false)
    const result = w.gate.check(w.marked(), GATE_SURFACE.mcp)
    assert.deepEqual([result?.pass, result?.status, result?.body ?? null], [false, STATUS.forbidden, null])
    assert.deepEqual([w.dsh.checks, w.tunnel.checks], [[], []])
  })
  for (const [part, isMarked] of [['unmarked', false], ['marked', true]]) {
    row(ID.aware, 'admit, ' + part, `admit of a${isMarked ? ' marked' : 'n unmarked'} request goes to dshGate.admit(req, surface, caller)`, async () => {
      const w = await aware()
      const req = isMarked ? w.marked() : request()
      assert.equal(w.gate.admit(req, GATE_SURFACE.mcp, CALLER), ANSWER.dshAdmit)
      assert.deepEqual(w.dsh.admits.map((a) => [a.req, a.surface, a.caller]), [[req, GATE_SURFACE.mcp, CALLER]])
      assert.deepEqual(w.tunnel.admits, [])
    })
  }

  // ---------------------------------------------------------------- tunnelGateFor
  const forHost = async () => (await item3Module(sdk)).tunnelGateFor(F.hostname, { approvalPort: () => TRUST.approvalPort, now: () => FIXTURE.t0 })
  row(ID.forHost, 'tunnel host passes', 'Host = the tunnel hostname, POST on the MCP, token and ticket paths → pass (no 503: the listener counts as secure)', async () => {
    const gate = await forHost()
    for (const [path, surface] of [[PATHS.mcp, GATE_SURFACE.mcp], [PATHS.token, GATE_SURFACE.token], [PATHS.ticket, GATE_SURFACE.token]]) {
      assert.equal(gate.check(request({ path }), surface)?.pass, true, path)
    }
  })
  row(ID.forHost, 'another host', 'Host = another name → 403', async () => {
    const result = (await forHost()).check(request({ host: F.otherHostname }), GATE_SURFACE.mcp)
    assert.deepEqual([result?.pass, result?.status], [false, STATUS.forbidden])
  })
  row(ID.forHost, 'Origin', 'an Origin header (even the tunnel\'s own) → 403', async () => {
    const result = (await forHost()).check(request({ origin: 'https://' + F.hostname }), GATE_SURFACE.mcp)
    assert.deepEqual([result?.pass, result?.status], [false, STATUS.forbidden])
  })
  row(ID.forHost, 'wrong method', 'GET on the MCP path → 405 with Allow: POST', async () => {
    const result = (await forHost()).check(request({ method: HTTP.get }), GATE_SURFACE.mcp)
    assert.deepEqual([result?.pass, result?.status, result?.headers?.[REQUEST_GATE.headers.allow]], [false, STATUS.methodNotAllowed, HTTP.post])
  })
  row(ID.forHost, 'through the aware gate', 'tunnelAwareGate with tunnelGate = () => tunnelGateFor(hostname): a marked request with Host = hostname passes where the DSH gate refuses', async () => {
    const mod = await item3Module(sdk)
    const marks = mod.createRequestMarks()
    const dsh = fakeGate(ANSWER.dshCheck, ANSWER.dshAdmit)
    const tunnelGate = await forHost()
    const gate = mod.tunnelAwareGate(dsh, marks, () => tunnelGate)
    const req = request()
    marks.mark(req, { address: CALLER_ADDRESS })
    assert.equal(gate.check(req, GATE_SURFACE.mcp)?.pass, true)
    assert.deepEqual(dsh.checks, [])
  })
}
