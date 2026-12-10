/**
 * ZCP-GATE: the phone listener's Host rule (design §3.3) and the gate that picks it by the listener's mark.
 *
 * - phoneGateFor: Decision Table over Host (each LAN address with the listener port / wrong port / no port, the
 *   relay's virtual host, loopback, foreign, empty) × surface (mcp, token), then Origin present, then a wrong method.
 * - phoneAwareGate: Decision Table over the request's mark (marked by the phone listener / not) → which gate checks;
 *   admit is always DSH's. A header a client sends cannot mark a request (Equivalence Partitioning). R6 (the lead,
 *   2026-12-11): with no phone gate, a marked request is 403 and DSH's gate is not consulted.
 * Level: unit; requests are the RequestGate's {method, path, headers} (mcp-schema REQUEST_GATE).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { HTTP_STATUS, PATHS, PHONE_HOST, REQUEST_GATE, ZF } from './zcp-constants.mjs'
import { zcp } from './zcp-subject.mjs'

const ID = Object.freeze({ host: 'ZCP-GATE-DT-01', aware: 'ZCP-GATE-DT-02', virtual: 'ZCP-GATE-EP-01' })
const PATH_OF = Object.freeze({ mcp: PATHS.mcp, token: PATHS.pairExchange })
const H = REQUEST_GATE.headers
const at = (address, port = ZF.port) => address + ':' + port
/** A RequestGate request on `surface`'s phone path. */
export const gateRequest = (surface, host, { origin, method = 'POST', path = PATH_OF[surface] } = {}) => ({ method, path, headers: { [H.host]: host, ...(origin === undefined ? {} : { [H.origin]: origin }) } })
const facts = () => ({ approvalPort: () => ZF.approvalPort, now: () => ZF.t0 })
const statusOf = (result) => (result?.pass === true ? 'pass' : result?.status)

