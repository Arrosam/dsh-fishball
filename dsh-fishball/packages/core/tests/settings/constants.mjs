/**
 * Vocabulary of core's settings page cases (README.md in this folder), settings redesign (approved design on
 * branch design/fb-exposed-url, docs/design/settings-redesign/{README.md,copy.js}; contracts in
 * docs/design/settings-redesign/IMPLEMENTATION.md). Sources, and only these: the design's copy (English), the
 * requirements relayed by the lead (2026-12-06: the five tabs, the save rule, the staged cards and their rules,
 * the targets, the hosted Exposed URL card without the child port, the add-on slots, the plugins list), the public
 * data attributes the page carries, core's published contracts (contracts/constants.js, fishball-shared
 * ui-seam SEAM_TARGETS) and DSH's public client contracts. No value comes from client.settings.js.
 */
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { DSH_PAGE } from 'fishball-test-helpers/scripted-page'
import { CONNECT, GUARDS, HOSTED_IMPORT } from '../../contracts/constants.js'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

export { CONNECT, HOSTED_IMPORT }

/** The files under test: core's browser entry (it loads the page chunk and the kit) and its Node Config. */
export const SUBJECT = Object.freeze({
  coreClient: path.join(PACKAGE_DIR, 'client.js'),
  config: path.join(PACKAGE_DIR, 'src', 'main', 'config.js'),
  /** The chunks that hold the page's copy. */
  pageScripts: Object.freeze(['client.settings.js', 'client.settings-kit.js'].map((file) => path.join(PACKAGE_DIR, file))),
})

/** Core's bundle name (slot key, openBundle) and its row's settings namespace: equal strings, two facts. */
export const CORE = Object.freeze({ bundle: GUARDS.bundleName, namespace: 'fishball-core', moduleId: GUARDS.bundleName })

/** DSH's page vocabulary plus the slots and services these rows name. */
export const DSH = Object.freeze({
  ...DSH_PAGE,
  /** DSH's Settings window navigation slot and the label of Fishball's entry there. */
  settingsSection: 'settings.section',
  settingsLabel: 'Fishball',
  pluginManager: 'remote.pluginManager',
  /** DSH's default-model row namespace (the General model/effort control edits it through configForms). */
  defaultModelNamespace: 'agent-default-model',
  focus: 'focus',
  /** The hosted child's row namespace: served only in an instance-run child (IMPLEMENTATION.md, Instance). */
  hostedNamespace: 'dsh-instance-child',
})

/** The add-on slots, one per host (requirement 6), and the props each occupant receives. */
export const ADDON = Object.freeze({
  settingsSlot: 'fishball.settings.addon',
  pluginSlot: 'fishball.plugins.addon',
  props: Object.freeze(['registry', 'hosted', 'requestRestart']),
  taskboardRow: 'fishball-taskboard',
  /** The task board's routes its Add-ons card reads (GET board, models) and writes (POST settings), its body key, its row's copy key and its "no model" label. */
  taskboard: Object.freeze({ board: 'api/fishball-taskboard/board', models: 'api/fishball-taskboard/models', settings: 'api/fishball-taskboard/settings', modelKey: 'updaterModel', field: 'fb.tb.autoModel', off: '—' }),
})

