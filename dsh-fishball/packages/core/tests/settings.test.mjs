// fishball-core's own settings page (settings redesign, 2026-12-06), registered once on the current DSH: core's
// client.js alone in the scripted DSH page (settings/page.mjs), split by business area. See settings/README.md.
import { registerTabCases } from './settings/tabs.mjs'
import { registerImmediateCases } from './settings/immediate.mjs'
import { registerModelCases } from './settings/model.mjs'
import { registerTaskModelCases } from './settings/task-model.mjs'
import { registerCheckToolsCases } from './settings/check-tools.mjs'
import { registerStagedCases } from './settings/staged.mjs'
import { registerTargetCases } from './settings/targets.mjs'
import { registerConnectRaceCases } from './settings/connect-races.mjs'
import { registerHostedCases } from './settings/hosted.mjs'
import { registerAddonCases } from './settings/addons.mjs'
import { registerConfigCases } from './settings/config.mjs'
import { registerAppearanceCases } from './settings/appearance.mjs'
import { registerLiveStandInCases } from './settings/appearance-live.mjs'
import { registerAppearanceLayoutCases } from './settings/appearance-layout.mjs'
import { registerLiveFocusCases } from './settings/appearance-focus.mjs'

registerTabCases()
registerImmediateCases()
registerModelCases()
registerTaskModelCases()
registerCheckToolsCases()
registerStagedCases()
registerTargetCases()
registerConnectRaceCases()
registerHostedCases()
registerAddonCases()
registerConfigCases()
registerAppearanceCases()
registerLiveStandInCases()
registerAppearanceLayoutCases()
registerLiveFocusCases()
