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
| owner delivery | owner-action-delivery, send-back, review-findings, sidebar-notice | TB-OWNER-DELIVERY-*, TBO-ST, TBSB-*, TBR-ST, TB-SIDEBAR | Reopen held / delivered / re-sent; Send back decisions and refusals; idle-cycle findings; sidebar status notices |
| waiting | waiting | TBW8-* | a session waiting on the owner forces blocked; wait ends |
| wakes | wake (unit), wake-persist (scheduler seam), wake-eligibility, wake-delivery, wake-restart | WK-*, TBWP-*, TBW-*, TBW-RS-* | eligibility and entry texts; the 30 s gap boundaries (29 999 / 30 000 ms); Stop / Resume; delivery per completed stop; restart keyed by the last stored turn end |
| watches and hooks | poll-watch, poll-watch-examples, acceptance-watching, acceptance-block-hooks | TBPICK-WATCH-ST, TBPICK-BLOCK-*, TBPICK-FEEDBACK-ST | poll definitions and polling; the shipped examples; structured-child watches; resolved blocks wake in place |
| Projects | projects, project-delete | TBP-*, TBP-DEL-* | create, rename, move, names, removed keys; deletion preview, stale confirm, commit as Drop, owner route |
| procedures | procedure-library, procedure-flow, procedure-history | TBPR-*, TBPF-* | library bounds and scopes; step flow, gates, step reviews; PROCEDURE_STARTED after any binding |
| auto-update | auto-update | TBU-* | one request per return, whole-answer rejection, noteAppend bound, fencing, no wake |
| upgrade | fresh-install | TBV3-UP-* | first start keeps only Default and deletes old domains; an undeletable file keeps the board unavailable |
| view | view (view/*-cases.mjs), acceptance-board-scroll, acceptance-review-actions | TBV-*, TBQ-*, TBQT-*, TBA-V-*, TBRI-*, TBPV-*, TBD-*, TBH-*, TBM-*, TBBAR-* | corner and settings; cards and quotes with the tip; owner controls by status; Projects, directory and Back; Home cockpit with capped zones; motion; the Project status bar; the scroll kept across closes; the waiting-row slot |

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

## UI wave (the owner's requirements of 2026-12-06, relayed by the lead)

Oracle values in view/constants.mjs `ZONE`, `DIR`, `TIP`, `MOTION`, `DISCLOSE` and `BAR`; the shared readers (tip, disclosure,
reduced motion, motion probe) are in view/board-readers.mjs. The page's matchMedia stands for the owner's reduce-motion setting
in the scripted rows, Chromium's emulated media in the rendered ones.

| ids | file | case |
|---|---|---|
| TBH-BVA-02, BVA-03 | view/home-cases | ZONE: 1 / 2 / 3 / 4 rows in Needs you, Running, Blocked: at most 2 rows, the heading counts all; from 3 one inert, aria-hidden peek li (no row hook, last) and the expand button (aria-expanded false, the title); expanded: every row in the zone's order; rendered, the peek is 0.3–0.7 of a row's height |
| TBH-ST-02, DT-02 | view/home-cases | ZONE: expand → only that zone with ×, pulse kept → × / the heading again / a pulse numeral; clicks as a browser delivers them: the peek, its title, the zone background, the heading area expand; a row title quotes, Approve approves, a 2-row zone does nothing |
| TBH-EP-01, DT-01, TBD-ST-04 | view/home-cases, directory-cases | (updated, ZONE) no Global procedures tile, Home's corner Procedures opens the library titled "Global procedures"; each capped zone read whole by expanding it, Approve in the expanded Needs you |
| TBD-UC-01, ST-06, DT-03, EP-03 | view/directory-cases | PQ: the current h2's native button quotes the Project (JSON {id, title}, no label) with the Quoted tip and its lifetime; insertQuote false / throws → the alert line, no tip; only the current level quotes (crumbs, the "…" list and child screens never) |
| TBM-EP-01..03, DT-01, DT-02 | view/motion-cases | MOTION: one style element with fb-tb-enter / exit / move / recolor / expand / collapse on the owner's tokens and a reduced-motion rule; Home's controls transition over 120 ms; nothing runs under reduced motion; the expand / collapse keyframes from / to height 0 and opacity 0 |
| TBQT-BVA-01, ST-01, ST-02 | view/quote-cases | (updated, MOTION) the tip is there at 1.4 s and gone by 1.7 s, entering with fb-tb-enter and leaving with fb-tb-exit; reduced motion: just removed by 1.6 s |
| TBM-ST-01..04 | view/project-cases, card-cases, directory-cases, home-cases | DISCLOSE: a status section (toggle or summary count), a done row's details and the "…" list (toggle, Escape, press outside) open wearing fb-tb-expand and close at once while kept wearing fb-tb-collapse, then settle closed; reduced motion closes at once; Home's zone expand / × redraw the zones wearing fb-tb-enter |
| TBPV-ST-02, TBD-ST-01, TBQ-BVA-04 | view | (updated, DISCLOSE) run or laid out with reduced motion, where a fold is immediate and boxes are measured at rest |
| TBBAR-BVA-01, BVA-02, DT-01, DT-02, ST-01 | view/status-bar-cases | BAR: one group "Open tasks by status" between the scope line and the counts, a segment per non-zero open status in pulse order (data-count, the legend's name, no percentage), widths proportional; a status with direct tasks is a disclosure button toggling its section with the legend, a descendants-only one a span role img; segments resize over 160 ms ease-out, none reduced |
| TBQ-BVA-01, TBH-EP-01 | view/card-cases, home-cases | (updated, BAR) a Project page is no longer asserted bar-free; Home keeps no bar (TBH-EP-01, TBQ-EP-02) |

Not covered (lab video evidence): frame-driven row motion (a card's move + recolor, entering, the leaving clone), a new
segment growing in, the exact 100 ms exit in the scripted rows, the tip shown below the pointer near the board's top, and the
peek's top crop beyond its height ratio — none has a layout in the scripted page or the static rendered snapshot.
