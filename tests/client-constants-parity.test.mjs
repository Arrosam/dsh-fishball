/**
 * HOST-PARITY (R3): every constant a browser file restates equals its owner's definition. DSH serves
 * these files as classic scripts that can import no package, so each copy is a restatement and this is the
 * one test that ties it to its owner (the comments in the browser files name this path). It is white-box
 * by nature: it reads the constant definitions, never the logic, as text, because most owners export
 * nothing public and a package's tests may not import another workspace's source.
 * Table: dsh-fishball/.runtime/reviews/2026-12-08/handoff/host.md (the builder's hand-off).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { assertRows, constantOf, expressionOf, sourceOf, stringKeyOf } from './support/source-constants.mjs'

const PKG = 'dsh-fishball/packages/'
const read = {
  page: () => sourceOf(PKG + 'core/ui/fishball-page/client.js'),
  uiClient: () => sourceOf(PKG + 'core/ui/client.js'),
  brand: () => sourceOf(PKG + 'core/ui/client.brand.js'),
  appearance: () => sourceOf(PKG + 'core/ui/src/main-appearance.js'),
  seam: () => sourceOf(PKG + 'shared/ui-seam.js'),
  asks: () => sourceOf(PKG + 'core/src/asks/constants.js'),
  activity: () => sourceOf(PKG + 'core/src/session/activity.js'),
  contracts: () => sourceOf(PKG + 'core/contracts/constants.js'),
  notice: () => sourceOf(PKG + 'core/src/manager/notice-source.js'),
  taskboard: () => sourceOf('amenities/taskboard/src/constants/host.js'),
  wakeSource: () => sourceOf(PKG + 'shared/wake-source.js'),
  shell: () => sourceOf('dsh-connector/packages/dsh-connector/ui/src/client/client.shell.js'),
  connectorUi: () => sourceOf('dsh-connector/packages/dsh-connector/src/ui/constants.js'),
}
/** One literal `Object.freeze([...])` / `Object.freeze({...})` member of MAIN_APPEARANCE, which as a whole names the module's functions. */
function appearanceMember(name) {
  const text = new RegExp(`\\b${name}:\\s*(Object\\.freeze\\((?:\\[[^\\]]*\\]|\\{[^}]*\\})\\))`).exec(expressionOf(read.appearance(), 'MAIN_APPEARANCE'))?.[1]
  return constantOf('const MEMBER = ' + text, 'MEMBER')
}
/** `const NAME = 'literal'` (a bare string constant). */
const bare = (source, name) => new RegExp(`\\bconst ${name} = '([^']*)'`).exec(source)?.[1]
/**
 * The producer (plugin) id fishball-shared's WAKE_PRODUCER maps to `WAKE_ORIGIN[origin]`: the owner of
 * core's pending-request id and fishball-heartbeat's NAMESPACE (both read it from there). Exactly one
 * producer is expected; otherwise every match is returned, so the row fails. WAKE_PRODUCER names the
 * origins through a local alias of WAKE_ORIGIN, read from the same file.
 */
function producerOf(source, origin) {
  const origins = constantOf(source, 'WAKE_ORIGIN')
  const alias = /\bconst (\w+) = WAKE_ORIGIN\b/.exec(source)?.[1]
  const producers = constantOf(source, 'WAKE_PRODUCER', alias ? { [alias]: origins } : {})
  const matches = Object.keys(producers).filter((producer) => producers[producer] === origins[origin])
  return matches.length === 1 ? matches[0] : matches
}

test('HOST-PARITY-01 fishball-ui restates fishball-page\'s PAGE.root and PAGE.brandControl', () => {
  const page = read.page()
  assertRows([
    { label: 'client.js kit.pageRoot', got: stringKeyOf(read.uiClient(), 'kit', 'pageRoot'), expected: stringKeyOf(page, 'PAGE', 'root') },
    { label: 'client.brand.js BRAND.controlAttribute', got: stringKeyOf(read.brand(), 'BRAND', 'controlAttribute'), expected: stringKeyOf(page, 'PAGE', 'brandControl') },
  ])
})

