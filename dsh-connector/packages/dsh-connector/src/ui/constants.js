/**
 * The connector's UI backend: its fixed values (task C-UI-BACKEND; requirements 1.34, 1.38 Q-N1,
 * Q-N3, Q-U2, 1.41 Q-G4, Q-G5; R-UI-04/05/10, R-FN-01, R-EXT-13; design §1.0, §3.6, §13.6).
 * Data only. Contract values that have a runtime owner (K1 `mcp-schema`, K2 `tools`, the
 * connector's shared HTTP constants) are imported where they are used, never restated here.
 *
 * The service name, the routes and the snapshot shape are frozen in K3's `host-services/ui.d.ts`
 * (I-HOST adopted C-UI-BACKEND's choices unchanged, 2026-11-16); a change here is a K3 amendment.
 */

import { CALL_CODE } from '../../tools/index.js'

/** The in-process service embed-UI's host half looks up (`ctx.get`), as K3's other services. */
export const UI_SERVICE = Object.freeze({
  name: 'dshConnectorUi',
  apiVersion: 1,
  label: 'dsh-connector: dshConnectorUi',
})

/**
 * The owner-only DSH Fetch routes the browser calls (the connector is the backend: requirements
 * 1.34): embed-UI's browser half, and the connector's own client.js / client.marks.js (DESIGN.md
 * §28), which restates these paths page-relative in its UI_ROUTE: change both together. DSH's `connection.fetch` is owner-only and applies its
 * Host/Origin fence before a handler runs, so a handler checks only its body.
 * - state: the snapshot now; events: the snapshot as server-sent events, one at once and one per change;
 * - handOver / takeBack: the K3 hand-over operations (R-UI-05, R-UI-10, R-ROUTE-05);
 * - dismiss: the user clicked the notify prompt (R-FN-01);
 * - opened: the window opened, which clears the attention latch once and the prompt (§13.6, R-FN-01).
 */
export const UI_ROUTE = Object.freeze({
  state: '/api/dsh-connector/ui/state',
  events: '/api/dsh-connector/ui/events',
  handOver: '/api/dsh-connector/ui/handover',
  takeBack: '/api/dsh-connector/ui/takeback',
  dismiss: '/api/dsh-connector/ui/notice/dismiss',
  opened: '/api/dsh-connector/ui/opened',
})

/**
 * The route bodies: each closed, every other key refused. `maxBytes` bounds one whole body: a
 * route bound of this module, so a body is never parsed past it. The note itself is bounded by the
 * connector's live `maxMessageBytes` setting (the backend's `maxNoteBytes` port, C-WIRE: "the Hand
 * over note bound"), which the user may set above this bound: a note larger than this whole-body
 * bound is then still refused as an invalid request. DSH has already buffered the body when it is
 * checked, so it bounds what is passed on, not what is read.
 */
export const UI_BODY = Object.freeze({
  maxBytes: 65536,
  handOver: Object.freeze({ required: Object.freeze(['sessionId', 'principalKey']), optional: Object.freeze(['note']) }),
  takeBack: Object.freeze({ required: Object.freeze(['sessionId']), optional: Object.freeze(['note']) }),
})

/** The route refusals the backend answers itself (a K3 refusal keeps its own code). */
export const UI_CODE = Object.freeze({
  invalid: 'invalid-request',
  /** The hand-over service threw: K2's shared `operation-failed` wording, reused for the route (HTTP 500). */
  failed: CALL_CODE.operationFailed,
  /** A Hand over or Take back note over the connector's `maxMessageBytes` (K2's shared word; HTTP 400). */
  noteTooLarge: CALL_CODE.limitExceeded,
  /** Declared by the notify tool (K2 `codes`): the message is empty after trimming. */
  messageEmpty: 'message-empty',
  /** Declared by the identity tool (K2 `codes`): the icon is outside the whitelist (UI_ICON). */
  invalidIcon: 'invalid-icon',
  /** Declared by the identity tool: the look is outside UI_APPEARANCE, or does not match the icon sent with it. */
  invalidAppearance: 'invalid-appearance',
  /** Declared by the identity tool: its `revision` is lower than the one stored for the caller; nothing changed. */
  stale: 'stale',
})

/** R-FN-01: a notify message is 1–4000 code points after trimming (fold-notify's `NOTIFY.maxChars`). */
export const NOTIFY = Object.freeze({ maxChars: 4000 })