/** The page's public markers (data attributes). */
export const MARK = Object.freeze({
  page: 'data-fishball-core-settings',
  tab: 'data-settings-tab',
  section: 'data-settings-section',
  card: 'data-settings-card',
  save: 'data-settings-save',
  discard: 'data-settings-discard',
  discardConfirm: 'data-settings-discard-confirm',
  restart: 'data-settings-restart',
  restartButton: 'data-settings-restart-button',
  model: 'data-settings-model',
  highRisk: 'data-fishball-high-risk',
  wakeSetting: 'data-fishball-wake-setting',
  wakeClass: 'data-fishball-wake-class',
  /** The removed Exposed URL field (never drawn) and the Test on the Quick access URL row. */
  exposedUrl: 'data-fishball-exposed-url',
  exposedTest: 'data-fishball-exposed-test',
  /** The child-port elements the page must never draw (owner, 2026-12-06). */
  port: 'data-fishball-port',
  tunnel: 'data-fishball-tunnel',
  portBusy: 'data-fishball-port-busy',
  addon: 'data-fishball-addon',
  plugin: 'data-fishball-plugin',
  targets: 'data-fishball-targets',
  target: 'data-fishball-target',
  targetState: 'data-fishball-target-state',
  targetUrl: 'data-fishball-target-url',
  targetToken: 'data-fishball-target-token',
  addOpen: 'data-fishball-target-add-open',
  addUrl: 'data-fishball-target-add-url',
  add: 'data-fishball-target-add',
  addForm: 'data-fishball-target-add-form',
  begin: 'data-fishball-connect-begin',
  retry: 'data-fishball-target-retry',
  cancel: 'data-fishball-target-cancel',
  remove: 'data-fishball-target-remove',
  confirm: 'data-fishball-confirm',
  /** DSH primitives as the scripted page draws them (dsh-test-support primitives: data-primitive). */
  primitive: 'data-primitive',
  switch: 'Switch',
  segmented: 'SegmentedControl',
  /**
   * The kit's dirty dot (client.settings-kit.js, the design's "dot on the card and on its tab"): it has no
   * text and no data attribute, so the rows find it by the kit's class.
   */
  dot: 'fbk-dot',
})

/** The five tabs in order (requirement 1): id, English label and the section's purpose line (copy.js). */
export const TABS = Object.freeze([
  Object.freeze({ id: 'general', label: 'General', purpose: 'The DSH default model Fishball follows, the main session\'s appearance and the identity it shows to each DSH.' }),
  Object.freeze({ id: 'connections', label: 'Connections', purpose: 'The DSHs Fishball manages, how it signs in, and how they open Fishball.' }),
  Object.freeze({ id: 'approvals', label: 'Approvals & wake', purpose: 'When Fishball must ask you first, and how events wake it.' }),
  Object.freeze({ id: 'addons', label: 'Add-ons', purpose: 'Optional helpers that run inside Fishball, each with its own switch.' }),
  Object.freeze({ id: 'plugins', label: 'Plugins', purpose: 'Plugins installed in Fishball\'s own DSH. Any change restarts Fishball.' }),
])
/** The retired Sidebar logo setting's wording and copy keys, and what General's purpose line names instead, per language. */
export const RETIRED_LOGO = Object.freeze({
  words: /sidebar logo|侧边栏标志/i, keys: /\bfb\.(?:card\.)?logo\b/,
  replacedBy: Object.freeze({ en: 'main session\'s appearance', zh: '主会话外观' }),
})
export const TAB = Object.freeze(Object.fromEntries(TABS.map((tab) => [tab.id, tab.id])))

/** The design's card copy keys (data-settings-card) of the cards these rows open. */
export const CARD = Object.freeze({
  model: 'fb.card.model', /** removed (replaced by appearance) */ logo: 'fb.card.logo', appearance: 'fb.card.appearance', identity: 'fb.card.identity', /** removed */ exposure: 'fb.card.exposure', links: 'fb.card.links',
  advanced: 'fb.card.advanced', approvals: 'fb.card.approvals', wake: 'fb.card.wake', events: 'fb.card.events', plugins: 'fb.card.plugins',
})

/** The kit's English words (copy.js labels and mockup.js T), as the page shows them. */
export const WORD = Object.freeze({
  saved: '✓ Saved', save: 'Save', discard: 'Discard', discardQ: 'Discard changes?',
  restartNeeded: 'Restart needed', restartFishball: 'Restart Fishball',
  builtIn: 'Built in', noTargets: 'No DSH targets',
  /** The Test's results (requirement C) as the page names them. */
  test: Object.freeze({ reachable: 'Reachable', unreachable: 'Not reachable', 'not-fishball': 'Not Fishball', 'blocks-framing': 'Blocks framing' }),
  /** Field labels the staged rows are found by (copy.js label). */
  label: Object.freeze({
    name: 'Name', id: 'Fishball id', quickAccessUrl: 'Quick access URL', clientMetadataUrl: 'Client metadata URL',
    quietWindow: 'Quiet window', largestBatch: 'Largest batch',
  }),
  /** The design's validation phrases (one short phrase under the field). */
  invalid: Object.freeze({ id: 'A–Z a–z 0–9 _ -', n0: '≥ 0', n1: '≥ 1', notUrl: 'Not a URL', noUser: 'No user or password', noQuery: 'No ? or # part', useHttps: 'Use https' }),
  /** The removed Sidebar logo control's two options (never drawn now). */
  brand: Object.freeze({ fishball: 'Fishball', deepseek: 'DeepSeek' }),
})

