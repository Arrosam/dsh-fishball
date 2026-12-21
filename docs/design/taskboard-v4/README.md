# Task Board v4 · Two kinds, no backlog status

**Approved by the owner (2026-12-09) with the final answers below, which override this document's recommendations wherever they differ.** Branch `design/taskboard-v4` from staging `09912737`. [Open the clickable mockup](index.html). It uses a local fixture: no build, worker or live board.

## The order

> todo 状态删掉，必须以着 blocked 或者 inprogress 为状态创建 task。watching 状态也删掉，作为一个单独的 watching 类型的 task，需要由子代理写 hook 绑定，在特定情况唤醒 fishball。(the owner, 2026-12-09)

1. **Delete `todo`.** Every task is created `blocked` or `in_progress`.
2. **Delete the `watching` status.** Watching becomes a separate **task kind**. Its hook is written and bound by a subagent (`taskboard_write_watch_hook`), and the task wakes Fishball when its condition fires.

## Owner's final answers (2026-12-09)

These answers to the open questions are final. Where the sections below still say otherwise, these win.

1. **Migration (Q1).** Existing `todo` tasks become `in_progress`. Fishball sorts them out from the wakes.
2. **What a watching task is (Q2).** A watching task **can carry a procedure and sessions**. It has exactly **two statuses: `watching` and `dropped`**. Its one and only purpose is to keep monitoring something that keeps happening and to take a specified reaction when it does (for example: wait for a follow-up event; a release notice arrives, then follow up). It is not a work task: it is never `in_progress`, `blocked`, `awaiting_review` or `done`.
3. **Creation (Q3).** One step: `taskboard_write_watch_hook({instruction, task})` writes the hook and creates the armed watching task. `taskboard_add` refuses watching tasks.
4. **After it fires (Q4).** The task is shown as **Fired** and its watching content is surfaced (what it watched for and the reaction, for example "a release notice arrived, then follow up"). Fishball is woken with that content. The exact wake text and the Fired display are decided below ("Decisions taken in the build").
5. **UI (Q5).** Watching tasks do **not** enter the stacked progress bar. Home shows a separate **Watching** count (a number only). No hatched bar segment.

### Decisions taken in the build (keep it simple)

- **Status and arm.** A watching task's status stays `watching` while it is armed and after it fires; `watch.state` (`armed` or `fired`) tells them apart. Fishball re-arms it with `taskboard_update {id, status: "watching", watch: {hookId, taskId?}}` or `taskboard_write_watch_hook {instruction, taskId}`, or drops it. The owner can Drop it and Reopen a dropped one; a reopened watching task has no arm and wakes Fishball with the owner's instruction until Fishball re-arms or drops it.
- **Sessions.** A watching task's sessions never change its status (rules 0 and 1 apply to work tasks only). They only keep its wake quiet while one runs, waits or is unknown, as for any task.
- **Procedure.** A watching task's procedure is its reaction. It stays unopened (stage-1 steps `pending`) while the watch is armed and opens when the watch fires; its steps then work and wake like any task's steps. The task's status never follows its steps. A re-arm resets a finished or unopened procedure to unopened, ready for the next fire; one still in flight continues.
- **Fired wake.** One entry per fired watching task, repeated after each settled turn while it is fired and no session runs, waits or is unknown on it:

  ```
  - Task t_w1 "Release notice" (watching for 2d; woken 1× since 1m ago):
    Why: its watch "Release notice from dispatch" (poll) fired 1m ago: the script check matched. Your reaction when it fires (quoted): "Then follow up with the release notes."
    Options:
    a. React now → attach a session with taskboard_attach (with stepId on its procedure) and brief it with the reaction, or prompt its attached session.
    b. Reacted, keep watching → status "watching" with watch {hookId: "wh_…"} to re-arm the same hook, or taskboard_write_watch_hook {instruction, taskId} for a new one (quiet until it fires again).
    c. No longer wanted → status "dropped".
  ```
- **Fired display.** The card's chip reads **Fired** (accent tone) instead of **Watching** (business blue), next to the eye **Watch** badge. Its watch line reads "Fired ‹time› · ‹what it watches for›" (armed: "‹what it watches for› · next ‹time›"), and the note (the reaction) is shown as on any card.
- **Dependencies.** A dependency hook on a watching task resolves when its watch fires. Blocking on a watching task whose watch has fired and not been re-armed is refused like blocking on a done task.
- **Migration of `watching`.** Per the build order: a `watching` task with an active session, or one another task's armed `taskDone` watch waits for (a watching task is never done, so that watch could never fire; code review 2026-12-12), is split into the work task (`blocked` on a dependency on the new watching task) and a watching task that takes over the arm; one without a session becomes a watching task with the same arm (its procedure, if any, kept).
- **`sourceTaskId`** (the source of a `taskDone` hook) is a top-level argument of `taskboard_write_watch_hook`, so it serves both a new task and a re-arm by `taskId`.

