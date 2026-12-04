# fishball-taskboard: derived cases (v3)

Sources: C §n (the contract), V3 (the approved design docs/design/taskboard-v3/README.md and the lead's contract of
2026-12-04). Techniques: BVA boundary values, EP equivalence partitions, DT decision tables, ST state transitions, UC use
cases. "Unchanged" files keep their pre-v3 rows (status table, waiting, close, Drop / Reopen / Approve, watches, wakes),
updated only where v3 changed the rule (no percent in wake entries, unlocked blocks no standalone wake).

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
| TBW-V3-01, 02; TBW-UC-01 | wake-delivery | ST, EP | a move and a rename wake nothing; an unlocked dependency block starts no turn alone but rides an independent wake; entries read `- Task <id> "<title>" (<status>):` with no percent |
| TBU-* | auto-update | EP, BVA, DT | request rows `{id, title, status, note}`; any `progress` row (0, 50, null) rejects the whole answer; noteAppend bounds; fencing; no wake |
| TBV3-UP-ST-01, EP-01 | fresh-install | ST, EP | first start: only Default, old domain files deleted, taskboard_sessions and other domains untouched; restart keeps v3 edits; an undeletable old file keeps the board unavailable |
| TBS-EP-07 | inert | EP | without core every route (project/delete and send-back included) is 503 and no tool exists |
| TBPV-EP-01..04, BVA-01, BVA-02, ST-01..03 | view (view/project-cases.mjs) | EP, BVA, ST | Home: root folders, no cards, hidden completed roots with Show / Hide completed (N), header unchanged; close last / reopen deep; Project: child folders, direct sections only, subtree summary, trash not on Default; breadcrumb depth 2 / 3 / 5 with the "…" list; delete dialog from the server preview, Cancel, one confirm, landing on the nearest surviving ancestor; no meter, average or percent |

## Kept, updated for v3

| file | ids | change |
|---|---|---|
| board | TBS-* | eight tools; GET board adds `defaultProjectId` and `projects` |
| owner, owner-approve, owner-waiting, close, status-table, waiting, review-findings, owner-action-delivery, sidebar-notice, poll-watch* , acceptance-binding-invariants, acceptance-watching | TBO-, TBA-, TBOW-, TBC-, TBT-, TBW8-, TBR-, … | subtask row, progress and the stored-board sweep of pre-ST31 boards removed; reopen wake checks the v3 entry head |
| acceptance-task-flow | TBPICK-NUDGE-* | Send back's own rows moved to send-back; after the merged wake an unlocked block alone starts no turn; the passive Todo context names the Project |
| acceptance-block-hooks | TBPICK-BLOCK-*, FEEDBACK-ST | unlocked time / feedback blocks are no standalone wake; the legacy-file row removed |
| owner-approve, view/approve-cases | TBA-*, TBA-V-ST-03 | reviewId mandatory (missing / empty → 400 field reviewId); a task not awaiting review → REVIEW_STATUS_CHANGED {status}; wrong expectedVersion → stale; unreachable worker → REVIEW_UNAVAILABLE naming it; the board shows each refusal's own copy (REVIEW_STALE is gone) |
| acceptance-owner-stale, acceptance-review-actions, acceptance-board-scroll | TBOWNER-*, TBPICK-REVIEW-UI, CLOSE-SCROLL | a newer review is REVIEW_REPLACED for Approve and Send back; Send back needs no expectedVersion |
| rules, rules-waiting, wake | RL-, RW-, WK- | tasks carry `project_id`; hold and unlocked-eligibility unit rows removed; entries have the v3 head and no percent |
| view (cases, quote-cases, approve-cases) | TBV-, TBQ-, TBRI-, TBA-V- | cards drawn in the Default Project; average, percent, tree, shared-badge and imported rows removed |

Removed with v3: cutover, rollback-snapshot (and system/rollback-fixture.mjs), acceptance-root-sections (task tree),
auto-update-strict (merged into auto-update).