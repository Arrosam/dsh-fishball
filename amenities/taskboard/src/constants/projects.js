/**
 * Projects (docs/design/taskboard-v3, docs/design/project-session): board folders. The Default Project is
 * known by its reserved ID and never deleted; it has no separate Project session because main is its root
 * Project session. `idSpelling` names are reserved, so a one-segment path is never ambiguous with an ID.
 * The Project icon IDs are the built-in SVG set: legacy records without one resolve to `defaultIcon` on
 * read without a migration write.
 */
import { TOOL } from './host.js'
export const PROJECT_ICONS = Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask'])

/**
 * A Project's self-drawn icon (docs/project-icon.md, owner-approved design/project-icon): a monochrome outline SVG
 * the model submits, checked by a strict whitelist and stored only in its canonical shape form, plus one key of
 * the four-colour palette. The bounds are the approved ones: the text, the square viewBox side, the primitive and
 * path-segment counts. Only flat primitives with currentColor/none paint exist, so no stored value can reference
 * anything outside the drawing.
 */
export const PROJECT_DRAWN = Object.freeze({
  maxBytes: 16384,
  /**
   * The transfer bound on each canonical attribute value, in characters: the connector's identity tool holds
   * every value it is sent to the same number (dsh-connector src/ui/constants.js UI_ICON.maxValueChars; the root
   * tests/project-icon-contract.test.mjs ties them). Canonicalising can lengthen a value, so the submitted text's
   * byte bound alone does not keep a stored drawing within it.
   */
  maxValueChars: 16384,
  side: Object.freeze({ min: 1, max: 512 }),
  maxShapes: 64,
  /** Path segments and polyline/polygon points together, over the whole drawing. */
  maxSegments: 512,
  /** polyline/polygon `points`: at least `minPoints` points of `pointLength` numbers each. */
  minPoints: 2,
  pointLength: 2,
  root: 'svg',
  namespace: Object.freeze({ attribute: 'xmlns', value: 'http://www.w3.org/2000/svg' }),
  viewBox: 'viewBox',
  /** `[minX, minY, width, height]`. */
  viewBoxLength: 4,
  /** Optional root display sizes: checked like the viewBox side, never stored (each seat sizes the icon). */
  size: Object.freeze(['width', 'height']),
  /** Each primitive's geometry attributes; `required` ones must be present, the rest default as SVG does. */
  geometry: Object.freeze({
    path: Object.freeze(['d']),
    circle: Object.freeze(['cx', 'cy', 'r']),
    rect: Object.freeze(['x', 'y', 'width', 'height', 'rx', 'ry']),
    line: Object.freeze(['x1', 'y1', 'x2', 'y2']),
    polyline: Object.freeze(['points']),
    polygon: Object.freeze(['points']),
  }),
  required: Object.freeze({
    path: Object.freeze(['d']), circle: Object.freeze(['r']), rect: Object.freeze(['width', 'height']),
    line: Object.freeze([]), polyline: Object.freeze(['points']), polygon: Object.freeze(['points']),
  }),
  /** Geometry that must not be negative (SVG treats those as errors). */
  nonNegative: Object.freeze(['r', 'width', 'height', 'rx', 'ry', 'stroke-width']),
  /** Free-form geometry with its own grammar; every other geometry attribute is one number. */
  pathData: 'd',
  points: 'points',
  /** Paint keywords; `stroke-width` is the one numeric paint attribute. */
  paint: Object.freeze({
    fill: Object.freeze(['currentColor', 'none']),
    stroke: Object.freeze(['currentColor', 'none']),
    'stroke-linecap': Object.freeze(['butt', 'round', 'square']),
    'stroke-linejoin': Object.freeze(['miter', 'round', 'bevel']),
    'fill-rule': Object.freeze(['nonzero', 'evenodd']),
  }),
  strokeWidth: 'stroke-width',
  /** SVG's initial paint, written out on every stored shape so no client depends on inheritance. */
  defaults: Object.freeze({ fill: 'currentColor', stroke: 'none' }),
  /** Path commands and how many numbers one segment of each takes; arc flags are its 4th and 5th numbers. */
  commands: Object.freeze({ m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }),
  arcFlags: Object.freeze([3, 4]),
  arc: 'a',
  moveTo: 'm',
  lineTo: 'l',
  colors: Object.freeze(['blue', 'amber', 'violet', 'mint']),
  /** `iconRevision`: absent (`none`) before the first drawing, `first` after it, +`step` per drawing and per clear. */
  revision: Object.freeze({ none: 0, first: 1, step: 1 }),
  fields: Object.freeze({ svg: 'svg', color: 'color' }),
})
/**
 * When a theme gets its own child Project (owner, 2026-12-24): one rule for main's tool and what a Project session is told, each
 * with the action its tools allow; core's personas state it word for word (its PROJECT_WHEN).
 */
