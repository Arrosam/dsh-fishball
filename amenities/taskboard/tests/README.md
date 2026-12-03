# fishball-taskboard's tests

The package's own tests (docs/testing/README.md), written black-box from the requirements only: the
contract [docs/plugins/fishball-taskboard.md](<../../../dsh-fishball/docs/plugins/fishball-taskboard.md>) (C §n;
2026-11-29, task scopes, with its §3.1 "Precedence of refusals"), the proposal and its cutover
(docs/proposals/task-scopes/), the pure-module API the lead gave the test writer, and the lead's requirements of
2026-11-30 for the read-only board, task quotes and the owner's Drop / Reopen (with docs/proposals/taskboard-quotes/;
the user confirmed Drop's shared-session and could-not-stop rules the same day). No implementation file
was read. Run them with

```bash
npm test -w fishball-taskboard
```

| entry | level | what it covers |
|---|---|---|
| `rules.test.mjs` | unit | src/rules.js: the full §3.1 decision table (6 sources × 6 targets × 7 session mixes; the user's table of 2026-11-30, closed tasks without a session lock), allowedTargets, forcedInProgress |
| `routine.test.mjs` | unit | src/routine.js: validation boundaries, edit vs renew, the owner's local day (Pacific/Auckland, both 2026 DST days), the 2/day + 6 h example, gate equality, expiry |
| `wake.test.mjs` | unit | src/wake.js: eligibility partitions (only in_progress; a todo task never, with or without a routine: NTW, 2026-12-02) and the exact fixed entry texts |
| `board.test.mjs` | system | the tools in the manager's scope only, attach and its refusals, host-derived in_progress (also by running subagents alone), detach, release, GET board ?tz; changes apply at once (no review queue), awaiting_review is ordinary |
| `owner.test.mjs` | system | the owner's Drop (refusals, the commit, per-session stop → release / detach only / failed, one wake-less notice) and Reopen (refusals, the instruction's bounds, todo, one owner wake past routine gates and after a hold, and no wake after it at later stops or timers, retired if closed before delivery: NTW), the withdrawn POST board / routine, Fishball's guide section and taskboard_set_routine's description (a todo task never wakes) |
| `owner-waiting.test.mjs` | system | the owner's Drop of a task held blocked by a waiting session (the lead, 2026-11-30): allowed from every origin status, stop → release / failed / stopped / detached (shared with another open task), dropped for good with one wake-less notice, stale still refused, Reopen afterwards |
| `close.test.mjs` | system | the user's closing rule of 2026-11-30 (ST31): Fishball's done / dropped × session state × stop / release outcome (released, stopped, failed, detached), the notice only on failed / stopped, attach to a closed task TASK_CLOSED, closing a closed task, the task held while closing, a refusal at commit, the start-up sweep of a stored board (a scenario home) |
| `status-table.test.mjs` | system | the user's status decisions of 2026-11-30: the manual table 6 × 6 and the view's allowed, closed tasks never moved by running / waiting sessions and movable by hand done ⇄ dropped, the host's moves of each open status, the wait's end, expiry per status and after a wait |
| `wake-delivery.test.mjs` | system | notices, uncapped stops, owner Stop, question card, unknown/closed partitions, running subagents never wake, interception, routine expiry; a todo task never wakes (edges, stops, routines and their timers, Resume; NTW, the user 2026-12-02) |
| `auto-update.test.mjs` | system | the scoped updater: off without a model, the scripted model, whole-answer rejection, skip partitions |
| `auto-update-strict.test.mjs` | system | the strict one-request updater of C §7 (4f3bef47): the request's shape, every rejected answer shape and its boundaries, the reply's finish, the all-or-nothing commit, no message or wake |
| `cutover.test.mjs` | system | the import of the old general board (booted from git at 32160546), the original global v1 board and a legacy v2 envelope; pending reviews applied at import and on a stored board |
| `review-findings.test.mjs` | system | the contract changes of 065e4eaf: expiry deferred while running, a re-added routine's new period, return / closed-binding / routine-change edges, an unaccepted reservation, re-attach after todo, routine expectedVersion, wake reason / today / nextAt |
| `view.test.mjs` | component + rendered | the Task board tab's header corner (the user's U1–U7, 2026-11-29): the icon-only settings gear, the way back in the same spot, settings content, quiet until hovered; the read-only board (2026-11-30): the summary bar, legend and average, the board-clean state, cards (limit chip, running count, sessions, wake line, "Waiting for you" with its Drop), quoting through `inputActions.insertQuote`, the inline Drop / Reopen confirmations and their lines, the Cancel in the same box; the owner's Approve (view/approve-cases.mjs) |
| `owner-approve.test.mjs` | system | the owner's Approve (C §3.1 / §4 Approve, docs/proposals/taskboard-approve/): every source status, bad bodies, not-found, the version boundary, done at version + 1 with the owner line, one exact wake:false notice, no wake afterwards, awaiting_review → done → todo, the guide line; attached sessions through the shared close (C §3.1): running / waiting refused (the task already moved), idle released, unreachable / stop or release failing failed / stopped, shared with an open task detached only, four outcomes at once, each named in the answer, the owner line and the one notice |
| `inert.test.mjs` | system | without a compatible fishballInstance: no tools, 503 routes (Drop, Reopen and Approve too), no model calls |

The cases, their technique and their source lines are in [USE-CASES.md](<USE-CASES.md>); the oracle values,
each with its source, in [unit/constants.mjs](<unit/constants.mjs>) and [system/constants.mjs](<system/constants.mjs>).

