// fishball-core's own settings page, registered once on the current DSH (fishball-test-helpers/dsh DSH_VERSION):
// core's client.js and client.settings.js alone in the scripted DSH page (settings/page.mjs): the page
// entry and form, the target cards and their Connect, the model select, the logo theme, the wake
// settings. See settings/README.md.
import { registerSettingsCases } from './settings/cases.mjs'
import { registerModelPickerCases } from './settings/model-picker.mjs'
import { registerHighRiskSettingCases } from './settings/high-risk.mjs'

registerSettingsCases()
registerModelPickerCases()
// H3 (the user, 2026-11-30): the "High-risk approvals need your answer" switch.
registerHighRiskSettingCases()
