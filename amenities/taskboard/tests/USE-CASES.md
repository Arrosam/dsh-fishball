# fishball-taskboard: cases by business area

Sources: C §n (the contract), V3 (docs/design/taskboard-v3), TBP3 (docs/design/taskboard-procedure), HOME
(docs/design/taskboard-home) and the owner's decisions (status table and waiting 2026-11-30, persistent wakes PW
2026-12-05, directory and quote tip 2026-12-05, the UI wave 2026-12-06). Techniques: BVA, EP, DT, ST, UC. A table case runs every input of
its partition in one case, each input labelled in its failure. Each rule has one owning layer: the full status matrix
and wake texts are unit tables, the system rows keep the transport, the owner-visible effects and one row per refusal
code, and the view keeps one case per control and flow.

| area | file | ids | what |
|---|---|---|---|
| tools, attach, status | board, status-table, rules (unit) | TBS-*, TBT-*, RL-* | tool scope; attach and its verification refusals; host-derived in_progress (running, unknown, waiting locks); the full manual status table × session mixes |
| inert | inert | TBS-EP-07 | without core every route is 503 and no tool exists |
| close | close, close-recovery | TBC-*, R3-P1-1 | done / dropped stop, detach and release every session; per-binding outcomes; recovery after a crash mid-release |
| owner Drop / Reopen / Approve | owner-drop, owner-reopen, owner-approve, owner-waiting | TBO-*, TBA-*, TBOW-* | versioned refusals, commits, the Reopen instruction bound, Approve's review id, Drop of a task waiting on the owner |
| owner delivery | owner-action-delivery, send-back, review-findings, sidebar-notice | TB-OWNER-DELIVERY-*, TBO-ST, TBSB-*, TBR-ST, TB-SIDEBAR | Reopen held / delivered / re-sent; Send back decisions and refusals (the review card's roster refresh); idle-cycle findings; sidebar status notices |
| waiting | waiting | TBW8-* | a session waiting on the owner forces blocked; wait ends |
| review cards | review-cards, review-refusals | RC-T1-*, RC-T2-*, RC-T3-*, RC-D2-*, RC-X1-DT-01 | the owner's decision of 2026-12-11: each pending review (final, or a running procedure's step review) is a question card from source `fishball-taskboard:review` (no rows; the old `fishball-taskboard` row source gone): ids, askedAt, header, question and option by kind — in this world's language, English (DSH's language preference unset; review-locale covers it): Accept this task? / Accept, Review stage n/N: <step>. Approve this step? / Approve — the Markdown detail (**What to accept**, **How to verify**) and its roster under **Attached sessions** (a step's own workers; omitted when none); a label no copy has is refused; onChange only when the cards change; a reply's decision table (exactly [label] → Approve at the current version, else non-blank custom → trimmed Send back, else nothing; mismatched / unknown / replaced card a no-op; replay safe) and service refusals propagating; D2 (item D): the question carries no maxLength bound, the refusal's reason in the card's language (busy running / waiting with the title or id, unreachable), card answers of any non-blank length accepted (500, 501 and 620+ code points, astral and trimmed, complete in activity and wakes), a decided review a silent no-op; X1 (review-refusals, the provider through registerPanels with a stand-in owner): unbound board, approve refused stale, a known and an unknown other code → the reason; approve resolving → approved at the task's version; a gone review silent |
| review card language | review-locale | RL-01 … RL-05 | the owner, 2026-12-16: the card's fixed words follow DSH's Settings → Language preference (profile entry `locale`, field `preference`): Chinese (接受 / 批准 / 退回, 接受此任务？, 复核第 n/N 阶段：<step>。批准此步骤？, **验收内容** / **如何验证**) only for zh; unset, en or another language (ja) English (Accept / Approve / Send back); the review's own texts as written; a card open across a change is reworded (onChange) and the label it showed still decides; every known label of either language decides by kind (accept / send back), an unknown one is refused; an unbound board's refusal reason in the language |
| wakes | wake (unit), wake-persist (scheduler seam), wake-eligibility, wake-delivery, wake-restart, wake-idle | WK-*, TBWP-*, TBW-*, TBW-RS-*, TBWI-* | eligibility (WK-EP-04, the fixed entry texts, retired by the wake prompt optimization); Stop / Resume; delivery per completed stop; restart keyed by the last stored turn end. Core's wake-queue driver owns idle timing; the board scheduler has no separate gap (TBWP-BVA-01/02, TBPS-BVA-01) and hands a stop's wake off only while settled (TBWP-DT-02); over a real host TBWI-BVA-01 (none mid-turn, at once when idle, the Clears-when and guide wording, no stored wokeAt), TBWI-ST-01 (a long turn), TBWI-ST-02 (back-to-back turns: no gap between wakes), TBWI-ST-03 (an accepted wake waits for a manager turn, 87126df8), TBWI-UC-01 (no board-specific gap; the shared timer import assertion is retired), TBW-ST-06 (an error turn is no stop), R3-P2-stop (a turn withdraws a stop whose evaluation is in flight) |
| wake notice | wake-notice (scheduler seam) | TBWN-* | the wake prompt optimization (2026-12-08): headline, Why now, Clears when, quiet exit, per-entry facts and options; the streak (see below) |
| watches and hooks | acceptance-watching, acceptance-block-hooks, v4-watch-hook | TBPICK-WATCH-ST, TBPICK-BLOCK-*, TBPICK-FEEDBACK-ST, TB4-WH-* | legacy timer, time and taskDone watches; caps; resolved blocks wake in place |
| script watches removed (docs/design/remove-script-watch) | script-watch-retired (upgrade, notices, dependencies, taskHeld; a real DSH started twice), script-watch-removed (roles, refusals, package), script-watch/world.mjs, simple-watch-ui | SW-U*, SW-N*, SW-C*, SW-H*, SW-SYS-1, SR-1 … SR-7, SWU-OLD-EP-01 | a stored script watch is backed up, removed and shown as retired; whoever waits is told once and stays blocked; nothing creates, arms or runs one |
| watches with a prompt (docs/design/simple-watch) | simple-watch-*, simple-watch/world.mjs; the page: simple-watch-ui; old cards' view and leftovers of the scheduled watches: old-watch-cards; the store's step from version 1 to 2: board-v2-migration | SWU-*, OLD-VIEW, OLD-STORE | a prompt and a countdown on one task: form limits and cost, requests, states and holds, old cards read as they are |
| own watch (A02) | a02-watch-own (unit: v4-support + src/task-entries.js; system: the fake core's task roles), watch-seed.mjs | A02-U1 … A02-U10, A02-1 … A02-3 | only a watching card's own task Session arms it (taskboard_watch_own {taskId, hook {title, kind timer/time, delayMs/at}, expectedVersion?}): one commit saves the definition and arms; main's update {watching, watch {hookId}} is task-not-owned; a binding that differs is task-not-owned; refusals write nothing. Rows whose subject is not arming seed the arm in the stored board (watch-seed.mjs, system ext boardSeedArm) |
| Projects | projects, project-delete | TBP-*, TBP-DEL-* | create, rename, move, names, removed keys; deletion preview, stale confirm, commit as Drop, owner route |
| task handoff (S04) | s04-handoff (s04/fake-core-sessions.mjs, s04/ext.mjs) | S04-TB-* | after the commit, `taskSessions.create({taskId, brief})` per created card, concurrently; the brief (header block, then the owner's background line (TASK_OWNER_LINE) and the stored owner words only when non-empty); `handoff` {ok, taskSessionId} or {ok: false, code} (code passed through, else handoff-failed; no create → task-session-unavailable); the tool awaits every handoff; an invalid batch hands off nothing |
| owner attachments (T06) | t06-owner-attachments (t06/ext.mjs over s04/ext.mjs and s04/fake-core-sessions.mjs) | T06-R5-EP-1/2, T06-R5-ST-1/2/3, T06-R5-DT-1, T06-R5-BVA-1 | the host's owner words with text, image and file blocks (sha256 refs, a zero-byte file, an unnamed image) stored deep-equal on every card of a three-card batch, live, in the store and after a reload (second boot); independent copies (the answered arrays changed deep inside afterwards reach no card); another card renamed, blocked and a memo appended leave every card's blocks; each brief [the card body text, the owner's background line (TASK_OWNER_LINE), ...the blocks]; empty words (an owner turn answering [] and an add outside a turn) → ownerWords [] and the body block only; words read from a real owner prompt carrying image/file refs; no receiptId in a card or brief |
| procedures | procedure-library, procedure-flow, procedure-history | TBPR-*, TBPF-* | library bounds and scopes (autoJudge too); step flow, gates, step reviews; redo notes, run counts, the rewind fix; PROCEDURE_STARTED after any binding |
| step judge | step-judge, step-judge-rr2, view/procedure-judge-cases | TBJ-* | the Auto-update model judges a returning step with autoJudge (below); the note-append auto-update (TBU-*) is gone |
| upgrade | fresh-install | TBV3-UP-* | first start keeps only Default and deletes old domains; an undeletable file keeps the board unavailable |
| view | view (view/*-cases.mjs), acceptance-board-scroll, acceptance-review-actions | TBV-*, TBQ-*, TBQT-*, TBA-V-*, TBRI-*, TBPV-*, TBD-*, TBH-*, TBM-*, TBBAR-* | corner and settings; cards and quotes with the tip; owner controls by status; Projects, directory and Back; Home cockpit with capped zones; motion; the Project status bar; the scroll kept across closes; no waiting-row slot entry any more (TBPICK-REVIEW-UI, 2026-12-11) |

## R3 regressions (the independent review, 2026-12-06)

| id | file | case |
|---|---|---|
| R3-P1-1 | close, close-recovery | a detach during a close's held stop keeps the session in the close's accounting; a crash during releases reconciles once and never replays a release |
| R3-P1-2 | wake-persist | a rejected notify is retried by the clock alone, same key, reservation retired |
| R3-P1-3 | board, owner-approve | a session left out of a full sessions_list page is unverified for attach, review filing and Approve |
| R3-P1-4 | view/feed-cases | a remounted tab shows no board of an earlier mount (other manager, 503, late frame on the left subscription) |
| R3-P2-stop | wake-delivery | a superseded delayed stop never wakes after a failed turn |
| R3-P2-cause | wake-persist, owner-action-delivery | a reserved batch drops a held / closed task before its first handoff; a Reopen queued while busy whose task gets attached is never delivered |
| R3-P2-claim | project-delete | a claimed Project's own procedure cannot be deleted while its deletion runs |
| R3-P2-step-review | procedure-flow | a time hook on a step_review block is refused |
| R3-P2-never-attached | procedure-history | a once-staffed task keeps PROCEDURE_STARTED past the binding history size |
| R3-P2-filter | view/home-cases | the Blocked filter offers each sibling step review's Approve |
| R3-P2-preview | view/project-cases | a delete preview answered after a move opens no dialog |
| (R3-P2-updater) | — | removed with the note-append request (J §0); the request is TBJ-UC-01, the privacy note TBJ-V-01 |
| R3-P3 | view/owner-action-cases | the Reopen line is bounded in code points (499 / 500 astral intact, 501 refused) |

## Code review regressions (code review 2026-12-12 (staging vs v1.2.0-alpha.1), issues 3/5/8; TBRR-*)

Failing-first rows from the lead's requirements, over the board's own services (v4-support.mjs). "Stored" is a board document a previous build wrote, opened by a new world. Issue 3 → [A], issue 5 → [B], issue 8 → [C].

| id | file | case |
|---|---|---|
| TBRR-A-DT-01 | review-regressions | a final review on an incomplete procedure is PROCEDURE_INCOMPLETE listing the unfinished current-stage steps [{id, status}], nothing written: unopened (blocked on a future time hook / an open dependency / either hook resolved in place, no session), running (stage 1 open; parallel stage with one step done; one step left) |
| TBRR-A-DT-02 | review-regressions | re-filing counts as a submission: awaiting_review by a review step, a stored final review on an unopened procedure, and a stored in_progress task with an unopened procedure → PROCEDURE_INCOMPLETE |
| TBRR-A-DT-03 | review-regressions | still accepted: no procedure, the last step done (no review), the last step skipped → awaiting_review with the review (kind final) |
| TBRR-A-ST-01 | review-regressions | the last step done with a review → awaiting_review (kind final); an earlier stage's done files none |
| TBRR-A-ST-02 | review-regressions | the owner's Approve of a stored final review on an unopened / running / one-step-left procedure → PROCEDURE_INCOMPLETE, nothing written, never done; its dependent stays blocked and pending (a later evaluation may re-derive a running procedure's status: existing behaviour) |
| TBRR-A-ST-03 | review-regressions | Send back of such a stored final review → in_progress, review closed; the dependent stays blocked |
| TBRR-A-ST-04 | review-regressions | a final review filed by the last step done is approved as before: done, the dependent released |
| TBRR-A-ST-05 | review-regressions | a review step is still approved (step done, the procedure advances) or sent back (in_progress) while the procedure is incomplete |
| TBRR-A-DT-04 | review-regressions | dropping by Fishball and by the owner stays allowed: unopened, running, a stored final review |
| TBRR-B-DT-01 | review-regressions-migration | migrateV32 (taskDone-referenced × staffed): referenced unstaffed → split (work ID kept, blocked on a new watching task holding the arm); unreferenced unstaffed → watching; staffed → split; both → split once; the referencing arm still names the work ID; report split 3, watching 3, unchanged 1 |
| TBRR-B-ST-01 | review-regressions-migration | after migration A's timer fire unlocks A only: B stays armed, no watch notice, C pending |
| TBRR-B-ST-02 | review-regressions-migration | marking A done (before or after its timer fired) fires B once ("task A was marked done", one notice delivered once) and releases C (dependency, taskId B, fired) |
| TBRR-C-DT-01 | review-regressions-reaction | re-armed (updated, A02: by its own task Session's taskboard_watch_own) while the reaction is in flight (kept), then finished by step done / skip / the owner's Approve of a review step: the next fire reopens the first stage at run 2 and a first-stage attach is accepted |
| TBRR-C-ST-01 | review-regressions-reaction | finished before the re-arm, then fired → run 2 (the already-working path) |
| TBRR-C-ST-02 | review-regressions-reaction | a reaction still in flight at the fire is preserved (run 1, its session bound); finished and fired after the next re-arm → run 2 |

## UI wave (the owner's requirements of 2026-12-06, relayed by the lead)

Oracle values in view/constants.mjs `ZONE`, `DIR`, `TIP`, `MOTION`, `DISCLOSE` and `BAR`; the shared readers (tip, disclosure,
reduced motion, motion probe) are in view/board-readers.mjs. The page's matchMedia stands for the owner's reduce-motion setting
in the scripted rows, Chromium's emulated media in the rendered ones.

| ids | file | case |
|---|---|---|
| TBH-BVA-02, BVA-03 | view/home-cases | ZONE: 1 / 2 / 3 / 4 rows in Needs you, Running, Blocked: at most 2 rows, the heading counts all; from 3 one inert, aria-hidden peek li (no row hook, last) and the expand button (aria-expanded false, the title); expanded: every row in the zone's order; rendered, the peek is 0.3–0.7 of a row's height |
| (TBH-ST-02, DT-02) | view/home-cases | ZONE's expand and click rows, superseded by SHARE below (the heading is no longer a disclosure; since 2026-12-09 a zone's click presses its numeral) |
| TBH-EP-01, DT-01, TBD-ST-04 | view/home-cases, directory-cases | (updated, ZONE) no Global procedures tile, Home's corner Procedures opens the library titled "Global procedures"; (updated, 2026-12-09) a zone lists no rows of its own, so TBH-DT-01 reads each open task alone on Home for its zone and Approve / Approve step, then approves in a two-row Needs you |
| TBD-UC-01, ST-06, DT-03, EP-03 | view/directory-cases | PQ: the current h2's native button quotes the Project (its name, then "— Project · id"; labelled Project) with the Quoted tip and its lifetime; insertQuote false / throws → the alert line, no tip; only the current level quotes (crumbs, the "…" list and child screens never) |
| TBM-EP-01..03, DT-01, DT-02 | view/motion-cases | MOTION: one style element with fb-tb-enter / exit / move / recolor / expand / collapse on the owner's tokens and a reduced-motion rule; Home's controls transition over 120 ms; nothing runs under reduced motion; the expand / collapse keyframes from / to height 0 and opacity 0 |
| TBQT-BVA-01, ST-01, ST-02 | view/quote-cases | (updated, MOTION) the tip is there at 1.4 s and gone by 1.7 s, entering with fb-tb-enter and leaving with fb-tb-exit; reduced motion: just removed by 1.6 s |
| TBM-ST-01..04 | view/project-cases, card-cases, directory-cases, home-cases | DISCLOSE: a status section (toggle or summary count), a done row's details and the "…" list (toggle, Escape, press outside) open wearing fb-tb-expand and close at once while kept wearing fb-tb-collapse, then settle closed; reduced motion closes at once; (updated, SHARE R8, 2026-12-09) Home listed by a numeral or by a zone heading pressing its numeral, then × or the numeral again, redraws its sections wearing fb-tb-enter |
| TBPV-ST-02, TBD-ST-01, TBQ-BVA-04 | view | (updated, DISCLOSE) run or laid out with reduced motion, where a fold is immediate and boxes are measured at rest |
| TBBAR-BVA-01, BVA-02, DT-01, DT-02, ST-01 | view/status-bar-cases | BAR: one group "Open tasks by status" between the scope line and the counts, a segment per non-zero open status in pulse order (data-count, the legend's name, no percentage), widths proportional; a status with direct tasks is a disclosure button toggling its section with the legend, a descendants-only one a span role img; segments resize over 160 ms ease-out, none reduced |
| TBQ-BVA-01, TBH-EP-01 | view/card-cases, home-cases | (updated, BAR) a Project page is no longer asserted bar-free; Home keeps no bar (TBH-EP-01, TBQ-EP-02) |

Not covered (lab video evidence): frame-driven row motion (a card's move + recolor, entering, the leaving clone), a new
segment growing in, the exact 100 ms exit in the scripted rows, the tip shown below the pointer near the board's top, and the
peek's top crop beyond its height ratio — none has a layout in the scripted page or the static rendered snapshot.

## SHARE: the pulse numeral is the one list trigger (the owner, 2026-12-06; zones call it, 2026-12-09)

A numeral lists its status's open tasks across Projects in the `filter` section. A zone (Needs you, Running, Blocked) has
no listing of its own (the 2026-12-06 { zone } listing is removed): its heading, body, a row's plain area and its peek call
the click of its numeral (`SHARE.presses`: Needs you → Awaiting review, Running → In progress, Blocked → Blocked), and its
heading wears that numeral's state (`data-fishball-group` {status}, aria-pressed, aria-disabled). A row's own controls (title,
Project path, Approve) keep their own action. Oracle values in view/constants.mjs `SHARE`; all rows in view/home-cases,
table cases run every input of their partition (system/cases.mjs `inputs`), each input labelled in its failure. Every at-rest
and listed check also asserts that every group hook drawn is {status}, never {zone} (item 5).

| id | technique | case |
|---|---|---|
| TBH-SHARE-BVA-01 | BVA 0–4 rows | R1 / R2 at rest: a 0-row zone is not shown; every shown zone's heading is one native button (expand-zone) reading its title, aria-pressed false, no aria-expanded, wearing exactly its numeral's state, at 1 and 2 rows too; numerals aria-pressed false, aria-disabled true at 0 |
| TBH-SHARE-BVA-02 | BVA 1–4 rows × zone | (rewritten, 2026-12-09) a click on the zone's heading presses its numeral: that status alone in the filter section (status title, every task, count, no peek, × at the heading's end, that numeral alone pressed, no zone); × or the numeral again restores the zones as at rest |
| TBH-SHARE-DT-01 | DT target × listed × 1–4 rows | (updated) R5: unlisted plain parts (background, a row's plain area, peek row, its title) press the zone's numeral and list its status; a row's title / path / Approve act for themselves and never list; on the status a zone listed, the background changes nothing and row controls still act |
| TBH-SHARE-DT-02 | DT zone × part | (rewritten, 2026-12-09; was "numeral vs heading") on a fixture whose zone rows differ from the statuses' tasks, a click on each zone part (heading, background, row's plain area, peek row, its title) gives exactly the outcome of pressing its numeral (listed section, numerals' and heading's state and text, rows in order, Approve, fb-tb-enter) and × the same zones at rest; the listed tasks are not the zone's rows |
| TBH-SHARE-DT-04 | DT zone status × trigger (numeral, zone heading, zone background) × count (1, many, 0 after listing) × release (numeral, listed heading, ×) | (rewritten) listed, the heading is pressed, not aria-disabled, {status}, and the numeral carries the same attributes, at 0 too; any release → zones at rest, each zone heading as its numeral; triggered again, a status with tasks lists again, a 0 one does nothing (a zone left without rows is not shown) |
| TBH-SHARE-DT-05 | DT zone × its numeral's count (0 with rows, 1, more) × part (heading, background, row's plain area) | (new) Needs you holding only a question, a blocked task or an in_progress session waiting for the owner: Awaiting review 0, the heading aria-disabled, a click does nothing; with 1 or more tasks a click lists every task of the status (some in another zone or none) |
| TBH-SHARE-ST-01 | ST | (updated) numeral or zone heading → its status listed; → the numeral / × / the listed heading → zones; → another numeral lists it; a 0 numeral changes nothing at rest or listed; a row's Project → Home shows the zones |
| TBH-SHARE-ST-02 | ST | R2 / R3: a listed status emptied by a frame shows the Empty line and count 0, its numeral pressed and not disabled; numeral, × or heading releases it |
| TBH-SHARE-ST-03 | ST | (updated) R6 focus: a numeral keeps it (also releasing what a zone heading listed); a listed status's heading moves it to its numeral, also when a zone listed it; × moves it to Home's h2 on both paths |
| TBH-SHARE-ST-04 | ST, bubbling clicks | (updated) a zone's heading, background, peek row or row's plain area presses its numeral exactly once; the numeral, the listed heading or × releases it; a numeral lists and releases; a 0 numeral does nothing |
| TBH-SHARE-ST-05 | ST, frames | (new) Needs you holding a question only (heading aria-disabled, click inert) → an awaiting_review task arrives (enabled, a click lists it) → it leaves while listed (Empty, the 0 numeral still pressed) → the listed heading releases → aria-disabled and inert again |
| TBH-SHARE-EP-01 | EP en / zh | R9: titles, the numerals' "<status> (<n>)" labels and the × "Back" / "返回" unchanged, listed by every numeral and every zone heading (reading the status's title) |
| TBH-SHARE-EP-03 | EP at rest | every numeral carries {status}; every zone heading its numeral's {status} (never {zone}) and exactly its numeral's attributes; aria-disabled true only for a 0 numeral, which stays focusable (no disabled attribute, no negative tabIndex) |
| TBH-SHARE-EP-02, DT-03, TBM-ST-04 | rendered / ST | (updated) R7: a numeral pressed by itself or by its zone's heading has a computed background unlike its unpressed one, not transparent; R8: listed and released sections wear fb-tb-enter on both paths; reduced motion runs no animation |

R6 runs with view/page.mjs `dom`: every drawn node gets a page element at each commit (kept by its render slot, removed
when no longer drawn), the document answers activeElement, and a click first focuses the pressed button as Chromium does.
The rendered Chromium rows are static snapshots without the client's script, so focus moves cannot run there. The listed status's heading is read hook-free (the section's one heading button), since R1
names no hook for it. Not covered (unspecified, the lead 2026-12-09): where focus lands after a zone's own heading is pressed
(the heading leaves with the zones); the listed section's rows' plain area; a Running row whose task is not in_progress
(whether Running can hold rows while In progress is 0); Blocked cannot (its rows are blocked tasks).

## Procedure steps as task-like units (the owner, m06828–m06870; procedure design §0)

Each step is an internal task: its status (todo, in_progress, blocked, awaiting_review, done, skipped; later stages pending)
follows the task rules with its own sessions, the task's status is derived (blocked > awaiting_review > todo > in_progress),
each due step wakes Fishball as its own entry, and a stage advances in the same commit once every step is done or skipped.
Oracle in system/constants/parallel.mjs and procedures.mjs (`status`, `reviewKind`, `decision`, `copy`),
view/constants.mjs `PROCEDURE_COPY`. Superseded and deleted: the step gate (next_step), step_review, a hook on the gate,
a review beside an unstaffed step and the parallel-stage gate rows (TBPF-ST-02, DT-04, ST-13, R3-P2-step-review). The owner's
correction (2026-12-06): a todo step of a started task wakes under the ordinary persistent rule, with no wake limit and no
host block (`unstaffed` is gone). FIX-WAKELOOP (2026-12-20): a wake answered by a completed manager turn that changed
nothing backs off and is then blocked on an owner card (tests/wake-loop-guard.test.mjs), so these rows hold while the task is handled.

| id | file | case |
|---|---|---|
| TBPS-DT-01 | procedure-parallel | rows (a)–(h) at one settled stop: each task's derived status (A running + B todo → todo; A waiting + B todo → blocked; A in review + B todo → awaiting_review); one merged wake counting entries; each due step its own entry (its status, own idle sessions, the instruction for its status, no sibling line) |
| TBPS-ST-01 | procedure-parallel | (a) A done, B unstaffed: B wakes at each stop, as soon as Fishball is idle after it (new key, no fixed wait); B attached idle wakes with the unattended instruction; B running ends it |
| TBPS-ST-02 | procedure-parallel | (e) A idle, B unstaffed wake as two entries; A starts running during the next turn: the wake when idle after it carries B only |
| TBPS-ST-03 | procedure-parallel | (k) the owner's Stop holds every step's wake; after Resume one wake carries the three due steps |
| TBPS-ST-04 | procedure-parallel | (i) done / skip in either order: the stage holds after the first (the other todo), advances (Z todo) only after both |
| TBPS-BVA-01 | procedure-parallel-gap | scheduler seam (no gap: the old SCHEDULE.wakeGapMs is gone): a stop 1 ms or 29 999 ms after B's wake wakes at once; one wake per stop; a 4th stop wakes B again (never blocked); B attached idle → its in_progress options; running → none |
| TBPS-DT-02 | procedure-steps | derived status: blocked + in_progress → blocked; blocked + awaiting_review → blocked; awaiting_review + todo / in_progress → awaiting_review; todo + in_progress / done → todo; in_progress + done → in_progress; done + skipped → the next stage todo in the same commit; the task's blockedReason is the blocked step's |
| TBPS-DT-03 | procedure-steps | step block: from todo STATUS_TRANSITION_NOT_ALLOWED, nothing written; from in_progress the step and task blocked; its resolved time hook keeps it blocked and wakes it with the blocked instruction; only its session running returns step and task to in_progress |
| TBPS-ST-06 | procedure-steps | a started task's unstaffed step wakes at each of 4 consecutive settled stops, each as soon as Fishball is idle (new key, its own entry), never blocked by the host; attach staffs it; a procedure task blocked on a pending hook stays quiet |
| TBPS-ST-07 | procedure-steps | decisions by review id: Approve of A's step review ends A only (B keeps its review, the stage holds); a repeated and a stale Approve are refused with no change; Approve of B advances; the last done with a review files kind final, whose Approve makes the task done |
| TBPS-V-01 | view/procedure-card-cases | the card's "Stage n/N" and "Stage n/N · staffing" (todo only), each step row's status chip, a step review's "Review stage n/N: <step>", the final review's "Accept" |
| TBPF-EP-01, ST-01, ST-03, DT-02, ST-05, ST-07, DT-03, ST-08, ST-09, ST-14 | procedure-flow | (updated, §0) attach starts a todo step; done is done at once with its workers (never awaiting_review) and the next stage todo; final review kind final; every manual status but dropped PROCEDURE_INCOMPLETE (allowed [dropped]); skip / redo to todo; a step review (kind step) makes the task awaiting_review and its Approve records decision approved; Send back returns the step and task to todo; Drop returns the current unfinished steps to todo |
| TBW-ST-01, TBPR-EP-02, TBPR-DT-02, TBH-DT-01, R3-P2-filter | wake-delivery, procedure-library, view/home-cases | (updated, §0) a todo step's own entry; first stage todo; step wake views ignored in an unchanged-procedure check; a step review under Needs you and the Awaiting review filter |

### Regressions of the hostile review (2026-12-06, relayed by the lead; TBPS-R-*)

| id | file | case |
|---|---|---|
| TBPS-R-01 | fresh-install | P1-A: a staging board in fishball_task_scopes_v3_1 (old step state, next_step / step_review) is deleted on first start; the board starts empty in v3_2; a restart wipes nothing (TBV3-UP-ST-01's domain lists updated) |
| TBPS-R-02 | procedure-regressions | P1-B: Approve / Send back of A's step review → the next notice is one wake carrying the decision and B's todo entry; B keeps waking |
| TBPS-R-03 | procedure-regressions | Reopen of a dropped never-attached procedure task: the instruction is delivered and repeated after a stop; its steps never wake on their own |
| TBPS-R-04 | procedure-regressions | re-attaching a step's session is a no-op (workers once); after Send back with B blocked, re-attaching A's session starts A |
| TBPS-R-05 | procedure-regressions | {procedure, watching, watch} on a never-attached todo task: PROCEDURE_INCOMPLETE, nothing written |
| TBPS-R-06 | procedure-regressions | a step block follows the task rule: a todo step is STATUS_TRANSITION_NOT_ALLOWED; over a pending question it replaces it (one current question, the old card gone); over a waiting session it is accepted and the step stays blocked / waiting_for_owner with the new block |
| TBPS-R-07 | procedure-regressions | sessions_list throws / answers ok false: the attached session reads unknown, no wake, binding kept; a good read restores idle |
| TBPS-R-08 | procedure-regressions | one sidebar line "<Status>: <title> · <step>" per step entering blocked / awaiting_review, none for the derived task change |
| TBPS-R-09 | procedure-regressions | the heading counts tasks: two due steps of one task read "1 task needs you" (TBPS-DT-01, ST-02, ST-03 updated) |
| TBPS-R-10 | view/review-wording-cases | Accept / 接受 for a final review (plain tasks too), Approve / 批准 with "Review stage n/N: <step>" for a step review: card, Home Needs you (AP.label updated); the waiting panel's wording is review-cards' RC-T1-* since 2026-12-11 |
| TBPS-R-11 | dsh-fishball/packages/core/ui/tests/step-review-waiting-row | the step review card in the deck's front reads "复核第 n/N 阶段：<step>…" and offers 批准 (item C: Chinese only) |

## Procedure auto-judge (the lead's requirements of 2026-12-07; J §n is their section)

The owner's decision Q16 ("去掉，只做步骤判断"): a return no longer appends notes (TBU-UC-01, EP-02..04, DT-01, ST-01 and
R3-P2-updater deleted with their constants and the `patch` helper). Oracle values in system/constants/judge.mjs `JUDGE`
(test data `JUDGE_FIXTURE`) and view/constants.mjs `AUTO_JUDGE`; the scripted judge (system/ext.mjs `judge*`) records each
call's tools, user blocks, output cap and reasoning effort, and answers fake-llm scripts with raw tail chunks, a finish
override or a hold. Wake entries derive the step line's suffixes (run, auto-judge, redo note, step judge) from the step
view (system/procedures.mjs `assertStepEntry`).

| id | file | technique | case |
|---|---|---|---|
| TBPR-BVA-03 | procedure-library | BVA, EP | autoJudge omitted / '' / blank → '', padded → trimmed, 1000 emoji / CJK kept; 1001, number, null, object → invalid-input `stages[1].steps[1].autoJudge`, nothing written |
| TBPR-UC-04 | procedure-library | UC | update, owner route, inline add (`tasks[0].procedure.…`), inline update, revise accept and refuse it; a task copy keeps it through a library edit |
| TBPF-BVA-02 | procedure-flow | BVA, EP | redo note 1000 / padded / '' (drops) / again / omitted (drops), run +1 each; 1001, number, null, object → field note; a note on done / skip / block / revise → field note; nothing written |
| TBPF-ST-15 | procedure-flow | ST | run absent or 1 at first; redo +1; a rewound later step reopens with run +1 and without its old note; attach and block keep the run |
| TBPF-ST-16 | procedure-flow | ST | the rewind fix: redo clears approved on the target and on steps reset to pending; Send back keeps the run; a fresh step review and Approve are needed again |
| TBJ-UC-01 | step-judge | UC | the request: fixed system text, one user text block {task, step, targets, report} with < / ｜ escaped, targets = the step and every earlier-stage step in stage order, one step_transition schema |
| TBJ-DT-01 | step-judge | DT a, b | model off, no / blank autoJudge, a plain task, a blocked step, a step in review, a complete procedure: no request, no judge line |
| TBJ-DT-02 | step-judge | DT c, d | stopped / truncated / empty / blank / not current: no request, one skip line with its word |
| TBJ-EP-01 | step-judge | EP, BVA | accepted: the call alone, beside text, beside reasoning; note 1 and 1000 code points → handoff {unsure, note} and one step-judge line |
| TBJ-EP-02, EP-03 | step-judge | EP | invalid-output: reply shapes (text only, two calls, wrong name, bad JSON, max-tokens, finish stop, unknown chunk) and arguments (extra key, verdict, redoStepId rules, note bounds and type) |
| TBJ-EP-04 | step-judge | EP | model-failed, rate-limited (RATE_LIMIT / 429), input-budget with no stream; a 20 KB report fits whole |
| TBJ-BVA-01 | step-judge | BVA | input bytes exactly 32768 → sent; 32769 → no stream, input-budget |
| TBJ-ST-01 | step-judge | ST | done applied: stopped then released, the next stage todo and woken, the judged step not named; the last step completes the procedure and Fishball is woken to file the review |
| TBJ-DT-03 | step-judge | DT | done on an owner-review step → handoff (removed by a later status change); redo applied to an earlier step (run 2, note, sessions closed, wake suffixes) or to itself; redo beside a step review → handoff |
| TBJ-DT-04 | step-judge | DT | fences at apply: the step skipped meanwhile / binding detached → stale, current work refused → not-current, an unrelated add → applied |
| TBJ-BVA-02 | step-judge | BVA, ST | a request that never answers holds the wake through a settled stop, is handed off {unsure, timeout} by the ≈30 s deadline, then wakes with " · step judge: unsure \"timeout\"" |
| TBJ-ST-02 | step-judge | UC | a judged return still records lastReport and a held notice; no note change, no patch |
| TBJ-V-01 | view/cases | EP en / zh | the one-sentence privacy note; the old disclosure gone |
| TBJ-V-02..04 | view/procedure-judge-cases | EP, ST | the editor's Auto-judge disclosure (after Instruction, open with text, field, labels, code-point counter), Save's round trip and typed text, a refusal's aria-invalid |
| TBJ-V-05 | view/procedure-judge-cases | ST en / zh | the task flow's judge button: shown only with autoJudge, toggles its text and aria-expanded |

Not covered: model-unavailable (no harness way to make the owner's route unavailable without the settings route refusing
it), old stored steps without autoJudge (no seeding of a v3_2 board with old steps), and a restart while a judge runs.

### Review findings of the step judge (the lead, 2026-12-07; failing-first rows, tagged R1–R6, P2a–P2c)

The fake core answers an aborted current-work check false, as core's interception does, and can hold that check
(`coreCurrentWorkHold`); a turn-finished carries the turn's own `turnFinal.message` and can be re-offered to the
interceptor alone (`observe: false`); a scripted redoStepId `{target: name}` becomes that target's request key.

| id | file | finding | case |
|---|---|---|---|
| TBJ-UC-01 (updated) | step-judge | R1, R3 | the user JSON is exactly {instruction, autoJudge, run, report, targets}, targets {id S1…, name}, no task / real step id / stage / review; the enum is the keys; report is turnFinal.message's text, not an older finalMessage |
| TBJ-DT-02 (updated) | step-judge | R1 | turnFinal.reason max-tokens → not-completed; no message this turn → empty-report (an older finalMessage ignored); this turn's message truncated → truncated |
| TBJ-EP-03 (updated) | step-judge | R3 | a real step id as redoStepId (earlier, sibling) and a key outside the targets are invalid-output |
| TBJ-DT-03 (updated) | step-judge | R3, P2b | a redo by request key applies to the mapped real step; a redo handed off beside a step review keeps redoStepId (real) |
| TBJ-ST-01 (updated) | step-judge | R2 | the single-stage completion by the model is gone (now TBJ-DT-05) |
| TBJ-DT-05 | step-judge | R2, P2b | a last-stage step (single-stage too) and an owner-review step are never transitioned: done / redo → handoff with the real redo target, nothing applied; the wake line ends " · step judge: redo … (redo <id>)" |
| TBJ-DT-06 | step-judge | R3 | the model turned off during the current-work check → no request; during the call → nothing applied, no handoff, skip "off" |
| TBJ-DT-07 | step-judge | R4 | a done decided while the owner's Drop closes the task → dropped, the step not done, skip "stale"; a handoff keeps task.version (Drop with the earlier version succeeds) |
| TBJ-BVA-02 (renamed) | step-judge | R5 | the deadline's handoff {unsure, timeout}, its one line and the wake survive the aborted signal |
| TBJ-ST-03 | step-judge | R6 | a return re-offered to the interceptor alone holds the step at most 30 s (the judge deadline) and the held stop then wakes by itself; a recorded return re-offered holds nothing |
| TBJ-ST-04 | step-judge | P2a | a due parallel sibling wakes while one step is judged; a first round ending late does not release the second round's hold |
| TBPS-R-12 | fresh-install | P2c | a stored board without autoJudge / run reads '' and run 1 on opened steps; a rewound step that ran reopens with run 2 |

### Review round 2 of the step judge (2026-12-07; failing-first rows from the reviewer's probes RR2-A…E, H)

| id | file | finding | case |
|---|---|---|---|
| TBJ-RR2-01 | step-judge-rr2 | P1 | a redo to an approved owner-review step, or rewinding past one, → handoff {redo, real target}; the approval stands |
| TBJ-RR2-02 | step-judge-rr2 | P2-2 | two parallel steps judged done at once → both done; a done while Fishball staffs the sibling → applied; a redo refused because a sibling entered review meanwhile → tried again, handed off; no skip line |
| TBJ-RR2-03 | step-judge-rr2 | P2-3 | while the judge's post-call current-turn check is held, the owner's Drop answers at once; the late done → stale |
| TBJ-RR2-04 | step-judge-rr2 | P3-4 | a handoff, then a skipped (truncated) round → the old handoff is gone |
| TBJ-RR2-05 | step-judge-rr2 | P3-5 | a done in flight while Fishball redoes and re-staffs, or the model is turned off → no step-judge line, only skip stale / off |
| TBJ-RR2-06 | step-judge-commit | TBJ-BVA-02 flake (R1) | every board state a change listener sees with the step's handoff (unsure invalid-output; done of an owner-review step; done of a last-stage step) carries its step-judge line (one commit) |
| TBJ-RR2-07 | step-judge-commit | TBJ-BVA-02 flake (R2) | every board state a change listener sees with the verdict applied (done; redo of itself → todo) carries its step-judge line (one commit). Not covered: a failing handoff write (R3; it latches the board until a restart, no harness hook) |

## Wake prompt optimization (the lead's requirements of 2026-12-08; design docs/design/wake-prompt-optimization §8.2–§8.6)

The board wake is fishball-shared's wake notice. The old fixed per-status instruction sentences (C §5's verbatim
entry texts, the procedure steps' instructions, the reopen wake's "You may also mark it dropped.") are gone, so the rows
that used them as markers now tell an entry by its head's status (`WAKE_ENTRY.has`), unattended in_progress work by having
no session line and offering taskboard_attach (`WAKE_ENTRY.unattended`), attached work by its session line, and a step
entry by its head, session, step and "Why:" lines and the tools its options name (`PARALLEL.optionTools`). The heading
oracle now ends "…need(s) you;" (the headline goes on with the streak); the entry head is matched up to its status.

| id | file | technique | case |
|---|---|---|---|
| TBWN-UC-01 | wake-notice | UC | one stop, two in_progress tasks (no session / idle session), one notice grouped (the owner's mixed presentation, 2026-12-15): one heading "Task board: 2 tasks need your follow-up.", Why now, Clears when (follow-up after completed turns, less often after one that ends without acting (FIX-WAKELOOP), no 30 s wording), quiet exit (blocked; ending the turn changes nothing), once each; no numbered entries; each entry: head, age in status (5m), no count on a first wake, "unprocessed for 0s", Why, lettered options with every allowed move, taskboard_attach / the idle session |
| TBWN-DT-01 | wake-notice | DT | one task alone keeps its unchanged notice (no tally): unlocked blocked task: options = the table's blocked targets, never watching; fired watch: the fire is its one sentence, then its follow-up entry names the watch, its moves and taskboard_attach |
| TBWN-EP-01 | wake-notice | EP | a hostile title is JSON-quoted and never starts a line |
| TBWN-ST-01 | wake-notice | ST | streak {since, count} per admitted wake: 1, 2 (alone: no tally shown), (restart) 3 with since kept; grouped with a second task: "woken 3×; unprocessed for 1m" beside its own first (no count, 0s); no longer due → removed; due again → 1 |
| TB-OWNER-DELIVERY-01 | owner-action-delivery | ST | (updated) the owner instruction's second wake (its first repeat) carries "repeat 1" |
| TBPF-ST-03 | procedure-flow | UC | (updated) the completed procedure's wake entry has a Why line and an option filing the review (awaiting_review), no fixed sentence |
| TBO-BVA-13 / TBO-ST-12 (assertOneReopenWake) | owner-reopen, owner-action-delivery | EP | (updated) the reopen entry's options name taskboard_attach, watching and dropped, never awaiting_review |

## The restart board refusal (the lead's requirements of 2026-12-22, R2–R4)

After a restart main's conversation kept saying "The task board belongs to Fishball.": main's id is known only after the
board's main setup, and no later frame named it. The board now follows `manager.onSessionChange`. The real restart is
fishball-core's restart-board-frame-system.

| id | file | technique | case |
|---|---|---|---|
| RBR-ST-01 | main-session-change | ST | main's id absent → known, known → absent → another: after each change the page topic and the fallback event stream both get a fresh frame naming it (both ids of the topic's frame); no board write |
| RBR-ST-02 | main-session-change | ST | core gone, row disposed, core replaced: the old core keeps no listener and its later change reaches no reader; the replacement's does |
| RBR-EP-01 | main-session-change | EP | a core without the member: bound once, no warning, frames name main |
| RBR-V-ST-01 | view/feed-cases | ST | one tab and header entry, never remounted, over frames naming no main / main / another main: main (before core names it, across a clear), the session a clear makes main, another session: the board and one header button, else only the refusal note |

## Main-session appearance (the lead's requirements of 2026-12-21; design docs/design/main-session-appearance)

The board's theme colour is the one fishball-page publishes on `<html>` as `--fishball-theme` (the main session's accent).
The root's CSS binds `--fb-tb-theme: var(--fishball-theme)`; hover rules overlay `color-mix(in srgb, var(--fb-tb-theme,
#EC0A6E) 30%, …)` on the button's own background. Retired: the theme from the Default Project's drawing colour (root
`data-fishball-theme` and inline `--fb-tb-theme`) and the DeepSeek accent rule `[data-fishball-page-brand="deepseek"]`.
Rendered rows publish the theme inline on `<html>` in Chromium ([view/theme-readers.mjs](<view/theme-readers.mjs>) `publishTheme`).

| id | file | technique | case |
|---|---|---|---|
| MT-CSS-01 | main-theme | EP | the root's own rule declares `--fb-tb-theme: var(--fishball-theme)`, the only declaration of it |
| MT-CSS-02 | main-theme | EP | every use of the theme is the 30% color-mix with the #EC0A6E fallback, in :hover rules declaring no content/border/outline/box-shadow and no pseudo-element; the Project page avatar's hover mixes it into its background |
| MT-CSS-03 | main-theme | EP | every `--fb-tb-accent` is #EC0A6E; no page-brand / theme-attribute / DeepSeek rule in the sheets |
| MT-ROOT-DT-01 | main-theme | DT | Default drawn mint / drawn without colour / undrawn, main and a Project session: no root theme attribute or inline theme/accent property |
| MT-AVATAR-ST-01 (updated, D3) | main-theme | EP, BVA, ST | the same sequence on the header avatar, a coloured seat (Alpha violet) and a plain one (Kid): its hovered background-color is the theme mixed 30% into its resting background; no background-image at rest or on hover |
| MT-REST-EP-01 | main-theme | EP | a published theme (and the retired deepseek page brand) recolours nothing at rest on Home or a Project page; `--fb-tb-accent` stays #EC0A6E |
| MT-WAIT-ST-01 | main-theme | ST | light/dark: the page there without a look → the avatars hover with DSH's neutral grey, never magenta; the look published → its colour |
| MM-MAIN-ST-01 | main-theme | ST | light/dark × header (26px) / way back (14px): no page → the fish; waiting → an empty seat; three looks in turn → exactly the published tile of that mode; the page gone → the fish; one box throughout, no request |
| MM-PROJECT-EP-01 | main-theme | EP | light/dark × a coloured and a plain Project's own board: its icon in the header's seat, unchanged by main's look, never the fish |
| TBUI-ICON-THEME-DT-01 (rewritten) | tbui-project-icon | DT, ST | was the Default colour seed on the root; now no root theme attribute or inline property for any Default colour, live frames included |
| TBUI-ICON-HOVER-CSS-01 / -04 (rewritten, D3) | tbui-project-icon | EP | the generated sheets: `.fb-tb-project-avatar` :hover rules carry no background-image or gradient; the plain avatar mixes `color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%, <its resting background>)`, the coloured seat (`[data-fishball-icon-color]`) mixes into `var(--fb-tb-seat-surface)`; rendered (coloured and plain seat, a published custom theme while Default is drawn mint): only the avatar's background-color changes, to that mix |

## Empty-board next steps (the lead's requirements of 2026-12-22, SUG n; design docs/design/empty-board-suggestions)

Oracle values: [suggestions/names.mjs](<suggestions/names.mjs>). The world ([suggestions/world.mjs](<suggestions/world.mjs>)) counts
every session-less model request; a scripted answer cites a source by `{{type:title}}`, filled with the id the request gave it.
[suggestions/ext.mjs](<suggestions/ext.mjs>) tells of an archive change with DSH's own workspace events, which the fake core lacks.
TBQ-EP-02 (view/card-cases) now asserts that the empty board's fish and words are gone.

| id | file | technique | case |
|---|---|---|---|
| TBNS-ST-01 | suggestions-state | ST | a fresh empty board: none, no request |
| TBNS-DT-01 | suggestions-state | DT | each open status alone keeps the board non-empty; closing it: epoch + 1, loading |
| TBNS-DT-02 | suggestions-state | DT, ST | done, dropped, a memo and an unassigned session do not count; zero → zero starts nothing |
| TBNS-BVA-01 | suggestions-state | BVA | the one request comes 3000 ms after the board emptied; reads in both languages never ask |
| TBNS-ST-02, ST-03 | suggestions-state | ST | 1 → 0 → 1 → 0 asks once, for the last round; new work ends the round, aborts the request and drops its late answer |
| TBNS-ST-04, ST-09 | suggestions-state | ST | archiving the last open Project empties the board, by route or in DSH's list, read or unread; archived content is never sent; restoring aborts |
| TBNS-EP-01 | suggestions-state | EP | the source is {kind, id, project} for a task and a Project, {kind, id} for a memo, from the record, never from the model; no `name` |
| TBNS-G-EP-01, EP-02 | suggestions-guide | EP | main's guide has the quoted next step's bullet word for word, right before the quoted task's and Project's, task sessions on and off, empty and full board; Project and task sessions do not |
| TBNS-G-UC-01 | suggestions-guide | UC | en, zh: the source line the bullet shows, filled in, is what a press quotes for a task and a memo |
| TBNS-G-UC-02 | suggestions-guide | UC | en, zh: the source lines the quoted task's bullet shows, filled in, are what quoting a task and a Project puts under the title and the name |
| TBNS-G-ST-01 | suggestions-guide | ST | in a real DSH the guide and the start of main's request stay byte-identical after a suggestion and its quote |
| TBNS-DT-03, ST-05 | suggestions-state | DT, ST | a source edited, deleted, renamed, dropped or archived after / before the answer lands is withdrawn; none left reads none |
| TBNS-DT-04, EP-02 | suggestions-state | DT | not-manager (409) for any session but main and a Project's own; a Project session reads its own Project alone; 503 without a core |
| TBNS-UC-01 | suggestions-state | UC | revision, tasks, sessions, main's log, prompt and notices untouched; the record in no other view |
| TBNS-RS-01..03 | suggestions-restart | ST | a waiting round asks once after a restart (DSH's default model while main has no Agent); one in flight reads failed; ready, failed and none are kept |
| TBNS-ST-06, ST-07 | suggestions-restart | ST | a board saved without the record, empty and open; a failing write sends no request |
| TBNS-DT-05 | suggestions-model | DT | no done task and no memo: none without a request; one memo is enough |
| TBNS-ST-08 | suggestions-model | ST | each title in its own source's language, one language named only for a source without any: latest page, else DSH's setting, else English; a switch asks nothing and changes no title |
| TBNS-EP-17 | suggestions-model | EP | en, zh page: a Chinese task, an English memo and a Chinese Project are sent in their own words; titles in both languages come back unchanged, one request |
| TBNS-UC-02, EP-03 | suggestions-model | UC, EP | the request's shape, sources and order; hostile text stays data |
| TBNS-BVA-02 | suggestions-model | BVA | exactly 4096 bytes / one more / one huge memo: whole sources only |
| TBNS-DT-06, EP-04 | suggestions-model | DT, EP | main's current route; anthropic none, unlisted or unknown failed, without a request; an error and a rate limit failed after one |
| TBNS-BVA-03 | suggestions-model | BVA | the request's own 120 s deadline (the step judge keeps 30 s): waited for past 30 s and at 118 s, an answer then is shown; at 120 s failed, aborted, never asked again, a late answer dropped (two boards wait side by side in real time) |
| TBNS-EP-05, EP-06 | suggestions-model | EP, BVA | items kept or dropped (1 / 120 / 121 code points, …); the JSON structure and its fence |
| TBNS-V-EP-01, UC-01, UC-02 | suggestions-view | EP, UC | the section's texts and place, the suggestion buttons (en, zh), the read |
| TBNS-V-DT-01, ST-01 | suggestions-view | DT, ST | on main's unfiltered Default Home with all four counts 0 and on the root of a Project session's own board, not on a page browsed there; work appearing |
| TBNS-P-UC-01 | suggestions-project | UC | a Project's round: its own and its sub-Projects' briefs, done tasks and report alone, one request after 3 s, kept over a restart |
| TBNS-P-ST-01..03 | suggestions-project | ST | work in a sub-Project ends the round; no stored record: asked only when its own page reads; one task emptying three boards: three requests, one at a time |
| TBNS-P-EP-01, EP-02 | suggestions-project | EP | nothing finished: none, never asked; archived: active, never asked |
| TBNS-P-V-UC-01, ST-01, ST-02 | suggestions-project | UC, ST | the section on a Project's own board above sub-Projects and tasks; gone while a task is open in it or below; a press quotes the words alone |
| TBNS-V-ST-02, ST-03, DT-02, EP-02 | suggestions-view | ST, DT | a press reads again, then quotes once as two plain lines, for each kind of source; not verified, refused or overtaken by work: nothing inserted |
| TBNS-V-EP-04 | suggestions-view | EP | C: the accessible name says the source and what a press does (en, zh); drawn stay source, title, icon |
| TBQ-DT-01 | view/quote-cases | DT | the sent chip: the board's user-text rule claims only the quotes the board makes and draws their words alone, the source on hover; every other quote stays DSH's |
| TBNS-V-EP-06, TBQ-EP-01 | suggestions-view, view/quote-cases | EP | bidi, zero-width, operator and tag characters and variation selectors are left out of a quoted step, task and Project, until nothing more goes; emoji, keycaps, flags, Han and Mongolian forms, Persian, Hindi, Sinhala and Bengali keep the joiners they need |
| NAME-UNSEEN-BVA-01 | project-name-unseen | BVA | a run of 20000 selectors is cleaned within 2 s, after a letter that keeps none and one that keeps one |
| NAME-UNSEEN-EP-03, DT-01, PS1-RENAME-EP-01 | project-name-unseen, ps1-owner-routes | EP, DT | a name that shows nothing is refused and says so; a name that looks like a sibling's is taken; the owner's rename leaves unseen characters out, so Khmer, Thai and Burmese names with break marks work |
| BRIEF-LINE-ST-01 | project-look-first | ST | a brief keeps the line above the owner's words; one stored before that is sent again with the old line |
| INDEX-GOAL-BVA-01 | project-look-first | BVA | main's read has each Project's goal, 120 code points whole, 121 shortened; the page's board view has none |
| NAME-UNSEEN-EP-01, EP-02, UC-01 | project-name-unseen | EP, UC | such a name is refused on create and rename, nothing written; an existing Project with one loads, is read by name, takes tasks and children |
| TBNS-V-EP-05 | suggestions-view | EP, BVA | quotes, braces, HTML, Markdown, a forged source line, line breaks in a name, 120 code points: always two lines, the step's words exactly, the board's own id last |
| TBNS-V-EP-03, BVA-01 | suggestions-view | EP, BVA | rendered: hover tint, focus ring, contrast in both themes; a 120-character title at 360 / 320 px |
| TBNS-EP-07, EP-10 | suggestions-answer | EP | R1: 128 KiB of blanks behind a fence, backticks or one character: failed, the thread held < 500 ms (in a worker the test can stop; one in a real DSH) |
| TBNS-BVA-04 | suggestions-answer | BVA | R1: a valid answer of 16384 UTF-16 units is used, one of 16385 failed (blanks, a dropped item, three-byte characters) |
| TBNS-EP-08, EP-09 | suggestions-answer | EP | R1: the same picks bare and in every fence and blank; half fences, text outside, another tag, two blocks: failed |
| TBNS-ST-10, ST-11 | suggestions-model-read | ST | R2: main's model throwing: failed, never asked; the next round is normal (mocked clock, real DSH) |
| TBNS-ST-12..14, EP-14 | suggestions-archive | ST, EP | R3: the archive unreadable: pending, hidden, no polling; Cordis' registry event continues it with one request, however many events (updated, B: each starts the wait again); no matter without a Project session |
| TBNS-DT-07 | suggestions-archive | DT | R3 (updated, B: Default no longer waits for the archive): work opened meanwhile in Default / a visible Project has ended the round once the archive is readable, in an archived Project it does not |
| TBNS-DT-08 | suggestions-archive | DT | B: archive unreadable, a round waiting / in flight / answered × work in Default / a Project without a session / its child: ended at once, aborted; closed: the next epoch, held, then one request and only the new answer |
| TBNS-DT-09 | suggestions-archive | DT | B: the same rounds × work in or under a Project with a session × it turns out shown / archived: nothing decided until the archive is readable |
| TBNS-DT-10 | suggestions-archive | DT | B: no open task anywhere empties the board without the archive; several emptyings ask once, for the last |
| TBNS-BVA-05 | suggestions-archive | BVA | B: the registry announced during a wait starts it again (at 2000 / 2999 ms, unreadable for a part); another service does not |
| TBNS-ST-15, ST-16 | suggestions-archive | ST | D: the round gone when its running record is durable (unloaded during that write; open work turned visible during the wait): nothing sent; unloading aborts a request in flight |
| TBNS-RS-04, RS-05 | suggestions-archive | ST | R3: a restart with a pending round and an unreadable archive (mocked clock, real DSH) |
| TBNS-EP-11, EP-12 | suggestions-title | EP | R4: invisible-only titles and any bidi control are dropped alone |
| TBNS-EP-13 | suggestions-title | EP | A, R4: flags, joined and toned emoji, keycaps, Persian, Indic scripts with joiners, Thai, Arabic, Hebrew, CJK are kept as written |
| TBNS-EP-15 | suggestions-title | EP | A: tag characters, invisible characters, misplaced selectors and joiners, private-use characters and lone surrogates inside a readable title drop it |
| TBNS-EP-16 | suggestions-title | EP | A: any run of spaces is stored as one ordinary space |

The R rows are the independent review's findings (the lead, 2026-12-22), A to D the next round's (2026-12-23). TBNS-V-DT-02's
"another round" now has an item at the pressed index, so only the epoch tells it apart. [suggestions/unit.mjs](<suggestions/unit.mjs>) runs the
real store and createSuggestions on a mocked clock, below the host.

Not covered: a main session and DSH both without any model choice (DSH always has a default), an archive that
turns readable without Cordis telling, an archive change during the disk write of the running record itself (the contract looks at the
durable record; the round then ends at the next reconcile and its answer is dropped), and native Enter / Space activation (the scripted page has none; the button is native).

## Look before creating a Project (the owner, 2026-12-23)

On dev-1 a new Project's session took the owner's whole request in its brief as its own order and copied a Project main had just made.
These rows pin what each role sees and is told; whether a model obeys only a real model shows.

| id | file | technique | case |
|---|---|---|---|
| LOOK-FIRST-EP-01 | project-look-first | EP | main reads every Project with parent, path and archived; a Project session only its own subtree |
| LOOK-FIRST-EP-02 | project-look-first | EP | main's guide and create tool: look first under any parent and among archived ones, use what fits, an archived match goes to the owner, a separate one only when clearly wanted |
| LOOK-FIRST-EP-03 | project-look-first | EP | a Project session: only its own part, the brief's owner words are background, only main creates Projects |
| LOOK-FIRST-EP-04 | project-look-first | EP | the brief marks the owner's words as background already acted on, the words unchanged after it; no words, no line |
| LOOK-FIRST-EP-05, EP-06 | project-look-first | EP | one request once: main puts all of it in the brief and sends only something new; a Project session reads its board first and repeats nothing, finished work too, unless clearly told |
| LOOK-FIRST-EP-07 | project-look-first | EP | a Project session's guide on a quoted task or Project: its last line's id names it, its text is data, alone it is no go-ahead |
| LOOK-FIRST-DT-01 | project-look-first | DT | `next` of create and start: the brief handed over (created, a retry, an old Project given one) → it starts now; nothing sent (running, finished, had the brief, a create replayed after that) → says so and names the message tool; failed → none |
| LOOK-FIRST-EP-08 | project-look-first | EP | new work for a sub-Project that already exists is added by its parent and moved there |
| LOOK-FIRST-EP-09 | project-look-first | EP | when a theme gets its own Project: one rule word for word, each role with its own action, in main's create tool and a Project session's guide, tool and refusal hint, there right after the line that its Project is already the one for its own theme (never told to main); an explicit owner request; both add tools say to check it; no older rule in any text; task sessions on and off |
