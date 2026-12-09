// C-TOKENS-REVEAL, M3 phone entries (phone-cases.mjs) and Display name (display-name-cases.mjs) (token registry: create / createHosted reveal once, digest-only records, token-duplicate, revocation signal); see cases.mjs.
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerTokenCases } from './cases.mjs'
import { registerPhoneTokenCases } from './phone-cases.mjs'
import { registerDisplayNameTokenCases } from './display-name-cases.mjs'

forEachVersion((version) => {
  registerTokenCases(version)
  registerPhoneTokenCases(version)
  registerDisplayNameTokenCases(version)
})
