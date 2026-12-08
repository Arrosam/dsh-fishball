# fishball-taskboard

**Fishball's own task board.** Fishball plans big goals as tasks in Projects, attaches the managed
sessions that work on them, and gets a merged reminder when there is actionable work. See
[the contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md>) and the approved
[v3 design](<../../docs/design/taskboard-v3/README.md>).
Version `1.1.0-alpha.1`, DSH `>=0.2.2-rc.3 <0.2.3-0`; needs `fishball-core` (apiVersion 2) in the same DSH, else inert.
This board is first published in `1.1.0-alpha.1` ([recovered releases](<../../docs/recovered-releases.md>)).

## What it does

- **One board** (domain `fishball_task_scopes_v3_2`): flat tasks, each in one Project (a nestable
  folder; a fresh board has only **Default Project**), one status each (`todo`, `in_progress`,
  `blocked`, `awaiting_review`, `watching`, `done`, `dropped`), notes, memos.
- **Manager-only tools**: `taskboard_read`, `taskboard_add`, `taskboard_update`, `taskboard_project`,
  `taskboard_memo`, `taskboard_attach`, `taskboard_detach`, `taskboard_write_watch_hook`,
  `taskboard_procedure`, `taskboard_step`.
- **Procedures**: a library (global or per Project, inherited by subprojects) of ordered stages of
  one or more parallel steps. A task copies one when it is added. Each step of the current stage is an
  internal task (no child task on the board) with its own status, session, hooks and wakes; the task's
  status follows them (blocked > awaiting_review > todo > in_progress) and cannot be set while the
  procedure runs, except dropped. A finished step's session is stopped, detached and released; a step
  without the owner's review is done at once, a review step waits as `awaiting_review` (Review stage
  n/N, Approve or Send back). Once all steps are done or skipped the next stage's steps are created. A
  todo step wakes Fishball like any task needing attention. After the last stage the
  task files its final review, which the owner Accepts.
- **Host-enforced statuses**: attaching a session to a `todo` task starts it; a running attached
  session forces and holds `in_progress`; an attached session waiting for the owner (a question,
  plan review or permission) holds the task `blocked` ("Waiting for you") until the wait ends, then
  it returns to `in_progress`. A managed session may belong to only one live task. Refusals include
  the allowed statuses and a hint; the [contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md#31-status-rules-host-code-the-same-rules-for-every-manual-change>) lists the transition rules.
- **Wakes**: a todo task is passive coordinator context (a todo procedure step of a started task does
  wake, above). Unattended In progress work and unattended blocked
  tasks whose hook resolved wake Fishball by their status; fired watches and the owner's Reopen and
  Send back wake it too. Every condition wakes Fishball again after each of its settled turns while it
  is idle, until the condition is resolved, at least 30 s apart (`SCHEDULE.wakeGapMs`). There are no
  routines, daily limits or expiries. Each wake (the shared `fishball-shared/wake-notice` shape) says why
  now, what clears it (ending the turn does not), how often each task has woken Fishball in a row, and
  per task only the options valid now.
- **Blocks and watches**: A manual block requires one time, dependency, or user-feedback hook. A
  saved watch moves the task to Watching when armed, then to In progress when its condition fires.
- **Caps** (row settings, default 500 each): `maxOpenTasks` open tasks (adding past it is refused
  `limit-reached`); `maxClosedTasks` done/dropped tasks, past which the oldest closed tasks nothing still
  references are removed; `maxWatchHooks` saved watch hooks, past which the oldest hooks no task's watch
  names are removed (or the save is refused when none can go). See the contract §2 "Caps".
- **Returns**: an attached session's `turn-finished` is the board's (no competing core wake); with an
  owner-picked Auto-update model, a returning step with auto-judge instructions is judged by one forced
  `step_transition` call (done, redo or a handoff to Fishball). Task statuses stay host rules.
- **Task board tab** on the Fishball page. **Home** is a cockpit: a dark band with one numeral per
  open status (no bars), then **Needs you** (with Approve), Running and Blocked rows across Projects
  (two rows, the third peeking; a zone's heading lists it alone as a numeral lists its status, both shown pressed), root Project tiles; the band's Procedures button
  opens the global procedures. A **Project** shows its child Projects and its own tasks in status sections
  under a sticky breadcrumb (its name quotes the Project) and a summary with a stacked status bar and
  counts. Screens, rows and sections move with shared CSS motions (off under reduced motion). A card quotes its task into the
  composer; a procedure task shows its current stage's steps and a link to its flow. **Procedures**
  lists and edits the library. The owner can Drop, Approve, Reopen and delete a Project (its
  tasks are dropped and kept in Default Project), and decide reviews and feedback in the chat waiting
  panel. **Compaction reminder**: memos after compaction.
- **Alpha reset**: the first v3.2 start deletes the earlier board domains (v3.1 included) and imports nothing. The native
  /goal is no longer taken over.

## Structure

| path | what |
|---|---|
| `index.js` | the row: store, reset, routes; while core is bound: tools, prompt, panels, observers, scheduler, page topic |
| `client.js` | the Task board tab (browser half): the entry, which loads its parts and starts the tab |
| `client.resources.js`, `client.kit.js`, `client.style.js` | the browser constants and copy (en/zh); the shared kit (requests, write outcomes, primitives, the board feed); the style sheet |
| `client.directory.js`, `client.procedure.js` | the screen frame, directory and scrollport (places, scroll, focus); procedures |
| `client.cards.js`, `client.board.js` | a Project page's cards and review decisions (with the chat review row); the manager's board, Home, settings and the registrations |
| `src/board.js`, `src/rules.js`, `src/tasks.js` | task/memo rules; the status rules; bindings, activity and host-forced statuses |
| `src/input.js` | the input boundary (refusals, key checks, bounded text, explicit instants, versioned records, action → keys dispatch) |
| `src/projects.js`, `src/procedures.js` | Projects: names, paths, counts, the deletion scope and its fence; procedures: the library, a task's copy and its hold, the step actions |
| `src/wake.js`, `src/scheduler.js` | reminder eligibility, wake text and delivery |
| `src/blocks.js`, `src/watches.js`, `src/watch-runner.js` | block resolution; reusable watch definitions and arms; running watches and subagent authoring |
| `src/sessions.js`, `src/updater.js`, `src/model.js`, `src/updater-constants.js` | session states; returns and the step judge; the model port |
| `src/service.js`, `src/tools.js`, `src/routes.js`, `src/view.js` | shared task operations composing the services below; tools; owner routes; the board view |
| `src/close.js`, `src/owner.js`, `src/reviews.js` | the one close queue, its recovery and the connector's stop and release; the owner's Drop, Approve, Send back and Reopen; review payloads and the decision rule |
| `src/procedure-service.js`, `src/project-service.js`, `src/board-context.js` | steps and the procedure library; Projects and their deletion; the services' shared Store and helpers |
| `src/store.js`, `src/prompt.js`, `src/panels.js` | the store, its one-at-a-time queue and the one-time alpha reset; the prompt guide, live board context and compaction reminder; core's waiting panel and sidebar notices |
| `src/constants/*.js`, `src/constants.js` | the values by business area (host names, statuses, transitions and refusal codes, persistence, closes, Projects, procedures, presentation, scheduling); `constants.js` re-exports them all |

## Testing

```bash
npm test -w fishball-taskboard
```
