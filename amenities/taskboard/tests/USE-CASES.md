# fishball-taskboard: derived cases (v3)

Sources: C §n (the contract), V3 (the approved design docs/design/taskboard-v3/README.md and the lead's contract of
2026-12-04), PW (the owner's persistent-wake decision of 2026-12-05, R1–R5, and the lead's wording of the same day).
Techniques: BVA boundary values, EP equivalence partitions, DT decision tables, ST state transitions, UC use cases.
"Unchanged" files keep their pre-v3 rows (status table, waiting, close, Drop / Reopen / Approve, watches, wakes),
updated only where v3 or PW changed the rule (no percent in wake entries; PW: standing conditions wake again after every
completed stop, unlocked blocks wake on their own, an owner instruction repeats while its task stays todo).

## PW: persistent wakes (2026-12-05)

The system worlds share one board per file, so the 30 s gap (SCHEDULE.wakeGapMs) carries across rows: `tb.ownerTurn`
first waits what remains of it since the last recorded wake (`tb.wakeGap`), and only rows that test the repeat itself
cross it on purpose (`tb.wakesUntil`). The gap's boundaries are scheduler rows with an injected clock.

| ids | file | technique | what |
|---|---|---|---|
| TBWP-BVA-01, DT-01 | wake-persist | BVA, DT | scheduler seam: a stop 29 999 ms after the last wake → no wake, the timer wakes at 30 000 ms; a stop at 30 000 ms wakes at once; at most one wake per stop; time alone is no stop; Fishball busy (running or paused) → none; each wake a new key |
| TBWP-ST-01 | wake-persist | ST | R1 d → a: a fired watch's task keeps waking as unattended in_progress work; dropped → no more |
| TBWP-ST-02 | wake-persist | ST | R1 b, R5 b: a resolved time hook wakes on its own with the blocked entry at two stops; done → no more |
| TBW-ST-01 notice-run turns | wake-delivery | ST | the reported bug: an owner turn wakes an unattended in_progress, an unlocked blocked and a gated procedure task (merged TBPF-ST-11, ST-15); the board-started turn that only handled it ends inside the gap → a second wake at the gap, new key, all three entries; no third without a stop; the gate's step staffed and running → the next stop names the other two only |
| TBW-ST-05 woken turns only | wake-delivery | ST | R1 with an attached idle session: one owner turn, then the woken turns alone chain the wakes: a new key each, ≥ WAKE_GAP_MS apart, the owner silent in between |
| TBW-ST-06 new turn drops a held stop | wake-delivery | ST | R2 d: a completed owner turn inside the gap, then a turn ending in error inside it → no wake at the gap end; the next completed owner turn wakes once (contrast TBW-ST-01 notice-run turns) |
| TBWP-BVA-02, TBWP-ST-03, TBWP-ST-04 | wake-persist | BVA, ST | R2 at the scheduler seam: a restart whose setup stop falls 29 999 ms after the last wake wakes nothing at once, the timer wakes at 30 000 ms (the gap holds across a restart); R2 c: a setup reading the stop that already woke wakes no more; R2 b: a setup holding no stop (error turn; the owner's Stop, paused) wakes nothing at 29 999 ms, 30 000 ms or a gap later, the paused one at the owner's next completed turn |
| TBW-RS-01..05 | wake-restart | ST, DT | R2 (revised) through five real starts of one scenario home, keyed by the last stored turn/end: a turn the shutdown cut (aborted/disposed or interrupted; DSH stores interrupted here) → the idle manager is woken for the in_progress task with an idle attached session, no new turn end, new key, gap kept; then the owner's completed turn wakes again ≥ gap later (R1); the owner's Stop (aborted/user, pause kept) → none until the owner's own turn; a completed turn that already woke → none; an error turn → none. Each negative waits only until a held stop would be due (the gap since the last wake before the restart); the elapsed-time boundaries are TBWP-BVA-02, ST-03, ST-04 |
| TBW-V3-02 | wake-delivery | ST | (updated) an unlocked dependency block wakes by the next stop with "- Task <id> "<title>" (blocked):" and the blocked text; wake.state due |
| TB-OWNER-DELIVERY-01..03 | owner-action-delivery | ST, DT | Reopen delivered at once inside the gap, todo due; the next completed stop re-sends the instruction (new key); attached → the in_progress entry only (R5 c); a board turn ending in error is no stop, nothing after the gap, the next completed owner turn re-sends |
| WK-DT-02, WK-EP-04, WK-EP-06 | wake | DT, EP | unlocked blocked × session mix eligible iff no running / waiting / unknown; the blocked entry text; WAKE_TEXT todo / in_progress / blocked verbatim; SCHEDULE.wakeGapMs 30 000 |
| TBPICK-NUDGE-ST, TBPICK-BLOCK-ST, TBPICK-FEEDBACK-ST | acceptance-task-flow, acceptance-block-hooks | ST | (updated) after the merged wake the next stop wakes all standing conditions (Send back feedback, Reopen instruction, unlocked block); resolved time / feedback blocks wake with the blocked entry |
| TBO-EP-32, TBO-NT-04 | board, owner-action-delivery | EP, ST | (updated) the guide's PW sentences, the old "woken once" gone; the paused Reopen delivered once at Resume |
| poll-watch restart | poll-watch | ST | (updated) after a restart the fired arm is not replayed, but the later stop wakes the in_progress task again (new key) |

Withdrawn with PW: TBW-V3-03 (a board-only stop did not re-wake edited work: there is no "unchanged" suppression now).

## V3 (new)

| ids | file | technique | what |
|---|---|---|---|
| TBP-EP-01 | projects | EP | Default Project first in the list (id `p_default`, root, path, 7 counts); an omitted project adds to it |
| TBP-BVA-01 | projects | BVA | a 7-level chain (beyond the old depth 5): empty chain listed, preorder, exact-path add, direct vs subtree counts equal in tool and board view |
| TBP-DT-01 | projects | DT | create: missing / path parent → PROJECT_NOT_FOUND; Home / sibling / Default-name / NFD-vs-NFC collision → PROJECT_NAME_TAKEN; same name in another branch and a case variant accepted; refusals write nothing |
| TBP-BVA-02 | projects | BVA, EP | names: empty, blank, 201 cp, slash, `.`, `..`, ID spellings, non-strings refused (create and rename); 1 / 200 cp / 200 emoji / padded accepted |
| TBP-ST-01, TBP-EP-02 | projects | ST, EP | rename changes only the name (descendant paths follow, task id / version kept, old path misses with near matches and creates nothing, same name no-op); rename and action refusals |
| TBP-EP-03 | projects | EP | add by ID / path; null, "", number invalid; miss → near_matches of the longest exact prefix (Home when none); batch validated whole |
| TBP-DT-02 | projects | DT | `parentId` / `subtasks` / `progress` (null, 0, []) refused on add (top and `tasks[i]`), update (before anything else) and read; no write, no notice |
| TBP-ST-02, TBP-DT-03 | projects | ST, DT | moves from todo / running in_progress / watching / blocked / awaiting_review / done / dropped keep id, status, bindings, review, block, watch; no session call, no notice; counts move once; same destination no-op; move + another field, path or unknown id refused |
| TBP-EP-04..07 | projects | EP | one live binding across Projects; read {project} (direct tasks, taskIds intersection, scope counts, unaffected memos / targets / hooks); board view and frame on an empty-folder create, no removed key anywhere; guide sentence and tool descriptions |
| TBP-DEL-EP-01, DT-01, ST-01 | project-delete | EP, DT, ST | preview facts with no effect; five count-preserving member changes make the confirm stale with no stop, a fresh preview confirms exactly its tasks; the commit drops like Drop (stop then release, dropped unchanged, done → dropped), keeps tasks in Default, removes only the subtree, one receipt, replay same receipt, reopen from Default |
| TBP-DEL-DT-02, EP-02, UC-01 | project-delete | DT, EP, UC | failed / stopped / released per binding; Default, unknown, extra key, foreign token refused; the owner route's preview / confirm / replay, tokens not interchangeable, 404 / 400, empty folder |
| TBSB-DT-01, ST-01, BVA-01 | send-back | DT, ST, BVA | accept with no session (last detached) or a different idle set (one wake keyed `owner:<reviewId>` even after a spent stop, bindings kept, no session call, repeat refused with no second notice); refuse REVIEW_STATUS_CHANGED, REVIEW_REPLACED, REVIEW_SESSION_BUSY (running, waiting), REVIEW_UNAVAILABLE (then retry accepts); waiting row refreshed in place on detach / attach / state change; move and title edit do not refuse; feedback 0 / 501 cp refused, 1 / 500 accepted |
| TBW-V3-01; TBW-UC-01 | wake-delivery | ST, EP | a move and a rename wake nothing; entries read `- Task <id> "<title>" (<status>):` with no percent (TBW-V3-02: PW above); TBW-UC-01 one notice also holds the former "same evaluation" row (two in_progress tasks share one notice) |
| TBU-* | auto-update | EP, BVA, DT | request rows `{id, title, status, note}`; any `progress` row (0, 50, null) rejects the whole answer; noteAppend bounds; fencing; no wake |
| TBV3-UP-ST-01, EP-01 | fresh-install | ST, EP | first start: only Default, old domain files deleted, taskboard_sessions and other domains untouched; restart keeps v3 edits; an undeletable old file keeps the board unavailable |
| TBS-EP-07 | inert | EP | without core every route (project/delete and send-back included) is 503 and no tool exists |
| TBPV-EP-01..04, BVA-01, BVA-02, ST-01..03 | view (view/project-cases.mjs) | EP, BVA, ST | (updated, HOME: tiles in Q4 order, sticky pulse instead of the Home summary; TBQ-BVA-01 / EP-02: no status bar anywhere, Q1) Home: root folders, no cards, hidden completed roots with Show / Hide completed (N), header unchanged; close last / reopen deep; Project: child folders, direct sections only, subtree summary, trash not on Default; breadcrumb depth 2 / 3 / 5 with the "…" list; delete dialog from the server preview, Cancel, one confirm, landing on the nearest surviving ancestor; no meter, average or percent |

## DIR: the title bar and directory (new; the owner, 2026-12-05)

| ids | file | technique | what |
|---|---|---|---|
| TBD-EP-01, EP-02 | view (view/directory-cases.mjs) | EP | Home: fish + "Task board" in the cockpit band, no directory, no Back, the gear; Default / root / nested Project: Back "Back" and the directory (Home fish crumb, ancestors, current h2 aria-current page) in the sticky header with the counts, no title, no gear, Procedures, Delete project except on Default |
| TBD-ST-01 | view | ST | the "…" list (5 levels) opens the folded levels in order; Escape and a press outside close it (the fold's 3 / 4-level boundary: TBPV-BVA-02) |
| TBD-ST-02, ST-03 | view | ST | Back climbs to the parent level each time, the current h2 takes focus; crumb jumps |
| TBD-ST-04 | view | ST | Settings, the library (from Home / a Project), the editor ("procedures" crumb; Back → library) and a task's flow show Back + directory and return to where they were opened |
| TBD-ST-05 | view | ST | forward moves open at the top; Back and crumb jumps restore the place's offset |
| TBV-UC-01, ST-01, BVA-01, DT-01, EP-03; TBQ-EP-16 | view | — | (updated) the gear is on Home only; Settings' back is "Back" and starts the title bar before the directory (rendered) |

## PQ: the directory bar quotes the current Project (new; the owner's requirements of 2026-12-06, relayed by the lead, feature 2)

| ids | file | technique | what |
|---|---|---|---|
| TBD-UC-01 | view (view/directory-cases.mjs) | EP, UC | Default / root / nested Project: the current h2 holds a native button [data-fishball-quote=<id>] with the name and title "Quote <name> in Fishball chat"; a click → one insertQuote(JSON {id, title}, {title, detail, body}) with no label, the "Quoted" tip, no request, no line, no move |
| TBD-ST-06 | view | ST | the Project quote's tip lives like a task quote's (TBQT-BVA-01's bounds, shared helper) |
| TBD-DT-03 | view | DT | insertQuote false / throws → the alert line "Can't add a quote to this composer right now.", no tip, nothing changes |
| TBD-EP-03 | view | EP | 5 levels: only the current level quotes (closed and open "…" list); crumbs move and never quote; the library, editor, task flow and Settings directories have no quote |

## TIP: the quote tip (new; the owner, 2026-12-05)

| ids | file | technique | what |
|---|---|---|---|
| TBQT-BVA-01 | view (view/quote-tip-cases.mjs) | BVA | the same quote; one "Quoted" tip (role status), present at 1.4 s, gone by 1.6 s; no outcome line |
| TBQT-EP-01, EP-02 | view | EP | quote button, plain card click, keyboard activation, Home row title: one quote each, the tip anchored at the point (root coordinates) or the control's centre; zh 已引用 |
| TBQT-BVA-02 | view | BVA | rendered 360 / 320 px: the drawn tip's bottom just above its anchor, spanning its x |
| TBQ-ST-02, ST-03 | view | — | (updated) success: no "Quoted task" line, the tip; refusal (false, throws, no inputActions): the old line, no tip |
| TBQT-BVA-01, TBD-ST-06 | view | BVA | (updated, MOTION) the tip stays ~1500 ms and leaves with the 100 ms exit: present at 1.4 s, gone by 1.7 s (was 1.6 s) |
| TBQT-ST-01, ST-02 | view | ST, DT | (MOTION) the tip enters wearing fb-tb-enter, is there at 1.4 s, wears fb-tb-exit while leaving, gone by 1.7 s; with reduced motion (the page's matchMedia) never fb-tb-exit, gone by 1.6 s |

## MOTION: transition animations (new; the owner's requirements of 2026-12-06, relayed by the lead, feature 3)

| ids | file | technique | what |
|---|---|---|---|
| TBM-EP-01 | view (view/motion-cases.mjs) | EP | one style#fishball-taskboard-style defines fb-tb-enter / exit / move / recolor and a prefers-reduced-motion: reduce rule |
| TBM-EP-02 | view | EP | rendered probes: enter 160 ms ease-out, exit 100 ms ease-in, move 160 ms ease-out (running), recolor 120 ms; Home's pulse numeral and row title transition over 120 ms |
| TBM-DT-01, DT-02 | view | DT | rendered with emulated reduced motion: no class or control animates or transitions, nothing runs; a status change under reduced motion (the page's matchMedia): the card in its new section, nothing runs |

Not covered here, verified by lab video evidence (the lead's decision of 2026-12-06): frame-driven row motion — a card's move + recolor on a status change, a card entering, the leaving card's inert clone and its removal. The board measures them from real layout and Animation.finished on page elements; the scripted page has no layout and draws only ref'd elements, and the rendered rows are a static snapshot with no client script, so no frame-driven layout harness exists.

## DISCLOSE: collapse / expand motion (new; the owner's requirements of 2026-12-06, relayed by the lead, change A)

Shared readers: view/motion-cases.mjs `assertOpens` / `assertCloses` (a disclosure's control, region, shown and settled closed
state); oracle values in view/constants.mjs `MOTION` (expand / collapse tokens) and `DISCLOSE`. The page's matchMedia
stands for the owner's reduce-motion setting in the scripted rows, Chromium's emulated media in the rendered ones.

| ids | file | technique | what |
|---|---|---|---|
| TBM-ST-01 | view (view/project-cases.mjs) | ST, DT | open sections drawn with no motion class; To do closed and reopened by its section toggle / its summary count (DT control × motion): aria-expanded false at once, the cards kept wearing fb-tb-collapse, then the region div#<aria-controls> hidden, empty and still present; reopened wearing fb-tb-expand; reduced motion: the cards gone at once, never fb-tb-collapse |
| TBM-ST-02 | view (view/card-cases.mjs) | ST, DT | a done row's details toggle: [data-fishball-task-details] opens wearing fb-tb-expand; closed, it is kept wearing fb-tb-collapse, then removed; reduced motion: removed at once |
| TBM-ST-03 | view (view/directory-cases.mjs) | ST, DT | the "…" list opens wearing fb-tb-expand; closed by the toggle, Escape or a press outside it stays visible wearing fb-tb-collapse, then is hidden; reduced motion (one closer: the rule does not depend on it): hidden at once |
| TBM-ST-04 | view (view/home-cases.mjs) | ST | Home's zone expand draws the one zone wearing fb-tb-enter; × draws the zones back, each wearing fb-tb-enter |
| TBM-EP-03 | view (view/motion-cases.mjs) | EP | rendered: the Done region's fb-tb-expand paused at its start is ≤ 1 px high, opacity ≤ 0.05 (drawn at its end); its fb-tb-collapse near its end is flat again (drawn at its start) |
| TBM-EP-01, EP-02, DT-01 | view | EP, DT | (updated) expand / collapse are shared classes: animation fb-tb-expand 160 ms ease-out and fb-tb-collapse 100 ms ease-in, running; none under reduced motion |
| TBPV-ST-02, TBD-ST-01 | view | ST | (updated) run with reduced motion, where a section folds and the "…" list closes at once (with motion the content stays for the exit: TBM-ST-01, ST-03) |
| TBQ-BVA-04 | view (view/owner-action-cases.mjs) | BVA | (updated) laid out with reduced motion: the just-opened Done section's fb-tb-expand starts at height 0, so the boxes are measured at rest |

Not covered: the exact 100 ms exit length in the scripted rows (they only see the content kept right after the close and gone
within the harness's settle time; the token itself is TBM-EP-02's).

## TBP3 procedures (new)

Sources: the approved design docs/design/taskboard-procedure/README.md (§n), the owner's answers Q1–Q11 and the lead's
fixed names of 2026-12-05 (system/constants.mjs `PROCEDURE`). Library bounds are driven through the public tool, not a
pure module.

| ids | file | technique | what |
|---|---|---|---|
| TBPR-UC-01, UC-02 | procedure-library | UC, EP | create / list / update / delete through taskboard_procedure and POST procedure: pr_ id, version, trimmed name, revision raised, scope and tasks_using in list and board, stale, 400 / 404 / 409 |
| TBPR-BVA-01, BVA-02 | procedure-library | BVA | one refused and one accepted table row: stages 0 / 1 / 20 / 21, steps 0 / 1 / 5 / 6, names 0 / 1 / 200 / 201 code points (200 emoji), instruction 0 / 2000 / 2001, review not boolean, each refusal writing nothing; seeded with 99 procedures the 100th is accepted, the 101st limit-reached, a temporary procedure not counted, delete then create accepted |
| TBPR-DT-01, EP-01 | procedure-library | DT, EP | PROCEDURE_NAME_TAKEN per scope (padded, NFD/NFC, rename; case variant and other scope accepted); availability by ancestry (Q2), PROCEDURE_NOT_FOUND |
| TBPR-EP-02, EP-03, ST-01, DT-02, UC-03 | procedure-library | EP, ST, DT | start with library / temporary / none; batch validated whole; copy on use through library update / delete; taskboard_update procedure only before any binding (PROCEDURE_STARTED); Project delete removes owned procedures, tasks keep snapshots |
| TBPF-EP-01, ST-01, DT-01, ST-02 | procedure-flow | DT, ST | attach STEP_REQUIRED / STEP_NOT_OPEN / STEP_ALREADY_STAFFED; step done → stop, release, ended closed, gated in the answer; gate predicate (todo, staffed, detached); parallel stage gate (Q4) |
| TBPF-ST-03, ST-04, DT-02 | procedure-flow | ST, DT | completion with review (awaiting_review) and without (in_progress, file-the-review wake, PROCEDURE_COMPLETE, no done by hand); PROCEDURE_INCOMPLETE, dropped allowed (Q5) |
| TBPF-ST-05..07 | procedure-flow | ST, DT | step refusals (NO_PROCEDURE, STEP_NOT_FOUND, STEP_NOT_OPEN, stale); skip, redo rewind and revise with session cleanup |
| TBPF-DT-03, ST-08..10, DT-04 | procedure-flow | DT, ST | step review: REVIEW_REQUIRED / BUSY / UNAVAILABLE; step_review with Waiting row; Approve advances; Send back → todo; running supersedes; an unstaffed sibling gates instead (Q8) |
| TBPF-ST-12..14 | procedure-flow | ST | (updated, PW) the gate paused by Stop, quiet while an authored hook is pending (Q1); step_review never wakes (ST-08); Drop / Reopen keep the snapshot and reset the review step. The gate's wake per settled stop, its repeat after the board-started turn and its end once staffed (ex TBPF-ST-11, ST-15) are TBW-ST-01 notice-run turns |

## HOME: the Task board Home cockpit (new; docs/design/taskboard-home/README.md, the owner's answers Q1–Q7)

| ids | file | technique | what |
|---|---|---|---|
| TBH-EP-01 | view (view/home-cases.mjs) | EP | Home vs a Project page: no breadcrumb, sticky pulse numerals with counts, zones in order, memo and Global procedures tile, no card, no unassigned, no bar; the Project page keeps breadcrumb and counts, no pulse / zone / bar |
| TBH-DT-01, UC-01 | view | DT, UC | Needs you = awaiting_review, step review, waiting for the owner, unresolved userFeedback; Running; Blocked = gate and pending hook; todo / watching in no zone; Approve / Approve step only on review rows (Q2), each posting its own review id; a row title quotes |
| TBH-ST-01 | view | ST, BVA | pulse pressed → filter of every blocked task (Approve kept) → clear-filter; pressed twice releases; a zero numeral is 0 and aria-disabled |
| TBH-BVA-01 | view | BVA | Q4 tile order (needs first over a busier tile, tie by name, empty last), needs badges with subtree counts, completed root hidden then data-fishball-completed |

## ZONE: capped Home zones (new; the owner's requirements of 2026-12-06, relayed by the lead, feature 1)

| ids | file | technique | what |
|---|---|---|---|
| TBH-BVA-02 | view (view/home-cases.mjs) | BVA, EP | 1 / 2 / 3 / 4 rows in each of Needs you, Running, Blocked: at most 2 rows, the heading counts all; from 3 one peek li (inert, aria-hidden, no row hook, last item) and the expand button (aria-expanded false, the title); none below 3; expanded: every row in the zone's order (drawn rows, then the peeked one) |
| TBH-ST-02 | view | ST | expand (heading button) → only that zone, all rows, no peek, aria-expanded true, ×, no tiles / memos / unassigned, the pulse kept → × back; heading pressed again → back; a pulse numeral → that status filter; × → back |
| TBH-DT-02 | view | DT | clicks as a browser delivers them (an inert subtree is not hit): the peek, the peek's title, the zone background, the heading area → expand, no quote; a row title → quote only; Approve → approve only; a 2-row zone → nothing (no expand button) |
| TBH-BVA-03 | view | BVA | rendered 360 px: the peek is 0.3–0.7 of a Home row's height |
| TBH-EP-01, TBH-DT-01, TBH-UC-01, TBD-ST-04 | view | — | (updated) no Global procedures tile, Home's corner Procedures button opens the library titled "Global procedures"; each capped zone is read whole by expanding it (Needs you has 4 rows) |

Not covered: opening a Project while a zone is expanded (no Project entry point is drawn then: tiles are hidden).

## R3: the independent review's regressions (new; relayed by the lead, 2026-12-06)

| id | file | technique | case |
|---|---|---|---|
| R3-P1-4 | view/feed-cases | ST, EP | mount → frame → unmount → remount without frames: a read naming another manager (old and new manager's conversation), a 503 `board-unavailable`, a late frame on the left subscription; no old contents or control |
| R3-P2-preview | view/project-cases | ST | A's delete preview answered after a move to B: no dialog or Delete on B, none on return to A; a fresh trash confirms A |
| R3-P2-filter | view/home-cases | ST | two sibling step reviews under the Blocked filter: one Approve step each by name; approving the second leaves the first pending |
| R3-P2-updater | auto-update, view/cases | EP | the request row's `step: {id, name}` of the bound step only (no sibling, no instruction), none when Off; the privacy note names the step (en, zh; the owner's copy) |
| R3-P3 | view/owner-action-cases | BVA, EP | Reopen line with 499 / 500 / 501 astral symbols (the host's code-point bound) and a line break: intact round trip; never a cut short of 500 or a line break sent |

## BAR: the stacked status bar inside Project pages (new; the owner's requirements of 2026-12-06, relayed by the lead, change B)

Supersedes HOME Q1 for Project pages (Home keeps its pulse and no bar). Oracle values in view/constants.mjs `BAR`.

| ids | file | technique | what |
|---|---|---|---|
| TBBAR-BVA-01 | view (view/status-bar-cases.mjs) | BVA | Bar bench's summary with 5 / 1 / 1 / 0 open statuses (counts 2 and 1): one bar role group "Open tasks by status" between the scope line and the counts, one segment per non-zero open status in the order in_progress, blocked, awaiting_review, watching, todo with data-count, named like the legend ("Blocked (3)"), never done / dropped; none (or an empty bar) and the tally when nothing is open; no percentage |
| TBBAR-DT-01 | view | EP, DT | subtree counts (1 direct + 2 child blocked = 3, child-only to do 1); a status with direct tasks is a native button with aria-expanded and the legend's aria-controls, a descendants-only one a span role img with the same name, no aria-expanded, no handler |
| TBBAR-ST-01 | view | ST | (reduced motion) the blocked segment closes and reopens the Blocked section as its legend does: section toggle, legend and segment aria-expanded together, the direct card gone / back |
| TBBAR-BVA-02 | view | BVA | rendered 360 px, 2/1/1/1/1 and 1 / 2: px per counted task within 10 % of the mean across segments |
| TBBAR-DT-02 | view | DT | rendered: a segment transitions a size property over 160 ms ease-out; none under emulated reduced motion |
| TBQ-BVA-01, TBH-EP-01 | view (card-cases, home-cases) | — | (updated) no longer assert "no bar" on a Project page; Home's "no status bar" stays (TBH-EP-01, TBQ-EP-02) |

Not covered: a newly appearing segment growing in (B4) — frame-driven, like the row motion above it needs lab video evidence.

## Kept, updated for v3

| file | ids | change |
|---|---|---|
| board | TBS-* | ten tools (TBP3: taskboard_procedure, taskboard_step); GET board adds `defaultProjectId`, `projects` and (TBP3) `procedures` |
| fresh-install, inert, project-delete | TBV3-UP-*, TBS-EP-07, TBP-DEL-* | TBP3 Q10: domain `fishball_task_scopes_v3_1`, `fishball_task_scopes_v3` retired, no procedure on first start; the procedure route 503 without core; the delete preview's keys add `procedure_ids` and `procedures` |
| owner-drop, owner-reopen, owner-approve, owner-waiting, close, status-table, waiting, review-findings, owner-action-delivery, sidebar-notice, poll-watch* , acceptance-binding-invariants, acceptance-watching | TBO-, TBA-, TBOW-, TBC-, TBT-, TBW8-, TBR-, … | subtask row, progress and the stored-board sweep of pre-ST31 boards removed; reopen wake checks the v3 entry head |
| acceptance-task-flow | TBPICK-NUDGE-* | Send back's own rows moved to send-back; the passive Todo context names the Project (PW above) |
| acceptance-block-hooks | TBPICK-BLOCK-*, FEEDBACK-ST | the legacy-file row removed (PW above) |
| owner-approve, view/approve-cases | TBA-*, TBA-V-ST-03 | reviewId mandatory (missing / empty → 400 field reviewId); a task not awaiting review → REVIEW_STATUS_CHANGED {status}; wrong expectedVersion → stale; unreachable worker → REVIEW_UNAVAILABLE naming it; the board shows each refusal's own copy (REVIEW_STALE is gone) |
| acceptance-owner-stale, acceptance-review-actions, acceptance-board-scroll | TBOWNER-*, TBPICK-REVIEW-UI, CLOSE-SCROLL | a newer review is REVIEW_REPLACED for Approve and Send back; Send back needs no expectedVersion |
| rules, rules-waiting, wake | RL-, RW-, WK- | tasks carry `project_id`; hold rows removed; entries have the v3 head and no percent (PW: WK-DT-02 above) |
| view (cases, card-cases, quote-cases, owner-action-cases, approve-cases) | TBV-, TBQ-, TBRI-, TBA-V- | cards drawn in the Default Project; average, percent, tree, shared-badge and imported rows removed |

Removed with v3: cutover, rollback-snapshot (and system/rollback-fixture.mjs), acceptance-root-sections (task tree),
auto-update-strict (merged into auto-update).
## Slimmed (the R3 test refactor, 2026-12-06)

Files split by business area: owner.test.mjs became owner-drop (TBO-EP-01..04, BVA-01, DT-01..03, ST-01..04),
owner-reopen (TBO-EP-11..14, BVA-11..14, DT-11, ST-11) and owner-action-delivery (TBO-ST-12, ST-13, NT-03, NT-04 beside
TB-OWNER-DELIVERY-*); the withdrawn owner writes (TBO-EP-21) and the guide (TBO-EP-31, EP-32) moved to board.
view/quote-cases.mjs became card-cases (cards and summary), quote-cases (composer insertion) and owner-action-cases (the
inline Drop / Reopen controls, keyboard and focus), with their readers in board-readers. system/constants.mjs re-exports
one module per business fixture (system/constants/). No case id was dropped; the rows below were merged or turned into
tables (one case, each input labelled in its assertions) because they cover the same partition through the same path:

| was | now | kept partitions / why the merge is safe |
|---|---|---|
| TBO-EP-01 / EP-11 (10 bodies each), TBO-BVA-01 / BVA-11 (5 versions each), TBA-EP-03 (12 bodies) | one table case per route (system/owner.mjs versionedWriteRefusals, BAD_BODIES + BAD_REVIEW_BODIES) | every body and version input kept; refusals write nothing, so the inputs share one task |
| TBO-EP-03 (2), EP-04 (4), EP-13 (4), DT-01 idle / running and the four op failures, DT-02 (4 other statuses), BVA-12 (5), BVA-14 (4), BVA-13 (5), ST-12 ui.asks (2) | one table case each | every status, outcome, instruction bound (1 / 500 / 501 code points, 500 / 501 emoji, line breaks, absent / null / empty / blank) kept |
| TBT-DT-01 (36 cells), TBT-EP-01 (6) | TBT-DT-01 transport cells (allowed, no-op, block / review replaced, one refusal per code), TBT-EP-01 every status | the full 6 × 6 × session-mix matrix stays in rules.test (RL-DT-01..03); the system keeps transport, no-op, replacement, atomic refusal, version and read / view parity |
| TBT-DT-02 / DT-03 (closed × running / waiting, 4 each), TBT-DT-04 × running (3) | one table case each; DT-02's four cells share one manager stop | each closed status × session state kept |
| TBW-UC-01 same evaluation | TBW-UC-01 one notice (two in_progress tasks) | two tasks at one stop share a notice |
| TBW-ST-01 uncapped | TBW-ST-06, R3-P2-stop | each shows two distinct ordinary owner stops each waking an unattended task |
| TBW-EP-02 running, TBW-EP-05 (4), TBW-EP-03 (4), TBW-ST-04 | TBW-EP-05 session × status table (one stop, then ST-04's second stop) | every running / runningSubagents input and every non-waking status; EP-02 unknown stays its own case (it fails target a) |
| TBPF-ST-11, ST-15 | TBW-ST-01 notice-run turns (third cause) | the gate's entry at both stops, new keys, no third wake, no wake once staffed and running |
| TBPR-BVA-01 (18 cases) | two table cases (refused, accepted) | every bound kept; no per-input retirement |
| TBW-RS-03..05's whole-gap waits | waits until a held stop would be due | the 29 999 / 30 000 ms boundaries are TBWP-BVA-02, ST-03, ST-04 |
