/**
 * Fishball's board tools (contract §3), only in the manager's scope; a refusal is the returned value, never a throw.
 * `boardTool` and `fieldsOf` are shared with the task role's entries (task-entries.js), so both roles decode and answer alike.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { TOOL } from './constants/host.js'
import { LIMITS } from './constants/persistence.js'
import { PROCEDURE } from './constants/procedures.js'
import { PROJECT } from './constants/projects.js'
import { INITIAL_STATUSES_BY_KIND, STATUS, STATUSES, TASK_KIND } from './constants/statuses.js'
import { MANUAL_TABLE_TEXT, TASK_START_TEXT } from './constants/transitions.js'
import { isRecord, refusalValue } from './input.js'

const open = STATUSES.filter((status) => status !== STATUS.inProgress).join(' | ')
const TEXT = Object.freeze({
  read: 'Read your task board: flat tasks, each with its project_id and project_path, status, note, attached sessions (and whether each is running, waiting for the owner, idle or unknown), wake state, allowed status changes and recent activity; the Projects with their direct and subtree task counts; your memos; the connected DSH targets; and the managed sessions attached to no task (unassigned). Pass taskIds to read only those tasks (use it alone for a quoted id); pass project (an ID or exact path) to read only the tasks directly in that Project, with its counts. A closed task record keeps its brief, note, latest report, activity and approved review (whatToReview, howToVerify), but never the task session transcript. A requested detail not recorded here, such as raw tool output or command output the task did not record, is missing. Answer questions about completed or dropped work from this record alone; say when a requested detail is not recorded instead of guessing or consulting the task session (never unarchive, resume, reopen or message it to find out).',
  taskIds: 'Optional: a JSON array of task ids (t_…) to read; omit for the whole board.',
  project: 'Optional: a Project ID (p_…) or exact path such as "Work/Fishball".',
  add: `Add work tasks and watching tasks to one Project of your board. Create a Project for a group of independent tasks. List Projects to find an ID or exact path; omit project to add to ${PROJECT.defaultName}. Every task needs a status: ${STATUS.inProgress} for work that should start now (you may start a work session with session_start and its taskId, or let the task session do it), or ${STATUS.blocked} with block {reason, hook} for work that waits (dependency for order, time to revisit, userFeedback for the owner's decision, or a dependency on a watching task for an outside event). There is no backlog status. Every task gets its own Fishball task session briefed with its goal, acceptance criteria, background and the owner's words; that session manages its own work sessions and follow-ups. A watching task (kind "${TASK_KIND.watching}", status "${STATUS.watching}") keeps monitoring something that keeps happening: it is created with no hook, its note is the reaction each time it fires, and its own task session arms its watch and checks the external state. One invalid item refuses the whole call (INITIAL_STATUS_REQUIRED, INITIAL_STATUS_NOT_ALLOWED).`,
  addProject: `Optional: the Project ID (p_…) or exact path ("Work/Fishball") for every task in this call; omit for ${PROJECT.defaultName}. A path that does not exist is refused with near matches and is never created.`,
  tasks: `A JSON array of 1 or more items {title, goal, criteria, background, note?, status, kind?, block?, procedure?}: title 1–${LIMITS.titleChars.max} characters, note optional (no length limit). Required nonblank strings: goal (what to do), criteria (how to verify success), background (relevant context). status (required): ${INITIAL_STATUSES_BY_KIND[TASK_KIND.work].join(' | ')} for work, ${INITIAL_STATUSES_BY_KIND[TASK_KIND.watching].join(' | ')} for a watching item. kind: "${TASK_KIND.work}" (default) or "${TASK_KIND.watching}"; a watching item takes no block, and its note is its reaction. block: required with blocked, refused with in_progress or watching; the same {reason, hook} as ${TOOL.update}, and a dependency hook may name an earlier item of this call as {kind: "dependency", item: <its index>}. procedure: a procedure ID (pr_…) available to the Project, or a temporary {name, stages} used by this task only; on an in_progress task its first stage opens at once (each step needs a session), on a blocked one it stays unopened until you start or attach a session on a first-stage step. The host records the owner's own words from this turn on every task by itself; there is no field for them.`,
  update: `Update one task's title, note or status, or move it to another Project (send only id, project_id and optionally expectedVersion: a move changes nothing else). Marking a task done or dropped closes it: the host first stops each attached session, detaches it and releases it to the user; the result lists each session's outcome (released, stopped, detached, failed), and you get a notice only for one that could not be stopped or released. Status rules are enforced by the host: in_progress is never set by hand (a running attached session makes a work task in_progress); while an attached session waits for the owner (a question, plan review or permission) the host holds an open task blocked and refuses every status change except done or dropped, and returns it to in_progress when the wait ends; a running attached session moves an open work task (blocked, awaiting_review) to in_progress, and while one runs only done or dropped can be set by hand; a done or dropped task has no attached sessions. The allowed manual moves: ${MANUAL_TABLE_TEXT} (done or dropped are allowed at any time and stop, release and detach every attached session; any other move out of in_progress only when none of its attached sessions is running or in an unknown state; for rework on awaiting_review, prompt its attached session: once it runs, the task is in_progress again). An allowed change applies at once. A watching task is watching or dropped (its sessions never change its status); only its own task session arms or re-arms it (${TOOL.watchOwn}), so status watching with a watch payload is refused task-not-owned. Submit a review with status awaiting_review and a review payload. Only the owner can approve a pending review. While a task's procedure runs, its status follows its steps: only dropped may be set (else PROCEDURE_INCOMPLETE); its final review (awaiting_review) waits for the last stage, even before the procedure opens; change its steps with taskboard_attach and taskboard_step. A procedure task is never set done by hand. procedure sets, replaces or removes (null) the procedure of a task that never had a session. A refusal returns code, allowed statuses and a hint.`,
  id: 'The task id (t_…).',
  append: 'Append one supplementary requirement to an open task card without replacing its original brief (goal, criteria, background), the owner\'s words or its note. Additions keep commit order and each gets a stable id. A task with its own session receives only the not-yet-delivered additions, in order, as its next input once its current turn is not running; main is not woken and already delivered additions are not resent. An ordinary note edit is not an addition.',
  text: 'The requirement addition to append (a nonblank string, exact text kept). It is listed after the original requirements and delivered only when committed here.',
  procedure: 'Optional, only on a task that never had a session: a procedure ID (pr_…) available to its Project, a temporary {name, stages}, or null to remove it (else PROCEDURE_STARTED; use taskboard_step revise).',
  title: `1–${LIMITS.titleChars.max} characters.`,
  note: 'Replaces the note (no length limit).',
  status: open + '.',
  expectedVersion: 'Optional: the task version you read; a changed task is refused stale.',
  watch: `Required with status watching, on a watching task only: {hookId, taskId?}. Arming is the watching task's own session's (${TOOL.watchOwn}), so a re-arm from here is refused task-not-owned.`,
  writeWatchHook: `Save a reusable watch-hook definition from a short instruction; a normal DSH subagent writes the structured definition and the host saves it. A task's own task session chooses, saves and arms its watch with ${TOOL.watchOwn}; main cannot arm or re-arm a watching task, so with taskId this call is refused task-not-owned before the subagent starts, and a watch payload on update is refused too. It creates no task: ${TOOL.add} creates a watching task with no hook, and its own task session arms it to monitor the condition and check the external state itself. A watching task is watching or dropped: when its watch fires it stays watching, is shown Fired, and its own task session receives the notice and reacts; the task may carry sessions and a procedure (the reaction, opened when it fires). Work that must wait for the event blocks on it with a dependency hook, which resolves when it fires. Do not embed credentials or substitute an unsupported trigger.`,
  instruction: 'Describe the trigger and a short title. For an instant include an explicit UTC offset; for a recurring date include an IANA zone and explicit date rule. Ask the owner for missing details.',
  watchTaskId: `Optional: a watching task (t_…) to arm with the new hook; refused task-not-owned, since only that task's own session arms it (${TOOL.watchOwn}).`,
  sourceTaskId: 'With taskId, for a taskDone hook only: the task whose done fires it.',
  review: 'Required with status awaiting_review: {whatToReview, howToVerify}. Say what the owner is accepting and give the steps or evidence they can use to verify it.',
  block: 'Required with status blocked: {reason, hook}. Give exactly one hook: {kind: "time", at: future timestamp (ISO with time zone or epoch milliseconds)}, {kind: "dependency", taskId: unfinished task}, or {kind: "userFeedback", question: {question, header?, options?: [{label, description?}], multi_select?}}. A resolved hook unlocks the task without changing its status.',
  memo: `Your memo pad: without id, add a memo (text); with id and text, replace it; with id and delete: true, delete it. Text 1–${LIMITS.memoChars.max} characters.`,
  memoId: 'The memo id (m_…); omit to add a memo.',
  memoText: 'The memo text.',
  memoDelete: 'true: delete the memo with this id.',
  attach: 'Attach a managed session to a task. ' + TASK_START_TEXT.rule + ' The host verifies the session is one you manage on that DSH. Attaching never changes the status by itself; a running session makes a work task in_progress (a watching task stays watching). A done or dropped task takes no session (TASK_CLOSED). While an attached session runs, the task is in_progress; while one waits for the owner, the task is blocked and returns to in_progress when the wait ends. A task with its own task session routes that work session’s requests and returns to the task session, not you; a task without one tells you. A session already attached to a different task is refused (SESSION_ALREADY_BOUND). Use a dependency block for dependent tasks instead. Attaching never starts, stops or messages the session. On a task with an unfinished procedure, give the stepId of a current step with no session; an unopened procedure opens its first stage for it.',
  sessionId: 'The managed session id on that DSH (as sessions_list shows it).',
  target: 'Optional: the DSH target id or name; may be omitted when exactly one DSH is connected.',
  taskId: 'The task id (t_…).',
  stepId: 'The procedure step id (ps_…). Attach: required while the task\'s procedure is incomplete (an in_progress or blocked step of its current stage with no session yet, or a first-stage step of an unopened procedure: STEP_REQUIRED, STEP_NOT_OPEN, STEP_ALREADY_STAFFED); omit otherwise.',
  procedureTool: `Your procedure library: reusable ordered stages, each of 1–${PROCEDURE.steps.max} parallel steps {name, instruction?, review?, autoJudge?} (1–${PROCEDURE.stages.max} stages, step name 1–${PROCEDURE.stepNameChars.max} characters, instruction up to ${PROCEDURE.instructionChars.max}; review: true ends the step in the owner's review; autoJudge, up to ${PROCEDURE.autoJudgeChars.max}: the owner's auto-judge instructions, by which the Auto-update model may end or redo the step when its session returns). action "list" {project?} answers the procedures a task in that Project may use (its own, its ancestors', the global ones; without project, all); "create" {name, project_id?, stages} (no project_id: global; names are unique per scope, PROCEDURE_NAME_TAKEN); "update" {id, expectedVersion, name?, stages?} replaces the whole stages; "delete" {id}. Tasks keep their own copies: editing or deleting a procedure changes no task. At most ${PROCEDURE.perBoard} procedures.`,
  procedureAction: 'list | create | update | delete.',
  procedureName: `The procedure name: 1–${LIMITS.titleChars.max} characters, no "/".`,
  procedureScope: 'Create only: the owning Project ID (p_…); omit for a global procedure.',
  procedureId: 'The procedure id (pr_…).',
  procedureProject: 'List only: a Project ID or exact path; omit for every procedure.',
  stages: 'A JSON array of stages [{steps: [{name, instruction?, review?, autoJudge?}]}].',
  stepTool: `Push a task's procedure forward. Each step of the current stage is handled like a task with its own status (in_progress, blocked, awaiting_review, done), and a work task's status follows them: blocked > awaiting_review > in_progress. A step with no session needs one (it wakes you). Once every step of the stage is done or skipped, the next stage's steps are created as in_progress. action "done" {stepId}: a step is finished; its session is stopped, released and detached. A step without the owner's review is done at once; a review step's done needs review {whatToReview, howToVerify} and its session idle, then waits for the owner as awaiting_review (its session stays attached). Done of the last step may carry the task's final review, which moves the task to awaiting_review; without it you are woken to file it. "skip" {stepId}: an unfinished step is skipped (its sessions end). "redo" {stepId, note?}: a step of the current or an earlier stage is in_progress again, needing a new session, and one more run (an earlier one rewinds; later steps become pending; their sessions end); note (up to ${PROCEDURE.noteChars.max}) tells the next session what to fix. "block" {stepId, block}: the step becomes blocked with a hook, under the task rules for blocked. "revise" {stages}: replaces only the stages after the current one in this task's copy. Codes: NO_PROCEDURE, STEP_NOT_FOUND, STEP_NOT_OPEN, REVIEW_REQUIRED, REVIEW_SESSION_BUSY, PROCEDURE_COMPLETE, STATUS_TRANSITION_NOT_ALLOWED, stale.`,
  stepAction: 'done | skip | redo | block | revise.',
  stepReview: 'Optional with done: {whatToReview, howToVerify}. Required for a review step; on the last step, the task\'s review.',
  stepNote: `Optional with redo: why the step is redone, up to ${PROCEDURE.noteChars.max} characters; kept on the step for its next session.`,
  detach: 'Detach one session from one task (bindingId from taskboard_read). It never stops, releases or restarts the session, and never changes the task status.',
  bindingId: 'The binding id (b_…) from taskboard_read.',
  project_id: 'Move only: the destination Project ID (p_…), not a path.',
  projectTool: `Manage your board's Projects (folders of independent tasks; not DSH working directories). action "create" {name, parent_project_id?} makes one folder under an existing Project ID or at Home; "rename" {id, name} changes only its name; "list" answers every Project with its ID, path and task counts; "delete" {id} previews what a deletion would do, with no effect, and returns confirm_token; "delete" {id, confirm_token} then drops every task in it and below (stopping and releasing their sessions like a drop), keeps them in ${PROJECT.defaultName} and removes the Projects. ${PROJECT.defaultName} cannot be deleted. Use IDs for durable references: a path changes when a folder is renamed.`,
  action: 'create | rename | list | delete.',
  name: `The folder name: 1–${LIMITS.titleChars.max} characters, no "/", unique among its siblings.`,
  parentProjectId: 'Optional for create: the parent Project ID; omit for Home.',
  projectId: 'The Project ID (p_…) to rename or delete.',
  confirmToken: 'Delete only: the confirm_token of the preview you reviewed; a changed Project needs a fresh preview.',
})

// defineTool refuses schema violations with its own ToolArgsError, so every field is a free JSON
// node and the board rules check it, answering this tool's typed refusal.
const FIELD = (description) => ({ type: 'json', description })
/** `{field: description}` → the parameters of a board tool, each field a free JSON node. */
export const fieldsOf = (descriptions) => Object.fromEntries(Object.entries(descriptions).map(([name, description]) => [name, FIELD(description)]))
const JSON_OUTPUT = Object.freeze({ type: 'json' })
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]

