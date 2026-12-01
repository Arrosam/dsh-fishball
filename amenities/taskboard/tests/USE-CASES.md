# fishball-taskboard: derived cases (task scopes)

Sources: **C** = docs/plugins/fishball-taskboard.md, cited by section (§n, rules, named paragraphs; the 2026-11-29
rewrite and its later changes); **P** = docs/proposals/task-scopes/README.md, cited by its paragraph or table title;
**CUT** = docs/proposals/task-scopes/cutover.md, cited by its numbered step or table; **API** = the lead's pure-module API (2026-11-29); **RUN** = the user's running rule of 2026-11-29 (R1, R4: a session is
running when `sessions_list`'s `running` is true or `runningSubagents` is an integer > 0; missing reads 0, negative /
non-integer does not count; C §2 "Session state" since ec7914b0). Techniques:
**NR** = no review queue (the user, 2026-11-29; e72c10de, C §2/§3.1/§4/§8, and the lead's R-A..R-D of the same day).
**ST30** = the user's status decisions of 2026-11-30 (A the manual table and locks, B Reopen's required instruction, C host
moves and closed tasks never moved by sessions, D routine expiry per status), written into C §3.1, §4, §6.
**ST30 A rev.** = the user's revised manual table (2026-11-30): no manual todo → blocked; todo leaves by hand only to
dropped (todo → blocked refused STATUS_TRANSITION_NOT_ALLOWED, allowed [dropped]); the START_VIA_ATTACH hint begins
"From todo you may only set dropped."; the reopen wake's todo text ends "You may also mark it dropped."; host moves
unchanged. Setups reach blocked through attach → in_progress → blocked, and done through dropped → done or in_progress → done.
**ST31** = the user's closing rule of 2026-11-30 ("As soon as a task enters done or dropped, automatically detach ALL
its sessions, even if they are still running. Stop the ones that can be stopped before detaching. Detaching also
releases them from Fishball at the same time."), with the lead's requirements and update of the same day, written into
C §3.1: every close (Fishball's update, the owner's Drop, the start-up / target-connect sweep) runs session_stop → detach →
session_release per attached session (a session shared with another open task: detached only); outcomes released /
stopped / failed / detached; Fishball's done / dropped never locked by a waiting, running or unknown session, and under a
lock `allowed` lists only the row's closing targets; Fishball's result {ok, revision, task, sessions}; a wake:false notice
only on failed / stopped (or a refusal at commit after sessions were handled); endReason closed (Drop: dropped); the
task's version rises once; attach to a closed task TASK_CLOSED; a closed task has no sessions, so a reopened task has
none and Reopen never answers SESSIONS_STILL_RUNNING. Consequence for setups: a todo task can no longer hold a binding.
**RI** = the user's Reopen glyph choice of 2026-11-30 (design "B · Reverse loop", docs/proposals/reopen-icon/): DSH's
regular Refresh glyph mirrored horizontally at the 16 px icon size replaces the Unarchive tray on Reopen; Drop keeps the
Archive tray; view/constants.mjs `GLYPH`.
**NTW** = the user's rule of 2026-12-02 ("todo tasks should not wake Fishball"), with the lead's requirements of the same
day: a todo task never wakes Fishball, with or without a routine (edges, Fishball stops, routine timers); its view
wake.state is not-actionable unless held / expired / waiting-for-owner take precedence; only an in_progress task with no
running / waiting / unknown attached session wakes (unchanged); the owner's Reopen sends exactly one wake (the todo entry
and the instruction) past the routine's gates, debited like any wake, and none follows for that todo task; retired
unsent only if the task closes again before delivery; the todo entry text, the guide and taskboard_set_routine's
description reworded. Rows that used a todo task as "an eligible task" now use an in_progress task with no attachment
(attach, then detach; system/cases.mjs `inProgressUnattached`).
EP equivalence partitions, BVA boundary values, DT decision tables, ST state transitions, UC use cases.

