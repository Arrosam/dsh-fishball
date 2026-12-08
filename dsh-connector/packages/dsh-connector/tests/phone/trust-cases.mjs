/**
 * PHONE-TRUST: the host trust shared by the request gate and the settings page (design §3.3 "by the
 * same matcher the gate uses, so page and gate cannot disagree"; task brief A.2). Decision Table:
 * one row per Host class; each row also checks that the gate's `token` surface passes or refuses
 * (403) that same Host. Level: unit over src/mcp/http/gate.js and its re-export from index.js.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, HTTP, HTTP_STATUS, PATHS, TRUST } from './constants.mjs'
import { gateModule, httpModule } from './subject.mjs'

const ID = Object.freeze({ dt: 'PHONE-TRUST-DT-01', reexport: 'PHONE-TRUST-EP-01' })
const SURFACE_TOKEN = 'token'
/** K1b GateListenerFacts for the gate (the trust takes the first three only). */
const facts = Object.freeze({ ...TRUST.facts, approvalPort: () => TRUST.approvalPort, now: () => FIXTURE.t0 })

export function registerTrustCases(sdk) {
  const trustOf = async () => (await gateModule(sdk)).createHostTrust(TRUST.facts)
  const gateOf = async () => (await gateModule(sdk)).createRequestGate(facts)
  const check = (gate, host) => gate.check({ method: HTTP.post, path: PATHS.token, headers: host === undefined ? {} : { host } }, SURFACE_TOKEN)
  for (const [part, authority, trusted] of TRUST.table) {
    caseTest(sdk, ID.dt, part, `Host ${JSON.stringify(authority)} → ${trusted ? 'trusted, the gate passes' : 'not trusted, the gate refuses 403'}`, async () => {
      assert.equal((await trustOf())(authority), trusted, 'hostTrust')
      const verdict = check(await gateOf(), authority)
      assert.equal(verdict.pass, trusted, 'gate pass: ' + JSON.stringify(verdict))
      if (!trusted) assert.equal(verdict.status, HTTP_STATUS.forbidden)
    })
  }
  caseTest(sdk, ID.dt, 'no Host', 'undefined → not trusted; the gate refuses a request without Host (403)', async () => {
    assert.equal((await trustOf())(undefined), false)
    const verdict = check(await gateOf(), undefined)
    assert.equal(verdict.pass, false)
    assert.equal(verdict.status, HTTP_STATUS.forbidden)
  })
  caseTest(sdk, ID.dt, 'no trusted hosts', 'with an empty --trusted-host list only loopback names and the bind address are trusted', async () => {
    const trust = (await gateModule(sdk)).createHostTrust({ ...TRUST.facts, trustedHosts: [] })
    for (const [, authority, trusted] of TRUST.table) {
      const expected = trusted && !TRUST.facts.trustedHosts.some((h) => authority === h || authority.startsWith(h.split(':')[0]))
      assert.equal(trust(authority), expected, JSON.stringify(authority))
    }
  })
  caseTest(sdk, ID.reexport, 'index', 'src/mcp/http/index.js exports createHostTrust with the same answers', async () => {
    const viaIndex = (await httpModule(sdk)).createHostTrust(TRUST.facts)
    const direct = await trustOf()
    for (const [, authority] of TRUST.table) assert.equal(viaIndex(authority), direct(authority), JSON.stringify(authority))
  })
}
