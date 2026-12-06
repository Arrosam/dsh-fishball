// The settings redesign's connector half (IMPLEMENTATION.md "Connector"): set_page_url, the state route's sidebar
// fields, the token item's sidebar field and the UI snapshot's quickAccess / hosted, in a real DSH; see constants.mjs.
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerPageUrlCases } from './page-url-cases.mjs'
import { registerSnapshotCases } from './snapshot-cases.mjs'
import { registerStateCases } from './state-cases.mjs'

forEachVersion((version) => {
  registerPageUrlCases(version)
  registerStateCases(version)
  registerSnapshotCases(version)
})