/** Some models JSON-encode every value (2026-11-29): a string is decoded only into the kind its field takes. */
const isBoolean = (value) => typeof value === 'boolean'
const DECODES = Object.freeze({
  tasks: Array.isArray, taskIds: Array.isArray, block: isRecord, review: isRecord, watch: isRecord, hook: isRecord, stages: Array.isArray,
  procedure: (value) => isRecord(value) || value === null,
  expectedVersion: Number.isInteger,
  delete: isBoolean,
})
function decoded(name, value) {
  const wanted = DECODES[name]
  if (wanted === undefined || typeof value !== 'string') return value
  try { const parsed = JSON.parse(value); return wanted(parsed) ? parsed : value } catch { return value }
}
function decodedArgs(args) {
  if (!isRecord(args)) return args
  const out = Object.fromEntries(Object.entries(args).map(([name, value]) => [name, decoded(name, value)]))
  if (Array.isArray(out.tasks)) out.tasks = out.tasks.map(decodedArgs)
  return out
}

/** One board tool: `execute` gets the decoded arguments, and any refusal it throws is answered as the returned value. */
export const boardTool = (name, description, parameters, execute) => defineTool({
  name, description, parameters, output: { schema: JSON_OUTPUT, render },
  execute: async (args, exec) => {
    try { return await execute(decodedArgs(args ?? {}), exec) } catch (error) { return refusalValue(error) }
  },
})

