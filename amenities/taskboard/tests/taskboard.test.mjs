// fishball-taskboard's board on each session (the tools in every agent's own scope, the owner routes
// with ?session=, completion reviews, per-session isolation, the Fishball manager's user-edit
// message and page-stream topic), on one booted DSH shared by the file; see taskboard/cases.mjs and
// taskboard/USE-CASES.md. The turn-end judge is judge.test.mjs's; the Task board tab is view.test.mjs's.
import { registerBoardCases } from './taskboard/cases.mjs'

registerBoardCases()
