// RC4-HOLD (deadline-hold-cases.mjs): a managed session's question under DSH 0.3.0-rc.4's Host deadline is held by the connector.
// Registered once per DSH version of the run; its own boot (the deadline-hold worker extension).
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerDeadlineHoldCases } from './deadline-hold-cases.mjs'

forEachVersion((version) => {
  registerDeadlineHoldCases(version)
})
