// fishball-core's asks area (Fishball's own question cards, the two card routes and the Waiting-for-you
// notices), registered once on the current DSH. The target permission card store and its rows
// (MULTI-ASK, RFIX-F12, NODIRECT, ASK-*) were removed with it (NO-DIRECT-TO-USER part 2).
import { registerAskCases } from './asks/cases.mjs'
import { registerAskNoticeCases } from './asks/notices.mjs'
import { registerHighRiskCases } from './asks/high-risk.mjs'
import { registerComposerReplyCases } from './asks/composer-reply.mjs'

registerAskCases()
registerAskNoticeCases()
// H3 (the user, 2026-11-30): the high-risk approval gate on Fishball's own question cards.
registerHighRiskCases()
// The owner, 2026-12-09: question cards answered by the owner's own quoting composer message.
registerComposerReplyCases()
