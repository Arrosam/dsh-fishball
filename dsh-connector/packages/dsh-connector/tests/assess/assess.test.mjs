// Approval cards SPEC A1…A8 (the pure assessment of a permission request's call); see cases.mjs.
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerAssessCases } from './cases.mjs'

forEachVersion((version) => {
  registerAssessCases(version)
})
