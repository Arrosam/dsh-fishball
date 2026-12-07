/**
 * Values of the core + ui patch rows. Sources: fishball-ui's interface (F-UI, relayed 2026-11-16) as
 * re-baselined by R-FIX-FUI F2 (Q-G2 = A, the user 2026-11-18: the UI guard rows and the notice row live in
 * core's patch) and 117cb2a2 (fishball-ui is core's ./ui/ component; its rows are core's plain rows), F-WIRE
 * (eight UI guard rows, ui-model-selection last: "Hide it. Only core's settings choose the model"),
 * fishball-shared's ui-seam and core's contracts. Copied from the old test/v3/fishball-ui/package constants
 * (no implementation read).
 */
import path from 'node:path'

const COMPONENT = Object.freeze({ 'fishball-ui': 'index.js', 'fishball-page': path.join('fishball-page', 'index.js'), 'fishball-recommend-plugins': path.join('fishball-recommend-plugins', 'index.js') })
export const ROWS = Object.freeze({
  /** The UI-only guard rows, in this order, each a bare {id, disabled: true}. */
  guards: Object.freeze(['ui-subagent', 'ui-schedule', 'ui-permission', 'ui-agent-preset', 'entry-customization', 'ui-open-in-app', 'ui-sidebar-terminal', 'ui-model-selection']),
  /** The UI component rows core's patch inserts, id → module file inside fishball-ui. */
  component: COMPONENT,
  componentIds: Object.freeze(Object.keys(COMPONENT)),
  /** The withdrawn row (117cb2a2: the client logs core-missing; no row). */
  coreMissing: 'fishball-ui-core-missing',
  /** fishball-ui's own sub-packages, folder → package name, each with its own ./client. */
  subPackages: Object.freeze({ 'fishball-page': 'fishball-page', 'fishball-recommend-plugins': 'fishball-recommend-plugins' }),
})
export const CORE_SPLIT = Object.freeze({
  guards: Object.freeze(['schedule', 'open-in-app', 'terminal-controller', 'dsh-instance']),
  shippedPresets: Object.freeze(['preset-standard', 'preset-ptc', 'preset-cordis', 'preset-minimal']),
  ownPreset: 'preset-fishball',
  reorderRow: Object.freeze({ id: 'fishball-core-guards', file: path.join('src', 'guards', 'row.js') }),
  /** Files core no longer has (the UI lives in core's ui/ folder since 117cb2a2). */
  gone: Object.freeze(['client.asks.js', path.join('src', 'recommended.js')]),
  movedExport: 'UI_SEAM',
})
/** fishball-shared's ui-seam (UI-UC-07 E1): SEAM_STATUS key → [core contracts export, member]. */
export const SEAM_DRIFT = Object.freeze({ link: Object.freeze(['LINK', 'state']), connect: Object.freeze(['CONNECT', 'state']) })
/**
 * Core's browser entry and its own chunks, none of fishball-ui's (UI-UC-08; the native Fishball Settings
 * section since 4c49f749; the settings kit, the settings pages' shared look and copy, since docs/design/settings-redesign).
 */
export const CORE_CLIENT = Object.freeze({ file: 'client.js', moduleId: 'fishball-core', chunks: Object.freeze(['./client.fishball-settings.js', './client.settings.js', './client.settings-kit.js']), partName: (file) => 'fbtest stand-in part ' + file, base: 'http://fishball-core.test/' })
/** EP over profileContext.startedBundles (R-FIX-FUI F2): the UI guard rows read the same for every list, HMR on or off. */
export const STARTED = Object.freeze([
  ['empty list (BVA: no bundle)', Object.freeze([])],
  ['fishball-ui alone', Object.freeze(['fishball-ui'])],
  ['fishball-core alone', Object.freeze(['fishball-core'])],
  ['ui among others', Object.freeze(['fbtest-other', 'fishball-core', 'fishball-ui'])],
  ['a near name (fishball-ui-x)', Object.freeze(['fishball-ui-x'])],
])
export const HMR_STATES = Object.freeze([false, true])
/** What counts as core's own shipped code (UI-EP-02 reverse): fishball-ui's folder and tests are not. */
export const CORE_SOURCES = Object.freeze({
  uiFolder: 'ui', skipped: Object.freeze(['tests', 'node_modules']), uiSpecifiers: Object.freeze(['./ui/', '../ui/']),
  /** A sub-package's own browser entry. */
  clientExport: './client',
})
