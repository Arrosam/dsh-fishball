// Token-first item 2 (docs/design/zero-config-pairing/ARCH.md §5, §6): the token registry's expose, which makes an
// entry a phone entry; see expose-cases.mjs. Registered once per DSH version of the run; the last case checks this file
// registered all of its cases.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { assertCaseCount, caseCounter } from '../support/case-count.mjs'
import { registerExposeCases } from './expose-cases.mjs'

/** 6 exposed and state rows + isPaired asked + no isPaired + 6 refusals + 3 unusable entries + 6 non-string values + 1 write failure. */
const CASES_PER_VERSION = 24

const counter = caseCounter()
forEachVersion((version) => registerExposeCases(version, counter))
assertCaseCount(counter, CASES_PER_VERSION, 'TOK-EXPOSE')