/**
 * The identity tool's icon (amenities/taskboard/docs/project-icon.md, "Stored / published shape"):
 * `{drawnIcon: {viewBox: [minX, minY, size, size], shapes: [{tag, attrs}]}, iconColor, revision}`. The
 * calling Fishball canonicalised it; the connector still holds it to this whitelist (icon.js), since
 * the browser creates SVG nodes from it. The browser shell checks it again
 * with Fishball's own whitelist (its `drawn-icon` region, copied in by scripts/client-stamps.mjs): change the two together.
 * - `keys`: each record's exact keys; `geometry`: each tag's required and optional geometry;
 * - `paint`: the paint attributes every shape carries (`required`) or may carry;
 * - `value`: an attribute's keyword list or character pattern; any other attribute is a number
 *   (`number`). Canonical numbers are JS String(Number) output, so an exponent may carry `+`;
 * - `colors`: the palette keys (`iconColor` is one of them or null).
 * - resource bounds, the taskboard's (PROJECT_DRAWN): `maxValueChars` per canonical value (the taskboard refuses
 *   a drawing whose canonical values exceed it, so everything it stores passes here), `maxSegments` path
 *   segments and polyline/polygon points over the whole drawing (each canonical path segment starts with its
 *   own command letter, each point is one space-separated `x,y`), and `nonNegative` attributes.
 */
export const UI_ICON = Object.freeze({
  keys: Object.freeze({ icon: Object.freeze(['drawnIcon', 'iconColor', 'revision']), drawnIcon: Object.freeze(['viewBox', 'shapes']), shape: Object.freeze(['tag', 'attrs']) }),
  viewBoxLength: 4,
  size: Object.freeze({ min: 1, max: 512 }),
  shapes: Object.freeze({ min: 1, max: 64 }),
  geometry: Object.freeze({
    path: Object.freeze({ required: Object.freeze(['d']) }),
    // As the taskboard requires them (src/constants/projects.js PROJECT_DRAWN.required): the rest default as SVG does.
    circle: Object.freeze({ required: Object.freeze(['r']), optional: Object.freeze(['cx', 'cy']) }),
    rect: Object.freeze({ required: Object.freeze(['width', 'height']), optional: Object.freeze(['x', 'y', 'rx', 'ry']) }),
    line: Object.freeze({ required: Object.freeze([]), optional: Object.freeze(['x1', 'y1', 'x2', 'y2']) }),
    polyline: Object.freeze({ required: Object.freeze(['points']) }),
    polygon: Object.freeze({ required: Object.freeze(['points']) }),
  }),
  paint: Object.freeze({ required: Object.freeze(['fill', 'stroke']), optional: Object.freeze(['stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule']) }),
  value: Object.freeze({
    fill: Object.freeze(['currentColor', 'none']), stroke: Object.freeze(['currentColor', 'none']),
    'stroke-linecap': Object.freeze(['butt', 'round', 'square']), 'stroke-linejoin': Object.freeze(['miter', 'round', 'bevel']),
    'fill-rule': Object.freeze(['nonzero', 'evenodd']),
    d: /^[0-9+\-.eE ,MmLlHhVvCcSsQqTtAaZz]+$/, points: /^[0-9+\-.eE ,]+$/,
  }),
  number: /^[0-9+\-.eE]+$/,
  /** The taskboard's transfer bound on one canonical value (PROJECT_DRAWN.maxValueChars). */
  maxValueChars: 16384,
  maxSegments: 512,
  segment: Object.freeze({ path: 'd', points: 'points', command: /[MmLlHhVvCcSsQqTtAaZz]/g, pointsSeparator: ' ' }),
  nonNegative: Object.freeze(['r', 'width', 'height', 'rx', 'ry', 'stroke-width']),
  negativeSign: '-',
  colors: Object.freeze(['blue', 'amber', 'violet', 'mint']),
  /** A revision is a positive integer; a versioned clear at `c` admits only icons above it (`c + step`). */
  revision: Object.freeze({ first: 1, step: 1 }),
})

/**
 * The identity tool's look of the caller's main session (docs/design/connected-look): `{icon, color}`, already
 * resolved by the calling Fishball. `icon` is a preset or `drawing` (its geometry is the `icon` argument beside it);
 * `color` is a preset's key, which has its own surface and ink, or a colour as `#rrggbb`. Fishball's names
 * (its MAIN_APPEARANCE `icons`, `drawing` and `colors`, which the browser shell draws from) are restated here,
 * since no side imports the other: change both together.
 */