export function registerGateCases(sdk) {
  caseTest(sdk, ID.virtual, 'virtual host', 'virtualHostOf(id) = <id>.fishball.invalid', async () => {
    assert.equal((await zcp(sdk, 'gate')).virtualHostOf(ZF.instanceId), ZF.instanceId + PHONE_HOST.virtualSuffix)
  })
  const HOST_TABLE = Object.freeze([
    ['first LAN address, listener port', at(ZF.lanA), 'pass'],
    ['second LAN address, listener port', at(ZF.lanB), 'pass'],
    ['relay virtual host', ZF.instanceId + PHONE_HOST.virtualSuffix, 'pass'],
    ['loopback, listener port', at(ZF.loopback), 'pass'],
    ['LAN address without port', ZF.lanA, HTTP_STATUS.forbidden],
    ['LAN address, other port', at(ZF.lanA, ZF.otherPort), HTTP_STATUS.forbidden],
    ['an address not of this computer', at('192.168.1.21'), HTTP_STATUS.forbidden],
    ['another instance\'s virtual host', ZF.otherInstanceId + PHONE_HOST.virtualSuffix, HTTP_STATUS.forbidden],
    ['foreign name', ZF.foreignHost, HTTP_STATUS.forbidden],
    ['foreign name, listener port', at(ZF.foreignHost), HTTP_STATUS.forbidden],
    ['virtual host suffix only', PHONE_HOST.virtualSuffix.slice(1), HTTP_STATUS.forbidden],
    ['empty', '', HTTP_STATUS.forbidden],
  ])
  for (const surface of PHONE_HOST.surfaces) {
    for (const [part, host, expected] of HOST_TABLE) {
      caseTest(sdk, ID.host, surface + ': ' + part, `Host ${JSON.stringify(host)} on ${surface} → ${expected}`, async () => {
        const gate = (await zcp(sdk, 'gate')).phoneGateFor({ instanceId: ZF.instanceId, port: ZF.port, addresses: [ZF.lanA, ZF.lanB] }, facts())
        assert.equal(statusOf(gate.check(gateRequest(surface, host), surface)), expected)
      })
    }
    caseTest(sdk, ID.host, surface + ': Origin', 'a trusted Host with any Origin header → 403 (a browser cannot use this door)', async () => {
      const gate = (await zcp(sdk, 'gate')).phoneGateFor({ instanceId: ZF.instanceId, port: ZF.port, addresses: [ZF.lanA] }, facts())
      for (const origin of [ZF.foreignOrigin, 'https://' + at(ZF.lanA)]) assert.equal(statusOf(gate.check(gateRequest(surface, at(ZF.lanA), { origin }), surface)), HTTP_STATUS.forbidden, origin)
    })
  }
  caseTest(sdk, ID.host, 'method', 'GET on the pairing exchange (a POST-only path) with a trusted Host → 405', async () => {
    const gate = (await zcp(sdk, 'gate')).phoneGateFor({ instanceId: ZF.instanceId, port: ZF.port, addresses: [ZF.lanA] }, facts())
    assert.equal(statusOf(gate.check(gateRequest('token', at(ZF.lanA), { method: 'GET' }), 'token')), HTTP_STATUS.methodNotAllowed)
  })
  caseTest(sdk, ID.host, 'no addresses', 'with no LAN address the virtual host still passes and a former LAN authority is refused', async () => {
    const gate = (await zcp(sdk, 'gate')).phoneGateFor({ instanceId: ZF.instanceId, port: ZF.port, addresses: [] }, facts())
    assert.equal(statusOf(gate.check(gateRequest('mcp', ZF.instanceId + PHONE_HOST.virtualSuffix), 'mcp')), 'pass')
    assert.equal(statusOf(gate.check(gateRequest('mcp', at(ZF.lanA)), 'mcp')), HTTP_STATUS.forbidden)
  })

  // ---------------------------------------------------------------- phoneAwareGate
  /** A gate that answers its own tag, recording calls. */
  const taggedGate = (tag) => {
    const g = { checks: [], admits: [] }
    g.check = (req, surface) => { g.checks.push(surface); return { pass: false, status: tag } }
    g.admit = (...args) => { g.admits.push(args); return { pass: true, by: tag } }
    return g
  }
  const AWARE_TABLE = Object.freeze([['unmarked', false, 'dsh'], ['marked by the phone listener', true, 'phone']])
  for (const [part, marked, expected] of AWARE_TABLE) {
    caseTest(sdk, ID.aware, part, `${part} → ${expected}'s check; admit is always DSH's`, async () => {
      const { createRequestMarks, phoneAwareGate } = await zcp(sdk, 'gate')
      const marks = createRequestMarks()
      const [dsh, phone] = [taggedGate('dsh'), taggedGate('phone')]
      const gate = phoneAwareGate(dsh, marks, () => phone)
      const req = gateRequest('mcp', at(ZF.lanA))
      if (marked) marks.mark({ headers: req.headers })
      assert.equal(marks.owns(req.headers), marked)
      assert.equal(gate.check(req, 'mcp').status, expected)
      assert.equal(gate.admit(req, 'mcp', {}).by, 'dsh')
      assert.equal(phone.admits.length, 0)
    })
  }
  // The lead, 2026-12-11 (R6): a marked request while the phone gate is gone (the link closing) is refused, never DSH's.
  for (const [part, marked] of [['marked, no phone gate', true], ['unmarked, no phone gate', false]]) {
    caseTest(sdk, ID.aware, part, marked ? 'phoneGate() undefined, a request marked by the phone listener → exactly {pass: false, status: 403, headers: {}, body: null}; DSH\'s check is not called' : 'phoneGate() undefined, an unmarked request → DSH\'s check', async () => {
      const { createRequestMarks, phoneAwareGate } = await zcp(sdk, 'gate')
      const marks = createRequestMarks()
      const dsh = taggedGate('dsh')
      const req = gateRequest('mcp', at(ZF.lanA))
      if (marked) marks.mark({ headers: req.headers })
      const result = phoneAwareGate(dsh, marks, () => undefined).check(req, 'mcp')
      if (marked) {
        assert.deepEqual({ ...result }, { pass: false, status: HTTP_STATUS.forbidden, headers: {}, body: null })
        assert.deepEqual(dsh.checks, [], 'DSH\'s gate was consulted for a phone request')
      } else {
        assert.equal(result.status, 'dsh')
        assert.deepEqual(dsh.checks, ['mcp'])
      }
    })
  }
  caseTest(sdk, ID.aware, 'forged mark', 'a request with a copy of a marked request\'s headers (same names and values) is not marked: DSH\'s check', async () => {
    const { createRequestMarks, phoneAwareGate } = await zcp(sdk, 'gate')
    const marks = createRequestMarks()
    const [dsh, phone] = [taggedGate('dsh'), taggedGate('phone')]
    const req = gateRequest('mcp', at(ZF.lanA))
    marks.mark({ headers: req.headers })
    const copy = { ...req, headers: { ...req.headers } }
    assert.equal(marks.owns(copy.headers), false)
    assert.equal(phoneAwareGate(dsh, marks, () => phone).check(copy, 'mcp').status, 'dsh')
  })
}
