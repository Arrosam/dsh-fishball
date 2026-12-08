/**
 * Vocabulary for the U-SHELL cases (v3-tasks.md W3 U-SHELL; .runtime/reports/v3-w3-briefs.md
 * "U-SHELL test brief", F2, O6, Q-7): UIM-EP-01, UIM-EP-02, UIM-UC-04 (U-SHELL's parts), UIM-UC-01
 * (integration part), UIM-DT-01 rows 3, 7, 7b and R-EMBED's U-SHELL row.
 *
 * Every value comes from docs/test-design/v3/10-embed-ui-matrix.md, v3-requirements.md (R-UI-01…12,
 * R-ARCH-02/04, R-HOST-06, S4-Q1 A), v3-design.md §4.1–§4.2 and the K3 freeze
 * (packages/dsh-connector/host-services/*.d.ts and README.md, packages/dsh-connector/tools/index.d.ts), or
 * from the brief. No embed-UI implementation was read.
 */
import path from 'node:path'
import { REPO } from 'dsh-connector-test-helpers/legacy'

/** The host-only services embed-UI follows at runtime (K3 README, design §4.2). */
export const SERVICE = Object.freeze({
  child: 'dshInstanceChild',
  // Requirements 1.34 / Q-U1: embed-UI follows the connector's UI backend, not the hand-over service.
  ui: 'dshConnectorUi',
  tools: 'dshConnectorTools',
})
/** K3: every host-only service has apiVersion 1; any other value counts as absent (UIM-EP-01 #5). */
const API_VERSION = Object.freeze({ current: 1, older: 2 })

/**
 * R-UI-02 / K3 `LoopbackHostname`: the frame may use exactly these names. A WHATWG URL's hostname is
 * lower-case, so `LOCALHOST` is `localhost` (UIM-EP-02 row 5, K: case-normalised).
 */
export const LOOPBACK = Object.freeze(['127.0.0.1', 'localhost', '[::1]'])
/** R-UI-02 (S4-Q1 A): the text shown instead of a frame for any other name (en; zh is P-3, open). */
export const REFUSAL_TEXT = 'Open DSH at 127.0.0.1 to use Fishball'

/**
 * UIM-EP-02 rows: how the scripted main page is opened. `header` is the raw `Host` the page's
 * requests carry (a case variant stays as typed); `expected` is the frame host's name.
 */
export const PAGE_NAME = Object.freeze({
  ipv4: Object.freeze({ row: 1, display: '127.0.0.1', header: '127.0.0.1', expected: '127.0.0.1' }),
  localhost: Object.freeze({ row: 2, display: 'localhost', header: 'localhost', expected: 'localhost' }),
  ipv6: Object.freeze({ row: 3, display: '[::1]', header: '[::1]', expected: '[::1]' }),
  tunnel: Object.freeze({ row: 4, display: 'fishball-tunnel.example', header: 'fishball-tunnel.example', expected: null }),
  upper: Object.freeze({ row: 5, display: 'LOCALHOST', header: 'LOCALHOST', expected: 'localhost' }),
  /**
   * BVA on the name set: DSH's own trust fence takes any 127/8 address as loopback, but the frame
   * takes exactly the three names (K3 `LoopbackHostname`, "exactly"), so the neighbour of 127.0.0.1
   * is refused like a tunnel name.
   */
  edge: Object.freeze({ row: '4 (BVA)', display: '127.0.0.2', header: '127.0.0.2', expected: null }),
})
/** Host-DSH slots (S4 §2.2, R-UI-11, design §4.2; dsh-client-ui-sidebar / -tool slot contracts). */
export const SLOT = Object.freeze({
  /** Optional quick access entries use the sidebar panel list. */
  entry: 'sidebar.panellist',
  /** DSH's own brand: never used by embed-UI (R-UI-11). */
  brand: Object.freeze(['sidebar.brand.mark', 'sidebar.brand.name']),
  /** The trusted hosted portal occupies the main panel. */
  main: 'main',
  /** Seats of managed marks and Hand over / Take back (S4 §2.2): absent without the connector's UI backend (requirements 1.34). */
  // UI-FIX-D (2026-11-18): Hand over / Take back sit in the header's utilities seat beside "Managed by" in header.actions.
  marks: Object.freeze(['conversation.session.header.actions', 'conversation.session.header.utilities', 'sidebar.workspaces.session.menu.item', 'sidebar.session.row.leading', 'sidebar.session.row.trailing']),
  /** The Plugins card (R-HOST-07: the model-sync trigger lives there). */
  card: Object.freeze(['plugins.bundle.config', 'plugins.row.config']),
  // Q-G4 = A (R-UI-13 withdrawn): embed-UI registers neither record seat, so no ask_agent view and no answer control exist.
  records: Object.freeze(['tool.call.toolview', 'conversation.chat.node']),
})
/** V2's answer route for a pending `ask_agent` row (rev11c PILE_API), which the main DSH loses (R-UI-12). */
export const V2_ANSWER_ROUTE = 'api/fishball/requests/answer'
/** K3 `ChildState`, `LifecycleCode`, `TargetState`, `TargetCode`, `AdmitView`, `AdmitLang`, `AdmitErrorCode`. */
export const CHILD = Object.freeze({
  ready: 'ready',
  failed: 'failed',
  exited: 'NATIVE_CHILD_EXITED',
  unreachable: Object.freeze({ state: 'target-unreachable', code: 'TARGET_UNREACHABLE' }),
  connected: 'connected',
  views: Object.freeze(['chat', 'settings']),
  langs: Object.freeze({ en: 'en', zh: 'zh' }),
  refused: Object.freeze({ hostname: 'hostname-refused', notReady: 'not-ready' }),
  /** The child port the fake locator reports (child.d.ts's own example, `http://localhost:49152`). */
  port: 49152,
})

