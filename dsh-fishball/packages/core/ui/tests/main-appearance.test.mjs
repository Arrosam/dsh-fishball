// fishball-ui and fishball-page: main's appearance (the shared model src/main-appearance.js, the sidebar brand, the
// page's <html> hooks and main row), registered once on the current DSH. See main-appearance/README.md.
import { registerModelCases } from './main-appearance/model.mjs'
import { registerBrandAppearanceCases } from './main-appearance/brand.mjs'
import { registerBrandUnansweredCases } from './main-appearance/brand-unanswered.mjs'
import { registerPageAppearanceCases } from './main-appearance/page.mjs'
import { registerSettingsRuleCases } from './main-appearance/settings-rule.mjs'
import { registerStripWaitCases } from './main-appearance/strip-wait.mjs'
import { registerUnansweredCases } from './main-appearance/unanswered.mjs'

registerModelCases()
registerBrandAppearanceCases()
registerPageAppearanceCases()
registerUnansweredCases()
registerBrandUnansweredCases()
registerStripWaitCases()
registerSettingsRuleCases()
