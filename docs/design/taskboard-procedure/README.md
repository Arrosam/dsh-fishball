# Task Board v3 · Procedures

**Approved by the owner on 2026-12-04 and implemented** (branch `feat/taskboard-procedure`; contract: [§9](<../../../dsh-fishball/docs/plugins/fishball-taskboard.md#9-procedures>)). The owner's answers are recorded in the [open questions](OPEN-QUESTIONS.md). [Open the clickable mockup](index.html) and read the [open questions](OPEN-QUESTIONS.md). The mockup uses local fixtures: no build, worker, connector or live board.

A **procedure** is a reusable work procedure: an ordered list of **stages**, each holding one step or several **parallel** steps. A task that follows a procedure is pushed forward one step at a time. Every step is worked on by its **own, newly attached session**. When a stage finishes, the next stage's steps are created `todo` and the task's status follows them (§0: a step is a task-like unit; the task is never gated Blocked between steps). The task reaches Awaiting review only after the last stage.

| Owner example | Stages (`‖` = parallel in one stage, ↻ = owner-review loop) |
|---|---|
| Software engineering | Align → Research common implementations → Design implementation ‖ Design frontend mockups ↻ → Review implementation → Develop → Test → Code review → E2E test → *(Awaiting review)* |
| Intel gathering | Investigate → Cross-verify → Try to reproduce → *(Awaiting review)* |
| Planning | Align → Research existing implementations → Plan architecture → Review architecture ‖ Design page mockups ↻ → *(Awaiting review)* |

The owner's final "user review" step is the task's own Awaiting review, which follows every procedure (see [Q3](OPEN-QUESTIONS.md#q3)).

## 0. Steps as task-like units (the owner, 2026-12-06: m06828, m06860, m06865, m06870)

**This section supersedes** the step states and gate of §1 (`StepRun.state`, `blockedReason` `next_step` / `step_review`), §2.1, §2.2(3), §2.3, the §2.5 rows on `→ awaiting_review`, blocked → blocked, Attach and step reviews, §2.6 wakes and watching, §4.3, §4.5 and the "no n of m" rule of §4 for the stage label, §5's first row, [Q4](OPEN-QUESTIONS.md#q4) and [Q8](OPEN-QUESTIONS.md#q8). The owner: "a step is handled exactly like a task; it is only created by the host and discarded once done", and "a procedure task inherits its steps' status, blocked > awaiting_review > todo > in_progress > done; once all steps are done it moves on by itself".

- **Step = an internal task.** `StepRun = {id, name, instruction, review (the owner-review flag), status, blockedReason?, block?, review_record?, workers?, decision?, endedAt?}`, `status` ∈ `pending | todo | in_progress | blocked | awaiting_review | done | skipped`. Steps live only inside `task.procedure`: no user-visible child task, no count, no Project entry. Only the **current** stage's steps leave `pending`: when a stage becomes current its steps are created as `todo`.
- **The task rules apply to each step with its own sessions** (one code path): attaching a session (`taskboard_attach` with `stepId`) to a `todo` step starts it (`in_progress`); a running session holds `in_progress` (and supersedes the step's own review: back to `in_progress`, review closed); a waiting one holds `blocked` / `waiting_for_owner` until it ends; unknown moves nothing. A step whose session ends stays `in_progress`, unattended.
- **Derived task status.** While its procedure runs (incomplete, task open) a task's status is the highest of its current steps: `blocked` > `awaiting_review` > `todo` > `in_progress` (its `blockedReason` is that step's). Fishball cannot set it: `taskboard_update` with a status (watching and blocks included) is refused `PROCEDURE_INCOMPLETE`, except `dropped` (allowed: `[dropped]`). When every current step is `done` or `skipped` the next stage opens **in the same commit**; a board found otherwise (a crash) is advanced at the next host evaluation. After the last stage the task is `in_progress` and wakes Fishball to file the **final** review, or `awaiting_review` when the last `done` carried it; only the owner's Approve makes it `done` (Q5). A close (drop, Approve, a Project deletion) overrides: the current unfinished steps return to `todo` (reviews dropped), so a Reopen starts from `todo`.
- **Step actions** (`taskboard_step`): `done` ends a step without the review flag at once (`done`, its sessions stopped, released and detached; never `awaiting_review`, m06865); a review step becomes `awaiting_review` with its review (kind `step`), its idle sessions kept. `skip` ends any unfinished current step. `redo` and `revise` as §2.4 (a redone step is `todo`). New `block {stepId, block}`: the task's manual rule for `→ blocked` applied to the step (same table, locks and hooks: time, dependency on another task, userFeedback). A resolved hook leaves the step blocked and wakes Fishball.
- **Wakes per unit** (same rules, merged wake, gap, Stop): a step `in_progress` with no running, waiting or unknown session wakes Fishball; so does a blocked step whose hook resolved. Unlike a user's todo, a **todo step wakes** once the task has started (ever attached; before that a procedure task is a passive todo), under the same persistent rule as any task (after each settled stop, the gap, the owner's Stop; no limit, the owner 2026-12-06). Due units of one stop share one Fishball turn listing each. Each due step is its own entry (task line, that step's sessions, its step line, an instruction by its status); a Send back of a step review is an owner instruction that stands while that step is `todo`.
- **Reviews** carry `kind: 'step' | 'final'`. The owner decides by review ID: a step's Approve ends that step only (siblings keep running; the stage may advance), the final one makes the task `done`; a stale or repeated decision is refused and changes nothing. The card and waiting row label a step review *Review stage n/N: <step>*, the final Approve *Accept*.
- **Results:** `taskboard_attach` and `taskboard_step` no longer list `unstaffed`; the task in the result carries each step's status.
- **History** (per discarded step): `status` (its outcome), `endedAt`, `workers` (the session IDs that worked on it) and `decision` (the owner's last: `approved` or `sent_back`).
- **UI:** each step row shows its status chip (the task status names) and its own wake line; the procedure line shows *Stage n/N*, and a todo procedure task *Stage n/N · staffing*, so it reads apart from a passive todo.

## Screens

| Screen | Shows |
|---|---|
| [Global procedures](screens/procedures-global.png) | Home's **Procedures** entry: the global library |
| [Project procedures](screens/procedures-project.png) | A Project's own procedures, then the ones it inherits (ancestors, global), each labelled by scope |
| [Flowchart editor](screens/editor.png) | Stages top to bottom, parallel steps side by side, owner-review loop per step, fixed end node *Awaiting review* |
| [Task cards](screens/project-tasks.png) | A running parallel stage with one step in owner review; a task held Blocked between steps; a task with no procedure |
| [Task procedure](screens/task-flow.png) | The task's own snapshot: done, current, pending and skipped steps, with each step's sessions |
| [Delete procedure](screens/delete.png) | Confirmation with the number of tasks using it; they keep their copy |

## Starting point (staging `f269aa42`)

Read for this design: [contract](../../../dsh-fishball/docs/plugins/fishball-taskboard.md), [v3 design](../taskboard-v3/README.md), and in [amenities/taskboard/src](../../../amenities/taskboard/src): `constants.js` (status table, `BLOCKED_REASON`), `rules.js` (forced statuses, locks), `tasks.js` (attach, `forceHostStatuses`), `board.js` (add/update), `blocks.js` (authored hooks), `close.js` + `service.closeTask` (stop → detach → release), `reviews.js` (review records, decisions, waiting-panel rows), `wake.js` + `scheduler.js` (eligibility, merged wake per settled stop, episodes), `reminder.js` (passive context), `projects.js` (forest, delete claim), `store.js`, `view.js`, `tools.js`, `guide.js`, and `client.js`.

What this design reuses instead of adding:

- **Statuses:** no new status. Between steps the task is `blocked` with a new **host** reason, the same mechanism as `waiting_for_owner`.
- **Session handling:** a finished, skipped or redone step stops, detaches and releases **its** sessions through the existing close sequence (`close.js`), generalized from "all bindings of a task" to "a set of bindings". No second stop/release path.
- **Owner review loop:** a step review is the existing review record (`{id, whatToReview, howToVerify}`), Waiting-for-you row, Approve and Send back routes and decision checks, plus one `stepId`.
- **Wakes:** the existing merged wake per settled stop, dedupe, outbox and owner Stop. One new eligibility case (the step gate).
- **UI:** the existing `Screen` frame (as Settings), cards, chips, session rows, delete dialog and Approve button.

## 1. Data model

> **History where §0 supersedes it.** §1–§2 are the design approved on 2026-12-04. §0 (2026-12-06) replaced the step states `open`/`review`, the `next_step`/`step_review` block reasons and the step gate; the code follows §0. The rest of §1–§2 still holds.

### Procedure (library record)

| Field | Meaning | Constraint |
|---|---|---|
| `id` | `pr_<uuid>` | Opaque, stable |
| `project_id` | `null` = **global**; else the Project that owns it | Must be a live Project ID. Default Project allowed. |
| `name` | Owner- or Fishball-written name | Project-name grammar and bounds (trimmed NFC, 1–200 code points); unique among procedures of the **same scope**, case-sensitive |
| `stages` | `[{steps: [Step]}]` in order | 1–20 stages; 1–5 steps per stage (a stage with 2+ steps is parallel). Proposed bounds, [Q9](OPEN-QUESTIONS.md#q9). |
| `version`, `createdAt`, `updatedAt` | Edit version for `expectedVersion` | Starts at 1 |

`Step = {name, instruction, review}`: `name` 1–200 code points; `instruction` 0–2000 (guidance Fishball gives the step's session; quoted data, never UI copy); `review: boolean` (the step ends in an owner-review loop). A stage has no name of its own: the UI labels it by its steps. No conditional edges, no arbitrary back-edges: a loop is either the owner-review loop of one step or an explicit **redo** (§2.4). [Q6](OPEN-QUESTIONS.md#q6).

**Availability.** A task in Project P may use the global procedures and those of P **and its ancestors** (folders inherit, as subtree counts already do). [Q2](OPEN-QUESTIONS.md#q2). A same-named procedure at different scopes is allowed; Fishball and the UI always refer to IDs. Procedures own no task, status, wake or count. They never affect Project counts, the Home auto-hide rule or the summary bar.

### Per-task snapshot

`Task.procedure` (absent on a task without one):

```
{ source: {id, version, name, project_id} | null,   // null: a temporary procedure
  name,                                             // copied; shown on the card
  stage: number,                                    // index of the current stage; === stages.length once complete
  stages: [{ steps: [StepRun] }] }
StepRun = { id: 'ps_<uuid>', name, instruction, review,          // copied from the library at start
            state: 'pending' | 'open' | 'review' | 'done' | 'skipped',
            review_record?: {id, whatToReview, howToVerify, createdAt},  // only while state = review
            endedAt? }
```

- **Copy on use, never by reference.** Attaching a procedure to a task deep-copies its stages and assigns step IDs. Updating or deleting the library record afterwards changes no task. `source` is provenance only; a deleted source is not an error.
- **Temporary procedure:** the same shape with `source: null`, given inline. It exists only on that task. To reuse it, Fishball saves it as a library procedure explicitly.
- Steps of stage `stage` are `open`, `review`, `done` or `skipped`. Earlier stages hold only `done`/`skipped`; later stages only `pending`.
- `Binding` gains `stepId: string | null`. **Invariant:** every live binding of a procedure task with an incomplete procedure names an `open` or `review` step of the current stage. A completed procedure's task takes bindings with `stepId: null` (rework after Send back, §2.5).
- `blockedReason` gains two **host** values: `next_step` (step gate) and `step_review` (a step awaits the owner). Like `waiting_for_owner`, neither carries an authored block, and Fishball never writes them.

### Board document

`procedures: Procedure[]` joins the content lists (`store.js` `CONTENT`/`LISTS`): any library change raises the revision and publishes a frame. `assertDoc` refuses a procedure whose `project_id` is not a live Project. Proposed ceiling 100 procedures per board.

**Destructive alpha cutover**, as for v3: no reader for boards without `procedures`. Proposed (shipped, then superseded by v3.2's §0 cutover: the board's domain is now `fishball_task_scopes_v3_2`): a new domain `fishball_task_scopes_v3_1` with `fishball_task_scopes_v3` added to `STORE.retired`, so the first start wipes the current v3 board and starts with Default Project and no procedures. No migration code. [Q10](OPEN-QUESTIONS.md#q10).

## 2. State machine

### 2.1 Step states

```
pending ──(its stage becomes current)──▶ open ──(Fishball: done, review=false)────────────▶ done
                                          │ ╰──(Fishball: done, review=true)──▶ review ──(owner Approve)──▶ done
                                          │                                      │╰──(owner Send back, or its session runs/waits again)──▶ open
                                          ╰──(Fishball: skip)──▶ skipped
done / skipped / open / review ──(Fishball: redo)──▶ open   (rewinds the procedure if the step is in an earlier stage)
```

A stage is **complete** when all its steps are `done` or `skipped`. Completing the current stage advances `stage` and opens the next stage's steps in the same commit.

### 2.2 How "step done" is recorded

Only by an explicit call: `taskboard_step {taskId, stepId, action: 'done', expectedVersion?, review?}`. No model judgement or worker return completes a step; the auto-update still only appends notes. In one serialized operation, using the shared close sequence restricted to that step's bindings:

1. Check: task open, procedure incomplete, step in the current stage and `open`. A `review: true` step needs `review: {whatToReview, howToVerify}` and every session of that step verified idle (the existing `workersRefusal`).
2. **Non-review step:** stop that step's sessions ([Q11](OPEN-QUESTIONS.md#q11)) → commit {detach them (end reason `closed`), step `done`, advance if the stage is complete} → release them → record outcomes. Outcomes are the existing `released / stopped / failed / detached`; a failure is told to Fishball as today.
3. **Review step:** no stop. Commit {step `review` with the review record}. The step's idle sessions stay attached for rework. If no other session of the task is running and the gate (§2.3) does not apply, the task becomes `blocked` / `step_review`. That state waits on the owner and never wakes Fishball, like Awaiting review. If a parallel sibling is still `open` without a session, the gate takes precedence because Fishball has to act.
4. **Completing the last stage** with `review` given in the same call: the task enters `awaiting_review` with that task review. Without it the task stays `in_progress` and wakes Fishball (unattended) with the fixed instruction to file the review.

The task is held from host-forced statuses and wakes while its step sessions stop, as `closeTask` holds a closing task.

### 2.3 Step gate: Blocked between steps

**Host rule (new rule 0b in contract §3.1):** an `in_progress` task whose procedure is incomplete and whose current stage has at least one `open` step, but **no live binding on any `open` step**, is forced to `blocked` / `next_step`. It returns to `in_progress` when a session is attached to an open step of that stage (in the attach commit, like rule 3). Waiting (rule 0) is evaluated first.

- **When a step finishes:** in a single-step stage the next stage opens with no sessions, so the gate applies at once. The task reads Blocked until Fishball attaches the next step's new session, then In progress, as the owner specified.
- **Parallel stage:** the gate lifts at the first attach in the stage. A step that still has no session is listed on the card and in every wake for the task, and the attach result lists `unstaffed` step IDs. When the last staffed step ends and an open step is still unstaffed, the gate applies again. [Q4](OPEN-QUESTIONS.md#q4).
- **A step's session ends** (released, taken back, deleted, retired) with no other session on an open step: same rule, the gate applies. Session loss is a gate, not a new error path.
- **Not from Todo or Watching.** Todo stays passive (not started; a reopened or sent-back task). Watching is parked; when its watch fires, the task becomes In progress and the rule applies.
- **Blocked rules apply:** the gate is an ordinary `blocked` task. From it Fishball may add an **authored block** (`taskboard_update {status: 'blocked', block}`: this is the only allowed blocked → blocked move). That defers the next step, for example until a dependency is done. `blockedReason` stays `next_step`. Dropping is always allowed.
- **Wake:** an unlocked gate is **eligible to wake** Fishball, like unattended In progress: once per settled coordinator stop, same dedupe, outbox and owner-Stop pause. It stops waking only when a session is attached, the step is skipped or redone, or the task is dropped. While an authored hook on the gate is still pending, the gate does not wake; when the hook resolves, it wakes again. This is the deliberate exception to v3's "no standalone Blocked wake", following the owner's "keeps waking Fishball". [Q1](OPEN-QUESTIONS.md#q1). The scheduler's episode key gains `blockedReason` and `procedure.stage`, so a new gate is a new episode, but a notice-only stop does not repeat an unchanged one.

### 2.4 Skip, redo and revise (Fishball)

| Action | Effect |
|---|---|
| `skip {stepId}` | An `open`/`review` step of the current stage becomes `skipped`. Its sessions go through the step close sequence. A cancelled review closes like a superseded review. The stage may complete and advance. |
| `redo {stepId}` | Any step of the current **or an earlier** stage becomes `open` again. For an earlier step: `stage` rewinds to it, the other steps of that stage keep their state, and every later stage's steps become `pending`. Sessions on steps that are no longer `open` go through the step close sequence. The gate rule then applies. On a todo task (after Send back or Reopen) the task stays todo. |
| `revise {stages}` | Replaces the stages **after** the current one in this task's snapshot only (same validation as the library). Done and current stages are immutable. Library records are untouched. |

Each action writes an activity line (`ACTIVITY.step`, fixed text with step ID and quoted name). None is available to the owner on the board. The owner asks Fishball in chat, quoting the task. [Q7](OPEN-QUESTIONS.md#q7).

### 2.5 Status table changes (procedure tasks only)

| Change | Rule |
|---|---|
| `→ awaiting_review` by hand, `→ done` by hand | Refused `PROCEDURE_INCOMPLETE` (with `hint` and the open step IDs) until the procedure is complete. Once complete, `awaiting_review` works as today. `done` by hand stays refused, so the owner closes it with Approve ([Q5](OPEN-QUESTIONS.md#q5)). |
| `→ dropped` | Always allowed, unchanged (closes every binding). |
| `blocked → blocked` | Allowed only on a `next_step` gate, to add an authored hook (§2.3). |
| Attach | `stepId` required while the procedure is incomplete: `STEP_REQUIRED`; `STEP_NOT_OPEN` for a step not `open` in the current stage; `STEP_ALREADY_STAFFED` if that step already has a live binding (one session per step, as the owner specified "each with its own session"). Todo → in_progress (rule 3) and gate → in_progress both happen in the attach commit. |
| Running / waiting sessions | Unchanged rules 0 and 1. A step-review step whose session runs again: the review is superseded and the step is `open` again (rework), as a running session supersedes a task review today. |
| Owner **Approve** on a step review ([Q8](OPEN-QUESTIONS.md#q8)) | Same route and checks (review ID, workers idle). The step becomes `done`; its sessions go through the step close sequence; the stage may advance (gate) or complete (task `in_progress`, wakes to file the task review). Not a task close: one information notice and no wake. The gate or completion produces the wake. |
| Owner **Send back** on a step review | Same route and checks. The step becomes `open` and the task `todo`. Idle sessions stay attached, with one owner-instruction wake keyed by the review ID. This is exactly the task-level Send back, scoped to the step. |
| Owner Drop / close of any kind | Unchanged. Additionally, a `review` step is set back to `open` and its record dropped, so a reopened task never carries a stale step review. |
| Owner Reopen | Unchanged: todo, no session. The snapshot and step states are kept. Fishball continues (attach to an open step) or rewinds (`redo`). |
| Project move | Unchanged; the snapshot does not depend on the Project. |

### 2.6 Interplay with existing behaviour

- **Wakes and reminders.** Wake entries keep `- Task <id> "<title>" (<status>):` and add one fixed line per current step: `  · step <ps_…> "<name>" (<state>): session S / no session`. New fixed instructions: `WAKE_TEXT.nextStep` ("A procedure step has no session. Attach a new managed session to each listed step (taskboard_attach with stepId), or skip or redo it with taskboard_step.") and `WAKE_TEXT.procedureComplete` ("Every procedure step is done. File the review: status awaiting_review with a review payload."). Passive context (`reminder.js`) adds `procedure: {name, stage steps}` for Todo tasks that have one. The memo restore is unchanged.
- **Auto-update.** Unchanged scope and output. The request row gains `step: {id, name}` for a binding with a `stepId`, so notes can name the step. It never completes a step.
- **Dependencies.** Unchanged. A dependency on a procedure task resolves when that task is `done`, which means after the owner approves the final review. Steps are not dependency targets ([Q6](OPEN-QUESTIONS.md#q6)).
- **Watching.** Allowed from In progress mid-step, as today. The gate rule re-applies after the watch fires.
- **Project folders.** Hiding, counts and the summary bar count tasks only; a gated task is Blocked (open), so its root stays visible. **Project deletion** also removes the procedures owned by the deleted subtree. The preview and confirm token cover them (`procedure_ids`, count shown as *Procedures to delete*). Tasks keep their snapshots.
- **Owner Stop / pause.** Gate wakes pause like every automatic wake.

## 3. Fishball tools and owner API

All under the existing guard, refusal shape `{ok:false, code, field?, …}` and unknown-key-first validation. No aliases or compatibility fields.

| Tool | Request → result |
|---|---|
| `taskboard_procedure` (new) | `{action:'list', project?}` → every procedure available to that Project (own, ancestors, global), each with `scope: {project_id, project_path} \| null`; without `project` → all. `{action:'create', name, project_id?, stages}` → `{procedure}`. `{action:'update', id, expectedVersion, name?, stages?}` (whole `stages` replaced; no scope change) → `{procedure}`. `{action:'delete', id}` → `{deleted: id, tasks_using: n}`; tasks keep their copies, no preview needed because no task changes. |
| `taskboard_add` | Item gains `procedure?`: a procedure ID available to the target Project, or an inline temporary `{name, stages}`. The batch is validated whole, as today. |
| `taskboard_update` | Gains `procedure` (ID, inline or `null`), only on a `todo` task that never had a binding: set, replace or remove before work starts. Otherwise `PROCEDURE_STARTED` (use `taskboard_step revise`). |
| `taskboard_step` (new) | `{taskId, stepId, action:'done' \| 'skip' \| 'redo', expectedVersion?, review?}`, `{taskId, action:'revise', stages, expectedVersion?}` → `{task, sessions?: outcomes, unstaffed?}`. Codes: `NO_PROCEDURE`, `STEP_NOT_FOUND`, `STEP_NOT_OPEN`, `REVIEW_REQUIRED`, `REVIEW_SESSION_BUSY`, `PROCEDURE_COMPLETE`, `stale`. |
| `taskboard_attach` | Gains `stepId` (§2.5). Result adds `stepId` and `unstaffed`. |
| `taskboard_read` | TaskView gains `procedure: {source, name, stage, complete, stages:[{steps:[{id, name, instruction, review, state, review_record?, sessions:[bindingId…]}]}]}`. The board gains `procedures` (library, same entries as `list`). `wake.state` gains `next-step`. |

**Owner routes** (owner-only, same service): `POST /api/fishball-taskboard/procedure` with `{action:'create'|'update'|'delete', …}`, the same bodies as the tool → 200 / 400 / 404 / 409 `stale` / 503. Approve and Send back are unchanged routes; a step review's `reviewId` routes the decision to the step. The board frame carries `procedures`; no new stream.

**Guide** (`guide.js`): one paragraph. "Before starting a task, pick a procedure that fits (taskboard_procedure list), work without one, or give a temporary one. Attach a new session to each step with stepId. When a step's work is finished, record it with taskboard_step done. The host then releases its session, holds the task Blocked until you attach the next step's session, and moves it to awaiting_review only after the last stage." Tool descriptions state the codes. Hints come from the host tables, not prose copies.

## 4. UI (owner approval required before implementation)

Copy is limited to titles, action names, status names and necessary labels. Procedure, step and instruction texts are data. No progress bar, percentage, "n of m", step counter, or estimate anywhere. Stage position is shown only as the flow itself.

1. **Where procedures live.** A **Procedures** icon button (flow glyph) sits in the sticky crumb row beside Delete project, on Home and in every Project. On Home it opens **Global procedures**. In a Project it opens that Project's procedures, followed by read-only groups for each ancestor and **Global**, each labelled by its path. Rows open the editor in the procedure's own scope. Uses the `Screen` frame with the same corner Back button as Settings.
2. **Flowchart editor.** Name field. Stages are listed top to bottom and joined by arrow connectors, each with an insert (+) control. Inside a stage, steps sit side by side under a "Parallel" bracket when there are 2+ of them, wrapping in the narrow panel. Each step node has its name, an **Owner review** toggle (↻ loop badge on the node) and a collapsible **Instruction**. Stage controls: Add parallel step, Move up, Move down, Remove. A fixed end node shows the *Awaiting review* status chip. Save (with `expectedVersion`; a conflict shows the server refusal), Cancel, and Delete procedure (dialog: *Delete <name>?*, *Tasks using it: N*, Cancel / Delete). The server validates; the editor shows refusals at their `field`.
3. **Task card.** It adds a procedure line (glyph + procedure name) and the **current stage**: one row per step with its state badge (*Open*, *Owner review*, *Done*, *Skipped*). Under each step are its sessions (the existing session rows) or *No session*. A gated card shows the Blocked chip with the wake line *Needs a session*. A step in owner review shows the existing **Approve** button on the card, labelled with the step. A **Procedure** link opens the task's flow.
4. **Task procedure screen** (read-only). The task's snapshot uses the editor's flow layout without controls. Done steps are ticked, the current stage is outlined in the status tone, pending steps are muted and skipped ones struck through. Steps with sessions list them; a temporary procedure shows no source.
5. **Waiting for you** (chat). The existing violet Task review row is reused with label *Step review* and the step name beside the task title. Its fields, sessions, Approve and Send back are unchanged.
6. **Delete project** dialog gains the row *Procedures to delete* (only when > 0).

## 5. Failure and edge cases

| Case | Behaviour |
|---|---|
| A step's session dies, is taken back or released remotely | Binding closes as today (`released`/`retired`). If no open step keeps a live session, the gate applies (Blocked / `next_step`) and wakes Fishball to attach a new one. No step state changes. |
| Session state unknown (target offline) | As today: unknown moves nothing, never wakes, and refuses `step done` for a review step (`REVIEW_UNAVAILABLE`). A non-review `done` still stops/releases with outcome `failed` if unreachable, as a close does. |
| One parallel step fails | Fishball decides with `redo` (new session), `skip`, `revise` or an authored block with a `userFeedback` hook to ask the owner. The other parallel steps continue; the stage does not advance until all are done or skipped. |
| Owner wants a step skipped or redone | Asks Fishball in chat, quoting the task. Fishball calls `taskboard_step`. No board button in this release ([Q7](OPEN-QUESTIONS.md#q7)). |
| Library procedure edited or deleted while tasks use it | No effect on any task (snapshot). `list` and `delete` report `tasks_using`. A task keeps showing its snapshot's name. |
| Task's own remaining plan must change | `revise` (future stages only), recorded in activity. |
| Its Project (owner of the procedure) is deleted | Procedures in the subtree are deleted with it. The tasks are dropped to Default Project as today and keep their snapshots. |
| Concurrent Fishball step calls / owner decision | Serialized in the writer; `expectedVersion` / review ID decide; a stale call changes nothing (no stop). A step done racing an owner Drop: the close queue orders them; the later one sees a closed task (`TASK_CLOSED`/transition refusal). |
| Crash between a step session's stop and release | Same as a close today: outcomes recorded per step; unresolved outcomes reported as `unknown` after restart. The gate rule depends only on stored bindings and step states. |
| Last stage completed by owner Approve | Task `in_progress`, unattended → wakes Fishball to file the task review. |
| Send back of the final task review | Todo (as today). Fishball reworks with a plain attach (`stepId: null`) or `redo` of a step, which rewinds. |

## 6. Test plan (written later by a separate subagent from requirements only)

- **Unit (pure `procedures.js`, `rules.js`, `wake.js`):** library validation (BVA: 0/1/20/21 stages, 0/1/5/6 steps, name 0/1/200/201 code points, instruction 2000/2001, duplicate name per scope vs different scopes); snapshot copy independence; step transition table (ST, every state × action); stage completion and advance; gate predicate decision table (status × open steps × live bindings × waiting); wake eligibility (gate unlocked / hook pending / paused / unknown session).
- **System (real registered tools and owner routes, fake core):** start with library, temporary and no procedure; attach codes; done → stop/detach/release order and the gate in one commit; attach lifts the gate; parallel stage (first attach lifts, unstaffed listed, regate after last staffed ends); review loop via Waiting-for-you Approve / Send back (decision checks unchanged); running session supersedes a step review; completion with and without review payload; `PROCEDURE_INCOMPLETE`; skip/redo/rewind incl. session cleanup; revise future only; session loss → gate → wake; gate wake once per settled stop, not after a notice-only stop, paused by Stop, deferred by authored hook and resumed when it resolves; library update/delete leaves tasks unchanged; Project delete removes owned procedures; drop/reopen keep snapshot and reset review steps; owner procedure route codes; revision/frame on library change; cutover wipes the old v3 domain.
- **View (scripted page):** Procedures entry on Home and Project, inherited groups, editor add/move/remove stage and parallel step, review toggle, refusal at field, delete dialog count; card step rows, *No session*, Approve on step review; task flow screen states; no bar/percent/fraction/counter text; narrow-panel wrapping; keyboard reachability; reduced motion.
- Release-only integration page-stream fixture updated to seed one procedure task.

## 7. Package-by-package change list

| Package / file | Change |
|---|---|
| `amenities/taskboard/src/procedures.js` (new) | Pure: library validation (reuses `projectName`, `taskText`, `checkFields`), availability by Project ancestry, snapshot copy, step actions, stage advance, gate predicates. |
| `src/constants.js` | `ID.procedure 'pr_'`, `ID.step 'ps_'`, `PROCEDURE` limits/actions/step states, `BLOCKED_REASON.nextStep / stepReview`, new `CODE`s, `TOOL.procedure / step`, `ROUTE.procedure`, `ACTIVITY.step`, `STORE.domain` + `retired`. |
| `src/rules.js`, `src/tasks.js` | Gate as rule 0b in `hostChange`; `attach` takes `stepId` and lifts the gate; blocked → blocked on a gate; `PROCEDURE_INCOMPLETE` lock. |
| `src/close.js`, `src/service.js` | `closePlan/closeCommit` take a binding selector (task close = all bindings; step close = step's bindings) so one sequence serves both; `step` and `procedure` operations; decisions route step reviews. |
| `src/board.js` | `procedure` on add items and on update for unstarted todo tasks. |
| `src/reviews.js` | Review record may carry `stepId`; decision checks read the step's record; waiting row adds `step`. |
| `src/wake.js`, `src/scheduler.js` | Gate eligibility, step lines, two fixed instructions, episode key. |
| `src/view.js`, `src/reminder.js` | TaskView `procedure`, board `procedures`, wake state `next-step`; passive context. |
| `src/projects.js`, `src/store.js` | Delete scope + finalize include procedures; content lists, `assertDoc` foreign keys. |
| `src/tools.js`, `src/guide.js`, `src/routes.js` | Two new tools, new fields, guide paragraph, owner procedure route. |
| `src/updater.js` | Request row `step`. |
| `client.js` (+ its en/zh dictionaries) | Procedures entry, list, flowchart editor, task flow screen, card step rows, Approve on step review, waiting-row label, delete-dialog row. |
| `amenities/taskboard/tests/**` | New and updated cases (§6); `USE-CASES.md`. |
| `dsh-fishball/docs/plugins/fishball-taskboard.md`, `dsh-fishball/DESIGN.md`, package README | Contract sections (data, rule 0b, tools, routes, UI, cutover); DESIGN entry once approved. |
| `tests/` integration page-stream fixture (release-only) | Seed shape. |
| fishball-core, fishball-shared, dsh-connector, DSH | **No change.** The waiting panel, bridge stop/release and page stream are used through existing APIs. |

## Not in this release

Conditional or branching edges, arbitrary back-edges, step-level dependencies, per-step watches, owner skip/redo buttons, drag-and-drop in the editor, procedure import/export, moving a procedure between scopes, and timing estimates.