export const UI_APPEARANCE = Object.freeze({
  keys: Object.freeze(['icon', 'color']),
  icons: Object.freeze(['fishball', 'chat', 'folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
  drawing: 'drawing',
  colors: Object.freeze(['magenta', 'coral', 'amber', 'leaf', 'mint', 'blue', 'violet', 'slate']),
  hex: /^#[0-9a-f]{6}$/i,
})

/**
 * The tools embed-UI declares through the contribution service (R-EXT-13). The local names are
 * embed-UI's; the namespace comes from the caller (`dsh-connector-ui`, K2's alias `embed-ui`), so
 * the public names are `embed-ui.notify`, `embed-ui.attention.signal`, `embed-ui.attention.state`
 * and `embed-ui.identity.set` (main's look and self-drawn icon, which Fishball's core offers; never its model).
 * The descriptions are model-facing text; fold-notify's own notify wording is kept where it still
 * applies (REMOVE-FN: "its notify text and limits move to C-UI-BACKEND's constants").
 */
export const UI_TOOL = Object.freeze({
  notify: Object.freeze({
    name: 'notify',
    title: 'Notify the user',
    description: 'Show the user a short notice in this DSH: a prompt beside the sidebar fish that stays until they click it or open the window. A newer notice replaces the one shown. Set important to true only when the user must act (approve, answer, decide or fix something); it animates the fish.',
    message: `The whole message for the user, as plain text; after trimming, 1 to ${NOTIFY.maxChars} Unicode code points.`,
    important: 'True only when the user must act; defaults to false.',
  }),
  signal: Object.freeze({
    name: 'attention.signal',
    title: 'Light the fish',
    description: 'Light the user\'s sidebar fish until they next open the window; it also goes out when this tool is withdrawn. Stateless: no count, no replay. important makes it animate.',
    important: 'True when the user must act.',
  }),
  state: Object.freeze({
    name: 'attention.state',
    title: 'Read the fish light',
    description: 'Read the attention latch: count 0 or 1, and whether it is important.',
  }),
  identity: Object.freeze({
    name: 'identity.set',
    title: 'Set your icon',
    description: 'Set or clear the self-drawn icon this DSH draws for you, the calling agent, in place of the fish. icon is {drawnIcon: {viewBox, shapes}, iconColor, revision} in Fishball\'s canonical form; {drawnIcon: null, iconColor: null, revision} to clear it at that revision (afterwards only a higher revision is accepted); or null to clear it without a revision. A revision lower than the one stored is refused as stale; the same revision changes nothing. With appearance, this DSH draws you as that icon in that theme colour instead; a drawing is then sent only for the icon "drawing", with iconColor null, and otherwise icon is null or a clear.',
    icon: 'The canonical icon {drawnIcon, iconColor, revision}, a versioned clear {drawnIcon: null, iconColor: null, revision}, or null to clear it.',
    appearance: 'Optional: how you look, {icon, color}. icon is fishball, chat, folder, flag, rocket, book, wrench, flask or drawing; color is magenta, coral, amber, leaf, mint, blue, violet, slate or #rrggbb.',
  }),
})

/**
 * Where an entry's sidebar URL comes from (quick-access.js `sidebar`; the settings state's
 * `sidebar.source`, IMPLEMENTATION.md "Connector"): the owner's Override URL, the agent's quick access
 * URL (`set_access_url`, the hosted agent's too), the hosted entry's local default (no URL), or none.
 */
export const SIDEBAR_SOURCE = Object.freeze({ override: 'override', agent: 'agent', local: 'local', none: 'none' })

/**
 * The settings state's older `quickAccessSource` words, still read by the current settings page
 * (client.js ACCESS_BADGE), derived from SIDEBAR_SOURCE; a source without a URL has none (null).
 */
export const QUICK_ACCESS_SOURCE = Object.freeze({
  [SIDEBAR_SOURCE.override]: 'connector-override',
  [SIDEBAR_SOURCE.agent]: 'fishball-published',
})

/** The latch's two counts (design §13.6, D3: a 0/1 latch with importance). */
export const LATCH = Object.freeze({ clear: 0, set: 1 })

/**
 * Server-sent event framing (the HTML event-stream format V2's state stream uses too), and how many
 * frames one stream queues for its reader before newer snapshots replace the one kept aside
 * (routes.js `createStreams`, review UI-02): one, since every frame is the whole current state.
 */
export const SSE = Object.freeze({ prefix: 'data: ', suffix: '\n\n', queuedFrames: 1 })

/** Log lines (the connector's `'%s (%s)'` format: a line and a diagnostic code only). */
export const LOG = Object.freeze({
  format: '%s (%s)',
  handoverFailed: 'ui: the hand-over service failed',
  publishFailed: 'ui: a change could not be published',
  endFailed: 'ui: a contribution could not be ended',
})

/** Programming-error messages (a caller bug, thrown; never shown to a client). */
export const MISUSE = Object.freeze({
  register: 'dsh-connector ui: contribute(register) needs a function',
  provideTwice: 'dsh-connector ui: provide() called twice; create one backend per connector activation',
  closed: 'dsh-connector ui: contribute() or offerWindows() after close(); the backend has ended',
  windowSource: 'dsh-connector ui: offerWindows(source) needs {entries(), onChange(listener)}',
})
