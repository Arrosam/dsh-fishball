# fishball-taskboard: derived cases (per-session board and turn-end judge)

Written from the requirements of the per-session rewrite (`.runtime-smoke/SPEC.md`, relayed by the lead
2026-11-29, with the lead's additions: the three human-message windows of item 11; one quote per task and a
status/progress supported by its quote, host-contract.md §四.2; the pre-request human race, the subagent-tree
hold, `delivery-unknown` after a crash, any-field review staleness, a save dropping a closed task's review, the
events route's 400/404, and a judgment superseded by a switch change), the rewritten
[docs/plugins/fishball-taskboard.md](../../../../dsh-fishball/docs/plugins/fishball-taskboard.md) and the design in
`docs/proposals/general-taskboard/`. The board rules of the old design that still hold (limits, tool forms,
the POST contract, the user-edit message) are kept. Only public surface was used: the row module's exported
names, `package.json`, `cordis.patch.yml`, the tools in an agent's scope, the routes, the session log, the
inbox, the scripted model's requests and the fake core's records. No implementation file was read.

**Level: system.** A real standalone DSH 0.2.2-rc.3 web profile (`fishball-test-helpers/dsh-world`) with this
package installed as DSH installs it; the scripted model is DSH's default model; [ext.mjs](ext.mjs) adds
world ops and the **scripted judge** (a judge call is the LLM request with no session id; its user message is
the judge's JSON input; a plan keyed by a needle in the final text renders each response); [fake-core.mjs](fake-core.mjs)
stands in for `fishballInstance` (manager, notify, page topics, question cards) where a case needs Fishball.
Each entry file boots **one** world ([world.mjs](world.mjs) `sharedWorld`) and every case uses its own new
session, so the cases are independent. Restart rows use `scenario` (one home, several boots).

The scripted model declares no reasoning efforts, so ext.mjs `judgeModel` registers scripted judge models with
DSH's `LlmResolvedModelInfo.reasoning` (on prepareCall and resolveModel), and a judge step may stream a reasoning
block, pad its visible answer to an exact byte count, report an outputTokens, or finish max-tokens.

In this world `bash` has no sandbox backend, so the "successful non-board tool call" of the progress rule is
the `write` tool.

**Awaiting review (AR, the lead 2026-11-29).** "A task is either awaiting review or in progress; only after the
review is it done." New status `awaiting_review`; filing a completion review moves its task there in the same
commit (progress kept); only the owner's confirm makes it done (100% when the suggestion had 100); a reject /
withdraw returns it to its status and progress from right before filing (revision + 1). A review exists exactly
when its task is awaiting_review (oracle `assertInvariant`). Agents can never set awaiting_review nor change an
awaiting task (`awaiting-review`, field `id`). Unfinished counts awaiting_review. Rows below marked **AR** were
added or changed for it.

## Board (taskboard.test.mjs, cases.mjs)

| Id | Technique | Rows |
|---|---|---|
| TB-EP-12 (2) | EP | row exports (name, inject incl. `agents`, apply); patch inserts the row and disables goal-round-driver and ui-goal; manifest |
| TB-UC-01 | UC | a session's own agent: add, nest, update, read; GET board = the tool's board, keys incl. sessionId, reviews, judgeVersion |
| TB-EP-01 | EP | the five tools are visible in a new session's own agent scope |
| TB-EP-02 (6) | EP | todo, in_progress, blocked, dropped written (done is a review, TB-REV); an unknown status; **AR** awaiting_review refused invalid-input on update (`status`), add (`tasks[0].status`), nested (`tasks[0].subtasks[0].status`) and under a parentId |
| TB-AR-EP-01 | EP | **AR** the read/add/update/resolve_review descriptions mention awaiting_review; read names all four unfinished statuses |
| TB-AR-EP-02 | ST | **AR** an awaiting_review task counts as unfinished (read and GET); confirmed done, it does not |
| TB-AR-DT-01 (11) | DT | **AR** taskboard_update of an awaiting task: title, note, progress, status in_progress/todo/blocked/dropped, done again, 100 again, its own values → awaiting-review `id`, nothing changes; a subtask added under it is allowed |
| TB-AR-DT-02 (2) | DT | **AR** an owner save setting awaiting_review on an existing todo task / a new task → 400 invalid-input `tasks[<index>].status`, nothing saved |
| TB-EP-03 (7), TB-EP-04, TB-EP-05 (5), TB-EP-06 | EP | unknown keys with their paths; not-found; argument shapes; trimming |
| TB-EP-13 (27) | EP | JSON-encoded arguments (the lead's E2E findings): `tasks` as a string — a valid array, nested subtasks, a done item (review), under a parentId, an invalid item, `[]` → exactly as the array; an object, a number, not JSON, empty → invalid-input `tasks`. `subtasks` encoded inside a decoded or plain item → decoded; as an object / not JSON → `tasks[0].subtasks`. `progress` "50", "0" → the integer (update, add, nested); "50%", "0.5", "abc", "101", "-1" → invalid-input `progress`; "100" → a completion review. `delete` "true" deletes; "false", "yes" → `delete`. Text fields ("42", "[1, 2]", quoted, "true") stay literal; a JSON-quoted id / parentId is not decoded |
| TB-DT-04 (7), TB-DT-05 (5) | DT | memo forms; add atomicity |
| TB-ST-02 | ST | no-op keeps the revision, a refusal keeps it, a change adds 1 |
| TB-BVA-01…07 | BVA | title, note, memo lengths (ascii, astral, padded); progress −1, 0, 99, 101, 1.5 refused or written; "50" (a string) decoded to 50 by the tools; depth 5/6; tasks 500/501; memos 200/201 |
| TB-REV-DT-01 (8) | DT | **AR** update (of an in_progress 30% task) / add with done, 100, both → one commit, the result's revision is the board's, the task awaiting_review at its old progress (added: 0; added done at 30: 30), `task.status` awaiting_review, review proposedBy tool; a nested done subtask alone awaits |
| TB-REV-BVA-01 | BVA | 99 written (still todo), 100 → awaiting_review at 99 |
| TB-REV-DT-02 (4) | DT | **AR** model confirm → self-review, still awaiting; owner confirm of done / 100 / both (filed at 30%) → done at 30 / 100 / 100, review cleared, revision + 1 |
| TB-REV-ST-02 (8) | ST | **AR** reject by the agent and by the owner, from in_progress 30%, todo 0%, blocked 80% → back to exactly that, review gone, revision + 1 (the answer's revision too); an added review → todo 0%; after a reject the agent may update and file again |
| TB-REV-ST-01 (4) | ST | **AR** confirm with an old baseRevision, baseRevision + 1, reviewVersion + 1, or after the owner moved the task out of awaiting_review → 409 stale, nothing applied (the old "task changed since filing" rows are gone: an awaiting task can no longer be changed by the agent, TB-AR-DT-01) |
| TB-REV-DT-03 (8) | DT | **AR** an owner save that deletes the awaiting task, or moves it to dropped / done / in_progress / todo / blocked → review dropped; keeps it awaiting (title and note edited) or changes another task → review kept and still confirmable |
| TB-ROUTE-EP-01 (7) | EP | every route, the events stream included: no / malformed ?session= → 400 invalid-input; unknown → 404 no-session |
| TB-EP-07 (20), TB-BVA-11 (4), TB-ST-03, TB-DT-02 equal body | EP/BVA/ST/DT | POST bodies; baseRevision current ± 1, −1; stale draft; equal bodies commit nothing |
| TB-ST-05 | ST | SSE: first frame = GET; one per change; `event: judge` {sessionId, version} on a settings change |
| TB-ISO-EP-01 (3), TB-ISO-ST-01 | EP/ST | two sessions (tools, GET, judge switch, save, events) never see each other; a fork has its own empty board |
| TB-DT-02 (4) | DT | manager × notify queued / held / refuses; a non-manager session: changed, notified, notify called |
| TB-UC-02, TB-DT-03 (9), TB-BVA-08 (4), TB-BVA-09 (4), TB-BVA-10 (4) | UC/DT/BVA | the manager's user-edit message text, quote cut, 40-line cap, deleted descendants |
| TB-FB-EP-01 (2) | EP | the page-stream topic frame {sessionId, board, judgeVersion}; GET judge's defaults |

## Turn-end judge (judge.test.mjs, judge-cases.mjs)

| Id | Technique | Rows |
|---|---|---|
| TB-J-EP-01 (4) | EP | the input JSON (exact keys, whole tree, closed tasks, notes, **AR** no pendingReview key: an awaiting task has status awaiting_review; no memos/history, tool-less); **AR** the system prompt names awaiting_review; empty board; 25 tasks sent whole |
| TB-J-EP-02 (3) | EP | not eligible: max-tokens, empty final; busy (input queued) skipped, the next turn judged |
| TB-J-EP-03 | EP | install/add/open panel/events/resume: zero calls |
| TB-J-EP-04 (2) | EP | a subagent's turns and a fork's inherited prefix are not judged |
| TB-J-DT-01 (4) | DT | route follow; pinned; pinned unknown model / provider → skipped, no substitute |
| TB-J-DT-02 (2) | DT | session / global switch off → no call, no wake; on again → judged |
| TB-J-EP-05 (11) | EP | judge/settings: 8 malformed bodies → 400 unchanged; 3 valid |
| TB-J-DT-03 (53) | DT | every response deviation of SPEC 7, and two rows sharing one quote → rejected whole: no write, no wake, one call, invalid-output, no stall count; **AR** a continue on an awaiting task or one the same patch sends to review (`targetTaskId`), a patch row on an awaiting task (status / noteAppend only / done as row 1 after a valid row 0: `patch[i].taskId`), a row setting status awaiting_review |
| TB-J-BVA-01 (2) | BVA | 20 patch rows (each its own quote) accepted, 21 rejected |
| TB-J-DT-05 (33) | DT | **AR** an accepted done/100 row leaves its task awaiting_review at 0%; a quote supports its row (an in_progress cue beside a done or blocked cue does not reject that status; done beside blocked does): status cues (todo/blocked/done, implicit or named in_progress, 中文 cues), another status's cue, negation, condition; N% vs decimals and longer numbers; 「仍阻塞，进度 10%」; done/100 rows still append their note |
| TB-J-CAP-DT-01 (4) | DT | the judge model offers 'off' → reasoning off + maxTokens 1024; no reasoning info / efforts without off (with and without a default) → maxTokens 8192, never off |
| TB-J-CAP-BVA-01 (4), BVA-02, BVA-03 (4) | BVA | visible answer 1024×128 bytes accepted, +1 rejected (both partitions); a 2048-token reasoning block accepted; reported outputTokens at the request's cap accepted, +1 rejected (1024 and 8192) |
| TB-J-CAP-EP-01 | EP | a max-tokens finish rejects whole, last.field `finish:max-tokens` |
| TB-J-UC-01 (2), TB-J-UC-02 (3), TB-J-UC-03 (2) | UC | stop + patch; stop wait-human latches; continue wakes with sentence + newline + id (both sentences); **AR** judge done/100 on an in_progress 30% task → awaiting_review at 30%, review proposedBy judge |
| TB-J-DT-04 (12) | DT | **AR** a write and a reject of a pending review (back to in_progress 30%) → no reset; progress: actionable at start × committed forward move (tool or patch) × successful non-board tool; title/note, review, new task, blocked, back to high-water, decrease → no reset |
| TB-J-ST-01 (2) | ST | stall 1, 2, pause stall at 3 even on continue, no wake; rejected/skipped neither count nor reset |
| TB-J-ST-02 | ST | 4 progressing turns: 3 continuations, no pause (no total cap) |
| TB-J-ST-03 (5) | ST | interrupt; error; quota; rate limit failing on every DSH retry; Fishball question card (waiting) → latched pause, no call |
| TB-J-ST-04 | ST | paused → skipped (paused) → resume {ok}, nothing replayed → judged again |
| TB-J-ST-05 | ST | human while the judgment is in flight → pause human, continue discarded, human once |
| TB-J-ST-06 (4) | ST | the human-first windows: (b) while the judge is answering; (c) continuation queued, claimed, between pre-step and request → human once, no continuation in history, pause human, inbox empty and idle |
| TB-J-ST-07 | ST | a human message after the turn end, before the judge request is sent → no request, pause human |
| TB-J-ST-08 | ST | an accepted continue waits for the session's own subagent: no continuation before the child's turn end |
| TB-J-ST-09 | ST | global off → on during a judgment → rejected superseded, no patch, no wake |

## Compaction memos (compaction-memos.test.mjs)

DSH's own `/compact` (a failed one: the scripted summary answers no text). **AR** TB-MEMO-AR (the header's unfinished
count includes an awaiting_review task). TB-MEMO-ST (delivered once, edits and
deletes shown, re-armed), TB-MEMO-DT (failed or another session's compaction does not arm; sessions never see each
other's memos), TB-MEMO-EP (no memos → nothing; a fork's own pad), TB-MEMO-BVA (whole memos that fit; overflow →
newest whole memos within 4000 and "2 omitted").

## Restarts (lifecycle.test.mjs, lifecycle-cases.mjs)

| Id | Rows |
|---|---|
| TB-GOAL-EP-01 (4) | rows disabled; /goal → `fishball-taskboard:goal`, success text names the task board; goal tools invisible; gates.goal ok |
| TB-GOAL-DT-01 (4) | native goal active / paused / blocked → one task + pause goal-import; complete → nothing |
| TB-GOAL-ST-01, ST-02 | import once across a restart; native rows enabled again → manual: no call, no wake, tools work |
| TB-UC-03 | board, memos and switch survive a restart; the revision continues |
| TB-REC-ST-01 (2) | a crash (SIGKILL) with a judgment in flight (receipt reserved) / a continuation queued (intent set) → after the restart pause delivery-unknown, no request resent, no continuation admitted, inbox empty |
| TB-MIG-UC-01, MIG-ST-01 | v1 board into the session chat.json names, nobody else; old file untouched; idempotent |
| TB-MIG-DT-01 (5) | v2 envelope (legacy review, **AR** its task lands awaiting_review at its old progress, old route not carried); no chat.json; a session with no log; chat.json not JSON; no sessionId → quarantined, untouched |
| TB-MIG-AR-ST-01 (5) | **AR** boot 1 the package at the base commit (d6c92160, `git archive`) files reviews on an in_progress 30%, a blocked 80% (progress 100) and a todo task; boot 2 this package: each awaiting_review, progress and review id/version kept, invariant; owner reject → in_progress 30%; boot 3 idempotent; owner confirm of the 100 review → done 100% |