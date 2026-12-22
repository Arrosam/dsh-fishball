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
import { CONTRIBUTED_TYPE_PREFIX, EVENT_TYPE } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { DSH_PAGE } from 'fishball-test-helpers/scripted-page'
import { CONNECT, GUARDS, HOSTED_IMPORT, WAKE } from '../../contracts/constants.js'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

export { CONNECT, HOSTED_IMPORT }

/** The files under test: core's browser entry (it loads the page chunk and the kit) and its Node Config. */
export const SUBJECT = Object.freeze({
  coreClient: path.join(PACKAGE_DIR, 'client.js'),
  config: path.join(PACKAGE_DIR, 'src', 'main', 'config.js'),
})

/** Core's bundle name (slot key, openBundle) and its row's settings namespace: equal strings, two facts. */
export const CORE = Object.freeze({ bundle: GUARDS.bundleName, namespace: 'fishball-core', moduleId: GUARDS.bundleName })

/** DSH's page vocabulary plus the slots and services these rows name. */
export const DSH = Object.freeze({
  ...DSH_PAGE,
  /** DSH's Settings window navigation slot and the label of Fishball's entry there. */
  settingsSection: 'settings.section',
  settingsLabel: 'Fishball',
  models: 'remote.models',
  pluginManager: 'remote.pluginManager',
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
  Object.freeze({ id: 'general', label: 'General', purpose: 'Fishball\'s model, sidebar logo and the identity it shows to each DSH.' }),
  Object.freeze({ id: 'connections', label: 'Connections', purpose: 'The DSHs Fishball manages, how it signs in, and how they open Fishball.' }),
  Object.freeze({ id: 'approvals', label: 'Approvals & wake', purpose: 'When Fishball must ask you first, and how events wake it.' }),
  Object.freeze({ id: 'addons', label: 'Add-ons', purpose: 'Optional helpers that run inside Fishball, each with its own switch.' }),
  Object.freeze({ id: 'plugins', label: 'Plugins', purpose: 'Plugins installed in Fishball\'s own DSH. Any change restarts Fishball.' }),
])
export const TAB = Object.freeze(Object.fromEntries(TABS.map((tab) => [tab.id, tab.id])))

/** The design's card copy keys (data-settings-card) of the cards these rows open. */
export const CARD = Object.freeze({
  model: 'fb.card.model', logo: 'fb.card.logo', identity: 'fb.card.identity', /** removed */ exposure: 'fb.card.exposure', links: 'fb.card.links',
  advanced: 'fb.card.advanced', approvals: 'fb.card.approvals', wake: 'fb.card.wake', events: 'fb.card.events', plugins: 'fb.card.plugins',
})

/** The kit's English words (copy.js labels and mockup.js T), as the page shows them. */
export const WORD = Object.freeze({
  saved: '✓ Saved', save: 'Save', discard: 'Discard', discardQ: 'Discard changes?',
  restartNeeded: 'Restart needed', restartFishball: 'Restart Fishball',
  unavailable: 'Unavailable', modelDefault: 'This DSH\'s default model',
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
  brand: Object.freeze({ fishball: 'Fishball', deepseek: 'DeepSeek' }),
})

/** Core's settings, as nested paths in its namespace (the row's Config). */
export const PATH = Object.freeze({
  model: Object.freeze(['model']),
  brand: Object.freeze(['brandStyle']),
  highRisk: Object.freeze(['approvals', 'highRiskNeedsUser']),
  name: Object.freeze(['identity', 'name']),
  id: Object.freeze(['identity', 'id']),
  quickAccessUrl: Object.freeze(['quickAccessUrl']),
  clientMetadataUrl: Object.freeze(CONNECT.setting.split('.')),
  wakeWindow: Object.freeze(['wake', 'quietWindowSeconds']),
  wakeBatch: Object.freeze(['wake', 'maxBatch']),
  wakeClass: (type) => Object.freeze(['wake', 'classes', type]),
  /** The removed Exposed URL: a stale stored value nothing reads. */
  staleExposedUrl: Object.freeze(['exposure', 'url']),
})

/** The 13 event types of the events card (WAKE-BATCH: K1's types plus the watchdog's drift) and their default class. */
const DRIFT = CONTRIBUTED_TYPE_PREFIX + 'dsh-connector-watchdog.drift'
const SILENT = Object.freeze([EVENT_TYPE.state, EVENT_TYPE.settlement, EVENT_TYPE.retirement])
export const EVENTS = Object.freeze({
  class: WAKE.class,
  types: Object.freeze([EVENT_TYPE.permission, EVENT_TYPE.question, EVENT_TYPE.planReview, EVENT_TYPE.turnFinished, EVENT_TYPE.handover, EVENT_TYPE.takeback, EVENT_TYPE.message, EVENT_TYPE.notice, EVENT_TYPE.ask, DRIFT, ...SILENT]),
  silent: SILENT,
  defaultOf: (type) => (SILENT.includes(type) ? WAKE.class.silent : WAKE.class.wake),
})
/** WAKE-BATCH defaults (the approved design): quiet window 10 s, largest batch 20. */
export const WAKE_DEFAULT = Object.freeze({ quietWindowSeconds: 10, maxBatch: 20 })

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

/** DSH's legacy model catalog (remote.session.modelCatalog() value; test data). */
export const CATALOG = Object.freeze({
  groups: Object.freeze([Object.freeze({ id: 'fbtest-p1', name: 'Fbtest Provider', models: Object.freeze([Object.freeze({ id: 'm-alpha', name: 'Fbtest Alpha' }), Object.freeze({ id: 'm-beta', name: 'Fbtest Beta' })]) })]),
})
/** Distinct DSH 0.3 model catalog (remote.models.catalog() value; test data), so oracles tell the two sources apart. */
export const MODELS_CATALOG = Object.freeze({
  groups: Object.freeze([Object.freeze({ id: 'fbtest-mg1', name: 'Fbtest Models Provider', models: Object.freeze([Object.freeze({ id: 'm-primary-a', name: 'Primary Model A' }), Object.freeze({ id: 'm-primary-b', name: 'Primary Model B' })]) })]),
})
/** An empty ready catalog value (ok with no groups): ready with only the unset option, never a fallback trigger. */
export const EMPTY_CATALOG = Object.freeze({ groups: Object.freeze([]) })

/** A token value made fresh per call, so no secret is a literal of this folder. */
export const freshToken = () => 'fbtest-token-' + randomBytes(18).toString('base64url')

/** Harness waits only; never a product oracle. */
export const HARNESS = Object.freeze({ waitMs: 3000, pollMs: 15 })
