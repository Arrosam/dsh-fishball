# `fishball-taskboard`: a task board for every session, and the turn-end judge

Status: rewritten 2026-11-29 on `general-taskboard` to the approved design
[docs/proposals/general-taskboard/](<../proposals/general-taskboard/README.md>). The earlier
Fishball-only board (one global board, manager-only tools, opt-in auto-update) is replaced. The
package and row keep the name `fishball-taskboard` (npm `fishball-taskboard`, folder
`amenities/taskboard`), by the user's decision.

## 1. What it is

A DSH plugin that works in **any** DSH, for **every** session, and needs no Fishball:
- **One private board per session** (tasks with subtasks, status and progress; memos; pending
  completion reviews), keyed by the DSH session id. A fork or a subagent is another session, with
  its own empty board.
- Every agent gets the board tools for its own session, a short prompt guide, and its memos back
  after a compaction.
- The user views and edits a session's board in that session's **Task board** tab.
- **The turn-end judge** (the "upgraded /goal"): at each eligible turn end, one tool-less request to
  the judge model both patches the board and decides whether to wake the same session with one
  whitelisted continuation (§8). It is **on by default**, globally and per session.
- It **takes over DSH's native /goal** (§9).
- Fishball is optional: when `fishballInstance` is present, its manager session's own board is on
  core's page stream, a save of that board wakes Fishball with what changed, and its open question
  cards count as waiting on the human (§10).

The amenities rule holds: the package depends on its environment (DSH; Fishball only through an
optional `ctx.get('fishballInstance')` lookup) and on no other amenity. It no longer uses
`fishball-shared`.

## 2. Data

Storage domain `taskboard_sessions` (v1), table `boards`, one row per session id:

```
{ board:   { revision, tasks: Task[], memos: Memo[] },       // as before, per session
  reviews: Review[],                                          // pending completion reviews
  control: { enabled, route: 'follow' | {provider, model},   // the session's switch and judge route
             pause: null | {reason, at},                      // latched until an explicit resume
             generation, stall, highWater, credited,          // fences and the progress counter
             intent: null | {state, taskId, …}, last },        // the one continuation; the last judgment
  receipts: [{turnKey, state, at}],                           // the last 64 judged turn ends
  imports:  ['goal:<goalId>', …] }                            // native goals already imported
Task   = { id: 't_<uuid>', parentId, title, note, status: 'todo'|'in_progress'|'blocked'|'awaiting_review'|'done'|'dropped',
           progress: 0–100, createdAt, updatedAt }
Memo   = { id: 'm_<uuid>', text, createdAt, updatedAt }
Review = { reviewId, reviewVersion, taskId, proposedBy: 'tool'|'judge'|'legacy',
           suggestion: {status?: 'done', progress?: 100}, evidence?, createdAt,
           before: {status, progress} }                       // internal: what a reject restores; not shown
```

The domain's global value is `{enabled, legacy}`: the global switch and the legacy-import stamp.
A session that never changed has no row: it reads as an empty board with the defaults. Every change
runs through one queue (a change starts from the previous commit); a write with an unknown outcome
stops all further writes until a restart re-reads.

**Unfinished** = `todo`, `in_progress`, `blocked`, `awaiting_review`. **Actionable** (what a continuation may
target) = `todo`, `in_progress`: a blocked task is not work to continue (the user, 2026-11-28), and a task
awaiting review waits on its owner.

**One state per task** (the user, 2026-11-29: "a task is either awaiting review or in progress; only
after the review is it done"). `awaiting_review` is a status, not a flag beside one: filing a
completion review moves its task there in the same commit (keeping `before`), the owner's confirm
makes it `done` (100% when that was suggested), and a reject or withdrawal puts `before`'s status and
progress back. Either decision is one board revision. A pending review exists exactly while its task
is `awaiting_review`: the owner's save that moves the task on drops the review. Only filing a review
sets the status: no tool, judge patch or owner save may write `awaiting_review` onto another status.

**Limits** (**PENDING (limits)**), in Unicode code points after trimming; every check refuses,
nothing is clamped or cut. The limits bound writes only: loading checks the stored board's
structure (types, unique ids, existing parents, no cycle), so a later, smaller limit never makes an
existing board unreadable:

| Field | Bound |
|---|---|
| task title | 1–200 |
| task note | 0–2000 |
| memo text | 1–4000 |
| tasks | ≤ 500 |
| memos | ≤ 200 |
| depth (top level = 1) | ≤ 5 |
| progress | integer 0–100 |

## 3. The tools

Registered in **every agent's own scope** (on `agent/created`, and for agents already live when the
row starts). Each call resolves the board of `exec.agent.session.id` and refuses
`{ok: false, code: 'no-session'}` unless that agent is still the registry's current agent for its
session. A refusal is the returned value `{ok: false, code, field?}`; the tools never throw (DSH's own
registry still refuses arguments that are not a JSON object).

