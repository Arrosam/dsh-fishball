// Tests, builds and local git commits are low risk, only in the owner's exact forms; see build-cases.mjs.
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerBuildCases } from './build-cases.mjs'

forEachVersion((version) => {
  registerBuildCases(version)
})
