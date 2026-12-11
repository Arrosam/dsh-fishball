// Token-first item 3 wired (the lead's R7, 2026-12-11): the quick tunnel, the door and POST phone/qr in a real DSH
// with a fake cloudflared; see tunnel-wire-cases.mjs. Registered once per DSH version of the run; the last case checks
// this file registered all of its cases.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { assertCaseCount, caseCounter } from '../support/case-count.mjs'
import { registerTunnelWireCases } from './tunnel-wire-cases.mjs'

/** tunnel-wire-cases: the ready world 11, the missing world 2. */
const CASES_PER_VERSION = 13

const counter = caseCounter()
forEachVersion((version) => registerTunnelWireCases(version, counter))
assertCaseCount(counter, CASES_PER_VERSION, 'TF-ITEM3-WIRE')
