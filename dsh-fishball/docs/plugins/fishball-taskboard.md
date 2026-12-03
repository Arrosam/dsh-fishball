# `fishball-taskboard`: Fishball's task board, with task-scoped sessions and wakes

Status: rewritten 2026-11-29 on `fishball-task-scopes` to the approved
[task-scope proposal](<../proposals/task-scopes/README.md>) and its [cutover](<../proposals/task-scopes/cutover.md>),
with the user's decision on `in_progress` of the same day (§3.1). It **replaces** the general version
(one board per session, the turn-end judge, the /goal takeover). Package, folder and row keep the name
`fishball-taskboard` (`amenities/taskboard`).

## 1. What it is

- **One board, Fishball's own.** One durable board per Fishball profile. Its tools, guide and memo
  restore exist only in the Fishball manager's scope (`manager.registerSetup`). No other DSH session
  has a board, a tool, a tab or a judge. Without a compatible `fishballInstance` (apiVersion 2) the
  row is inert: no tools, no timers, no model calls, and its routes answer 503 `board-unavailable`.
- **Sessions under tasks.** Fishball attaches managed sessions to tasks (`taskboard_attach`). A
  session is identified by `(targetId, endpointEpoch, sessionId)`: core's local target id and epoch
  and the remote root session id. It may serve several tasks; it is shown under each.
- **Host-enforced statuses** (§3.1). No model approves or infers a transition.
- **Per-task wakes** (§5): a task that is `in_progress` and has no attached session
  confirmed running (or waiting for the owner) wakes Fishball. A `todo` task never wakes it (the user,
  2026-12-02), with or without a routine; the owner's Reopen sends its own one-time wake. No fleet-wide "all sessions stopped" rule.
- **Routines** (§6): per-task frequency, duration, expiry.
- **Auto-update** (§7): when an attached session returns, one tool-less request, with a model the owner
  picked from Fishball's own DSH, records progress and notes on that session's tasks only. Never a status.
- **Native /goal is no longer taken over**: the bundle patches no longer disable the goal driver or bar.

## 2. Data

Storage domain `fishball_task_scopes` (v1), one global value, written through one queue (a change
starts from the previous commit; a write with an unknown outcome stops all later writes until a restart):

```
{ revision,                         // +1 per committed change
  tasks:  Task[], memos: Memo[],
  bindings: Binding[],              // active and closed attachments (closed kept as history, bounded)
  routines: { [taskId]: Routine },
  wakes:  { [taskId]: WakeState },  // issued instants, last stop key, expired period
  stops:  '<managerSessionId>|<seq>' | null,  // the last manager stop evaluated (dedupe)
  heldStop: same | null,            // a stop that arrived while delivery was held; used when it opens
  outbox: [{noticeId, taskIds, text, wake, unconfirmed?}],  // reserved notices until core accepts them (same dedupe key on retry)
  receipts: string[],               // return receipts already handled (dedupe across restarts; latest 64)
  paused: null | { reason: 'owner-stop', at },// owner Stop of Fishball latches automatic delivery
  updater: { model: null | { provider, model } },
  timeZone: string | null,          // owner's IANA zone (last sent by the owner's page), else the host's
  imported: null | { source, sourceRevision, fingerprint, at },
  cutover: null | { state: 'empty'|'imported'|'conflict', why?, at },  // set once the cutover (§8) ran
  cutoverBlocked: null | { why, at },  // the cutover could not run yet (no ownership proof, unreadable source); retried at each start
  activity: { [taskId]: Activity[] } }  // Activity = {at, kind, text}; latest 20 per task, newest first
Task    = { id: 't_<uuid>', parentId, title, note, status, progress, version, createdAt, updatedAt,
            blockedReason?: 'routine_expired' | 'waiting_for_owner', hold?: true }   // hold: imported, not yet enabled
Binding = { bindingId, taskId, targetId, endpointEpoch, sessionId, title, attachedAt,
            endedAt: null | number, endReason: null | 'detached'|'released'|'retired'|'deleted'|'dropped'|'closed',
            lastReport?: { at, outcome, text, truncated } }
Routine = { maxWakesPerDay: int ≥ 1 | null, minIntervalSeconds: int ≥ 1 | null,
            durationSeconds: int ≥ 1 | null (null = unlimited), startAt, expiresAt | null, period }
WakeState = { issued: number[] (epoch ms, latest 64), stopKey?: string, edge?: number,
              expiredPeriod?: number }
```

