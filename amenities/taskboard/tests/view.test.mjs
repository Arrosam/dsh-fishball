// fishball-taskboard's Task board tab (its browser half alone, ./client): the header corner — the settings
// gear, the way back in the same spot, quiet until hovered (the user's U1–U7, 2026-11-29) — and the
// read-only board with task quotes, owner Drop and Reopen (the lead's requirements of 2026-11-30), and the owner's
// Approve (C §4, docs/proposals/taskboard-approve/), V3 Projects (docs/design/taskboard-v3/) and the Home cockpit
// (docs/design/taskboard-home/). See view/cases.mjs, view/card-cases.mjs, view/quote-cases.mjs, view/owner-action-cases.mjs, view/approve-cases.mjs,
// view/project-cases.mjs, view/home-cases.mjs, the title bar and directory (view/directory-cases.mjs), the quote tip
// (view/quote-tip-cases.mjs), transition animations (view/motion-cases.mjs), the Project status bar
// (view/status-bar-cases.mjs) and USE-CASES.md "View".
import { registerCornerCases } from './view/cases.mjs'
import { registerCardCases } from './view/card-cases.mjs'
import { registerQuoteCases } from './view/quote-cases.mjs'
import { registerOwnerActionCases } from './view/owner-action-cases.mjs'
import { registerApproveCases } from './view/approve-cases.mjs'
import { registerProjectCases } from './view/project-cases.mjs'
import { registerHomeCases } from './view/home-cases.mjs'
import { registerDirectoryCases } from './view/directory-cases.mjs'
import { registerQuoteTipCases } from './view/quote-tip-cases.mjs'
import { registerFeedCases } from './view/feed-cases.mjs'
import { registerMotionCases } from './view/motion-cases.mjs'
import { registerStatusBarCases } from './view/status-bar-cases.mjs'

registerCornerCases()
registerCardCases()
registerQuoteCases()
registerOwnerActionCases()
registerApproveCases()
registerProjectCases()
registerHomeCases()
registerDirectoryCases()
registerQuoteTipCases()
registerFeedCases()
registerMotionCases()
registerStatusBarCases()