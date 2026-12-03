# fishball-taskboard

**Fishball's own task board.** Fishball plans big goals as tasks, attaches the managed sessions that
work on them, and gets a merged reminder when there is actionable work. See
[the contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md>) and the approved
[task-scope proposal](<../../dsh-fishball/docs/proposals/task-scopes/README.md>).
Version `1.1.0-alpha.1`, DSH `>=0.2.2-rc.3 <0.2.3-0`; needs `fishball-core` (apiVersion 2) in the same DSH, else inert.
This board is first published in `1.1.0-alpha.1` ([recovered releases](<../../docs/recovered-releases.md>)).

## What it does

- **One board** (domain `fishball_task_scopes`): tasks with subtasks, one status each
  (`todo`, `in_progress`, `blocked`, `awaiting_review`, `watching`, `done`, `dropped`), progress, notes, memos.
- **Manager-only tools**: `taskboard_read`, `taskboard_add`, `taskboard_update`, `taskboard_memo`,
  `taskboard_attach`, `taskboard_detach`, `taskboard_write_watch_hook`.
- **Host-enforced statuses**: attaching a session to a `todo` task starts it; a running attached
  session forces and holds `in_progress`; an attached session waiting for the owner (a question,
  plan review or permission) holds the task `blocked` ("Waiting for you") until the wait ends, then
  it returns to `in_progress`. A managed session may belong to only one active task. Refusals include
  the allowed statuses and a hint; the [contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md#31-status-rules-host-code-the-same-rules-for-every-manual-change>) lists the transition rules.
- **Reminders**: Todo is passive coordinator context and never wakes by itself. Unattended In progress,
  lifted block constraints, fired watches and owner decisions can nudge Fishball. There are no routines,
  repeat limits or expiries.
- **Blocks and watches**: A manual block requires one time, dependency, or user-feedback hook. A
  saved watch moves the task to Watching when armed, then to In progress when its condition fires.
- **Returns**: an attached session's `turn-finished` is the board's (no competing core wake); with an
  owner-picked model, a scoped auto-update records progress and notes, never a status.
- **Task board tab** on the Fishball page: status sections group roots; children stay nested with
  their own chips. The bar counts open tasks, and its segments toggle the corresponding sections.
  A card quotes its task into the composer. The owner can Drop, Approve and Reopen, and respond to
  review and feedback cards in the chat waiting panel. **Compaction reminder**: memos after compaction.
- **Cutover**: the general board's verified manager row (or the original Fishball board) is imported
  once; imported tasks wait until the owner enables them. The native /goal is no longer taken over.

## Opening an existing v2 board after rollback

On startup with the default DSH JSON backend, a profile with `storages/fishball_task_scopes_v2.json`
is converted once into `fishball_task_scopes.json`. The plugin saves timestamped, byte-for-byte
backups beside both existing files before publishing the converted board and its migration marker
in one write. The v2 source is not rewritten. Later starts use the writable pre-v2 board, including
any edits made since conversion.

Task IDs, parent links, notes, progress and memos carry over. Block reasons are appended to notes,
Watching becomes Blocked with a note, and Awaiting review remains available for owner decisions.
Only representable active bindings on open tasks carry over. A fresh connector inventory retires
known-stale attachments; unreachable targets remain unknown until proven otherwise. A migrated
attachment can inform pre-v2 status and return handling, but closing its task only detaches it until
Fishball explicitly reattaches it. V2 hooks,
reviews, reminders, routines and queued wakes from the snapshot are not copied. The converted
board uses the current rules. If validation or backup fails, the board is unavailable rather than
exposing stale v1 data. A profile without a v2 snapshot opens normally.

## Structure

| path | what |
|---|---|
| `index.js` | the row: store, routes, cutover; while core is bound: tools, guide, reminder, observers, scheduler, page topic |
| `client.js` | the Task board tab (browser half) |
| `src/board.js`, `src/rules.js`, `src/tasks.js` | task/memo rules; the status rules; bindings, activity and host-forced statuses |
| `src/wake.js`, `src/scheduler.js` | reminder eligibility, wake text and delivery |
| `src/blocks.js`, `src/watches.js`, `src/watch-author.js` | block resolution; reusable watch definitions and arms; subagent authoring |
| `src/sessions.js`, `src/updater.js`, `src/model.js`, `src/updater-constants.js` | session states; returns and auto-update; the model port |
| `src/service.js`, `src/tools.js`, `src/routes.js`, `src/view.js` | shared operations; tools; owner routes; the board view |
| `src/owner.js` | the owner's Drop, Approve and Reopen (pure plans and commits) |
| `src/store.js`, `src/migration.js` | the store; the cutover |
| `src/guide.js`, `src/reminder.js`, `src/constants.js` | the prompt guide; the compaction reminder; the values |

## Testing

```bash
npm test -w fishball-taskboard
```
