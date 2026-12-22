/**
 * The own-Project manager tool surface shared by a Project session (trusted identity.projectId) and
 * main's Default-pinned entries (projectId p_default). Descriptions and fields only; the guard and
 * wiring live in project-entries.js, and the board rules in board.js/service.js/procedure-service.js.
 */
import { TASK_ACTION } from './constants/exchanges.js'
import { TASK_SESSIONS_SETTING } from './config.js'
import { TOOL } from './constants/host.js'
import { LIMITS } from './constants/persistence.js'
import { PROCEDURE } from './constants/procedures.js'
import { PROJECT, PROJECT_DRAWN } from './constants/projects.js'
import { INITIAL_STATUSES_BY_KIND, STATUS, TASK_KIND } from './constants/statuses.js'
import { TASK_START_TEXT } from './constants/transitions.js'

const open = [STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped].join(' | ')

/** The coordinator-message tool main mounts (never a Project session). */
export const PROJECT_MESSAGE_TOOL = Object.freeze({
  name: 'taskboard_project_message',
  description: `Send one coordinator message to a non-Default Project's Project session (Q4). The project may be a Project ID (p_…) or an exact path. The exact text is queued once on that Project's Project session lane and wakes/resumes it if idle (queued for its next turn when busy); main never talks to a task session directly and cannot write that Project's tasks. Refusals: ${PROJECT.defaultName} -> default-project; unknown Project -> project-not-found; no bound active Project session/legacy/starting/start-failed -> project-session-unavailable; archived Project session -> project-archived. The call commits no board change and bumps no revision. The message is coordinator input, never the owner's words.`,
  fields: Object.freeze({
    project: 'The target Project: its ID (p_…) or exact path ("Work/Fishball"). Non-Default only.',
    text: 'The coordinator message to deliver to that Project session (a nonblank string, exact text kept).',
  }),
})

