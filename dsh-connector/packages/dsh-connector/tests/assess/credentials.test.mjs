// Approval cards SPEC-3 A1…A9 (what is a credential, when its mask may hide what runs, what a tool declares); see credential-cases.mjs.
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerCredentialCases } from './credential-cases.mjs'

forEachVersion((version) => {
  registerCredentialCases(version)
})
