// Independent rows (stage 5 testing, 2026-12-11): the token lifecycle over the tunnel door in a real DSH with a fake
// cloudflared; see tunnel-life-wire-cases.mjs. Registered once per DSH version of the run; the last case checks this
// file registered all of its cases.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { assertCaseCount, caseCounter } from '../support/case-count.mjs'
import { registerTunnelLifeWireCases } from './tunnel-life-wire-cases.mjs'

/** tunnel-life-wire-cases: one world, 5 rows. */
const CASES_PER_VERSION = 5

const counter = caseCounter()
forEachVersion((version) => registerTunnelLifeWireCases(version, counter))
assertCaseCount(counter, CASES_PER_VERSION, 'TF-INDEP-LIFE-WIRE')
