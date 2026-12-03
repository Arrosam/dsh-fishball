/**
 * Fishball's board tools (contract §3), registered only in the manager's scope through core's
 * `manager.registerSetup`, so no other session has them. A refusal is the returned value; the tools
 * never throw. Every write goes through the shared service (service.js), so the tools, the owner's
 * routes and the scheduler enforce one rule set.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { LIMITS, MANUAL_TABLE_TEXT, STATUS, STATUSES, TOOL } from './constants.js'
import { isRecord, refusalValue } from './board.js'
import { ROUTINE_ARGS } from './routine.js'

const open = STATUSES.filter((status) => status !== STATUS.inProgress).join(' | ')
const TEXT = Object.freeze({
  read: 'Read your task board: every task (a tree by parentId) with its status, progress, note, attached sessions (and whether each is running, waiting for the owner, idle or unknown), routine, wake state, allowed status changes and recent activity; your memos; the connected DSH targets; and the managed sessions attached to no task (unassigned). Pass taskIds to read only those tasks.',
  taskIds: 'Optional: a JSON array of task ids (t_…) to read; omit for the whole board.',
  add: `Add tasks to your board. To break a goal into parts, pass its id as parentId and the parts as tasks; each item may hold its own subtasks (at most ${LIMITS.depth} levels). New tasks are always todo. One invalid item refuses the whole call.`,
  tasks: `A JSON array of 1 or more items {title, note?, progress?, subtasks?}: title 1–${LIMITS.titleChars.max} characters, note up to ${LIMITS.noteChars.max}, progress a whole number ${LIMITS.progress.min}–${LIMITS.progress.max}.`,
  parentId: 'Optional: the id of an existing task to add these under; omit for the top level.',
  update: `Update one task's title, note, status or progress. Marking a task done or dropped closes it: the host first stops each attached session, detaches it and releases it to the user (a session that also serves another open task is only detached); the result lists each session's outcome (released, stopped, detached, failed), and you get a notice only for one that could not be stopped or released. Status rules are enforced by the host: in_progress is never set by hand (attach a session to a todo task, or a running attached session makes it in_progress); while an attached session waits for the owner (a question, plan review or permission) the host holds an open task blocked and refuses every status change except done or dropped, and returns it to in_progress when the wait ends; a running attached session moves an open task (todo, blocked, awaiting_review) to in_progress, and while one runs only done or dropped can be set by hand; a done or dropped task has no attached sessions. The allowed manual moves: ${MANUAL_TABLE_TEXT} (done or dropped are allowed at any time and stop, release and detach every attached session, except one that also serves another open task, which is only detached; any other move out of in_progress only when none of its attached sessions is running or in an unknown state; for rework on awaiting_review, prompt its attached session: once it runs, the task is in_progress again). An allowed change applies at once. Submit a review with status awaiting_review and a review payload. Only the owner can approve a pending review. A refusal returns code, allowed statuses and a hint.`,
  id: 'The task id (t_…).',
  title: `1–${LIMITS.titleChars.max} characters.`,
  note: `Up to ${LIMITS.noteChars.max} characters; replaces the note.`,
  status: open + '.',
  progress: `A whole number ${LIMITS.progress.min}–${LIMITS.progress.max} (percent).`,
  expectedVersion: 'Optional: the task version you read; a changed task is refused stale.',
  review: 'Required with status awaiting_review: {whatToReview, howToVerify}. Say what the owner is accepting and give the steps or evidence they can use to verify it.',
  block: 'Required with status blocked: {reason, hook}. Give exactly one hook: {kind: "time", at: future timestamp (ISO with time zone or epoch milliseconds)}, {kind: "dependency", taskId: unfinished task}, or {kind: "userFeedback"}. Use the reason as the question for user feedback.',
  memo: `Your memo pad: without id, add a memo (text); with id and text, replace it; with id and delete: true, delete it. Text 1–${LIMITS.memoChars.max} characters.`,
  memoId: 'The memo id (m_…); omit to add a memo.',
  memoText: 'The memo text.',
  memoDelete: 'true: delete the memo with this id.',
  attach: 'Attach a managed session to a task. The host verifies the session is one you manage on that DSH. Attaching to a todo task moves it to in_progress at once. A done or dropped task takes no session (TASK_CLOSED). While an attached session runs, the task is in_progress; while one waits for the owner, the task is blocked (its question reaches you as usual, not as a wake) and returns to in_progress when the wait ends; when all are stopped, the task wakes you. One session serves one piece of work, which may be recorded on more than one linked task. Attaching never starts, stops or messages the session.',
  sessionId: 'The managed session id on that DSH (as sessions_list shows it).',
  target: 'Optional: the DSH target id or name; may be omitted when exactly one DSH is connected.',
  taskId: 'The task id (t_…).',
  detach: 'Detach one session from one task (bindingId from taskboard_read). It never stops, releases or restarts the session, and never changes the task status.',
  bindingId: 'The binding id (b_…) from taskboard_read.',
  setRoutine: 'Set or clear a task\'s routine: how often it may wake you. maxWakesPerDay (per the owner\'s local day, resetting at local midnight) and/or minIntervalSeconds (since the last wake); both must hold when both are set. durationSeconds, or unlimited: true. When the routine expires an in_progress task becomes blocked (any other status is kept) and you get one notice; an expired task no longer wakes you. clear: true removes it; renew: true restarts the duration. Only an in_progress task wakes you: without a routine, an in_progress task with no running or waiting session wakes you after each of your turns. A todo task never wakes you, with or without a routine.',
  clear: 'true: remove the routine.',
  maxWakesPerDay: 'Optional: a whole number ≥ 1.',
  minIntervalSeconds: 'Optional: a whole number of seconds ≥ 1.',
  durationSeconds: 'A whole number of seconds ≥ 1; or pass unlimited: true instead.',
  unlimited: 'true: the routine never expires.',
  renew: 'true: restart the duration from now (a new period).',
})

// defineTool refuses schema violations with its own ToolArgsError, so every field is a free JSON
// node and the board rules check it, answering this tool's typed refusal.
const FIELD = (description) => ({ type: 'json', description })
const JSON_OUTPUT = Object.freeze({ type: 'json' })
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]

/**
 * A value as the model meant it. Some models send every value JSON-encoded as a string (the lab
 * model agnes-2.5-flash, 2026-11-29: `tasks: "[…]"`, `progress: "50"`). A string is decoded only
 * when it encodes a value of the kind the field takes; text fields stay text.
 */