// Re-baselined (main-session appearance, 2026-12-21): the fish's paths and eye colour now live once in the
// main-appearance region every client copies (tests/main-appearance-region.test.mjs pins the copies); what fishball-page
// still restates beside it is the avatar's grid, which must be the appearance glyphs' grid.
test('HOST-PARITY-02 fishball-page\'s AVATAR.fish box equals the main-appearance glyph grid (MAIN_APPEARANCE.viewBox, tilePx)', () => {
  const avatar = constantOf(read.page(), 'AVATAR')
  const model = expressionOf(read.appearance(), 'MAIN_APPEARANCE')
  const viewBox = JSON.parse(/\bviewBox:\s*Object\.freeze\((\[[^\]]*\])\)/.exec(model)?.[1] ?? 'null')
  const tilePx = Number(/\btilePx:\s*(\d+)/.exec(model)?.[1])
  assertRows([
    { label: 'viewBox', got: [0, 0, avatar.fish.box.width, avatar.fish.box.height], expected: viewBox },
    { label: 'tilePx', got: avatar.fish.box.width, expected: tilePx },
  ])
})

// Re-baselined (main-session appearance, 2026-12-21): the Logo theme (AVATAR.brand, BRAND.theme(s)) is gone; core's
// legacy brandStyle is now only read by the main-appearance model's legacy default, whose words must be the seam's.
test('HOST-PARITY-03 MAIN_APPEARANCE.legacy equals ui-seam\'s SEAM_BRAND words; AVATAR.settings and BRAND.settings are core\'s package name', () => {
  const seam = constantOf(read.seam(), 'SEAM_BRAND')
  const legacy = appearanceMember('legacy')
  const core = JSON.parse(sourceOf(PKG + 'core/package.json')).name
  assertRows([
    { label: 'MAIN_APPEARANCE.legacy.setting', got: legacy.setting, expected: seam.setting },
    { label: 'MAIN_APPEARANCE.legacy.deepseek', got: legacy.deepseek, expected: seam.style.deepseek },
    { label: 'AVATAR.settings', got: constantOf(read.page(), 'AVATAR').settings, expected: core },
    { label: 'BRAND.settings', got: stringKeyOf(read.brand(), 'BRAND', 'settings'), expected: core },
  ])
})

