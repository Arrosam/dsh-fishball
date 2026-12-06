# fishball-taskboard: cases by business area

Sources: C §n (the contract), V3 (docs/design/taskboard-v3), TBP3 (docs/design/taskboard-procedure), HOME
(docs/design/taskboard-home) and the owner's decisions (status table and waiting 2026-11-30, persistent wakes PW
2026-12-05, directory and quote tip 2026-12-05). Techniques: BVA, EP, DT, ST, UC. A table case runs every input of
its partition in one case, each input labelled in its failure. Each rule has one owning layer: the full status matrix
and wake texts are unit tables, the system rows keep the transport, the owner-visible effects and one row per refusal
code, and the view keeps one case per control and flow.

| area | file | ids | what |
|---|---|---|---|
| tools, attach, status | board, status-table, rules (unit) | TBS-*, TBT-*, RL-* | tool scope; attach and its verification refusals; host-derived in_progress (running, unknown, waiting locks); the full manual status table × session mixes |
| inert | inert | TBS-EP-07 | without core every route is 503 and no tool exists |
| close | close, close-recovery | TBC-*, R3-P1-1 | done / dropped stop, detach and release every session; per-binding outcomes; recovery after a crash mid-release |
| owner Drop / Reopen / Approve | owner-drop, owner-reopen, owner-approve, owner-waiting | TBO-*, TBA-*, TBOW-* | versioned refusals, commits, the Reopen instruction bound, Approve's review id, Drop of a task waiting on the owner |
| owner delivery | owner-action-delivery, send-back, review-findings, sidebar-notice | TB-OWNER-DELIVERY-*, TBO-ST, TBSB-*, TBR-ST, TB-SIDEBAR | Reopen held / delivered / re-sent; Send back decisions and refusals; idle-cycle findings; sidebar status notices |
| waiting | waiting | TBW8-* | a session waiting on the owner forces blocked; wait ends |
| wakes | wake (unit), wake-persist (scheduler seam), wake-eligibility, wake-delivery, wake-restart | WK-*, TBWP-*, TBW-*, TBW-RS-* | eligibility and entry texts; the 30 s gap boundaries (29 999 / 30 000 ms); Stop / Resume; delivery per completed stop; restart keyed by the last stored turn end |
| watches and hooks | poll-watch, poll-watch-examples, acceptance-watching, acceptance-block-hooks | TBPICK-WATCH-ST, TBPICK-BLOCK-*, TBPICK-FEEDBACK-ST | poll definitions and polling; the shipped examples; structured-child watches; resolved blocks wake in place |
| Projects | projects, project-delete | TBP-*, TBP-DEL-* | create, rename, move, names, removed keys; deletion preview, stale confirm, commit as Drop, owner route |
| procedures | procedure-library, procedure-flow, procedure-history | TBPR-*, TBPF-* | library bounds and scopes; step flow, gates, step reviews; PROCEDURE_STARTED after any binding |
| auto-update | auto-update | TBU-* | one request per return, whole-answer rejection, noteAppend bound, fencing, no wake |
| upgrade | fresh-install | TBV3-UP-* | first start keeps only Default and deletes old domains; an undeletable file keeps the board unavailable |
| view | view (view/*-cases.mjs), acceptance-board-scroll, acceptance-review-actions | TBV-*, TBQ-*, TBQT-*, TBA-V-*, TBRI-*, TBPV-*, TBD-*, TBH-* | corner and settings; cards and quotes with the tip; owner controls by status; Projects, directory and Back; Home cockpit; the scroll kept across closes; the waiting-row slot |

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
| R3-P2-updater | auto-update, view/cases | only the bound step {id, name} is sent; the privacy note names it |
| R3-P3 | view/owner-action-cases | the Reopen line is bounded in code points (499 / 500 astral intact, 501 refused) |