/** Descriptions of the own-Project manager tools (same names in a Project session and main's Default surface). */
export const OWN_PROJECT_TEXT = Object.freeze({
  read: `Read your Project board. A Project session sees only its own Project: its direct tasks, a read-only subtree summary, the procedures available to it and connected targets; it never sees another Project's tasks, main-only memos or unassigned sessions. Pass taskIds to read only your own direct tasks; pass project with your own Project ID or exact path (any other Project is refused project-not-owned). A closed task record keeps its brief, note, latest report, activity and approved review, never the task session transcript.`,
  taskIds: 'Optional: a JSON array of task ids (t_…) that are direct tasks of your own Project; any other task is refused task-not-in-project.',
  project: 'Optional: your own Project ID (p_…) or exact path; any other Project is refused project-not-owned.',
  add: `Add work tasks and scheduled watching tasks to your own Project only (main: ${PROJECT.defaultName}; a Project session: its own Project). Omit project or set it to your own Project; any other Project is refused project-not-owned. Every task needs a status: ${STATUS.inProgress} for work that should start now, ${STATUS.blocked} with block {reason, hook} for work that waits, or ${STATUS.watching} for a watching task (kind "watching") with a complete schema:2 watch {schedule, waitFor, lookIn, replyCriteria, stop}. Work items require nonblank goal, acceptance criteria and background. Each new task gets its own task session briefed with its goal, acceptance criteria, background and the owner's words, except scheduled watching tasks (no task session, no brief and no procedure); a scheduled watch creates a Host schedule and never gets an automatic task session. One invalid item refuses the whole call.`,
  addProject: `Optional: the Project ID or exact path for every task in this call; omit for your own Project. Any Project other than your own is refused project-not-owned.`,
  tasks: `A JSON array of 1 or more items {title, goal, criteria, background, note?, status, kind?, block?, procedure?, watch?}: title 1–${LIMITS.titleChars.max} characters, note optional. Work items require nonblank goal, criteria, background. status: ${INITIAL_STATUSES_BY_KIND[TASK_KIND.work].join(' | ')} for work, ${INITIAL_STATUSES_BY_KIND[TASK_KIND.watching].join(' | ')} for a watching item. kind: "${TASK_KIND.work}" (default) or "${TASK_KIND.watching}". A watching item requires a complete schema:2 watch {schedule:{frequency:{everyMinutes}, window:{start,end}, timeZone}, waitFor, lookIn:{sources, guidance?}, replyCriteria, stop:{whenReplyReceived?, whenTaskClosed?, notAfter?:{date}}} and takes no procedure or block. block: required with blocked, refused otherwise; same shape as ${TOOL.update}. procedure: a procedure ID available to your Project, or a temporary {name, stages}. The host records the owner's own words from this turn by itself.`,
  update: `Update one direct task of your own Project, or move it out to another active Project (send only id, project_id and optionally expectedVersion). Foreign tasks are refused task-not-in-project before any change. Marking a task done or dropped closes it and stops/releases/detaches its attached sessions. A scheduled watching task's title, note, or complete schema:2 watch may be edited here: the Host schedule prompt/title (and timing only when cadence/window/timezone/stop date changes) is updated with the pinned revision first, and a failed Host edit leaves the committed board definition unchanged. A v2 watch payload on a legacy watching card is an explicit conversion. Status rules are enforced by the host: in_progress is host-driven; blocked needs a hook; awaiting_review needs a review; done/dropped are manager moves under the board rules. A move changes only project_id (the task session, brief, generation and bindings stay unchanged); the destination must be active/not deleting/unarchived (archived -> project-archived; legacy/starting/start-failed -> project-session-unavailable). You cannot approve a pending review or reopen a closed task; those stay owner routes.`,
  id: 'The task id (t_…) of a direct task of your own Project.',
  append: `Append one supplementary requirement to an open direct task of your own Project without replacing its brief, the owner's words or its note. Additions keep commit order and stable ids and are delivered to that task's own session only; a foreign task is refused task-not-in-project. Memos stay main-only.`,
  text: 'The requirement addition to append (a nonblank string, exact text kept).',
  procedure: `Optional, only on a task that never had a session: a procedure ID available to your Project, a temporary {name, stages}, or null to remove it (else PROCEDURE_STARTED; use ${TOOL.step} revise).`,
  title: `1–${LIMITS.titleChars.max} characters.`,
  note: 'Replaces the note (no length limit).',
  status: open + '.',
  expectedVersion: 'Optional: the task version you read; a changed task is refused stale.',
  watch: `On taskboard_add (kind watching): required complete schema:2 Watch {schema:2, schedule:{frequency:{everyMinutes}, window:{start,end}, timeZone}, waitFor, lookIn:{sources, guidance?}, replyCriteria, stop:{whenReplyReceived?, whenTaskClosed?, notAfter?:{date}}}. On a scheduled watching task taskboard_update: the same complete schema:2 definition to replace instruction/cadence/sources/stop. On a legacy watching card a schema:2 watch is an explicit conversion. A legacy arm {hookId, taskId?} is never accepted as a scheduled Watch and only a legacy bound task session may re-arm one.`,
  review: 'Required with status awaiting_review: {whatToReview, howToVerify}. Say what the owner is accepting and the steps or evidence to verify it.',
  block: 'Required with status blocked: {reason, hook}. Give exactly one hook: {kind: "time", at: future timestamp}, {kind: "dependency", taskId: unfinished task}, or {kind: "userFeedback", question: {question, header?, options?: [{label, description?}], multi_select?}}. A resolved hook unlocks the task without changing its status.',
  attach: `Hand an existing managed session over to a direct task of your own Project (recovery or transfer; normal staffing is the task session's). ${TASK_START_TEXT.rule} The host verifies the session is one you manage on that DSH; a foreign/missing task or worker is refused before any connector call. Attaching never changes status by itself; follow the task status rules and stepId rules. Foreign tasks are refused task-not-in-project.`,
  sessionId: 'The managed session id on that DSH (as the board shows it).',
  target: 'Optional: the DSH target id or name; may be omitted when exactly one DSH is connected.',
  taskId: 'The task id (t_…) of a direct task of your own Project.',
  stepId: `The procedure step id (ps_…). Attach: required while the task's procedure is incomplete (a current unstaffed working step, or a first-stage step of an unopened procedure: STEP_REQUIRED, STEP_NOT_OPEN, STEP_ALREADY_STAFFED); omit otherwise.`,
  procedureTool: `Your procedure library: reusable ordered stages, each of 1–${PROCEDURE.steps.max} parallel steps {name, instruction?, review?, autoJudge?}. action "list" {project?} lists procedures available to your own Project (its own, its ancestors', the global ones); a foreign project selector is refused project-not-owned. "create" {name, stages, project_id?} creates a procedure owned by your own Project only (project_id omitted or your own id; global/other refused project-not-owned). "update" {id, expectedVersion, name?, stages?} and "delete" {id} may change only your own Project's procedures; global/ancestor/other procedures are refused project-not-owned. Tasks keep their own copies. At most ${PROCEDURE.perBoard} procedures.`,
  procedureAction: 'list | create | update | delete.',
  procedureName: `The procedure name: 1–${LIMITS.titleChars.max} characters, no "/".`,
  procedureScope: 'Create only: your own Project ID (p_…), or omit to pin it to your own Project; any other scope is refused project-not-owned.',
  procedureId: 'The procedure id (pr_…).',
  procedureProject: 'List only: your own Project ID or exact path; omit to list the procedures available to your own Project.',
  stages: 'A JSON array of stages [{steps: [{name, instruction?, review?, autoJudge?}]}].',
  stepTool: `Push a direct own-Project task's procedure forward. Each step of the current stage has its own status and the task status follows them. action "done" {stepId}: finish a step (review step needs review {whatToReview, howToVerify} and idle workers). "skip" {stepId}, "redo" {stepId, note?}, "block" {stepId, block}, "revise" {stages} (only your own task's copy). Foreign tasks are refused task-not-in-project. Codes: NO_PROCEDURE, STEP_NOT_FOUND, STEP_NOT_OPEN, REVIEW_REQUIRED, REVIEW_SESSION_BUSY, PROCEDURE_COMPLETE, STATUS_TRANSITION_NOT_ALLOWED, stale.`,
  stepAction: 'done | skip | redo | block | revise.',
  stepReview: 'Optional with done: {whatToReview, howToVerify}. Required for a review step; on the last step, the task review.',
  stepNote: `Optional with redo: why the step is redone, up to ${PROCEDURE.noteChars.max} characters.`,
  taskTool: `Manage one open direct task of your own Project through its task session, the engineering lead of that task: it plans the implementation and starts, briefs, checks and releases the work sessions; you never do that for it. action "start" {taskId}: give the task its own task session, briefed from its card (do this before any engineering work; it changes nothing when the task already has one, and retries a failed start). "message" {taskId, text}: send it business clarifications, or ask for its plan, risks, a progress report or a reassessment; it sees your words as yours, not the owner's. "answer" {taskId, requestId, text}: answer a request it sent you, only within what the owner already decided. "escalate" {taskId, requestId, reason, ownerQuestion}: only the owner can decide it: the task is blocked on that one owner question and receives the owner's answer directly. "stop" {taskId}: emergency stop of its task session and every attached work session; bindings and open requests are kept. While the owner's own Stop of the task stands, message, answer, resume and ${TOOL.append} are refused TASK_STOPPED_BY_OWNER and nothing is queued; send them after the owner continues it. "resume" {taskId, text?}: lift your stop. To end a task use ${TOOL.update} (done or dropped). A foreign task is refused task-not-in-project; a task without a task session TASK_SESSION_UNAVAILABLE.`,
  taskAction: Object.values(TASK_ACTION).join(' | ') + '.',
  taskText: 'Required with message and answer, optional with resume: your exact words to the task session.',
  requestId: 'Required with answer and escalate: the id (ex_…) of the open request.',
  escalateReason: 'Required with escalate: why the task waits for the owner.',
  ownerQuestion: 'Required with escalate: one owner question {question, header?, options?: [{label, description?}], multi_select?}. Give the background, the effect of each option and your recommendation.',
  detach: 'Detach one session from one direct task of your own Project (bindingId from taskboard_read). It never stops, releases or restarts the session and never changes task status. Foreign tasks are refused task-not-in-project.',
  bindingId: 'The binding id (b_…) from taskboard_read.',
  project_id: 'Move only: the destination active Project ID (p_…) that is not archived; it may be Default Project. Not a path.',
})

