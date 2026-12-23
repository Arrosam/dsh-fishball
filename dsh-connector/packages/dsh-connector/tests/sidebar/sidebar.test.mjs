// The connector's sidebar (settings redesign; single sidebar URL): the hosted entry's set_access_url offer, the state
// route's sidebar fields, the token item's sidebar field and the UI snapshot's quickAccess / hosted, in a real DSH;
// see constants.mjs. Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerHostedOfferCases } from './hosted-offer-cases.mjs'
import { registerLastHostedCases } from './last-hosted-cases.mjs'
import { registerSnapshotCases } from './snapshot-cases.mjs'
import { registerStateCases } from './state-cases.mjs'

forEachVersion((version) => {
  registerHostedOfferCases(version)
  registerStateCases(version)
  registerSnapshotCases(version)
  registerLastHostedCases(version)
})
