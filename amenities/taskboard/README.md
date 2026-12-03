# fishball-taskboard

**Fishball's own task board.** Fishball plans big goals as tasks, attaches the managed sessions that
work on them, and is woken per task when no attached session is running. See
[the contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md>) and the approved
[task-scope proposal](<../../dsh-fishball/docs/proposals/task-scopes/README.md>).
Version `1.1.0-alpha.1`, DSH `>=0.2.2-rc.3 <0.2.3-0`; needs `fishball-core` (apiVersion 2) in the same DSH, else inert.
This board is first published in `1.1.0-alpha.1` ([recovered releases](<../../docs/recovered-releases.md>)).

## What it does

- **One board** (domain `fishball_task_scopes`): tasks with subtasks, one status each
  (`todo`, `in_progress`, `blocked`, `awaiting_review`, `done`, `dropped`), progress, notes, memos.
- **Manager-only tools**: `taskboard_read`, `taskboard_add`, `taskboard_update`, `taskboard_memo`,
  `taskboard_attach`, `taskboard_detach`, `taskboard_set_routine`.
- **Host-enforced statuses**: attaching a session to a `todo` task starts it; a running attached
  session forces and holds `in_progress`; an attached session waiting for the owner (a question,
  plan review or permission) holds the task `blocked` ("Waiting for you") until the wait ends, then
  it returns to `in_progress`; a `done` or `dropped` task is moved by neither; manual moves follow one table (any → `dropped`, any
  but `todo` → `done`, `in_progress`/`blocked` → `awaiting_review`, `in_progress` → `blocked`, `todo` → `dropped` only;
  the owner's Reopen takes `done`/`dropped` back to `todo` with a required instruction); closing a task
  (`done`/`dropped`, by anyone) stops, releases and detaches all its sessions first; nobody sets `in_progress` by hand; refusals carry a code, the allowed
  statuses and a hint.
- **Per-task wakes**: an `in_progress` task with no attached session running or waiting wakes Fishball
  (a `todo` task never does, with or without a routine; the owner's Reopen sends one wake of its own),
  again after each of its ordinary turns, or as its **routine** allows (daily maximum in the owner's
  local day, minimum interval, duration; expiry blocks an `in_progress` task, keeps any other status,
  stops its wakes and sends one notice).
- **Returns**: an attached session's `turn-finished` is the board's (no competing core wake); with an
  owner-picked model, a scoped auto-update records progress and notes, never a status.
- **Task board tab** (`client.js`) on the Fishball page, read-only: one stacked bar of the open tasks,
  their average progress, each task's activation limit, running sessions and wake; a card quotes its task
  into Fishball's composer (DSH's native quote action); the owner's Drop, Approve and Reopen; settings (the
  auto-update model, Resume, imported tasks). **Compaction reminder**: memos after a compaction.
- **Cutover**: the general board's verified manager row (or the original Fishball board) is imported
  once; imported tasks wait until the owner enables them. The native /goal is no longer taken over.

## Opening an existing v2 board after rollback

On the default DSH JSON backend, if the profile has `storages/fishball_task_scopes_v2.json`,
this version displays that
snapshot rather than resuming the older, stale board. Task identities, nesting, notes, progress,
statuses, memos and current attachment labels remain visible. Attachment state is unknown.
V2 hooks, review details, routines and reminders are not activated. Task Board tools, edits and
automatic wakes are disabled for this profile. The snapshot is read at plugin startup, and neither
store is changed. An unreadable v2 snapshot makes the board unavailable rather than falling back to
old data. Profiles without a v2 snapshot use the regular board above.

## Structure

| path | what |
|---|---|
| `index.js` | the row: store, routes, cutover; while core is bound: tools, guide, reminder, observers, scheduler, page topic |
| `client.js` | the Task board tab (browser half) |
| `src/board.js`, `src/rules.js`, `src/tasks.js` | task/memo rules; the status rules; bindings, activity, forced in_progress, expiry |
| `src/routine.js`, `src/wake.js`, `src/scheduler.js` | routine gates and local days; eligibility and wake text; the scheduler |
| `src/sessions.js`, `src/updater.js`, `src/model.js`, `src/updater-constants.js` | session states; returns and auto-update; the model port |
| `src/service.js`, `src/tools.js`, `src/routes.js`, `src/view.js` | shared operations; tools; owner routes; the board view |
| `src/owner.js` | the owner's Drop, Approve and Reopen (pure plans and commits) |
| `src/store.js`, `src/migration.js` | the store; the cutover |
| `src/guide.js`, `src/reminder.js`, `src/constants.js` | the prompt guide; the compaction reminder; the values |

## Testing

```bash
npm test -w fishball-taskboard
```