This supersedes two earlier owner rules: "a todo task never wakes Fishball" (2026-12-02) and "Todo is passive context only" ([selective v2 restoration](../../../dsh-fishball/DESIGN.md#task-board-selective-v2-restoration)).

## Starting point (staging `09912737`)

| Piece | Today |
|---|---|
| Statuses | `todo, in_progress, watching, blocked, awaiting_review, done, dropped` ([statuses.js](../../../amenities/taskboard/src/constants/statuses.js)). New tasks must be `todo` (`INITIAL_STATUS_MUST_BE_TODO`, [board.js](../../../amenities/taskboard/src/board.js) `initialStatus`). |
| Manual table | [transitions.js](../../../amenities/taskboard/src/constants/transitions.js) `MANUAL_TARGETS`. `todo` may only go to `watching` or `dropped` by hand. An attach starts it (rule 3, [tasks.js](../../../amenities/taskboard/src/tasks.js) `attach`). Nobody sets `in_progress` by hand ([rules.js](../../../amenities/taskboard/src/rules.js)). |
| Todo | Passive: listed in the prompt context ([prompt.js](../../../amenities/taskboard/src/prompt.js) `renderLiveBoard`), never wakes Fishball. Exceptions: the owner's Reopen or Send back instruction stands while the task stays `todo` ([wake.js](../../../amenities/taskboard/src/wake.js) `ownerStands`, [scheduler.js](../../../amenities/taskboard/src/scheduler.js)), and a `todo` **step** of a started task wakes. |
| Watching | A status on a work task. `taskboard_update {status: "watching", watch: {hookId, taskId?}}` arms a saved hook ([watches.js](../../../amenities/taskboard/src/watches.js) `armWatch`). A normal DSH subagent writes the hook ([watch-runner.js](../../../amenities/taskboard/src/watch-runner.js), tool `taskboard_write_watch_hook`). Hook kinds are `timer`, `time`, `taskDone` and `poll`. When the hook fires, the task becomes `in_progress` and a `watch:<armId>` notice wakes Fishball. |
| Blocked | Fishball's block must carry `block: {reason, hook}` with one hook: `time`, `dependency` or `userFeedback` ([blocks.js](../../../amenities/taskboard/src/blocks.js)). A resolved hook unlocks the task in place: it stays `blocked` and wakes Fishball until it moves. The host's `waiting_for_owner` block, held while a session waits, has no hook. |
| Wakes | Persistent ([contract §5](../../../dsh-fishball/docs/plugins/fishball-taskboard.md#5-waking-fishball)): unattended `in_progress`, an unlocked block, a fired watch, a current step with no session and the owner's standing instruction. Wakes repeat after each settled turn, at least 30 s apart. |
| UI | Chips for all seven statuses ([client.resources.js](../../../amenities/taskboard/client.resources.js)). The Home pulse has five numerals: In progress, Blocked, Awaiting review, Watching and To do. Project sections follow the same order, then Done and Dropped. A Project page has a stacked bar. The board is read-only: **there is no owner creation form**. Fishball creates tasks with `taskboard_add`. |

## v4 at a glance

| | Statuses | Created as | Can hold sessions | Wakes Fishball when |
|---|---|---|---|---|
| **Work task** (`kind: "work"`) | `in_progress`, `blocked`, `awaiting_review`, `done`, `dropped` | `in_progress` (being started now) or `blocked` with a hook | yes | `in_progress` with no running, waiting or unknown session; `blocked` with a resolved hook |
| **Watching task** (`kind: "watching"`) | `watching` (armed, or shown as **Fired**), `dropped` | `watching`, armed with a subagent-written hook, created in the same commit as the hook | yes (they never move its status) | its hook fired, until Fishball re-arms or drops it |

Work tasks have five statuses and watching tasks two (owner's answer 2). `kind` is set at creation and never changes. Nothing on the board stays open without either a session, a hook, the owner, or a wake. **There is no silent backlog.**

## 1. State machines

### 1.1 Work task

```mermaid
stateDiagram-v2
  direction LR
  [*] --> in_progress: add (status in_progress)
  [*] --> blocked: add (status blocked + block{reason, hook})
  in_progress --> blocked: Fishball (+block) · host: a session waits
  blocked --> blocked: Fishball re-block (replaces hook)
  blocked --> in_progress: host: a session runs / the wait ends
  in_progress --> awaiting_review: Fishball (+review)
  blocked --> awaiting_review: Fishball (+review)
  awaiting_review --> in_progress: host: a session runs · owner Send back
  awaiting_review --> done: owner Approve
  in_progress --> done: Fishball (close)
  blocked --> done: Fishball (close)
  done --> dropped: Fishball
  dropped --> done: Fishball
  in_progress --> dropped: Fishball / owner Drop
  blocked --> dropped: Fishball / owner Drop
  awaiting_review --> dropped: Fishball / owner Drop
  done --> in_progress: owner Reopen (instruction)
  dropped --> in_progress: owner Reopen (instruction)
```

| From | Fishball (`taskboard_update`) | Owner (board) | Host | Wakes Fishball? |
|---|---|---|---|---|
| *(new)* | `taskboard_add` with `status: in_progress` or `blocked` + `block` | — | — | — |
| `in_progress` | `blocked` (+block), `awaiting_review` (+review), `done`, `dropped` | Drop | → `blocked` while a session waits | **Yes**, while no session is running, waiting or unknown. This includes a task just created, reopened, sent back or migrated. |
| `blocked` | `blocked` again (new hook replaces the old one), `awaiting_review`, `done`, `dropped` | Drop | Hook resolves in place (unlocks). → `in_progress` when a session runs or the wait ends. | **Yes** once its hook resolved. Quiet while the hook is pending or a session waits on the owner. |
| `awaiting_review` | `dropped` | Approve → `done`; **Send back → `in_progress`**; Drop | → `in_progress` when a session runs (rework) | No, it waits for the owner |
| `done` | `dropped` | **Reopen → `in_progress`** | none | No |
| `dropped` | `done` | **Reopen → `in_progress`** | none | No |

Unchanged: rules 0, 1, 2 and 4–6 of [contract §3.1](../../../dsh-fishball/docs/plugins/fishball-taskboard.md#31-status-rules-host-code-the-same-rules-for-every-manual-change). A waiting session forces `blocked`. A running session forces `in_progress`. Fishball never sets `in_progress` with `taskboard_update`. Closing stops, detaches and releases. Locks and the precedence of refusals are as today.

Removed:
- The `todo` row and **rule 3**, "attaching starts a todo task". An attach now only records the binding. Rules 0 and 1 then apply as before.
- The `watching` target.
- `START_VIA_ATTACH`.

Creation is the only way to choose `in_progress` directly. It is an initial status, not a move, so rule 2 still holds for every update.

### 1.2 Watching task (owner's answer 2)

```mermaid
stateDiagram-v2
  direction LR
  [*] --> armed: taskboard_write_watch_hook {instruction, task}
  state "watching · armed" as armed
  state "watching · Fired" as fired
  state "watching · no arm" as unarmed
  armed --> fired: host: hook fires (wake)
  armed --> armed: Fishball re-arm
  fired --> armed: Fishball re-arm (keep watching)
  armed --> dropped: Fishball / owner Drop
  fired --> dropped: Fishball / owner Drop
  dropped --> unarmed: owner Reopen (instruction)
  unarmed --> armed: Fishball re-arm
  unarmed --> dropped: Fishball / owner Drop
```

| From | Fishball | Owner | Host | Wakes? |
|---|---|---|---|---|
| *(new)* | Only `taskboard_write_watch_hook({instruction, task: {title, note?, project?, procedure?}, sourceTaskId?})`. A subagent writes the hook; the host saves it and creates the armed watching task in one commit. | — | — | — |
| `watching`, armed | Re-arm (`watching` + `watch: {hookId, taskId?}`, or `taskboard_write_watch_hook({instruction, taskId})`); `dropped` | Drop | **Fires**: `watch.state` becomes `fired`, with one durable wake cause; its dependents unlock in the same commit | No |
| `watching`, fired or no arm | Re-arm; `dropped` | Drop | none | **Yes**, until Fishball re-arms or drops it (quiet while one of its sessions runs, waits or is unknown) |
| `dropped` | none | Reopen → `watching` with no arm and the instruction | none | No |

Refused on a watching task: `awaiting_review`, `blocked` (a `block` payload), `in_progress`, `done` (`STATUS_TRANSITION_NOT_ALLOWED`), and `kind` in `taskboard_add` (`TASK_KIND_WATCHING`). A `watch` payload on a work task is `invalid-input` (`watch`). Attaching sessions and giving a procedure are allowed.

## 2. Task kinds

### 2.1 What a watching task holds

> Owner's answer 2 overrides this subsection: a watching task can carry sessions and a procedure (its reaction), and its statuses are `watching` and `dropped`.

`{id, kind: "watching", project_id, title, note, status, watch: {id: "wa_…", hookId, title, kind, state: armed|fired, armedAt, dueAt?, taskId?, firedAt?}, version, …}`

- **The hook only, no work.** It has no sessions, review, procedure or authored block. The work it is waiting for lives in a separate **work** task that waits on it with a dependency hook (§2.4). Today one task mixes "waiting for an event" with "doing the work". That mix is what the order splits apart. Keeping sessions off the watching task also means its wake is never held by a session state.
- **`note` is the plan for when it fires**, for example "When the release notice arrives, publish the notes (t_publish)". The wake quotes it.
- **The saved definition stays reusable** (`board.watchHooks`, capped by `maxWatchHooks`). The arm is per task, and each arm fires once.

### 2.2 Who creates it and how the hook binds

Only Fishball, and only through the subagent tool, so a watching task can never exist without a subagent-written hook:

```
taskboard_write_watch_hook({
  instruction: "Check every 5 minutes for a release notice from dispatch with subject 'Release ready' …",
  task: { title: "Release notice arrives", note: "Then publish the notes (t_publish).", project: "Fishball app/Mobile", sourceTaskId?: "t_…" }
})
→ {ok, revision, hook: {id: "wh_…", …}, task: {id: "t_…", kind: "watching", status: "watching", watch: {id: "wa_…", state: "armed", dueAt}}}
```

1. As today, the tool starts DSH's `spawn` subagent in the manager's normal composition. It admits only the subagent's structured definition: `timer`, `time`, `taskDone` or `poll`.
2. In **one writer commit** the host saves the hook and creates the watching task with `status: blocked` and an armed `watch`. `sourceTaskId` is the source for a `taskDone` hook and follows the existing `armWatch` checks. If any part is refused (invalid output, the hook cap or the open-task cap), nothing is saved. `WATCH_NOT_WRITTEN` and `WATCH_AUTHOR_UNAVAILABLE` keep their meaning.
3. `{instruction, taskId}` writes a new hook and re-arms that existing watching task in the same commit. This is allowed from `blocked` and `in_progress`.
4. Calling it with neither `task` nor `taskId` saves a reusable definition only, as today.
5. `taskboard_add` refuses `kind: "watching"` with `TASK_KIND_WATCHING`. The hint names `taskboard_write_watch_hook`.

### 2.3 What firing does

> With owner's answer 2, step 1 below keeps the status `watching` and sets `watch.state: fired`; the wake is the one under "Decisions taken in the build".

The firing rules are unchanged, and the scheduler still runs them: `resolveWatches`, `reservePoll` and `completePoll`, with the same poll sandbox, budget and cadence. Only the eligibility test changes: an armed arm is `kind === watching && status === blocked && watch.state === armed`. On fire, in one commit:

1. The task becomes `in_progress`, with `watch.state: fired` and `firedAt`.
2. Every work task (or step) **blocked on it by a dependency hook** unlocks, with resolution `{kind: dependency, taskId, firedAt}` (§2.4).
3. A `watch:<armId>` notice reserves **one wake cause**. Delivery, merging, gap and Stop are as today. While the task stays Fired, later wakes keep listing it (persistent rule).

Fishball receives one merged wake, for example:

```
- Task t_w1 "Release notice arrives" (watching task, fired 1m ago; woken 1× since 1m ago):
  Why: watch "Release notice" (poll) fired 1m ago: the script check matched. Your plan (quoted): "Then publish the notes (t_publish)." Waiting on it: t_publish "Publish the release notes" (blocked, now unlocked).
  Options:
  a. Handled → status "done".
  b. Watch for the next occurrence → status "blocked" with watch {hookId} (same or another saved hook), or taskboard_write_watch_hook {instruction, taskId}.
  c. No longer wanted → status "dropped".
- Task t_publish "Publish the release notes" (blocked for 2d):
  Why: the constraint you set was lifted 1m ago (watch task t_w1 fired), but it is still blocked.
  Options: …resume (attach / prompt), review, done, re-block, drop (as today)
```

### 2.4 How work waits for an event

A work task waits with the **existing** dependency hook, `blocked` + `{kind: "dependency", taskId: <watching task>}`. Only one rule is new: **a dependency on a watching task resolves when that task fires** (or when it is set `done` without firing). For a work task, a dependency still resolves only on `done`. The event happening is the dependency being met. Waiting for `done` would add a second wake round in which Fishball closes the watch before the dependents unlock. Re-arming the watching task does not block its unlocked dependents again. Cycle and missing-task checks are as today.

So "wait for an event" takes two calls:
1. `taskboard_write_watch_hook({instruction, task})`.
2. `taskboard_update({id, status: "blocked", block: {reason, hook: {kind: "dependency", taskId: <new watching task>}}})`.

`taskboard_add` can also create the dependent task already blocked on the watch (§3).

### 2.5 How it ends

> With owner's answer 2 a watching task is never `done`: it is re-armed to keep watching, or dropped.

- **Done**: Fishball handled the event. Dependents that are still pending resolve. A `taskDone` arm elsewhere that names it fires, as for any done task.
- **Dropped**: no longer wanted, by Fishball or by the owner's Drop. Dependency hooks on it stay pending, as for any dropped task. A drop is not a success. Fishball re-blocks or drops those dependents.
- **Re-armed**: back to Watching for a recurring event, for example a holiday poll or the next notice.
- A closed watching task has no live arm, so pruning treats it like any closed task.

## 3. Creation rules

`taskboard_add({project?, tasks: [{title, note?, status, block?, procedure?}]})`:

| Field | Rule |
|---|---|
| `status` | **Required.** `in_progress` or `blocked`. Omitted → `INITIAL_STATUS_REQUIRED`. Any other value, including the removed `todo` and `watching`, → `INITIAL_STATUS_NOT_ALLOWED` with `allowed: ["in_progress", "blocked"]` and a hint. There is no default: the order says "必须", and making the status explicit makes Fishball decide whether it starts the work now or what the work waits on. |
| `block` | **Required with `blocked`**, and refused with `in_progress`. Same shape and checks as `taskboard_update`: `{reason, hook}` with exactly one hook (`time`, `dependency` or `userFeedback`). A `userFeedback` hook asks its question in the waiting panel at once. |
| batch-local dependency | New: `hook: {kind: "dependency", item: <index of an earlier item in this call>}`. It lets one call create a chain such as M0 → M1 → … → M7. Only earlier items are allowed, so a batch has no cycles. It is stored as the created task's ID. |
| `procedure` | Allowed with either status. With `in_progress`, stage 1 opens at once: its steps are `in_progress` with no session, and each wakes as "Needs a session". With `blocked`, the block is the task's own. The procedure stays **unopened** (stage-1 steps `pending`) until Fishball attaches to a stage-1 step after the hook resolves, which opens the stage. |
| `kind` | Omitted or `"work"`. `"watching"` is refused (§2.2). |

**Should a new `in_progress` task need a session?** No. The status means "I am starting this now". With no running session it wakes Fishball after its turn, persistently, until a session runs or waits or the status changes. The guide tells Fishball to attach a session in the same turn, or to create the task `blocked` instead.

**Can a task be blocked without a hook? No, not by Fishball, whether at creation or with `taskboard_update`.** Reasons:
1. A hook-less block never resolves and never wakes Fishball. It would be `todo` under another name, which is exactly what the order deletes.
2. Every honest reason to wait has a concrete end that an existing hook expresses:
   - "later" or "someday": a `time` hook to revisit on a date.
   - "after X": a `dependency` hook.
   - "when the owner says so": a `userFeedback` question.
   - "when something happens outside": a dependency on a watching task.
3. Today's manual block already requires a hook, so creation simply joins the existing rule.

The only hook-less `blocked` left is the **host's** `waiting_for_owner` hold. It is never authored, and it ends when the owner answers the session's question.

## 4. Procedures (steps)

Steps are task-like units ([contract §9](../../../dsh-fishball/docs/plugins/fishball-taskboard.md#9-procedures)), so they lose `todo` too:
- Step statuses become `in_progress | blocked | awaiting_review | done`, plus the bookkeeping `pending` and `skipped`.
- A stage opens with its steps `in_progress` and no session. A redo reopens a step as `in_progress` with its note and `run + 1`. A step's Send back makes it `in_progress`, and an idle session stays attached.
- `DERIVED_ORDER` becomes `blocked > awaiting_review > in_progress`.
- A step with no session in its current run wakes with the existing "Needs a session" kind (renamed from `stepTodo`). Its options are: attach with `stepId`, `taskboard_step skip`, or drop the task. The condition "once its task started" is gone, because a procedure task is created `in_progress` or held unopened while `blocked`.
- `taskboard_attach` needs an unstaffed open step, either `in_progress` or `blocked`. `taskboard_update procedure` is allowed while the task was never attached. The `todo` condition is dropped and `everAttached` decides.

## 5. Wake rules and the coordinator workflow

### 5.1 Wake table (replaces contract §5)

**Passive context.** The live board context loses its `todo` list. It keeps dependency blocks with their current dependency status and admitted feedback answers. It adds **armed watching tasks** `{id, title, hook kind, dueAt?}`, so Fishball can block work on them by ID. The heading drops "Todo is passive."

**Active.** As today, each condition applies only to a unit with no running, waiting or unknown session. The persistence, the 30 s gap, the merged wake per settled stop and owner Stop are unchanged.

| Condition | Resolved when |
|---|---|
| Work task `in_progress`, including just created, reopened, sent back or migrated | a session runs or waits, or the status changes |
| A current step `in_progress` (with or without a session), or a step blocked with a resolved hook | the step's session runs or waits, the step changes or ends, or the task closes |
| Work task `blocked` with a resolved hook (time, dependency done or **watch fired**, feedback answer) | a session runs or waits, or the task leaves `blocked` or is re-blocked |
| **Watching task fired** (status `watching`, `watch.state: fired`) or reopened with no arm | Fishball re-arms or drops it |

**Quiet:**
- `blocked` with a pending hook.
- `blocked` / `waiting_for_owner`.
- `awaiting_review`.
- An armed watching task.
- `done` and `dropped`.

### 5.2 What changes for Fishball

- **No passive guarantee.** Every open task is in one of these states:
  - worked: a running session;
  - waiting: a hook, an armed watch, the owner's review, or a session's question;
  - waking Fishball.

  Creating tasks Fishball does not start becomes wake pressure, so the guide says: *"Create as `in_progress` only what you staff in this turn. Create everything else `blocked` with a hook: `dependency` for order, `time` to revisit, `userFeedback` when the owner decides, or a dependency on a watching task for an outside event."*
- **The owner's instructions ride on `in_progress`.** Reopen and Send back now move the task (or step) to `in_progress`, and the instruction becomes the entry's leading Why. It is delivered at once, as today. It stands while its unit is due rather than "while todo", and repeats as `repeat k of the owner's instruction`. `KIND.owner` and its "start" option are replaced by the attended and unattended kinds with the owner's text. `OPTION.watch` leaves work-task options. "Must wait for an event" becomes: write a watch hook, then block on the new watching task.
- **Send back.** The decision rules (same review, idle or verified workers, refusal codes) are unchanged. Only the result changes: `in_progress` instead of `todo`. Idle bindings stay attached, so the entry is the "attended" kind: prompt the session for rework, file the review again, block, or drop. Before, Fishball had to attach a session again to start the task.
- **Approve and Drop.** Unchanged. A step Approve no longer has a `todo`-task wake case. The next gate or completion wakes, as for every other procedure.
- **Quiet line.** Becomes *"…choose `blocked` with a hook rather than ending the turn"*. `watching` and `todo` are removed from it.
- **Refusal hints.** `MANUAL_TABLE_TEXT` is regenerated from the new table. `INITIAL_STATUS_*` and `TASK_KIND_WATCHING` carry hints. A request with `status: "todo"` or `"watching"` is refused `invalid-input` on `status`, and the hint names the replacement.

## 6. Migration (v3.2 → v4)

**Recommended: migrate, not wipe.** The live board holds real plans, for example the To do milestones M0–M7 of the mobile app. The alpha policy would allow a wipe (§8 cutovers v3, v3.1 and v3.2 were destructive), but every v4 change maps onto an existing state, so nothing has to be lost. The wipe stays an option in Q1.

| v3.2 state | v4 state | Notes |
|---|---|---|
| Work task `todo` (never attached, or idle bindings after a Send back) | **`in_progress`**, bindings kept | Stamped `migratedFrom: "todo"` until its first status change. Its first wake's Why reads *"was To do before v4 (no backlog status): start it, block it with a hook, or drop it"*. |
| `todo` with a standing owner instruction (Reopen or Send back) | `in_progress`, `wakes[unit].owner` kept | The instruction keeps repeating as in §5.2 |
| Procedure task `todo` with stage-1 steps `todo` | Task `in_progress`, steps `in_progress` with no session | Each step wakes as "Needs a session" |
| Any step `todo` (sent back, redone, next stage) | Step `in_progress` | `run`, `note` and `workers` kept |
| `watching` with **no** active binding, no procedure and no armed `taskDone` watch of another task naming it | **Watching task**: `kind: "watching"`, `status: blocked`, the **same arm** (id, hookId, dueAt; a poll `attemptId` is cleared) | Title and note kept. Pending `watch:<armId>` notices keep their identity |
| `watching` **with** active (idle) bindings or a procedure, or named by another task's armed `taskDone` watch | Split: the work task becomes `blocked` with `{reason: "Waits for watch ‹hook title› (v4 migration)", hook: dependency → new watching task}`. A new watching task "Watch: ‹hook title›" in the same Project takes over the arm. | Bindings stay on the work task |
| `in_progress` with a **fired** `watch` | `in_progress`; `watch` removed | The fire stays in activity |
| `blocked`, `awaiting_review`, `done`, `dropped` | Unchanged, `kind: "work"` | |
| Projects, procedures library, memos, bindings, reviews, blocks, watch hooks, outbox, receipts, settings | Unchanged | Wake `streak`s reset; `lastAt` and `owner` kept |

**Example (M0–M7).** All eight become `in_progress`. The first wake after the upgrade lists them (merged), and Fishball sorts through them once. For example, it attaches a session to M0, or blocks M0 on a `time` hook. M1–M7 become `blocked` on a dependency chain. Seven updates, then the board is quiet. The alternative mapping (Q1 B) puts eight questions in the owner's *Needs you* instead.

**Procedure and backups**
1. On the first v4 start, before any write, the plugin copies `<profileHome>/storages/fishball_task_scopes_v3_2.json` to `fishball_task_scopes_v3_2.pre-v4-<UTC timestamp>.json.bak` beside it and verifies the bytes by re-reading the copy. If the copy fails, the board stays unavailable (503, no tools) and nothing is migrated.
2. A pure `migrateV32(doc, at)` builds the v4 document and a report (counts per row above). The result is validated by the strict v4 reader and committed **once** into the new domain `fishball_task_scopes_v4`, with `migration: {from: "v3_2", at, report}`. Each changed task gets one activity line `v4 migration: <from> → <to>`. A failed validation commits nothing and leaves the board unavailable with the report logged.
3. The v3.2 file is **not deleted and not read again**. Downgrading to a v3.2 build reopens it as it stood at the upgrade, so a downgrade restores the pre-v4 board. Changes made under v4 are lost. Unlike earlier cutovers, nothing destructive runs. A later restart never migrates again.
4. No session is started, stopped or messaged by the migration. Wakes follow from the new states under the normal rules.

## 7. UI impact

See the mockup ([screens](#screens)).

| Surface | v4 |
|---|---|
| **Status chips** | Work: In progress, Blocked, Awaiting review, Done, Dropped. **To do and Watching chips are removed as statuses.** A watching task shows an eye **Watch** badge. Its chip reads **Watching** (armed; the business-blue tone the Watching status used) or **Fired** (accent tone). Copy: zh 观察中 / 已触发. |
| **Home pulse** | Four numerals: In progress, Blocked, Awaiting review (work tasks by status) and **Watching** (open watching tasks, armed and fired; a number only, owner's answer 5). Pressing **Watching** lists them across Projects. The fifth column (To do) is gone. Zones are unchanged: Needs you, Running, Blocked. A fired watch is listed under the Watching numeral with "Fired · wakes Fishball". |
| **Project page** | Sections: In progress, Blocked, Awaiting review, **Watching** (a kind lane: fired first, then armed), Done, Dropped. **To do is gone.** Closed watching tasks sit in Done and Dropped with their badge. |
| **Stacked bar** | Segments for in_progress, blocked and awaiting_review work tasks only. **Watching tasks are not in the bar** and there is no hatched segment (owner's answer 5). Toggling a section and the counts work as today. |
| **Watch card** | Title, Watch badge and chip, the hook line ("Poll every 5 min · next check 14:05", "At 15 Dec 09:00", "When t_… is done"), "N tasks wait on it", the note (its plan), Drop. No session list. When fired: "Fired 1 m ago · Wakes Fishball". |
| **Work card** | Unchanged. An unattended `in_progress` card shows the existing "Wakes Fishball" wake line. A migrated card has the migration activity line. The procedure "· staffing" label is removed; "Needs a session" covers it. |
| **Creation form** | **None for the owner.** The board stays read-only (owner, 2026-11-30), and tasks are created by Fishball in chat. The mockup's *Fishball's create call* tab is an explainer of the new `taskboard_add` and `taskboard_write_watch_hook` rules, not a UI to ship. |
| **Review cards** (chat *Waiting for you*) | Same layout and actions. Send back's field hint becomes "Reason or question for Fishball (the task goes back to In progress)". The success toast is unchanged. Watching tasks never appear here. |
| **Reopen** | Same field. The task goes to **In progress** and wakes Fishball with the instruction. |

## 8. Implementation map (for the build phase; no code in this branch)

| Area | Change |
|---|---|
| `constants/statuses.js`, `transitions.js` | Five statuses; `KIND`; new `MANUAL_TARGETS` per kind; codes `INITIAL_STATUS_REQUIRED`, `INITIAL_STATUS_NOT_ALLOWED`, `TASK_KIND_WATCHING`; retire `INITIAL_STATUS_MUST_BE_TODO` and `START_VIA_ATTACH`; `DERIVED_ORDER` without todo |
| `board.js` | `addTasks`: required status, block at creation, batch-local dependency, refuse watching kind. `updateTask`: per-kind table, `watch` only on watching, `block` only on work. Procedure replaceable while never attached. |
| `rules.js`, `tasks.js` | Remove rule 3 (`started`). Drop the attach of a todo unit. `withTasks` keeps `watch` on watching tasks only |
| `watches.js`, `watch-runner.js`, `index.js`, `tools.js` | Armed by kind. `taskboard_write_watch_hook` gains `task` and `taskId` (one commit with the save). Fire unlocks dependency hooks on the task |
| `blocks.js` | Dependency resolution on a watching task's fire. `item` reference in a batch |
| `procedures.js`, `procedure-service.js` | No step todo: stage open, redo and send back give `in_progress`. A blocked procedure task holds its procedure unopened |
| `wake.js`, `scheduler.js`, `view.js` | Kinds: unstaffed step, fired watch (with dependents and plan). Owner instruction stands while due. Remove the todo paths and `notActionable` for todo |
| `owner.js` | Reopen and Send back → `in_progress`. Step approve without the todo case. Reopen of a watching task leaves no arm |
| `prompt.js` | Guide (§5.2). Live context without todo, with armed watches |
| `store.js` + new `migration.js` | Domain `fishball_task_scopes_v4`, backup copy, `migrateV32`, report |
| `client.*`, locale | Chips (Fired), kind badge, pulse ×4, sections, bar without watching tasks, watch line, send-back hint |
| Docs | Contract §2, §3, §3.1, §4, §5, §8, §9; [DESIGN.md](../../../dsh-fishball/DESIGN.md) new "Task Board v4" entry; package README |
| Tests | Written by a separate subagent from this document alone. Use decision tables for creation (kind × status × block), state-transition tables per kind, migration rows, and wake eligibility. Run with `npm test -w fishball-taskboard` |

## 9. Acceptance criteria

| Check | Observable result |
|---|---|
| `taskboard_add` without status, with `todo`, `watching`, `awaiting_review` or `done` | `INITIAL_STATUS_REQUIRED` / `INITIAL_STATUS_NOT_ALLOWED` with `allowed`. Nothing is created and no revision is made |
| Add `blocked` without `block`, or `in_progress` with `block` | `invalid-input` field `tasks[i].block`. The whole batch is refused |
| Add M0 `in_progress` and M1–M7 `blocked` on `{item: i-1}` in one call | Eight tasks; the chain is stored by ID. Only M0 wakes (until a session runs) |
| Add with `kind: "watching"` | `TASK_KIND_WATCHING` with a hint naming `taskboard_write_watch_hook` |
| Write watch hook with `task` | One revision: hook saved and watching task `blocked` with an armed `watch`. A refused subagent output creates neither |
| Fire (timer, time, taskDone, poll) | Watching task `in_progress` (Fired). Dependents unlocked in the same commit. One merged wake listing both. Repeats after each settled turn until Fishball re-arms or closes the watch |
| Attach, review or block on a watching task | `TASK_KIND_WATCHING`; nothing changes |
| Send back, Reopen | `in_progress`. The instruction wakes at once and repeats while the task is due. The idle binding is kept on Send back |
| Procedure task added `in_progress` / `blocked` | Stage 1 open with unstaffed `in_progress` steps (wakes) / steps `pending` until a stage-1 attach after the hook resolves |
| Upgrade a v3.2 board with todo, watching (with and without sessions), fired watch and steps | Backup file byte-equal. Every row of §6 holds. No session call. The v3.2 file is untouched. A restart does not migrate again |
| UI | No To do anywhere. Four pulse numerals. Watching section; watching tasks not in the bar. Watch card fields (badge, Fired chip, watch line). Send back hint |

## Screens

Open [index.html](index.html) from a local static server at `docs/design/`, because it loads the v3 and Home stylesheets by relative path. **Next ▸** steps through five moments: the v4 board, the watch fires, Fishball handles it, you send a review back, and you reopen a task. Home, the Project page and Fishball's side update together. *Fishball's side* has four tabs: the wake text for the board as it stands, the create call (pick kind × status × hook and read the host's answer), the state tables and the migration sample. URL options for screenshots: `?step=1..5`, `tab=wake|create|states|migration`, `project=p_mobile|p_conn|…`, `theme=light|dark`, `tall=1`.

| Screen | Shows |
|---|---|
| [home-project](screens/home-project.png) | Home (four numerals, zones) beside a Project page with the Watching lane and watch cards. *These screenshots predate the owner's final answers (hatched segment, Fired as in_progress); the live mockup is current.* |
| [fired](screens/fired.png) | Scenario step 2: the release notice watch fired, its dependent unlocked, and the merged wake Fishball receives |
| [send-back](screens/send-back.png) | Scenario step 4: a review sent back goes to In progress with the owner's reason |
| [create](screens/create.png) | Fishball's create call: kind × status × hook and the host's answer (an explainer, not an owner form) |
| [migration](screens/migration.png) | The v3.2 → v4 mapping applied to a sample board with M0–M7 |

## Open questions (answered 2026-12-09: see "Owner's final answers" at the top)

1. **Q1 Where does an existing To do go?** *Recommend:* **A**, `in_progress`. Fishball sorts through them once from one merged wake, and nothing is lost. **B**: `blocked` with a `userFeedback` "Start ‹title›?" question for each, so the owner sorts through them in *Needs you*. **C**: wipe the board (alpha policy).
2. **Q2 Can a watching task also carry work** (sessions, review, procedure)? *Recommend:* **no**. It holds only its hook and a note (the plan). Work waits on it with a dependency hook that resolves when it fires.
3. **Q3 Creation path.** *Recommend:* **one step**. `taskboard_write_watch_hook({instruction, task})` writes the hook with the subagent and creates the armed watching task in the same commit, and `taskboard_add` refuses the watching kind. A watching task can then never exist without a subagent-written hook. *Alternative:* two steps, writing the hook and then `taskboard_add {kind: "watching", watch: {hookId}}`.
4. **Q4 After it fires.** *Recommend:* it becomes **Fired** (`in_progress`) and wakes until Fishball marks it done, re-arms it or drops it. Its dependents unlock at the fire itself. *Alternatives:* auto-`done` on fire (one wake, no recurring), or auto-re-arm polls (recurring without Fishball).
5. **Q5 How the UI shows watching tasks.** *Recommend:* as a **kind lane**. It gets its own Watching numeral on Home, its own section after Awaiting review, a hatched bar segment, and the chips Watching and Fired. *Alternative:* fold armed watches into Blocked and fired ones into In progress, with only a badge.