/** The host-stable identity of one model tool call (S04a): its own call id, never the shared root call id. */
const hostRequestId = (exec) => {
  const id = exec?.callId ?? exec?.rootCallId
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** `ownerWords(exec)`: the host's snapshot of the owner's words for this call's turn (owner-words.js). */
export function createTools({ service, isManager, notManager, writeWatchHook, ownerWords }) {
  // The caller is checked before the work starts, so a refused call reaches no close, session query or write.
  const tool = (name, description, parameters, execute) => boardTool(name, description, parameters, (args, exec) => (isManager(exec) ? execute(args, exec) : notManager))
  const fields = (names) => fieldsOf(Object.fromEntries(names.map((name) => [name, TEXT[name]])))
  return [
    tool(TOOL.read, TEXT.read, fields(['taskIds', 'project']), async (args) => service.read(args)),
    // Snapshot taken before the board write and passed apart from the decoded arguments, whose item keys stay
    // whitelisted (board.js FIELD.addItem): no argument, even inside an encoded tasks string, can supply the words.
    tool(TOOL.add, TEXT.add, { project: FIELD(TEXT.addProject), tasks: FIELD(TEXT.tasks) }, async (args, exec) => service.add(args, await ownerWords(exec), { requestId: hostRequestId(exec) })),
    tool(TOOL.update, TEXT.update, fields(['id', 'title', 'note', 'status', 'expectedVersion', 'block', 'review', 'watch', 'project_id', 'procedure']), service.update),
    tool(TOOL.append, TEXT.append, fields(['id', 'text', 'expectedVersion']), service.append),
    tool(TOOL.project, TEXT.projectTool, {
      action: FIELD(TEXT.action), name: FIELD(TEXT.name), parent_project_id: FIELD(TEXT.parentProjectId),
      id: FIELD(TEXT.projectId), confirm_token: FIELD(TEXT.confirmToken),
    }, async (args) => service.project(args)),
    ...(writeWatchHook ? [tool(TOOL.writeWatchHook, TEXT.writeWatchHook, {
      instruction: FIELD(TEXT.instruction), taskId: FIELD(TEXT.watchTaskId), sourceTaskId: FIELD(TEXT.sourceTaskId),
    }, writeWatchHook)] : []),
    tool(TOOL.memo, TEXT.memo, { id: FIELD(TEXT.memoId), text: FIELD(TEXT.memoText), delete: FIELD(TEXT.memoDelete) }, service.memo),
    tool(TOOL.attach, TEXT.attach, fields(['taskId', 'sessionId', 'target', 'expectedVersion', 'stepId']), service.attach),
    tool(TOOL.detach, TEXT.detach, fields(['taskId', 'bindingId']), service.detach),
    tool(TOOL.procedure, TEXT.procedureTool, {
      action: FIELD(TEXT.procedureAction), name: FIELD(TEXT.procedureName), project_id: FIELD(TEXT.procedureScope), project: FIELD(TEXT.procedureProject),
      id: FIELD(TEXT.procedureId), expectedVersion: FIELD(TEXT.expectedVersion), stages: FIELD(TEXT.stages),
    }, async (args) => service.procedure(args)),
    tool(TOOL.step, TEXT.stepTool, {
      taskId: FIELD(TEXT.taskId), stepId: FIELD(TEXT.stepId), action: FIELD(TEXT.stepAction), expectedVersion: FIELD(TEXT.expectedVersion),
      review: FIELD(TEXT.stepReview), stages: FIELD(TEXT.stages), block: FIELD(TEXT.block), note: FIELD(TEXT.stepNote),
    }, service.step),
  ]
}
