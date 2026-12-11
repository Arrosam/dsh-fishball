// Token-first item 5 (docs/design/zero-config-pairing/ARCH.md §8 "Connection mode", "Named tunnel / Public MCP URL";
// the lead's R5.1–R5.3, 2026-12-11): the obsolete phone settings and modules are gone, a profile still storing them
// loads, and none of its values reaches cloudflared; see obsolete-cases.mjs and obsolete-wire-cases.mjs. Amended by
// item 3 (the lead's R8): tunnel.js is back and a wired DSH with a phone entry runs cloudflared as a quick tunnel and
// answers a phone block. Registered once per DSH version of the run; the last case checks this file registered all
// of its cases.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { assertCaseCount, caseCounter } from '../support/case-count.mjs'
import { registerObsoleteCases } from './obsolete-cases.mjs'
import { registerObsoleteWireCases } from './obsolete-wire-cases.mjs'

/** obsolete-cases: 1 file + 2 exports + 3 cloudflared + 8 stored legacy rows; obsolete-wire-cases: 4. */
const CASES_PER_VERSION = 18

const counter = caseCounter()
forEachVersion((version) => {
  registerObsoleteCases(version, counter)
  registerObsoleteWireCases(version, counter)
})
assertCaseCount(counter, CASES_PER_VERSION, 'TF-ITEM5')