There is no review record or queue (the user, 2026-11-29: "updates from the automatic judgment
should just be applied to the board directly; there's no need to ask here again"). Every change the
host rules allow applies at once, from Fishball, the owner or the auto-update; nothing waits for the
owner's confirmation. `awaiting_review` is an ordinary status meaning "waiting for the owner", which
the owner (or Fishball) changes like any other.

Statuses: `todo`, `in_progress`, `blocked`, `awaiting_review`, `done`, `dropped`. New tasks start
`todo`. Limits: title 1–200, note 0–2000, memo 1–4000, ≤ 500 tasks, ≤ 200 memos, depth ≤ 5,
progress integer 0–100. `version` starts at 1 and rises with every change of that task.

### Session state

Each active binding has a **state**, never stored as a task status:
- `running`: the connector's `sessions_list` summary of the managed root reports its root turn running
  (`running` true) or any of its direct subagents running (`runningSubagents` above 0): the same
  source and the same rule as the sidebar's running list (fishball-shared `sessionRunning`, DSH's
  spinner rule, 2026-11-29). A root whose own turn ended while its subagents still work stays
  `running`, so it holds its task `in_progress` and does not wake Fishball; a connector without
  `runningSubagents` reads 0;
- `waiting` (2026-11-30): the summary's `pendingInteraction` is true: the session waits on the owner
  (a question, plan review or permission prompt; fishball-shared `sessionWaiting`). Waiting beats
  running, as DSH's amber warning dot beats its spinner (Rows.tsx `sessionStatuses`), so such a
  session is never also `running`. It holds its tasks `blocked` (§3.1 rule 0) and never wakes Fishball,
  which gets the question through its normal channel;