const whenRule = (action) => `Before you add another task on a theme that already has tasks, check this rule. When a series of tasks belongs to one theme and the owner is still raising tasks on it, give that theme its own child Project: ${action}. Otherwise create the task in the current Project and get it done; a single task is not a reason for a new Project, and one final deliverable counts as one task, however long it is or however many parts it has.`
/**
 * Said to a Project session right before the rule (owner, 2026-12-25): the rule always holds for the Project's own theme, so
 * without this it may propose a sub-Project for itself. Core's Project persona says it word for word (its OWN_THEME).
 */
const OWN_THEME = 'This Project is already the one for its own theme: keep that work here as tasks; the next rule is about a narrower theme inside it.'
export const PROJECT = Object.freeze({
  defaultId: 'p_default',
  whenRule: whenRule('use one that fits or create it, and move the theme’s open tasks there'),
  /**
   * Who makes and who moves the tasks of a new Project, one rule for main's guide and tool and `brief.taken`; core's main persona states it word for word
   * (its NEW_PROJECT). Told apart wrongly, tasks end up doubled or left behind (2026-12-24).
   */
  newRule: 'Put the whole request in its brief, new tasks included: its session starts on it at once, so add no task for it. Tasks that already exist are moved there after the create; name them in the brief as coming, not as work to create.',
  defaultName: 'Default Project',
  icons: PROJECT_ICONS,
  defaultIcon: 'folder',
  separator: '/',
  /** How deep Projects nest (owner, 2026-12-24): Default Project is level `rootDepth`, and Home's Projects are its children. */
  rootDepth: 1,
  maxDepth: 4,
  depthHint: 'Projects nest at most 4 levels deep, Default Project included. Choose a higher parent.',
  /** Why a new name is refused when its reader cannot see it. */
  nameHint: Object.freeze({
    blank: 'The name shows nothing.',
    unseen: 'The name has invisible or text-direction characters; give it without them.',
  }),
  /** What a tool says beside its not-found when an archived Project is why. */
  archivedHint: `It is archived, or its Project is, and archived Projects are left out. Only ${TOOL.read} {archived: true} shows them, and only the owner can restore one. Look at them only when the owner asks for them.`,
  /** The name a restored Project gets when another took its own meanwhile. */
  restoredName: (name, count) => `${name} (${count})`,
  /** How much of a Project's goal a board read shows (code points), so that its purpose can be told from the index. */
  goalChars: 120,
  dotSegments: Object.freeze(['.', '..']),
  normalForm: 'NFC',
  idSpelling: /^p_(?:default|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  action: Object.freeze({ create: 'create', start: 'start', rename: 'rename', list: 'list', delete: 'delete', archive: 'archive' }),
  /** The create argument naming the new Project's parent. */
  parentField: 'parent_project_id',
  /**
   * What a session refused a create is told, and the Project guide says beforehand (owner, 2026-12-23): a brief quotes
   * the request its Project came from, so a session that may create repeats it. The owner carries the need to main.
   */
  createHint: `Only the main session creates Projects. Do not retry with another name or parent, and do not ask main to create it. ${OWN_THEME} ${whenRule('tell the owner which one is needed and why, so that the owner can ask main; keep its tasks here until it exists, then move them there')} When the owner asks for a sub-Project, say the same.`,
  /** Who asked for a deletion preview; a confirm token is valid only for the same caller. */
  caller: Object.freeze({ owner: 'owner', manager: 'manager' }),
  token: Object.freeze({ algorithm: 'sha256', encoding: 'hex' }),
  /** Why the connector is told a session is stopped and given back by a Project deletion. */
  reason: 'The project of the task this session worked on was deleted.',
  activity: (path) => 'dropped with project ' + path,
  /** PS1 Project session binding, brief and single handoff record (contracts PROJECT_SESSION/PROJECT_BRIEF). */
  session: Object.freeze({
    prefix: 'session-fishball-project-',
    briefPrefix: 'fb_project_brief_',
    /** One Project per create request, so its reserved Session position is always zero. */
    position: 0,
    status: Object.freeze({ starting: 'starting', active: 'active', startFailed: 'start-failed' }),
    handoff: Object.freeze({ reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted', failed: 'failed' }),
  }),
  /** The immutable first brief's stored shape and the ordinary text blocks handed to core's ensure. */
  brief: Object.freeze({
    /** What a create or start that handed the brief over tells its caller, who else asks for or makes the same work again (2026-12-24). */
    taken: 'The Project session has this brief and starts on it now. Do not send it the same request again or add a task for it. If the brief names existing tasks as coming, move them there now.',
    /** What a start tells it when the session had the brief before. */
    had: 'Nothing was sent: this Project session already had its brief. For new work, or to go on with interrupted work, main uses taskboard_project_message.',
    fields: Object.freeze(['goal', 'criteria', 'background']),
    head: (projectId) => `Fishball project ${projectId}`,
    section: (heading, text) => `${heading}:\n${text}`,
    separator: '\n\n',
    sections: Object.freeze([['Goal', 'goal'], ['Acceptance criteria', 'criteria'], ['Background', 'background']]),
    /**
     * The request a Project came from often names other Projects too. Its session cannot see those and once took the words
     * as its own order and made a second copy (2026-12-23), so they are marked as the background they are.
     */
    ownerWords: "Owner's words this Project was created from (background, for reference only). They were already acted on: do only this Project's own goal above. If they ask something of this Project that its goal lacks, ask about it instead of dropping it. What they ask for other Projects is not yours, and do not create this or another Project because of them:",
    /** The line of a brief stored before each kept its own (2026-12-24): it may be in its session's history already, and must be sent again as it was. */
    ownerWordsBefore: "Owner's words:",
    textBlock: 'text',
  }),
  /** Where a started Project's session stands until it completed a turn (project-start.js). */
  firstTurn: Object.freeze({ awaited: 'awaited', failed: 'failed', retried: 'retried' }),
  /** What is said of a Project whose session does not run (project-start.js). */
  start: Object.freeze({
    notice: 'project-start:', again: 'project-again:', separator: ':',
    /** The code of a first turn that ended in an error without one. */
    firstTurnCode: 'project-first-turn-failed',
    /** The code of a first turn that archiving the Project ended. */
    archivedCode: 'project-first-turn-archived',
    failed: ({ id, name }, code) => `Project ${JSON.stringify(name)} (${id}) needs to be started: its session could not be started (${code}), so what comes for it waits there. Start it again with ${TOOL.project} {action: "start", id: "${id}"}, or, when the cause is not yours to fix (such as an unavailable model or used-up quota), tell the owner. Do not retry again and again. You cannot answer or decide what waits: its own session does once it runs.`,
    never: ({ id, name }) => `Project ${JSON.stringify(name)} (${id}) needs to be started: it is from before Projects had sessions of their own, and something now waits for it. Start it with ${TOOL.project} {action: "start", id: "${id}", goal, criteria, background}: a complete brief from what the board and the owner say; ask the owner if you do not know. You cannot answer or decide what waits: its own session does once it runs.`,
    goOn: 'Your first turn did not finish, and you were started again. Your brief is above: check what is already there, then carry it out.',
  }),
  /** A Project is archived and goes back to its parent (project-reclaim.js): what the sessions are told, and what the owner is asked. */
  reclaim: Object.freeze({
    notice: 'project-reclaimed:', restoredNotice: 'project-restored:', declinedNotice: 'project-archive-declined:',
    /** The whole final status, in code points. */
    statusChars: 600,
    head: ({ id, name }) => `Project ${JSON.stringify(name)} (${id}) was reclaimed and archived. Its final status:`,
    goal: (goal) => `Goal: ${goal}`,
    counts: (done, dropped, unfinished) => `Tasks: ${done} done, ${dropped} dropped${unfinished === 0 ? '' : `, ${unfinished} unfinished (stopped; they go on when the owner restores the Project)`}.`,
    task: (title, report) => (report === undefined ? `- ${title}` : `- ${title}: ${report}`),
    /** How long a restore waits for the archive's stops that are still on their way (ms). */
    stopWaitMs: 5_000,
    /** How often to look whether a session DSH said it would restore has left the archive. */
    unarchiveCheck: Object.freeze({ ms: 250, times: 40 }),
    reason: 'running', hint: 'Its Project session, or one of a sub-Project, is still working. Try again once it is idle.',
    /** `lifted`: how the constraint it had set was resolved meanwhile, if it was. */
    taskGoOn: (lifted) => 'Your Project was archived, which stopped your turn and your work sessions. The owner has restored it.'
      + (lifted === undefined ? '' : ` Meanwhile the constraint you had set was lifted: ${lifted}.`)
      + ' Check the state of your work and of your work sessions, then continue.',
    projectGoOn: 'Your Project was archived in the middle of your turn. The owner has restored it, and its tasks go on. Check what is already done, then continue.',
    /** What the archive tool answers its caller while the owner has not decided. */
    asked: 'It has unfinished tasks, so the owner was asked on a card. Nothing is archived or stopped meanwhile. You will be told what they decide; do not ask again.',
    declined: ({ id, name }, words) => `The owner declined to archive Project ${JSON.stringify(name)} (${id}). It goes on as before; do not ask again unless something changed.${words === undefined ? '' : ` Their words: ${JSON.stringify(words)}`}`,
  }),
  run: Object.freeze({
    /** A Project session start failure without a core typed code. */
    failedCode: 'handoff-failed',
    running: 'running',
    archived: 'archived',
  }),
})
