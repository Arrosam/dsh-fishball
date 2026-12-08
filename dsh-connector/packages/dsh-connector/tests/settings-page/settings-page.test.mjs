// The connector's own settings page: its host routes (cases.mjs) and the redesigned page by area (README.md).
// Registered once per DSH version of the run: the current DSH day to day, the release matrix at release.
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { registerSettingsPageCases } from './cases.mjs'
import { registerHostCases } from './hosts-cases.mjs'
import { registerTokenCases } from './tokens-cases.mjs'
import { registerSidebarCases } from './sidebar-cases.mjs'
import { registerAdvancedCases } from './advanced-cases.mjs'
import { registerOverridesAboutCases } from './overrides-about-cases.mjs'
import { registerPhonePageCases } from './phone-page-cases.mjs'
import { registerPhoneRouteCases } from './phone-route-cases.mjs'

forEachVersion((version) => {
  registerSettingsPageCases(version)
  registerHostCases(version)
  registerTokenCases(version)
  registerSidebarCases(version)
  registerAdvancedCases(version)
  registerOverridesAboutCases(version)
  registerPhoneRouteCases(version)
  registerPhonePageCases(version)
})