test('HOST-PARITY-04 fishball-ui\'s PAGE_STREAM equals ui-seam\'s SEAM_PAGE_STREAM (route without the leading slash)', () => {
  const seam = constantOf(read.seam(), 'SEAM_PAGE_STREAM')
  const copy = constantOf(read.uiClient(), 'PAGE_STREAM')
  assertRows([
    { label: 'perPage', got: copy.perPage, expected: seam.perPage },
    { label: 'route', got: copy.route, expected: seam.route.replace(/^\//, '') },
    { label: 'langParameter', got: copy.langParameter, expected: seam.langParameter },
    { label: 'zoneParameter', got: copy.zoneParameter, expected: seam.zoneParameter },
    { label: 'field', got: copy.field, expected: seam.field },
    { label: 'topic', got: copy.topic, expected: seam.topic },
    { label: 'client', got: copy.client, expected: seam.client },
  ])
})

test('HOST-PARITY-05 ANSWER_ENVELOPE separator and prefix equal core\'s QUESTION_CARD', () => {
  const copy = constantOf(read.page(), 'ANSWER_ENVELOPE')
  const asks = read.asks()
  assertRows([
    { label: 'separator', got: copy.separator, expected: stringKeyOf(asks, 'QUESTION_CARD', 'envelopeSeparator') },
    { label: 'prefix', got: copy.prefix, expected: stringKeyOf(asks, 'QUESTION_CARD', 'answerPrefix') },
  ])
})

test('HOST-PARITY-06 HIDDEN_INPUT sources equal their owners', () => {
  const sources = constantOf(read.page(), 'HIDDEN_INPUT').sources
  // Core's PLUGIN_NOTICE_SOURCE spells its words through fishball-shared's WAKE_SOURCE.legacy, their one record.
  const notice = constantOf(read.notice(), 'PLUGIN_NOTICE_SOURCE', { WAKE_SOURCE: constantOf(read.wakeSource(), 'WAKE_SOURCE') })
  const ids = {
    pending: producerOf(read.wakeSource(), 'pendingRequest'),
    heartbeat: producerOf(read.wakeSource(), 'heartbeat'),
    taskboard: bare(read.taskboard(), 'NAMESPACE'),
  }
  const expected = [
    { kind: stringKeyOf(read.contracts(), 'MESSAGE', 'sourceKind') },
    { kind: notice.kind, pluginId: ids.pending },
    { kind: notice.kind, pluginId: ids.heartbeat },
    { kind: notice.kind, pluginId: ids.taskboard },
  ]
  assertRows(expected.map((want, i) => ({ label: `source ${i}`, got: sources[i], expected: want })).concat(
    [{ label: 'source count', got: sources.length, expected: expected.length }]))
})

test('HOST-PARITY-07 FRAME_READY equals the connector shell\'s copy of the contract', () => {
  assertRows([{ label: 'FRAME_READY', got: constantOf(read.page(), 'FRAME_READY'), expected: constantOf(read.shell(), 'FRAME_READY') }])
})

test('HOST-PARITY-08 the connector\'s UI_APPEARANCE takes exactly the main-session look\'s names: MAIN_APPEARANCE.icons, drawing and the keys of colors', () => {
  const accepted = constantOf(read.connectorUi(), 'UI_APPEARANCE')
  assertRows([
    { label: 'icons', got: accepted.icons, expected: appearanceMember('icons') },
    { label: 'drawing', got: accepted.drawing, expected: stringKeyOf(read.appearance(), 'MAIN_APPEARANCE', 'drawing') },
    { label: 'colors', got: accepted.colors, expected: Object.keys(appearanceMember('colors')) },
  ])
})

test('HOST-PARITY-09 the sidebar\'s projection keys equal core\'s, and its cards topic equals ui-seam\'s', () => {
  const sidebar = constantOf(read.page(), 'SIDEBAR')
  const activity = read.activity()
  assertRows([
    { label: 'SIDEBAR.activityKey', got: sidebar.activityKey, expected: stringKeyOf(activity, 'SESSION_ACTIVITY', 'key') },
    { label: 'SIDEBAR.failedKey', got: sidebar.failedKey, expected: stringKeyOf(activity, 'REPLY_FAILED', 'key') },
    { label: 'SIDEBAR.asks.topic', got: sidebar.asks.topic, expected: constantOf(read.seam(), 'SEAM_PAGE_STREAM').topic.asks },
  ])
})

test('HOST-PARITY-10 the Task board\'s pageHook, pageTheme and pageTile equal fishball-page\'s PAGE.root, AVATAR (iconAttr, themeVar, avatarVar) and DRAWN_ICON.dark', () => {
  const avatar = constantOf(read.page(), 'AVATAR')
  const board = sourceOf('amenities/taskboard/client.resources.js')
  const restated = (pattern) => pattern.exec(board)?.[1]
  assertRows([
    { label: 'root', got: restated(/\bpageHook: Object\.freeze\(\{ root: '([^']+)'/), expected: stringKeyOf(read.page(), 'PAGE', 'root') },
    { label: 'look', got: restated(/\bpageHook: Object\.freeze\(\{ [^}]*look: '([^']+)'/), expected: avatar.iconAttr },
    { label: 'theme', got: restated(/\bpageTheme: '([^']+)'/), expected: avatar.themeVar },
    ...['light', 'dark', 'darkMode'].map((key) => ({ label: 'tile ' + key, got: restated(new RegExp('\\bpageTile: Object\\.freeze\\(\\{[^}]*\\b' + key + ": '([^']+)'")), expected: key === 'darkMode' ? stringKeyOf(read.page(), 'DRAWN_ICON', 'dark') : avatar.avatarVar[key] })),
  ])
})
