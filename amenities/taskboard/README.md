# fishball-taskboard

**Fishball's own task board.** Fishball plans big goals as tasks in Projects, attaches the managed
sessions that work on them, and gets a merged reminder when there is actionable work. See
[the contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md>) and the approved
[v4 design](<../../docs/design/taskboard-v4/README.md>) (on the [v3 design](<../../docs/design/taskboard-v3/README.md>)).
Version `1.3.1`, DSH `>=0.3.0-rc.2 <0.3.1-0`; needs `fishball-core` (apiVersion 2) in the same DSH, else inert.
This board is first published in `1.1.0-alpha.1` ([recovered releases](<../../docs/recovered-releases.md>)).

## What it does

- **One board** (domain `fishball_task_scopes_v4`): flat tasks, each in one Project (a nestable
  folder; a fresh board has only **Default Project**), notes, memos. A task has one of two kinds. A
  **work** task is `in_progress`, `blocked`, `awaiting_review`, `done` or `dropped`, and is created
  by `taskboard_add` with an explicit `in_progress` or `blocked` (with a hook). Fishball writes its
  goal, criteria and background; the host stores the owner's own words from that turn beside them as
  `ownerWords` (content blocks, `[]` for none), never a tool argument. A **watching** task
  keeps monitoring something that keeps happening; each time it fires its own task Session is told
  why and takes its reaction, then re-arms itself (split task A04). It is `watching` or `dropped` and
  is created by `taskboard_add` with `kind` and `status`
  `watching`, unarmed, then armed only by its own task Session with `taskboard_watch_own` (split task
  A02). There is no `todo`.
- **Manager-only tools**: `taskboard_read`, `taskboard_add`, `taskboard_update`, `taskboard_project`,
  `taskboard_memo`, `taskboard_attach`, `taskboard_detach`, `taskboard_write_watch_hook`,
  `taskboard_procedure`; `taskboard_step` is also mounted in a task Session with only its own task's
  progress actions (done, skip, redo, block), never stage revision (split task B07).
- **Procedures**: a library (global or per Project, inherited by subprojects) of ordered stages of
  one or more parallel steps. A task copies one when it is added. Each step of the current stage is an
  internal task (no child task on the board) with its own status, session, hooks and wakes; a work
  task's status follows them (blocked > awaiting_review > in_progress) and cannot be set while the
  procedure runs, except dropped. A finished step's session is stopped, detached and released; a step
  without the owner's review is done at once, a review step waits as `awaiting_review` (Review stage
  n/N, Approve or Send back). Once all steps are done or skipped the next stage's steps are created
  `in_progress`. A step with no session wakes Fishball as "Needs a session". A procedure on a
  `blocked` task stays unopened until a session is attached to a first-stage step; on a watching task
  it is the reaction, opened when the watch fires. After the last stage the
  task files its final review, which the owner Accepts.
- **Acceptance evidence**: the board and `taskboard_read` return the last accepted final review as
  read-only `approvedReview: {whatToReview, howToVerify}` when recorded. It contains neither owner
  feedback nor a decision ID. Only a pending `review` can be accepted or sent back; step approvals
  and ordinary status changes do not write `approvedReview`. After an owner Reopen the old record
  stays as history but is not a current acceptance: the reopened task needs a fresh submission and
  a fresh approval.
- **Latest report**: a task's own Session publishes its latest report with `taskboard_report_own`
  (split task U12). The board stores only the latest one per task; ordinary updates, notes, reviews
  and process output never replace it, and the card shows it even without a note. The report is its
  own button (split task U13): it looks up the task's current session binding by task id and opens
  that task session directly, never quoting the card and never falling back to another task or main.
