# fishball-taskboard

**Fishball's own task board.** Fishball plans big goals as tasks in Projects, attaches the managed
sessions that work on them, and gets a merged reminder when there is actionable work. See
[the contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md>) and the approved
[v4 design](<../../docs/design/taskboard-v4/README.md>) (on the [v3 design](<../../docs/design/taskboard-v3/README.md>)).
Version `1.3.1`, DSH `>=0.3.0-rc.2 <0.3.1-0`; needs `fishball-core` (apiVersion 2) in the same DSH, else inert.
This board is first published in `1.1.0-alpha.1` ([recovered releases](<../../docs/recovered-releases.md>)).

## What it does

- **One board** (domain `fishball_task_scopes_v4`): flat tasks, each in one Project (a nestable
  folder; a fresh board has only **Default Project**), notes, memos. A non-Default Project has a
  built-in SVG icon (default `folder`), a 1:1 Project session binding/start status/immutable brief and
  handoff record; Default Project is sessionless because main is its root Project session. Archived
  and running states are read live from DSH/the live Agent, not stored on the Project. A task has one
  of two kinds. A **work** task is `in_progress`, `blocked`, `awaiting_review`, `done` or `dropped`, and
  is created by `taskboard_add` with an explicit `in_progress` or `blocked` (with a hook). Fishball
  writes its goal, criteria and background; the host stores the owner's own words from that turn
  beside them as `ownerWords` (content blocks, `[]` for none), never a tool argument. A **watching**
  task is a **watch**: a prompt and a countdown (see Watches below). It is `watching` or `dropped`. There is no `todo`.
  Each new work task gets its own task session, its engineering lead (`taskSessions`, on by default); with
  the setting off a new task is a board card until its manager starts that session. A watching
  task has none (Project sessions work either way).
- **Tools by role.** Main gets the all-Project read-only index (`taskboard_read`: each task as id, title, status and
  Project; `taskIds` answers whole cards, for a Project session too), Project
  `create`/`start` (`taskboard_project`, `rename`/`list`/`delete` refused `project-not-allowed`), the
  guarded `taskboard_project_message` to a non-Default Project session, main-only memos, and the
  Default-pinned own-Project entries (`taskboard_add`, `taskboard_update`, `taskboard_append`,
  `taskboard_attach`, `taskboard_detach`, `taskboard_procedure`, `taskboard_step`, `taskboard_task`). Main has no
  owner-decision tool. A non-Default Project session gets the same
  own-Project entries restricted to its own Project (direct tasks writable, subtree read-only), plus a
  refusal-only `taskboard_project` entry (only main creates Projects:
  `project-create-main-only`, owner 2026-12-23; otherwise `project-not-allowed`) and
  core's Project cards/message/final replies; no memo, no project message, no owner routes, read-only
  files (`read`/`read_image`). Task sessions get only their own-card
  operations: `taskboard_read_own`, `taskboard_block_own`, `taskboard_submit_own`, `taskboard_watch_own`,
  `taskboard_append_own`, `taskboard_report_own`, `taskboard_ask_project`, `taskboard_give_up_own` and restricted `taskboard_step` (done, skip, redo,
  block; never stage revision), guarded by the bound `taskId`.