| Tool | Parameters | Success value |
|---|---|---|
| `taskboard_read` | none | `{ok: true, revision, unfinished, tasks, memos, reviews}` |
| `taskboard_add` | `tasks` (1+ items `{title, note?, status?, progress?, subtasks?}`), `parentId?` | `{ok: true, revision, created: [{id, parentId, title}], reviewRequested?}` |
| `taskboard_update` | `id` and at least one of `title`, `note`, `status`, `progress` | `{ok: true, revision, task, reviewRequested?}` |
| `taskboard_memo` | no `id`: add; `id` + `text`: replace; `id` + `delete: true`: delete | `{ok: true, revision, memo}` / `{…, deleted}` |
| `taskboard_resolve_review` | `{reviewId, expectedReviewVersion, baseRevision, decision: 'reject'}` | `{ok: true, revision, reviewId}` |

- **No entrance completes a task by itself.** A `done` status or 100% progress from `taskboard_add`
  (nested items included) or `taskboard_update` is not written: the rest of the write is applied (an
  added task starts at its other fields, default `todo`/0), the task gets a pending review
  (`reviewRequested: [taskId]`) and becomes `awaiting_review`, all in one revision; the returned
  `task` shows it. Only the board's owner confirms a review, in the UI (§4). The model can withdraw
  one (`reject`: the task returns to its status and progress before); a model `confirm` is refused
  `self-review`. A confirm of a review whose task is no longer awaiting review is `stale`.
- **The agent cannot set or leave awaiting review.** `status: 'awaiting_review'` in an add or update is
  refused `invalid-input` at that status's path. Any `taskboard_update` of a task that is
  `awaiting_review` (title, note, status, progress, a second done) is refused `awaiting-review`
  (field `id`) and changes nothing; only a reject reopens it. (`taskboard_add` does not check the
  parent's status, as before, so subtasks can still be added under it.) A done or 100% for a task
  that is closed or already awaiting review files nothing and writes nothing.
- Codes: `no-session`, `invalid-input`, `not-found`, `limit-reached`, `stale`, `self-review`,
  `awaiting-review`, `board-unavailable`. Field paths as before (`tasks[0].subtasks[1].progress`, `depth`, …).
- The model cannot delete a task (it can set `dropped`); only the user deletes, in the UI.

## 3a. The prompt guide

One section in every agent's system prompt (name `fishball-taskboard`, order
`DEPLOYMENT_PERSONA_PREFIX` + 2). The user asked for it (2026-11-22). Its text is `GUIDE_TEXT` in
`src/guide.js`: keep the session's board current, split multi-part work, update progress in the same
turn, done/100% files a review (the task is then `awaiting_review` until the user decides), and a
`taskboard-continuation` message is not from the user.

## 4. The UI