- **Host-enforced statuses**: attaching a session only records the binding; a running attached
  session forces and holds a work task `in_progress`; an attached session waiting for the owner (a question,
  plan review or permission) holds the task `blocked` ("Waiting for you") until the wait ends, then
  it returns to `in_progress`. A managed session may belong to only one live task. Refusals include
  the allowed statuses and a hint; the [contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md#31-status-rules-host-code-the-same-rules-for-every-manual-change>) lists the transition rules.
- **Wakes**: no status is passive. Unattended In progress work (including new, reopened, sent-back
  and migrated tasks), unattended blocked tasks whose hook resolved, and watching tasks with no arm
  wake Fishball; a fired watch is delivered only to its own task Session (A04). Send back's
  instruction rides the task's wake; the owner's Reopen resumes the task's original Session and
  delivers its instruction there alone, never to main (L07). After each completed
  turn the board queues unresolved conditions again. Core applies the shared quiet window and
  waits for idle before starting an automatic turn. There are no
  routines, daily limits or expiries. Each wake (the shared `fishball-shared/wake-notice` shape) says why
  now, what clears it (ending the turn does not) and per task only the options valid now. One turn is
  one notice: a task that woke Fishball alone keeps its own notice; several tasks share one heading,
  each entry with its unprocessed age and, from the second wake in a row, its wake count.
- **Blocks and watches**: A block requires one time, dependency, or user-feedback hook, at creation
  too. A watching task fires and stays `watching` (shown **Fired**) with one `watchNoticeCurrent`
  trigger fact for its task Session; the task's response and single re-arm (new arm id) replace that
  state, and old trigger notices stay obsolete. A dependency on a watching task resolves when it fires.
- **Caps** (row settings, default 500 each): `maxOpenTasks` open tasks (adding past it is refused
  `limit-reached`); `maxClosedTasks` done/dropped tasks, past which the oldest closed tasks nothing still
  references are removed; `maxWatchHooks` saved watch hooks, past which the oldest hooks no task's watch
  names are removed (or the save is refused when none can go). `taskSessions` (boolean, default `false`)
  turns the old automatic split back on: when off, `taskboard_add` creates board cards only (no task session,
  handoff journal or tasks folder) and `recoverHandoffs` is a no-op. See the contract §2 "Caps" and
  "Automatic task sessions".
- **Returns**: an attached session's `turn-finished` is the board's (no competing core wake); with an
  owner-picked Auto-update model, a returning step with auto-judge instructions is judged by one forced
  `step_transition` call (done, redo or a handoff to Fishball). Task statuses stay host rules.
- **Task board tab** on the Fishball page. **Home** is a cockpit: a dark band with four numerals
  (In progress, Blocked, Awaiting review and Watching; no bars), then **Needs you** (with Approve), Running and Blocked rows across Projects
  (two rows, the third peeking; a zone has no click of its own: its heading or body presses its numeral — Needs you Awaiting review, Running In progress, Blocked Blocked — which is highlighted and lists that status), root Project tiles; the band's Procedures button
  opens the global procedures. A **Project** shows its child Projects and its own tasks in status sections
  under a sticky breadcrumb (its name quotes the Project) and a summary with a stacked status bar (work
  statuses only; watching tasks are not in it) and counts. A watching task's card shows a Watch badge and
  a Watching or Fired chip. Screens, rows and sections move with shared CSS motions (off under reduced motion). A card quotes its task into the
  composer; a procedure task shows its current stage's steps and a link to its flow. **Procedures**
  lists and edits the library. The owner can Drop, Approve, Reopen and delete a Project (its
  tasks are dropped and kept in Default Project), and decide reviews and feedback in the chat waiting
  panel. **Compaction reminder**: memos after compaction.
- **v4 migration**: the first v4 start copies the v3.2 board to a byte-checked `.bak` beside it, then
  migrates it once (`todo` becomes `in_progress`; a `watching` task becomes a watching task, split
  from its work when a session is attached). The v3.2 file is never deleted. The older alpha reset of
  the domains before v3.2 still runs once. The native /goal is no longer taken over.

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
| `src/store.js`, `src/migration.js`, `src/prompt.js`, `src/panels.js` | the store, its one-at-a-time queue and the one-time alpha reset; the v3.2 → v4 migration; the prompt guide, live board context and compaction reminder; core's waiting panel and sidebar notices |
| `src/constants/*.js`, `src/constants.js` | the values by business area (host names, statuses, transitions and refusal codes, persistence, closes, Projects, procedures, presentation, scheduling); `constants.js` re-exports them all |

## Testing

```bash
npm test -w fishball-taskboard
```
