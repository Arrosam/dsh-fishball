// Token-first pairing, item 1 (docs/design/zero-config-pairing/ARCH.md §4, §8; the lead's R1.1–R1.3, R1.5, R1.8,
// 2026-12-11): the QR v1 payload and its drawing, what the zero-config machinery leaves behind (nothing), and no phone
// socket in a wired DSH; see qr-cases.mjs, removal-cases.mjs and sockets-cases.mjs. Registered once per DSH version of
// the run; the last case checks this file registered all of its cases.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { assertCaseCount, caseCounter } from '../support/case-count.mjs'
import { registerQrCases } from './qr-cases.mjs'
import { registerRemovalCases } from './removal-cases.mjs'
import { registerSocketCases } from './sockets-cases.mjs'

/** qr-cases 9 + 2 × 9 specials + removal-cases 8 files (item 3 brought listen.js and gate.js back) + 4 + sockets-cases 1. */
const CASES_PER_VERSION = 40

const counter = caseCounter()
forEachVersion((version) => {
  registerQrCases(version, counter)
  registerRemovalCases(version, counter)
  registerSocketCases(version, counter)
})
assertCaseCount(counter, CASES_PER_VERSION, 'TF-ITEM1')
