// fishball-taskboard's Task board tab (its browser half alone, ./client), by business area: the header corner and
// Settings, the cards, quoting, the owner's Approve / Drop / Reopen, V3 Projects, the Home cockpit, the title bar and
// directory, the board feed across mounts, transition animations, the Project status bar, the procedure auto-judge and Task Board v4's
// watching kind and four numerals. See view/page.mjs and
// tests/USE-CASES.md "View".
import { registerCornerCases } from './view/cases.mjs'
import { registerCardCases } from './view/card-cases.mjs'
import { registerQuoteCases } from './view/quote-cases.mjs'
import { registerOwnerActionCases } from './view/owner-action-cases.mjs'
import { registerProjectCases } from './view/project-cases.mjs'
import { registerHomeCases } from './view/home-cases.mjs'
import { registerDirectoryCases } from './view/directory-cases.mjs'
import { registerFeedCases } from './view/feed-cases.mjs'
import { registerMotionCases } from './view/motion-cases.mjs'
import { registerStatusBarCases } from './view/status-bar-cases.mjs'
import { registerProcedureCardCases } from './view/procedure-card-cases.mjs'
import { registerReviewWordingCases } from './view/review-wording-cases.mjs'
import { registerProcedureJudgeCases } from './view/procedure-judge-cases.mjs'
import { registerV4Cases } from './view/v4-cases.mjs'

for (const register of [registerCornerCases, registerCardCases, registerQuoteCases, registerOwnerActionCases, registerProjectCases, registerHomeCases, registerDirectoryCases, registerFeedCases, registerMotionCases, registerStatusBarCases, registerProcedureCardCases, registerReviewWordingCases, registerProcedureJudgeCases, registerV4Cases]) register()