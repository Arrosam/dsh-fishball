/**
 * Fishball's board tools (contract §3), registered only in the manager's scope through core's
 * `manager.registerSetup`, so no other session has them. A refusal is the returned value; the tools
 * never throw. Every write goes through the shared service (service.js), so the tools, the owner's
 * routes and the scheduler enforce one rule set.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { LIMITS, MANUAL_TABLE_TEXT, STATUS, STATUSES, TOOL } from './constants.js'
import { isRecord, refusalValue } from './board.js'

const open = STATUSES.filter((status) => status !== STATUS.inProgress).join(' | ')
const TEXT = Object.freeze({
  read: 'Read task status, blockers, review, watch and reminder state, activity, attached sessions and unassigned managed sessions, plus memos.',
  taskIds: 'Optional: a JSON array of task ids (t_…) to read; omit for the whole board.',
  add: `Add tasks to your board. To break a goal into parts, pass its id as parentId and the parts as tasks; each item may hold its own subtasks (at most ${LIMITS.depth} levels). New tasks are always todo. One invalid item refuses the whole call.`,
  tasks: `A JSON array of 1 or more items {title, note?, progress?, subtasks?}: title 1–${LIMITS.titleChars.max} characters, note up to ${LIMITS.noteChars.max}, progress a whole number ${LIMITS.progress.min}–${LIMITS.progress.max}.`,
  parentId: 'Optional: the id of an existing task to add these under; omit for the top level.',
  update: 'Update task title, note, status or progress. in_progress is host-derived. Supply block, review or watch together with blocked, awaiting_review or watching. Do not set done to bypass an owner review. Close detaches each binding and reports cleanup.',
  block: 'For blocked: {reason,hook:{kind:"time",at}|{kind:"dependency",taskId}|{kind:"userFeedback"}}. Use a qualified ISO timestamp or epoch milliseconds for at.',
  review: 'For awaiting_review: {whatToReview,resultSummary}, both required.',
  watch: 'For watching: an armed hook ID.',
  selectors: 'Optional list: tree-settled or descendant-settled.',
  id: 'The task id (t_…).',
  title: `1–${LIMITS.titleChars.max} characters.`,
  note: `Up to ${LIMITS.noteChars.max} characters; replaces the note.`,
  status: open + '.',
  progress: `A whole number ${LIMITS.progress.min}–${LIMITS.progress.max} (percent).`,
  expectedVersion: 'Optional: the task version you read; a changed task is refused stale.',
  memo: `Your memo pad: without id, add a memo (text); with id and text, replace it; with id and delete: true, delete it. Text 1–${LIMITS.memoChars.max} characters.`,
  memoId: 'The memo id (m_…); omit to add a memo.',
  memoText: 'The memo text.',
  memoDelete: 'true: delete the memo with this id.',
  attach: 'Attach one managed session to exactly one task. Use a dependency blocker, not another attachment, to relate two tasks. Attaching an idle session to Todo starts in_progress without prompting the session.',
  sessionId: 'The managed session id on that DSH (as sessions_list shows it).',
  target: 'Optional: the DSH target id or name; may be omitted when exactly one DSH is connected.',
  taskId: 'The task id (t_…).',
  detach: 'Detach one session from one task (bindingId from taskboard_read). It never stops, releases or restarts the session, and never changes the task status.',
  bindingId: 'The binding id (b_…) from taskboard_read.',
  reminder: 'Set or cancel a task-scoped active reminder. Actions: upsert or cancel. Timing uses the same selectors as schedule_create, with an explicit offset for at.',
  action: 'upsert or cancel.',
  label: 'Reminder label.',
  timing: 'One timing selector, e.g. {every_seconds:3600} or {at:"2026-12-31T09:00:00Z"}.',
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
  progress: Number.isInteger, expectedVersion: Number.isInteger, timing: isRecord,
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
    tool(TOOL.update, TEXT.update, fields(['id', 'title', 'note', 'status', 'progress', 'expectedVersion', 'block', 'review', 'watch']), service.update),
    tool(TOOL.memo, TEXT.memo, { id: FIELD(TEXT.memoId), text: FIELD(TEXT.memoText), delete: FIELD(TEXT.memoDelete) }, service.memo),
    tool(TOOL.attach, TEXT.attach, fields(['taskId', 'sessionId', 'target', 'expectedVersion']), service.attach),
    tool(TOOL.detach, TEXT.detach, fields(['taskId', 'bindingId']), service.detach),
    tool(TOOL.watchGrant, 'Delegate an arm grant. Pass grantId to the bound worker for fishball_watch_arm, then park the task with the returned arm ID.', fields(['taskId', 'bindingId', 'selectors']), service.watchGrant),
    tool(TOOL.watchCancel, 'Cancel one armed hook on the named task.', fields(['taskId', 'watch']), service.cancelWatch),
    tool(TOOL.reminder, TEXT.reminder, fields(['taskId', 'expectedVersion', 'id', 'action', 'label', 'timing']), service.activeReminder),
  ]
}