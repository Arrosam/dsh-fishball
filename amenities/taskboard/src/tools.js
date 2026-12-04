/**
 * Fishball's board tools (contract §3), registered only in the manager's scope through core's
 * `manager.registerSetup`, so no other session has them. A refusal is the returned value; the tools
 * never throw. Every write goes through the shared service (service.js), so the tools, the owner's
 * routes and the scheduler enforce one rule set. Tasks are flat and live in Projects (folders).
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { LIMITS, MANUAL_TABLE_TEXT, PROJECT, STATUS, STATUSES, TOOL } from './constants.js'
import { isRecord, refusalValue } from './board.js'

const open = STATUSES.filter((status) => status !== STATUS.inProgress).join(' | ')
const TEXT = Object.freeze({
  read: 'Read your task board: flat tasks, each with its project_id and project_path, status, note, attached sessions (and whether each is running, waiting for the owner, idle or unknown), wake state, allowed status changes and recent activity; the Projects with their direct and subtree task counts; your memos; the connected DSH targets; and the managed sessions attached to no task (unassigned). Pass taskIds to read only those tasks (use it alone for a quoted id); pass project (an ID or exact path) to read only the tasks directly in that Project, with its counts.',
  taskIds: 'Optional: a JSON array of task ids (t_…) to read; omit for the whole board.',
  project: 'Optional: a Project ID (p_…) or exact path such as "Work/Fishball".',
  add: `Add tasks to one Project of your board. Create a Project for a group of independent tasks. List Projects to find an ID or exact path; omit project to add to ${PROJECT.defaultName}. Use a dependency hook when work must wait. New tasks are always todo. One invalid item refuses the whole call.`,
  addProject: `Optional: the Project ID (p_…) or exact path ("Work/Fishball") for every task in this call; omit for ${PROJECT.defaultName}. A path that does not exist is refused with near matches and is never created.`,
  tasks: `A JSON array of 1 or more items {title, note?}: title 1–${LIMITS.titleChars.max} characters, note up to ${LIMITS.noteChars.max}.`,
  update: `Update one task's title, note or status, or move it to another Project (send only id, project_id and optionally expectedVersion: a move changes nothing else). Marking a task done or dropped closes it: the host first stops each attached session, detaches it and releases it to the user (a session that also serves another open task is only detached); the result lists each session's outcome (released, stopped, detached, failed), and you get a notice only for one that could not be stopped or released. Status rules are enforced by the host: in_progress is never set by hand (attach a session to a todo task, or a running attached session makes it in_progress); while an attached session waits for the owner (a question, plan review or permission) the host holds an open task blocked and refuses every status change except done or dropped, and returns it to in_progress when the wait ends; a running attached session moves an open task (todo, blocked, awaiting_review) to in_progress, and while one runs only done or dropped can be set by hand; a done or dropped task has no attached sessions. The allowed manual moves: ${MANUAL_TABLE_TEXT} (done or dropped are allowed at any time and stop, release and detach every attached session, except one that also serves another open task, which is only detached; any other move out of in_progress only when none of its attached sessions is running or in an unknown state; for rework on awaiting_review, prompt its attached session: once it runs, the task is in_progress again). An allowed change applies at once. Arm or replace a saved hook with status watching and a watch payload. Submit a review with status awaiting_review and a review payload. Only the owner can approve a pending review. A refusal returns code, allowed statuses and a hint.`,
  id: 'The task id (t_…).',
  title: `1–${LIMITS.titleChars.max} characters.`,
  note: `Up to ${LIMITS.noteChars.max} characters; replaces the note.`,
  status: open + '.',
  expectedVersion: 'Optional: the task version you read; a changed task is refused stale.',
  watch: 'Required with status watching: {hookId, taskId?}. Use a saved hook from taskboard_read. taskId names the source task for a taskDone hook only. Save or re-arm only when any attached workers are verified idle.',
  writeWatchHook: 'Delegate a reusable Task Board watch definition to a normal DSH subagent and save valid structured output. This does not arm a task. Supports timers, an explicit future instant, another task being marked done, or sandboxed read-only checks of explicitly available sources. Do not embed credentials or substitute an unsupported trigger.',
  instruction: 'Describe the trigger and a short title. For an instant include an explicit UTC offset; for a recurring date include an IANA zone and explicit date rule. Ask the owner for missing details.',
  review: 'Required with status awaiting_review: {whatToReview, howToVerify}. Say what the owner is accepting and give the steps or evidence they can use to verify it.',
  block: 'Required with status blocked: {reason, hook}. Give exactly one hook: {kind: "time", at: future timestamp (ISO with time zone or epoch milliseconds)}, {kind: "dependency", taskId: unfinished task}, or {kind: "userFeedback", question: {question, header?, options?: [{label, description?}], multi_select?}}. A resolved hook unlocks the task without changing its status.',
  memo: `Your memo pad: without id, add a memo (text); with id and text, replace it; with id and delete: true, delete it. Text 1–${LIMITS.memoChars.max} characters.`,
  memoId: 'The memo id (m_…); omit to add a memo.',
  memoText: 'The memo text.',
  memoDelete: 'true: delete the memo with this id.',
  attach: 'Attach a managed session to a task. The host verifies the session is one you manage on that DSH. Attaching to a todo task moves it to in_progress at once. A done or dropped task takes no session (TASK_CLOSED). While an attached session runs, the task is in_progress; while one waits for the owner, the task is blocked (its question reaches you as usual, not as a wake) and returns to in_progress when the wait ends; when all are stopped, the task wakes you. A session already attached to a different task is refused (SESSION_ALREADY_BOUND). Use a dependency block for dependent tasks instead. Attaching never starts, stops or messages the session.',
  sessionId: 'The managed session id on that DSH (as sessions_list shows it).',
  target: 'Optional: the DSH target id or name; may be omitted when exactly one DSH is connected.',
  taskId: 'The task id (t_…).',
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
const JSON_OUTPUT = Object.freeze({ type: 'json' })
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]

/**
 * A value as the model meant it. Some models send every value JSON-encoded as a string (the lab
 * model agnes-2.5-flash, 2026-11-29: `tasks: "[…]"`, `expectedVersion: "3"`). A string is decoded only
 * when it encodes a value of the kind the field takes; text fields stay text.
 */