/** The self-drawn icon tool (docs/project-icon.md): main sets Default Project's (its own identity), a Project session its own. */
export const SET_ICON_TEXT = Object.freeze({
  description: `Draw, replace or clear your own Project's icon (main: ${PROJECT.defaultName}, which is also your own identity icon in Fishball and in connected DSHs; a Project session: its own Project). Send one complete monochrome outline SVG: a single <svg> root with a square viewBox (side ${PROJECT_DRAWN.side.min}–${PROJECT_DRAWN.side.max}), at most ${PROJECT_DRAWN.maxShapes} flat path/circle/rect/line/polyline/polygon children and ${PROJECT_DRAWN.maxSegments} path segments and polyline/polygon points in total, at most ${PROJECT_DRAWN.maxBytes} bytes (and no attribute longer than ${PROJECT_DRAWN.maxValueChars} characters once its numbers are written out in full); fill/stroke only currentColor or none; no style, class, transform, script, event attributes, links, href, url(), data: or foreignObject. Each call replaces the previous drawing. Optional color picks the tile colour: ${PROJECT_DRAWN.colors.join(' | ')}; omitted, the existing colour stays (none on the first drawing). To go back to the built-in icon, send svg null without color: the drawing and its colour are removed (as picking a built-in icon on the Project page does). Refusals: invalid_svg, too_large, invalid_color, forbidden, write_failed, and the board's invalid-input for an argument other than svg and color; a refusal changes nothing.`,
  fields: Object.freeze({
    svg: 'The whole SVG text (a string), or null to remove the drawing and its colour.',
    color: `Optional: ${PROJECT_DRAWN.colors.join(' | ')}. Not with svg null.`,
  }),
})