/** Core's settings, as nested paths in its namespace (the row's Config). */
export const PATH = Object.freeze({
  model: Object.freeze(['model']),
  /** The legacy logo theme: still read (the appearance's legacy default colour), never written by the page. */
  brand: Object.freeze(['brandStyle']),
  appearance: Object.freeze(['appearance']),
  appearanceIcon: Object.freeze(['appearance', 'icon']),
  appearanceColor: Object.freeze(['appearance', 'color']),
  highRisk: Object.freeze(['approvals', 'highRiskNeedsUser']),
  name: Object.freeze(['identity', 'name']),
  id: Object.freeze(['identity', 'id']),
  quickAccessUrl: Object.freeze(['quickAccessUrl']),
  clientMetadataUrl: Object.freeze(CONNECT.setting.split('.')),
  wakeWindow: Object.freeze(['wake', 'quietWindowSeconds']),
  /** The removed Exposed URL: a stale stored value nothing reads. */
  staleExposedUrl: Object.freeze(['exposure', 'url']),
})

/** ARCH: a single volatile wake setting, in whole seconds. */
export const DELAY = Object.freeze({ default: 10, max: 2_147_483 })

/** Core's page routes (document-relative) and the hosted child's launch routes (IMPLEMENTATION.md). */
const relative = (p) => p.replace(/^\//, '')
export const ROUTE = Object.freeze({
  targets: Object.freeze(Object.fromEntries(['list', 'connect', 'cancel', 'retry', 'add', 'remove', 'url'].map((k) => [k, relative(SEAM_TARGETS.route[k])]))),
  /** Removed: the page never asks it. */
  exposure: 'api/fishball/exposure',
  exposureTest: 'api/fishball/exposure/test',
  launch: 'api/dsh-instance-child/launch',
  restart: 'api/dsh-instance-child/restart',
  get: 'GET', post: 'POST', ok: 200, credentials: 'same-origin', cache: 'no-store',
  unavailable: Object.freeze({ status: 503, body: Object.freeze({ code: 'CONNECT_UNAVAILABLE' }) }),
})
export const TARGET = Object.freeze({
  snapshotVersion: SEAM_TARGETS.snapshotVersion,
  idField: SEAM_TARGETS.route.targetIdField,
  field: SEAM_TARGETS.route.fields,
  refusal: SEAM_TARGETS.refusal,
  state: SEAM_TARGETS.state,
  kind: SEAM_TARGETS.kind,
  http: SEAM_TARGETS.http,
  parentRef: HOSTED_IMPORT.credentialRef,
  parentId: 'parent',
  idA: 't-' + 'a'.repeat(16),
  idB: 't-' + 'b'.repeat(16),
  control: Object.freeze({ connect: 'connect', cancel: 'cancel' }),
})

/** ConnectBegin.outcome words (connect.d.ts) and the approval page's window.open arguments. */
export const OUTCOME = Object.freeze({ authorized: 'authorized', approval: 'approval-url', configuration: 'needs-configuration' })
export const OPEN = Object.freeze({ target: '_blank', features: 'noopener' })

/** Test data (fixtures only; never product values). */
export const FIXTURE = Object.freeze({
  base: 'http://fishball.test/',
  revision: 7,
  parentUrl: 'https://main.test:47611/api/agent/mcp',
  remoteUrl: 'https://remote.test/api/agent/mcp',
  newRemoteUrl: 'https://remote2.test/api/agent/mcp',
  loopbackMcpUrl: 'http://127.0.0.1:47611/api/agent/mcp',
  insecureMcpUrl: 'http://remote.test/api/agent/mcp',
  approvalUrl: 'https://dsh.test/api/agent/oauth/authorize?state=fbtest',
  parentName: 'Main-DSH',
  /** Quick access URLs: the owner's token form, one with a port, another host, a loopback one, one with credentials. */
  quickAccessUrl: 'https://fb.example/?token=fbtest-owner-token',
  quickAccessHost: 'fb.example',
  portUrl: 'http://fb.example:8080/',
  portHost: 'fb.example:8080',
  otherUrl: 'https://tunnel.example/fishball/',
  loopbackUrl: 'http://127.0.0.1:47650/',
  credentialsUrl: 'https://user:secret@fb.example/',
  port: 47650,
  otherPort: 47651,
  busyPort: 53122,
  addon: 'fbtest-addon',
  plugin: 'fbtest-plugin',
  officialPlugin: 'fbtest-official',
  notInstalled: 'fbtest-not-installed',
  entry: 'fbtest-entry-taskboard',
})

/** A target view as GET api/fishball/targets lists it (targets.d.ts TargetView; test data). */
export const viewOf = (targetId, extra = {}) => Object.freeze({
  targetId, endpointEpoch: 'e-' + targetId.slice(-1).repeat(16), serverName: null, name: null, kind: TARGET.kind.remote, url: FIXTURE.remoteUrl,
  order: 1, duplicateSuffix: null, state: TARGET.state.notSet, connecting: false, link: Object.freeze({ state: 'target-unset', code: null }),
  connect: Object.freeze({ state: CONNECT.state.needsAuthorization, code: null }), line: Object.freeze({ kind: CONNECT.state.needsAuthorization, code: null }), control: TARGET.control.connect,
  pairing: Object.freeze({ state: 'unpaired', warning: null, choices: Object.freeze([]), nameIssue: null }),
  identity: SEAM_TARGETS.identity.pending, contributedTools: null, removable: true, urlEditable: true, ...extra,
})
export const parentView = () => viewOf(TARGET.parentId, { kind: TARGET.kind.parent, url: FIXTURE.parentUrl, name: FIXTURE.parentName, serverName: FIXTURE.parentName, removable: false, urlEditable: false, order: 0 })

/** DSH's model catalog (remote.models.catalog() value; test data). */
export const CATALOG = Object.freeze({
  groups: Object.freeze([Object.freeze({
    id: 'fbtest-p1', name: 'Fbtest Provider',
    models: Object.freeze([
      Object.freeze({ id: 'm-alpha', name: 'Fbtest Alpha' }),
      Object.freeze({ id: 'm-beta', name: 'Fbtest Beta', reasoning: Object.freeze({ defaultEffort: 'low', efforts: Object.freeze([Object.freeze({ id: 'low', name: 'Low' }), Object.freeze({ id: 'high', name: 'High' })]) }) }),
    ]),
  })]),
})

/** A token value made fresh per call, so no secret is a literal of this folder. */
export const freshToken = () => 'fbtest-token-' + randomBytes(18).toString('base64url')

/**
 * Main-session appearance (lead's requirement list 2026-12-21; approved design
 * docs/design/main-session-appearance/README.md): the General card that replaced Sidebar logo. Its DOM contract,
 * words, the stored tokens and the preset colours. Sources: the requirements only.
 */
export const APPEARANCE = Object.freeze({
  title: 'Main session appearance',
  /** The stored field (core's namespace) and its two members. */
  setting: 'appearance',
  /** The preset icons in order, then the drawing token, with their labels. */
  icons: Object.freeze(['fishball', 'chat', 'folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
  drawing: 'drawing',
  iconLabel: Object.freeze({ fishball: 'Fishball', chat: 'Chat', folder: 'Folder', flag: 'Flag', rocket: 'Rocket', book: 'Book', wrench: 'Wrench', flask: 'Flask', drawing: 'Session drawing' }),
  /** The preset colours in order (key → hex), then Custom. */
  colors: Object.freeze({ magenta: '#EC0A6E', coral: '#DE5946', amber: '#D78017', leaf: '#579538', mint: '#009579', blue: '#3974ED', violet: '#8756CB', slate: '#697991' }),
  custom: 'custom',
  colorLabel: Object.freeze({ magenta: 'Magenta', coral: 'Coral', amber: 'Amber', leaf: 'Leaf', mint: 'Mint', blue: 'Blue', violet: 'Violet', slate: 'Slate', custom: 'Custom' }),
  /** The legacy DeepSeek theme's colour, shown as Custom when nothing newer decides it. */
  legacyDeepseek: Object.freeze({ brandStyle: 'deepseek', hex: '#4D6BFE' }),
  legend: Object.freeze({ icons: 'Icon', colors: 'Theme color' }),
  hexLabel: 'Hex color',
  /** The summary's separator ("Rocket · Violet"). */
  separator: ' · ',
  /** The status words: a save announces saved; a failure asks to retry (“retry” or “try again”). */
  status: Object.freeze({ saved: /saved/i, retry: /retry|try again/i }),
  /**
   * The stale notice (lead’s defect list D1/D2, 2026-12-21): the status line’s data-fishball-appearance-status value and
   * its words when the source changed under an unsaved draft (a new drawing under a dirty Session drawing draft, or the
   * saved value changed elsewhere).
   */
  stale: Object.freeze({ kind: 'stale', text: 'Changed elsewhere. Check before saving.' }),
  /** The status line’s other data-fishball-appearance-status values these rows name. */
  kind: Object.freeze({ clean: 'clean', dirty: 'dirty', saved: 'saved', failed: 'failed' }),
  /** The container width at and below which pickers and preview stack. */
  stackPx: 665,
  mark: Object.freeze({
    card: 'data-fishball-appearance',
    icons: 'data-fishball-appearance-icons',
    icon: 'data-fishball-appearance-icon',
    colors: 'data-fishball-appearance-colors',
    color: 'data-fishball-appearance-color',
    hex: 'data-fishball-appearance-hex',
    hexError: 'data-fishball-appearance-hex-error',
    preview: 'data-fishball-appearance-preview',
    previewIcon: 'data-fishball-appearance-preview-icon',
    previewAccent: 'data-fishball-appearance-preview-accent',
    previewMark: 'data-fishball-appearance-preview-mark',
    previewTag: 'data-fishball-appearance-preview-tag',
    previewMain: 'data-fishball-appearance-preview-main',
    previewRow: 'data-fishball-appearance-preview-row',
    summary: 'data-fishball-appearance-summary',
    status: 'data-fishball-appearance-status',
    discard: 'data-fishball-appearance-discard',
    save: 'data-fishball-appearance-save',
  }),
  /** fishball-ui's page stream client service, its strip topic and the frame field carrying main's drawing. */
  stream: Object.freeze({ service: 'fishballPageStream', topic: 'strip', field: 'mainIcon' }),
  /** DSH's whale primitive, which the card never draws. */
  whale: 'FishLogo',
})

/**
 * The chosen colour's check mark and the narrow layout (lead's defect list D5/D6, 2026-12-21), restated from the
 * approved prototype docs/design/main-session-appearance/index.html: line 76 (the chosen Custom's tick: primary ink on
 * the card's paper, 2px padding, round; preset ticks white with no backing) and lines 114-137 (the 665px and 380px
 * container tiers). A probe is [part, computed property, value]; 'shown' is whether the part is laid out at all.
 */
const probes = (part, properties, value) => properties.map((property) => Object.freeze([part, property, value]))
const SIDES = Object.freeze(['top', 'right', 'bottom', 'left'])
const sides = (prefix) => SIDES.map((side) => prefix + '-' + side)
export const APPEARANCE_LOOK = Object.freeze({
  tick: Object.freeze({
    preset: Object.freeze({ color: 'rgb(255, 255, 255)', background: 'rgba(0, 0, 0, 0)', padding: '0px' }),
    custom: Object.freeze({ padding: '2px', radius: '50%' }),
    /** Custom hexes at both ends of the lightness range: white (the reported white tick on a white dot) and black. */
    hexes: Object.freeze(['#fff', '#000']),
  }),
  widths: Object.freeze({ wide: 666, stack: 665, aboveTiny: 381, tiny: 380, smallest: 256 }),
  /** The chosen Custom's tick with its backing: the tick's own 16px box, inside the dot at both dot sizes (lead, 2026-12-22, R6a). */
  tickBox: Object.freeze({ side: 16, dot: Object.freeze([Object.freeze([666, 22]), Object.freeze([380, 18])]) }),
  /**
   * The card's own surface / ink pair per theme (R6b): a drawing-palette colour's approved pair, and for any other colour
   * 16% accent in the paper (#ffffff / #202226) and 40% accent in the text colour (#1c2028 / #f2f4fa), worked out by hand.
   */
  pairVars: Object.freeze({ surface: '--fb-ap-surface', ink: '--fb-ap-ink' }),
  pairs: Object.freeze([
    Object.freeze({ color: 'violet', light: Object.freeze({ surface: '#eddefd', ink: '#7136af' }), dark: Object.freeze({ surface: '#412858', ink: '#dcb3ff' }) }),
    Object.freeze({ color: '#0891B2', light: Object.freeze({ surface: '#d7edf3', ink: '#144d5f' }), dark: Object.freeze({ surface: '#1c343c', ink: '#94ccdd' }) }),
  ]),
  /** ≤665px (index.html 114-137). */
  stack: Object.freeze([
    ...probes('swatch', ['padding-left', 'padding-right'], '7px'), ...probes('swatch', ['column-gap'], '6px'), ...probes('swatch', ['font-size'], '12px'),
    ...probes('choice', ['padding-top', 'padding-bottom'], '6px'), ...probes('choice', ['padding-left', 'padding-right'], '0px'),
    ...probes('glyph', ['width', 'height'], '22px'),
    ...probes('tick', ['top', 'right'], '3px'),
    ...probes('colors', ['margin-top'], '16px'),
    ...probes('sidebar', ['padding-top'], '13px'), ...probes('sidebar', ['padding-right', 'padding-bottom', 'padding-left'], '8px'),
    ...probes('brand', ['padding-bottom'], '18px'),
  ]),
  /** ≤380px, over the 665px tier (index.html 126-137). */
  tiny: Object.freeze([
    ...probes('choice', ['font-size'], '11px'),
    ...probes('palette', ['row-gap', 'column-gap'], '6px'),
    ...probes('swatch', sides('padding'), '5px'), ...probes('swatch', ['column-gap'], '5px'), ...probes('swatch', ['font-size'], '11px'),
    ...probes('dot', ['width', 'height'], '18px'),
    ...probes('stage', sides('padding'), '10px'),
    ...probes('tick', sides('padding'), '1px'),
    ...probes('toggle', ['shown'], false),
  ]),
  /** DSH's two themes as documentOf draws them (dark: body[data-ds-dark-theme]). */
  themes: Object.freeze([Object.freeze({ id: 'light', dark: false }), Object.freeze({ id: 'dark', dark: true })]),
  /** The swatch, icon and checked icon the probes read (any unchecked swatch / icon would do). */
  keys: Object.freeze({ swatch: 'coral', icon: 'folder' }),
})

/** Main's drawing as the strip frame carries it ({drawnIcon, iconColor, iconRevision}; test data). */
const drawing = (size, iconColor, iconRevision) => Object.freeze({
  drawnIcon: Object.freeze({ viewBox: Object.freeze([0, 0, size, size]), shapes: Object.freeze([Object.freeze({ tag: 'circle', attrs: Object.freeze({ cx: String(size / 2), cy: String(size / 2), r: String(size / 3), fill: 'currentColor', stroke: 'none' }) })]) }),
  iconColor, iconRevision,
})
export const DRAWING = Object.freeze({
  // Sizes other than 24, the preset glyphs' viewBox, so a drawn glyph is told apart from a preset one.
  mint: drawing(20, 'mint', 2),
  blue: drawing(20, 'blue', 3),
  /** A drawing without a palette colour. */
  plain: drawing(20, null, 4),
  /** A later redraw (another size, so the drawn glyph is told apart). */
  redraw: drawing(32, 'amber', 5),
  /** One drawnIconOf drops (a tag outside the whitelist): no candidate. */
  invalid: Object.freeze({ drawnIcon: Object.freeze({ viewBox: Object.freeze([0, 0, 24, 24]), shapes: Object.freeze([Object.freeze({ tag: 'script', attrs: Object.freeze({ fill: 'currentColor', stroke: 'none' }) })]) }), iconColor: 'mint', iconRevision: 6 }),
})

/** Harness waits only; never a product oracle. */
export const HARNESS = Object.freeze({ waitMs: 3000, pollMs: 15 })