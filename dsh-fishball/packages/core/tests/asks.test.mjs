// fishball-core's asks area (Fishball's own question cards, the two card routes and the Waiting-for-you
// notices), registered once on the current DSH. The target permission card store and its rows
// (MULTI-ASK, RFIX-F12, NODIRECT, ASK-*) were removed with it (NO-DIRECT-TO-USER part 2).
import { registerAskCases } from './asks/cases.mjs'
import { registerAskNoticeCases } from './asks/notices.mjs'
import { registerNoticeCardCases } from './asks/notice-card.mjs'
import { registerHighRiskCases } from './asks/high-risk.mjs'
import { registerCardContentCases } from './asks/content.mjs'
import { registerComposerAnswerCases } from './asks/composer.mjs'
import { registerAnswerAttachmentCases } from './asks/attachments.mjs'
import { registerLabelCases } from './asks/labels.mjs'
import { registerProjectedDetailCases } from './asks/projected-detail.mjs'
import { registerReservedLabelCases } from './asks/reserved-labels.mjs'
import { registerChoiceNoteCases } from './asks/choice-note.mjs'

registerAskCases()
registerAskNoticeCases()
registerNoticeCardCases()
// H3 (the user, 2026-11-30): the high-risk approval gate on Fishball's own question cards.
registerHighRiskCases()
// C1 / C3 (2026-12-10): a card's context, a question's detail and the card's images.
registerCardContentCases()
// The native-composer change (the owner, 2026-12-11, R7): answers only through the answer route; [ask:] messages settle nothing.
registerComposerAnswerCases()
// CORE-1…5 (the owner's send-back, 2026-12-11): the composer's images and files ride with a card answer.
registerAnswerAttachmentCases()
// Issue 1 (the lead's review fixes, 2026-12-12): labels equal after trimming never let a non-approving choice approve.
registerLabelCases()
// Issue 6 (2026-12-12): a provider's display detail is not persisted; unpersistable provider cards are not offered.
registerProjectedDetailCases()
// R3-M2 (fix round 3, 2026-12-12): option labels holding a character DSH's composer strips are refused; stored ones load.
registerReservedLabelCases()
// Review-card-reply v2 (the owner, 2026-12-15): one option plus a note; choiceRequired and needsNote; the composer mark never stored.
registerChoiceNoteCases()