/** The own-Project tools' copy while automatic task sessions are switched off. */
const TASK_SESSIONS_OFF_TEXT = Object.freeze({
  add: `Add work tasks and watching tasks to your own Project only (main: ${PROJECT.defaultName}; a Project session: its own Project). Omit project or set it to your own Project; any other Project is refused project-not-owned. Every task needs a status: ${STATUS.inProgress} for work that should start now, ${STATUS.blocked} with block {reason, hook} for work that waits, or ${STATUS.watching} for a watching task (kind "watching") with a complete schema:2 watch. Work items require nonblank goal, acceptance criteria and background. A new task is a board card without a task session; start one with ${TOOL.task} when its engineering work should begin. A scheduled watch never gets an automatic task session. One invalid item refuses the whole call.`,
  append: `Append one supplementary requirement to an open direct task of your own Project without replacing its brief, the owner's words or its note. Additions keep commit order and stable ids and stay on the card; a task session receives them there at once, and one started later is briefed from the card. A foreign task is refused task-not-in-project. Memos stay main-only.`,
  watch: `Required on taskboard_add for a watching task: a complete schema:2 Watch {schema:2, schedule:{frequency:{everyMinutes}, window:{start,end}, timeZone}, waitFor, lookIn:{sources, guidance?}, replyCriteria, stop}. It creates a Host schedule and never gets an automatic task session. On a scheduled watching task taskboard_update edits title/note/watch; on a legacy watching card a schema:2 watch is an explicit conversion. A legacy arm {hookId, taskId?} is only for a task that already has a bound task session and cannot be used on a new card.`,
})

/** The own-Project tool copy for the current taskSessions switch. */
export function ownProjectText(taskSessions = TASK_SESSIONS_SETTING.defaultValue) {
  return taskSessions === true ? OWN_PROJECT_TEXT : Object.freeze({ ...OWN_PROJECT_TEXT, ...TASK_SESSIONS_OFF_TEXT })
}

/**
 * A Project session's taskboard_project (owner, 2026-12-21): create only, under its own Project or Default Project,
 * through main's create path (reserved Session id, one immutable brief, the call id replays). Every other action stays
 * the owner's or main's (project-not-allowed).
 */
export const PROJECT_CREATE_TOOL = Object.freeze({
  description: `Create a child Project for a themed or long-running piece of work: action "create" {name, parent_project_id, icon?, goal, criteria, background}. parent_project_id is required and must be your own Project's ID or ${PROJECT.defaultId} (${PROJECT.defaultName}, the root); any other parent is refused project-not-owned and a missing one invalid-input. The brief (goal, criteria, background) must be complete; a refused call creates nothing. The new Project gets its own Project session briefed once, and repeating the same call creates no second Project or session. Then move your own direct tasks there with ${TOOL.update} {id, project_id}. Start, rename, archive, unarchive and delete are not available here (project-not-allowed).`,
  fields: Object.freeze({
    action: 'create (the only action here).',
    name: `The Project name: 1–${LIMITS.titleChars.max} characters, no "/", unique among its siblings.`,
    parent_project_id: `Required: your own Project ID (p_…) or ${PROJECT.defaultId}.`,
    icon: `Optional: one of the built-in Project icons (${PROJECT.icons.join(', ')}); default ${PROJECT.defaultIcon}.`,
    goal: 'Required: what the new Project is for.',
    criteria: 'Required: checkable acceptance criteria.',
    background: 'Required: relevant context for the new Project manager.',
  }),
})

/** Refusal-only tools a Project session may call (never mounted on main): they answer project-not-allowed. */
export const PROJECT_REFUSED_TOOLS = Object.freeze([
  Object.freeze({
    name: TOOL.writeWatchHook,
    description: 'Not available in a Project session (project-not-allowed): a task that already has a bound task session arms its own watch through it (taskboard_watch_own); the Project session does not write watch hooks.',
    fields: Object.freeze({ instruction: 'Not available here.', taskId: 'Not available here.', sourceTaskId: 'Not available here.' }),
  }),
])