## Unit: rules.js (rules.test.mjs)

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| RL-EP-01 | EP | 1 | STATUS, SESSION_STATE, TRANSITION_CODE values | API; C §2, §3.1 |
| RL-DT-01 | DT | 252 | (updated, ST31: a closing target the row lists is allowed under every lock; a lock's allowed = the row's closing targets) (updated, ST30 A rev.) transitionRefusal for every from (6) × to (6) × sessions none / idle / running / unknown / idle+running / idle+unknown / running+unknown against the ST30 table (updated: todo → dropped only, no manual todo → blocked; in_progress → blocked, awaiting_review, done, dropped; blocked → awaiting_review, done, dropped; awaiting_review → done, dropped; done → dropped; dropped → done): code, taskId/from/to, allowed (sorted), no in_progress in allowed, a hint (START_VIA_ATTACH's begins "From todo you may only set dropped."), `sessions` = the running ones for SESSIONS_STILL_RUNNING; the running lock on open tasks only (done ⇄ dropped allowed while one runs); a no-op is allowed | C §3.1 table, rules 2, 4-6, precedence, refusal shape; ST30 A |
| RL-DT-02 | DT | 42 | (updated, ST31) allowedTargets per status × mix: the row's closing targets while one runs on an open task or in_progress has an unknown (todo [dropped], others [done, dropped]), else the table's row (a closed task keeps its row) | C §3.1, precedence; API; ST30 A |
| RL-DT-03 | DT | 42 | forcedInProgress: true iff the status is open, ≠ in_progress, and one session runs (never done / dropped) | C §3.1 rule 1; ST30 C |
| RL-ST-01 | ST | 1 | (updated, ST31: in_progress → done while running allowed; → awaiting_review SESSIONS_STILL_RUNNING with allowed [done, dropped]) (updated, ST30 A rev.) todo → (manual refused; todo → blocked NOT_ALLOWED with allowed [dropped], todo → dropped allowed) → forced in_progress → running lock → awaiting_review → done ⇄ dropped (also while running); done → todo by hand refused NOT_ALLOWED; → in_progress refused; running never forces a done task | C §3.1 rules 1-5; ST30 A, C |

## Unit: routine.js (routine.test.mjs)

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| RT-EP-01 | EP | 3 | daily only + unlimited; interval only + duration (expiresAt = start + d×1000); both gates | C §6; API |
| RT-BVA-01 | BVA | 21 | each of maxWakesPerDay, minIntervalSeconds, durationSeconds at 1 and MAX_SAFE_INTEGER (accepted); 0, -1, 1.5, "1", MAX_SAFE_INTEGER+1 (invalid-input with that field) | C §2; API |
| RT-EP-02 | EP | 4 | no gate; no span; both duration and unlimited; unlimited false | C §6; API |
| RT-ST-01 | ST | 3 | edit keeps startAt and period; renew sets startAt = now, period + 1; edit to unlimited | C §6; API |
| RT-BVA-02 | BVA | 4 | edited routine with expiresAt = now - 1 s / = now (refused) / now + 1 s (accepted); the same with renew accepted | API; P "taskboard_set_routine" |
| RT-BVA-03 | BVA | 12 | localDay at 23:59:59.999 / 00:00 / UTC midnight in Auckland and UTC, and around both DST transitions (repeated 02:30, the 02:00-03:00 gap) | C §6; P "The day belongs to the owner", acceptance (2/day and 6 h) |
| RT-BVA-04 | BVA | 8 | startOfNextDay incl. the 25 h (5 Apr) and 23 h (27 Sep) days | P "The day belongs to the owner", acceptance (2/day and 6 h); API |
| RT-EP-03 | EP | 12 | usedOn: the example (2 then reset at local midnight); crossing UTC midnight inside one Auckland day does not reset; a 28 Nov wake is not 29 Nov's; UTC bucketing differs; both DST days | C §6; P "The day belongs to the owner", boundary example, acceptance (2/day and 6 h) |
| RT-BVA-05 | BVA | 14 | gateOpensAt: the P example (11:00 and 18:30 on 29 Nov → 00:30 30 Nov, also at 00:00, 00:29:59.999 and 00:30 exactly), 11:00 → 17:00 (equality), interval-only, daily-only, both gates, DST interval in actual hours, DST daily resets | C §6; P "Routines keep time", boundary example, acceptance (2/day and 6 h) |
| RT-BVA-06 | BVA | 4 | isExpired: unlimited; 1 ms before / at / after expiresAt | C §6; API |

## Unit: wake.js (wake.test.mjs)

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| WK-DT-01 | DT | 42 | (updated, NTW) isEligible per status (6) × session mix (7): only in_progress with no running and no unknown (todo never) | C §5; NTW |
| WK-EP-01 | EP | 1 | (updated, NTW: in_progress only) an imported task with hold | C §5, §8 |
| WK-EP-02 | EP | 3 | (updated, NTW: in_progress only) no routine / unlimited / not yet expired | C §5 |
| WK-BVA-01 | BVA | 2 | (updated, NTW: in_progress only) at expiresAt and 1 ms after: not eligible | C §6 |
| WK-EP-03 | EP | 1 | (updated, NTW: on in_progress) blockedReason routine_expired | API |
| WK-EP-04 | EP | 3 | wakeEntry: id, title quoted as a JSON string (a hostile title), the exact todo text (updated, NTW: "… to start it; … A todo task does not wake you again. You may also mark it dropped."); the in_progress text with an attachment; with none plus " Attach a session first if continuing." | C §5; NTW |
| WK-EP-05 | EP, BVA | 12 | NTW: a todo task × routine none / unlimited / expiring × sessions none / idle × now before / at the expiry: never eligible; contrast in_progress in the same cell eligible unless expired | NTW |
| WK-EP-06 | EP | 1 | NTW: wake.js's exported WAKE_TEXT[todo] is the required text verbatim (and [in_progress] unchanged) | NTW |

## System: the board (board.test.mjs)

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBS-EP-01 | EP | 2 | the seven tools in the manager's scope; none in another session | C §1, §3 |
| TBS-EP-02 | EP | 1 | taskboard_read members; GET board adds updater, imported; neither carries `reviews` | C §3, §4; NR |
| TBS-EP-03 | EP | 6 | add with an initial status other than todo → INITIAL_STATUS_MUST_BE_TODO, no revision; todo/none → todo at version 1 | C §2, §3 |
| TBS-UC-01 | UC | 2 | attach an idle session to a todo task: one revision, from todo to in_progress, sessionState idle, binding (targetId, epoch); target by name and omitted with one connected | C §3, §3.1 rule 3 |
| TBS-ST-01 | ST | 2 | (updated, ST30 A rev.: blocked reached by attach → blocked by hand) an active pair again: same bindingId; attach to blocked records the binding only | C §3, §3.1 rule 3 |
| TBS-EP-04 | EP | 3 | SESSION_NOT_MANAGED, TARGET_UNAVAILABLE, TARGET_AMBIGUOUS: no binding, no revision | C §3, §3.1 |
| TBS-DT-01 | DT | 5 | (updated, ST30 A rev.) START_VIA_ATTACH (allowed [dropped], hint begins "From todo you may only set dropped.") / IN_PROGRESS_VIA_RUNNING_SESSION (blocked via attach → blocked); todo → blocked and todo → done NOT_ALLOWED with allowed [dropped], nothing changed; no partial edit | C §3.1 rules 2, 5 |
| TBS-ST-02 | ST | 1 | (updated, ST31: the locked change is → awaiting_review, allowed [done, dropped]) (updated, ST30 A rev.: blocked via attach → blocked by hand) blocked + running → forced in_progress; SESSIONS_STILL_RUNNING (sessions); stopped: stays, in_progress → todo NOT_ALLOWED, → done allowed | C §3.1 rules 1, 4, 7, precedence |
| TBS-DT-02 | DT | 10 | running × runningSubagents → attach's sessionState and taskboard_read's state: false × 1, 2 → running; false × 0, missing, -1, 0.5, "1" → idle; true × 0, 3, missing → running | RUN (the user, 2026-11-29, R1/R4 d); C §2 Session state |
| TBS-ST-07 | ST | 4 | (updated, ST31: a todo task holds no binding) attaching a session running by subagents only (running false, runningSubagents 1) to a todo task: in_progress, state running, every manual change but closing SESSIONS_STILL_RUNNING (sessions, allowed [done, dropped]), subagents 0 → idle, may leave; root ended with runningSubagents 2 holds in_progress (→ awaiting_review refused); contrast false × 0 / missing on an attached in_progress task: idle, no lock, allowed = the row, → awaiting_review allowed | RUN (R4 a, b); C §2, §3.1 rules 1, 4, precedence |
| TBS-ST-03 | ST | 1 | target failed → unknown; SESSION_STATE_UNKNOWN; no auto-switch; detach, then leave | C §2, §3.1 rule 4, §5 |
| TBS-ST-04 | ST | 1 | detach closes, status kept; again closed: false | C §3, rule 7 |
| TBS-ST-05 | ST | 1 | a session no longer listed → binding released, status kept | C §2 |
| TBS-UC-02 | UC | 1 | one session on two todo tasks: both in_progress, shown under both, shared | C §1, §3; P owner decisions "Shared sessions" |
| ~~TBS-EP-05~~ | | | withdrawn with the owner's save (Q A 2); see TBO-EP-21 | |
| TBS-EP-06 | EP | 2 | ?tz stores a valid IANA zone only; taskboard_set_routine with maxWakesPerDay 0 → invalid-input (the route half withdrawn, Q A 2) | C §4 |
| TBS-ST-06 | ST | 5 | (updated, ST31: a close may write more than one revision; the task's version rises once) Fishball's in_progress → done / awaiting_review / blocked / dropped (sessions stopped) applies at once, no `review` on the task and no `reviews` in the read or the board; a POST to the withdrawn review route is no decision and changes nothing | NR; C §2, §3.1 |
| TBS-ST-08 | ST | 5 | (updated, ST31: version + 1, not exactly one revision) (updated, ST30 A) Fishball moves awaiting_review → done / dropped at once; → todo / blocked refused STATUS_TRANSITION_NOT_ALLOWED with allowed [done, dropped], nothing changed; → in_progress refused IN_PROGRESS_VIA_RUNNING_SESSION (the owner's save withdrawn, Q A 2) | NR (R-B); C §3.1 table, precedence; ST30 A |
| TBS-EP-07 | EP | 7 | without core: no tools; GET board, POST settings, GET models, POST drop, POST reopen → 503 board-unavailable; zero model calls (inert.test.mjs) | C §1, §4; Q E 1, F |

## System: waking Fishball (wake-delivery.test.mjs)

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBW-UC-01 | UC | 2 | (updated, NTW) edges while idle: the in_progress task with no attachment woken with one entry and its fixed text, no wake naming the todo task created beside it; two in_progress tasks at one stop share one notice | C §5; NTW |
| TBW-ST-01 | ST | 2 | (updated, NTW: an in_progress task with no attachment) uncapped: a wake at each of two owner turns; notice-run turns wake once per distinct stop, no key twice | C §5; P "No frequency", "Deduplicate a stop" |
| TBW-ST-02 | ST | 2 | (updated, NTW: owner stop on an in_progress task) owner Stop latches paused, nothing delivered; the owner's next message clears it; Resume clears it | C §5, §4 |
| TBW-EP-01 | EP | 2 | (updated, NTW: an in_progress task with no attachment) (updated, R6 2026-11-30: core has no ui.asks) no ui.asks, and an older core's ui.asks listing an open card: a stop wakes the task once either way | C §5; R6 |
| TBW-EP-02 | EP | 2 | unknown never wakes or switches; running never wakes | C §5 |
| TBW-EP-03 | EP | 4 | (updated, ST30 A rev.: blocked via attach → blocked by hand) blocked, awaiting_review, done, dropped never wake | C §5 |
| TBW-EP-05 | EP | 4 | an attached in_progress task at a Fishball stop: running false × runningSubagents 1 and true × 1 → no wake; false × 0 and false × missing → one wake with the in_progress text (attached) | RUN (R4 c and contrast); C §2, §5 |
| TBW-ST-04 | ST | 1 | (updated, ST31: an attached in_progress task; a todo task holds no binding) a task whose session runs by subagents only is not woken at a stop; runningSubagents 0 → idle → the next stop wakes it | RUN (R4 c); C §5; ST30 A |
| TBW-EP-04 | EP | 1 | attached turn-finished intercepted (not delivered to Fishball), lastReport, a held notice; an unattached one keeps core's handling | C §5 |
| TBW-ST-03 | ST | 1 | (updated, ST30 D) a 1 s routine on a todo task expires: it stays todo (wake expired), exactly one expiry notice with "stays todo (routine expired; it no longer wakes you)", no wake afterwards | C §6; ST30 D |
| TBW-NT-01 | EP, ST | 1 | NTW: a todo task with no routine: no wake at its creation (edge), at 3 later manager stops or after a title edit; wake.state not-actionable in read and board | NTW |
| TBW-NT-02 | DT | 4 | NTW: a todo task × routine large daily (gates open) / 1 s interval (timer passes) / 1/day / 1 h interval: no wake at the routine set, past the timer or at 3 stops; not-actionable; today.used 0; contrast: an in_progress task with no attachment and the same routine woken ≥ 1 (open gates) or not after the routine is set (gate closed by its creation wake) | NTW; C §6 |
| TBW-NT-03 | ST | 1 | NTW: todo (not woken at a stop) → attach (in_progress) → detach → the next stop wakes it with the in_progress text only | NTW; C §3.1 rules 3, 7 |
| TBW-NT-04 | ST | 1 | NTW: a todo task added while paused (owner Stop): no wake at Resume or a later stop | NTW; C §5 |

## System: auto-update (auto-update.test.mjs)

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBU-EP-01 | EP | 1 | no model → zero LLM requests | C §7 |
| TBU-UC-01 | UC | 2 | the scripted model: one tool-less request with the bound task and the report, no unbound task; progress / noteAppend applied, status unchanged; progress 100 changes no status | C §7 |
| TBU-EP-02 | EP | 4 | a status field, an unknown task, another shape, prose: the whole answer rejected | C §7 |
| TBU-EP-03 | EP | 4 | stopped, truncated, empty, isCurrentWorkTurn false: zero requests | C §7 |
| TBU-EP-04 | EP | 1 | only bound todo/in_progress tasks in scope (awaiting_review excluded) | C §7 |

## System: the strict auto-update (auto-update-strict.test.mjs)

Source: C §7 as rewritten in 4f3bef47, with the user's words (2026-11-29): "a simple
single-turn request that only updates the task board; it must return structured output and is not allowed to do
any other operation". Only what TBU-EP-01..04 / TBU-UC-01 do not cover.

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBU-UC-02 | UC | 2 | the one request: no session, no tools, exactly one (user) message, the JSON {tasks:[{id, title, status, progress, note}], report} with the bound task's values, the same system text at a second return; an error finish is not retried (one request) and writes nothing | C §7 |
| TBU-EP-05 | EP | 9 | invalid JSON, prose around the JSON, a code fence, an extra top-level key, patch not an array, a row with title, a row with another key, an unbound taskId, a duplicate taskId: one request, nothing written, activity invalid-output | C §7 |
| TBU-BVA-01 | BVA | 9 | progress -1 / 101 / 50.5 / "50" and noteAppend blank / 401 chars rejected whole (beside a valid field); progress 0, noteAppend of exactly 400, an empty patch accepted (no status change, no invalid-output) | C §7 |
| TBU-EP-06 | EP | 2 | a valid patch in a reply that ends in tool calls, or at max-tokens: invalid-output, nothing written | C §7 |
| TBU-DT-01 | DT | 6 | while the request is held in flight, A (patched with B) leaves in_progress (blocked, dropped) or its binding is detached: nothing of A or B written, activity stale; isCurrentWorkTurn false at commit: nothing written; contrast: a B-only patch is written when an unrelated task is added or the unpatched A leaves in_progress | C §7 |
| TBU-ST-01 | ST | 1 | a return whose patch is applied delivers the same notices (wake flag, receipt) as the same return with the updater off, and no notice carries the patch | C §7 ("no message and no wake") |

The scripted model (system/ext.mjs) answers an updater request with a string (the visible text) or a fake-llm script
(tool calls, max-tokens, an error finish), optionally held in flight until the case releases it.

## System: the contract changes of 065e4eaf (review-findings.test.mjs)

Source: the lead's message of 2026-11-29 (items 1-8) and the contract parts it changed (C §2 data `stops` / `heldStop` / `outbox`, §3 `taskboard_set_routine`, §4 routine route, §6 expiry and periods).

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBR-ST-01 | ST | 1 | expiry while running: in_progress, no notice; stopped: blocked routine_expired, exactly one notice | C §6; item 1 |
| TBR-ST-02 | ST | 1 | (updated, ST30 D) clear + re-add on a todo task: a higher period; it expires and notifies again (two notices in total), the task still todo, wake expired | C §6; item 2; ST30 D |
| TBR-ST-03 | ST | 3 | a return, a closed binding, a routine change each wake an eligible uncapped task again at once | C §5; item 3 |
| TBR-ST-04 | ST | 1 | (updated, NTW: an in_progress task with no attachment) core refusing: a stop does not debit a second reservation; retries keep one dedupe key | C §2; item 4 |
| TBR-ST-05 | ST | 1 | (updated, ST31) done (the session stopped, its release refused so it stays managed) → Reopen (todo, no binding) → re-attaching the same session: in_progress, a new binding, one attachment | item 5; P "taskboard_attach"; ST30 A, B; ST31 |
| ~~TBR-EP-01~~ | | | withdrawn with the routine route (Q A 2); see TBO-EP-21 | |
| TBR-EP-02 | EP | 3 | (updated, NTW: the woken tasks are in_progress with no attachment) set_routine today {date, used, limit} and nextAt; wake.reason daily-limit / min-interval / = state | C §3; item 7; C §6 (usage never refunded) |

TBR-EP-03 (the read view's reviews) and TBR-EP-04 (a reject's `to`) were withdrawn with the review queue (NR); see TBS-ST-06 / TBS-ST-08.

## System: cutover (cutover.test.mjs)

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBC-UC-01 | UC | 3 | precondition (the old package wrote both rows); the manager's row imported by id with statuses, progress, memo, receipt; imported in_progress with zero attachments; a pending old review (a filed done) applied: done, progress kept, one `review` entry "pending review applied: status … → done", held, no review shown | C §8; CUT steps 1-4; NR (R-C) |
| TBC-EP-01 | EP | 1 | one source: the global board not appended; the sibling's private board never read; the sibling has no tool | C §8; CUT source table, step 2 |
| TBC-ST-01 | ST | 2 | every imported task held (no wake at import or a stop, zero model calls); Enable imported tasks clears every hold, starts nothing | C §8; CUT step 3, acceptance |
| TBC-EP-02 | EP | 1 | neither old domain changed | C §8 |
| TBC-ST-02 | ST | 1 | a restart imports nothing again | C §8 |
| TBC-EP-03 | EP | 1 | no manager row: the global v1 board imported (ids, memo), held, untouched | C §8; CUT step 2 |
| TBC-UC-02 | UC | 3 | a legacy v2 envelope's pending reviews: done at 100 applied ("status in_progress → done", "progress 30 → 100"), held; an unknown status and progress 150 ignored ("kept"); a task without one gets no entry; no review shown | C §8; NR (R-C) |
| TBC-ST-03 | ST | 1 | a board this package stored, given the old open `reviews` list, is settled at the next start: the one suggesting done at 100 applied (one entry), the one without a suggestion "kept", the list gone from the view and the stored value | C §8; NR (R-D) |

## View: the header corner (view.test.mjs)

Source: **U** = the user's requirements of 2026-11-29 relayed by the lead (U1–U7); C §4 (the gear, the way
back "in that same corner at the same size"). Hooks and copy: [view/constants.mjs](<view/constants.mjs>). Test readings
(not stated by the source): "a few px" of U3 is ±4 CSS px; "top at the header row" means the control's top is within
±4 px of the header row's top (the nearest ancestor holding the screen's h2) and not below the heading; a "back
control" (U2 "the only back control") is `[data-fishball-action=back]` or any button whose label or text contains the
word "back".

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBV-UC-01 | UC | 1 | the board screen has exactly one `[data-fishball-action=settings]` `<button>` in the header row (not in the summary): aria-label "Task board settings", an svg, no visible text, tooltip "Task board settings" on hover | U1; C §4 |
| TBV-EP-01 | EP | 2 | no button with text or aria-label "Settings" / "Turn-end judge" on the board screen | U1 |
| TBV-EP-02 | EP | 1 | the summary bar's next element is the list (`ul`/`ol`) holding the task rows: nothing in between | U1 |
| TBV-ST-01 | ST | 1 | board → gear → `[data-fishball-settings]`; one back control, icon-only `[data-fishball-action=back]` "Back to task board" (svg, no text, tooltip) → board (view mode, summary, gear) | U2; C §4 |
| TBV-EP-03 | EP | 1 | settings holds `[data-fishball-updater-model]`; no `[data-fishball-review]`; no text "Turn-end judge" | U6; C §4 |
| ~~TBV-UC-02~~, ~~TBV-ST-02~~ | | | withdrawn: there is no detail and no Edit (Q A 1, A 4) | |
| TBV-BVA-01 | BVA | 2 | tab 360 / 320 px (rendered, light): the settings back button's box = the gear's (x, y, width, height ±1 px); both right edges ±4 px of the screen content's right edge, top at the header row | U3 |
| ~~TBV-BVA-02~~ | | | withdrawn with the detail (Q A 4) | |
| TBV-DT-01 | DT | 4 | light / dark × :hover / :focus-visible forced by CDP: the gear's computed colour or background differs from its colour at rest | U7; C §4 |

## Waiting for the owner (rules-waiting.test.mjs, waiting.test.mjs)

Source: **WAIT** = the user's decisions of 2026-11-30 relayed by the lead (W1–W9): `pendingInteraction: true` in a
session's `sessions_list` summary makes it `waiting` (never running at once); a waiting attached session forces its
task to `blocked` / `waiting_for_owner` from any status, beating running; the wait's end returns the task to
`in_progress` whoever set blocked; unknown holds the block; no wake while waiting; manual changes refused
`SESSIONS_WAITING_FOR_OWNER` (allowed [], hint, sessions); board lock; wake state `waiting-for-owner`; expiry deferred
while waiting. The fake core lists waiting sessions with state `waiting` (system/fake-core.mjs).

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| RW-DT-01 | DT | 180 | (updated, ST31: closing targets of the row allowed while waiting; allowed under the lock = the row's closing targets) transitionRefusal from (6) × to (6) × mixes with a waiting session (waiting, idle+waiting, running+waiting, unknown+waiting, waiting+waiting): in_progress keeps START_VIA_ATTACH / IN_PROGRESS_VIA_RUNNING_SESSION; on an open task every other change SESSIONS_WAITING_FOR_OWNER with allowed [], a hint, sessions = the waiting ones; on done / dropped no lock (the table: done → dropped, dropped → done allowed, the rest NOT_ALLOWED with allowed = the row); a no-op allowed | W5; ST30 A |
| RW-DT-02 / -03 | DT | 30 + 30 | (updated, ST31) allowedTargets = the row's closing targets on an open task while one waits (a closed task keeps its row); forcedInProgress false while one waits | W5, W6; ST30 A |
| RW-EP-01 / -02 | EP | 10 + 2 | todo / in_progress with a waiting session not eligible; contrast idle: in_progress eligible, (updated, NTW) todo not eligible either | W4; NTW |
| RW-ST-01 | ST | 1 | (updated, ST31: the locked change is → awaiting_review; → done / dropped allowed while waiting or running) waiting → refused (also over running) → idle → the table again; running → SESSIONS_STILL_RUNNING | W5 |
| RL-EP-01 | EP | (amended) | BLOCKED_REASON {routineExpired, waitingForOwner}; SESSION_STATE.waiting; TRANSITION_CODE gains waitingForOwner | WAIT |
| TBW8-DT-01 | DT | 5 | (updated, ST31: from todo = an already-waiting session attached to a todo task; its line may read in_progress → blocked after the attach) (updated, ST30 C) each of the 4 open statuses → blocked waiting_for_owner, session waiting, version up and "<from> → blocked" logged; a summary also running with subagents is still waiting; done / dropped moved to TBT-DT-02 | W1, W9; ST30 C |
| TBW8-DT-02 | DT | 1 | one waiting + one running → blocked | W1 |
| TBW8-EP-01 | EP | 3 | pendingInteraction "true" / 1 / null: no wait | WAIT |
| TBW8-ST-01 | ST | 4 | the wait ends (answered, stopped, detached, released), nothing running → in_progress, blockedReason gone, version up, "blocked → in_progress", one wake with one in_progress entry | W2, W9 |
| TBW8-ST-02 / -03 / -04 | ST | 1 + 1 + 2 | ends running → in_progress, no wake; two waiting: one answered still blocked; blocked by hand then waiting → reason waiting_for_owner → in_progress at the end; (updated, ST31: done by hand detaches the session; its listing republished waiting and answered) done stays done throughout (same version, no session) | W2; ST30 C; ST31 |
| TBW8-ST-05 | ST | 2 | unknown (target failed) after the wait, or a second session unknown: stays blocked until known | W3 |
| TBW8-EP-02 | EP | 2 | no wake at stops while waiting; attaching a waiting session to todo never wakes | W4 |
| TBW8-DT-03 | DT | 5 | (updated, ST31: → done / dropped no longer refused, see TBC-DT-01; allowed [done, dropped]; the precedence row asks → awaiting_review) update → todo / awaiting_review refused (shape, nothing changed); in_progress keeps its codes; precedence over running; a title-only update allowed (TBW8-DT-04, the owner's whole-board save, left with that save on taskboard-quotes) | W5 |
| TBW8-EP-03 | EP | 1 | (updated, ST31) board view: allowed [done, dropped] and lock {code, hint} while waiting; gone after | W5; ST31 |
| TBW8-ST-06 | ST | 1 | repeated evaluations: same version, one "in_progress → blocked", no "blocked → in_progress" | W6 |
| TBW8-EP-04 / -05 | EP | 2 + 2 | wake waiting-for-owner (read and board), session state waiting, unassigned waiting; (updated, ST30 D) an expired todo task stays todo and shows expired; waiting_for_owner is not expired | W7; ST30 D |
| TBW8-ST-07 | ST | 2 | expiry during a wait deferred (no notice); answered → blocked routine_expired, one expiry notice, no wake; answered running → in_progress, then stopped → expired | W8 |

## View: the read-only board, quotes, Drop and Reopen (view.test.mjs, view/quote-cases.mjs)

Source: Q (A–F) and the lead's answers (Q3 lines and copy; a failed session's alert). Hooks and copy:
[view/constants.mjs](<view/constants.mjs>) `Q`. Test readings: the count's legend order is document order; a label
is the aria-label, text or tooltip; "outcome line" is a role status line containing "Task dropped" / "Task reopened".

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBQ-BVA-01 | BVA | 5 | segments: the mock 2/1/1/1, one status, one of each, thirds, a single task — order, data-count, width n/open %, sum 100%, legend with count + label, no closed legend | Q B |
| TBQ-BVA-02 | BVA | 6 | average: the mock → 40; 0,1 → 1; 0,0,1 → 0; 49,50 → 50; 100; 0 — role meter, aria-valuenow, "n%" | Q B |
| TBQ-EP-01 | EP | 1 | an open parent and its open children counted once each | Q B |
| TBQ-ST-01 | ST | 1 | collapsing a parent's subtasks leaves the counts, widths and average | Q B |
| TBQ-EP-02 | EP | 2 | empty board / only closed: board-clean, svg fish, "Well done, board clean", no meter, no open segment | Q B |
| TBQ-EP-03 | EP | 1 | no form field, no edit/add/delete/save/routine control | Q A 1 |
| TBQ-EP-04 | EP | 1 | no "No limit", no "Waiting: session running" | Q A 3 |
| TBQ-EP-05 | EP | 1 | rows carry data-fishball-task and data-status; one native quote button per task (open, child, closed) with title and glyph, no control inside | Q C |
| TBQ-DT-01 | DT, BVA | 14 | limit chip: ≤ 3 / 2 wakes/day; ≥ 4h, 1h 30m, 45m, 30s, 1s, 1m, 1h 1s, 1d, 1d 1h 1m 1s apart; both "≤ 3 wakes/day · ≥ 4h apart"; no routine / duration only → none | Q C |
| TBQ-BVA-03 | BVA, EP | 4 | running 0 (idle + unknown) / 1 / 2 / 3: the count text or none; each session row S-<6>, title, state badge | Q C |
| TBQ-EP-06 | EP | 1 | a shared session under both tasks with [data-fishball-shared] | Q C |
| TBQ-DT-02 | DT | 8 | nothing running × due ("Wakes Fishball"), waiting ("Next wake"), unknown ("State unknown"), held, paused, expired; running × held / expired: both facts | Q C |
| TBQ-EP-07 | EP | 1 | open tasks show "p%", closed ones not | Q C |
| TBQ-EP-08 | EP | 1 | "Completed (n)" counts closed-subtree roots; a closed parent with an open child is a full row | Q C, F |
| TBQ-ST-02 | ST | 3 | insertQuote(JSON {id, title}, {label Task, title, detail id, body}) once per press (hostile title), "Quoted task: <title>" status, no request, no navigation, repeat and a second task in order; a closed task is quotable; Enter / Space add at most one each | Q D |
| TBQ-EP-09 | EP | 1 | zh: the summary label 任务 | Q D |
| TBQ-ST-03 | ST | 2 | insertQuote false / no inputActions: "Can't add a quote to this composer right now.", no request, board unchanged | Q D |
| TBQ-EP-10 | EP | 1 | another session's tab shows no board | Q D |
| TBQ-EP-11 | EP | 1 | one "Drop task" button per open card, none on closed rows | Q E |
| TBQ-ST-04 | ST | 2 | Escape in the confirmation (bubbling from confirm-drop) cancels, no request (review (g)); drop → confirmation (confirm-drop, cancel in its place) → cancel (no request) → drop → confirm: one POST {taskId, expectedVersion}; the new board shows it in Completed; "Task dropped" status | Q E 5 |
| TBQ-EP-12 | EP | 1 | a drop answer with failed sessions: an alert naming each by S-<6>, not the released one | the lead (2026-11-30) |
| TBQ-EP-13 | EP | 3 | drop refused 409 stale (the stale copy) / 409 not allowed / 503: an alert line, no success line | Q E 5; the lead's Q3 |
| TBQ-EP-14 | EP | 1 | one "Reopen task" button per closed row in Completed, none on open cards | Q F |
| TBQ-ST-05 | ST | 4 | reopen → input (placeholder "Why reopen / how to continue (required)"), confirm-reopen, cancel in its place → cancel → again, type, confirm: one POST {taskId, expectedVersion, instruction}, "Task reopened"; (updated, ST30 B) with the line empty / blank confirm-reopen is disabled and Enter sends nothing, an instruction typed enables it and Enter POSTs it once; Escape closes, no request | Q F; C §4; ST30 B |
| TBQ-EP-15 | EP | 3 | (updated, ST31: Reopen no longer answers SESSIONS_STILL_RUNNING; the row is 409 STATUS_TRANSITION_NOT_ALLOWED) reopen (an instruction typed) refused 409 stale / 409 not allowed / 400: an alert line | Q F; the lead's Q3; ST30 B |
| TBQ-EP-16 | EP | 1 | settings keeps the model picker, Resume and Enable imported tasks (imported.held > 0, the lead) | Q A 4 |
| TBQ-BVA-04 | BVA | 4 | 360 / 320 px (rendered): the Drop / Reopen confirmation's Cancel has the button's box ±1 px | Q E, F |
| TBQ-DT-03 | DT | 3 | a blocked card with wake.state waiting-for-owner × other sessions none / 1 running / idle: "Waiting for you", "1 session running" only beside the running one, one "Drop task" button | DW R5; C §4 card |
| TBQ-ST-06 | ST | 1 | the "Waiting for you" card: Drop → Confirm, one POST {taskId, expectedVersion}, a released answer → "Task dropped", no alert | DW R5, R2 |
| TBRI-EP-01 | EP | 3 | Reopen on a done row / a dropped row / a closed parent's full card with an open child: name and hover tooltip "Reopen task", only IconRefreshOutlineRegular inside an aria-hidden wrapper; no IconUnarchiveOutlineRegular on the board | RI |
| TBRI-EP-02 | EP | 2 | Drop on an open (in_progress) / awaiting_review card keeps IconArchiveOutlineRegular, no Refresh glyph outside Reopen | RI |
| TBRI-ST-01 | ST | 1 | Reopen → Cancel draws IconCloseOutlineRegular, no Refresh glyph in the row → Cancel → Reopen with the Refresh glyph again | RI; Q F |
| TBRI-BVA-01 | BVA | 1 | rendered 360 px: the Reopen glyph 16 × 16 px ±1, mirrored horizontally (the product of its horizontal transform / scale signs up to the button is negative) | RI |

## Drop while a session waits (owner-waiting.test.mjs, view/quote-cases.mjs)

Source: **DW** = the lead's decision of 2026-11-30 (R1–R5): the owner's Drop of a task the host holds `blocked`
(`waiting_for_owner`) because an attached session waits is allowed: the waiting lock refuses only Fishball's manual
changes (C §3.1 rule 0, precedence, "The owner's Drop and Reopen"). Test readings: "not forced back" is checked after
the session's listing is published again (still waiting, when core kept it) and one manager stop; a released session
is unlisted (as the fake core does). The view rows are TBQ-DT-03 and TBQ-ST-06 above.

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBOW-EP-01 | EP | 4 | (updated, ST31: Fishball's → awaiting_review is the refused change, allowed [done, dropped]; from todo = an already-waiting session attached to a todo task) (updated, ST30 C: a wait never moves done / dropped, so those 2 origins were removed) a task that was todo / in_progress / blocked / awaiting_review, forced blocked by its waiting session: Drop 200 {ok, revision, task, sessions}, session_stop then session_release on its target (non-empty reason), outcome released; dropped at a higher version, no attachment, blockedReason and wake.state not waiting (read and board view); one wake:false notice naming id, title, session; no wake at a later manager stop, stays dropped | DW R1, R2 |
| TBOW-DT-01 | DT | 5 | the waiting session's stop refused / throws → failed (stop only); release refused / throws → stopped (stop then release); its target disconnected (unknown) → failed: the drop commits for good although the session still waits (unattached), one wake:false notice | DW R2; C §3.1 Drop |
| TBOW-DT-02 | DT | 1 | one waiting and one running session: both stopped then released, both released, one notice naming both | DW R2 |
| TBOW-DT-03 | DT | 2 | the waiting session also serves another in_progress task (then blocked by the wait): detached, no session_stop / release; the other task keeps binding, version, blocked waiting_for_owner, Fishball still refused there; (updated, ST31: the other task's own close only detached the shared session, so the done task has no session) the other task done by hand stays done (not open): the session is stopped then released (released), the done task unchanged | DW R3; C §3.1 Drop; ST30 C |
| TBOW-BVA-01 | BVA | 2 | expectedVersion v−1 / v+1 on the waiting-blocked task: still 409 stale, nothing changes, no session touched, still blocked | DW R2; C §3.1 Drop refusals |
| TBOW-ST-01 | ST | 2 | blocked (waiting) → Drop (released, or stop refused with the session still waiting) → Reopen (with an instruction): 200 todo at version+1, no attachment, not forced blocked, one reopen wake with the todo entry | DW R4 |

## System: the status table, host moves and expiry (status-table.test.mjs)

Source: ST30 (the user, 2026-11-30, A–D) and C §3.1 / §6 as rewritten for it. Tasks at a status come from
system/waiting.mjs `taskAt` (one idle attached session; todo via attach, done and the owner's Reopen). Test readings:
"the host evaluated" is the session's new state read back plus a quiet manager and one manager stop; an expiry notice
is a notice naming the task whose text holds " (routine expired; it no longer wakes you)".

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBT-DT-01 | DT | 36 | taskboard_update from (6) × to (6) with an idle session: the table's cells allowed (version + 1), a no-op keeps the version, in_progress START_VIA_ATTACH / IN_PROGRESS_VIA_RUNNING_SESSION, every other cell STATUS_TRANSITION_NOT_ALLOWED with allowed = the row, nothing changed | ST30 A; C §3.1 table, rules 2, 5, 6 |
| TBT-EP-01 | EP | 6 | per status, the board view's and taskboard_read's allowed = the row, no lock | ST30 A; C §3 TaskView |
| TBT-DT-02 | DT | 4 | (updated, ST31: the closed task has no session; its former session's listing republished running / waiting) done / dropped × running / waiting: status, version, activity unchanged after the host evaluated and a manager stop; never blocked by the wait | ST30 C; C §3.1 |
| TBT-DT-03 | DT | 4 | (updated, ST31: as TBT-DT-02; the later close answers sessions []) done / dropped × running / waiting: no lock, allowed [dropped] / [done]; done → dropped / dropped → done by hand allowed, not moved afterwards | ST30 A; C §3.1 precedence |
| TBT-DT-04 | DT | 5 | (updated, ST31: todo × running = attaching a running session to a todo task, from todo to in_progress, state running) todo / in_progress / blocked (by hand) / awaiting_review (rework) × running → in_progress (version up, "<from> → in_progress"; in_progress itself unchanged), stopped keeps in_progress; blocked routine_expired × running → in_progress | ST30 C; C §3.1 rule 1 |
| TBT-DT-05 | DT | 1 | blocked routine_expired × waiting → reason waiting_for_owner; the wait ends → "blocked → in_progress" and blocked routine_expired again; one expiry notice in all | ST30 C, D; C §3.1 rule 0, §6 |
| TBT-ST-01 | ST | 2 | (updated, ST31: the todo task's waiting session is attached already waiting) todo / awaiting_review blocked by a wait → the wait ends (nothing running) → in_progress, blockedReason gone | ST30 C |
| TBT-DT-06 | DT | 6 | expiry per status (idle session): in_progress → blocked routine_expired + "in_progress → blocked (routine expired; …)"; todo / blocked / awaiting_review keep status and reason + "stays <status> (…)"; done / dropped silent; one notice per period, no work wake at a later stop | ST30 D; C §6 |
| TBT-ST-02 | ST | 1 | (updated, ST31: as TBT-ST-01) a todo task blocked by a wait whose routine expires meanwhile: deferred (no notice); the wait ends → "blocked → in_progress" then blocked routine_expired, one notice "in_progress → blocked (…)", no work wake | ST30 D; C §6 |

Waiting × each open status is TBW8-DT-01; the wait's end from in_progress / blocked is TBW8-ST-01 / -04.

## System: closing detaches every session (close.test.mjs)

Source: ST31 (the user, 2026-11-30, quoted above) and C §3.1 "Closing detaches every session", rule 4, the precedence
paragraph, Drop and Reopen; the lead's requirements and update of the same day (order stop → detach → release; the task
held while its close runs; the notice only on failed / stopped or a refusal at commit; endReason closed, Drop dropped;
the sweep at start and when a target connects; only "the task's version rises once" is asserted, not revision counts).
IDs share the TBC- prefix with the cutover rows but use numbers those do not (DT-01/02, EP-11..13, ST-11..14). Test
readings: "a detach line" is an activity entry naming the session or binding id; the stored binding is read from DSH's
JSON storage unit (C §2 Binding); a session "unknown" is one whose target failed (unreachable), so its outcome is failed
and it is not released.

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBC-DT-01 | DT | 10 | Fishball's taskboard_update in_progress → done / dropped × its session none / idle / running / waiting (blocked) / unknown: allowed (no SESSIONS_STILL_RUNNING / SESSIONS_WAITING_FOR_OWNER / SESSION_STATE_UNKNOWN), {ok, revision, task, sessions:[{bindingId, sessionId, targetId, outcome}]}; idle / running / waiting → stop then release, released; unknown → failed, no release; none → sessions []; version + 1 once, no session left, the status line and a detach line; the stored binding endReason closed; a wake:false notice only for failed | ST31; C §3.1 rule 4, precedence |
| TBC-DT-02 | DT | 9 | stop refused / throws → failed (stop only); release refused / throws → stopped (stop then release): the task still closes, one wake:false notice naming the session; a running session shared with an open in_progress / blocked / awaiting_review task → detached, no stop / release, no notice, the other task untouched; shared only with a task closed earlier → released; one task with released + detached + failed → one answer, a notice naming the failed one | ST31; C §3.1 |
| TBC-EP-11 | EP | 3 | with a running session in_progress → blocked / awaiting_review stay SESSIONS_STILL_RUNNING, with an unknown one SESSION_STATE_UNKNOWN, allowed [done, dropped]; todo → done stays STATUS_TRANSITION_NOT_ALLOWED (allowed [dropped]); todo → dropped with no session: sessions [], no bridge call, no notice | ST31; C §3.1 table, precedence |
| TBC-EP-12 | EP | 2 | taskboard_attach to a done / dropped task → TASK_CLOSED (field taskId when named), no binding, same version and revision | ST31; C §3.1 |
| TBC-EP-13 | EP | 1 | the owner's Drop ends its binding with endReason dropped | ST31 (the lead's update) |
| TBC-ST-11 | ST | 1 | in_progress → done (released) → dropped → done: the later closes answer sessions [], no bridge call, no notice, version + 1 each | ST31 |
| TBC-ST-12 | ST | 1 | while the close's session_stop is held, the session waiting does not force the task blocked; released → done, version + 1 once, no blocked line | ST31 (the lead's update: the task is held while its close runs) |
| TBC-ST-13 | ST | 1 | Fishball's → done held at its stop while the owner drops the task: either Fishball's update is refused at commit (dropped; no binding left; a wake:false notice naming the handled session) or the drop is refused 409 after the close (done); the row logs which | ST31 (refused at commit) |
| TBC-ST-14 | ST | 4 | a stored board (written by boot 1, then A's done and B's dropped bindings set active again): after start and target a connecting, A's session stopped then released, binding closed, silent; B's stop refused → only session_stop, binding closed, one wake:false notice naming the session; an open in_progress task's binding untouched; precondition: boot 1's done ended A's binding closed | ST31; C §3.1 sweep |

## System: the owner's Drop and Reopen, the withdrawn writes, the guide (owner.test.mjs)

Source: Q (E, F, A 2, G) and the lead's review additions of 2026-11-30 ((a) stopped, (b) serialized drops,
(d) a late attach, (e) Fishball closing meanwhile; (c) a non-writable board is not forced by this harness; (f) hint
texts are not asserted). Test readings: a refusal's `field` is checked when the answer names one; "an owner line"
is an activity entry of kind `owner`; the reopen wake's instruction is on its own line when a line of the text holds
the JSON-quoted instruction and neither the task id nor the todo instruction.

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBO-EP-01 / TBO-EP-11 | EP, BVA | 10 + 10 | drop / reopen (reopen bodies carry a valid instruction, ST30 B) with body null, an array, a string; taskId missing or a number; expectedVersion missing, 1.5, "1", MAX_SAFE_INTEGER+1, null → 400 invalid-input (field), nothing changes | Q E 1, F |
| TBO-BVA-01 / TBO-BVA-11 | BVA | 5 + 5 | expectedVersion v−1, v+1, 0, −1, MAX_SAFE_INTEGER (reopen with a valid instruction) → 409 stale, nothing changes | Q E 1, F |
| TBO-EP-02 / TBO-EP-12 | EP | 1 + 1 | an unknown task (reopen with a valid instruction) → 404 not-found | Q E 1, F |
| TBO-EP-03 | EP | 2 | drop of done / dropped → 409 STATUS_TRANSITION_NOT_ALLOWED, no session_stop / release | Q E 1 |
| TBO-EP-04 | EP | 4 | drop of todo / in_progress / blocked / awaiting_review: 200 {ok, revision, task, sessions}, dropped at version+1, "<from> → dropped" and an owner line, no active attachment | Q E 3 |
| TBO-EP-05 | EP | 1 | a dropped parent's subtasks are unchanged | Q E 3 |
| TBO-DT-01 | DT | 7 | unshared idle / running, both ok → stop then release (its target, non-empty reason) → released; stop refused / throws → only session_stop, failed; release refused / throws → stop then release, stopped; target unreachable → failed; the drop commits, the binding closed; one notice wake false naming id, title, session | Q E 2, E 4 (confirmed by the user); the lead's review (a) |
| TBO-DT-02 | DT | 4 | (updated, ST31: the todo column removed, a todo task holds no binding; "a done task only" = a task Fishball closed earlier, whose close detached the shared session) shared with an open in_progress / blocked / awaiting_review task → detached, no stop/release, the other task's binding, status, version untouched; shared with a done task only → released | Q E 2, E 4 (confirmed by the user) |
| TBO-DT-03 | DT | 1 | four bindings → released / detached / failed / stopped in one answer, all closed, one notice naming all four | Q E 2-4; review (a) |
| TBO-ST-02 | ST | 1 | two concurrent drops of A and B sharing S: S stopped and released exactly once, one answer released and one detached, both dropped | review (b) |
| TBO-ST-03 | ST | 1 | a session attached while the drop's session_stop is held (fake core `hold`): listed detached and closed, or (the attach queued behind the drop) attached after the commit to the dropped task; the row logs which | review (d) |
| TBO-ST-04 | ST | 2 | Fishball sets done / dropped while the stop is held: 409 STATUS_TRANSITION_NOT_ALLOWED with sessions, Fishball's status kept, bindings closed, a wake:false notice; or (queued behind the drop) Fishball's change applied after it; the row logs which | review (e) |
| TBO-ST-01 | ST | 1 | a dropped task wakes neither at the drop nor at a later manager stop | Q E 4 |
| TBO-EP-13 | EP | 4 | reopen of an open task → 409 STATUS_TRANSITION_NOT_ALLOWED | Q F |
| TBO-DT-11 | DT | 1 | (updated, ST31) Fishball's done while the session runs: allowed, stop then release (released), no session left; the owner's Reopen → 200 todo with no binding (never SESSIONS_STILL_RUNNING) | Q F; ST30 B; ST31 |
| TBO-BVA-12 | BVA | 5 | instruction of 501 code points, 501 emoji, a line feed, a carriage return, a number → 400 invalid-input field instruction, nothing changes, no wake | Q F |
| TBO-BVA-13 | BVA | 5 | (updated, ST30 B: none / "" / blank moved to TBO-BVA-14) instruction 1, 500 code points, 500 emoji (1000 UTF-16 units), 500 padded with spaces (trimmed), quotes and markup: 200 todo at version+1, status line and the owner line "reopened by the owner: <instruction>", one wake: id, JSON-quoted title, "(todo, p%)", the todo text, the instruction JSON-quoted on its own line; (updated, ST30 A rev.) the wake says "You may also mark it dropped." and not "blocked or dropped" | Q F; ST30 B |
| TBO-BVA-14 | BVA | 4 | instruction absent, null, "", "   " → 400 invalid-input field instruction, nothing changes, no wake | ST30 B; C §3.1 Reopen |
| TBO-ST-11 | ST | 1 | todo → dropped (owner) → todo (owner): version +2, both owner lines, one reopen wake | Q E, F |
| TBO-EP-14 | EP | 1 | (updated, ST31) a done task whose idle session was attached before its close: reopen → todo with no binding | the lead's Q2; ST31 (C §3.1 Reopen) |
| TBO-DT-12 | DT | 2 | (updated, NTW: the gate is spent while the task is in_progress with no attachment, then Fishball sets done) a routine holding ordinary wakes (1/day used, 1 h interval): the reopen still wakes once; today.used +1 | Q F; NTW |
| TBO-ST-12 | ST | 3 | paused by the owner's Stop → no wake, Resume → one; (updated, R6 2026-11-30) idle and not paused, with no ui.asks or an older core's open card → one wake at once | Q F (existing delivery rules); R6 |
| TBO-ST-13 | ST | 1 | one wake per episode: no second wake or notice naming the task | Q F |
| TBO-EP-21 | EP | 3 | (updated, ST30 A rev.) POST board (a legal todo → dropped) and POST routine (a valid routine) answer non-2xx and change nothing; GET board ?tz unchanged | Q A 2 |
| TBO-EP-31 | EP | 2 | the manager's system prompt section "fishball-taskboard" names taskboard_read, quote, id, title, drop, reopen; another session has none | Q G |
| TBO-NT-01 | ST, DT | 3 | NTW: a done task with no routine / an open-gated routine / a 1 s interval routine (set while todo) reopened: exactly one wake (todo entry, instruction) at the reopen, none at 3 later stops or past the timer; todo, wake.state not-actionable | NTW |
| TBO-NT-02 | ST | 1 | NTW: the reopen wake raises today.used by exactly 1; later stops raise it no more | NTW |
| TBO-NT-03 | ST | 1 | NTW: reopened while paused, dropped by the owner before Resume: the reopen wake retired unsent; nothing at Resume or a later stop | NTW |
| TBO-NT-04 | ST | 1 | NTW contrast: reopened while paused and still todo at Resume: one wake with the instruction, none at 3 later stops | NTW |
| TBO-EP-32 | EP | 2 | NTW: the guide says "The board wakes you for an in_progress task whose attached sessions are all stopped. A todo task never wakes you, with or without a routine" and "you are woken once with the user's instruction", not "for a todo or in_progress task"; taskboard_set_routine's description says "Only an in_progress task wakes you" and "A todo task never wakes you, with or without a routine." (ext.mjs toolDescription) | NTW |

## The owner's Approve (owner-approve.test.mjs, view/approve-cases.mjs)

Source: **AP** = C §3.1 "Approve" and §4 Approve with its routes row (2026-11-30, status-first), the approved design
docs/proposals/taskboard-approve/ (README.md, board.html; taskboard-approve-design @5227ccf1) and the lead's
requirements of 2026-11-30 (the notice and guide texts, the board's lines and their copy). Oracle values:
system/constants.mjs `APPROVE`, view/constants.mjs `AP`. Test readings: as in view/approve-cases.mjs's header
("immediately left of Drop", focus, the composer). The lock codes (SESSIONS_WAITING_FOR_OWNER / SESSIONS_STILL_RUNNING)
answer only in the window before rules 0 / 1 move the task; no row aims at it (the lead). **Merged** (taskboard-approve
into taskboard-done-ignores-wait, the lead's requirements of 2026-11-30): Approve is the shared close of C §3.1 to done
(each attached session stopped, detached, released; shared with another open task: detached only; a failed stop /
release still approves), the answer {ok, revision, task, sessions} as Drop's, the owner line "approved by the owner"
then "; session <id> on <target>: <outcome text>" per session and the notice's first line then "\n  · " per session
line (system/constants.mjs `OWNER.outcomeText`, `OWNER.sessionLine`, `APPROVE.ownerLine` / `fullNotice`; the lead's
texts). Setups (ST30 A rev.): an awaiting_review task without a session is add → attach an idle session (in_progress)
→ awaiting_review → detach (system/owner.mjs `reviewTask`).

| Id | Technique | Cases | Rows | Source |
|---|---|---|---|---|
| TBA-EP-01 | EP | 5 | approve of todo / in_progress / blocked / done / dropped → 409 STATUS_TRANSITION_NOT_ALLOWED {taskId, from, to done, allowed [], hint}; no revision, no notice | AP |
| TBA-EP-02 | EP | 1 | approve of awaiting_review: 200 {ok, revision, task = the board's TaskView}; done at version + 1, "awaiting_review → done" and owner line "approved by the owner"; unfinished − 1; one notice | AP |
| TBA-EP-03 | EP, BVA | 10 | body null / array / string; taskId missing / a number; expectedVersion missing / 1.5 / "1" / MAX_SAFE_INTEGER+1 / null → 400 invalid-input (field), nothing changes, no notice | AP; C §4 errors |
| TBA-EP-04 | EP | 1 | unknown task → 404 not-found field taskId | AP |
| TBA-BVA-01 | BVA | 3 | expectedVersion v − 1 / v + 1 → 409 stale field expectedVersion, nothing, no notice; v → approved | AP |
| TBA-UC-01 | UC | 1 | a hostile title: exactly one notice, wake false, no manager turn (budget 1), text verbatim with the JSON-quoted title; a second approve refused, still one notice | AP |
| TBA-ST-02 | ST | 1 | after approve a manager stop wakes nothing for the done task; still one notice | AP; C §5 |
| TBA-ST-01 | ST | 1 | awaiting_review → done (Approve) → todo (Reopen): version + 2, both lines, one reopen wake; Approve of the todo task refused | AP; Q F |
| TBA-EP-05 | EP | 1 | the manager's fishball-taskboard section holds the Approve line verbatim | AP (the lead's guide line) |
| TBA-DT-01 | DT | 2 | one attached session running (task forced in_progress) / waiting (forced blocked) → 409 STATUS_TRANSITION_NOT_ALLOWED from in_progress / blocked, allowed [], non-empty hint; nothing changes, no session_stop / release, no notice (refusals checked before any session is touched) | AP; C §3.1 rules 0, 1, Approve |
| TBA-DT-02 | DT | 6 | one unshared session: idle, both ok → stop then release (its target, non-empty reason) → released; target unreachable (unknown) → failed, no release; stop refused / throws → only session_stop, failed; release refused / throws → stop then release, stopped; each: 200 {ok, revision, task, sessions} with bindingId and targetId, done at a higher version, no session left, the status line, the exact owner line and the exact one wake:false notice naming the session's outcome text | AP; C §3.1 the shared close, Approve |
| TBA-DT-03 | DT | 3 | the session also serves an open in_progress / blocked / awaiting_review task → detached, no stop / release; the other task keeps its binding, status and version; owner line and notice say detached | AP; C §3.1 |
| TBA-DT-04 | DT | 1 | four sessions (ok, shared with an open task, stop refused, release refused) → released / detached / failed / stopped in one answer, all closed, one owner line and one notice with a line each in the answer's order | AP; C §3.1 |
| TBS-EP-07 | EP | +1 | without core POST approve → 503 board-unavailable (inert.test.mjs) | AP; C §4 errors |
| TBA-V-EP-01 | EP | 1 | Approve only on full awaiting_review cards (root and subtask); none on todo / in_progress / blocked / waiting-for-owner / closed parent / condensed done / dropped | AP |
| TBA-V-EP-02 | EP | 1 | Approve and Drop adjacent in one span.fb-tb-owners, Approve first (with and without a session) | AP |
| TBA-V-EP-03 | EP | 1 | zh label 批准 (en: "Approve", aria "Approve <title>", variant outline, native button outside the quote button in EP-01) | AP |
| TBA-V-EP-04 | EP | 1 | no "Approve all", no Undo, before and after | AP |
| TBA-V-UC-01 | UC | 1 | one click: one POST {taskId, expectedVersion: task.version}, no confirmation, no note field, no insertQuote | AP |
| TBA-V-UC-02 | UC | 1 | a click bubbling from Approve through the card: no quote, one request | AP (card click guard) |
| TBA-V-ST-01 | ST | 1 | in flight: Approve disabled, one request; the success line after the answer | AP |
| TBA-V-ST-02 | ST | 2 | en / zh success: the .fb-tb-notice status line "Approved: <title>." / "已批准：<title>。", no alert, focus on the board's h2; (en) the new board: in Completed, no Approve | AP |
| TBA-V-ST-03 | ST | 4 | stale / STATUS_TRANSITION_NOT_ALLOWED / SESSIONS_WAITING_FOR_OWNER / network: the exact alert line, no success line, no quote | AP |
| TBA-V-ST-04 | ST | 2 | Drop on an awaiting_review card still confirms and POSTs one drop; Reopen on the approved (done) row, an instruction typed (required, ST30 B), POSTs one reopen {taskId, expectedVersion, instruction} | AP; Q E, F; ST30 B |
| TBA-V-ST-05 | EP, DT | 4 | an approve answer listing a failed session: the alert line "Approved: <title>. These sessions could not be stopped and were only detached: <S-ids>. Fishball has been told." (en) / "已批准：<title>。以下会话无法停止，仅已解除关联：<S-ids>。已告知 Fishball。" (zh), only the failed sessions' short ids joined ", " in the answer's order (one failed; failed among all four outcomes), never "Task dropped"; released / stopped / detached only → the plain success line, no alert | AP; C §4 Approve (the lead's copy and separator) |
| TBA-V-BVA-01 | BVA | 2 | rendered 360 / 320 px: Approve left of Drop on one line in one .fb-tb-owners, both sized; evidence PNGs at 360 | AP |

## Not covered here

The page-stream frame's server side, and DSH's own serialization of a quote into the sent message (a Markdown
blockquote; DSH-owned, the harness cannot drive DSH's composer), are not covered. Native Enter / Space activation of
a button is not simulated by the scripted page. The corner rows use DSH's Button and icon stand-ins, so
the real Button's own styles are not measured. Routine
pacing over real time beyond the 1 s expiry row (daily resets, interval timers) is covered at unit level only;
the system world runs on the real clock.