// Approval cards SPEC A1, A9, A10, A12 (what a manager is told about a permission request, and when it is offered again); see assessment-cases.mjs.
// Registered once per DSH version of the run; its own boot.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerAssessmentCases } from './assessment-cases.mjs'

forEachVersion((version) => {
  registerAssessmentCases(version)
})
