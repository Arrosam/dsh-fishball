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
export const PROJECT = Object.freeze({
  defaultId: 'p_default',
  defaultName: 'Default Project',
  icons: PROJECT_ICONS,
  defaultIcon: 'folder',
  separator: '/',
  dotSegments: Object.freeze(['.', '..']),
  normalForm: 'NFC',
  idSpelling: /^p_(?:default|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  action: Object.freeze({ create: 'create', start: 'start', rename: 'rename', list: 'list', delete: 'delete' }),
  /** The create argument naming the new Project's parent. */
  parentField: 'parent_project_id',
  /**
   * What a session refused a create is told, and the Project guide says beforehand (owner, 2026-12-23): a brief quotes
   * the request its Project came from, so a session that may create repeats it. The owner carries the need to main.
   */
  createHint: 'Only the main session creates Projects. Do not retry with another name or parent, and do not ask main to create it. Tell the owner which sub-Projects are needed and why, so that the owner can ask main.',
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
    fields: Object.freeze(['goal', 'criteria', 'background']),
    head: (projectId) => `Fishball project ${projectId}`,
    section: (heading, text) => `${heading}:\n${text}`,
    separator: '\n\n',
    sections: Object.freeze([['Goal', 'goal'], ['Acceptance criteria', 'criteria'], ['Background', 'background']]),
    ownerWords: "Owner's words:",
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
  run: Object.freeze({
    /** A Project session start failure without a core typed code. */
    failedCode: 'handoff-failed',
    running: 'running',
    archived: 'archived',
  }),
})