The **Task board** tab (kind `fishball-taskboard`) is session-scoped: it shows the board of the
session it is mounted in (the slot's `sessionId`), and every request carries `?session=<id>`. The
view and edit modes are unchanged (summary, open rows, condensed closed tasks, Completed group,
memos; Edit/Save/Cancel with stale protection). Each task row shows exactly one status chip
(`data-fishball-status`); **Awaiting review** is that chip (its own violet tone, from DSH's
`--dsw-alias-state-done-primary`, and a tinted card edge), never a second tag beside **In progress**.
An awaiting task is open: a full row with its bar, counted as unfinished and in the summary. In Edit,
the status list offers **Awaiting review** only to a task that already is; the owner may keep it there
(its review stays) or move it on (its review is dropped). A save that sets it on any other task is
refused 400 `invalid-input` at `tasks[i].status`. A **Turn-end judge** screen (button on the board) holds the
switches, the model, the privacy note, the mode, the pause and Resume, the stall count, the
continuation, the last judgment and the pending reviews with Confirm / Reject.

### Routes (DSH `connection.fetch`: owner-only, same-origin; every one takes `?session=<id>`)

A malformed id answers 400 `invalid-input`; an id that is not live, has no row and has no durable log
answers 404 `no-session`.

| Route | Answer |
|---|---|
| `GET /api/fishball-taskboard/board` | `{ok, sessionId, revision, unfinished, tasks, memos, reviews, judgeVersion}` |
| `POST /api/fishball-taskboard/board` | body `{baseRevision, tasks, memos}` as before; `{ok, revision, changed, notified}`; 409 `stale` with `revision` |
| `GET /api/fishball-taskboard/events` | SSE: board frames as GET; `event: judge` `{sessionId, version}` when the judge view changes |
| `POST /api/fishball-taskboard/review` | `{reviewId, expectedReviewVersion, baseRevision, decision: 'confirm'|'reject'}` (the owner's decision); 409 `stale` |
| `GET /api/fishball-taskboard/judge` | `{global:{enabled}, session:{enabled, route}, models, mode, gates, pause, stall:{count, limit}, intent, last}` |
| `POST /api/fishball-taskboard/judge/settings` | exactly one of `{global: bool}`, `{enabled: bool}`, `{route: 'follow'|{provider, model}}` |
| `POST /api/fishball-taskboard/judge/resume` | `{}`: clears the latched pause and the stall count |

POST: items are complete (tasks `{id, parentId, title, note, status, progress}`, memos `{id, text}`;
`createdAt`/`updatedAt` may be sent and are ignored). An id the board has is an edit of that item; an unknown id is a new item and must match
`t_<uuid>` / `m_<uuid>`; a current id the body leaves out is deleted. The tool bounds apply, and a
task's `parentId` must name a task of the body (or be `null`), with no cycle. Client
`createdAt`/`updatedAt` are ignored. A change of order alone is a change. Errors: 400 `invalid-input` or `limit-reached` with the same
`field` paths as the tools (`tasks[2].title`, `tasks[1].id` for a duplicate or malformed new id,
`memos[0].text`, `baseRevision`); unparsable JSON is 400 `invalid-input` with no field. A body equal to the board commits nothing: `changed: false`,
`notified: false`, and nobody is told.

## 5. Telling Fishball after a user save

Only for the Fishball manager's own board, while a compatible core is bound: after a committed save
the row calls `manager.notify({pluginId: 'fishball-taskboard', dedupeKey:
'fishball-taskboard:user-edit:<uuid>', text, wake: true})`, with the text below. Any other session's
save is only saved (`notified: false`, the tab says "Saved.").

```
The user edited your task board in the UI (revision 7):
- deleted task "Old idea" and its 2 subtasks
- changed task "Plan trip": status todo → in_progress; progress 0% → 30%
- added task "Book flights" under "Plan trip"
- added memo "Passport expires in May"
Call taskboard_read for the whole board.
```

Line forms, in this order: deleted tasks (`- deleted task "X"`, or `… and its 1 subtask` / `and its N
subtasks`, N counting every descendant deleted in the same save), then added and changed tasks in
the new board order (`- added task "X"` with ` under "P"` for a subtask; `- changed task "<old
title>": ` and the parts `title "a" → "b"`, `note "a" → "b"`, `status a → b`, `progress a% → b%`,
`moved under "P"` / `moved to the top level`, joined by `; `), then `- reordered the tasks` when the
kept tasks changed order; then memos the same way (`- deleted memo "x"`, `- added memo "x"`,
`- changed memo "a" → "b"`, `- reordered the memos`). A quoted text is JSON-quoted; longer than 160
code points it is its first 160 followed by `…`. After 40 change lines the rest is one
`- …and 1 more change` / `- …and N more changes` line. `notified` is true when `notify` resolves
(any status).

**Delivery and the wake batching (DESIGN §29).** `manager.notify` is core's X10 notice path: a
`wake: true` notice is queued with `Agent.followup` at once, as its own turn (after the running
one, if Fishball is busy). It is not one of the link events core's delivery list batches, so a
user's save is never held for the quiet window or merged into an event batch; and its source kind
is `fishball-notice`, not `user`, so the delivery list's pre-step rule does not pull waiting events
into it either. The notice is durable (core's notify-keys ledger), so a restart before acceptance
delivers it then. **Known gap (core's, not the taskboard's):** while Fishball is running a turn the
notice waits in DSH's inbox as a followup; if the user then presses Stop, DSH clears the inbox and
core, which already counted the notice accepted, does not deliver it again (the limit
`core/src/events/delivery.js` describes for queued followups). The board keeps the change. If `notify` refuses (core missing, closed), the save still stands and the route
answers `notified: false`; the tab then says Fishball was not told.

## 6. The compaction reminder

Per session, in each agent's own scope; otherwise as before:

The row's X2 setup watches successful `compaction/end` events for that agent's own session.
DSH refreshes the scoped runtime-context contribution at model request admission, after automatic
compaction can run. It reads the current board, and dispatch clears the pending trigger. It never
wakes the manager or puts memos in the system prompt. DSH may keep the now-superseded snapshot in
the conversation history, but it is not contributed again on ordinary requests. Setup can recover
a pending compaction from the journal if there has not yet been a settled model attempt.

**Task board memos (your own notes)** frames the entries as data and lists them by newest creation
first. DSH escapes its reserved runtime-context closing delimiter in the model-facing envelope.
The memo section’s 4,000 Unicode character budget includes its framing and the unfinished-task count
(with a `taskboard_read` pointer). Only whole memos fit; the block reports how many were omitted.
An empty memo pad contributes nothing, even with unfinished tasks. This is on by default and has no
UI setting.

## 7. Without Fishball

Everything above works without Fishball. Nothing is logged about a missing core.

## 8. The turn-end judge

The design is [goal-continuation.md](<../proposals/general-taskboard/goal-continuation.md>) and
[host-contract.md](<../proposals/general-taskboard/host-contract.md>); this section says what the
code does.

**When.** On every `turn/end` of a live root session's own turn (not a subagent session, not the
inherited fork prefix), if: automation is available (both launch gates, §9), the global and the
session switch are on, the board is not paused, and storage can write. Otherwise nothing is sent
(`last` says why for a paused board and the skips below; an off switch records nothing). It runs on
empty and all-closed boards and on the final turn too. Opening the panel, installing, adding a task
or resuming triggers no judgment.

**Skips (no call):** no final text (an interrupted, tool-ended or empty final message, max-tokens),
more input already queued (`busy`: the next turn's end is judged), the route unknown or not
callable (`route-unknown`, `model-unavailable`, `input-budget`), a duplicate turn key.
**Stops (a latched pause, no call):** the user's Stop (`interrupt`); a turn error (`error`) or a
quota / rate-limit failure (`quota`); a pending native question or permission in the session's log,
or an open Fishball question card for the manager (`waiting`).

**The request.** The turn's one receipt is reserved durably first (a restart never sends twice). Then
one tool-less request, without session identity, through DSH's own LLM service (no agent loop, no
retry; input ≤ 8,192 by a byte bound, 30 s). The visible answer is capped at 1,024 tokens. Reasoning
is turned off where the model offers that; a model that always reasons gets an 8,192-token output cap
(reasoning headroom plus the answer, the user's decision of 2026-11-29: the lab model otherwise ended
every judgment at max-tokens), so such a judgment costs more. Route: the provider/model of
the turn's final assistant message (default `follow`), or the user's pinned route; never another
model. Content: the fixed protocol prompt and `{version: 1, turnKey, baseRevision, finalText,
tasks}` with the **whole** task tree (closed and unrelated tasks and notes included, parents
before children; a task under review has status `awaiting_review`, there is no separate flag). Not sent: memos, history, reasoning, tool output,
attachments, other sessions.

**The response** must be one JSON object with exactly `{version, turnKey, baseRevision, patch,
decision, reason, targetTaskId, continuationText}`, echoing version, key and revision. Checked
locally (`src/judge-protocol.js`); anything else (a fence, prose, a duplicate key, an unknown or
missing field, a stale revision, a row on an unknown, closed or `awaiting_review` task or twice on one task, more than
20 rows, an `evidenceQuote` that is not an exact substring of the final text, a `progress` that the
quote does not state as `N%`, a `noteAppend` outside the quote, a `receiptId` the host did not
record for this turn, a target that is not actionable after the patch (awaiting review included) or that the patch sends to review, a
continuation text other than the two whitelisted sentences, a stop with a target or text, a
reason that does not belong to the decision) rejects the **whole** response: no write, no wake,
no retry (`last.outcome: 'rejected'`).

**Accepting** is one store commit and at most one board revision: the patch rows (done/100% become
reviews, `proposedBy: 'judge'`, their tasks `awaiting_review`),
the progress count, the decision and the one continuation intent. `stop / wait-human` latches
`wait-human`.

**No-progress pause.** Each accepted judgment (human turn, board turn, final stop) is one count. It
resets only when a task actionable at the turn's start got a committed net forward move this turn
(todo → in progress, or progress above its high-water mark; by this turn's own tool or this
judgment's patch) **and** the turn has a successful call of a non-board tool (its own receipt,
credited once). A title/note change, a review request (to `awaiting_review`), a reject back to the
earlier state, a new task or the user's edit never resets
it. The third count in a row latches `stall` even if the decision was continue. No total cap.

**The continuation.** An accepted continue, when the session is idle with nothing queued, sends one
`followup` with source `{kind: 'taskboard-continuation', taskId, turnKey}` and the text
"<whitelisted sentence>\n<taskId>". Human first:
1. A human message queued or inserted while the continuation waits withdraws it (by its own id) and
   latches `human`; one inserted while a judgment is in flight latches `human` and the result is
   discarded (the generation moved).
2. At `agent/pre-step` the continuation is kept only while its reservation is live and valid
   (generation, revision, target actionable, switches on, nothing human claimed or queued).
   Otherwise it is stripped from the step, and every other claimed message runs as it would have.
3. An always-empty required prompt context, evaluated by `refreshContext` after `prepareRequest`
   and right before the step's input is written, checks again: a human message that arrived in that
   window stops the step (`cancel(hook, {keepInbox: true})`), hands the step's other claimed input
   back in order, and sends one empty wake marker of the board's own (stripped at the next claim) so
   the loop starts the next turn, which claims the human message. The continuation never reaches
   history in that case.
An explicit **Resume** clears the latch and the count; the next normal turn end is the next
judgment. Nothing is replayed.

**Privacy note** (the settings, verbatim): "When on, at each eligible turn end this sends this
turn's final reply and this session's complete task tree — including closed tasks, tasks unrelated
to this turn, and task notes — to the judge model. It does not send separate memos, conversation
history, attachments, reasoning or tool output. … Each judgment is a separate model call and costs
usage even when it does not wake the session."

## 9. Taking over /goal, and the launch gates

[goal-takeover.md](<../proposals/general-taskboard/goal-takeover.md>). On DSH 0.2.2-rc.3:
- The bundle patch disables `goal-round-driver` (the only native component that wakes a session for a
  goal) and `ui-goal` (the Web Goal bar). The umbrella's patch repeats both.
- `/goal` and the goal tools are mounted inside agent presets (one config value per preset, not
  addressable row by row), so in every agent's own scope the row shadows `/goal` with a stand-in
  that points to the task board, denies `get_goal`/`create_goal`/`update_goal`, and blanks their
  `tool:goal` guidance.
- The `goal` service stays: preset rows inject it, and removing it would refuse every new agent.
  Its owner RPC writes (`goals/create`, …) therefore remain possible, but nothing can run them.
- A live session's active, paused or blocked native goal is imported once (by goal id) as one task
  and latches `goal-import`; a complete goal stays native history.

**Gates.** `gates.goal` holds when the loader shows both native rows disabled and every agent
resolves `/goal` to the stand-in and no goal tool. `gates.humanFirst` holds on the agent loop
version whose admission order the fences were verified against (`0.2.2-rc.3`). If either fails,
`mode: 'manual'`: no judgment and no wake; the board, tools and UI work as usual, and the panel
lists what is missing.

## 10. Fishball, and the legacy board

- Core's page stream topic `fishball-taskboard` carries the **manager session's** board: frames
  `{sessionId, board, judgeVersion}`. The tab uses it only when the frame names its own session;
  otherwise it opens the row's own `/events?session=`.
- **Migration.** The old global board (domain `fishball_taskboard`, v1 board or v2 `{board, auto}`)
  is imported once into the session named by core's record `<home>/fishball/chat.json`, only when
  that session's durable log is read cold and names the same id, and only into an empty board.
  Pending old reviews become reviews (`proposedBy: 'legacy'`), their tasks `awaiting_review`; old automation settings are not
  carried over. Otherwise nothing is imported and the old data is left untouched (`legacy.state:
  'quarantined'` with the reason). The old domain is never written.
- **Awaiting-review migration** (2026-11-29). At every start, before the tools and routes read a row,
  each stored row with a review filed before `awaiting_review` existed (no `before` record) moves
  that review's task to `awaiting_review`, keeping its status and progress at that time for a
  reject. A review the old rules could no longer confirm is dropped instead: its task is gone or
  closed, or changed since the review was filed (its old `snapshot` differs). A row where a task
  moved gets one revision; a converted review is never converted again.
- **One-way upgrade.** The storage domain stays v1: the new status is new data in the same shape. A
  build from before this change refuses a row holding an `awaiting_review` task (its read check
  knows only the old statuses), so going back needs the owner to resolve those reviews first. A
  domain version bump would not help: an older build would then refuse to open the whole domain.