- **Project sessions (PS1).** Each non-Default Project gets one blank ordinary DSH session under a
  reserved `session-fishball-project-…` id in `<profile home>/fishball/projects/<projectId>` with
  preset `fishball-project` (dedicated read-only project tool root, read/read_image only, built-in
  compaction, model follows main) and the trusted `{role:'project', projectId}` identity. The first
  brief (goal, criteria, background, host owner words) is sent once as the first ordinary message,
  never rewritten or resent; failures leave `start-failed` with the same reserved id for an explicit
  Retry start or `start`; a restart finishes only interrupted starts and never retries a failed one (owner,
  2026-12-22).
  `taskboard_project_message {project, text}` delivers one coordinator message to a non-Default
  Project session (`fishball-project-message` source, not owner words, no board revision).
  **Depth**: Projects nest at most 4 levels deep, Default Project being level 1 (a Home Project is level 2);
  a deeper `create` is refused `project-depth-limit` {maxDepth, attemptedDepth}. **Reclaim**
  (`src/project-reclaim.js`): archiving a Project gives it back to its direct parent, by the owner route or by
  `taskboard_project {action: "archive", id}` in the parent's own session (main for Home's Projects; any other
  caller `project-not-owned`). A Project can be archived whatever tasks it has (owner, 2026-12-24). Its active
  sub-Projects are archived along with it, in one core call; then the parent's session is woken once
  with its short final status (goal, task counts, done tasks with their latest reports). Its open tasks keep their status and
  their cards, but they are at rest (`src/project-suspend.js`, read live from the archive): their sessions' turns and their work sessions
  are stopped at once, and nothing wakes them, starts them or gives them a work session; what arrives waits, the owner's answers to
  their cards too. When the parent's session asks and there are unfinished tasks (watching ones do not count), the answer is
  `pending` and the owner decides on a card (Allow / Decline; `archiveRequest` on the Project record, so it survives a restart);
  without unfinished tasks it archives at once, unless a Project session still runs: `project-open-work` {reason: "running", count}.
  Unarchive (owner only) restores the Project and the sub-Projects that were archived along with it (`archivedWith`), not one archived
  before; each task that has something to do is told once to go on, and so is a Project session whose turn the archive cut (`cut`).
  A task that only waits for its own watch is told nothing, unless the archive cut its turn (`cutTasks`).
  A stop the owner or a manager had made stays. A Project session archived or restored in DSH itself does the same to its own Project
  alone. Default refuses `default-project`. No sub-Project is created or started under a Project that is archived; one that never had a
  session rests with its parent, one restored alone counts by itself.
  **For the board tools an archived Project is not there** (the owner, 2026-12-25), nor is anything below it (`isHidden`): the reads,
  counts, near matches, searches and live snapshots leave it out, and as a target it is `project-not-found` (a task in it `not-found`,
  or not in the answer) with a hint. Only `taskboard_read {archived: true}` shows the archived ones, and those alone. A task that waits
  for one in an archived Project shows its status as `archived`. A sub-Project restored alone works with itself and what is below it;
  main sees it again once the Projects above are restored. The owner's page and its routes see every Project (`project-archived`).
  An archived Project's name is free for a new one beside it; the restored one then gets a number, "Name (2)" (`withFreeNames`).
  **Between Projects** (`src/project-exchange.js`): main and every Project session have
  `taskboard_project_exchange` (`ask` a related Project, `answer` a received question once) and
  `taskboard_project_search` (`q`, `projectId`, `scope`). Related means an ancestor up to main or a descendant;
  itself, a sibling or another branch is refused `project-not-related`. Question and answer are kept in the board's
  `projectExchanges` list and wake the other session as board facts, marked as that Project's words, never the owner's;
  no task changes. The search reads task and Project briefs, additions, latest reports and the visible conversation
  (core `projectSessions.conversation`, from the log alone) and returns the newest five excerpts with their source;
  texts that look like they hold a secret are left out. Archived descendants only with `scope: "archived-descendants"`;
  asking one is refused `project-not-found`. Both conversations show one collapsed row, "A asked B".
  After the core archive/unarchive call the route publishes a fresh board frame (even on core failure/refusal), so
  an open Project page updates Archived/active without reload; archive state is still read live from
  DSH. Unarchive on a real archived → unarchived transition queues one durable record on the Project
  wake lane (`source: fishball-core-project-sessions`, delivery `{projectId, taskId: null}`): the exact
  nonblank instruction as a waking plugin-origin wake item (origin `plugin`, delivered once after
  resume even with no live Agent — not a raw owner-sourced message or owner words), or with no
  instruction one non-waking `Project unarchived` context notice that rides the next natural step;
  repeats while already unarchived queue nothing, later archive cycles queue again, and a queue
  failure is logged best-effort. The owner `POST project/start` route accepts `{projectId|id,
  brief:{goal,criteria,background}}` or flat `{projectId|id, goal, criteria, background}` (no `icon`
  field), validates a non-empty brief naming the field, migrates a legacy Project with a complete
  brief (legacy Start with brief), refuses Default/unknown/archived/deleting
  (`default-project`/`project-not-found`/`project-archived`/`project-deleting`), retries `start-failed`
  reusing the stored reserved session/requestId/brief, replays an identical complete brief
  idempotently and refuses changed/partial brief fields naming the brief field. Project
  `icon`/rename/archive/unarchive/start/delete are owner routes; `GET project-session` is the verified
  lookup behind Open Project session. Project deletion archives the removed Projects' bound Project
  sessions **before** closing their tasks (publishing a fresh frame after that archive call), then
  moves the closed tasks to Default. A task session's abnormal end or failed start is told to its
  manager (DESIGN §42.11).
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
- **Acceptance evidence**: the board and `taskboard_read` (by task id) return the last accepted final review as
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
- **Next steps**: when Home's last open task closes, the model main runs on is asked once, without a session or
  tools, for up to two next steps; pressing one quotes it into main's composer and sends nothing (contract §4
  Next steps).
