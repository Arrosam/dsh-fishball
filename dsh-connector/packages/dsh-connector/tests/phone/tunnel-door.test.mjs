// Token-first item 3 (docs/design/zero-config-pairing/ARCH.md §3; the lead's R1–R5, 2026-12-11): the quick-tunnel
// supervisor (tunnel-cases.mjs), the tunnel door (door-cases.mjs), the tunnel-aware gate (gate-cases.mjs), the
// injectable caller address of the failure limiter (address-cases.mjs), the phone lifecycle (lifecycle-cases.mjs) and,
// from the independent testing (stage 5, 2026-12-11), the three joined (chain-cases.mjs).
// Registered once per DSH version of the run; the last case checks this file registered all of its cases.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { assertCaseCount, caseCounter } from '../support/case-count.mjs'
import { registerAddressCases } from './address-cases.mjs'
import { registerChainCases } from './chain-cases.mjs'
import { registerDoorCases } from './door-cases.mjs'
import { registerGateCases } from './gate-cases.mjs'
import { registerLifecycleCases } from './lifecycle-cases.mjs'
import { registerTunnelCases } from './tunnel-cases.mjs'

/**
 * tunnel-cases 49 (start/ready 7, hostnames 14, watchdog 3, exits/backoff 7, failures 6, plans 9, independent 3);
 * door-cases 53 (open/close 4, peer 4, target 11, Host 7, caller 8, caps 5, order 4, marks 4, independent 6);
 * gate-cases 10; lifecycle-cases 29 (sync 7, program 6, door 6, state 5, qr 5); address-cases 4; chain-cases 3.
 */
const CASES_PER_VERSION = 49 + 53 + 10 + 29 + 4 + 3

const counter = caseCounter()
forEachVersion((version) => {
  registerTunnelCases(version, counter)
  registerDoorCases(version, counter)
  registerGateCases(version, counter)
  registerLifecycleCases(version, counter)
  registerAddressCases(version, counter)
  registerChainCases(version, counter)
})
assertCaseCount(counter, CASES_PER_VERSION, 'TF-ITEM3')