/**
 * embed-UI's host routes (relayed by Fishball from dev/v3-u-shell `096da986`; design §4.2 "its own
 * authenticated DSH Fetch routes for status, Retry, admission and model sync"): owner-only JSON.
 * `admit`'s body is exactly `{view, lang}`; the hostname is the request's own `Host`.
 */
export const ROUTE = Object.freeze({
  services: '/api/dsh-connector-ui/services',
  status: '/api/dsh-connector-ui/child/status',
  // #77 / R-UI-03 amended: this route is no longer registered; it is kept only to prove its absence.
  retry: '/api/dsh-connector-ui/child/retry',
  admit: '/api/dsh-connector-ui/child/admit',
  /** The `child/*` routes: each answers `instance-missing` without a usable locator. */
  // #77: no retry route any more. I-HOST (QD1 = B): no child/models/* either (model sync is the instance's page).
  child: Object.freeze(['status', 'admit']),
  // U-DRAW: availability is connector / page (no legacy flag: V2 never deployed (U-WIRE)); no handover or tools flags.
  // The settings redesign removed the row's remotePageUrl setting and its field in this answer.
  servicesKeys: Object.freeze(['ok', 'connector', 'page', 'routes', 'ui']),
  removedKeys: Object.freeze(['legacy', 'handover', 'tools']),
  statusKeys: Object.freeze(['ok', 'status', 'target']),
})
/** The routes' refusals (relayed): HTTP status and code. */
export const ROUTE_REFUSAL = Object.freeze({
  hostname: Object.freeze({ status: 409, code: 'hostname-refused' }),
  notReady: Object.freeze({ status: 409, code: 'not-ready' }),
  invalid: Object.freeze({ status: 400, code: 'invalid-request' }),
  missing: Object.freeze({ status: 503, code: 'instance-missing' }),
  // Q-U1: without a usable connector every route but services answers this.
  connectorMissing: Object.freeze({ status: 503, code: 'connector-missing' }),
})
/** Hosts that name a loopback host only after URL parsing: userinfo and a path (relayed: refused as hostname-refused). */
export const HOST_TRICK = Object.freeze({ userinfo: 'fishball-tunnel.example@localhost', path: 'localhost/fbtest' })

/**
 * The host half restates the K3/K2 values (Fishball: K3 is types only, and K2's runtime module is
 * absent in row 7); a row checks they equal the contracts. Only the exported data is read.
 */
export const HOST_CONSTANTS = Object.freeze({
  file: path.join(REPO, 'packages', 'dsh-connector', 'ui', 'src', 'host', 'constants.js'),
  tools: path.join(REPO, 'packages', 'dsh-connector', 'tools', 'constants.js'),
  // Requirements 1.34: the connector service embed-UI follows is C-UI-BACKEND's (its exported data only).
  ui: path.join(REPO, 'packages', 'dsh-connector', 'src', 'ui', 'constants.js'),
  handoverService: 'dshConnectorHandover',
})

