# fishball-taskboard

**Fishball's own task board.** Fishball plans big goals as tasks in Projects, attaches the managed
sessions that work on them, and gets a merged reminder when there is actionable work. See
[the contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md>) and the approved
[v3 design](<../../docs/design/taskboard-v3/README.md>).
Version `1.1.0-alpha.1`, DSH `>=0.2.2-rc.3 <0.2.3-0`; needs `fishball-core` (apiVersion 2) in the same DSH, else inert.
This board is first published in `1.1.0-alpha.1` ([recovered releases](<../../docs/recovered-releases.md>)).

## What it does

- **One board** (domain `fishball_task_scopes_v3_1`): flat tasks, each in one Project (a nestable
  folder; a fresh board has only **Default Project**), one status each (`todo`, `in_progress`,
  `blocked`, `awaiting_review`, `watching`, `done`, `dropped`), notes, memos.
- **Manager-only tools**: `taskboard_read`, `taskboard_add`, `taskboard_update`, `taskboard_project`,
  `taskboard_memo`, `taskboard_attach`, `taskboard_detach`, `taskboard_write_watch_hook`,
  `taskboard_procedure`, `taskboard_step`.
- **Procedures**: a library (global or per Project, inherited by subprojects) of ordered stages of
  one or more parallel steps. A task copies one when it is added; each step gets its own newly attached
  session. A finished step's session is stopped, detached and released, and the task is held `blocked`
  (`next_step`, a wake condition until the next step has a session). A step may
  end in the owner's review (`step_review`, decided in the waiting panel or on the card). The task
  reaches `awaiting_review` only after its last stage; the owner approves it as done.
- **Host-enforced statuses**: attaching a session to a `todo` task starts it; a running attached
  session forces and holds `in_progress`; an attached session waiting for the owner (a question,
  plan review or permission) holds the task `blocked` ("Waiting for you") until the wait ends, then
  it returns to `in_progress`. A managed session may belong to only one live task. Refusals include
  the allowed statuses and a hint; the [contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md#31-status-rules-host-code-the-same-rules-for-every-manual-change>) lists the transition rules.
- **Wakes**: Todo is passive coordinator context. Unattended In progress work and unattended blocked
  tasks whose hook resolved wake Fishball by their status; fired watches and the owner's Reopen and
  Send back wake it too. Every condition wakes Fishball again after each of its settled turns while it
  is idle, until the condition is resolved, at least 30 s apart (`SCHEDULE.wakeGapMs`). There are no
  routines, daily limits or expiries.
- **Blocks and watches**: A manual block requires one time, dependency, or user-feedback hook. A
  saved watch moves the task to Watching when armed, then to In progress when its condition fires.
- **Returns**: an attached session's `turn-finished` is the board's (no competing core wake); with an
  owner-picked model, a scoped auto-update appends notes, never a status.
- **Task board tab** on the Fishball page. **Home** is a cockpit: a dark band with one numeral per
  open status (no bars), then **Needs you** (with Approve), Running and Blocked rows across Projects,
  root Project tiles and the global procedures. A **Project** shows its child Projects and its own tasks
  in status sections under a sticky breadcrumb and summary counts. A card quotes its task into the
  composer; a procedure task shows its current stage's steps and a link to its flow. **Procedures**
  lists and edits the library. The owner can Drop, Approve, Reopen and delete a Project (its
  tasks are dropped and kept in Default Project), and decide reviews and feedback in the chat waiting
  panel. **Compaction reminder**: memos after compaction.
- **Alpha reset**: the first v3.1 start deletes the earlier board domains (v3 included) and imports nothing. The native
  /goal is no longer taken over.

## Structure

| path | what |
|---|---|
| `index.js` | the row: store, reset, routes; while core is bound: tools, guide, reminder, observers, scheduler, page topic |
| `client.js` | the Task board tab (browser half): the entry, which loads its parts and starts the tab |
| `client.resources.js`, `client.kit.js`, `client.style.js` | the browser constants and copy (en/zh); the shared kit (requests, write outcomes, primitives); the style sheet |
| `client.feed.js`, `client.directory.js` | the board feed; the screen frame, directory and scrollport (places, scroll, focus) |
| `client.home.js`, `client.cards.js`, `client.procedure.js`, `client.review.js`, `client.settings.js`, `client.board.js` | Home; a Project page's cards; procedures; review decisions and the chat review row; settings; the manager's board and the registrations |
| `src/board.js`, `src/rules.js`, `src/tasks.js`, `src/bindings.js` | task/memo rules; the status rules; activity and host-forced statuses; the binding and session-identity reads |
| `src/input.js`, `src/revision.js` | the input boundary (refusals, key checks, bounded text, action → keys dispatch); versioned records |
| `src/projects.js` | Projects: names, paths, counts, the deletion scope and its fence |
| `src/procedure-library.js`, `src/procedure-snapshot.js`, `src/procedure-transitions.js` | procedures: the library; a task's copy and its hold; the step actions |
| `src/wake.js`, `src/scheduler.js` | reminder eligibility, wake text and delivery |
| `src/blocks.js`, `src/watches.js`, `src/watch-author.js` | block resolution; reusable watch definitions and arms; subagent authoring |
| `src/sessions.js`, `src/updater.js`, `src/model.js`, `src/updater-constants.js` | session states; returns and auto-update; the model port |
| `src/service.js`, `src/tools.js`, `src/routes.js`, `src/view.js` | shared task operations composing the services below; tools; owner routes; the board view |
| `src/close-service.js`, `src/review-service.js`, `src/procedure-service.js`, `src/project-service.js` | the one close queue and its recovery; the owner's Drop, Approve, Send back and Reopen; steps and the procedure library; Projects and their deletion |
| `src/board-context.js`, `src/session-control.js`, `src/serial.js` | the services' shared Store and helpers; the connector's session stop and release; the one-at-a-time queue |
| `src/owner.js`, `src/reviews.js`, `src/close.js` | the owner's Drop, Approve and Reopen; review decisions; the shared close |
| `src/store.js`, `src/reset.js` | the store; the one-time alpha reset |
| `src/guide.js`, `src/reminder.js` | the prompt guide; the compaction reminder |
| `src/constants/*.js`, `src/constants.js` | the values by business area (host names, statuses, transitions and refusal codes, persistence, closes, Projects, procedures, presentation, scheduling); `constants.js` re-exports them all |

## Testing

```bash
npm test -w fishball-taskboard
```