- **Host-enforced statuses**: attaching a session only records the binding; a running attached
  session forces and holds a work task `in_progress`; an attached session waiting for the owner (a question,
  plan review or permission) holds the task `blocked` ("Waiting for you") until the wait ends, then
  it returns to `in_progress`. A managed session may belong to only one live task. Refusals include
  the allowed statuses and a hint; the [contract](<../../dsh-fishball/docs/plugins/fishball-taskboard.md#31-status-rules-host-code-the-same-rules-for-every-manual-change>) lists the transition rules.
- **Wakes**: no status is passive. Unattended In progress work (including new, reopened, sent-back
  and migrated tasks), unattended blocked tasks whose hook resolved, and old or reopened watching tasks
  with nothing armed wake the owning manager: the owning Project session for a non-Default task, or main as the root
  Project session for a Default task. Final-approval completion, owner Drop and manager follow-ups
  of a non-Default task go only to its owning Project session and never wake main; Default tasks
  wake main. A task move wakes only its destination manager (main when the destination is Default,
  the destination Project session otherwise), never the old manager. A fired watch is delivered
  only to its own task Session (A04) when it has one. Send back's
  instruction rides the task's lane (its own task Session when it has one, else its owning Project
  manager); the owner's Reopen resumes the task's original Session and delivers its instruction there
  alone (L07), while a dropped task without its own Session uses the owning-manager path. After each
  completed turn of the owning manager's lane the board queues unresolved conditions again; Project
  sessions also follow up at their own turn ends for tasks currently in their Project. Core applies
  the shared quiet window and waits for idle before starting an automatic turn. There are no
  routines, daily limits or expiries. Each wake (the shared `fishball-shared/wake-notice` shape) says why
  now, what clears it (ending the turn does not) and per task only the options valid now. One turn is
  one notice: a task that woke Fishball alone keeps its own notice; several tasks share one heading,
  each entry with its unprocessed age and, from the second wake in a row, its wake count.
  **Wake-loop guard** (FIX-WAKELOOP, [design](<../../docs/design/wake-loop-guard/README.md>)): on a manager lane, a
  completed turn after an admitted wake that left the task, its hook, bindings and reports unchanged is an ineffective
  answer (`wakes[unitId].stall`; any such change resets it). The unit then backs off (5, 10, 20 min; `STALL`), its next
  wake carries a `Still waking you` line with what clears it, and at the second ineffective answer the board blocks a
  blockable unit itself on a projected userFeedback question card (one non-waking notice to its manager; the owner's
  answer unlocks it as usual). A unit that cannot be blocked (a watching task) stops waking after four. The guides and
  core's personas tell managers to block a task with a hook when the owner says to hold off.
- **Watches** ([design](<../../docs/design/simple-watch/README.md>)): every so many whole minutes (60 by default, from 1 up, no other
  limit) a prompt runs once in a new session of its own, which is closed again and wakes nobody. A Project session sets watches in its
  own Project, a task session on its own task, the owner with **New watch**; main in every Project, where it can change nothing else. Each
  check is one model turn, also with no news, and the form and the tools show how many a day that can be. At most one check per watch and
  three on the board run at once. A check knows its prompt, what was reported before and a short note of its own; it reads files, runs
  commands and reaches the web, but changes no file, asks for no permission and has only the connected tools the owner named in
  Fishball's settings. What it **found** stops the watch, releases the tasks that wait for it and goes once to the session that manages
  the task, for the owner to hear. A failed check is only shown and not repeated before the next one. A task that waits for a watch it set
  itself is not reminded while it waits for nothing else; a resolved hook, a due step, words of the owner or a work session that stopped without a report still wakes it. A find is told to the
  task's own session too, whatever the task waits for. An archived Project's watches stop, those of the Projects in it only when they are archived too.