/** A ready local child with a connected target (UIM-DT-01 row 7 / 8). */
const READY = Object.freeze({ apiVersion: API_VERSION.current, status: Object.freeze({ state: CHILD.ready, code: null }), targetStatus: Object.freeze({ state: CHILD.connected, code: null }) })
// Requirements 1.34 / Q-U1: the local connector is its UI backend `dshConnectorUi` (with the tools service).
const CONNECTOR = Object.freeze({ ui: Object.freeze({}), tools: Object.freeze({}) })
/**
 * One host per scenario and SDK process: which fakes it provides (UIM-EP-01 columns). `disabled`
 * inserts the row switched off, as a disabled instance row provides no service (UIM-EP-01 #6).
 */
export const SCENARIO = Object.freeze({
  none: Object.freeze({ label: 'none', services: Object.freeze({}) }),
  child: Object.freeze({ label: 'child', services: Object.freeze({ child: READY }) }),
  connector: Object.freeze({ label: 'conn', services: CONNECTOR }),
  all: Object.freeze({ label: 'all', services: Object.freeze({ child: READY, ...CONNECTOR }) }),
  // Q-U1: the older locator gets a connector, else the row would be connector-missing instead of instance-missing.
  older: Object.freeze({ label: 'older', services: Object.freeze({ child: Object.freeze({ ...READY, apiVersion: API_VERSION.older }), ...CONNECTOR }) }),
  disabled: Object.freeze({ label: 'off', services: Object.freeze({ child: Object.freeze({ ...READY, disabled: true }), ...CONNECTOR }) }),
  // Q-U1: a failed child is drawn only beside a local connector.
  down: Object.freeze({ label: 'down', services: Object.freeze({ child: Object.freeze({ ...READY, status: Object.freeze({ state: CHILD.failed, code: CHILD.exited }) }), ...CONNECTOR }) }),
  /** The same failed child on its own host (read-only route rows). */
  downRead: Object.freeze({ label: 'downread', services: Object.freeze({ child: Object.freeze({ ...READY, status: Object.freeze({ state: CHILD.failed, code: CHILD.exited }) }), ...CONNECTOR }) }),
  /** Every service, embed-UI NOT installed (UIM-UC-04 A2: DSH's generic rows only). */
  noEmbed: Object.freeze({ label: 'noembed', embed: false, services: Object.freeze({ child: READY, ...CONNECTOR }) }),
  blank: Object.freeze({ label: 'blank', services: Object.freeze({ child: Object.freeze({ ...READY, status: Object.freeze({ state: CHILD.ready, code: CHILD.unreachable.code }), targetStatus: CHILD.unreachable }) }) }),
})

/** U-SHELL's split (brief F2, Q-7): flat parts beside the entry, no folders (DSH serves only flat chunks). */
export const SPLIT = Object.freeze({
  clientDir: Object.freeze(['src', 'client']),
  entry: 'client.js',
  // Q-G4 = A: client.records.js is removed (no inline records).
  // DESIGN.md §28 (2026-11-20): client.marks.js left embed-UI for dsh-agent-connector.
  parts: Object.freeze(['client.shell.js', 'client.attention.js']),
  moved: 'client.marks.js',
  withdrawn: 'client.records.js',
  /** dsh-client-modules CLIENT_CHUNK (0.2.1-rc.5 and 0.2.2-rc.1, brief F2). */
  chunk: /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/,
  /** O6: the status line link keeps its name and target; its target at the task's base commit. */
  statusLink: 'client.status.js',
  /**
   * The link's target: at the task's base commit `eeb90f66` it was `../../../instance/…`
   * (`git cat-file -p eeb90f66:packages/embed-ui/src/client/client.status.js`); RENAME-DSH
   * (design §1.0c) moved the instance folder, so the target names `dsh-instance`.
   */
  statusTarget: '../../../dsh-instance/src/child-settings/client.status.js',
})

/** Owners of the rows U-SHELL cannot check (v3-tasks.md W4–W6, brief "Seam"). */
