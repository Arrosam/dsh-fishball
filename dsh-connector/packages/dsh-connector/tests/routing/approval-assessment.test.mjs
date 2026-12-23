// Approval cards SPEC A9…A11 (what an assessment changes for answers and standing grants); see approval-assessment-cases.mjs.
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerApprovalAssessmentCases } from './approval-assessment-cases.mjs'

forEachVersion((version) => {
  registerApprovalAssessmentCases(version)
})