- **Blocks and old watches**: A block requires one time, dependency, or user-feedback hook, at creation
  too. An old watching task with a timer, time or task-done trigger fires and stays `watching` (shown **Fired**) with one `watchNoticeCurrent`
  trigger fact for its task Session; the task's response and single re-arm (new arm id) replace that
  state, and old trigger notices stay obsolete. A dependency on a watching task resolves when it fires.
  Old watches are never converted; an old scheduled one checks nothing. The board runs no scripts: a script watch from an older board is backed up and marked retired, never fired
  ([Retired script watches](<../../dsh-fishball/docs/plugins/fishball-taskboard.md#retired-script-watches>)).
- **Caps** (row settings, default 500 each): `maxOpenTasks` open tasks (adding past it is refused
  `limit-reached`); `maxClosedTasks` done/dropped tasks, past which the oldest closed tasks nothing still
  references are removed; `maxWatchHooks` saved watch hooks, past which the oldest hooks no task's watch
  names are removed (or the save is refused when none can go). `taskSessions` (boolean, default `true`)
  gives each new work task its own task session: when off, `taskboard_add` creates board cards only (no task
  session, handoff journal or tasks folder) and `recoverHandoffs` finishes only starts a manager asked for. See the contract §2 "Caps" and
  "Automatic task sessions".
- **Returns**: an attached session's `turn-finished` is the board's (no competing core wake); with an
  owner-picked Auto-update model, a returning step with auto-judge instructions is judged by one forced
  `step_transition` call (done, redo or a handoff to Fishball). Task statuses stay host rules.
- **Task board tab** on the Fishball page. **Home** is a cockpit: a dark band with four numerals
  (In progress, Blocked, Awaiting review and Watching; no bars), then **Needs you** (with Approve), Running and Blocked rows across Projects
  (two rows, the third peeking; a zone has no click of its own: its heading or body presses its numeral — Needs you Awaiting review, Running In progress, Blocked Blocked — which is highlighted and lists that status), next steps and memos; the band's Procedures button
  opens the global procedures. The board lists no Projects: the page's sidebar list "Project sessions" is the only one, and it
  opens an archived Project's page here through the client service `fishballTaskboardView.openProject`; its Main
  session row puts the board back at Home (`openRoot`). Archived Projects are excluded from
  Home's counts and zones. A **Project** shows its own tasks in status sections
  under a sticky breadcrumb (its name quotes the Project) and a summary with a stacked status bar (work
  statuses only; watching tasks are not in it) and counts. A non-Default Project page header carries
  the Project session strip: icon avatar, live inline-renamed Project name, state chip
  (Starting/Active/Start failed/Running/Idle/Archived/Unavailable), Open Project session (verified
  `GET project-session` lookup then `openProjectSession`, using `uiWorkspace.openSession`), Archive
  project icon button with a short confirmation on active non-archived Projects, More overflow with
  Delete, and when archived a banner with optional unarchive instruction (omitted when blank) and
  danger-area Delete; archived pages hide task owner writes and the procedures entry. On a Project's own
  Project session (docs/design/taskboard-child-persistence, Scheme B) every entry opens the board rooted at
  that Project once, whatever place in it was last browsed (coming back from DSH's Plugins or Scheduled tasks panel is
  an entry too; unsent text at the place left is lost, an open procedure draft stays, over that root), in the split or
  floating pane it already has, so a board the owner collapses or closes, also while its data loads, stays that way until the next entry; there the strip
  shows no Open of itself. A choice there or on the board (a report, Open, Archive, Delete,
  another place) or leaving the session drops an earlier report, session or deletion-preview lookup still on its way. Default
  Project's header has only its editable icon/name metadata (no strip, Open, Archive or Delete).
  Retry start (start-failed) POSTs `project/start {projectId}` only; legacy Start with brief opens a
  form for goal, criteria and background and POSTs the flat fields; both use the registered owner
  start route. Archive/unarchive change no task's status, card or watch state and publish a fresh
  board frame so open pages update Archived/active without reload. A watching task's card shows its prompt, a countdown
  to the next check, how the last one went, and Edit, Pause or Resume. Screens, rows and sections move with shared CSS motions (off under reduced motion). A card quotes its task into the
  composer; a procedure task shows its current stage's steps and a link to its flow. **Procedures**
  lists and edits the library. The owner can Drop, Approve, Reopen, Send back, edit a Project's icon/name,
  Archive/Unarchive a Project and delete a Project (archive its Project sessions first, drop its
  tasks and keep them in Default Project), and decide reviews and feedback in the chat waiting panel
  (and in Project conversations, scoped to that Project's subtree). **Compaction reminder**: memos
  after compaction in main only (Project sessions get a filtered live snapshot and no memo reminder).
- **v4 migration**: the first v4 start copies the v3.2 board to a byte-checked `.bak` beside it, then
  migrates it once (`todo` becomes `in_progress`; a `watching` task becomes a watching task, split
  from its work when a session is attached). The v3.2 file is never deleted. The older alpha reset of
  the domains before v3.2 still runs once. The native /goal is no longer taken over.

## Structure

| path | what |
|---|---|
| `index.js` | the row: store, reset, routes; while core is bound: main/Project/task role setups, prompts, panels, observers, scheduler, page topic |
| `client.js` | the Task board tab (browser half): the entry, which loads its parts and starts the tab |
| `client.resources.js`, `client.kit.js`, `client.style.js` | the browser constants and copy (en/zh); the shared kit (requests, write outcomes, primitives, the board feed); the style sheet |
| `client.directory.js`, `client.procedure.js`, `client.project.js` | the screen frame, directory and scrollport (places, scroll, focus); procedures; Project header strip, icon picker, rename, archive/unarchive and brief/retry UI |
| `client.watch.js` | the watch form, a watching task's card and the watch lines on a work task |
| `client.cards.js`, `client.board.js` | a Project page's cards and review decisions (with the chat review row); the manager's board, Home, settings and the registrations |
| `src/board.js`, `src/rules.js`, `src/tasks.js` | task/memo rules; the status rules; bindings, activity and host-forced statuses |
| `src/input.js` | the input boundary (refusals, key checks, bounded text, explicit instants, versioned records, action → keys dispatch) |
| `src/projects.js`, `src/procedures.js` | Projects: names, paths, counts, the deletion scope and its fence; procedures: the library, a task's copy and its hold, the step actions |
| `src/wake.js`, `src/scheduler.js` | reminder eligibility, wake text and delivery |
| `src/blocks.js`, `src/prompt-watch.js` | block resolution; watches: definition, countdown, checks, what holds one |
| `src/check-runner.js` | the checks that run now, and their cancelling |
| `src/watches.js`, `src/watch/*.js` | the triggers of old watching tasks; what a stored watch is, the upgrade of removed script watches and the board's backups |
| `src/sessions.js`, `src/updater.js`, `src/model.js`, `src/updater-constants.js` | session states; returns and the step judge; the model port |
| `src/service.js`, `src/tools.js`, `src/project-tools.js`, `src/project-entries.js`, `src/project-handoff.js`, `src/project-prompt.js`, `src/config.js` | shared task operations composing the services below; main coordinator tools; own-Project tool text/entries; Project handoff/brief/live view helpers; Project-filtered prompt/live context; typed settings (`taskSessions` default on); `src/routes.js`, `src/view.js`: owner routes and board/Project view |
| `src/close.js`, `src/owner.js`, `src/reviews.js` | the one close queue, its recovery and the connector's stop and release; the owner's Drop, Approve, Send back and Reopen; review payloads and the decision rule |
| `src/procedure-service.js`, `src/project-service.js`, `src/board-context.js` | steps and the procedure library; Projects, create/start/handoff, owner icon/rename/archive/unarchive/start routes and deletion (archive Project sessions before task close); the services' shared Store, fact routing/move bookkeeping and helpers |
| `src/store.js`, `src/migration.js`, `src/prompt.js`, `src/panels.js` | the store, its one-at-a-time queue and the one-time alpha reset; the v3.2 → v4 migration; the prompt guide, live board context and compaction reminder; core's waiting panel and sidebar notices |
| `src/constants/*.js`, `src/constants.js` | the values by business area (host names, statuses, transitions and refusal codes, persistence, closes, Projects, procedures, presentation, scheduling); `constants.js` re-exports them all |

## Testing

```bash
npm test -w fishball-taskboard
```
