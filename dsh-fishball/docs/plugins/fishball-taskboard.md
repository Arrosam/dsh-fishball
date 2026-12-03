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
  and the remote root session id. Each session may be attached to only one active task. For dependent
  tasks, use a dependency block rather than sharing the session.
- **Host-enforced statuses** (§3.1). No model approves or infers a transition.
- **Reminders** (§5): Todo is passive context; unfinished active work, changed or lifted block
  constraints and fired watches can nudge Fishball. Routines and wake limits are removed.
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
  wakes:  { [taskId]: WakeState },  // last wake and dependency observation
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
            blockedReason?: 'waiting_for_owner', hold?: true }   // hold: imported, not yet enabled
Binding = { bindingId, taskId, targetId, endpointEpoch, sessionId, title, attachedAt,
            endedAt: null | number, endReason: null | 'detached'|'released'|'retired'|'deleted'|'dropped'|'closed',
            lastReport?: { at, outcome, text, truncated } }
WakeState = { lastAt?: number, dependency?: {id, status, pending} }
```

Ordinary edits and automatic progress updates apply directly. An explicit move to `awaiting_review`
files one review on the task with what the owner is accepting and how they can verify it. The
owner decides from Fishball chat’s **Waiting for you** panel.

Statuses: `todo`, `in_progress`, `watching`, `blocked`, `awaiting_review`, `done`, `dropped`. New tasks start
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

TaskView = Task + `sessions:[{bindingId, targetId, endpointEpoch, sessionId, title, state, shared, lastReport?}]`,
`allowed` (the statuses a manual change may pick now, §3.1; `[]` while locked), `lock?` (`{code, hint}` while a
waiting, running or unknown session locks the status), `wake: {state, reason, nextAt?, lastAt?}`
(`state` `waiting-for-owner` while an attached session waits, the card's "Waiting for you"; `reason` is the state; `delivery: 'unconfirmed'` while a reserved
wake was not accepted by core), `activity`. `unassigned` lists the managed sessions the connected targets list
now that are attached to no task (shown, never turned into tasks). `unfinished` counts tasks not `done`/`dropped`.
In the view `imported` also carries `held`, the number of tasks still held.

`taskboard_add` refuses an initial status other than `todo` (`INITIAL_STATUS_MUST_BE_TODO`).
`taskboard_attach` verifies with a fresh managed-sessions read that the session exists on that target
and is managed by this Fishball (`SESSION_NOT_MANAGED`; `TARGET_UNAVAILABLE` when the target is not
connected; `TARGET_AMBIGUOUS` when `target` is omitted and not exactly one is connected). An
already-active pair reuses its `bindingId`. An active binding on a different task (or a close still
releasing the session) refuses a new attachment with `SESSION_ALREADY_BOUND`. Existing shared
bindings remain readable; replay does not change those bindings. Detach never stops, releases or
restarts the session; a closed or unknown binding is a no-op (`closed: false`).

### Saved watches

`taskboard_write_watch_hook({instruction})` starts the local DSH `spawn` subagent in the manager's normal composition and saves its validated structured definition. It returns `{ok, revision, hook}` and does not arm anything. The host accepts a positive delay from each arm (`timer`), a future instant with an explicit UTC offset or epoch milliseconds (`time`), a real transition of another board task to Done (`taskDone`), or a sampled condition (`poll`). Saved definitions appear in `taskboard_read.watchHooks` and can be reused on different tasks. The board shows poll metadata, not its Bash source. The source is stored as data in the board; never embed credentials. Remote worker lifecycle subscriptions are not supported.

Arm or replace a watch with `taskboard_update({id, status: 'watching', watch: {hookId, taskId?}, expectedVersion?})`. The target must be Todo, In progress, or Watching with no running, waiting or unknown attached session; `taskId` is required only for a `taskDone` source, which cannot be the watching task or be Done already. Fishball can inspect the arm in `task.watch`. Leaving Watching to work, block, review or close retires the arm. When a current arm fires, the task atomically becomes In progress with one durable wake cause. This uses the board's merged stop/idle delivery, not a second scheduler or session. The saved definition is not consumed.

#### Poll scripts

The subagent authors `{title, kind: 'poll', intervalMs, script}`. The interval is a whole number of milliseconds from 60,000 to 86,400,000 inclusive; `script` is nonblank Bash source, at most 16,384 UTF-8 bytes, with no NUL. No script is run by saving the definition. Arm it with `watch: {hookId}` as above.

- Read one explicitly authorized source per check. Return exit code 0 and only `{"matched":true}` or `{"matched":false}` on stdout (JSON whitespace is allowed; up to 256 bytes total). Exit nonzero on a failed, partial or untrusted read. A malformed result, nonzero exit, truncation, timeout, policy denial or cancellation cannot fire a watch. The board wake records a fixed match reason, not script text, stdout, stderr, or mailbox contents.
- A check uses the idle manager's ordinary DSH session, tool policy and fully enforcing foreground Bash sandbox, with a ten-second check budget, then terminates and drains the process range DSH owns before another check. If DSH cannot confirm cleanup, that process provider stops serving polls. Do not run detached jobs; process tracking has the same platform limits as DSH Bash. The board does not spill raw output. A check does not launch a model turn or background Bash job, widen permissions or approve a request. If the session or sandbox cannot run the check, it stays Watching. Do not author a check that sends messages or changes an external source.
- Stateless checks also work under the stock read-only policy. If the manager already has workspace-write permission, `TASKBOARD_WATCH_STATE_DIR` names a scratch directory under `<workspace>/.fishball-taskboard-watches/<arm-id>`. It is unset otherwise. Use small files; keep them out of version control and remove retired directories when no check is using them. Scratch can persist across checks and restarts in the same workspace but is not part of the board backup. A re-arm starts with a different directory. It is not a security boundary between scripts in the same workspace.
- First check: no earlier than one interval after arming. Only one check runs at a time. A false or failed check retries no earlier than one interval after completion. Restart, temporary suspension and Stop do not replay missed occurrences; an overdue arm checks the present condition once when eligible. The board durably records the next eligible time before dispatch. Stale or cancelled attempts cannot commit. A notice already handed off or frozen after an uncertain handoff may still be delivered under its original dedupe key.

**Unread email.** With an owner-approved reader installed at an explicit path, ask Fishball: “Save and arm a poll every five minutes for a currently unread email from `dispatch@example.com` with exact subject `Release ready`. Run the read-only email check with my `mail-unread-json` reader. Don't mark messages read.” The example [email script](<../../../amenities/taskboard/examples/poll-email.sh>) runs the named reader with no arguments and expects one complete JSON snapshot, for example `{"messages":[{"from":"dispatch@example.com","subject":"Release ready"}]}`. The `from` field is a bare address (ASCII case-insensitive comparison); the subject is exact and case-sensitive. The reader must exit nonzero on incomplete retrieval. There is no default mailbox or built-in credential setup. This is a **current unread** predicate, not a new-arrival feed: an already unread message can match on the first check, and a message that becomes read between checks can be missed. For new arrivals, use the cursor mode below.

**New email arrival.** Use an owner-approved read-only adapter that implements two calls for the same explicitly selected mailbox:

- `READER cursor` captures the mailbox’s stable arrival high-water mark and prints one nonempty, nonsecret cursor line. Capture it once **before** saving and arming the watch, and do not arm if capture fails. Use a mailbox arrival position scoped to that mailbox and its ordering epoch, not the sender’s message date or the time of a poll.
- `READER after CURSOR` returns the same JSON shape as the unread example, but includes only deliveries strictly after that mark, regardless of whether they have since been read. It returns `{"messages":[]}` if there are none and exits nonzero for an invalid, expired or wrong-mailbox cursor, or any incomplete read. The adapter, not the example script, implements the arrival ordering and history.

For example, assuming the adapter is available at the given path:

```bash
reader=/absolute/path/to/mail-arrivals-json
cursor=$("$reader" cursor) && test -n "$cursor" || exit 1
bash poll-email.sh "$reader" 'dispatch@example.com' 'Release ready' "$cursor"
```

Use that same literal cursor, safely quoted as one argument, in the Bash source that Fishball’s subagent saves for the poll; do not recapture it in the script. Ask Fishball to check every five minutes for this exact sender and subject after that baseline, then arm it. This excludes mail already present when the cursor was taken and includes mail arriving between capture and arming if the adapter retains it. The baseline stays fixed through retries and restarts, so the poll can run in the stock read-only sandbox without scratch state. Capture a fresh baseline and save a new definition for a later, independent wait; reusing the old definition keeps the old baseline. No mailbox credentials or protocol integration are supplied by Task Board.

**Recurring holiday.** Ask Fishball: “Save and arm a poll every hour for **December 25 by the civil calendar in Pacific/Auckland**, each year. Match only that local date, with no observed-day substitution.” The example [holiday script](<../../../amenities/taskboard/examples/poll-holiday.sh>) takes the explicit IANA zone and month-day, for example `bash poll-holiday.sh Pacific/Auckland 12-25`. Use Python 3.11+ with IANA zone data for the examples; the optional third holiday argument is a UTC instant for deterministic demonstration only, not the live rule. The rule follows the specified zone's local date; a missed day is not backfilled. The definition recurs by calendar, but each task arm still fires only once. A manual re-arm during the same local date can match again.

### Authored blocks

A `taskboard_update` with `status: 'blocked'` requires `block: {reason, hook}`. The reason is a nonempty string of at most 500 Unicode characters after trimming. The hook is exactly one of:

- `{kind: 'time', at}`: a future epoch millisecond timestamp or an ISO 8601 time with an explicit zone offset. It resolves when that instant is reached.
- `{kind: 'dependency', taskId}`: an existing task that is not already done. It resolves when that task becomes `done`. Self-dependencies and dependency cycles are refused.
- `{kind: 'userFeedback', question: {question, header?, options?: [{label, description?}], multi_select?}}`: shows an ordinary question card in the manager's waiting panel. The owner must answer; the normal question reply carries their choices and/or text to the manager. After durable admission it resolves only the matching block.

Each hook unlocks the task in place: status stays `blocked`, and `block.unlockedAt` and `block.resolution` retain the time and evidence (`taskId` for dependency, `answer: {selected, custom?}` for feedback). A repeated observation or reply cannot replace that evidence. Leaving `blocked` clears that block. The stored `block` is optional: legacy rows and native waiting and routine-expiry blocks need no migration.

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
cannot move it under the closer. A legacy shared session that still serves another **open** task
is only detached so its work goes on. A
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
| `blocked` | `awaiting_review`, `done`, `dropped` | Drop → `dropped` | explicit hook resolves in place; → `in_progress` (running session or end of a wait), or a waiting session sets reason `waiting_for_owner` |
| `awaiting_review` | `dropped` | Approve → `done`; Send back with a reason or question → `todo`; Drop → `dropped` | → `in_progress` (a running session: rework); → `blocked` (a waiting session) |
| `done` | `dropped` | Reopen → `todo` (instruction required) | none |
| `dropped` | `done` | Reopen → `todo` (instruction required) | none |

Nothing else is allowed. In words: any status may become `dropped`; Fishball can set `done` except
from `todo` or `awaiting_review`; only `in_progress` and `blocked` may enter `awaiting_review`; only
`in_progress` may become `blocked` by hand (`todo` leaves by hand only to `dropped`); `in_progress` is never set by hand.

0. **Waiting forces `blocked`.** While any attached session is `waiting`, each open task it is
   attached to becomes `blocked` with `blockedReason: 'waiting_for_owner'` (replacing any authored
   block) and stays there; waiting beats running (one waiting, one running: `blocked`). When no
   attached session waits any more and none is `unknown`, the task returns to `in_progress` and the
   usual rules apply (with nothing running it wakes Fishball; an unknown session moves nothing, so the
   task stays blocked until its state is known). A routine that expired meanwhile is applied once
   the wait has ended (§6).
1. **Running forces `in_progress`.** A confirmed running attachment moves its open task to
   `in_progress`, including from `blocked`, `watching` or `awaiting_review`, unless another
   attachment is waiting (rule 0). This retires any earlier authored block or pending review: late
   replies and review actions cannot change the superseded task. Closed tasks are never reopened.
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

An allowed change applies in the same commit. Fishball's allowed `done` is immediate. To file a
review, pass `status: 'awaiting_review'` and `review: {whatToReview, howToVerify}` in the same
`taskboard_update`. Each field is required and takes 1–2,000 Unicode code points after trimming.
A previously stored result summary is displayed as a result; no verification steps are invented.

**The owner's Drop, Reopen and review decisions** (§4):
  Owner actions use the selected task's version (and its review ID for structured decisions),
  never the board revision. Edits to unrelated tasks do not invalidate an action.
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
  pending question, plan review or permission prompt) and released as usual. If the task was
  edited during the stops, its status stays as it is, attachment cleanup still finishes, and
  Fishball is told what was done. The owner gets `stale` if it is still open, or
  `STATUS_TRANSITION_NOT_ALLOWED` if it closed meanwhile, with the outcomes of any session cleanup.
  On success:
  every attachment of the task closed (`dropped`), status `dropped`, an `owner` activity line, and
  one notice to Fishball (`wake: false`) naming each session and what happened to it. Subtasks are
  unchanged. Refusals: `invalid-input`, `not-found`, `stale`, and `STATUS_TRANSITION_NOT_ALLOWED`
  for a done or dropped task (also when Fishball closed it while the sessions were being stopped).
- **Reopen** (a `done` or `dropped` task, `POST …/reopen {taskId, expectedVersion, instruction}`):
  status `todo` with no session attached (a closed task has none, §3.1), an `owner` activity line, and
  the owner's one-time wake reserved in the same commit: the `todo` wake entry, then the owner's
  instruction JSON-quoted on its own line. This is an explicit owner instruction, not a Todo reminder. `instruction`: required (the user, 2026-11-30: a reopen says why and how to go on), one line, 1 to 500
  code points after trimming; missing, blank, multi-line or longer is `invalid-input` field `instruction`. An open task is refused
  `STATUS_TRANSITION_NOT_ALLOWED`.
- **Approve** (`POST …/approve {taskId, expectedVersion, reviewId, feedback?}`): commit `done` via
  the shared close, and send Fishball one information-only decision in its next wake. The review ID,
  task version and attached session state are checked before closing. A legacy status-only task
  remains approvable on the board under the older version-only contract, not from a chat row that
  has no review evidence.
- **Send back** (`POST …/send-back {taskId, expectedVersion, reviewId, feedback}`): return the task to
  `todo` and record the owner’s reason or question (1–500 Unicode code points after trimming).
  Reserve the text in one coordinator wake with the state change. Idle attachments stay attached;
  Send back never starts them. A session that later starts moves the task to `in_progress` as usual.
  For either guarded decision, a changed review is `REVIEW_STALE` and unverifiable session state is
  `REVIEW_UNAVAILABLE`; the owner’s draft is not silently sent against another review.
- There is no hard delete: an abandoned task is dropped and keeps its history.

## 4. The UI (Fishball page only)

The right-sidebar **Task board** tab and its header entry appear only on the Fishball manager's
conversation (the page stream's frame names `managerSessionId`); another session's tab says the task
board belongs to Fishball and shows no data. **The board is read-only** (the user, 2026-11-30): there
is no task detail, no edit mode and no hard delete. Tasks, notes and statuses are set by Fishball with its tools; the owner tells Fishball in chat. Approved design:
[docs/proposals/taskboard-quotes/](<../proposals/taskboard-quotes/README.md>), with the user's later
change to the summary.

- **Summary.** One compact stacked bar of the **open** tasks, a segment per status in the order in
  progress, blocked, awaiting review, to do, each as wide as its share; `done` and `dropped` are not
  counted. A one-line legend gives the nonzero counts. Below it, the **average progress of open
  tasks**: the rounded mean of the same tasks' reported progress, each task once (parents and
  children alike; a new task's 0 counts). With no open task: a full green bar, the smiling fish of the
  instance's onboarding welcome and "Well done, board clean", without the average.
- **Status sections.** Group only top-level tasks by their own status. Subtasks stay under their
  parent with their own status chip; a closed root with an open descendant is visible by default.
  Closed-only sections start collapsed.
- **A card** (closed subtrees condense): title,
  status, progress (open only), and what keeps the task going: "1
  session running" / "N sessions running" (running confirmed in this snapshot; idle and unknown never
  count), else the host's wake line; a held wake stays beside running work. Every attached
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
- **Drop** (open cards) and **Reopen** (closed tasks, including closed parents): a quiet
  icon button that becomes **Cancel** in the very same slot while its short confirmation (Drop) or
  its one-line "Why reopen / how to continue (required)" field (Reopen, disabled while it is blank; Enter confirms, Escape
  cancels) is open (§3.1).
- **Approve** remains available on an awaiting-review Board card without changing its quote or drop
  controls. The violet **Task review** disclosure in Fishball chat’s **Waiting for you** panel also
  shows what to accept, how to verify it and the decision controls. **Send back** opens a field for
  the owner’s reason or question; a successful decision removes the row without adding a success
  strip to chat.
- **Settings** (unchanged): an icon-only gear in the board header's top-right corner opens the
  auto-update model picker (with its privacy note), the paused-by-Stop state with Resume, and the
  import notice with **Enable imported tasks**; its way back, an icon-only close "Back to task board",
  sits in that same corner at the same size (the user, 2026-11-29: after a click the eyes stay where
  they clicked, so the way back must be right there).

### Routes (owner-only `connection.fetch`; no session parameter)

| Route | Body → answer |
|---|---|
| `GET /api/fishball-taskboard/board?tz=<IANA>` | the board view (the same value as `taskboard_read` of the whole board); a valid `tz` is stored as the owner's zone |
| `POST /api/fishball-taskboard/approve` | `{taskId, expectedVersion, reviewId, feedback?}` → `{ok, revision, task, sessions}`; a status-only legacy task may omit `reviewId` (§3.1) |
| `POST /api/fishball-taskboard/send-back` | `{taskId, expectedVersion, reviewId, feedback}` → `{ok, revision, task}` (§3.1) |
| `POST /api/fishball-taskboard/drop` | `{taskId, expectedVersion}` → `{ok, revision, task, sessions:[{bindingId, sessionId, targetId, outcome}]}` with outcome `released`, `stopped`, `detached` or `failed` (§3.1) |
| `POST /api/fishball-taskboard/reopen` | `{taskId, expectedVersion, instruction}` → `{ok, revision, task}` (§3.1) |
| `POST /api/fishball-taskboard/settings` | exactly one of `{updaterModel: null|{provider, model}}`, `{resume: true}`, `{enableImported: true}` |
| `GET /api/fishball-taskboard/models` | `{ok, models:[{provider, model, providerName, name}]}` (Fishball's own DSH catalog) |
| `GET /api/fishball-taskboard/events` | SSE board frames (fallback when the page stream is absent): each frame is the board view itself, carrying `managerSessionId` at its top level (the page stream's frame wraps it as `{managerSessionId, board}`) |

Errors: 400 `invalid-input`/`limit-reached` with `field`; 409 `stale` and the transition codes of §3.1;
503 `board-unavailable` without compatible core. The board is also the page-stream topic
`fishball-taskboard`, frame `{managerSessionId, board}`.

## 5. Waking Fishball

**Passive:** A Todo never starts a turn. The coordinator sees all Todo tasks in its prompt context
whenever it runs for something else, alongside each dependency block’s current dependency status
and any admitted feedback answers for blocks that are still open.

**Active:** In-progress tasks with no running, waiting or unknown attached sessions may nudge the
coordinator when idle. A locked block does not repeat: a dependency status change can nudge once,
and time, a completed dependency or user feedback unlocks it. An unlocked task that is still
blocked sends “constraint lifted, task still blocked” on subsequent coordinator stops until it
leaves `blocked`. A watching hook moves its task to in-progress and supplies the wake reason.

At most one reminder batch is reserved per settled coordinator stop, including owner review
decisions. An explicit Reopen can still deliver its one-time owner instruction after the reminder
batch for that stop, without repeating other reminders. Retries use the same dedupe key. Owner
Stop holds automatic wakes until the owner speaks or resumes. An attached worker return is intercepted; its report is available as
held context and on its binding. Other workers keep core’s ordinary return handling.

## 6. Removed routine settings

There are no wake limits, repeat intervals, durations or expiries. Existing versions of the store
are read in place; obsolete routine fields are inert, without a user-data migration.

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