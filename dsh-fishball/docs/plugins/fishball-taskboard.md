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
- **Per-task wakes** (§5): a task that is `todo` or `in_progress` and has no attached session
  confirmed running (or waiting for the owner) wakes Fishball. No fleet-wide "all sessions stopped" rule.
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
  outbox: [{noticeId, taskIds, text, wake}],  // reserved notices until core accepts them (same dedupe key on retry)
  paused: null | { reason: 'owner-stop', at },// owner Stop of Fishball latches automatic delivery
  updater: { model: null | { provider, model } },
  timeZone: string | null,          // owner's IANA zone (last sent by the owner's page), else the host's
  imported: null | { source, sourceRevision, fingerprint, at },
  activity: Activity[] }            // bounded per task (latest 20 per task)
Task    = { id: 't_<uuid>', parentId, title, note, status, progress, version, createdAt, updatedAt,
            blockedReason?: 'routine_expired' | 'waiting_for_owner', hold?: true }   // hold: imported, not yet enabled
Binding = { bindingId, taskId, targetId, endpointEpoch, sessionId, title, attachedAt,
            endedAt: null | number, endReason: null | 'detached'|'released'|'deleted',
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
`todo`. Limits as before (title 1–200, note 0–2000, memo 1–4000, ≤ 500 tasks, ≤ 200 memos, depth ≤ 5,
progress integer 0–100). `version` starts at 1 and rises with every change of that task.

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
the session closes its bindings with reason `released` (release, take-back or deletion).

## 3. Tools (Fishball's manager scope only)

A refusal is the returned value `{ok: false, code, …}`; tools never throw. Every successful write
returns the new `revision`.

| Tool | Parameters | Success |
|---|---|---|
| `taskboard_read` | `taskIds?` (subset) | `{ok, revision, timeZone, paused, targets:[{targetId, name, state}], tasks:[TaskView], memos}` |
| `taskboard_add` | `tasks` (1+ `{title, note?, status?, progress?, subtasks?}`), `parentId?` | `{ok, revision, created:[{id, parentId, title}]}` |
| `taskboard_update` | `id`, at least one of `title, note, status, progress`, `expectedVersion?` | `{ok, revision, task}` |
| `taskboard_memo` | as before | as before |
| `taskboard_attach` | `taskId`, `sessionId`, `target?` (targetId or target name; optional when exactly one target is connected), `expectedVersion?` | `{ok, revision, bindingId, sessionState, from, to}` |
| `taskboard_detach` | `taskId`, `bindingId` | `{ok, revision, closed: bool}` |
| `taskboard_set_routine` | `taskId`, `expectedVersion?`, and either `clear: true` or `maxWakesPerDay?`, `minIntervalSeconds?`, `durationSeconds?` / `unlimited: true`, `renew?` | `{ok, revision, routine, timeZone, today:{date, used, limit}, nextAt}` |

TaskView = Task + `sessions:[{bindingId, targetId, endpointEpoch, sessionId, title, state, shared, lastReport?}]`,
`allowed`, `lock?: {code, hint}`, `routine?` (with `today: {date, used, limit}`), `wake: {state, reason, nextAt?, lastAt?}`
(`state` `waiting-for-owner` while an attached session waits, the card's "Waiting for you"; `reason` is the state, or
`daily-limit` / `min-interval` / `next-day` while a routine holds it; `delivery: 'unconfirmed'` while a reserved
wake was not accepted by core), `activity`.

`taskboard_add` refuses an initial status other than `todo` (`INITIAL_STATUS_MUST_BE_TODO`).
`taskboard_attach` verifies with a fresh managed-sessions read that the session exists on that target
and is managed by this Fishball (`SESSION_NOT_MANAGED`; `TARGET_UNAVAILABLE` when the target is not
connected; `TARGET_AMBIGUOUS` when `target` is omitted and not exactly one is connected). An
already-active pair is a no-op (same `bindingId`). Detach never stops, releases or restarts the
session; a closed or unknown binding is a no-op (`closed: false`).

### 3.1 Status rules (host code; the same rules for the tools and the owner's save)

The user's decisions: `in_progress` is host-derived (2026-11-29); so is `blocked` while a session
waits for the owner (2026-11-30: "on the task board it counts as blocked").

0. **Waiting forces `blocked`.** While any attached session is `waiting`, each task it is attached to
   becomes `blocked` with `blockedReason: 'waiting_for_owner'` (from any status, an earlier block
   included), and stays there; waiting beats running (one waiting, one running: `blocked`). When no
   attached session waits any more and none is `unknown`, the task returns to `in_progress` and the
   usual rules apply (with nothing running it wakes Fishball; an unknown session moves nothing, so the
   task stays blocked until its state is known). **One line:** a pending wait makes the task blocked;
   when it ends the task goes back to `in_progress`, whoever had set `blocked` before (who set it is
   not tracked). A routine that expires during the wait takes the block over (§6), and a wait that
   ends on a task whose routine had already expired leaves it `blocked` with `routine_expired`
   (the usual rule for an expired routine; no second notice).
1. **Running forces `in_progress`.** Whenever an attached session is confirmed `running`, each task it
   is attached to that is not `in_progress` becomes `in_progress` (from any status), and stays there
   while any attached session runs, unless one waits (rule 0).
2. **Nobody sets `in_progress` by hand.** A manual `in_progress` is refused: from `todo`
   `START_VIA_ATTACH`, from any other status `IN_PROGRESS_VIA_RUNNING_SESSION`.
3. **Attaching starts a `todo` task.** A verified attach to a `todo` task records the binding and
   moves the task to `in_progress` in the same commit, even when the session is idle (the user's
   earlier rule; such a task then wakes Fishball until a session runs or the status changes).
   Attaching to any other status records the binding only; rule 1 still applies.
4. **Leaving `in_progress`** (to `blocked`, `awaiting_review`, `done`, `dropped`) needs every attached
   session stopped: refused `SESSIONS_STILL_RUNNING` (with `sessions`) while one runs, and
   `SESSION_STATE_UNKNOWN` while one is unknown (detach it, or wait). `in_progress → todo` is refused
   `STATUS_TRANSITION_NOT_ALLOWED`.
5. **From `todo`** only `blocked` or `dropped` (otherwise `STATUS_TRANSITION_NOT_ALLOWED`).

   **Precedence of refusals:** a requested `in_progress` is always `START_VIA_ATTACH` (from `todo`) or
   `IN_PROGRESS_VIA_RUNNING_SESSION`. Otherwise, while any attached session waits, **every** manual
   change from any status is refused `SESSIONS_WAITING_FOR_OWNER` (with `sessions`; rule 0 holds or is
   about to force `blocked`); then, while any runs, `SESSIONS_STILL_RUNNING` (with `sessions`; rule 1);
   an unknown session blocks only a change out of `in_progress` (`SESSION_STATE_UNKNOWN`); then the
   table's own `STATUS_TRANSITION_NOT_ALLOWED` (e.g. `in_progress → todo` with all sessions stopped).
   Routes answer transition refusals and `stale` with HTTP 409.
6. **From `blocked`, `awaiting_review`, `done`, `dropped`** any other status except `in_progress` (rule 2).
7. Writing the current status is a no-op. Losing the last attachment never rewinds a status.

A refusal carries `{ok: false, code, taskId, from, to, allowed, hint}`; `allowed` lists the statuses
this task may be set to now (never `in_progress`), and `hint` says how to recover. A refused write
changes nothing (no partial edit, no wake, no revision). A stale `expectedVersion` is `stale`.

An allowed change applies in the same commit, whoever makes it: Fishball's `done` is done at once
and files nothing; `awaiting_review` only records the status (no snapshot, no review record), and
the owner later changes it in the board's edit like any other status.

## 4. The UI (Fishball page only)

The right-sidebar **Task board** tab and its header entry appear only on the Fishball manager's
conversation (the page stream's frame names `managerSessionId`); another session's tab says the task
board belongs to Fishball and shows no data. The board view: a task list with **one status chip per
task** (awaiting review keeps its violet look), each task's attached sessions listed under it
(`S-…` short id, title, state: running / waiting for you / idle / unknown), a routine badge, and the
wake state ("Waiting for you" while an attached session waits; the task's chip then reads blocked).
There is no review queue, Confirm or Reject anywhere (the user, 2026-11-29); an `awaiting_review`
task is changed in **Edit** like any other.
Selecting a task opens its detail: routine settings (daily maximum, minimum interval, duration or
unlimited; validated by the same rules as the tool), today's activations in the owner's time zone,
the next eligible time and its reason, the expiry notice, and the task's activity (wakes, returns,
auto-updates, status changes). A settings screen holds the auto-update model picker (with its privacy
note), the paused-by-Stop state with Resume, and the import notice with **Enable imported tasks**.
It opens from an icon-only settings gear in the board header's top-right corner (tooltip and label
"Task board settings", quiet until hovered; not offered while editing). Every other screen (settings,
a task's detail) puts its way back, an icon-only close "Back to task board", in that same corner at the
same size (the user, 2026-11-29: after a click the eyes stay where they clicked, so the way back must
be right there).
Session links are read-only: only Fishball attaches and detaches.

### Routes (owner-only `connection.fetch`; no session parameter)

| Route | Body → answer |
|---|---|
| `GET /api/fishball-taskboard/board?tz=<IANA>` | the board view (`taskboard_read`'s value plus `updater`, `imported`); a valid `tz` is stored as the owner's zone |
| `POST /api/fishball-taskboard/board` | `{baseRevision, tasks, memos}` (tasks `{id, parentId, title, note, status, progress}`): the owner's whole-board save under §3.1; the first invalid transition refuses the whole save with its `taskId`; 409 `stale` |
| `POST /api/fishball-taskboard/routine` | `{taskId, expectedVersion (required), routine: {maxWakesPerDay?, minIntervalSeconds?, durationSeconds? | unlimited: true} | null, renew?}` |
| `POST /api/fishball-taskboard/settings` | exactly one of `{updaterModel: null|{provider, model}}`, `{resume: true}`, `{enableImported: true}` |
| `GET /api/fishball-taskboard/models` | `{ok, models:[{provider, model, providerName, name}]}` (Fishball's own DSH catalog) |
| `GET /api/fishball-taskboard/events` | SSE board frames (fallback when the page stream is absent): each frame is the board view itself, carrying `managerSessionId` at its top level (the page stream's frame wraps it as `{managerSessionId, board}`) |

Errors: 400 `invalid-input`/`limit-reached` with `field`; 409 `stale` and the transition codes of §3.1;
503 `board-unavailable` without compatible core. The board is also the page-stream topic
`fishball-taskboard`, frame `{managerSessionId, board}`.

## 5. Waking Fishball

**Eligible task** = status `todo` or `in_progress`, no import `hold`, routine not expired, no attached
session `running` or `waiting`, and no attached session `unknown` (unknown never wakes, and never
auto-switches). A task blocked because a session waits never wakes Fishball: the question reaches it
through its normal channel; when the wait ends the task returns to `in_progress` (an edge) and wakes
by the rules below if nothing runs.
Zero attachments counts as zero running. `blocked`, `awaiting_review`, `done`, `dropped` never wake.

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
- `todo`: "Attach a managed session to this task (taskboard_attach) to move it to in_progress. The host makes that change on attach; you cannot set in_progress yourself."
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

**Expiry** (at or after `expiresAt`, checked before any wake): a `todo`, `awaiting_review` or
`blocked` task becomes `blocked` with `blockedReason: 'routine_expired'`; an `in_progress` task becomes
`blocked` too, except while an attached session runs or waits: rule 1 keeps it `in_progress` (rule 0
`blocked` for waiting), and the expiry is applied (blocked with reason `routine_expired`, and the
notice) as soon as its sessions stop, so an expired task is never left in progress without work nor
returned there when a wait ends. Its schedule closes: no further work wakes until the owner renews or
removes the routine. Fishball gets **one** notice per task and period (not counted as a wake).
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
