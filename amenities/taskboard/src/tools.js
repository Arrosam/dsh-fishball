/**
 * Fishball's main coordinator tools (contract §3, PS1 design §3.2): the all-Project read-only index,
 * Project create/start, the guarded project-message tool and main's memo pad. Main's Default-Project
 * manager entries (add/update/append/attach/detach/procedure/step) are mounted from project-entries.js
 * beside these. A refusal is the returned value, never a throw. `boardTool` and `fieldsOf` are shared
 * with the task and Project role entries, so every role decodes and answers alike.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { TOOL } from './constants/host.js'
import { LIMITS } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { CODE } from './constants/transitions.js'
import { isRecord, nonblank, refusal, refusalValue } from './input.js'
import { loggedCallOf } from './owner-words.js'
import { PROJECT_MESSAGE_TOOL, RECLAIM_TEXT } from './project-tools.js'

const TEXT = Object.freeze({
  read: `Read the read-only all-Project index of your task board: every task as id, title, status and project_id (with leadFailure when its own session stopped or did not start); Projects with their goals (shortened), paths, icons, Project session ids/status/running state and task counts; your memos; the procedures; connected DSH targets; and unassigned managed sessions. For a task’s details, pass its id in taskIds: brief, note, version, attached sessions, wake state, allowed status changes, latest report and recent activity. Pass project (an ID or exact path) for the index of the tasks directly in that Project, with its counts. A closed task record keeps its brief, note, latest report, activity and approved review, never the task session transcript. Answer questions about completed or dropped work from this record alone; never unarchive, resume, reopen or message a task session to find out. Main cannot write tasks in a non-Default Project: use taskboard_project_message to steer that Project's Project session.`,
  taskIds: 'Optional: a JSON array of task ids (t_…) to read in full; omit for the index.',
  project: 'Optional: a Project ID (p_…) or exact path such as "Work/Fishball".',
  archived: 'Optional: true reads the archived Projects instead, with everything below them. They are left out otherwise; ask for them only when the owner does.',
  projectTool: `Manage Projects from main: action "create" {name, parent_project_id?, icon?, goal, criteria, background} creates one Project with a reserved Project session and one immutable brief, starts its Project session and returns its path and session. ${PROJECT.whenRule} When the owner asks for a Project, create it unless one already fits. ${PROJECT.newRule} Do not message its session the same request, unless the owner wants it done again; then say so plainly. Only main creates Projects, so create every level the owner asked for yourself: the outer Project first, then pass its ID as parent_project_id. Main replies to the owner with the Project/path and tells them to open its Project session from the Project page or Home. Before "create", read the board (${TOOL.read}): use a Project that already has the same or a clearly matching purpose, under any parent; create another only when the owner clearly wants a separate one. action "start" {id, icon?, goal?, criteria?, background?} retries an existing Project's reserved handoff, or migrates a legacy non-Default Project by supplying a complete brief (never silently minting a session). ${PROJECT.defaultName} has no separate Project session and refuses create/start. action "archive" {id}: ${RECLAIM_TEXT} Listing Projects is part of ${TOOL.read}; rename, icon, unarchive and delete are owner routes on the Project page/UI, not main tools.`,
  action: 'create | start | archive.',
  name: `The Project name: 1–${LIMITS.titleChars.max} characters, no "/" and no invisible or text-direction characters, unique among its siblings.`,
  parentProjectId: 'Optional for create: the parent Project ID; omit for Home. ' + PROJECT.depthHint,
  icon: `Optional: one of the built-in Project icons (${PROJECT.icons.join(', ')}); default ${PROJECT.defaultIcon}.`,
  goal: 'Required for create (and for migrating a legacy Project with start): what the Project is for — goal.',
  criteria: 'Required for create (and legacy start): checkable acceptance criteria.',
  background: 'Required for create (and legacy start): relevant context for the Project manager.',
  projectId: 'The existing Project ID (p_…) for start or archive.',
  memo: `Your memo pad (main-only; no Project session has memos): without id, add a memo (text); with id and text, replace it; with id and delete: true, delete it. Text 1–${LIMITS.memoChars.max} characters.`,
  memoId: 'The memo id (m_…); omit to add a memo.',
  memoText: 'The memo text.',
  memoDelete: 'true: delete the memo with this id.',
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
  tasks: Array.isArray, taskIds: Array.isArray, block: isRecord, review: isRecord, ownerQuestion: isRecord, watch: isRecord, hook: isRecord, stages: Array.isArray,
  procedure: (value) => isRecord(value) || value === null,
  expectedVersion: Number.isInteger,
  delete: isBoolean, archived: isBoolean,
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
 * One board tool: `execute` gets the decoded arguments, and any refusal it throws is answered as the returned value.
 * `presentationMeta(args, value)`: fields for the owner's page alone, kept beside the result.
 */
