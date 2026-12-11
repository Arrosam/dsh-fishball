// Token-first item 2 (docs/design/zero-config-pairing/ARCH.md §3.3, §5): the tunnel door's route map and the ticket
// redemption through it, and the ticket's absence on DSH's own listener; see door-routes-cases.mjs, and the phone
// module's export list with doorRoutes below. Registered once per DSH version of the run; the last case checks this
// file registered all of its cases.
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { assertCaseCount, caseCounter } from '../support/case-count.mjs'
import { PHONE_SURFACE } from './constants.mjs'
import { registerDoorCases } from './door-routes-cases.mjs'
import { phoneModule, routesModule } from './subject.mjs'

/** door-routes-cases: map 4 + T1 2 + counted 5 + T3 1 + T4 1 + T5 3 + T6 2 + Off 1 + Origin 1 + wire 1; exports 1. */
const CASES_PER_VERSION = 22

const counter = caseCounter()
forEachVersion((version) => {
  registerDoorCases(version, counter)
  // Amended by item 5 (R5.2): the phone module's list is exactly the four the token-first flow keeps.
  counter.caseTest(version, 'TF-DOOR-EP-02', 'exports', `src/phone/index.js exports exactly ${PHONE_SURFACE.exports.join(', ')}; its doorRoutes is src/phone/routes.js's`, async () => {
    const mod = await phoneModule(version)
    assert.deepEqual(Object.keys(mod).sort(), [...PHONE_SURFACE.exports].sort())
    assert.equal(mod.doorRoutes, (await routesModule(version)).doorRoutes)
  })
})
assertCaseCount(counter, CASES_PER_VERSION, 'TF-ITEM2')
