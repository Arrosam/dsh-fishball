// The connector's own settings page: its host routes (cases.mjs) and the redesigned page by area (README.md).
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release. The
// token-first page rows (the reveal panel, the Phone card) register through a counter, and the last case checks this
// file registered all of them (../support/case-count.mjs).
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { assertCaseCount, caseCounter } from '../support/case-count.mjs'
import { registerSettingsPageCases } from './cases.mjs'
import { registerHostCases } from './hosts-cases.mjs'
import { registerTokenCases } from './tokens-cases.mjs'
import { registerSidebarCases } from './sidebar-cases.mjs'
import { registerAdvancedCases } from './advanced-cases.mjs'
import { registerOverridesAboutCases } from './overrides-about-cases.mjs'
import { registerPhonePageCases } from './phone-page-cases.mjs'
import { registerPhoneRouteCases } from './phone-route-cases.mjs'
import { registerRevealCases } from './reveal-cases.mjs'

/**
 * phone-page-cases: 3 gone + 1 tag + 4 one field / no lines + 1 saved + 1 save + 2 blank + 7 status lines + 1 ready
 * + 2 kit = 22; reveal-cases: 4 toolbar + 1 Done with a QR + 1 no pairing + 2 content + 2 create answers without
 * an entryKey + 4 copy + 2 chosen + 6 refused + 22 status lines + 2 ready + 1 ready at choice + 4 leaving ready
 * + 1 new hostname + 1 ready again + 1 state read fails + 1 poll + 1 in flight + 2 paired + 1 paired waiting
 * + 1 paired not chosen + 6 revoked + 1 not listed yet + 1 revoked zh + 2 advanced + 1 blank unsets
 * + 1 chosen survives + 1 leak + 2 independent (stage 5: paired then switched off; a QR answer for another hostname)
 * = 75.
 */
const TOKEN_FIRST_CASES_PER_VERSION = 22 + 75

const counter = caseCounter()
forEachVersion((version) => {
  registerSettingsPageCases(version)
  registerHostCases(version)
  registerTokenCases(version)
  registerSidebarCases(version)
  registerAdvancedCases(version)
  registerOverridesAboutCases(version)
  registerPhoneRouteCases(version)
  registerPhonePageCases(version, counter)
  registerRevealCases(version, counter)
})
assertCaseCount(counter, TOKEN_FIRST_CASES_PER_VERSION, 'SET-TOKEN-FIRST')