**How it is observed.**
- Unit: the pure modules (src/constants.js, rules.js, routine.js, wake.js) are imported bound to the current DSH
  ([unit/subject.mjs](<unit/subject.mjs>)) and called with explicit `now` values; the decision table's oracle is
  [unit/oracle.mjs](<unit/oracle.mjs>), derived from C §3.1 alone.
- System: a real standalone DSH (`fishball-test-helpers/dsh-world`) with this package installed, the scripted model
  as DSH's default, the world ops of [system/ext.mjs](<system/ext.mjs>) and a fake Fishball core
  ([system/fake-core.mjs](<system/fake-core.mjs>)) providing `fishballInstance` apiVersion 2 with exactly the
  members the lead listed (and Drop's `session_stop` / `session_release`): `manager` (one real DSH session is the manager: registerSetup runs in its own
  `agent.ctx` fiber; `notify` records, dedupes, and with `wake: true` starts a real manager turn while the case
  allows), `events` (observers, isCurrentWorkTurn, intercept registrations; a case injects a turn-finished event
  and sees whether it was intercepted or "delivered to Fishball"), `bridge` (`sessions_list` from the case's
  table, each summary `{sessionId, title, running}` plus `runningSubagents` when a row sets it, so a row without it is an
  older connector; a removed target or another epoch answers `unknown-target`; `session_stop` / `session_release` are
  recorded with their args and target and answer from the case's table per session, `ok` / `refuse` / `throw`
  (ext.mjs `coreSessionOps`); an accepted stop makes the session idle and an accepted release unlists it), `ui.targets` (its `runningSessions` by the contract's
  rule, restated in the fake, not imported from fishball-shared), no `ui.asks` (R6, 2026-11-30; a case may offer an old one),
  `ui.managerSessionId` and `page.register`. Auto-update requests are the scripted model's tool-less calls
  (system/ext.mjs records and answers them, with a text or a fake-llm script, optionally held in flight;
  [system/updater.mjs](<system/updater.mjs>) holds the updater rows' shared steps). Each file boots one world in an isolated test home; each case uses
  its own tasks and retires them afterwards (harness only). Shared steps: [system/owner.mjs](<system/owner.mjs>) (Drop /
  Reopen) and [system/waiting.mjs](<system/waiting.mjs>) (a session asking the owner, the waiting block).
- Cutover: the old domains' "before" snapshots are read after boot 1 has stopped (the old package's own judge may
  still write its record while it runs; harness timing, 2026-11-30). One home boots the old general package (git archive of 32160546) to write real `taskboard_sessions` rows
  for the manager and a private sibling, the original global `fishball_taskboard` v1 board and core's manager
  record are seeded, then this package boots twice (import, then restart).

- Guide: ext.mjs `promptSections` assembles a session's system prompt with DSH's own `systemPrompt.assemble({scope:
  agent})` and answers its sections; G's facts are regex checks on the `fishball-taskboard` section.
- View ([view/page.mjs](<view/page.mjs>), adapted from the removed harness of 32160546): the package's published
  `./client` runs alone in `fishball-test-helpers/scripted-page`, mounted as the right sidebar's tab in the
  manager's session (or another, for the foreign-tab row) with DSH's `inputActions` owner prop: a recording
  `quoteSpy` whose `insertQuote` answers true or false (or none at all). The tab's Drop / Reopen requests are
  answered per case (`tab.answer`) and recorded. A stand-in for fishball-ui's `fishballPageStream` (DESIGN §34) on which the board arrives as
  C §4's page-stream frame `{managerSessionId, board}` (topic `fishball-taskboard`; board = the GET board view).
  Presses call the drawn element's handlers. Layout and colour rows write the drawn tree into
  `fishball-test-helpers/browser` `documentOf` (DSH's page and theme sheets, then the tab's own) and measure it in
  headless Chromium at a 360 / 320 px tab; U7 forces :hover / :focus-visible with CDP `CSS.forcePseudoState`. DSH's
  Button and icons are stand-ins (a plain `<button>`, an empty `<svg>` at DSH's default icon size), so screenshots
  show the icon buttons as empty boxes. With `FBTEST_EVIDENCE_DIR` set, TBV-BVA-01 360 px also writes PNGs of the
  board and settings screens (light, 360 px) there. Rendered rows skip where no Chromium exists.

Waits are harness timing only (system/constants.mjs WAIT); an oracle never depends on them.

The old tests (the per-session board, the turn-end judge, the /goal takeover, the per-session tab) were removed
with that design (2026-11-29). The corner rows of `view.test.mjs` are the first view rows of the new tab.
With the read-only board (2026-11-30) the rows of the task detail and Edit (TBV-UC-02, TBV-ST-02, TBV-BVA-02),
of the owner's whole-board save (TBS-EP-05, the owner half of TBS-ST-08) and of POST routine (TBS-EP-06's route
half, TBR-EP-01) were removed; TBO-EP-21 asserts both routes now change nothing.

Not covered: the composer's own serialization of a quote as a Markdown blockquote when the owner sends (DSH-owned;
the harness cannot drive DSH's composer). The scripted page has no native button activation, so the keyboard
row (TBQ-ST-02 keyboard) only checks that Enter or Space adds at most one quote each.
Approve (2026-11-30) was added from C §3.1 / §4 Approve, the approved design docs/proposals/taskboard-approve/
(taskboard-approve-design @5227ccf1) and the lead's requirements; no implementation file was read. Its view rows
mount the tab with `hostRefs` (page.mjs) so the board's h2 is a page element whose `focus()` is observed. With
`FBTEST_EVIDENCE_DIR` set, TBA-V-BVA-01 360 px writes approve-before.png and approve-after.png (the design's example
board before and after approving "Release notes", Completed expanded). The scripted page calls a disabled button's
onClick, so the busy row checks `disabled` and the one request, not a second press.