const isBoolean = (value) => typeof value === 'boolean'
const DECODES = Object.freeze({
  tasks: Array.isArray, taskIds: Array.isArray, block: isRecord, review: isRecord, watch: isRecord,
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

/**
 * @param service - the shared board operations (service.js).
 * @param isManager - `(exec) => boolean`: the caller is the live manager agent this setup was made for.
 */
export function createTools({ service, isManager, notManager, writeWatchHook }) {
  const guarded = (work) => async (args, exec) => {
    if (!isManager(exec)) return notManager
    try { return await work(decodedArgs(args ?? {}), exec) } catch (error) { return refusalValue(error) }
  }
  const tool = (name, description, parameters, execute) => defineTool({ name, description, parameters, output: { schema: JSON_OUTPUT, render }, execute: guarded(execute) })
  const fields = (names) => Object.fromEntries(names.map((name) => [name, FIELD(TEXT[name])]))
  return [
    tool(TOOL.read, TEXT.read, fields(['taskIds', 'project']), async (args) => service.read(args)),
    tool(TOOL.add, TEXT.add, { project: FIELD(TEXT.addProject), tasks: FIELD(TEXT.tasks) }, service.add),
    tool(TOOL.update, TEXT.update, fields(['id', 'title', 'note', 'status', 'expectedVersion', 'block', 'review', 'watch', 'project_id']), service.update),
    tool(TOOL.project, TEXT.projectTool, {
      action: FIELD(TEXT.action), name: FIELD(TEXT.name), parent_project_id: FIELD(TEXT.parentProjectId),
      id: FIELD(TEXT.projectId), confirm_token: FIELD(TEXT.confirmToken),
    }, async (args) => service.project(args)),
    ...(writeWatchHook ? [tool(TOOL.writeWatchHook, TEXT.writeWatchHook, fields(['instruction']), writeWatchHook)] : []),
    tool(TOOL.memo, TEXT.memo, { id: FIELD(TEXT.memoId), text: FIELD(TEXT.memoText), delete: FIELD(TEXT.memoDelete) }, service.memo),
    tool(TOOL.attach, TEXT.attach, fields(['taskId', 'sessionId', 'target', 'expectedVersion']), service.attach),
    tool(TOOL.detach, TEXT.detach, fields(['taskId', 'bindingId']), service.detach),
  ]
}
