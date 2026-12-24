# `fishball-taskboard`: Fishball's task board, with Projects, Project sessions, task-scoped sessions and wakes

Status: Task Board v4 (2026-12-09, `design/taskboard-v4`), the owner-approved
[v4 design](<../../../docs/design/taskboard-v4/README.md>) (its "Owner's final answers" and "Decisions taken in
the build" win) on the [v3 design](<../../../docs/design/taskboard-v3/README.md>) and the
[task-scope proposal](<../proposals/task-scopes/README.md>). Package, folder and row keep the name
`fishball-taskboard` (`amenities/taskboard`). PS1 Project sessions
([design](<../../../docs/design/project-session/README.md>)) are implemented through the
current staging: Project creation/start and handoff, Project-role board/chat surfaces, Project
routing and review rows, Project page/Home/icon/archive UI, Fishball-styled Project
conversation, the `taskSessions` switch (CANCEL-IMPL; on by default since 2026-12-22, §2), and W16/TBROUTE (the owner
`POST /api/fishball-taskboard/project/start` route, a fresh board frame after
archive/unarchive, and the durable Project-lane unarchive instruction/non-waking notice; W17b
documents them below).

## 1. What it is

- **One board, Fishball's own.** One durable board per Fishball profile. Its coordinator tools,
  all-Project index, guide and memo pad exist in the Fishball manager's main scope
  (`manager.registerSetup`); a non-Default Project gets its own Project session
  (`manager.registerProjectSetup`) with own-Project board tools and a Project-filtered guide and
  live context; a task session (every new work task's, unless `taskSessions` is off) gets only its own-card operations. No other DSH session has a board tab or
  judge. Without a compatible `fishballInstance` (apiVersion 2) the row is inert: no tools, no
  timers, no model calls, and its routes answer 503 `board-unavailable`.
- **Projects.** Tasks are flat; each lives in exactly one Project, a board folder (not a DSH working
  directory). Projects nest without a depth limit and own no status, worker, review, hook or wake.
  Each non-Default Project carries a built-in SVG `icon` (default `folder`), a reserved 1:1 Project
  session (`projectSessionId`), its start status, and one immutable first brief for that session;
  `archived` and `running` are live read views (DSH's archive list and the live Agent), never
  stored Project fields. Default Project has no separate Project session: main is its root Project
  session. Dependencies between tasks are block hooks by task ID, never containment.
- **Sessions under tasks.** Fishball attaches managed worker sessions to tasks
  (`taskboard_attach`). A worker session is identified by `(targetId, endpointEpoch, sessionId)`:
  core's local target id and epoch and the remote root session id. Each worker session may be
  attached to only one live task. Separately, each new work task gets its own task session, its
  engineering lead (`taskSessions`, on by default, §2 "Automatic task sessions"); with the setting off a
  new task is a board card until its manager starts that session (an already bound task keeps its Session).
- **Two task kinds** (v4, the owner 2026-12-09). A **work** task is worked by sessions. A **watching**
  task keeps monitoring something that keeps happening; each time its watch fires, its own task
  Session is told why and takes its reaction (A04). A new scheduled watching
  task has no task Session and cannot be armed that way (an already bound watching task keeps its Session and
  can still be armed by that Session). There is no backlog status: `todo` and the `watching` status
  of a work task are gone.
- **Host-enforced statuses** (§3.1). No model approves or infers a transition.
- **Wakes** (§5): no status is passive. Unattended work and unlocked blocks wake the owning
  Project manager: the non-Default Project's Project session, or main as root Project session for
  Default tasks. A watching task with no arm wakes its owning manager; a fired watch notice goes
  to that task's own Session alone (A04) when it has one. Final-approval completion, owner Drop and
  manager follow-ups of a Default task wake main; the same manager-level facts of a non-Default
  task wake only its owning Project session, never main (owner decisions 1 and 2, 2026-12-19). A
  task move wakes only its destination manager (main when the destination is Default, that
  Project's Project session otherwise); the old manager is not woken and its queued old-Project
  facts are withdrawn. Every condition keeps waking its owning manager after each of its turns
  until it is resolved. Routines and wake limits are removed.
- **Auto-update model = step judge** (§7): when an attached session of a procedure step with auto-judge
  instructions returns, one request to the model the owner picked from Fishball's own DSH must answer with one
  `step_transition` call (done, redo or unsure). Task statuses stay host rules; it writes no notes.
- **Native /goal is no longer taken over**: the bundle patches no longer disable the goal driver or bar.

## 2. Data

Storage domain `fishball_task_scopes_v4` (version 1; §8 migrates the v3.2 board into it), one global value, written through one queue (a
change starts from the previous commit; a write with an unknown outcome stops all later writes until a restart).
A change that changes nothing writes nothing and pushes no frame: in particular a scheduler evaluation
(§5) that moves no status, reserves or retires no notice, keeps the held stop and leaves every wake
record value-equal hands back the same document (review 2026-12-08 F3; before, every evaluation rewrote the whole file).
What the board shows from observed state alone is republished when it changes: session state, a target's
connection and the manager's session. A step block over an observed waiting session is judged as the
`blocked` / `waiting_for_owner` step the host forces (kept with the new block), whether or not an
evaluation has stored that yet.

The stored value:

```
{ revision,                         // +1 per committed change of Projects, tasks, memos, bindings or watch hooks
  projects: Project[], tasks: Task[], memos: Memo[], watchHooks: WatchHook[],
  bindings: Binding[],              // active and closed attachments (closed kept as history, bounded)
  wakes:  { [taskId]: WakeState },  // last wake, dependency observation and standing owner instruction
  stops:  '<managerSessionId>|<seq>' | null,  // the last manager stop that carried a wake (one wake per stop)
  heldStop: same | null,            // a stop that arrived while delivery was held; used when it opens
  facts?: { [noticeId]: Fact },     // derived board facts/notices until core accepts them (same dedupe key on retry;
                                    // the legacy pre-queue `outbox` is imported once and retired)
  receipts: string[],               // return receipts already handled (dedupe across restarts; latest 64)
  paused: null | { reason: 'owner-stop', at },// owner Stop of Fishball latches automatic delivery
  updater: { model: null | { provider, model } },
  timeZone: string | null,          // owner's IANA zone (last sent by the owner's page), else the host's
  deletion: null | Claim,           // a Project deletion in flight; fences its members, resumes after restart, and snapshots
                                    // the subtree's project_session_ids (and procedures) when confirmed
  closing: null | { taskId, step, overtaken, sessions: [{taskId, bindingId, sessionId, targetId, outcome}],
                     phase?: 'closing', taskSessionId?: string | null, generation?: number, at?: number },
                                    // L00: a whole-task close's early marker (phase 'closing', binding/generation covered) before
                                    // its first stop; the close journal between detach and record commit (§3.1); reported once after a restart
  deletions: [{token, deleted}],    // finished deletion receipts (latest 64), so a replayed confirm repeats its receipt
  ownerReopens?: [{submissionId, taskId, sessionId, expectedVersion, instruction, noticeId}], // U13a first-message reopen receipts
  closings?: Closing[],              // L09 displaced unfinished close journals
  handoffs?: HandoffRequest[],       // S04a card-creation handoff journal (optional; not part of revision): incomplete requests are never pruned
  suggestions?: { epoch, phase: 'active'|'pending'|'running'|'ready'|'none'|'failed', picks?: [{title, sourceId, stamp}] },
                                    // the emptied board's next steps (§4 Next steps); not part of revision, never in the board view
  projectSuggestions?: { [projectId]: the same record },  // every other Project's own
  reset: null | { at },             // the one-time alpha reset ran (§8)
  migration: { from: 'v3_2' | null, at, report?, backup? },  // the one-time v3.2 → v4 migration ran (§8)
  activity: { [taskId]: Activity[] } }  // Activity = {at, kind, text}; latest 20 per task, newest first
Project = { id: 'p_default' | 'p_<uuid>', name, parent_project_id: string | null,  // null: a root under Home
            icon?: 'folder'|'flag'|'rocket'|'book'|'wrench'|'flask',  // legacy records without one resolve to 'folder' on read
            projectSessionId?: 'session-fishball-project-<digest>',   // reserved on creation, bound once; absent for legacy/Default
            projectSessionStatus?: 'starting' | 'active' | 'start-failed',
            firstTurn?: 'awaited' | 'failed' | 'retried',   // until the session completed a turn (DESIGN §42.11)
            startTold?: number, goOn?: string,   // notices in a row; the newest "go on" fact
            startNotice?: { noticeId, again?, unread? },   // main was told that it needs a start (DESIGN §42.11); `unread` until it took the notice in: main's live board lists the Project only then
            brief?: { goal, criteria, background, ownerWords: ContentBlock[], ownerWordsLine?: string,
                      messageId, createdAt, attachments?: [] },  // the line sent above ownerWords; absent before 2026-12-24: the old one
            projectHandoff?: { requestId, state: 'reserved'|'bound'|'queued'|'admitted'|'failed', lastError? } }
            // p_default never stores the session group above: main is its root Project session.
            // Project view entries add live fields icon (resolved), projectSessionId, projectSessionStatus,
            // archived (DSH archivedSessionIds / core capability) and running (live Agent), plus direct/subtree counts.
Task    = { id: 't_<uuid>', kind: 'work' | 'watching', project_id, title, note, status, version, createdAt, updatedAt,
            blockedReason?: 'waiting_for_owner', block?, review?, procedure?,
            additions?: [{ id: 'ad_<uuid>', text, at }],  // ordered requirement additions after the brief (B06)
            latestReport?: { text, at },  // the task's latest published report, replaced only by another publish (U12)
            watch?,                 // watching tasks only: {id: 'wa_…', hookId, title, kind, state: 'armed'|'fired', armedAt, dueAt?, taskId?, firedAt?}
            migratedFrom?: 'todo' } // a v3.2 todo task, until its first status change (§8)
Binding = { bindingId, taskId, targetId, endpointEpoch, sessionId, title, attachedAt,
            endedAt: null | number, endReason: null | 'detached'|'released'|'retired'|'dropped'|'closed',
            lastReport?: { at, outcome, text, truncated } }
HandoffRequest = { requestId, at, project: {id, project_path}, created: [{id, title, project_id}],   // host call identity (S04a); original cards for replay
  items: [{position, taskId, sessionId, messageId, brief, state: 'reserved'|'bound'|'queued'|'admitted'|'cancelled',
           createdAt, boundAt?, queuedAt?, admittedAt?, cancelledAt?, lastError?, lastErrorAt?, toldAt?, onDemand?}] }
                    // toldAt: its manager was told of the failure; onDemand: a manager's own start (DESIGN §42.11)
                    // sessionId is reserved from requestId+position; messageId is fb_brief_<taskId>; brief is the frozen block snapshot
WakeState = { lastAt?: number, dependency?: {id, status, pending},
              owner?: {text},       // owner: a Reopen or Send back notice that stands while the task (or step) awaits Fishball (§5); keyed by task or step ID (§9)
               failed?: { noticeId, projectId, cause, code?, reason?, progress?, count?, steps?, told?, tried?, before?, unread?, again? },   // the task's incident (DESIGN §42.11); `told` also when the notice was part of a turn that ended in an error (owner, 2026-12-24)
               cutByClose?: string,   // a turn cut for a close still in progress
               paused?: { reason: 'owner-stop', at, noticeId } | { reason: 'manager-stop', at } }  // by task ID only: the owner stopped the task's own Session (split B05, DESIGN §41)
```

A fresh board holds one Project, `p_default` named **Default Project**, at Home; it is identified by
ID and never deleted. Project names are trimmed NFC text of 1–200 code points, without `/`, not `.` or
`..` and not an ID spelling (`p_default`, `p_<uuid>`); siblings (roots included) have unique,
case-sensitive names. A path joins the names from Home with `/` (`Work/Fishball`, no leading slash)
and is derived, never stored: a rename changes descendants' paths and nothing else. `icon` is one
of the six built-in IDs `folder`, `flag`, `rocket`, `book`, `wrench`, `flask` (`PROJECT_ICONS`;
default `folder`; unknown is `invalid-input` field `icon` on routes/tools; older records without
one read as `folder` without a migration write). A non-Default Project created with a session
group stores its reserved Project-session id, `starting`/`active`/`start-failed` status, brief and
single handoff record; a legacy non-Default Project has none of them and a partial/corrupt group
is refused.

Ordinary edits and automatic note updates apply directly. An explicit move to `awaiting_review`
files one review on the task with what the owner is accepting and how they can verify it. The
owner decides from Fishball chat’s **Waiting for you** panel.

Statuses per kind (v4; a task saved without `kind` is work, and `kind` never changes):

| Kind | Statuses | Created by |
|---|---|---|
| work | `in_progress`, `blocked`, `awaiting_review`, `done`, `dropped` | `taskboard_add` with an explicit `in_progress` or `blocked` (§3) |
| watching | `watching` (scheduled v2 lifecycle active/paused/stopped/starting/error; legacy arms keep armed or fired `watch.state`), `dropped` | `taskboard_add` with `kind: "watching"`, `status: "watching"` and a complete schema:2 `watch` (§3 Add) |

There is no `todo`. Task notes are optional strings with no length limit. Leading and trailing whitespace
is trimmed; an empty string clears the note. Limits: title 1–200, memo 1–4000, ≤ 200 memos; tasks and saved watch hooks
are capped by the owner's settings (Caps, below). `version` starts at 1 and rises with every change of that task.

### Caps (review 2026-12-08 F1; the user chose "auto-prune oldest closed")

Three settings of the row (typed, volatile, on its settings page; read at each check, so a change
applies at the next write). Before, one 500 cap counted closed tasks and nothing was ever removed, so a
board that had ever held 500 tasks refused every add.

| Setting | Default | Rule |
|---|---|---|
| `maxOpenTasks` | 500 | Only open tasks (not `done`/`dropped`) count. A `taskboard_add` that would pass it is refused whole, `limit-reached` field `tasks`. Only `taskboard_add` checks it (an owner Reopen does not, as before). |
| `maxClosedTasks` | 500 | After every write, past the cap the oldest closed tasks (by `updatedAt`, normally their close) that nothing references are removed with their activity, wake record and ended bindings. An open task is never removed. When every excess closed task is referenced, they stay until a reference ends (the next write prunes them). |
| `maxWatchHooks` | 500 | Saving one more hook past the cap first removes the oldest saved hooks (save order) that no task's watch names, as many as needed; when too few can go, nothing is removed and the save is refused `limit-reached` field `watchHooks`. |

### Automatic task sessions (`taskSessions`, default on)

`taskSessions` (boolean, volatile) is on by default since 2026-12-22 (the owner; DESIGN §42.11 has the rules for a stored `false`, existing tasks, duplicates and failures). Every new work card is handed off to its own Fishball task session — S04a's journaled `reserve`/`ensure` handoff when core provides both members, else S04's one-shot `create` fallback (no `handoffs` journal). Switched off (`false`), `taskboard_add` commits cards only and returns each created card with `handoff: {ok: false, code: 'task-sessions-disabled'}` (no `taskSessionId`, no reserve/ensure call, no journal entry, no brief and no tasks folder); `recoverHandoffs` finishes only the starts a manager asked for. A task that already carries a committed `taskSessionId` keeps its bound Session under the split's own-card/wake rules. The taskboard's guide, tool descriptions and Project guide are built at agent setup/remount from the live setting and state the mode in force; switched off, that is (a new task is a board card only; a new watching task gets no session and cannot be armed while off). Core's fixed role personas still contain some pre-CANCEL-IMPL/pre-PS1 wording, and the Project guide's watching-task sentence does not spell out that an already bound task keeps its Session (code copy outside this contract; open gap, DESIGN §42.8). Project sessions (PS1) are unchanged and work whether or not task sessions are on; main's read-only tool policy predates the split and stays read-only, and Project sessions are read-only too.

A closed task is **referenced**, so never pruned, while: an open task or its current procedure step
carries a dependency block on it (pending or already unlocked); an armed `taskDone` watch names it; it
has an active binding; it is the close journal's task (`closing`, also in the commit that clears it); a
  Project deletion's claim holds it; a queued board fact/notice names it; or this very write closed it (a
close's reply always finds its task). A saved hook is **referenced** while any task's `watch` (armed, or
fired and still on its watching task) names its ID. Pruning is derived bookkeeping applied after
the deletion fence, like the dependency latch, and never runs on a no-op change.

### Session state

Each active binding has a **state**, never stored as a task status:
- `running`: the connector's `sessions_list` summary of the managed root reports its root turn running
  (`running` true) or any of its direct subagents running (`runningSubagents` above 0): the same
  source and the same rule as the sidebar's running list (fishball-shared `sessionRunning`, DSH's
  spinner rule, 2026-11-29). A root whose own turn ended while its subagents still work stays
  `running`, so it holds its task `in_progress` and does not wake the owning manager; a connector without
  `runningSubagents` reads 0;
- `waiting` (2026-11-30): the summary's `pendingInteraction` is true: the session waits on the owner
  (a question, plan review or permission prompt; fishball-shared `sessionWaiting`). Waiting beats
  running, as DSH's amber warning dot beats its spinner (Rows.tsx `sessionStatuses`), so such a
  session is never also `running`. It holds its tasks `blocked` (§3.1 rule 0) and never wakes the owning manager,
  which gets the question through its normal channel;
- `idle`: connected, still managed by this Fishball, not running or waiting (or its `turn-finished` was just seen);
- `unknown`: the target is not connected, its epoch retired, or no answer yet.
A managed-sessions read (`sessions_list` through core's target-bound bridge) that no longer lists
the session closes its bindings with reason `released` (release, take-back or deletion). A binding
closes with `retired` only on proof that its epoch is gone: its target is connected on another
endpoint epoch. A missing target or a failed read proves nothing; the binding stays, `unknown`.
The owner's Drop and a Project deletion close a task's bindings with `dropped`; any other close uses
`closed` (§3.1); `taskboard_detach` closes one with `detached`.

## 3. Tools by role (main, Project and task)

A refusal is the returned value `{ok: false, code, field?, …}`; tools never throw. Every successful write
returns the new `revision`. An unknown key is refused first, before any other check, as
`invalid-input` naming it (`tasks[i].<key>` for an item): the removed `parentId`, `subtasks` and
`progress` are refused even as `null`, `[]` or `0`. A refused call changes nothing (no revision, no wake).

**Main's registered tools (16).** The coordinator tools `taskboard_read`, `taskboard_project`
(`create`/`start` only; `rename`/`list`/`delete` are refused `project-not-allowed`), `taskboard_project_message`
(main only), `taskboard_memo` (main only), plus the Default-pinned own-Project entries
`taskboard_add`, `taskboard_update`, `taskboard_append`, `taskboard_attach`, `taskboard_detach`,
`taskboard_task`, `taskboard_procedure`, `taskboard_step`, `set_project_icon`, `taskboard_watch_pause`, `taskboard_watch_resume` and
`taskboard_watch_convert` (the same operations and rules as a Project session, with the trusted scope
pinned to `p_default`). Main has **no** `taskboard_write_watch_hook` and no owner-decision tool.

| Tool | Parameters | Success |
|---|---|---|
| `taskboard_read` | main: `taskIds?` (subset), `project?` (ID or exact path); Project session: `taskIds?` (own direct tasks only), `project?` (own Project ID or exact path; any other is `project-not-owned`) | main: `{ok, revision, managerSessionId, timeZone, now, paused, updater, targets:[{targetId, name, state}], unassigned:[{targetId, sessionId, title, state}], unfinished, memos, watchHooks, defaultProjectId, projects:[{id, name, parent_project_id, project_path, icon, projectSessionId, projectSessionStatus, archived, running, direct, subtree, goal? (its first 120 code points; not in the page's board view)}], procedures, home, scope?, tasks:[TaskView]}`; Project session: `{ok, revision, timeZone, now, paused, targets, defaultProjectId, projects:[own + descendant entries], procedures:[available to own Project], scope:{project, direct, subtree}, tasks:[own direct TaskView]}` (no memos, watchHooks, unassigned, home or other Projects' tasks) |
| `taskboard_add` | `tasks` (1+ work `{title, goal, criteria, background, note?, status, block?, procedure?, kind?}`, or watching `{title, note?, status: "watching", kind: "watching", watch}` with a complete schema:2 `watch`), `project?` (main: omitted or `p_default`/its path only, anything else `project-not-owned`; Project session: own Project ID/path or omitted, anything else `project-not-owned`) | `{ok, revision, project:{id, project_path}, created:[{id, title, project_id, handoff}]}` (`handoff`: scheduled Watch `{ok: false, code: 'scheduled-watch'}`; work card `{ok: true, taskSessionId}` with `taskSessions: true`, else `{ok: false, code: 'task-sessions-disabled'}`, Add below) |
| `taskboard_update` | `id`, `expectedVersion?`, and either edits (`title, note, status, block?, review?, watch?, procedure?`) or a move (`project_id` alone); a scheduled Watch edits `title`/`note`/complete schema:2 `watch` through the coordinator (Host prompt/timing edit first); a schema:2 `watch` on a legacy watching card is an explicit conversion; a legacy arm `{hookId, taskId?}` is only for an existing bound legacy task Session (A02) | `{ok, revision, task}`; a close move also carries `sessions` / `taskSession` where defined |
| `taskboard_append` | `id`, `text`, `expectedVersion?` (B06): append one requirement addition in order; the brief, owner words and note are never replaced | `{ok, revision, addition, task}` (a card with no task Session queues no task wake; with `taskSessions` off that is every new card) |
| `taskboard_project` | main only: `action: "create" {name, parent_project_id?, icon?, goal, criteria, background}`, or `action: "start" {id, icon?, goal?, criteria?, background?}`; `rename`/`list`/`delete` are refused `project-not-allowed`; a Project session gets a refusal-only entry (Projects below) | `{ok, revision, project:<Project view entry>, session:{sessionId, status}, handoff:{ok:true, sessionId} | {ok:false, code}, next?}`; see Projects/Project sessions below |
| `taskboard_project_message` | main only: `project` (ID or exact path), `text` (nonblank, exact text kept) | `{ok: true, project:{id, project_path}, sessionId, state: "queued"}`; see Project sessions below |
| `taskboard_memo` | main only: `id?`, `text?`, `delete?`: no `id` adds a memo (`text`); `id` + `text` replaces its text; `id` + `delete: true` deletes it | `{ok, revision, memo}`; a delete answers `{ok, revision, deleted: id}` |
| `taskboard_task` | `action: start {taskId} | message {taskId, text} | answer {taskId, requestId, text} | escalate {taskId, requestId, question, reason} | stop {taskId} | resume {taskId, text?}` for own direct tasks | `{ok, revision, task, ...}` with the action's outcome (DESIGN §42.11) |
| `taskboard_give_up_own` | task session only: `taskId`, `reason`, `progress` | the own card as `taskboard_read_own`, plus `failure: {cause: 'give-up'}` (DESIGN §42.11 "Giving up") |
| `taskboard_ask_project` | task session only: `taskId`, `question`, `stepId?` | `{ok, revision, requestId, task}` |
| `taskboard_attach` | `taskId`, `sessionId`, `target?` (targetId or target name; optional when exactly one target is connected), `expectedVersion?`, `stepId?` | `{ok, revision, bindingId, sessionState, from, to}` |
| `taskboard_detach` | `taskId`, `bindingId` | `{ok, revision, closed: bool}` |
| `taskboard_procedure` | `action: list {project?} | create {name, stages, project_id?} | update {id, expectedVersion, name?, stages?} | delete {id}` | a Project session (and main's `p_default` scope) lists only procedures available to its own Project (own + ancestors + global), creates only its own Project's procedure, and updates/deletes only its own Project's procedures; foreign/global/ancestor are `project-not-owned` |
| `taskboard_step` | `taskId`, `stepId?`, `action: done | skip | redo | block | revise`, `expectedVersion?`, `review?`, `note?`, `block?`, `stages?` | the existing step rules, scoped to own direct tasks (`task-not-in-project` for a foreign/missing task; `revise` only on its own task copy) |
| `taskboard_watch_pause` | `id`, `expectedVersion?` | `{ok, revision, task}`; pauses the Host schedule with `edit({active:false})` (silent: no `actorSessionId`), sets lifecycle paused(owner); refuses legacy/non-watching `watch-not-scheduled`, closed `TASK_CLOSED`, pending/stop conflict `watch-state-conflict`, missing schedule `schedule_not_found` |
| `taskboard_watch_resume` | `id`, `expectedVersion?` | `{ok, revision, task}`; resumes via pinned `edit({active:true})` or recreates a vanished schedule after preset precheck; refuses met stop rules with `watch-stop-met` and dropped/closed tasks |
| `taskboard_watch_convert` | `id`, `watch` (complete schema:2), `expectedVersion?` | `{ok, revision, task}`; explicitly converts a legacy watching card: creates the Host schedule, stores v2 `watch`, clears the old arm/unused hook, preserves task id, Project, note, title and status; a failure leaves the legacy card untouched |

`taskboard_project_message` is listed in its own row above and detailed under Project sessions.

**Scheduled Watch tools and preset.** A new watching item requires a complete schema:2
`watch {schema:2, schedule:{frequency:{everyMinutes}, window:{start,end}, timeZone}, waitFor, lookIn:{sources, guidance?}, replyCriteria, stop:{whenReplyReceived?, whenTaskClosed?, notAfter?:{date}}}`; a legacy arm or
mixed legacy/v2 shape is refused `invalid-input` on `watch`. `lookIn.sources` must name connected
vetted read-only sources. Task Board ships no source manifest yet, so no source is currently available;
every selected source, including absent `slack:*`/`calendar:*` sources, is refused `watch-source-unavailable`. The coordinator
calls `agentPresets.resolve('fishball-watch')` before any board/Host write, omits `actorSessionId`
on every `schedule.create/edit/delete` call (silent actor), passes `timing:{kind:'rrule', rrule}`
with the `[fishball-watch] watch_id=w_…` first-line prompt marker, and exposes the Host port
`fishballWatch` with `finish`/`inspect`/`reconcile`. The core patch inserts preset
`preset-fishball-watch` (id `fishball-watch`, order 920, plugins `fishball-taskboard/watch-tool-root`
and `fishball-taskboard/watch-finish`). The root exposes exactly `watch_finish` plus the vetted
read-only MCP allowlist from slice B's source manifests. Source health is resolved live at runtime from connected MCP servers and registered public tool definitions; a manifest pins its source-binding arguments (such as an account name) at the tool root and the inspected input-schema digests, so a missing/drifted tool fails closed. The preset filters its scoped system-prompt assembly so global and `mcp:*` server-instruction sections do not leak into Watch Sessions. `watch_finish` takes `{status:'found', reply:{source, conversation, sender, receivedAt?, excerpt, evidence}, coverage:[…]} | {status:'none', coverage:[…]} | {status:'unavailable', unavailable:[…], reason}`
(`coverage` is required for both `found` and `none` and must cover every selected source exactly once),
derives identity only from the host `source.kind='schedule'` user message plus the matching
`schedule.history` receipt (model-supplied ids ignored; host-recorded provider ids plus sender/subject/date/conversation metadata from the Session's MCP tool results drive the fingerprint, with aliases of one message canonicalized to one preferred id and claimed ids required to match record metadata; waits boundedly and returns retryable
`receipt-pending`), and returns `{ok:true, watchId, taskId, runId, identity, outcome, stop}` or a
refusal (`unknown-watch`, `paused`, `stopped`, `duplicate`, `invalid`, `source-not-selected`,
`coverage-incomplete`, retryable `pending-full` when the pending-report FIFO is at capacity). Empty/duplicate/error runs are silent; an unhealthy selected source records an
`error/source_unavailable` run immediately with no report. A new reply creates one durable project-level
report (surviving task drop/close/move) on the owning manager lane from a FIFO pending queue of immutable
event snapshots, and pauses the Host schedule when stop rules are met (the silent pause still runs while
owner Stop holds report delivery). The read model exposes safe pending-intent states for the card
(`Reply found — delivery held`, `Stop pending`). See
[the Watch redesign](<../../../docs/design/watch-redesign/README.md>) and its contract.

TaskView = Task (with `kind`) + `project_path`, `sessions:[{bindingId, targetId, endpointEpoch, sessionId, title, state, lastReport?}]`,
`latestReport?` (the task's own published latest report, absent until one is published),
`approvedReview?` (`{whatToReview, howToVerify}` retained after the owner approves a whole task),
`review?` (`{id, whatToReview, howToVerify}` while awaiting review), `leadFailure?` (why an open task has no working
lead: `{kind: 'start', code}`, `{kind: 'turn', code?}`, `{kind: 'give-up', reason}` or `{kind: 'unhandled', count}`, DESIGN §42.11; not while the task is stopped), `allowed` (the statuses a manual
change may pick now, §3.1; `[]` while locked), `lock?` (`{code, hint}` while a waiting, running or
unknown session locks the status), `wake: {state, reason, nextAt?, lastAt?}` (`state`
`waiting-for-owner` while an attached session waits, the card's "Waiting for you"; `reason` is the
state; `delivery: 'unconfirmed'` while a reserved wake was not accepted by core), `activity`.
`projects` lists every Project in preorder (parent first, siblings in creation order), empty and
completed ones included: `{id, name, parent_project_id, project_path, icon, projectSessionId, projectSessionStatus, startError?, archived, running, direct, subtree}` (`startError`: why a `start-failed` Project's start or first turn failed, a code), where
`direct` and `subtree` count tasks by each of the seven statuses, the five work statuses and `watching` (subtree: the Project and all its
descendants). `archived` and `running` are live read state (DSH `archivedSessionIds` / the live Project Agent), never stored on the Project. `unassigned` lists the managed sessions the connected targets list now that are
attached to no task (shown, never turned into tasks). `unfinished` counts tasks not `done`/`dropped`.

- **Read** without `project` returns the whole board. With `project` it returns only the tasks whose
  `project_id` is that Project (closed ones included), intersected with `taskIds`, plus
  `scope: {project:{id, project_path}, direct, subtree}`; memos, targets, unassigned and watch hooks
  are not filtered.
- **Add** puts the whole batch in one Project. Only an omitted `project` selects Default Project;
  `null`, `''` or a non-string is `invalid-input`. A miss is `project-not-found` (field `project`)
  with `near_matches:[{id, project_path}]`, the children of the longest exactly matching prefix (Home
  when none); no folder is ever created. The whole batch is validated before anything is written,
  and one refused item refuses it all. Creation rules (v4):
  - `status` is required and one of its kind's: work `in_progress` (work staffed in this turn) or `blocked`,
    watching `watching`. Omitted is `INITIAL_STATUS_REQUIRED`; any other value (`todo`, `awaiting_review`, `watching`
    on work, `in_progress` on watching, …) is `INITIAL_STATUS_NOT_ALLOWED`. Both carry the kind's `allowed`
    (`["in_progress", "blocked"]` or `["watching"]`) and a hint.
  - `block` is required with `blocked` and refused with `in_progress` or `watching` (`invalid-input` field
    `tasks[i].block`). It is the `{reason, hook}` of Authored blocks below, so a hook-less `blocked` is
    never created; the only hook-less `blocked` is the host's `waiting_for_owner` hold (§3.1 rule 0).
    A dependency hook may name an earlier item of the same call, `{kind: "dependency", item: <index>}`
    (stored as that task's ID; only earlier items, so a batch has no cycle).
  - `kind` is omitted or `"work"` (a work task requiring the work brief `goal`/`criteria`/`background`), or
    `"watching"` (scheduled Watch redesign): a watching item requires a complete schema:2 `watch`
    `{schedule, waitFor, lookIn, replyCriteria, stop}` and is refused `invalid-input` on its `watch` field when
    missing or when given a legacy arm; it takes no `goal`/`criteria`/`background` (present brief fields are
    refused `invalid-input`, never silently dropped), no `block` and no `procedure`.
    It starts in lifecycle `starting`, creates a Host schedule after the preset precheck, has no task Session,
    brief, procedure or attach, and answers `handoff: {ok:false, code:'scheduled-watch'}`. Any other `kind` value
    is `invalid-input` field `tasks[i].kind`. Existing legacy watching tasks keep their old arm/hook engine.
  - `procedure` is allowed with any work status (§9); it is refused on a scheduled Watch.
  - **Handoff (split tasks S04/S04a; unless `taskSessions` is off).** Scheduled watching items are
    excluded from handoff (their created entry carries `handoff: {ok:false, code:'scheduled-watch'}`). With the setting off (§2
    Automatic task sessions) none of this journal/handoff runs and each created card answers `handoff:
    {ok: false, code: 'task-sessions-disabled'}`. When the setting is on, the batch commit also writes one
    `handoffs` request keyed by the
    host-stable request identity (the tool call's own `exec.callId`, never content), with each created card's
    batch position, reserved Session id (core's `taskSessions.reserve({requestId, position})`, a pure
    function of request id and position), message id `fb_brief_<taskId>` and frozen brief snapshot in state
    `reserved`; `bindTaskSession` marks it `bound` in the card's own binding write. Each incomplete item is
    handed off through core's reentrant `taskSessions.ensure({taskId, sessionId, requestId, position, brief})`,
    independently and concurrently, and the call waits for every handoff but never for a task's turn.
    `ensure` decides from the actual Session store and persisted history: an admitted brief reports
    `briefAdmitted({taskId, sessionId, messageId})` to this board's port (a no-op unless the card is bound to
    that same Session and the journal carries that item) and settles the item `admitted` without creating,
    resuming or delivering anything; otherwise it binds idempotently, resumes the original reserved Session
    (creating it under that id only when none exists) and queues the brief once as its first ordinary user
    input, marking the item `queued` (never admitted until the history credential is seen). A replay of
    `taskboard_add` with the same request identity returns the original cards and project and retries only
    incomplete items; a different identity creates a new batch for identical content. On attach after a
    restart `service.recoverHandoffs()` finishes the items an interruption left open, never one recorded as failed
    (`lastError`): that one's manager is told once and starts it again (DESIGN §42.11); a card closed or gone before
    its handoff is `cancelled`. The brief is one text block (`Fishball task <id>: <title>`, then the Goal,
    Acceptance criteria and Background sections, and for a watching card with a nonblank note a
    `Reaction each time its watch fires` section, A01), followed, only when the card stores owner words, by
    a line marking the owner's words as background for reference only (never an instruction to create this or other tasks again) and those blocks unchanged. The call answers each created entry's `handoff`:
    `{ok: true, taskSessionId}` or `{ok: false, code}` with core's code (`task-session-unavailable` without
    core's members, `task-session-mismatch` when the reserved id names another task's stored Session or a
    non-ordinary one, `task-brief-undelivered` for a card bound but without its brief, `task-handoff-cancelled`
    for a closed or missing card, `handoff-failed` for a malformed ensure answer or an error without a code);
    a failed handoff leaves its card created and journaled until its manager starts it again. `revision` is the board's after the
    handoffs' binds. Core also holds that task Session's wake lane (`brief-pending`) and puts the brief ahead
    of any later or restored input until the admitted history credential clears it; S04's one-shot `create`
    remains the fallback when core has no `reserve`/`ensure`.
- **Move** is exactly `{id, project_id, expectedVersion?}`; `project_id` with any other edit field is
  `invalid-input` naming that field. Only the task's current owning manager (its Project session, or main
  for a Default task) may move a direct own-Project task; a foreign/missing task is `task-not-in-project`
  before any change. `project_id` must be an existing Project ID (a path is `project-not-found`); a
  destination under deletion is `project-deleting`; an archived Project is `project-archived`; a
  legacy/starting/start-failed destination or one without a bound active Project session is
  `project-session-unavailable`; Default is always an active destination through main's root Project
  session. Same destination is a no-op. A move changes only `project_id`, `version` and `updatedAt`:
  status, `taskSessionId`, generation, brief, owner words, additions, note, review, block or watch arm and
  work-session bindings stay; no session call is made. The old manager loses write access on the next
  guard read; queued old-Project manager facts for the task are withdrawn and refused by their
  `{projectId, taskId}` stamp, and the destination manager receives one manager-level move fact
  (task lane facts/instructions are untouched).
- **Attach** verifies with a fresh managed-sessions read that the session exists on that target and
  is managed by this Fishball (`SESSION_NOT_MANAGED`; `TARGET_UNAVAILABLE` when the target is not
  connected; `TARGET_AMBIGUOUS` when `target` is omitted and not exactly one is connected). An
  already-active pair reuses its `bindingId`. An active binding on a different task, in any Project (or
  a close still releasing the session), refuses a new attachment with `SESSION_ALREADY_BOUND`. Detach
  never stops, releases or restarts the session; a closed or unknown binding is a no-op (`closed: false`).

### Roles (split task B01, DESIGN §41.1; PS1 Project role in DESIGN §42)

The board tells roles apart by the frozen identity core hands each role setup (`manager.registerSetup`
main `{role:'main', sessionId}`, `manager.registerProjectSetup` Project `{role:'project', sessionId, projectId}`,
`manager.registerTaskSetup` task `{role:'task', sessionId, taskId}`), never by an argument. Main's
coordinator tools refuse any other calling Agent `not-manager`; main's Default-pinned entries and a
Project session's entries refuse a foreign/missing task or Project before side effects and re-check the
trusted scope inside every write (`task-not-in-project` / `project-not-owned`). Every role's tool
guard runs inside its own `execute`, so a direct/forced call reaches no close, stop, release,
managed-session query, board write or wake. A Project session gets its own-Project entries
(`project-entries.js`, `project-tools.js`) and the refusal-only `taskboard_project` and
`taskboard_write_watch_hook` entries (create: `project-create-main-only`, otherwise `project-not-allowed`); it never gets `taskboard_memo`,
`taskboard_project_message`, owner-decision routes or task-session control. A task session gets only
`TASK_OPERATIONS` when core provides its guarded task setup; main's session never mounts task entries.
Canonical Project refusal codes are lowercase (`default-project`, `project-not-found`,
`project-name-taken`, `project-deleting`, `project-session-unavailable`, `project-archived`,
`project-not-owned`, `task-not-in-project`, `project-not-allowed`); the old uppercase spellings
`PROJECT_NOT_FOUND`, `PROJECT_NAME_TAKEN`, `DEFAULT_PROJECT` and `PROJECT_DELETING` are accepted as
legacy aliases and mapped to them.

A task Session gets only the operations in `TASK_OPERATIONS` (`src/task-entries.js`), registered through core's
`taskTools.register` (S02: `taskId` required and equal to the caller's binding). B01 left that table **empty** (the
owner, 2026-12-18); each own operation is added by its own task, B02's being `taskboard_read_own`, B03's `taskboard_block_own`, L02's `taskboard_submit_own`, A02's `taskboard_watch_own`, B06's `taskboard_append_own`, B07's restricted `taskboard_step` , U12's `taskboard_report_own` and PS1-WORKER's `taskboard_ask_project`. Every entry passes one guard before its work, in
this order: another Agent than the setup's, or a `taskId` that is not exactly the setup identity's, is
`task-not-owned`; any argument other than `taskId` and its declared fields (the main tools' card selector `id`, a
self-declared manager flag) is `invalid-input` naming it; a `status` of `done` or `dropped` is
`SELF_CLOSE_NOT_ALLOWED`. The operation then sees `{taskId, …declared fields}` only. An operation may not declare
`taskId` or `id` (a TypeError at setup). The board needs a fishball-core with role setup (S03): without an identity
its main setup mounts nothing and logs `role-setup-missing`, and without `registerTaskSetup` and `taskTools` it
registers nothing for tasks.

**Own card (split task B02).** `taskboard_read_own {taskId}` declares no other field, so `taskIds`, `project`, `id`
or any other key is `invalid-input` naming it, and S02 refuses a missing or foreign `taskId` first. It answers
`{ok: true, task}`: the same card view `taskboard_read` gives for that task (brief, owner's words, note, status and
version, procedure steps, review, block, its work sessions, wake, allowed moves, activity), with no board shell (no
`revision`, counts, memos, Projects, procedures, targets, watch hooks or unassigned sessions). A refusal carries no
record and writes nothing. Dynamic context is split by role setup: main's guide, all-board live context and
post-compaction memo reminder are registered in main's setup; a Project session registers only its own
Project guide and filtered live context (no memos, no other Projects); a task Session registers no board
context, so neither its requests nor its first one after a compaction carry another card.

**Incremental append (split task B06).** `taskboard_append {id, text, expectedVersion?}` (main for Default tasks, a Project session for its own) and `taskboard_append_own {taskId, text, expectedVersion?}` (a task's own card only; another id is `task-not-owned` before any write) append one ordered requirement addition without replacing the brief, the owner's words or the note. All checks run in one write: unknown keys and nonblank `text` (`invalid-input` naming the key or `text`), then the open card at `expectedVersion` (`not-found`, `stale`, `TASK_CLOSED`). Success stores `{id: 'ad_…', text, at}` on `task.additions` in commit order and raises the task version; the card view lists them after the original requirements. Each committed addition of a card with its own task Session creates one task-addressed queue fact (`recipient: task`, key `addition:<additionId>`, never main), published like any board fact. The task's next input carries only the not-yet-delivered additions in commit order, each as one text block of its exact text (no brief, owner words or other task); while its current turn runs the queue waits, and after a batch is admitted a later append delivers only the new additions. An ordinary `taskboard_update` note edit creates no addition and queues nothing. A refusal writes no addition, version, activity or queue fact.

**Latest report (split task U12).** `taskboard_report_own {taskId, text, expectedVersion?}` is the task-role entry's explicit report publish. Its `taskId` is the caller's verified bound card (core's S02 guard and task-entries.js; never inferred from a session list or its order), and unknown keys, a non-string `taskId` or blank `text` are `invalid-input`. All checks run in one board write: the open card at `expectedVersion` (`not-found`, `stale`, `TASK_CLOSED`), then `task.latestReport = {text, at}` replaces only that task's previous latest report (exact text kept; no history or list) and raises the task version. Ordinary updates (note, title, status, procedure, owner decisions) spread the task and never create, replace or clear it; cards saved before U12 carry no `latestReport` and none is fabricated from notes, reviews, chat, sessions, activity or tool results. A refusal writes nothing. Success answers `{ok: true, task}` like `taskboard_read_own`, and the board view includes `latestReport` on open and closed cards. The card shows only the latest report text (with its task identifier for selection) in the open card and in the closed condensed row's details, even when there is no note; no transcript or old reports are shown.

**Report navigation (split task U13).** The report on a card is its own native button, outside the card's quote action: Enter or Space opens it, a click stops at the entry and never quotes the task. The browser first asks `GET /api/fishball-taskboard/task-session?taskId=<taskId>` (owner-only connection.fetch, `service.js` `taskSession`), which reads only that card's committed `taskSessionId` from the board document and answers `{ok: true, taskId, sessionId}`; a missing/blank task id is 400 `invalid-input`, and an unknown card or a card without a current task-session binding is 409 `TASK_SESSION_UNAVAILABLE`. Nothing is located from work sessions, task titles or report text, and a refusal or failed lookup shows one outcome line and changes no session. Only the latest click's answer is used, and an unmounted board ignores it. The verified `{taskId, sessionId}` is passed to fishball-page's client service `fishballPageView.openTask`; it is a separate approved target, never the manager id. The page reuses `ctx.uiWorkspace.openSession`, supersedes any earlier pending selection, and marks the page ready only when the gate is protected and the actually displayed session is either the manager or that approved task session (`data-fishball-main-view` marks the manager view). Approved task views keep DSH's native conversation presentation and composer; the main-only process hiding, history-preview hiding and manager chat filters do not apply there. A task session is never registered as main, and the board tab and its header entry remain main-only. The page's explicit return to main (its Fishball footer control, or any selection of the manager) clears the approved target and reuses the manager selection and history subscription. Acceptance of the browser navigation and direct send is deferred to the batch run with U12's report rendering.

**Completed-work answers (split task L13).** Main answers questions about completed or dropped work from the
task record alone. `taskboard_read`/`boardView` carry the brief, owner words, note, latest report, activity and an
approved task's `approvedReview: {whatToReview, howToVerify}`; the card view strips `taskSessionId`, pending
`review`, `everAttached` and `statusAt` and lists only active work sessions, so a closed card carries no
task-session binding or transcript. The dynamic prompt context (`registerPrompt`) renders only live board data
(armed watches, unresolved dependency hooks, open feedback answers), never session history. The main guide
(`src/prompt.js`) and the core main persona (`dsh-fishball/packages/core/src/persona.js`) tell main to answer from
the record, say plainly when a requested detail (raw tool output, command output, transcript) is missing, not
guess, and never read/list/search session history, unarchive or resume the archived session, reopen the task, or
message its session to recover it; only the owner's Reopen resumes it. These are read-only boundaries: asking
main changes no board state, queues no wake or turn, leaves a closed task `done`/`dropped` with its committed
`taskSessionId` and archive unchanged, and keeps ordinary board queries. Runtime marker isolation (L13-1…3) is
deferred to the batch session.

**Own block (split task B03).** `taskboard_block_own {taskId, block: {reason, hook}, expectedVersion?}` blocks the
caller's own card, never another: the outer `taskId` is the guard's, `block.hook.taskId` only names the task waited
for, and `status` or `id` is `invalid-input`. The hook is exactly one `{kind: "time", at}` (a future instant, ISO with
an offset or epoch milliseconds) or `{kind: "dependency", taskId}` (an existing, unmet task); `userFeedback` other than
C04's card link (below) or any other kind is `invalid-input` on `block.hook`. All checks run in one write, in this order: the card (`not-found`,
`stale`, `TASK_CLOSED`); any pending `userFeedback` hook on it (main's question, whose card is in the owner's deck)
is `OWNER_QUESTION_PENDING` on `taskId` (the owner, 2026-12-18: a re-block would withdraw that card); the
hook kind; then `taskboard_update`'s blocked move: the status table's refusals (a running work session,
`awaiting_review`), a missing, non-record or extra-keyed block or hook (`block`, `block.hook`), a blank or
over-long reason (`block.reason`), a time not later than now (`block.hook.at`), a missing or met dependency
(`block.hook.taskId`), a self or circular wait (`DEPENDENCY_CYCLE`). A blocked card may otherwise be re-blocked with a
new hook, an answered question's or a host-held `waiting_for_owner` block included (the waiting worker still holds
the task's wakes). A refusal writes nothing; success answers `{ok: true, task}` like `taskboard_read_own`, with the
card `blocked` and its block `{id, reason, hook}`. The pending hook wakes nobody and resolves like any block.

**Own question block (split task C04).** `taskboard_block_own` also takes the owner's decision as its hook, but only
as `{kind: "userFeedback", cardId, questionId}`: a link to one question of a card the task's own Session filed with
core's `ask_user`, never a question for the board to project (main's `{question}` form, or any other field, is
`invalid-input` on `block.hook`, as are a missing, blank or non-string `cardId` or `questionId`). In the same write
the board asks core (`fishballInstance.taskCards.isOpen`) whether that question still waits in the owner's deck for
exactly this card's Session and task: a stored card it filed for this task, not settled, the question neither
answered, withdrawn nor holding a queued answer; anything else (another task's or main's card, unknown, answered,
queued, withdrawn, or a core without `taskCards`) is `QUESTION_NOT_OPEN` on `block.hook` and writes nothing. The
stored hook is `{kind: "userFeedback", requestId: <the block id>, card: {cardId, questionId}}`: the request id maps to
that card question, which stays the only card for the decision (the board projects no second one into main's deck).
While it is pending the task is quiet (no follow-up at its turn ends, after a restart or ever: no timeout), its
re-block and submission are `OWNER_QUESTION_PENDING`, and a waiting worker leaves it in place, also when the task
blocked over the host's `waiting_for_owner` hold (§3.1 rule 0); a running worker still supersedes it (rule 1), and
main or the owner may still move the task. Otherwise it resolves only on core's report of the owner's answer admitted
in that Session (port `feedbackAnswered`, below). A
pending ordinary card without such a block stops nothing: an `in_progress` task is followed up as before.

**Answer report (split task C04).** The port's `feedbackAnswered({taskId, sessionId, cardId, questionId, answer:
{id, selected, custom?}})` is core's report, sent before the card settles and again on a replay of that outcome.
When the task is bound to exactly `sessionId` and one of its units has a pending hook linked to exactly that card
question, that block unlocks in place (`resolution: {kind: "userFeedback", at, answer: {selected, custom?}}`, activity
"User feedback received") and the unit counts as told by the delivered answer: its wake edge is recorded for the task
without a fact, so the unlock wakes nothing more; if the task leaves it unlocked, it is followed up only at its own
Session's completed turn ends (B05). It answers `{ok: true, revision, resolved}`; anything else, a repeat included,
changes nothing (`resolved: false`), so no other task's answer or step resolves it. A malformed `sessionId` or
`answer` is `invalid-input`. Core leaves the answer's outcome unapplied (the question claimed) while no port takes the
report, and replays it when a port registers and at start.

**Own submit (split task L02).** `taskboard_submit_own {taskId, review: {whatToReview, howToVerify}, expectedVersion?}`
requests the owner's final acceptance of the caller's own card; `status` or `id` is `invalid-input`, and nothing a
task holds approves or sends back. All checks run in one write, in this order: the card (`not-found`, `stale`,
`TASK_CLOSED`); a pending `userFeedback` hook is `OWNER_QUESTION_PENDING` on `taskId`, as for the own block (a
submission would replace that block and withdraw the owner's card); then `taskboard_update`'s awaiting_review move: the status table (`STATUS_TRANSITION_NOT_ALLOWED`, an
unfinished or unopened procedure `PROCEDURE_INCOMPLETE`, a running, waiting or unknown work session its lock), the
review (`review`, `review.whatToReview`, `review.howToVerify`: each 1–2000 code points after trimming) and every
attached work session verified idle (`REVIEW_SESSION_BUSY`, `REVIEW_UNAVAILABLE`). The task Session's own running turn
is not a work session. Success answers `{ok: true, task}` like `taskboard_read_own`, the card `awaiting_review` with a
new review id; it wakes nobody. A submission while the card already awaits review re-files it, as `taskboard_update`
does: the new id replaces the pending one, whose owner decision is then `REVIEW_REPLACED`. A refusal writes nothing. The owner's Send back of a card with its own task Session
goes to that Session alone (§3.1 Send back).

**Own step (split task B07).** A task Session's `taskboard_step {taskId, stepId, action, expectedVersion?, review?, note?, block?}`
advances only its own task's procedure step: the outer `taskId` is the guard's, `action` is one of `done`, `skip`, `redo` or
`block`, and `revise`/`stages` is `invalid-input` (no procedure editing or library access from a task). `done`, `skip` and
`block` act on a current-stage step; `redo` may target a current or earlier stage step. It runs the same step commit, close
restricted to the ending bindings and task session continuity as main's `taskboard_step` (above): `done` and `skip` stop,
release and detach only that step's work sessions, never the task Session or a parallel sibling step's worker; `redo` keeps
its existing rework scope (its own step and later-stage unfinished steps' sessions end; same-stage siblings stay). A stage
switch creates no task, task Session or extra compaction. A task can never skip or redo past the owner's review
(`OWNER_REVIEW_REQUIRED`): no skipping a review-flagged step, no redo while a current step awaits the owner's review, and no
redo of a review-flagged step or past an owner-approved step. `block` uses the task's own block rules (C04): only one time,
dependency or linked `userFeedback` card-question hook, never a board-projected question, and it refuses over a pending
owner question (`OWNER_QUESTION_PENDING`); likewise a task cannot done, skip or redo a step waiting on its own pending
owner question. The response has the same shape as main's step tool (`{ok, revision, task,
sessions}`, `task` the own card view). Refusals change nothing.

| Operation | Main | Project session | Task session |
|---|---|---|---|
| Read the all-Project index or filter it (`taskboard_read`) | yes (every Project, read-only) | own direct tasks + read-only subtree summary/procedures only | no |
| Read its own card (`taskboard_read_own`) | no | no | yes (B02) |
| Block its own card (`taskboard_block_own`) | no | no | yes (B03), or on its own open question card (C04) |
| Create tasks (`taskboard_add`) | Default only (pinned `p_default`) | own Project only | no |
| Manage a Project (`taskboard_project`) | `create`/`start` only; `rename`/`list`/`delete` refused `project-not-allowed` | refusal-only entry: create is `project-create-main-only`, any other action `project-not-allowed` | no tool |
| Message a Project session (`taskboard_project_message`) | yes (non-Default Project only) | no | no |
| Memos (`taskboard_memo`) | yes (main only) | no | no |
| Procedure library (`taskboard_procedure`) | Default-owned procedures; list Default's available set | own Project's procedures; list own + ancestors + global; foreign/global/ancestor refused `project-not-owned` | no |
| Update a task (`taskboard_update`), incl. done/dropped under §3.1 and move out | Default direct tasks only | own direct tasks only | no (own block/submit/append/report/steps below) |
| Manage a task's own session (`taskboard_task`: start, message, answer, escalate, stop, resume) | Default direct tasks only | own direct tasks only | no |
| Ask the manager (`taskboard_ask_project`) | no | no | own card only |
| Append a requirement (`taskboard_append`) | Default direct tasks only | own direct tasks only | own card only (`taskboard_append_own`, B06) |
| Publish the latest report (`taskboard_report_own`) | no | no | own open card only (U12) |
| Request acceptance (`awaiting_review` with review) | Default direct tasks under the status rules | own direct tasks under the status rules | own card only (`taskboard_submit_own`, L02) |
| Drop via tool (`taskboard_update` dropped); delete a Project | Default only; Project delete only owner route | own direct tasks only; no Project delete | no |
| Approve a review, send back, reopen, owner Drop (owner HTTP routes only) | no | no | no |
| Attach / detach a worker session (`taskboard_attach`, `_detach`) | Default direct tasks only | own direct tasks only | no (own work sessions via core's work-session tools: W01/W02) |
| Steps (`taskboard_step`) | Default direct tasks incl. stage revision of own task copy | own direct tasks incl. stage revision of own task copy | own step only (done, skip, block on current stage; redo current/earlier; B07), never past the owner's review, no revision |
| Arm or re-arm a watching task (`taskboard_watch_own`) | no (its `taskboard_update` re-arm is `task-not-owned`, A02) | no (`task-not-owned`) | own watching card only (A02) |
| Saved watch hook tool (`taskboard_write_watch_hook`) | no tool mounted | refusal-only entry: `project-not-allowed` | no tool |
| Fishball cards (`ask_user`, `ask_user_withdraw`) | main-issued cards | Project-issued cards scoped to own Project/subtree; never high-risk proof | task-issued cards behind bound `taskId` |

Main's coordinator tools are checked against the manager Agent; its own-Project entries are pinned to
`p_default` and refuse any other Project's task (`task-not-in-project`) or Project selector
(`project-not-owned`). A Project session's entries re-read its trusted `identity.projectId` inside
every write. A task Session exists only for a card that already has its committed `taskSessionId` or
unless `taskSessions` is off; every task Session gets its own-card entries mounted through core's
`taskTools.register` as described below (the setting does not gate task-role tools for existing task Sessions; it controls automatic creation and its recovery for new cards). Project sessions also receive `message_user`, Project card tools and the shared
Fishball direct-reply presentation from core; they receive no private-skill tools, no own-schedule
tools and no session-control/subagent tools; their only MCP target tools are `session_stop`, `session_release` and
`sessions_list` for their own direct tasks.

### Projects

Main's `taskboard_project` takes only the keys of its action (any other is `invalid-input`), and
only `create` and `start` are accepted there; `rename`, `list` and `delete` are refused
`project-not-allowed` (Project listing is part of `taskboard_read`; rename/archive/unarchive/icon/delete
are owner routes).

**Only main creates Projects (owner's decision, 2026-12-23).** This replaces the permission of 2026-12-21 for a
Project session to create Projects itself, and with it the decision of 2026-12-22 to leave that creation unlimited:
wording alone did not stop a session from repeating the request its brief quotes. Main, asked by the owner,
creates every Project itself, at any depth and under any parent, one call each (the outer one first, then its id
as `parent_project_id`), without a further confirmation and with no count or depth limit. The service checks it
at its one write point: `create` needs the calling setup's trusted main scope and the Session id core names as
main's at that moment, checked inside the write before a replay is looked up. Any other caller (a Project, task or
work session, a replaced main session, a caller that names no identity) is refused `project-create-main-only` with
no Project, reservation, brief or start. A Project session keeps `taskboard_project` as a refusal-only entry:
`create` answers that code whatever its arguments, any other action `project-not-allowed`. The refusal's `hint`,
the tool's description and the Project guide say: do not retry with another name or parent, do not ask main to
create it, tell the owner which sub-Projects are needed so that the owner can ask main.

- `create {name, parent_project_id?, icon?, goal, criteria, background}` commits one Project with a
  reserved Project session id, `projectSessionStatus: 'starting'`, immutable brief (`goal`,
  `criteria`, `background`, host-extracted `ownerWords`, `messageId`, `createdAt`) and one
  `projectHandoff` record in one write, then hands off through core (Project sessions below). A
  missing/foreign parent is `project-not-found` (field `parent_project_id`), a sibling collision
  `project-name-taken`, an unknown/non-built-in icon or bad name (since 2026-12-23 also a bidi, zero-width or tag character or variation selector that does not belong, `src/constants/unseen.js`; the owner's rename leaves it out instead; a Project that already has one keeps working), one that shows nothing (both with a `hint`; names are compared as they look) `invalid-input`, and a blank/missing
  brief field `invalid-input` naming `goal`, `criteria` or `background` — atomically, creating zero
  Projects and reserving zero sessions. The action answers `{ok, revision, project:<entry>,
  session:{sessionId, status}, handoff:{ok:true, sessionId} | {ok:false, code}}`; the same host tool call
  id replays the committed Project and retries only its handoff (never a second Project, session id or
  brief).
- **Look first.** The owner (2026-12-23): look for an existing Project first, create one only if none fits. As written in main's guide and this
  tool's text: read the board before `create` and use a Project with the same or a clearly matching purpose, under any parent; ask the owner
  about an archived one; create only when none fits or the owner clearly wants a separate one. A Project session sees only its own subtree, so its guide limits it to its own
  part of the owner's request, and it creates no Project (above). This is wording only: the host refuses just a same-named sibling.
- **One request once (2026-12-24).** The brief holds the whole request with its tasks, and the session starts on it at once. A create
  or a start that hands the brief over says so in `next`; a start or a replayed create whose session had the brief before (a running or finished Project, an interrupted
  first turn) sends nothing and says that, naming `taskboard_project_message`. One rule for every new Project
  (`PROJECT.newRule`): no task is added for the request; tasks that already exist are moved there after the create, and the brief names them as
  coming. New work for a sub-Project that already exists is added by its parent and moved. Main messages the session only about something new, and a Project session does not
  add a task its board already has, open or finished, unless clearly told to do it again; main says so plainly when the owner wants that. What the owner's words ask of a Project
  beyond its goal, its session asks about. Before, every small task was made twice.
- `start {id, icon?, goal?, criteria?, background?}` retries an existing non-Default Project's handoff
  under its stored reserved id and stored brief; for a legacy non-Default Project with no session group
  it is an explicit migration and requires all three brief fields (`invalid-input` naming the field),
  optionally with icon. On a Project that already has a stored brief, supplying any brief field is
  `invalid-input` naming it (the stored brief is immutable); `icon` may change the icon. Default start
  refuses `default-project`; unknown `id` is `project-not-found`; a claimed deletion `project-deleting`;
  an archived Project `project-archived` (the shared start preconditions also used by the owner start
  route below). A failed ensure leaves `projectSessionStatus: 'start-failed'` (with `lastError`) and the
  same reserved id, and a later explicit `start` retries it without minting a second session or brief; a
  restart or refresh never does (owner's decision, 2026-12-22; Project sessions below).
- The owner route `POST /api/fishball-taskboard/project/start` is the same shared start path for the UI's
  legacy **Start with brief** and **Retry start** controls (Routes and §3 Project sessions below); its
  body has no `icon` field. It accepts `{projectId|id, brief: {goal, criteria, background}}` or the flat
  `{projectId|id, goal, criteria, background}`, validates a non-empty brief and migrates a legacy Project
  exactly like main's `start`, refuses Default (`default-project`), unknown (`project-not-found`),
  archived (`project-archived`) and deleting (`project-deleting`), retries a `start-failed` Project
  reusing its stored reserved session, request id and brief, replays an identical complete brief on a
  starting/active/start-failed Project idempotently, and refuses changed or partial brief fields with
  `invalid-input` naming the brief field.
- Rename is the owner route `POST /api/fishball-taskboard/project/rename {projectId|id, name}` (same
  name rules; unknown `project-not-found`, sibling collision `project-name-taken`, deleting
  `project-deleting`; changes only the name, no reparenting, same name is a no-op) answering
  `{ok, revision, project:<entry>}`.
- Delete stays the owner route `POST /api/fishball-taskboard/project/delete` `{id}` (preview) and
  `{id, confirm_token}` (confirm). The preview has no effects: `{ok, revision, preview:{id,
  project_path, project_ids, projects, task_ids, tasks, procedure_ids, procedures,
  project_session_ids, project_sessions, sessions, destination:{id:'p_default',
  project_path:'Default Project'}, confirm_token}}`; `sessions` counts distinct live attached worker
  sessions and `project_sessions` counts the subtree's bound Project sessions (`project_session_ids`
  skips legacy/unbound/start-failed descendants). Default Project refuses `default-project`.
  Confirm commits only if nothing in the scope changed since the preview (member task versions,
  membership, bindings, procedures, Project set/paths or bound Project session ids); otherwise `stale`
  (field `confirm_token`) with no stops. The claim snapshots `project_session_ids`; the cascade **first
  archives the removed Projects' bound Project sessions** through core's `projectSessions.archive`
  (DSH `archiveSession(..., {stopActivity:true})`, with `skipLost: true`: a `start-failed` Project's session
  that DSH does not know, its log lost or never written, is left out instead of failing; if that fails before any task mutation the claim is
  released and the refusal returned; once task/session mutations are recorded the claim stays for
  recovery), **then closes every subtree task** like the owner's Drop (§3.1: stop, detach, release;
  Done becomes Dropped, Dropped stays), **then finalizes in one write** by moving those closed records
  to Default Project, removing the subtree Projects and their procedures and keeping the receipt. A
  restart or a retried confirm with the same token resumes the claim/receipt. While claimed, other
  writes to members are refused `project-deleting` and their tasks are held from host-forced statuses,
  hooks and wakes. Confirm answers `{ok, revision, deleted:{operation_id, id, project_path,
  removed_project_ids, task_ids, destination, sessions:[{taskId, bindingId, sessionId, targetId,
  outcome}]}}` with outcome `released`, `stopped`, `failed`, `detached` or `unknown`; replaying the
  same token returns the same receipt and does nothing more. The owner's deletion is told to Fishball
  once (never a wake); Fishball's own only for a session it must check. A token is valid only for the
  caller that previewed it (the owner's route here; the manager tool no longer deletes Projects).

### Project sessions (PS1)

**Record and binding.** Each non-Default Project created through `taskboard_project create` carries
`icon`, `projectSessionId` (`session-fishball-project-<digest>` reserved deterministically from the
host request id and position 0), `projectSessionStatus` (`starting` until the brief is queued or
admitted, `active` after, `start-failed` after a failed start/handoff or a first turn that ended in an error), the immutable `brief`
(`goal`, `criteria`, `background`, host-extracted `ownerWords`, `messageId`
`fb_project_brief_<projectId>`, `createdAt`; optional `attachments` exists in the stored shape but the
current create path supplies owner words only) and the single handoff record `{requestId, state:
'reserved'|'bound'|'queued'|'admitted'|'failed', lastError?}`. A legacy non-Default Project has none
of that group and refuses session actions `project-session-unavailable` until an explicit `start`
with a complete brief migrates it; nothing silently mints a session or brief. `p_default` never
stores any of it — main is Default Project's root Project session, resolved by the board port at call
time (`projectSessionIdFor('p_default')` → current main session id; `projectIdentity`/roles never
store a session id). `archived` and `running` are read live from DSH's `archivedSessionIds`/core
`projectSessions.archived` and the live Agent, never stored on the Project.

**Handoff and brief.** The board commits the Project + reserved id + brief + handoff record (replay
by host request id returns that Project and retries only its handoff), then `projectSessions.ensure`
checks the committed record against the actual Session store/history: a stored log must have the
reserved id, the Project's own folder `<home>/fishball/projects/<projectId>`, ordinary header (no
parent/seed/fork) and preset `fishball-project`, and its brief credential (`user/message` id
`fb_project_brief_<projectId>`, source `{kind:'fishball-project-brief', projectId}`) must be exact or
absent; any other credential or a lost log fails closed (`project-session-mismatch`,
`project-session-log-missing`, `project-brief-undelivered`, `project-session-unbound`, …), never
creating a replacement. A fresh reserved/failed-before-bind record with no stored log creates one
blank ordinary Session under the reserved id in the Project folder, binds it (`bindProjectSession`)
before handing over the brief once as its first ordinary user message via role setup + `followup`
(no main history; the brief is `Fishball project <id>` with Goal, Acceptance criteria, Background and,
only when owner words exist, a line marking them as background already acted on, stored with the brief (`ownerWordsLine`; one stored before 2026-12-24 is sent with its old
`Owner's words:`, or core would not find it in the session's history) + the admitted blocks); returns once queued, not waiting
for the turn. A stored log with the brief already admitted binds idempotently and reports
`projectBriefAdmitted` without creating/sending again. Restart/refresh `recoverProjects` re-runs the
reentrant ensure only for a non-claimed Project whose start was interrupted (`starting` +
`reserved`/`bound`, or `active` + `queued`). **Owner's decision (2026-12-22):** a start recorded as failed —
`start-failed`, whether it failed before binding (`failed`) or after it (`bound`/`queued`/`admitted`) — is
never retried automatically, however many restarts or refreshes happen; its status, `lastError`, reserved id and
brief stay for the owner's Retry start or a manager's `start`. An ensure cut off because core went away records
no failure. A retry of a failed start keeps `start-failed` until it settles, so one cut off by a restart also
waits for another explicit start (same decision). Reloading only the task board plugin (or only DSH's agent
loop) during a first start can also show `start-failed`; one Retry start recovers it. A Project whose first turn ended in an error is
such a failed start; the explicit start goes on in the same session. A Project session's wake-lane activation
resumes its original Session via `resumeForProject` only with a committed bound/queued/admitted record
and a verified stored log; an archived session is not activated until unarchived. The brief is never
rewritten by rename/icon/task changes and never resent on resume/unarchive.

**Project message (main only).** `taskboard_project_message {project, text}` is mounted only in main's
setup (not Project or task). `project` is a Project id or exact path; `text` must be nonblank and is
kept exactly; unknown keys/blank values are `invalid-input`. The board guard resolves the Project on
the committed board and refuses `default-project` for `p_default`, `project-not-found`, and
`project-session-unavailable` when there is no bound session, status is not `active`, or the handoff
is not `queued`/`admitted` (legacy/starting/start-failed included); an archived Project session is
`project-archived`; missing core capability is `project-session-unavailable`. Core then queues one
durable occurrence on that Project's lane: origin `project-message`, target `{kind:'project',
sessionId}`, source `{kind:'fishball-project-message', projectId, fromSessionId}`, key = the host tool
call id (or a digest fallback), exact text, wake true, payload `{projectId, fromSessionId}`, delivery
stamp `{projectId, taskId:null}`. Same tool call id + same text is idempotent; same id with another
message is `invalid-input` field `messageId`. It commits no board change, bumps no revision and
touches no task; idle Project resumes/wakes, busy queues for its next turn. The message is coordinator
input, never owner input: owner-word extraction, direct replies and reportable-work checks exclude
it. Success answers `{ok:true, project:{id, project_path}, sessionId, state:'queued'}`; main cannot
target a task session or a Default Project directly.

**Project wake lane.** Core lane target `{kind:'project', sessionId}` resolves from the board's
`projectSessionIdFor` (`p_default` → main's current session at call time; non-Default → its committed
projectSessionId; never a fallback to main for a non-Default Project). Project-lane records are
stamped `{projectId, taskId}` by `boardQueue.enqueueForProject(projectId, events, taskId)`; manager
facts of an open task carry its `taskId`, while terminal facts of an already closed task (final
approval completion `closed:true`, owner Drop `outcome:'dropped'`) are project-level records
(`taskId:null`) that still name the task in `payloadRef`. Standing re-reads the board at hand-over:
the Project session must still be the Project's bound active non-archived Session, and a non-null
`taskId` stamp must still be open, not closing, and in that Project (`taskAcceptable`); a stale stamp
is retired, an unreadable one held. `taskboard_update` moves withdraw the old Project lane's queued
records for that task (`withdrawProjectTask`) and re-address manager facts; task-lane records
(task-session facts/instructions) stay on the task lane. Core's own unarchive instruction and
`Project unarchived` notice also ride that Project lane (`source: 'fishball-core-project-sessions'`,
delivery stamp `{projectId, taskId: null}`; Archive and unarchive above). A Project session's own completed turn ends
(`boardQueue.onProjectTurnEnd`, tagged with its `projectId`) follow up only tasks currently in that
Project; main's turn end follows up only Default tasks. Stopping a Project session's turn has no
board pause/latch (main Stop pauses the board; a task Session's Stop latches that task alone).

**Archive and unarchive.** `POST /api/fishball-taskboard/project/archive {projectId|id}` archives the
bound Project sessions of the current Project and every descendant Project through core
`projectSessions.archive` → DSH `archiveSession(sessionId, {stopActivity:true})` for each verified
non-Default bound Project session, then verifies every archived id is in `archivedSessionIds`. The
current Project must have a bound Project session or the route refuses `project-session-unavailable`; it may be
`active` with a delivered brief or `start-failed` after binding, but while a start or retry runs for it, or for any
Project below it, that has bound its session, the route is refused the same way (unarchive and delete confirm too; before that there is no session to archive, so the Project can be deleted and its running start answers
`project-not-found`). While core answers an archive or unarchive, a start of any Project
whose session it covers (Retry start, a manager's `start`, recovery) is refused `project-archived`, and so is any
start of a Project whose session is archived, a repeated create call included; recovery leaves it for after unarchive;
descendants without one are skipped; Default refuses `default-project`; a deletion-claimed Project
refuses `project-deleting`; the core archive codes (`archive-failed`, `archive-unverified`,
`archive-unavailable`) propagate as 409. It answers `{ok:true, projectId, sessions}` and changes no
board revision, task, card, review, watch, worker binding or scheduler rule. After the core archive
call the route publishes a fresh board frame through the row's change fan-out (the page-stream topic
`fishball-taskboard` and the `/events` SSE fallback), even when the core call fails or returns a
refusal because archive state may have changed partially; validation/target refusals before the core
call publish nothing. The frame carries the same board revision and the live `archived` state, so an
open Project page updates to Archived without a reload. Archived state is read live from DSH's
archive list on each board read/frame.

`POST .../project/unarchive {projectId|id, instruction?}` validates a present `instruction` as a
nonblank string (`invalid-input` field `instruction`; a present blank, whitespace or non-string is
refused, and the exact text is kept untrimmed), verifies the committed binding and stored log/brief
credential (`checkReopen`: `project-reopen-*` failures) before touching archive state, calls
`unarchiveSession` for the same verified sessions (rolling back previously archived ids if a later
call/verification fails), then resumes the current Project's original Session under the same
id/history/model via `resumeReopen` (disposing a stale live Agent first; never creating a
replacement; brief not resent). A `start-failed` Project is neither checked nor resumed: it only stops being
archived and waits for Retry start. On a real archived → unarchived transition of the current Project's
bound Project session (a repeat while already unarchived queues nothing; per-Project unarchive calls
are serialized so a concurrent double request queues once) core queues one durable record on that
Project's wake lane (`{kind:'project', sessionId}`, source `fishball-core-project-sessions`, delivery
stamp `{projectId, taskId: null}`, payloadRef `{projectId}`):
- With a nonblank instruction: one waking occurrence of origin `plugin`, wake `true` (an ordinary
  plugin wake; work never), summary the exact instruction text, key
  `fb_project_unarchive_<digest>` over project, session, instruction and a fresh per-transition cycle
  id. It is delivered once to the resumed Project session when its lane can hand it over — even when
  no Agent was live at unarchive time — as a user-role `fishball-wake` item whose text is the exact
  instruction. It is a plugin-origin waking wake item, not a raw owner-sourced message and not owner
  words (`ownerWords` extraction excludes it). It never uses `live.followup`.
- With no instruction (absent, or blank/whitespace reaching core directly): one non-waking context
  occurrence of origin `plugin`, wake `false`, summary `Project unarchived`, key
  `fb_project_unarchived_notice_<digest>` over project, session and a fresh per-transition cycle id.
  It starts or resets no timer and starts no model turn; it rides the Project session's next
  natural step (for example the owner's next prompt) as one `Project unarchived` notice. Through the
  owner route a present blank instruction is refused above; only its omission reaches this path (the
  UI omits the field when its trimmed text is blank).
A queue write is best effort: a missing queue or a failed enqueue is logged and never turns a
successful resume into an unarchive failure, with no live-follow-up fallback. Each later archive →
unarchive cycle gets a fresh cycle id and queues its input again. The unarchive route answers
`{ok:true, projectId, sessions}` and changes no board revision; after the core unarchive call it
publishes a fresh board frame exactly like archive (including on core failure/refusal), so an open
Archived page updates without reload. DSH-side archive/unarchive of a Project session is ordinary DSH
behavior; views reflect `archivedSessionIds` on the next board read/frame or reload.

**Project start route (W16/TBROUTE).** `POST /api/fishball-taskboard/project/start` is the owner route
behind the UI's legacy **Start with brief** form and **Retry start** button. Its body accepts exactly
one Project target (`projectId`, or the legacy `id` alias; both or neither is `invalid-input` on the
target field) plus either a nested `brief: {goal, criteria, background}` object or the flat fields
`goal`, `criteria`, `background`; nested and flat forms cannot be mixed (a flat brief field is
`invalid-input` naming it), an unknown key is `invalid-input` naming the key, and `brief` must be a
record with only those three keys. There is no `icon` field on this route (icon changes stay on the
owner icon route); main's `taskboard_project start` keeps its optional `icon`. Brief strings must be
nonblank and are kept verbatim. The route uses the shared core Project start path:
- For a legacy non-Default Project (no session group) it is the explicit brief migration: all three
  brief fields are required, and each missing, blank or non-string field is 400 `invalid-input` naming
  that field, with zero Projects/sessions reserved, zero writes and no ensure call. Success commits
  the reserved Project session, immutable brief and handoff record once, runs `ensure`, and answers
  the shared shape `{ok:true, revision, project:<Project view entry>, session:{sessionId, status},
  handoff:{ok:true, sessionId} | {ok:false, code}}`.
- On a Project that already has a stored brief (starting, active or start-failed), each provided
  brief field must be nonblank and equal to the stored field; a changed, blank or non-string field is
  400 `invalid-input` naming that field, and a partial brief is 400 `invalid-input` naming a brief
  field (`goal`, `criteria` or `background`). Nothing is written and no reserve/ensure runs on a
  refusal.
- A `start-failed` Project retries without a brief (`{projectId}`) or with its complete unchanged
  brief (flat or nested), reusing the stored reserved `projectSessionId`, `requestId` and brief under
  the same start path; success settles `active` and clears `lastError`, and no second session, id,
  request or brief is minted.
- An identical complete brief on a `starting` or `active` Project is an idempotent replay of the
  committed reserved handoff (same project/session/brief, no second Project, reserve or brief; once
  the handoff has settled, a replay makes no board write or revision change); concurrent identical
  requests coalesce. A bare retry without any brief on a `starting`/`active` Project is 409
  `project-session-unavailable` on the target field.
- Preconditions refuse before any write: Default Project is 400 `default-project`, an unknown Project
  is 404 `project-not-found` on the target field, a deletion-claimed Project is 409
  `project-deleting`, and an archived Project is 409 `project-archived` on the target field. A failed
  ensure after the commit (missing/typed ensure capability, core refusal or malformed answer) still
  answers 200 with the shared shape, `handoff:{ok:false, code}`, `projectSessionStatus:'start-failed'`
  and the same reserved id/brief for a later retry; without compatible core the route answers 503
  `board-unavailable`, and a legacy migration whose reserve capability is missing refuses 409
  `project-session-unavailable`.

**Verified lookup.** `GET /api/fishball-taskboard/project-session?projectId=<id>` is the owner-only
lookup behind Open Project session: missing/blank `projectId` is 400 `invalid-input` field
`projectId`; unknown, Default, legacy, `starting` or `start-failed` Project, or one without a
queued/admitted bound active session, is 409 `project-session-unavailable`; success answers
`{ok:true, projectId, sessionId}` from the committed record (an archived Project still names its
binding here; the UI hides Open for archived Projects). It never resolves from a work session,
title or model text.

**Current limits.** The manager outcome facts are final-approval completion, the owner's Drop and (DESIGN
§42.11) a task session's abnormal turn end; and its give-up (`taskboard_give_up_own`, L05). The Project create path supplies host owner words only; optional brief `attachments`
remain a stored-shape field not yet wired into create. Core's fixed role personas still contain some
pre-CANCEL-IMPL/pre-PS1 wording (code copy outside this contract; DESIGN §42.8).

### Saved watches

**Scheduled Watch checks (Watch redesign, approved 2026-12-20).** Existing watching tasks with a
stored legacy arm and saved hook keep their old trigger, bound task Session, wakes and poll runner
unchanged; legacy arms are never converted automatically. New watching cards are scheduled schema:2
Watches created by `taskboard_add` with a complete `watch` (no task Session, brief, procedure or
attach), edited by `taskboard_update`, and paused/resumed/converted by the owner tools/routes above.
The legacy text below describes the existing armed-arm engine that continues to run for migrated
legacy cards; `taskboard_watch_own` still re-arms only a legacy card's own bound task Session.

`taskboard_write_watch_hook` is **not mounted on any current role**: main has no such tool (TB2a), a
Project session receives only a refusal-only entry answering `project-not-allowed`, and task
sessions never get it. The service/watch-runner implementation (`checkWatchHook`,
`saveWatchHook`, `createWatchAuthor`) and the saved-hook schema remain for the board's internal and
legacy paths; no model tool currently saves a new definition or arms a card through this path. A
**legacy watching task** (an existing schema-less arm from an older board) keeps its old
`watch {id, hookId, title, kind, state, dueAt?, firedAt?}`; only its own bound task Session arms or
re-arms it with `taskboard_watch_own` (A02, below). New legacy arm creation is refused; new watching
cards are scheduled schema:2 Watches. A saved definition (if present from an older board or internal
path) still appears in `taskboard_read.watchHooks` until pruned under `maxWatchHooks` (Caps, §2), and
a `taskDone` `sourceTaskId` names its source task. The host
accepts a positive delay from each arm (`timer`), a future instant with an explicit UTC offset or
epoch milliseconds (`time`), a real transition of another board task to Done (`taskDone`), or a
sampled condition (`poll`). The board shows poll metadata, not its Bash source; the source is
stored as data in the board. Never embed credentials. Remote worker lifecycle subscriptions are not
supported.

A legacy watching task's purpose is to keep monitoring something that keeps happening and take a specified reaction when it does: its note, and optionally a procedure (§9). It may carry sessions, but they never change its status (§3.1). Only its own task Session arms or re-arms it, with `taskboard_watch_own` (A02, below); an arm from main's/Project's `taskboard_update({id, status: 'watching', watch: {hookId, taskId?}, expectedVersion?})` passes the same author rule and is refused `task-not-owned` (and main has no `taskboard_write_watch_hook` tool). `watch` is accepted only there; on a work task it is `invalid-input` field `watch`. `taskId` is required only for a `taskDone` source, which cannot be the watching task or be Done already. Fishball can inspect the arm in `task.watch`. Only an armed watching task is checked or fired. When its arm fires, in one commit the task **stays `watching`** with `watch.state: 'fired'`, `firedAt` and the evidence; dependency hooks on it resolve (Authored blocks); and one durable wake cause is reserved. It then publishes that trigger fact to its own task Session (§5 and below; an unarmed watching task with no task Session instead wakes its owning manager as "no arm"). This uses the board's merged stop/idle delivery, not a second scheduler or session. The saved definition is not consumed.

The fire is delivered only to that card's own task Session, addressed by its card id through core's task queue; a missing binding is refused and retried there, never falling back to main (split task A04). Its notice carries why it fired (watch title, kind and evidence) and the card's response requirement (its reaction note). The projection reuses `watchNoticeCurrent` before handoff, so a notice whose watch was re-armed or whose card closed is obsolete: replaying the old notice or re-observing the board before the new deadline neither delivers it again nor replaces the new arm. The task checks external state itself (A03), writes its response, and re-arms with `taskboard_watch_own` (A02): `armWatch` mints a new arm id and replaces the fired state with one new armed deadline. A later expiry fires the same card and Session again. An attached worker running or waiting does not clear the current fire or derive a second follow-up when it goes idle; only that task Session's own completed turns follow up a fire it has not handled (B05), so no second generic nudge starts a duplicate check or re-arm. This uses the board's existing deadline chain and merged stop/idle delivery, not a second scheduler, scanner, timeout, failure threshold or session. The saved definition is not consumed.

**Own watch (split task A02).** Only a watching card's own task Session arms it (the owner: neither main nor a temporary subagent sets it on the task's behalf). `taskboard_watch_own {taskId, hook, expectedVersion?}` takes the whole definition, never a saved hook id (an id grants nothing): `hook` is `{title, kind: 'timer', delayMs}` or `{title, kind: 'time', at}`; any other kind (`taskDone`, `poll`) is `invalid-input` on `hook.kind`, and `watch`, `hookId`, `status`, `id` or any other argument is `invalid-input` naming it. The author is the calling Agent (`exec.agent.id`), never an argument. All checks run in one write, in this order: the card (`not-found`, `stale`, `TASK_CLOSED` on `taskId`), the hook kind, the saved-definition checks (`hook`, `hook.title` 1–200, `hook.delayMs` a positive whole number, `hook.at` an explicit instant later than the write's clock; the `maxWatchHooks` cap), the card's kind (`TASK_KIND_WATCHING`) and the author against the card's binding in that write (`task-not-owned` when it no longer names the caller). Success saves the definition and replaces the card's arm with a new one (`{id: 'wa_…', hookId, title, kind, state: 'armed', armedAt, dueAt}`; `dueAt` is the write's clock plus `delayMs`, or `at`) in one commit, also after a fire, and answers `{ok: true, task}` like `taskboard_read_own`. A refusal writes nothing: neither a definition nor an arm, version or activity. The same author rule (`watches.js` `checkWatchAuthor`) guards every arming path, including main's/Project's `taskboard_update` re-arm (above).

#### Poll scripts

The legacy authoring path produces `{title, kind: 'poll', intervalMs, script}` (no current model tool mounts that authoring path; existing armed poll records still run). The interval is a whole number of milliseconds from 60,000 to 86,400,000 inclusive; `script` is nonblank Bash source, at most 16,384 UTF-8 bytes, with no NUL. No script is run by saving the definition. It is armed on a watching task as above.

- Read one explicitly authorized source per check. Return exit code 0 and only `{"matched":true}` or `{"matched":false}` on stdout (JSON whitespace is allowed; up to 256 bytes total). Exit nonzero on a failed, partial or untrusted read. A malformed result, nonzero exit, truncation, timeout, policy denial or cancellation cannot fire a watch. The board wake records a fixed match reason, not script text, stdout, stderr, or source contents.
- A check uses the idle manager's ordinary DSH session, tool policy and fully enforcing foreground Bash sandbox, with a ten-second check budget, then terminates and drains the process range DSH owns before another check. If DSH cannot confirm cleanup, that process provider stops serving polls. Do not run detached jobs; process tracking has the same platform limits as DSH Bash. The board does not spill raw output. A check does not launch a model turn or background Bash job, widen permissions or approve a request. If the session or sandbox cannot run the check, the arm stays armed. Do not author a check that sends messages or changes an external source.
- Stateless checks also work under the stock read-only policy. If the manager already has workspace-write permission, `TASKBOARD_WATCH_STATE_DIR` names a scratch directory under `<workspace>/.fishball-taskboard-watches/<arm-id>`. It is unset otherwise. Use small files; keep them out of version control and remove retired directories when no check is using them. Scratch can persist across checks and restarts in the same workspace but is not part of the board backup. A re-arm starts with a different directory. It is not a security boundary between scripts in the same workspace.
- First check: no earlier than one interval after arming. Only one check runs at a time. A false or failed check retries no earlier than one interval after completion. Restart, temporary suspension and Stop do not replay missed occurrences; an overdue arm checks the present condition once when eligible. The board durably records the next eligible time before dispatch. Stale or cancelled attempts cannot commit. A notice already handed off or frozen after an uncertain handoff may still be delivered under its original dedupe key.

**Recurring holiday.** Ask Fishball: “Save and arm a poll every hour for **December 25 by the civil calendar in Pacific/Auckland**, each year. Match only that local date, with no observed-day substitution.” The example [holiday script](<../../../amenities/taskboard/examples/poll-holiday.sh>) takes the explicit IANA zone and month-day, for example `bash poll-holiday.sh Pacific/Auckland 12-25`. Use Python 3.11+ with IANA zone data for the example; the optional third holiday argument is a UTC instant for deterministic demonstration only, not the live rule. The rule follows the specified zone's local date; a missed day is not backfilled. The definition recurs by calendar, but each task arm still fires only once. A manual re-arm during the same local date can match again.

### Authored blocks

A `taskboard_update` with `status: 'blocked'` on a work task, and a `taskboard_add` item created `blocked`, require `block: {reason, hook}`; a watching task is never blocked. The reason is a nonempty string of at most 500 Unicode characters after trimming. The hook is exactly one of:

- `{kind: 'time', at}`: a future epoch millisecond timestamp or an ISO 8601 time with an explicit zone offset. It resolves when that instant is reached.
- `{kind: 'dependency', taskId}`: an existing work task that is not already done, or a watching task whose watch has not fired (one fired and not re-armed is refused like a done task). It resolves when that work task becomes `done`, or when that watching task's watch **fires** (v4: the event happening is the dependency being met). Self-dependencies and dependency cycles are refused. In `taskboard_add` it may name an earlier item of the call (`item`, §3 Add).
- `{kind: 'userFeedback', question: {question, header?, options?: [{label, description?}], multi_select?}}`: shows an ordinary question card in the manager's waiting panel. The owner must answer; the normal question reply carries their choices and/or text to the manager. After durable admission it resolves only the matching block.
- A task's own block only (`taskboard_block_own`, split task C04): `{kind: 'userFeedback', cardId, questionId}`, a link to an open question of its own Session's card; it resolves on core's report of the answer admitted there (§3 Own question block).

Each hook unlocks the task in place: status stays `blocked`, and `block.unlockedAt` and `block.resolution` retain the time and evidence (`taskId` for dependency, plus `fired: true` for a watching task, `answer: {selected, custom?}` for feedback). A repeated observation or reply cannot replace that evidence. Leaving `blocked` clears that block. Setting `blocked` again on a `blocked` task (the same-status write §3.1 accepts) or `taskboard_step` block on a blocked step replaces the block with the new one, without `unlockedAt`: a resolved hook whose wait continues stops waking Fishball until the new hook resolves. The stored `block` is optional: a host-held waiting block has none.

### 3.1 Status rules (host code; the same rules for every manual change)

The user's decisions: `in_progress` is host-derived (2026-11-29); so is `blocked` while a session
waits for the owner (2026-11-30: "on the task board it counts as blocked"); one status table for
every move (2026-11-30); one table per task kind (v4, 2026-12-09). **Open** statuses: `in_progress`,
`blocked`, `awaiting_review` (work) and `watching` (watching). **Closed**: `done`, `dropped`. **Closing detaches every session** (the user, 2026-11-30: "As soon as a
task enters done or dropped, automatically detach ALL its sessions, even if they are still running.
Stop the ones that can be stopped before detaching. Detaching also releases them from Fishball at
the same time."): every way a task becomes `done` or `dropped` (Fishball's `taskboard_update`, the
owner's Drop and Approve, a Project deletion) runs one shared close (`close.js`, `service.closeTask`):
for each attached session, in order, `session_stop`, detach (one commit with the status change),
`session_release`; the task is held meanwhile (no wake, no host-forced status), so the stops
cannot move it under the closer. A stop or release that fails (the session unreachable, a refusal) still closes the task and detaches the
session; the result names its outcome (`released`, `stopped`, `detached`, `failed`) and Fishball gets
a notice naming it. So a closed task never has attachments, attaching to one is refused `TASK_CLOSED`,
and a reopened task starts with no work-session attachment (its own original task Session is resumed by L07). A session the close planned and stopped stays the close's
until its release, even if a detach ended its binding meanwhile: it is released once and reported. The
detach commit journals every planned session (`closing`) with its target epoch; a restart before the
record commit keeps the marker and resumes only missing releases, archive and record steps as described
under interrupted close recovery (L09) below, never repeating a recorded stop or release. A step close
keeps its report-once notice behavior.

**Approved close archive (split task L03).** Only an owner Approve of the whole task (not a step
review, and only once its version, review and final procedure checks pass and its status change
applies) closes the task Session as well as its workers. After the work-session releases, the
close calls core's board-only `fishballInstance.taskSessions.archive({taskId, sessionId})` with the
original committed task Session id; core first retires that task generation's queued wakes and continuation
(the same `retireDelivery` path L06 uses for abandonment) and then calls DSH's
`workspaceRegistry.archiveSession(sessionId, {stopActivity: true})` and verifies the id is listed
in `archivedSessionIds` afterwards. DSH stops the Session's running turn, jobs, subagents and
active matching schedules natively; paused and ended schedules are left to their native lifecycle
and are never paused, resumed, rebuilt or deleted by the board. The detach commit records the
archive stage as `archive: {sessionId, outcome: 'pending'}` with the work-session outcomes; just
before the call the journal records `phase: 'archiving'`, and on success records `outcome: 'archived'` and
clears the journal with the final record. A refused, unavailable or unverified archive leaves the
task done but the close incomplete: the approval rejects with `TASK_ARCHIVE_INCOMPLETE` and the
journal keeps `phase: 'archive-failed'` and `archive: {sessionId, outcome: 'failed', code}` (the
answer carries `sessionId`, `outcome: 'failed'` and `archiveCode`); close
recovery does not clear or report a pending/failed archive as complete. On success the owner
approve answer carries `archive: {sessionId, outcome: 'archived'}`; step approvals and stale
approvals never archive the task Session and leave other tasks untouched.

**Closing admission (split task L00).** After the close's qualification check passes and before its first
asynchronous stop, a whole-task close writes a durable early marker in `closing` (`phase: 'closing'`, the
task's committed Session binding and generation, no session outcomes yet); a refusal before the detach
commit clears it and a step's close never writes it. `fishballInstance.taskPort.taskStanding(taskId)`
answers `{taskSessionId, generation, open, closing, stopped?}` (`stopped: true` while its manager stopped it): `open: false` while closing or done/dropped, `closing:
true` during the whole-task close. Core's `src/task-admission.js` is the one admission decision, read anew
at each use: task, binding, generation, closing, closed and DSH-archived input is refused with its reason
(`closing`, `closed`, `archived`, `generation-changed`, `binding-changed`, `unbound`, `unavailable`,
`absent`). The wake driver's standing uses it, and a task lane that is not current refuses even a direct
owner input at pre-step. Host paths that bypass Fishball's queue pass the same gate
(`dsh-fishball/packages/core/src/task-delivery-gate.js`): a non-admitted task Session fails at
`agent/created` on raw resume, refuses `agent.send` (followup/steer/inject) before its inbox, records live
inbox insertions by task identity and drops refused ones, rejects input already in a non-lane task Session's
inbox at `agent/pre-step` without blocking a continuation step of an already-admitted turn, suspends pending
inbox input at turn end (handed queue work returns to pending, parked foreign input is removed), removes
restored old-generation input on an admitted reopened resume, and refuses DSH's `schedule/resolve-agent`
delivery without editing or deleting the schedule. A whole-task close also calls the board-only
`fishballInstance.taskSessions.withdrawInput(taskId)` before its first stop and settles it with
`restoreInput(taskId, true)` on a refused or overtaken close (restoring held same-generation foreign input)
or `restoreInput(taskId, false)` when the close stands. Only a verified owner reopen (L07/L08) changes the
board's open state and advances the generation.

**Controlled reopen (split task L07/L08).** The owner's Reopen first validates the closed task at its
`expectedVersion`, its required instruction and its committed `taskSessionId` against the stored board,
without changing state. For a task with its original Session, the board serializes owner reopens and calls
core's board-only `fishballInstance.taskSessions.reopen({taskId, sessionId, generation})` before writing any
new generation. Core re-reads the held port's binding and `taskStanding` (the task must still be closed,
not closing, bound to that Session at that generation), checks that the original Session's stored log
exists and its header/history belong to that task without opening or creating another Session, unarchives
only that Session id with `workspaceRegistry.unarchiveSession(sessionId)`, disposes any live Agent left from
before the close, grants admission to exactly that controlled resume under the next generation
(`task-admission.js` `grantReopen`), and explicitly resumes it by the same id through the task role
composition at the task-session model in force, main's while it is unset (the S05/S07 resume path). Ordinary sends stay refused
until the board commits. On success the board commits the reopen in one write: status `in_progress` (or
`watching` with no arm), generation advanced by one, old wake facts/admission state cleared (including the
owner-Stop latch), an `owner` activity line, and one deterministic instruction fact
(`reopen:<taskId>:<expectedVersion>`) addressed to the same task Session (never main) with the owner's
instruction quoted on its own line. Own words, brief and history are untouched; the new generation's
delivery identity and retired old-generation wakes make old queued records obsolete, and old continuation
input cannot revive. Old `approvedReview` stays as history but the old review id cannot decide the new
round: a fresh submission and approval are required. A missing or mismatched original log, an unavailable
or closing reopen, or a failed resume answers `{ok: false, code, taskId, sessionId}` and the board rejects
`TASK_REOPEN_FAILED` without changing status, version, generation, archive or queued instruction (core
best-effort restores the archive it lifted). No replacement Session is created and no schedule is
recreated, resumed, paused or deleted by the reopen; DSH's native schedule lifecycle is untouched. A
dropped task without its own Session, or a composition with an older core lacking the controlled reopen
member, keeps the legacy manager-wake reopen: its instruction notice is addressed through
`factAddress(reopened)` (`managerAddress` → the owning Project's lane, `p_default` resolving to main at
call time), so a non-Default task wakes only its owning Project session and a Default task wakes main;
an accepted (`done`) task without its committed Session is refused `TASK_SESSION_UNAVAILABLE`.

**First-message reopen (split task U13a).** The owner may open a closed task's original Session from its
report and read its history or type a draft without calling Reopen or unarchiving anything. The first
formal send is captured by the page before DSH's composer delivers it: it posts the draft text as
`message` with the viewed task's version and bound `sessionId` and a stable `submissionId` to
`/api/fishball-taskboard/reopen-message`. The board checks the route's owner admission, the task version,
closed status and exact committed Session binding, then runs the same controlled reopen (the original Session
is restored before the board opens the card and commits the instruction fact on its single delivery path).
The message is the only instruction, with no second reason dialog and no main-session copy. A successful
receipt in `ownerReopens` makes a retried submit (same submission id and payload) return the original
`noticeId` without a second core reopen or delivery; a failed restore writes no receipt and leaves the card
closed, the old generation refused, and the draft in the composer for a later retry.

**Closing a task's own Session (split task L06).** A whole-task close through either abandonment entry — the
owner's Drop (`source: 'owner-drop'`) and Fishball's `taskboard_update` to `dropped` (`source: 'tool-drop'`) — keeps
its own permission, state and `expectedVersion` checks, then records that trusted `source`, the committed
`taskSessionId` and the `generation` in the early closing marker and the detach journal. While still closing it
first suspends the task Session's inbox (`taskSessions.withdrawInput`), then stops its current activity through the
board-only `fishballInstance.taskSessions.stopActivity(taskId)` (a bound original Session's live running Agent is
cancelled with a hook cause, its inbox discarded, and idleness awaited; `{ok: true, taskId, sessionId, stopped}`,
`stopped: false` for idle and `sessionId: null` for cold or no Session), and only then withdraws the task's open
cards (`taskCards.withdrawTask`) while the task still owns its binding; a late answer is refused `expired`. The
work sessions then follow the shared stop → detach commit → release order above (each binding stopped by its
`targetId` and `endpointEpoch`, released only after detach when its stop succeeded; a failed release leaves the
outcome `stopped`, never `released`). When the detach commit stands for an abandonment close, core's board-only
`taskSessions.archiveTask(taskId)` first retires this generation's queued wakes and `awaitingRequest` continuation
(`delivery {taskId, generation}`; other tasks, generations and main stay untouched; replays of the retired keys
cannot re-queue) and then calls DSH's native `workspaceRegistry.archiveSession(sessionId, {stopActivity: true})`,
answering `{ok: true, taskId, sessionId, generation, cleared: {pending, continuation}, archive: {attempted, archived,
code?}}`; `archived` is true only when DSH's `archivedSessionIds` names the Session, and a failed, unlisted or
unavailable archive is never reported as archived. The close journals the task-session `stop`, `cleared` and
`archive` results separately from the work bindings (`closing.taskSession`) and returns them as `taskSession`
beside `sessions`; a task without its own Session reports `stop: 'unbound'` and an un-attempted archive without
calling the members (a bound but cold Session, which core answers with `sessionId: null`, reports `idle`), and an
older core without them records `unknown` / un-attempted instead of failing or
claiming success. The dropped card keeps its original `taskSessionId`, history and id; an overtaken or refused
close archives nothing. DSH stops active plans itself during the forced archive (paused and ended native plans
stay as DSH leaves them; Fishball does not edit or delete schedules).

**Interrupted close recovery (split task L09).** A whole-task close writes its durable early marker (`closing`,
phase `closing`) before any stop with the original task identity (`before: {id,title,status}`), committed
`taskSessionId`/generation, trusted `source`, stored `reason`, stable `noticeId`, a serializable decision
`intent` (owner Drop, owner Approve with `reviewId` and decision fields, or the validated tool update) and
`progress` stages. Stages are recorded after each answered step: input suspension, task Session activity stop,
card withdrawal report (`cards`), and the planned work bindings before the first `session_stop`, then each stop
outcome. The detach commit replaces it with the effective journal, keeping the intent, notice id, original
identity and cards report and recording each session's `endpointEpoch` so missing releases can be addressed after
a restart. `service.recoverClose` runs before any new close: a Project deletion's claimed close and a step close
keep their own paths. For a whole task it verifies the task's committed binding and generation against the marker;
a mismatch, an early marker with no reconstructible or valid intent, is kept unfinished. A later close (whole-task
or step) never discards another task's unfinished journal: the earlier one is displaced into `closings` and stays
held while the new close takes the `closing` slot; startup recovery finishes the current journal first and then
promotes each displaced one independently. Only a Project deletion's recovery re-closing its own claimed task
supersedes (drops) that task's stale project-delete journal; any other earlier journal, including one of another
operation on the same task, is displaced so its archive, notice or completion obligation is still settled. Recovery
resumes only missing
stages: an early marker re-checks card withdrawal through the idempotent `withdrawCards` call, stops only work
bindings with no recorded stop, then commits the original decision through the shared intent apply/record/notice
rules; an effective journal releases only sessions still recorded `unknown` (using the recorded endpoint epoch),
then verifies the actual archive: approval journals call `taskSessions.archive` and require `archived: true` with
the same Session id; abandonment journals call `taskSessions.archiveTask` and require its verified archive result
when the task has its own Session. A failed, unverified or unavailable archive stays in the journal (approval's
`archive-failed` / abandonment's unverified `taskSession.archive`) and sends no completion notice. Only after the
archive and results are confirmed does one `closeRecord` write settle the approval's completion fact under its
original `owner:<reviewId>` key (or the legacy pending fact), settle the input suspension (`restoreInput`: false when
the close stands, true when overtaken), and record the owner Drop activity/notice or close cleanup context. A
session whose release was still pending at the crash is still named as interrupted context under the journal's
original notice id even when the resumed release now succeeds; a tool drop whose releases had already completed
records no notice. The same commit clears the journal.
Restarting again repeats none of the recorded stops, releases or notices, and another task's S05 recovery state
is untouched. Runtime acceptance remains for the batch session.

**Work task:**

| From | By hand (Fishball's `taskboard_update`) | By the owner (board) | By the host |
|---|---|---|---|
| *(new)* | `taskboard_add` with `in_progress`, or `blocked` + `block` (§3 Add) | none | none |
| `in_progress` | `blocked`, `awaiting_review` (rule 4); `done`, `dropped` (always: closing) | Drop → `dropped` | → `blocked` (a waiting session) |
| `blocked` | `awaiting_review`, `done`, `dropped` | Drop → `dropped` | explicit hook resolves in place; → `in_progress` (running session or end of a wait), or a waiting session sets reason `waiting_for_owner` |
| `awaiting_review` | `dropped` | Approve → `done`; Send back with a reason or question → `in_progress`; Drop → `dropped` | → `in_progress` (a running session: rework); → `blocked` (a waiting session) |
| `done` | `dropped` | Reopen → `in_progress` (instruction required) | none |
| `dropped` | `done` | Reopen → `in_progress` (instruction required) | none |

**Watching task:**

| From | By hand (Fishball) | By the owner (board) | By the host |
|---|---|---|---|
| *(new)* | `taskboard_add` with `kind` and `status` `watching` (no arm; §3 Add) | none | none |
| `watching` (armed, fired, or no arm) | `watching` again with a new `watch` (re-arm); `dropped` | Drop → `dropped` | the arm fires: stays `watching`, `watch.state: fired` |
| `dropped` | none | Reopen → `watching` with no arm (instruction required) | none |

Nothing else is allowed. In words: any status may become `dropped`; Fishball can set `done` on a
work task except from `awaiting_review`; only `in_progress` and `blocked` may enter `awaiting_review`;
only `in_progress` may become `blocked` by hand (and `blocked` again replaces the hook); `in_progress`
is never set by hand, so creation is the only way to choose it directly. A watching task is never
`in_progress`, `blocked`, `awaiting_review` or `done` (`STATUS_TRANSITION_NOT_ALLOWED`); its sessions
never change its status (rules 0 and 1 apply to work tasks and steps only) and lock none of its
changes. A request with `status: 'todo'` is `invalid-input` field `status`, with a hint naming the
replacement.

0. **Waiting forces `blocked`.** While any attached session is `waiting`, each open work task it is
   attached to becomes `blocked` with `blockedReason: 'waiting_for_owner'` (replacing any authored
   block) and stays there; waiting beats running (one waiting, one running: `blocked`). When no
   attached session waits any more and none is `unknown`, the task returns to `in_progress` and the
   usual rules apply (with nothing running it wakes the owning manager; an unknown session moves nothing, so the
   task stays blocked until its state is known).
   Except (split task C04): a unit whose pending hook waits for the owner's decision (`userFeedback`, main's
   question or a task's linked one) keeps its block, hook and request id while a session waits and after it
   returns to idle; only that wait's answer (or an explicit move, or rule 1) ends it.
1. **Running forces `in_progress`.** A confirmed running attachment moves its open work task to
   `in_progress`, including from `blocked` or `awaiting_review`, unless another
   attachment is waiting (rule 0). This retires any earlier authored block or pending review: late
   replies and review actions cannot change the superseded task. Closed tasks are never reopened.
2. **Nobody sets `in_progress` by hand.** A manual `in_progress` is refused
   `IN_PROGRESS_VIA_RUNNING_SESSION` (`START_VIA_ATTACH` is gone with `todo`). Creating a task
   `in_progress` is an initial status, not a move.
3. **Attaching only records the binding** (v4: the earlier rule "attaching starts a `todo` task" is
   removed with `todo`). Rules 0 and 1 then apply as usual.
4. **Leaving `in_progress`** by hand to `blocked` or `awaiting_review` needs every attached session
   stopped: refused `SESSIONS_STILL_RUNNING` (with `sessions`) while one runs, and
   `SESSION_STATE_UNKNOWN` while one is unknown (detach it, or wait). `done` and `dropped` are allowed
   at any time from the statuses the table lists: closing stops and detaches the sessions first.
5. **Manual moves follow the table**; any other target is `STATUS_TRANSITION_NOT_ALLOWED`.

   **Precedence of refusals:** a requested `in_progress` on a work task is always
   `IN_PROGRESS_VIA_RUNNING_SESSION`. Otherwise, on an open task, while any attached session waits,
   **every** manual change except closing (`done`, `dropped`) is refused `SESSIONS_WAITING_FOR_OWNER` (with `sessions`; rule 0 holds or
   is about to force `blocked`); then, while any runs, `SESSIONS_STILL_RUNNING` (with `sessions`;
   rule 1); an unknown session blocks only a change out of `in_progress` (`SESSION_STATE_UNKNOWN`);
   then the table's own `STATUS_TRANSITION_NOT_ALLOWED` (e.g. `awaiting_review → blocked`). A closed task
   has no sessions, so no lock; `allowed` under a lock lists only the closing targets.
   Routes answer transition refusals and `stale` with HTTP 409.
6. Writing the current status is a no-op. Losing the last attachment never rewinds a status.

A refusal carries `{ok: false, code, taskId, from, to, allowed, hint}`; `allowed` lists the statuses
this task may be set to now (never `in_progress`), and `hint` says how to recover. A refused write
changes nothing (no partial edit, no wake, no revision). A stale `expectedVersion` is `stale`.

An allowed change applies in the same commit. Fishball's allowed `done` is immediate. To file a
review, pass `status: 'awaiting_review'` and `review: {whatToReview, howToVerify}` in the same
`taskboard_update`. Each field is required and takes 1–2,000 Unicode code points after trimming.

**The owner's Drop, Reopen and review decisions** (§4). Owner actions use the selected task's version
or its review ID, never the board revision. Edits to unrelated tasks do not invalidate an action.

- **Drop** (an open task, `POST …/drop {taskId, expectedVersion}`): the shared close of §3.1: the host
  stops every session attached to the task through core's per-target bridge (`session_stop`, which
  stops the session's turn, subagents and background jobs), detaches it, then gives it back
  (`session_release`), both calls with a fixed reason. A session that cannot be stopped or released (target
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
  On success: every attachment of the task closed (`dropped`), status `dropped`, an `owner` activity
  line, and one waking notice (`wake: true`, keyed by the committed close journal's notice id) naming
  the dropped task and that the owner dropped it, plus each session and what happened to it. A
  non-Default task's Drop fact is addressed to its owning Project session (`recipient: 'project'`,
  `projectId`, `outcome: 'dropped'`, published as a project-level stamp with `taskId: null` because the
  task is already closed) and wakes only that Project session, never main (owner decision 2). A
  Default task's Drop keeps the main wake through `manager.enqueueWake` (main is Default's root Project
  session). It is the only close notice that wakes the owning manager: Fishball's own
  `taskboard_update` close and every cleanup exception are recorded as non-waking context (`wake: false`).
  Refusals: `invalid-input`, `not-found`, `stale`, and `STATUS_TRANSITION_NOT_ALLOWED` for a done or
  dropped task.
- **Reopen** (a `done` or `dropped` task, `POST …/reopen {taskId, expectedVersion, instruction}`):
  first resumes the task's original Session by id through core's `taskSessions.reopen` (L07, above).
  Only when that succeeds, one commit sets status `in_progress` (a work task) or `watching` with no arm
  (a watching task), advances the task generation by one, clears its old wake state, adds an `owner`
  activity line and reserves one owner instruction fact addressed to that task Session (repeated on its
  own lane while the task awaits Fishball, §5): the task's wake entry, then the owner's instruction
  JSON-quoted on its own line. No work-session attachment is made; the original task Session keeps its
  own words and history. A failed or unavailable resume rejects `TASK_REOPEN_FAILED` and changes
  nothing. `instruction`: required (the user, 2026-11-30: a reopen says why and how to go on), one
  line, 1 to 500 code points after trimming; missing, blank, multi-line or longer is `invalid-input`
  field `instruction`. An open task is refused `STATUS_TRANSITION_NOT_ALLOWED`; a closed `done` card
  without its own committed task Session is refused `TASK_SESSION_UNAVAILABLE` (a dropped card without
  one follows the legacy owning-manager reopen: Default main, non-Default owning Project session).
- **First-message reopen** (split task U13a, `POST …/reopen-message {taskId, sessionId,
  expectedVersion, message, submissionId}`): the owner's first formal send from a closed task's
  session view. It validates the owner route, the task at `expectedVersion`, that it is closed
  (`done` or `dropped`) and that its committed `taskSessionId` is exactly `sessionId`; `message`
  is the formal Reopen's instruction (one line, 1 to 500 code points after trimming), with no
  second prompt. It enters the same controlled Reopen (core `taskSessions.reopen`, never the
  legacy manager-wake path, so a missing original log or failed resume is `TASK_REOPEN_FAILED` and
  leaves the card closed). `submissionId` is the client's stable identity for that first send;
  the settled receipt is kept on the board (`ownerReopens`, newest 64). Replaying the same
  submission id with the same payload answers `{ok: true, revision, task, submissionId,
  noticeId}` without reopening or delivering again; reusing it for another payload is refused
  `stale` on `submissionId`. The page's closed-task view intercepts DSH's native composer send
  and calls this route instead, so the message is delivered once as the reopen instruction and
  never also as a native archived-session prompt.
- **Send back** (`POST …/send-back {taskId, reviewId, feedback}`; an `expectedVersion` is ignored):
  the owner answers that review, not the roster of workers that filed it. `feedback` is the owner's
  reason or question, a non-empty string after trimming with no length cap (else `invalid-input` field
  `feedback`); long feedback is stored and delivered whole. The
  host refreshes the **currently attached** sessions (detached or ended ones are ignored), then decides
  in one commit:

  | At decision time | Answer |
  |---|---|
  | Same pending review; no attached session, or all verified idle (even a different set than at filing) | Accept: `in_progress`, review closed, feedback in the activity, one wake (dedupe key ending `owner:<reviewId>`): for a card with its own task Session (split task L02) only on that Session's lane (core's `boardQueue.enqueueForTask`; main gets no wake, a failed publication is retried there, and while the instruction stands the unit is left out of manager follow-ups and restart recovery, so the feedback is never repeated), else on the owning Project manager's lane via `factAddress`/`managerAddress` — the owning Project session for a non-Default task, or main as root Project session for a Default task (repeated while the task awaits its manager, §5). Idle bindings stay attached; no session is started. |
  | The task left `awaiting_review` | 409 `REVIEW_STATUS_CHANGED` with its current `status` |
  | Still awaiting review, but a newer review was filed | 409 `REVIEW_REPLACED` |
  | An attached session runs or waits for the owner | 409 `REVIEW_SESSION_BUSY` with `sessionId`, `targetId`, `state`; nothing is stopped |
  | An attached session's state is unknown (target unreachable) | 409 `REVIEW_UNAVAILABLE` with `sessionId`, `targetId`; retry after it is known |

  An unknown task is 404 `not-found`. A refusal changes nothing (state, facts). A repeated Send back
  is refused (the task is `in_progress` now) and queues no second notice. A Project move or a title or note
  edit does not make it refuse.
- **Approve** (`POST …/approve {taskId, expectedVersion, reviewId, feedback?}`): the same review and
  session checks as Send back, plus the task version (`feedback`, when given, is the same non-empty,
  unbounded review-card text as Send back); then `done` via the shared close (L03: its
  original task Session archived with `stopActivity: true` and verified, answer `archive` when so)
  and one information-only manager completion fact (`owner:<reviewId>`, `closed: true`, `wake: true`)
  addressed to the task's owning Project through `managerAddress`: a Default task's `p_default` resolves
  to main as root Project session, while a non-Default task's fact publishes as a project-level record
  to that Project session only and never wakes main (owner decision 1). Its rendered form names only
  the finished task and that its final review was approved: worker transcripts, chat, tool output, owner
  feedback and follow-up instructions never enter it. Approvals for the same owning Project inside one
  quiet window are taken as one batch by the wake queue, so that manager gets one turn with each task's ID
  once; a retry reuses the same `owner:<reviewId>` key, and each member settles separately. A failed archive or unfinished
  close keeps the fact durable (`completionPending`) but unpublished until the close record commit; another task's
  close never releases it, and L09 recovery settles it under the same key, never announcing completion early. On success the accepted
  `whatToReview`/`howToVerify` stay readable as `approvedReview`; a failed archive rejects
  `TASK_ARCHIVE_INCOMPLETE` with the unfinished close journal kept.
- There is no hard delete of a task: an abandoned task is dropped and keeps its history.

## 4. The UI (Fishball page only)

The right-sidebar **Task board** tab and its header entry show a board rooted at the conversation's own
Project (owner decisions 2026-12-20/22): on the Fishball manager's conversation (the page stream's frame
names `managerSessionId`) Default Project with every top-level Project beneath it, and on a Project
session (matched by the board's committed `projectSessionId`, never guessed) that Project's page with its
sub-Projects beneath it, counts covering its subtree alone, the same owner actions, and above that root only
"Back to" its parent Project's session (main's when the parent is Default; none for a top-level Project without a stored parent). Any other session's tab, a task session's included, says the task board belongs to Fishball and
shows no data. **The board has no task editing UI**: there is no task
detail editor, no edit mode and no hard delete. Tasks, notes and statuses are set by Fishball with its
tools; the owner tells Fishball in chat. The owner's writes are the task decision routes (Drop,
Approve, Reopen, Send back), the Watch Pause/Resume routes and the owner-only Project routes (icon,
rename, archive, unarchive, start, delete; §3 Projects and Project sessions). The approved mockup is the
[v3 design](<../../../docs/design/taskboard-v3/README.md>); quotes follow
[docs/proposals/taskboard-quotes/](<../proposals/taskboard-quotes/README.md>).

- **The tab's label** follows a language switch in place, through DSH's tab title seat
  (`sidebar.right.pane.tab.title`): DSH keeps a tab type's own title as it read when the tab was opened.
- **No bars** (the owner, 2026-12-05): counts are numbers only, except a Project page's summary, which keeps
  the v3 stacked status bar (the owner, 2026-12-06).
- **Home is the cockpit** ([Home design](<../../../docs/design/taskboard-home/README.md>), approved
  2026-12-05). There is no breadcrumb. A sticky dark band holds the main session's mark (its chosen look, owner 2026-12-23;
  [the board's mark](<../../../amenities/taskboard/docs/project-icon.md>)), the title, Procedures and Settings, and
  four numerals (v4): In progress, Blocked and Awaiting review (work tasks by status) and **Watching**
  (open watching tasks, armed and fired; a number only). Pressing a numeral lists those open tasks
  across Projects. With none pressed, Home shows these zones in order:
  - **Needs you**: a task review or step review (each with Approve), a session waiting for the owner,
    or an unanswered question hook.
  - **Running**.
  - **Blocked**: the rest of Blocked, such as "Needs a session".
  - **Projects** as tiles: each tile draws the Project's current built-in SVG icon and name, open
    counts as dots and numbers, child names and a badge counting what needs the owner inside. Tiles with
    something that needs the owner come first, then by open count, then by name. A root whose whole
    subtree is done or dropped is hidden behind "Show completed (N)". Each tile is one button (no
    chevron shortcut or icon overlay; icons change from the Project page avatar): pressing an open
    non-Default Project's tile anywhere opens its active bound Project session (verified Project-session
    lookup then `fishballPageView.openProjectSession`), whose Task board tab shows the board rooted at
    that Project (its top has only the way back to the parent's session, no directory above it); main is Default's session, so main's board is rooted at Default: its top is headed by Default's name (a deeper place's directory keeps the
    Home mark) and draws the tiles as a tree, Default's tile the root node (always drawn) and every other top-level
    Project's tile (stored parent null, or Default) beneath it. This is display only: `parent_project_id` and the
    delete, archive and move rules are unchanged, and Default's tile counts its stored subtree alone. Default's
    tile (named Open Project session like any openable tile) stays at that root, with no Home › Default
    breadcrumb or Back. A
    Starting, Start failed (with Retry start) or sessionless Project stays put with an inline reason
    beside the tiles. Archived Projects (and their descendants) are excluded from Home's open tiles, status
    counts, zones and numerals; topmost archived Projects are listed behind a collapsed **Archived (N)**
    disclosure as icon/name-only tiles opening their read-only board place, never as open tiles.
  - **Unassigned sessions**, shown only when there are any.
  - **Memos**.

  Needs you, Running and Blocked show two rows with the third peeking. A zone's heading (or any plain part
  of the zone) lists that zone alone as a numeral lists its status: one control, pressed while its group is
  listed, released by a second press or × (the owner, 2026-12-06). The global procedures open from the band's Procedures button.
  On Home a task is a two-line row, never a card: its title quotes it, and its Project path opens that
  Project. With no open task (and no status listed), Home shows **Next steps** above the Projects.
- **A Project page** keeps a sticky unit: the breadcrumb (Home, with the Fishball mark, / … /
  current; a path deeper than Home plus three levels folds its middle into "…") and the summary
  ("Project + subprojects", "<n> tasks · <m> unfinished", the stacked bar and the open counts; a
  segment or count toggles the section of its status when it has direct tasks). The bar has segments
  for `in_progress`, `blocked` and `awaiting_review` only: watching tasks are not in the bar and there
  is no hatched segment (the owner, 2026-12-09). The current
  level's name quotes the Project into Fishball's chat. It lists all its child Projects (empty and
  completed included) as rows hanging beneath it, then its **direct** tasks in status sections: In progress, Blocked,
  Awaiting review, **Watching** (watching tasks, fired first), Done, Dropped. There is no To do
  section. Open sections start expanded; closed ones start collapsed with condensed rows. A non-Default
  Project's header also carries the **Project session strip**: the Project's built-in icon avatar (opens
  the icon picker), the live **Project name** as an inline rename
  button (same name grammar; no reparting), a text state chip (`Starting`, `Active`, `Start failed`,
  `Running`, `Idle`, `Archived`, or `Unavailable` for a legacy Project with no session group; the chip is
  null on Default), **Open Project session** when the Project is non-archived and its session is active
  (verified `GET /api/fishball-taskboard/project-session?projectId=…` lookup then
  `openProjectSession(target)`, which checks the reserved Project-session prefix, refuses Default/main/
  an unlisted or mismatched id and reuses `uiWorkspace.openSession` with rollback on failure), **Archive
  project** as the primary action for an active non-archived Project, and a **More project actions**
  overflow containing **Delete project** (plus the archived danger area below). The icon picker lists the
  six built-in SVG icons (`folder`, `flag`, `rocket`, `book`, `wrench`, `flask`), marks the current one
  pressed and saves through owner `POST project-icon`; it is available in active, starting, start-failed
  and archived states, and refused only while a deletion claim holds the Project. For a start-failed
  Project the header shows a **Retry start** primary button that POSTs `project/start {projectId}`;
  for a legacy Project with no session group (state `Unavailable`) it shows **Start with brief**,
  toggling a form with nonblank Goal, Acceptance criteria and Background fields (Start disabled until
  all three are nonblank) that POSTs the flat `{projectId, goal, criteria, background}`. Default
  Project's header shows only its editable icon avatar/name metadata — no strip, Open, Archive or
  Delete. An archived non-Default Project shows the **This Project is archived.** banner with an
  optional instruction field and **Unarchive project**, plus the danger-area Delete; its task cards
  hide task owner write controls (Drop, Reopen, task Approve and step Approve) and the procedures entry
  is hidden (read-only cues). A
  failed Project write shows its failure/retry line with the lowercase canonical code; a start whose
  answer is 200 with `handoff:{ok:false, code}` (Retry start, also from a Home tile, or Start with brief)
  is such a failure and shows `Not done: the Project session could not start (<code>). Try again.` (a
  value that is not a plain code token shows as `handoff-failed`), until a retry begins or the Project
  becomes active. A shown failed write follows a language switch. Home's one line, under the tiles, is
  headed by the failed Project's live name (one line, cut with an ellipsis, full in its `title`) unless
  its sentence already names it. The page, Home
  tile and open Project conversation repaint live name/icon/state from board frames; archive/unarchive
  publish a fresh board frame (same revision) so an open page shows Archived/active without reload.
- **A card**: title, status, and what keeps the task going: "1 session running" / "N sessions
  running" (running confirmed in this snapshot; idle and unknown never count), else the host's wake
  line. Every attached session is listed (`S-…` short id, title, running / waiting for you / idle /
  unknown). While an attached session waits on the owner the chip reads blocked and the wake line
  reads "Waiting for you", beside any running work. No progress or percentages.
- **A watching task's card** ([Watch redesign](<../../../docs/design/watch-redesign/README.md>), approved
  2026-12-20) keeps the eye **Watch** badge. Its state chip uses the Watch read model: **Active**,
  **Paused**, **Stopped** (plus Starting / Error when the lifecycle is not settled), or **Legacy** for
  an old arm. Scheduled cards show the cadence label, window `start–end`, stored timezone and next check
  (while active) on the watch line, and the last result (`Last check <time> · no reply / reply found /
  failed / duplicate`, or `No checks yet`) below it. Paused and stopped cards stay in the Watching
  section muted. A legacy card shows `Old hook · <kind> · <armed/fired/none>` and keeps its old trigger
  explanation until converted. A dropped watching task sits in Dropped condensed with its badge and
  Reopen.
  A **Details / Hide details** control opens the read-only Watch panel under the card: **Schedule**
  (cadence, window, timezone, next check or `after Resume`), **Stop when** tags (✓ met / ○ unmet),
  **Wait for**, **Where to look** (guidance and selected sources), **What counts as a reply**,
  **Your note**, **Connected sources** (all profile sources with available/unavailable/unclassified/
  missing health and selected state, so absent Slack/calendar read unavailable), and **Recent checks**
  (latest 20, newest first; `No reply` rows collapsed to time and outcome; found rows show excerpt,
  sender, source, conversation, received time and evidence as a safe http(s) link only; failures show a
  bounded single-line sanitized reason). The panel has no field editor: **Pause** / **Resume** (per
  lifecycle; stopped shows a disabled `Watch stopped`), **Drop** with the existing confirmation, and
  **Ask Fishball to edit**, which uses the existing card quote action. The legacy panel shows the old
  trigger, why conversion is manual, what stays on conversion, **Convert in chat** (the same quote
  action) and **Drop** — never Pause/Resume. Archived Project pages keep owner writes hidden. Found-reply
  chat bubbles are posted by the coordinator/manager lane, not by the browser; the card and Recent
  checks only display the stored state.
- **Quote.** A card's title is one native button with a quote mark at the card's top right; a click on
  the card's plain parts, Enter or Space quotes the task into Fishball's composer through DSH's own
  session action `inputActions.insertQuote(text, summary)` (the one DSH's selection Quote calls): the
  text is two plain lines, the title and `— Task · <id>` (the kind in the page's language; line breaks become spaces), the
  summary `{label: "Task", title, detail: id, body: title}`. A Project's is its name and `— Project · <id>`, its summary labelled
  `Project` (DSH restores no draft with an unlabelled quote; until 2026-12-24 a reload lost it all). DSH keeps and copies a sent quote as this text, and the board's
  user-text rule (`BOARD.quote.sent`) draws the chip by its words alone, the source on hover (plain words: the owner, 2026-12-23; before, `{id, title}` as JSON, which main still reads).
  DSH owns the draft (several removable quotes, undo, persistence) and serializes each quote's text
  as a Markdown blockquote of the sent message. A click never sends, never navigates and never
  changes the task; a refusal says "Can't add a quote to this composer right now." Fishball's guide
  says how to read such a quote (§3).
- **Latest report.** A card (open or closed details) with a published report shows its one latest
  report as a native button. Clicking it, or pressing Enter/Space while it has focus, looks up that
  card's current task-session binding by task id and opens that session in Fishball's page so the owner
  can speak to it directly; an invalid, missing or unlisted binding shows a refusal line and never
  opens another task or main. The button does not quote the card (U13).
- **Drop** (open cards) and **Reopen** (closed tasks): a quiet icon button that becomes **Cancel** in
  the very same slot while its short confirmation (Drop) or its one-line "Why reopen / how to continue
  (required)" field (Reopen, disabled while it is blank; Enter confirms, Escape cancels) is open (§3.1).
- **Approve** remains available on an awaiting-review Board card without changing its quote or drop
  controls. The violet **Task review** disclosure in Fishball chat’s **Waiting for you** panel (core's
  `waiting` provider, source `fishball-taskboard`) shows what to accept, how to verify it, the
  attached sessions and the decision controls. Each row is `{id: reviewId, taskId, title, version,
  review, sessions:[{bindingId, sessionId, title, state}]}`; it refreshes in place on task, binding
  (attach, detach, release) and session-state changes, keeping the owner's typed feedback. **Send
  back** opens a field for the owner’s reason or question; a successful decision removes the row
  without adding a success strip to chat.
- **Archive / Unarchive / Delete project** (not on Default Project): **Archive project** is the primary
  header action on an active non-archived Project and opens a short confirmation explaining that
  archiving suspends this Project's and its sub-Projects' Project sessions through DSH while tasks,
  cards, reviews, watches and work sessions keep their behavior and records; confirming calls `POST
  project/archive`. **Unarchive project** submits `POST project/unarchive` with the optional nonblank
  instruction (omitted when the trimmed field is blank). Both routes publish a fresh board frame after
  the core call, so an open page updates Archived/active without reload; a refused write shows its
  lowercase canonical code and Retry line.
  **Delete project** lives in the More overflow for non-archived Projects and in the archived banner's
  danger area for archived ones: the server's preview opens "Delete <path>?" with Projects to delete,
  Tasks to drop, Sessions to stop and release, Procedures to delete when any, and the task destination
  (Default Project); **Delete project** confirms with the preview's token, Cancel does nothing. The view
  then moves to the nearest surviving ancestor (Home if none).
- **Settings**: an icon-only gear in the board header's top-right corner opens the auto-update model
  picker (with its privacy note) and the paused-by-Stop state with Resume; its way back, an icon-only
  close "Back to task board", sits in that same corner at the same size (the user, 2026-11-29: after a
  click the eyes stay where they clicked, so the way back must be right there).

### Next steps (the emptied board; the owner, 2026-12-22)

Design: [docs/design/empty-board-suggestions](<../../../docs/design/empty-board-suggestions/PLAN.md>). When the last open
task Home shows closes, Fishball's model suggests 0–2 next steps.

- **Empty** means no `in_progress`, `blocked`, `awaiting_review` or `watching` task outside archived Projects (an archived
  ancestor counts). Only a step from open to empty starts a round (`epoch` + 1), recorded in the commit that caused it;
  archiving the last Project with open tasks is one too. A board first seen empty (new, or upgraded) starts none.
- **At most one request per round.** `pending` waits until the board has stayed empty for 3 s, then `running` is saved before
  the request is sent. Reads, reloads, windows and languages send nothing. After a restart `pending` waits its 3 s again, a
  finished round stands, and a leftover `running` is `failed`, never sent again. A task that opens ends the round: the request
  is aborted and a late answer dropped. While DSH's session archive cannot be read (its registry not up yet) and a Project has
  its own session, the round stays `pending`, hidden and unasked; the registry's arrival starts its 3 s wait (again), without polling. Meanwhile
  open tasks in Projects certain to show (no session there or above) still end a round, and closing the last open task of the
  whole board still starts one; open tasks only in Projects with a session decide nothing until the archive is read.
- **Model:** the provider and model main runs on now (its live Agent's `model.current()`, else DSH's `agentDefaultModel`), never
  another one, no retry. The `anthropic` provider is billed per token and never called (`none`); no model, or one that cannot be read, is `failed`.
- **Request:** one session-less request without tools, on the step judge's port and limits (§7) but with its own 120 s
  deadline (the judge keeps 30 s): closing the last task also wakes main, which may hold a local model first. Past it the round
  is `failed` and never asked again. The user message is only
  `{sources:[{id, type:'completed_task', title, project} | {id, type:'memo', text} | {id, type:'project', path}]}`: the 5 newest
  `done` tasks of visible Projects, the 3 newest memos, the visible Projects. System text and data share 4096 bytes; an entry
  that does not fit is left out. With neither a done task nor a memo nothing is sent (`none`).
- **Language:** each title is asked for in the language of its own source's words, never translated (2026-12-23; before, the page's language).
  The page's language (the latest read's, else DSH's setting) only stands in for a source whose words show none, so a switch of it asks nothing
  and leaves the suggestions as they are; labels and buttons follow the page.
- **Answer:** `{"suggestions":[{title, sourceId}]}`. A pick is kept when its title is one line of at most 120 code points with at least
  one visible character and none the owner cannot see (only the joiners and presentation marks its emoji or script needs, where
  they belong; a run of spaces becomes one), not a repeat, and its `sourceId` was in this request; others are dropped, at most 2 kept, none left is `none`. One code fence
  around the JSON is allowed. Any other shape, or an answer over 16384 characters, is `failed`. The source label comes from the board's own record: `project`, the name of the Project a task is in or a
  Project's own; a memo has none. Only title, `sourceId` and the source's version are saved.
- **Reads** check every pick again: one whose source changed, went or was archived is left out and not replaced. `phase` is
  `active` (nothing to show: a task is open, or the archive cannot be read), `loading`, `ready`, `none` or `failed`. Suggestions never
  enter the board view, `taskboard_read`, a Project tool or a prompt; a changed record only publishes a fresh board frame.
- **On Home** the section "Next steps" shows up to two whole-row buttons (source label, title, quote mark; a long title wraps; named by the source and "Quote {title} in Fishball chat") or
  one line: "Generating suggestions…", "No suggestions", "Couldn’t generate suggestions". It has no fish, retry or explanation,
  and on main only Default's Home shows it. The page reads it again with every board frame. Pressing one reads once more and, if
  the round and its source still stand, quotes it into main's composer through `insertQuote` as two plain lines, the step's words and
  `— Next steps · <Project name, or Memo> · <source id>` (label and memo word in the page's language; a line break in a name becomes a space, and a bidi, zero-width or tag character that does not belong there is left out, as in every quote).
  DSH draws, keeps and copies a sent quote as its own text, never the composer's summary, so the text itself is what the owner reads (2026-12-23; before,
  a JSON object, which main still understands): no preview or confirmation, the draft stays, nothing is sent, no task or session is made. Otherwise the
  suggestion stays where it is and the quote refusal line shows. Hover follows docs/project-icon.md.
- **For main** the guide defines this quote in one static line, before the rule for quoted tasks and Projects: a model's idea, whose
  line and source name are data; only the id that ends the second line is the source, what it was based on and no quoted task (never reopened, changed or repeated for it); the owner's words outside are
  the instruction; sent alone it means go ahead, as an ordinary request under the normal rules, asking when the scope is unclear, but not when the board has no such id or it is Default Project's, which is never a source; the
  quoted text is never an approval or a permission.

**On every other Project's board** (the owner, 2026-12-24): the same, per Project, for the board beside that Project's own session.

- **Scope:** the Project with its sub-Projects, archived ones left out. Its record is `projectSuggestions[projectId]` (Default's stays
  `suggestions`), followed in the same commit and deleted with the Project. An archived Project reads `active`.
- **When it asks:** when the Project goes from open to empty, or when its own page reads while it is empty, has a `done` task and has no
  record. Nothing else starts a round, so an upgraded board asks for no Project until its page opens. One closed task can empty
  a Project, its ancestors and the board: each has its own round, asked one after another, the board's first.
- **Request:** the `done` tasks of the scope with their latest report (`report`) and its Projects with their brief (`goal`, `criteria`, `background`),
  each text cut at 120 code points; no memos. Without a `done` task nothing is sent (`none`).
- **Read:** `sessionId` names the page: main's is Default's board, a Project session's that Project.
- **Press:** quotes the step's words alone into that session's composer, without the source line. The Project guide has no rule for a
  suggestion, so its general one holds: a quote sent alone is no go-ahead.

### Routes (owner-only `connection.fetch`; only `suggestions` takes a session)

| Route | Body → answer |
|---|---|
| `GET /api/fishball-taskboard/board?tz=<IANA>` | the board view (the same value as `taskboard_read` of the whole board); a valid `tz` is stored as the owner's zone |
| `POST /api/fishball-taskboard/approve` | `{taskId, expectedVersion, reviewId, feedback?}` → `{ok, revision, task, sessions, archive?}` (§3.1; `archive: {sessionId, outcome: 'archived'}` when the whole task's Session was archived) |
| `POST /api/fishball-taskboard/send-back` | `{taskId, reviewId, feedback}` → `{ok, revision, task}` (§3.1) |
| `POST /api/fishball-taskboard/drop` | `{taskId, expectedVersion}` → `{ok, revision, task, sessions:[{bindingId, sessionId, targetId, outcome}]}` with outcome `released`, `stopped`, `detached` or `failed` (§3.1) |
| `POST /api/fishball-taskboard/watch/pause` | `{taskId|id, expectedVersion?}` (the UI sends `{taskId, expectedVersion}`) → `{ok, ...serviceResult}` from `service.watchPause`; pauses the scheduled Watch and its Host schedule; 400 `invalid-input`/`limit-reached`/`default-project`, 404 `not-found`/`project-not-found`/`procedure-not-found`, 409 `stale`/transition codes/other refusals, 503 `board-unavailable` unbound or `watch-unavailable` when the bound service lacks the Watch owner method; invalid JSON/non-object body 400 `invalid-input`; POST only |
| `POST /api/fishball-taskboard/watch/resume` | `{taskId|id, expectedVersion?}` (the UI sends `{taskId, expectedVersion}`) → `{ok, ...serviceResult}` from `service.watchResume`; resumes a paused scheduled Watch, refusing stopped/dropped/closed or unmet rules through the service's envelope; same JSON/refusal statuses and POST-only owner route as pause |
| `POST /api/fishball-taskboard/reopen` | `{taskId, expectedVersion, instruction}` → `{ok, revision, task}` (§3.1); 409 `TASK_SESSION_UNAVAILABLE` for a closed card without its committed task Session; 503 `TASK_REOPEN_FAILED` with `sessionId` and `reason` when core's controlled resume fails |
| `POST /api/fishball-taskboard/reopen-message` | `{taskId, sessionId, expectedVersion, message, submissionId}` → `{ok, revision, task, submissionId, noticeId}` (U13a; same errors as Reopen, plus 400 `invalid-input` field `submissionId`, 409 `stale` field `sessionId` on binding mismatch or `submissionId` on a conflicting replay) |
| `POST /api/fishball-taskboard/project/delete` | `{id}` → `{ok, revision, preview}`; `{id, confirm_token}` → `{ok, revision, deleted}` (preview includes `procedure_ids`/`procedures` and `project_session_ids`/`project_sessions`; shapes in §3 Projects) |
| `POST /api/fishball-taskboard/project-icon` | `{projectId, icon}` → `{ok, revision, project}`; unknown icon 400 `invalid-input` field `icon`; deleting 409 `project-deleting`; unknown Project 404 `project-not-found`; every other state (Default metadata included) accepts it; changes only the icon/revision |
| `POST /api/fishball-taskboard/project/rename` | `{projectId|id, name}` → `{ok, revision, project}`; unknown 404 `project-not-found`; sibling collision 409 `project-name-taken`; deleting 409 `project-deleting`; changes only the name (no reparenting); same name is a no-op |
| `POST /api/fishball-taskboard/project/archive` | `{projectId|id}` → `{ok, projectId, sessions:[sessionId…]}`; archives the bound Project sessions of the Project and its descendants through core/DSH; Default 400 `default-project`; unbound current Project or missing core 409 `project-session-unavailable`; deleting 409 `project-deleting`; core archive failures surface as 409; no board revision/task/card/watch change; after the core call publishes a fresh board frame (same revision, even on core failure) so open pages update Archived live |
| `POST /api/fishball-taskboard/project/unarchive` | `{projectId|id, instruction?}` → `{ok, projectId, sessions}`; validates a present `instruction` as nonblank exact string (400 `invalid-input` field `instruction`), unarchives the same sessions, resumes the current Project's original session under the same id (verified log/brief credential), and on a real archived → unarchived transition queues one durable Project-lane input: the exact instruction as a plugin-origin waking wake item, or with the instruction omitted (a blank reaching core directly) one non-waking `Project unarchived` notice delivered on the next natural step; queue failure is logged and best effort; core failures (`archive-failed`, `project-reopen-*`, …) surface as 409; no board revision/task/card/watch change; publishes a fresh board frame after the core call (even on failure) |
| `POST /api/fishball-taskboard/project/start` | `{projectId|id, brief:{goal, criteria, background}}` or `{projectId|id, goal, criteria, background}` → `{ok, revision, project, session:{sessionId, status}, handoff:{ok:true, sessionId} | {ok:false, code}}`; non-empty brief validation naming the field; migrates a legacy Project with a complete brief; refuses Default 400 `default-project`, unknown 404 `project-not-found`, archived 409 `project-archived`, deleting 409 `project-deleting`; retries `start-failed` reusing stored reserved session/requestId/brief; identical complete brief replay idempotent; changed/partial brief fields 400 `invalid-input` naming the field; no `icon` field |
| `POST /api/fishball-taskboard/settings` | exactly one of `{updaterModel: null|{provider, model}}`, `{resume: true}` |
| `GET /api/fishball-taskboard/models` | `{ok, models:[{provider, model, providerName, name}]}` (Fishball's own DSH catalog) |
| `GET /api/fishball-taskboard/suggestions?sessionId=<main>&lang=<ui locale>` | `{ok, epoch, phase, items:[{index, title, source:{kind, id, project?}}]}` (§4 Next steps); 409 `not-manager` for any session but main |
| `GET /api/fishball-taskboard/task-session?taskId=<id>` | `{ok, taskId, sessionId}`: that card's current committed task-session binding (U13); 400 `invalid-input` for a blank/missing id, 409 `TASK_SESSION_UNAVAILABLE` for an unknown or unbound card |
| `GET /api/fishball-taskboard/project-session?projectId=<id>` | `{ok, projectId, sessionId}`: the committed bound active Project session for a non-Default Project (the archived Project still answers its binding); 400 `invalid-input` field `projectId` when missing/blank; 409 `project-session-unavailable` for unknown/Default/legacy/starting/start-failed/unbound Projects |
| `GET /api/fishball-taskboard/events` | SSE board frames (fallback when the page stream is absent): each frame is the board view itself, carrying `managerSessionId` at its top level (the page stream's frame wraps it as `{managerSessionId, board}`) |

The page-stream topic `fishball-taskboard` frame is `{managerSessionId, board, projects: board.projects, projectSessions:
{sessionId: projectId}}`, where `projects`/`projectSessions` feed the Fishball page's live Project
name/icon sync; `projects` entries carry `projectSessionId` for non-Default Projects (null for
Default). The Fishball page's `fishballPageView.syncProjects` uses these board frames; the
Project-session lookup itself is the taskboard route above.

Errors: 400 `invalid-input`/`limit-reached` with `field`, `default-project`; 404 `not-found`,
`project-not-found`, `procedure-not-found`; 409 `stale`, the transition codes of §3.1, the review
codes above, `TASK_SESSION_UNAVAILABLE`, `project-deleting`,
`project-name-taken`, `project-session-unavailable`, `project-archived`, `project-not-owned`,
`task-not-in-project`, `project-not-allowed`, and core archive/unarchive refusal codes
(`archive-failed`, `archive-unverified`, `archive-unavailable`, `project-reopen-*`) returned as
conflicts; 503 `board-unavailable` without compatible core or with an unwritable board,
`watch-unavailable` when a bound taskboard service lacks the Watch Pause/Resume owner methods,
`TASK_ARCHIVE_INCOMPLETE` when an approval cannot archive its task Session (with `sessionId`, `outcome` and `archiveCode`), and
`TASK_REOPEN_FAILED` when a reopen cannot resume the original task Session (with `sessionId` and `reason`; `task-reopen-still-running` when its turn from before the close did not end within 30 seconds: only this reopen is refused, and it can be tried again). The
board is also the page-stream topic `fishball-taskboard`, frame `{managerSessionId, board}`; any
content change, an empty new Project included, raises the revision and publishes a frame. A change of
main's session id (core's `manager.onSessionChange`: main attached after a restart, or replaced by a
clear) publishes a frame too, without a new revision, so a page opened before main was named recovers
without a reload.

## 5. Waking the owning manager

**No passive status** (v4, the owner 2026-12-09; it supersedes "a todo task never wakes Fishball").
Every open task is worked by a running session, waits (on a hook, an armed watch, the owner's review
or a session's question), or wakes its owning manager: main as the root Project session for a Default
task, or the task's own Project session for a non-Default Project (owner decisions 1 and 2, 2026-12-19).
The prompt context lists no backlog. Whenever the owning manager runs for something else it sees each
dependency block's current dependency status (a work task's status, or `fired` for a watching task),
admitted feedback answers for blocks that are still open, and the **armed watching tasks** (`{id,
title, project_path, hook, dueAt?}`) it can block work on by ID. Main never reads another Project's
session transcript; a Project session's prompt/live context carries only its own Project's direct
tasks and read-only subtree summary, and a task session has no board context.

**Active** (the owner, 2026-12-05: every wake condition keeps waking, not once). These conditions
wake the task's owning manager, for any task with no running, waiting or unknown attached session:

| Condition | Resolved when |
|---|---|
| A work task `in_progress`, including one just created, reopened, sent back or migrated | a session runs or waits, or the status changes |
| A current procedure step (§9), by the rows above on its own sessions; a step with no session in its current run wakes as "Needs a session" | the step's session runs or waits, it changes status or ends, or the task closes |
| Blocked with a resolved hook (time, completed dependency or **fired watch**, user feedback answer): "constraint lifted, task still blocked" | a session runs or waits, or the task leaves Blocked or is re-blocked |
| A **fired** watching task: its own task Session receives the trigger notice with what it watched for and its reaction (its note) (A04); the owning manager is not woken by that trigger | that task Session re-arms it (`taskboard_watch_own`), or the task is dropped |
| A watching task with no arm (new, A01, or reopened): it wakes its owning manager with what it watched for and its reaction (its note) (a new card's brief still precedes any wake; only its own task Session can arm it, A02 — a new card with `taskSessions` off has no task Session and cannot be armed, while an already bound card keeps its Session) | the owning manager drops it (or the owner re-plans it) |

The owner's Reopen or Send back instruction leads its unit's entry and stands while the unit is due
by these rows (no longer "while todo"). **Quiet:** `blocked` with a pending hook or `waiting_for_owner`,
`awaiting_review`, an armed watching task, `done` and `dropped`.

Unless paused by the owner's Stop (board-wide main Stop; task sessions use their own per-task latch),
the board submits unresolved conditions again after each completed turn of the owning manager's lane
(main for Default tasks, the owning Project session for non-Default tasks), including a turn that only
handled board notices and did not change the task.
Conditions from the same turn are queued together. Board wakes are ordinary events: they restart
core's shared quiet window. Core waits for idle before starting an automatic turn; the board
has no separate idle check or timer. See [the wake queue](<../../DESIGN.md#29-one-wake-queue-per-manager-2026-12-14>).
A task with its own Session (split B05, DESIGN §41; every new work task unless `taskSessions` is off, and any already bound
task) is submitted again only after each completed turn of that Session (core's `boardQueue.onTaskTurnEnd`),
on its own task lane; main's, a Project's and other tasks' turns never re-submit it. A manager-addressed
task without its own Session is followed up at its owning manager's completed turn end
(`boardQueue.onProjectTurnEnd` tagged with `projectId` for a Project session; main's turn end for
Default): main's turn end never follows up a non-Default task, and a Project session's turn end follows
up only tasks currently in that Project (`managerTurn`).
The owner's Stop of that Session's turn latches the task alone (`wakes[taskId].paused`): its waking board records are
held and its turns re-submit nothing, and one non-waking notice tells the Session that the owner stopped it manually.
The notice's admission, or the owner's own message or card answer in that Session, lifts the latch; the task decides.
A Project session's Stop has no board latch or board-wide pause; its stopped turn simply derives no
completed-turn follow-up. Main's Stop stays board-wide (`doc.paused`).
A dependency status change that does not resolve the hook never starts a turn on its own; it rides
as context in a wake that happens anyway. Consecutive wakes of a
task keep one activity line, the latest. A Project create, rename, move or deletion is never a wake.

**Restart recovery (split S05).** A restart first lets core reconcile each task lane with its original Session. A due pending item is delivered once to the same Session; an admitted wake whose model did not execute continues with the queue's resume input, not a second copy of the original message. Only when core confirms a task lane has no pending record, continuation, live Session or in-flight work does the board consider one recovery follow-up for a task-addressed unit whose previous wake was admitted and whose handoff brief is already admitted: the existing eligibility and Stop rules still apply, so a running or unknown worker, an unresolved linked feedback block (not an ordinary unanswered card), awaiting_review, a closed task or a user-stopped task is not nudged. That one decision is consumed for the inherited admission, is addressed to the task's own Session (never main), and adds no timer, scanner, failure counter or wait timeout.

**Wake text** (docs/design/wake-prompt-optimization §7–§8; the shared `fishball-shared/wake-notice` shape). A merged wake reads:
`Task board: <n> task(s) need(s) you; the longest-standing has woken you <k>× over <age>.`, then `Why now:` (Fishball's last turn ended and each
task still needs it), `Clears when:` (a session runs or waits, or the status changes; ending the turn without one of the options does **not** stop
it: the board queues another wake after each completed turn), the entries, `Call taskboard_read …` and the
quiet line (`If nothing applies yet:` for an in_progress task choose blocked with a hook, for a step `taskboard_step` block, for a fired watching task re-arm or drop it, rather than ending the turn; ending it changes nothing). Each entry
reads `- Task <id> "<title>" (<status> for <age>; woken <w>× since <age> ago):` (the status age from the task's `statusAt`, stamped on each
status change; omitted when unknown), its session lines (with the last report's outcome and age), its step line, a `Why:` line by the unit's kind
and lettered `Options:` that offer only what applies now: status moves only while `allowedTargets` permits them (a re-block of a resolved hook
is the same-status write), and only the actions of the unit's kind: In progress with or without a session (a task migrated from `todo` adds
"it was To do before Task Board v4 …" to its Why until its first status change), a finished procedure (file the review), an in_progress step
with or without a session ("Needs a session" when none has worked on it) or an unlocked-blocked step, a blocked task with a resolved hook, and a
watching task with no arm. A watching task's entry reads, for example:

```
- Task t_w1 "Release notice" (watching for 2d; woken 1× since 1m ago):
  Why: its watch "Release notice from dispatch" (poll) fired 1m ago: the script check matched. Your reaction when it fires (quoted): "Then follow up with the release notes."
  Options:
  a. React now → start the task's session with taskboard_task {action: "start", taskId}; it carries out the reaction.
  b. No longer wanted → status "dropped".
```

Only a watching task's own task Session can arm or re-arm it with `taskboard_watch_own`; main and a
Project session have no write-watch-hook tool and their re-arm attempts are `task-not-owned` (A02).

A dependency change that rides as context has its Why and no options. A fired watch's own notice is not part of the owning manager's wake: it is
delivered to the task's own lane with the trigger reason and reaction (A04). A legacy fired notice still resolves by `watchNoticeCurrent`
before handoff and turns obsolete once the task re-arms or closes.

**Streaks.** `wakes[unitId].streak = {since, count}`: each reserved wake a unit is part of (an entry, or the owner's instruction) adds one, keeping
`since`; the plan removes it once the unit is no longer due (not eligible and no standing owner instruction), so a later wake counts from one.
A repeated owner instruction (Reopen, Send back) is prefixed `Task board: repeat <k> of the owner's instruction below.` (`wakes[unitId].owner.repeats`).
Both are additive fields of the persisted `wakes` map and change no timing.

**Wake-loop guard** (FIX-WAKELOOP, owner 2026-12-20; `docs/design/wake-loop-guard`). Manager lanes only (main for Default
Project, a Project session for its own tasks). Core's admission of a unit's wake records `wakes[unitId].admittedMark` (task
version, active bindings and their last report time). At that lane's next completed turn end, a still-eligible unit whose
mark is unchanged gave one ineffective answer: `wakes[unitId].stall = {count, seq, mark, dueAt}`; a changed mark (any
task/step change, attach/detach, a session return) removes the stall, also between turns. A stalled unit is not followed up
at turn ends; once `dueAt` (`STALL.backoff`: 5 min doubling, 60 min cap) passes the scheduler queues its own follow-up.
From `STALL.promptAfter` (1) its entry adds `Still waking you: …` under its Why (the block advice and the automatic card
only when the unit may be blocked now). At `STALL.blockAfter` (2) a unit the status rules let block is blocked in that
commit with a projected userFeedback question (en/zh by the DSH language preference) and one non-waking manager fact; no
follow-up is queued. A unit that cannot be blocked stops being followed up at `STALL.maxIneffective` (4) until its mark
changes. A task's own Session lane is unchanged. The guide tells Fishball to message the owner on a board
wake only when something actually changed (a new report, a status change), and otherwise to stay silent.

The owner's instructions (Reopen, Send back) are first delivered as a wake without waiting for a new
settled stop. Approve and Drop are information only; an Approve notice is delivered once.
Retries use the same dedupe key and text: after a failed delivery the board retries on its own timer,
5 s doubling to a 5-minute cap (`SCHEDULE.notifyRetry`), until core accepts it. Before its first
delivery attempt a reserved wake drops each cause that no longer stands (a task closed, an owner
instruction whose unit no longer awaits Fishball) and waits while one of its tasks is being closed. Owner Stop holds automatic wakes until the owner speaks or
resumes. An attached worker return is intercepted; its report is available as held context and on its binding. Other workers keep core’s ordinary
return handling.

## 6. Removed routine settings

There are no routines, wake limits, durations or expiries. Only the shared queue controls wake timing (§5).

## 7. Auto-update model: the step judge

The owner's decisions (2026-12-07, design branch `design/procedure-loops-arch`, docs/design/taskboard-procedure-loops):
when the Auto-update model is set it has priority for the **step** transitions of steps with auto-judge instructions;
task statuses stay host rules (§3.1, §5). The earlier note-append request on every return is removed (Q16: "去掉，只做步骤判断").

On a trusted `turn-finished` (`events.observeTurnFinished`), for each binding active at that moment:
- **Trigger**, all of: `updater.model` is set; the binding names a step of the current stage that is
  `in_progress` and has non-empty `autoJudge`; the outcome is `completed`, `turnFinal.reason` is `completed` and
  `turnFinal.message` (this turn's own final text; `finalMessage` is never a fallback) is non-empty and untruncated;
  `events.isCurrentWorkTurn` confirms it. With no model or no such step nothing happens; otherwise a failed
  condition is one `skip` activity line (`not-completed`, `truncated`, `empty-report`, `not-current`, `off`).
- **Hold**: the step's own wake (`scheduler.hold` of the step id; its siblings still wake) waits from the board seeing
  its session go idle (a session read or the return's stop) or from `observe`, until that round's verdict is applied;
  an unclaimed hold (no observer, e.g. a re-offer after a restart) ends at the 30 s deadline. Each release evaluates.
- **Request**: one `llm.prepareCall` and one stream, no agent loop, session or retry; the setting is read again
  right before. The fixed judge rules as the system text; one user message, only the JSON
  `{instruction, autoJudge, run, report, targets:[{id, name}]}` (`targets`: the step itself and every step of an
  earlier stage under per-request keys `S1`, `S2`, …; no task, real step id, stage or review flag; `<`/`｜`
  escaped). Exactly one declared tool, `step_transition` `{verdict: done|redo|unsure, redoStepId? (enum: the keys),
  note (1–1000)}`, `additionalProperties: false`. Over 32768 bytes (system + data + tools, Q14) → `input-budget`,
  never trimmed. Reasoning off where offered and `maxTokens` 1024, else 8192 as reasoning headroom.
- **Forced single call** (Q15; DSH's request has no tool choice): the reply must finish `tool-calls` with exactly
  one `step_transition` call whose arguments re-check host-side against the declared tool. Text blocks are ignored.
  Anything else is `invalid-output`; it and every failure (`model-unavailable`, `timeout`, `rate-limited`,
  `model-failed`, `input-budget`) count as `unsure` with that word as the note.
- **Apply**: the turn is checked again (a fresh deadline) before the board's close queue, so nothing in the queue waits
  on the host; on the queue (serialized with every close and owner action) the setting and the step's own state
  (current, `in_progress`, binding active, the same route) are checked synchronously before any side effect, else
  `stale`. The task's version is not checked (a sibling's change moves it); a refused verdict whose step still stands is
  tried once more, its route read again, then handed to Fishball. `done` and `redo` (the key mapped back to the real
  step, with the note) go through `taskboard_step`. Never applied but handed to Fishball (the review, 2026-12-07):
  `unsure`, any verdict on an owner-review step or a step of the last stage, `redo` while a current-stage step awaits
  the owner's review (Q5), and `redo` whose target is an owner-review step or whose rewind passes a step the owner
  approved (the owner, 2026-12-07: owner-review steps are always Fishball's). A handoff stores
  `step.handoff = {verdict, note, at, redoStepId?}` as bookkeeping (no new task version; dropped when the step changes
  status or a later round of it is skipped); the step's wake line shows it, a redo with its target. Every judged outcome
  is one activity line `step-judge <verdict> <stepId> "<note>"`, written in the same commit as the step change or the handoff
  (a reader never sees either without it).
- **After a restart** a return core delivers again is **not judged**: core calls the observer only for a new ledger
  entry (core `events/interception.js`), and the redelivered event is already in its ledger. Its step's hold (from the
  board seeing the session idle) ends at the 30 s deadline and Fishball is woken **without** a step-judge note; it judges
  the report itself.

## 8. Cutover

Task Board v3 is a destructive alpha cutover (the owner's policy until the switch from alpha to
beta): no earlier task survives the upgrade. On the first start of a profile whose v3 board was never
initialized, the plugin deletes the board-owned files `<profileHome>/storages/fishball_task_scopes.json`,
`fishball_task_scopes_v2.json` and `fishball_taskboard.json` (named, never a wildcard; a missing file is
fine), records `reset`, and imports nothing: no tasks, memos, bindings, reviews or notices. The result
is an empty board with Default Project. A later restart never wipes again. If a delete fails the board
stays unavailable (503 `board-unavailable`, no tools) until a restart succeeds. The shared per-session
`taskboard_sessions` domain is never opened, and no remote session is stopped by the reset.

**v3.1 (procedures, the owner, 2026-12-04):** the board moved to the domain `fishball_task_scopes_v3_1`;
`fishball_task_scopes_v3.json` joined the deleted files, so the first v3.1 start wipes the v3 board once
the same way (no migration).

**v3.2 (steps as task-like units, the owner, 2026-12-06):** the board moved to `fishball_task_scopes_v3_2`; the
v3.1 board joined the deleted files (no compatibility in alpha, no migration): the first v3.2 start wipes it once.

**v4 (two kinds, no backlog status, the owner, 2026-12-09):** the board moved to `fishball_task_scopes_v4`,
and this cutover **keeps the board** (the owner: existing `todo` tasks become `in_progress`). On the
first v4 start, before any write, the plugin copies `<profileHome>/storages/fishball_task_scopes_v3_2.json`
to `fishball_task_scopes_v3_2.pre-v4-<UTC timestamp>.json.bak` beside it (never over an earlier copy)
and checks the copy byte for byte. A pure `migrateV32` then builds the v4 document, the strict v4
reader validates it, and it is committed **once** with `migration: {from: 'v3_2', at, report, backup}`
and one activity line per changed task, `v4 migration: <from> → <to>`:

| v3.2 | v4 |
|---|---|
| `todo` | `in_progress`, bindings kept, stamped `migratedFrom: 'todo'` (it wakes its owning manager, §5) |
| a `todo` step | `in_progress`; `run`, `note` and `workers` kept |
| `watching` with an active session | split: the work task becomes `blocked` on a `dependency` hook (reason `Waits for watch "<hook title>" (v4 migration)`) on a new watching task "Watch: <hook title>" in the same Project, which takes over the arm; the bindings stay on the work task |
| `watching` without an active session | a watching task with the same arm (a poll's in-flight attempt cleared) and its procedure, if any |
| `in_progress` with a fired `watch` | `in_progress`; the `watch` removed (the fire stays in the activity) |
| everything else | unchanged, `kind: 'work'`; wake streaks reset, `lastAt` and `owner` kept |

With no v3.2 file there is nothing to migrate, and only the stamp is written. A failed copy, check or
validation commits nothing and leaves the board unavailable (503 `board-unavailable`, no tools). The
v3.2 file is **never deleted** and not read again, so a downgrade reopens the board as it stood at the
upgrade (changes made under v4 are lost). A later restart never migrates again. The migration starts,
stops and messages no session.

**Known leftovers (by the owner's decision, 2026-12-04):** the shared `taskboard_sessions` table keeps
its old Fishball manager row; v3 never reads or writes it, and it is not ours to erase. The v2
rollback's `*.rollback-*.bak` copies beside the old store files are the owner's own backups and stay.

## 9. Procedures

The owner-approved [procedure design](<../../../docs/design/taskboard-procedure/README.md>) (2026-12-04; owner answers: the step gate wakes, skip and redo happen in chat, every other open question as recommended).

- **Library** (`board.procedures`): `{id: 'pr_…', project_id | null, name, stages: [{steps: [{name, instruction, review, autoJudge}]}], version}`. 1–20 stages, 1–5 parallel steps each, names in the Project name grammar (unique per scope), step names 1–200 and instructions 0–2000 and auto-judge instructions (`autoJudge`, §7) 0–1000 code points, at most 100 per board. A task in a Project may use the global procedures and those of its Project and every ancestor. Deleting a Project deletes the procedures of its subtree (preview `procedure_ids`, `procedures`).
- **Scoped procedure/step callers (PS1).** Main's Default-pinned entries and a Project session use the same rules with their trusted own-Project scope: `taskboard_procedure list` returns only procedures available to that Project (its own, its ancestors' and the global ones; a foreign `project` selector is `project-not-owned`); `create` pins `project_id` to that own Project (global/ancestor/other is `project-not-owned`); `update`/`delete` may change only procedures owned by that own Project (missing/foreign/global/ancestor ids are one `project-not-owned` refusal). `taskboard_step` acts only on direct tasks of that own Project (`task-not-in-project` for a foreign/missing task; `revise` only for its own task copy); stage revision of a task's copy stays available to the own-Project manager, never to a task Session. Owner routes remain unscoped and may manage global procedures. Default Project cannot be deleted, so its own procedures and global procedures are handled by the owner; main's scoped `create` creates only Default-owned procedures.
- **Task copy** (`task.procedure`): `{source | null, name, stage, stages}` with step ids `ps_…` and step statuses (see below), copied on `taskboard_add` (or set by `taskboard_update` before the task ever had a binding; else `PROCEDURE_STARTED`). Library edits never change a task. Each binding names its `stepId`; while the procedure is incomplete an attach needs an unstaffed in_progress or blocked step of the current stage, or a first-stage step of an unopened procedure (`STEP_REQUIRED`, `STEP_NOT_OPEN`, `STEP_ALREADY_STAFFED`).
- **When it opens (v4).** On a task created `in_progress`, stage 1 opens at once: its steps are `in_progress` with no session, and each shows and wakes as "Needs a session". On a task created `blocked`, the block is the task's own and the procedure stays **unopened** (stage-1 steps `pending`) until Fishball attaches a session to a first-stage step, which opens the stage. On a **watching** task the procedure is its reaction: it stays unopened while the watch is armed and opens when the watch fires; its steps then work and wake like any task's, but the watching task's status never follows them. A re-arm resets a finished (or unopened) reaction to unopened from its first stage, ready for the next fire; one still in flight continues.
- **Loops** (the owner, 2026-12-07): `taskboard_step redo` takes `note?` (0–1000 code points), kept on the redone step for its next session and shown on its wake line. A step's `run` (absent: 1) counts its openings: +1 on a redo and on its stage reopening after a rewind; information only. A rewind drops the redone and the re-pended steps' owner `decision` and note. A step's wake line adds ` · run N` (N > 1), ` · auto-judge "…"`, ` · redo note "…"` and ` · step judge: <verdict> "…"` when present.
- **Steps as task-like units (the owner, 2026-12-06; [design §0](<../../../docs/design/taskboard-procedure/README.md>)):** each current step has a task status (`in_progress | blocked | awaiting_review | done`, plus `pending` and `skipped`; v4 removed `todo`) and takes the work-task rules (§3.1 rules 0–2 and 4–6 on its own sessions, hooks, wakes). While a work task's procedure runs, the task's status is derived: `blocked` > `awaiting_review` > `in_progress` (its `blockedReason` the step's); `taskboard_update` with a status is `PROCEDURE_INCOMPLETE` except `dropped`. The next stage opens (its steps `in_progress` with no session) in the commit where the last step ends, else at the next evaluation. A redo and a step's Send back also give `in_progress`. A current step with no session in its current run shows and wakes as "Needs a session" (attach with `stepId`, `taskboard_step skip`, or drop the task), under the ordinary persistent rule. Reviews carry `kind: step | final`. `next_step` and `step_review` are retired. Each due step is its own wake entry `- Task <id> "<title>" (<status>):` with only that step's sessions, its `· step <id> "<name>" (<step status>): …` line, and a Why and options by its status (§5); due steps of one stop share one merged wake, under the usual gap and Stop. `wakes` is keyed by unit (task or step ID); the view gives each unfinished current step its own `wake`, shown on its card row.
- **`taskboard_step`** `{taskId, stepId, action: done | skip | redo}` or `{taskId, action: revise, stages}`: `done` ends an open step (its sessions stopped, detached as `closed` and released by the shared close, restricted to that step), or files a review step's review (`review` required, its session idle and kept). The last step's `done` may carry the task's review (→ `awaiting_review`); without it Fishball is woken to file it. `skip` ends an open or in-review step; `redo` reopens a step of the current or an earlier stage (rewinding; its own and later steps' sessions end); `revise` replaces only the stages after the current one. A stage whose steps are all done or skipped opens the next.
- **Status table:** a procedure task is never set `done` by hand and reaches `awaiting_review` only once complete (`PROCEDURE_INCOMPLETE` with the current steps). Closing a task resets a step in review to open.
- **Owner:** `POST /api/fishball-taskboard/procedure` `{action: create | update | delete, …}` (the tool's bodies). Approve and Send back take a step review's `reviewId`: Approve ends the step (its sessions released; Fishball told once, no wake), Send back returns the step to `in_progress` (an idle session stays attached; the task's status follows) with one owner-instruction wake. The waiting panel labels the row *Step review* with the step's name.
- **UI:** a Procedures button beside the breadcrumb opens the library of the location (Home: global; a Project: its own, then each ancestor's and the global ones), each row opening the flowchart editor (name, stages with parallel steps, owner review, instruction; Save, Cancel, Delete with *Tasks using it*). A procedure card shows its current stage's steps with their state, sessions or *No session* (with the wake line *Needs a session*), and Approve for a step in review; *Procedure* opens the task's read-only flow. No counters, bars or percentages.
