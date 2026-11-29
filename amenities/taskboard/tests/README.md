# fishball-taskboard's tests

The package's own tests (docs/testing/README.md), written black-box from the requirements only: the
contract [docs/plugins/fishball-taskboard.md](<../../../dsh-fishball/docs/plugins/fishball-taskboard.md>) (C §n;
2026-11-29, task scopes, with its §3.1 "Precedence of refusals"), the proposal and its cutover
(docs/proposals/task-scopes/), and the pure-module API the lead gave the test writer. No implementation file
was read. Run them with

```bash
npm test -w fishball-taskboard
```

| entry | level | what it covers |
|---|---|---|
| `rules.test.mjs` | unit | src/rules.js: the full §3.1 decision table (6 sources × 6 targets × 7 session mixes), allowedTargets, forcedInProgress |
| `routine.test.mjs` | unit | src/routine.js: validation boundaries, edit vs renew, the owner's local day (Pacific/Auckland, both 2026 DST days), the 2/day + 6 h example, gate equality, expiry |
| `wake.test.mjs` | unit | src/wake.js: eligibility partitions and the exact fixed entry texts |
| `board.test.mjs` | system | the tools in the manager's scope only, attach and its refusals, host-derived in_progress (also by running subagents alone), detach, release, the owner's routes; changes apply at once (no review queue), awaiting_review is ordinary |
| `wake-delivery.test.mjs` | system | notices, uncapped stops, owner Stop, question card, unknown/closed partitions, running subagents never wake, interception, routine expiry |
| `auto-update.test.mjs` | system | the scoped updater: off without a model, the scripted model, whole-answer rejection, skip partitions |
| `auto-update-strict.test.mjs` | system | the strict one-request updater of C §7 (4f3bef47): the request's shape, every rejected answer shape and its boundaries, the reply's finish, the all-or-nothing commit, no message or wake |
| `cutover.test.mjs` | system | the import of the old general board (booted from git at 32160546), the original global v1 board and a legacy v2 envelope; pending reviews applied at import and on a stored board |
| `review-findings.test.mjs` | system | the contract changes of 065e4eaf: expiry deferred while running, a re-added routine's new period, return / closed-binding / routine-change edges, an unaccepted reservation, re-attach after todo, routine expectedVersion, wake reason / today / nextAt |
| `view.test.mjs` | component + rendered | the Task board tab's header corner (the user's U1–U7, 2026-11-29): the icon-only settings gear, the way back in the same spot on settings and a task's detail, no gear while editing, settings content, quiet until hovered |
| `inert.test.mjs` | system | without a compatible fishballInstance: no tools, 503 routes, no model calls |

The cases, their technique and their source lines are in [USE-CASES.md](<USE-CASES.md>); the oracle values,
each with its source, in [unit/constants.mjs](<unit/constants.mjs>) and [system/constants.mjs](<system/constants.mjs>).

**How it is observed.**
- Unit: the pure modules (src/constants.js, rules.js, routine.js, wake.js) are imported bound to the current DSH
  ([unit/subject.mjs](<unit/subject.mjs>)) and called with explicit `now` values; the decision table's oracle is
  [unit/oracle.mjs](<unit/oracle.mjs>), derived from C §3.1 alone.
- System: a real standalone DSH (`fishball-test-helpers/dsh-world`) with this package installed, the scripted model
  as DSH's default, the world ops of [system/ext.mjs](<system/ext.mjs>) and a fake Fishball core
  ([system/fake-core.mjs](<system/fake-core.mjs>)) providing `fishballInstance` apiVersion 2 with exactly the
  members the lead listed: `manager` (one real DSH session is the manager: registerSetup runs in its own
  `agent.ctx` fiber; `notify` records, dedupes, and with `wake: true` starts a real manager turn while the case
  allows), `events` (observers, isCurrentWorkTurn, intercept registrations; a case injects a turn-finished event
  and sees whether it was intercepted or "delivered to Fishball"), `bridge` (`sessions_list` from the case's
  table, each summary `{sessionId, title, running}` plus `runningSubagents` when a row sets it, so a row without it is an
  older connector; a removed target or another epoch answers `unknown-target`), `ui.targets` (its `runningSessions` by the contract's
  rule, restated in the fake, not imported from fishball-shared), `ui.asks`,
  `ui.managerSessionId` and `page.register`. Auto-update requests are the scripted model's tool-less calls
  (system/ext.mjs records and answers them, with a text or a fake-llm script, optionally held in flight;
  [system/updater.mjs](<system/updater.mjs>) holds the updater rows' shared steps). Each file boots one world in an isolated test home; each case uses
  its own tasks and retires them afterwards (harness only).
- Cutover: one home boots the old general package (git archive of 32160546) to write real `taskboard_sessions` rows
  for the manager and a private sibling, the original global `fishball_taskboard` v1 board and core's manager
  record are seeded, then this package boots twice (import, then restart).

- View ([view/page.mjs](<view/page.mjs>), adapted from the removed harness of 32160546): the package's published
  `./client` runs alone in `fishball-test-helpers/scripted-page`, mounted as the right sidebar's tab in the
  manager's session, with a stand-in for fishball-ui's `fishballPageStream` (DESIGN §34) on which the board arrives as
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