const isBoolean = (value) => typeof value === 'boolean'
const DECODES = Object.freeze({
  tasks: Array.isArray, subtasks: Array.isArray, taskIds: Array.isArray, block: isRecord, review: isRecord,
  progress: Number.isInteger, expectedVersion: Number.isInteger, maxWakesPerDay: Number.isInteger,
  minIntervalSeconds: Number.isInteger, durationSeconds: Number.isInteger,
  delete: isBoolean, clear: isBoolean, unlimited: isBoolean, renew: isBoolean,
})
function decoded(name, value) {
  const wanted = DECODES[name]
  if (wanted === undefined || typeof value !== 'string') return value
  try { const parsed = JSON.parse(value); return wanted(parsed) ? parsed : value } catch { return value }
}
function decodedArgs(args) {
  if (!isRecord(args)) return args
  const out = Object.fromEntries(Object.entries(args).map(([name, value]) => [name, decoded(name, value)]))
  for (const list of ['tasks', 'subtasks']) if (Array.isArray(out[list])) out[list] = out[list].map(decodedArgs)
  return out
}

/**
 * @param service - the shared board operations (service.js).
 * @param isManager - `(exec) => boolean`: the caller is the live manager agent this setup was made for.
 */
export function createTools({ service, isManager, notManager }) {
  const guarded = (work) => async (args, exec) => {
    if (!isManager(exec)) return notManager
    try { return await work(decodedArgs(args ?? {})) } catch (error) { return refusalValue(error) }
  }
  const tool = (name, description, parameters, execute) => defineTool({ name, description, parameters, output: { schema: JSON_OUTPUT, render }, execute: guarded(execute) })
  const fields = (names) => Object.fromEntries(names.map((name) => [name, FIELD(TEXT[name])]))
  return [
    tool(TOOL.read, TEXT.read, fields(['taskIds']), async ({ taskIds }) => service.view({ taskIds })),
    tool(TOOL.add, TEXT.add, fields(['tasks', 'parentId']), service.add),
    tool(TOOL.update, TEXT.update, fields(['id', 'title', 'note', 'status', 'progress', 'expectedVersion', 'block', 'review']), service.update),
    tool(TOOL.memo, TEXT.memo, { id: FIELD(TEXT.memoId), text: FIELD(TEXT.memoText), delete: FIELD(TEXT.memoDelete) }, service.memo),
    tool(TOOL.attach, TEXT.attach, fields(['taskId', 'sessionId', 'target', 'expectedVersion']), service.attach),
    tool(TOOL.detach, TEXT.detach, fields(['taskId', 'bindingId']), service.detach),
    tool(TOOL.setRoutine, TEXT.setRoutine, fields(ROUTINE_ARGS), service.setRoutine),
  ]
}