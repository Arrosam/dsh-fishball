// fishball-taskboard's Task board tab (its browser half alone, ./client): the header corner — the settings
// gear, the way back in the same spot, quiet until hovered (the user's U1–U7, 2026-11-29) — and the
// read-only board with task quotes, owner Drop and Reopen (the lead's requirements of 2026-11-30), and the owner's
// Approve (C §4, docs/proposals/taskboard-approve/) and V3 Projects (docs/design/taskboard-v3/). See view/cases.mjs,
// view/quote-cases.mjs, view/approve-cases.mjs, view/project-cases.mjs and USE-CASES.md "View".
import { registerCornerCases } from './view/cases.mjs'
import { registerQuoteCases } from './view/quote-cases.mjs'
import { registerApproveCases } from './view/approve-cases.mjs'
import { registerProjectCases } from './view/project-cases.mjs'

registerCornerCases()
registerQuoteCases()
registerApproveCases()
registerProjectCases()