- `idle`: connected, still managed by this Fishball, not running or waiting (or its `turn-finished` was just seen);
- `unknown`: the target is not connected, its epoch retired, or no answer yet.
A managed-sessions read (`sessions_list` through core's target-bound bridge) that no longer lists
the session closes its bindings with reason `released` (release, take-back or deletion). A binding
closes with `retired` only on proof that its epoch is gone: its target is connected on another
endpoint epoch. A missing target or a failed read proves nothing; the binding stays, `unknown`.
The owner's Drop closes a task's bindings with `dropped` (§3.1); `taskboard_detach` closes one with `detached`.
`deleted` appears only on boards saved before the owner's hard delete was removed (2026-11-30).

## 3. Tools (Fishball's manager scope only)

A refusal is the returned value `{ok: false, code, …}`; tools never throw. Every successful write
returns the new `revision`.

| Tool | Parameters | Success |
|---|---|---|
| `taskboard_read` | `taskIds?` (subset) | `{ok, revision, managerSessionId, timeZone, now, paused, updater, imported, cutoverBlocked, targets:[{targetId, name, state}], unassigned:[{targetId, sessionId, title, state}], unfinished, memos, tasks:[TaskView]}` |
| `taskboard_add` | `tasks` (1+ `{title, note?, status?, progress?, subtasks?}`), `parentId?` | `{ok, revision, created:[{id, parentId, title}]}` |
| `taskboard_update` | `id`, at least one of `title, note, status, progress`, `expectedVersion?`, `block?` (required with `status: blocked`) | `{ok, revision, task}` |
| `taskboard_memo` | `id?`, `text?`, `delete?`: no `id` adds a memo (`text`); `id` + `text` replaces its text; `id` + `delete: true` deletes it | `{ok, revision, memo}`; a delete answers `{ok, revision, deleted: id}` |
| `taskboard_attach` | `taskId`, `sessionId`, `target?` (targetId or target name; optional when exactly one target is connected), `expectedVersion?` | `{ok, revision, bindingId, sessionState, from, to}` |
| `taskboard_detach` | `taskId`, `bindingId` | `{ok, revision, closed: bool}` |
| `taskboard_set_routine` | `taskId`, `expectedVersion?`, and either `clear: true` or `maxWakesPerDay?`, `minIntervalSeconds?`, `durationSeconds?` / `unlimited: true`, `renew?` | `{ok, revision, routine, timeZone, today:{date, used, limit}, nextAt?, task}` |

TaskView = Task + `sessions:[{bindingId, targetId, endpointEpoch, sessionId, title, state, shared, lastReport?}]`,
`allowed` (the statuses a manual change may pick now, §3.1; `[]` while locked), `lock?` (`{code, hint}` while a
waiting, running or unknown session locks the status), `routine?` (with `today: {date, used, limit}`), `wake: {state, reason, nextAt?, lastAt?}`
(`state` `waiting-for-owner` while an attached session waits, the card's "Waiting for you"; `reason` is the state, or
`daily-limit` / `min-interval` / `next-day` while a routine holds it; `delivery: 'unconfirmed'` while a reserved
wake was not accepted by core), `activity`. `unassigned` lists the managed sessions the connected targets list
now that are attached to no task (shown, never turned into tasks). `unfinished` counts tasks not `done`/`dropped`.
In the view `imported` also carries `held`, the number of tasks still held.

`taskboard_add` refuses an initial status other than `todo` (`INITIAL_STATUS_MUST_BE_TODO`).
`taskboard_attach` verifies with a fresh managed-sessions read that the session exists on that target
and is managed by this Fishball (`SESSION_NOT_MANAGED`; `TARGET_UNAVAILABLE` when the target is not
connected; `TARGET_AMBIGUOUS` when `target` is omitted and not exactly one is connected). An
already-active pair is a no-op (same `bindingId`). Detach never stops, releases or restarts the
session; a closed or unknown binding is a no-op (`closed: false`).

### Authored blocks

A `taskboard_update` with `status: 'blocked'` requires `block: {reason, hook}`. The reason is a nonempty string of at most 500 Unicode characters after trimming. The hook is exactly one of:

- `{kind: 'time', at}`: a future epoch millisecond timestamp or an ISO 8601 time with an explicit zone offset. It resolves when that instant is reached.
- `{kind: 'dependency', taskId}`: an existing task that is not already done. It resolves when that task becomes `done`. Self-dependencies and dependency cycles are refused.
- `{kind: 'userFeedback'}`: requires an answer from the owner.

Time and dependency hooks return the task to `todo` and reserve one unblock notice. The hook belongs to this block, not to an attached session; host status observation does not replace it. Leaving `blocked` clears the hook. The stored `block` is optional: legacy rows and native waiting and routine-expiry blocks retain their existing behavior and need no migration.

### 3.1 Status rules (host code; the same rules for every manual change)

The user's decisions: `in_progress` is host-derived (2026-11-29); so is `blocked` while a session
waits for the owner (2026-11-30: "on the task board it counts as blocked"); one status table for
every move (2026-11-30). **Open** statuses: `todo`, `in_progress`, `blocked`, `awaiting_review`.
**Closed**: `done`, `dropped`. **Closing detaches every session** (the user, 2026-11-30: "As soon as a
task enters done or dropped, automatically detach ALL its sessions, even if they are still running.
Stop the ones that can be stopped before detaching. Detaching also releases them from Fishball at
the same time."): every way a task becomes `done` or `dropped` (Fishball's `taskboard_update`, the
owner's Drop and Approve, the host's sweep) runs one shared close (`close.js`, `service.closeTask`):
for each attached session, in order, `session_stop`, detach (one commit with the status change),
`session_release`; the task is held meanwhile (no wake, no host-forced status, no expiry), so the stops
cannot move it under the closer. A session that also
serves another **open** task is only detached (its work goes on; kept from the owner's Drop). A
stop or release that fails (the session unreachable, a refusal) still closes the task and detaches the
session; the result names its outcome (`released`, `stopped`, `detached`, `failed`) and Fishball gets
a notice naming it. So a closed task never has attachments, attaching to one is refused `TASK_CLOSED`,
and a reopened task starts with no session. At start, and whenever a target connects, the host sweeps any
closed task that still has attachments on a connected target (a board saved before this rule) through
the same close; Reopen of such a task sweeps it first.

| From | By hand (Fishball's `taskboard_update`) | By the owner (board) | By the host |
|---|---|---|---|
| `todo` | `dropped` | Drop → `dropped` | → `in_progress` (attach, or a running session); → `blocked` (a waiting session) |
| `in_progress` | `blocked`, `awaiting_review` (rule 4); `done`, `dropped` (always: closing) | Drop → `dropped` | → `blocked` (a waiting session, or routine expiry) |
| `blocked` | `awaiting_review`, `done`, `dropped` | Drop → `dropped` | → `todo` (explicit hook resolves); without an explicit hook, → `in_progress` (running session or end of a wait), or a waiting session sets reason `waiting_for_owner` |
| `awaiting_review` | `done`, `dropped` | Approve → `done`; Drop → `dropped` | → `in_progress` (a running session: rework); → `blocked` (a waiting session) |
| `done` | `dropped` | Reopen → `todo` (instruction required) | none |
| `dropped` | `done` | Reopen → `todo` (instruction required) | none |

Nothing else is allowed. In words: any status may become `dropped`; any but `todo` may become
`done`; only `in_progress` and `blocked` may become `awaiting_review`; only
`in_progress` may become `blocked` by hand (`todo` leaves by hand only to `dropped`); `in_progress` is never set by hand.

0. **Waiting forces `blocked`.** While any attached session is `waiting`, each open task it is
   attached to without an authored block becomes `blocked` with `blockedReason: 'waiting_for_owner'`
   and stays there; waiting beats running (one waiting, one running: `blocked`). When no
   attached session waits any more and none is `unknown`, the task returns to `in_progress` and the
   usual rules apply (with nothing running it wakes Fishball; an unknown session moves nothing, so the
   task stays blocked until its state is known). A routine that expired meanwhile is applied once
   the wait has ended (§6).
1. **Running forces `in_progress`.** Whenever an attached session is confirmed `running`, each open
   task it is attached to that is not `in_progress` and has no authored block becomes `in_progress`
   (including a legacy or expired block and `awaiting_review` for rework), and stays there while any
   attached session runs, unless one waits (rule 0).
2. **Nobody sets `in_progress` by hand.** A manual `in_progress` is refused: from `todo`
   `START_VIA_ATTACH`, from any other status `IN_PROGRESS_VIA_RUNNING_SESSION`.
3. **Attaching starts a `todo` task.** A verified attach to a `todo` task records the binding and
   moves the task to `in_progress` in the same commit, even when the session is idle (the user's
   earlier rule; such a task then wakes Fishball until a session runs or the status changes).
   Attaching to any other status records the binding only; rules 0 and 1 still apply.
4. **Leaving `in_progress`** by hand to `blocked` or `awaiting_review` needs every attached session
   stopped: refused `SESSIONS_STILL_RUNNING` (with `sessions`) while one runs, and
   `SESSION_STATE_UNKNOWN` while one is unknown (detach it, or wait). `done` and `dropped` are allowed
   at any time from the statuses the table lists: closing stops and detaches the sessions first.
5. **Manual moves follow the table**; any other target is `STATUS_TRANSITION_NOT_ALLOWED`.

   **Precedence of refusals:** a requested `in_progress` is always `START_VIA_ATTACH` (from `todo`) or
   `IN_PROGRESS_VIA_RUNNING_SESSION`. Otherwise, on an open task, while any attached session waits,
   **every** manual change except closing (`done`, `dropped`) is refused `SESSIONS_WAITING_FOR_OWNER` (with `sessions`; rule 0 holds or
   is about to force `blocked`); then, while any runs, `SESSIONS_STILL_RUNNING` (with `sessions`;
   rule 1); an unknown session blocks only a change out of `in_progress` (`SESSION_STATE_UNKNOWN`);
   then the table's own `STATUS_TRANSITION_NOT_ALLOWED` (e.g. `in_progress → todo`). A closed task
   has no sessions, so no lock; `allowed` under a lock lists only the closing targets.
   Routes answer transition refusals and `stale` with HTTP 409.
6. Writing the current status is a no-op. Losing the last attachment never rewinds a status.

A refusal carries `{ok: false, code, taskId, from, to, allowed, hint}`; `allowed` lists the statuses
this task may be set to now (never `in_progress`), and `hint` says how to recover. A refused write
changes nothing (no partial edit, no wake, no revision). A stale `expectedVersion` is `stale`.

An allowed change applies in the same commit, whoever makes it: Fishball's `done` is done at once
and files nothing; `awaiting_review` only records the status (no snapshot, no review record); the
owner answers in chat and Fishball changes it like any other status.

**The owner's Drop, Approve and Reopen** (the user, 2026-11-30; Approve: the approved design
[docs/proposals/taskboard-approve/](<../proposals/taskboard-approve/README.md>)) are the owner's only task writes (§4):
- **Drop** (an open task, `POST …/drop {taskId, expectedVersion}`): the shared close of §3.1: the host
  stops every session attached to the task through core's per-target bridge (`session_stop`, which
  stops the session's turn, subagents and background jobs), detaches it, then gives it back
  (`session_release`), both calls with a fixed reason; a session that also serves another **open** task is only
  detached (its work for that task goes on). A session that cannot be stopped or released (target
  offline, a refusal) is still detached and the drop proceeds; the board's outcome line and Fishball's
  notice name it (both rules: the user's decision, 2026-11-30). A session stopped but not released
  is reported `stopped`. Drops run one at a time, and none starts while the board cannot be written
  (`board-unavailable`), so no stop goes unrecorded. A session attached while the drop ran is only
  detached and listed so. A task the host holds `blocked` because an attached session waits on the
  owner (rule 0) is dropped like any open task: Drop is the owner's own answer, so the wait does not
  lock it as it locks Fishball's manual changes; the waiting session is stopped (which withdraws its
  pending question, plan review or permission prompt) and released as usual. If Fishball closed the task meanwhile, the task keeps its status, its
  attachments still close, Fishball is told what was done to them, and the owner gets
  `STATUS_TRANSITION_NOT_ALLOWED` carrying `sessions`. Then one commit:
  every attachment of the task closed (`dropped`), status `dropped`, an `owner` activity line, and
  one notice to Fishball (`wake: false`) naming each session and what happened to it. Subtasks are
  unchanged. Refusals: `invalid-input`, `not-found`, `stale`, and `STATUS_TRANSITION_NOT_ALLOWED`
  for a done or dropped task (also when Fishball closed it while the sessions were being stopped).
- **Reopen** (a `done` or `dropped` task, `POST …/reopen {taskId, expectedVersion, instruction}`):
  status `todo` with no session attached (a closed task has none, §3.1), an `owner` activity line, and
  the owner's one-time wake reserved in the same commit: the `todo` wake entry, then the owner's
  instruction JSON-quoted on its own line. Since a `todo` task never wakes Fishball (§5), this is the
  only wake the reopened task sends until a session is attached. It is debited like any wake (today's count, the next
  interval) but not held by the routine's gates, and is retired unsent only if the task is closed again first. `instruction`: required (the user, 2026-11-30: a reopen says why and how to go on), one line, 1 to 500
  code points after trimming; missing, blank, multi-line or longer is `invalid-input` field `instruction`. An open task is refused
  `STATUS_TRANSITION_NOT_ALLOWED`.
- **Approve** (an `awaiting_review` task, `POST …/approve {taskId, expectedVersion}`): the shared close
  of §3.1 to `done`, exactly as Drop's to `dropped`: every attached session is stopped, detached and
  released (fixed reason), a session that also serves another **open** task is only detached, and one
  that cannot be stopped or released is still detached and named in the answer, the owner's line and
  Fishball's notice. A running or waiting session does not refuse it (closing is allowed under every
  lock; the close stops that session first). Then one commit: every attachment closed (`closed`),
  status `done`, an `owner` activity line (`approved by the owner`, then each session's outcome), and
  one notice to Fishball (`wake: false`) whose first line is exactly: `Task board: Owner approved
  "<title>" (task <id>). Task is done. This is information only; no further work is requested.` (the
  title JSON-quoted), followed by one line per session naming what happened to it (none when no
  session was attached). It never wakes Fishball or asks for work. No confirmation, no note, no undo
  (Reopen covers it), no bulk approve. Refusals, checked before any session is stopped:
  `invalid-input`, `not-found`, `stale`, and `STATUS_TRANSITION_NOT_ALLOWED` when the task is not
  `awaiting_review` (rules 0/1 move an awaiting-review task with a running or waiting session at once,
  so that is the usual answer then). If Fishball changed the task while its sessions were being
  stopped, the task keeps its status, its attachments still close, Fishball is told what was done to
  them, and the owner gets `STATUS_TRANSITION_NOT_ALLOWED` carrying `sessions` (as Drop's).
- There is no hard delete: an abandoned task is dropped and keeps its history.

## 4. The UI (Fishball page only)

The right-sidebar **Task board** tab and its header entry appear only on the Fishball manager's
conversation (the page stream's frame names `managerSessionId`); another session's tab says the task
board belongs to Fishball and shows no data. **The board is read-only** (the user, 2026-11-30): there
is no task detail, no edit mode, no routine form and no hard delete. Tasks, notes, statuses and
routines are set by Fishball with its tools; the owner tells Fishball in chat. Approved design:
[docs/proposals/taskboard-quotes/](<../proposals/taskboard-quotes/README.md>), with the user's later
change to the summary.

- **Summary.** One compact stacked bar of the **open** tasks, a segment per status in the order in
  progress, blocked, awaiting review, to do, each as wide as its share; `done` and `dropped` are not
  counted. A one-line legend gives the nonzero counts. Below it, the **average progress of open
  tasks**: the rounded mean of the same tasks' reported progress, each task once (parents and
  children alike; a new task's 0 counts). With no open task: a full green bar, the smiling fish of the
  instance's onboarding welcome and "Well done, board clean", without the average.
- **A card** (open work; closed-subtree roots condense into the collapsed **Completed** group): title,
  status, progress (open only), an **activation limit** chip only when the routine sets a gate
  ("≤ 3 wakes/day", "≥ 4h apart", or both; no chip otherwise), and what keeps the task going: "1
  session running" / "N sessions running" (running confirmed in this snapshot; idle and unknown never
  count), else the host's wake line; a held or expired wake stays beside running work. Every attached
  session is listed (`S-…` short id, title, running / waiting for you / idle / unknown, shared).
  While an attached session waits on the owner the chip reads blocked and the wake line reads "Waiting
  for you", beside any running work.
- **Quote.** A card's title is one native button with a quote mark at the card's top right; a click on
  the card's plain parts, Enter or Space quotes the task into Fishball's composer through DSH's own
  session action `inputActions.insertQuote(text, summary)` (the one DSH's selection Quote calls): the
  text is `JSON.stringify({id, title})`, the summary `{label: "Task", title, detail: id, body: text}`.
  DSH owns the draft (several removable quotes, undo, persistence) and serializes each quote's text
  as a Markdown blockquote of the sent message. A click never sends, never navigates and never
  changes the task; a refusal says "Can't add a quote to this composer right now." Fishball's guide
  says how to read such a quote (§3).
- **Drop** (open cards) and **Reopen** (closed tasks, in Completed or as a closed parent): a quiet
  icon button that becomes **Cancel** in the very same slot while its short confirmation (Drop) or
  its one-line "Why reopen / how to continue (required)" field (Reopen, disabled while it is blank; Enter confirms, Escape
  cancels) is open (§3.1).
- **Approve** (awaiting-review cards only): a labeled outline button immediately left of Drop. One
  click approves (§3.1); it is a native button outside the title's quote button, so it never quotes
  and leaves the composer draft untouched. Success shows "Approved: <title>." at the top of the board
  and the task moves to Completed; focus moves to the board heading. When a session could not be
  stopped, the line says so for the approval: "Approved: <title>. These sessions could not be stopped
  and were only detached: <ids>. Fishball has been told." (Drop's says "Task dropped. …"). A refusal
  shows the board's error line (stale: "the board changed meanwhile"; otherwise the code and hint).
- **Settings** (unchanged): an icon-only gear in the board header's top-right corner opens the
  auto-update model picker (with its privacy note), the paused-by-Stop state with Resume, and the
  import notice with **Enable imported tasks**; its way back, an icon-only close "Back to task board",
  sits in that same corner at the same size (the user, 2026-11-29: after a click the eyes stay where
  they clicked, so the way back must be right there).

### Routes (owner-only `connection.fetch`; no session parameter)

| Route | Body → answer |
|---|---|
| `GET /api/fishball-taskboard/board?tz=<IANA>` | the board view (the same value as `taskboard_read` of the whole board); a valid `tz` is stored as the owner's zone |
| `POST /api/fishball-taskboard/approve` | `{taskId, expectedVersion}` → `{ok, revision, task, sessions}` as Drop's (§3.1) |
| `POST /api/fishball-taskboard/drop` | `{taskId, expectedVersion}` → `{ok, revision, task, sessions:[{bindingId, sessionId, targetId, outcome}]}` with outcome `released`, `stopped`, `detached` or `failed` (§3.1) |
| `POST /api/fishball-taskboard/reopen` | `{taskId, expectedVersion, instruction}` → `{ok, revision, task}` (§3.1) |
| `POST /api/fishball-taskboard/settings` | exactly one of `{updaterModel: null|{provider, model}}`, `{resume: true}`, `{enableImported: true}` |
| `GET /api/fishball-taskboard/models` | `{ok, models:[{provider, model, providerName, name}]}` (Fishball's own DSH catalog) |
| `GET /api/fishball-taskboard/events` | SSE board frames (fallback when the page stream is absent): each frame is the board view itself, carrying `managerSessionId` at its top level (the page stream's frame wraps it as `{managerSessionId, board}`) |

Errors: 400 `invalid-input`/`limit-reached` with `field`; 409 `stale` and the transition codes of §3.1;
503 `board-unavailable` without compatible core. The board is also the page-stream topic
`fishball-taskboard`, frame `{managerSessionId, board}`.

## 5. Waking Fishball

**Eligible task** = status `in_progress`, no import `hold`, routine not expired, no attached
session `running` or `waiting`, and no attached session `unknown` (unknown never wakes, and never
auto-switches). A task blocked because a session waits never wakes Fishball: the question reaches it
through its normal channel; when the wait ends the task returns to `in_progress` (an edge) and wakes
by the rules below if nothing runs.
Zero attachments counts as zero running. `todo` (the user, 2026-12-02: whatever its routine), `blocked`,
`awaiting_review`, `done`, `dropped` never wake. The owner's Reopen (§4) is the one exception: one wake
for that reopen only, carrying the instruction.

**When:** Fishball must be idle (its manager agent not running), not paused by the owner, and with no
open question card. Triggers:
- **Fishball stop.** Every ordinary manager `turn/end` (not an owner Stop) evaluates every eligible task
  **without** a routine and wakes them again: no cap, no cooldown. The stop is deduplicated by
  `managerSessionId:seq`; a replay of the same stop issues nothing.
- **Edges.** A task becoming eligible (create, attach/detach, status/routine change, an attached
  session's return, a binding closed) while Fishball is idle wakes it once per edge.
- **Routine timers** (§6).
Simultaneous tasks share **one** notice (`manager.notify`, `wake: true`) with one entry per task; each
entry's fixed text comes from the task's status at issue:
- `todo` (only in the owner's Reopen wake): "Attach a managed session to this task (taskboard_attach) to start it; the host moves it to in_progress on attach, and you cannot set in_progress yourself. A todo task does not wake you again. You may also mark it dropped."
- `in_progress`: "No attached session is running. Mark this task blocked, awaiting_review, done or dropped, or prompt its attached session(s) to continue (a running session keeps the task in_progress)." With no attachment: "…Attach a session first if continuing."

Titles, notes and reports are quoted data. **Owner Stop**: a manager `turn/end` aborted by the user
latches `paused`; nothing is delivered until the owner's next own message to Fishball or Resume.
**Returns**: a managed session's `turn-finished` for a session attached to any task is intercepted
(`events.intercept`), so core does not wake Fishball for it; its report reaches Fishball as a held
notice (admitted at its next turn) and as the binding's `lastReport`. Unattached sessions keep core's
ordinary handling.

## 6. Routines

`maxWakesPerDay` (count of issued wakes in the owner's local calendar day, resetting at local
midnight) and/or `minIntervalSeconds` (elapsed time since the last issued wake); when both are set,
both must hold (equality passes). At least one is required. `durationSeconds` gives `expiresAt = startAt +
duration`; `unlimited` means no expiry. Opportunities:
- an **edge** (§5) may use a remaining slot as soon as both gates pass, else it waits for the earliest
  boundary where they do;
- while a task stays eligible after a wake (nobody changed anything), the next opportunity is
  `lastWake + minInterval` when an interval is set, else the next local midnight;
- a Fishball stop alone does not rearm a routine; sleep accrues at most one opportunity.
Usage is kept as issued instants: editing, clearing, re-adding or renewing never refunds it. An
ordinary edit keeps `startAt`; `renew` restarts the duration (a new `period`).

**Expiry** (at or after `expiresAt`, checked before any wake, after the host-derived statuses of
§3.1): only an `in_progress` task changes status (the status table, the user 2026-11-30): it becomes
`blocked` with `blockedReason: 'routine_expired'`. A `todo`, `blocked` or `awaiting_review` task
keeps its status (a block keeps its reason: who set it is not tracked) and gets the notice only.
While an attached session runs or waits, or the task is still `blocked` for a wait (a session's state
unknown), the expiry waits: when the wait ends the task returns to `in_progress` (rule 0) and is then
blocked for the expiry in the same evaluation, so an expired task is never left in progress without
work. The same holds later in a handled period: a task that is `in_progress` again (a session ran
on it, or a wait ended) is blocked for the expiry again once its sessions stop, without a second notice. Its schedule closes: no further work wakes until the owner
renews or removes the routine. Fishball gets **one** notice per task and period (not counted as a
wake). *Provisional (open with the user):* the `todo` case (status kept, one notice, no more wakes).
`done`/`dropped` tasks expire silently. A routine change raises the task's `version`. Periods only rise: clearing and re-adding a routine starts a
new period, never one whose expiry was already handled.

## 7. Auto-update

On a trusted `turn-finished` (`events.observeTurnFinished`) of a session with active bindings:
- only the tasks bound **at that moment** are in scope, and only those `todo`/`in_progress`;
- no owner-picked model (`updater.model` null) → no request; waking still works;
- only an `outcome: completed` turn with non-truncated, non-empty final text that
  `events.isCurrentWorkTurn` confirms; otherwise zero requests (recorded in activity);
- exactly one plain model request per return (the user, 2026-11-29: "a simple single-turn request that
  only updates the task board"): DSH's `llm.prepareCall` and one stream, no agent loop, no session, no
  tool declarations, no retry, no subagent, no message and no wake. It sends the fixed instructions as
  the system text and one user message, the JSON `{tasks:[{id, title, status, progress, note}], report}`
  (`<`/`｜` escaped; over 8192 bytes → skipped `input-budget`, never trimmed). A model that offers
  reasoning off gets it off and `maxTokens` 1024; one that cannot gets `maxTokens` 8192 as reasoning
  headroom, while the visible answer stays capped at 1024 tokens' worth of bytes. A reply that ends in
  tool calls or at max-tokens, or carries any other chunk, is `invalid-output`;
- the only accepted answer is the visible text being exactly one JSON object
  `{"patch":[{"taskId", "progress"?, "noteAppend"?}]}`: no other key, each row only those keys, each
  `taskId` one of the request's tasks at most once, `progress` an integer 0–100, `noteAppend` a
  non-blank string of at most 400 characters. A `status` field, an unknown task, prose, a code fence or
  any other shape rejects the whole answer (`invalid-output`, nothing written);
- before the commit `isCurrentWorkTurn` is checked again; the patch is applied all or nothing, only
  while every patched task's binding captured at the return is still active and the task still
  `todo`/`in_progress`, else nothing is written (`stale`). It sets progress and appends the note; it
  never changes a status (100% included). A valid patch is applied directly: it is not proposed to the
  owner and waits for no confirmation (the user, 2026-11-29). Every skip is a fixed word in the task's
  activity.

## 8. Cutover

At first start the store imports once (cutover.md): the verified manager session's row of the staging
general board (`taskboard_sessions`, verified by core's manager record and that session's own log), or
else the original global `fishball_taskboard` v1/v2 board. Tasks, memos, ids, order and times are
kept. A pending review is not carried over as a review: its suggested change (a known `status`
and/or a `progress` 0–100) is applied to its task directly and logged in the task's activity
(`review`: "pending review applied: status in_progress → done, progress 80 → 100", or "kept" when it
suggested nothing new); a review naming no imported task is dropped. A board stored before the
review queue was removed has its open reviews applied the same way, and its `reviews` list dropped,
at the next start. Every imported task gets
`hold` (no wake) until the owner presses **Enable imported tasks**. Imported `in_progress` stays as
history with zero attachments. The import and its receipt are one write; a repeat imports nothing; an
already-populated destination without a receipt is a conflict (nothing imported, logged). A manager
record whose session cannot be proved blocks the import (no other source is taken instead); the board
view's `cutoverBlocked` tells the owner why, and the next start tries again. Old domains
are never changed. Other sessions' private boards are never read.