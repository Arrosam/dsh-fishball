// Scripted native sidebar: settings, quote, status sections and owner controls.
import { registerCornerCases } from './view/cases.mjs'
import { registerQuoteCases } from './view/quote-cases.mjs'
import { registerReviewPanelCases } from './view/review-panel-cases.mjs'

import { registerApproveCases } from './view/approve-cases.mjs'

registerCornerCases()
registerQuoteCases()
registerApproveCases()
registerReviewPanelCases()