export const boardTool = (name, description, parameters, execute, presentationMeta) => defineTool({
  name, description, parameters, output: { schema: JSON_OUTPUT, render, ...(presentationMeta === undefined ? {} : { presentationMeta }) },
  execute: async (args, exec) => {
    try { return await execute(decodedArgs(args ?? {}), exec) } catch (error) { return refusalValue(error) }
  },
})

/**
 * A read without taskIds as an index (the owner, 2026-12-25): DSH cuts the middle out of a long tool result, so whole cards
 * hid most of a large board from the model. A card's details come by its id.
 */
export const boardIndex = (args, board) => (args?.taskIds !== undefined ? board : {
  ...board, tasks: board.tasks.map(({ id, title, status, project_id, leadFailure }) => ({ id, title, status, project_id, ...(leadFailure ? { leadFailure } : {}) })),
})

/**
 * The host-stable identity of one model tool call (S04a): its own call id, never the shared root call id, at its place in its
 * Session's log. The id alone is the model server's, and some servers give the same ones again in every turn. A call DSH
 * logged nothing for (outside a model step) has its id alone.
 */
export async function hostRequestId(exec) {
  const id = exec?.callId ?? exec?.rootCallId
  if (!nonblank(id)) return undefined
  const call = await loggedCallOf(exec)
  return call === undefined ? id : JSON.stringify([exec.agent.session.id, call.seq, id])
}

/** Project lifecycle actions removed from main's tool (owner routes own them); an explicit refusal names the boundary. */
const REMOVED_PROJECT_ACTIONS = Object.freeze([PROJECT.action.rename, PROJECT.action.list, PROJECT.action.delete])

/**
 * `ownerWords(exec)`: the host's snapshot of the owner's words for this call's turn (owner-words.js). `caller`: this
 * setup's trusted `{scope, sessionId}`, which the service requires to be main's for a Project create.
 */
export function createTools({ service, isManager, notManager, ownerWords, caller }) {
  // The caller is checked before the work starts, so a refused call reaches no close, session query or write.
  const tool = (name, description, parameters, execute) => boardTool(name, description, parameters, (args, exec) => (isManager(exec) ? execute(args, exec) : notManager))
  const fields = (names) => fieldsOf(Object.fromEntries(names.map((name) => [name, TEXT[name]])))
  return [
    tool(TOOL.read, TEXT.read, fields(['taskIds', 'project', 'archived']), async (args) => boardIndex(args, service.read(args))),
    tool(TOOL.project, TEXT.projectTool, {
      action: FIELD(TEXT.action), name: FIELD(TEXT.name), parent_project_id: FIELD(TEXT.parentProjectId), icon: FIELD(TEXT.icon),
      goal: FIELD(TEXT.goal), criteria: FIELD(TEXT.criteria), background: FIELD(TEXT.background), id: FIELD(TEXT.projectId),
    }, async (args, exec) => {
      if (isRecord(args) && REMOVED_PROJECT_ACTIONS.includes(args.action)) throw refusal(CODE.projectNotAllowed, 'action')
      return service.project(args, { ...caller, ownerWords: await ownerWords(exec), requestId: await hostRequestId(exec), byMain: true })
    }),
    tool(PROJECT_MESSAGE_TOOL.name, PROJECT_MESSAGE_TOOL.description, fieldsOf(PROJECT_MESSAGE_TOOL.fields), async (args, exec) => service.projectMessage(args, { messageId: await hostRequestId(exec) })),
    tool(TOOL.memo, TEXT.memo, { id: FIELD(TEXT.memoId), text: FIELD(TEXT.memoText), delete: FIELD(TEXT.memoDelete) }, service.memo),
  ]
}