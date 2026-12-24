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
import { assertRows, constantOf, sourceOf, stringKeyOf } from './support/source-constants.mjs'

const PKG = 'dsh-fishball/packages/'
const read = {
  page: () => sourceOf(PKG + 'core/ui/fishball-page/client.js'),
  uiClient: () => sourceOf(PKG + 'core/ui/client.js'),
  brand: () => sourceOf(PKG + 'core/ui/client.brand.js'),
  seam: () => sourceOf(PKG + 'shared/ui-seam.js'),
  asks: () => sourceOf(PKG + 'core/src/asks/constants.js'),
  messageTool: () => sourceOf(PKG + 'core/src/manager/message-tools.js'),
  contracts: () => sourceOf(PKG + 'core/contracts/constants.js'),
  notice: () => sourceOf(PKG + 'core/src/manager/notice-source.js'),
  pending: () => sourceOf(PKG + 'core/src/manager/pending-requests.js'),
  heartbeat: () => sourceOf('amenities/heartbeat/src/constants.js'),
  taskboard: () => sourceOf('amenities/taskboard/src/constants/host.js'),
  mailTriage: () => sourceOf('amenities/mail-triage/src/config-values.js'),
  shell: () => sourceOf('dsh-connector/packages/dsh-connector/ui/src/client/client.shell.js'),
}
/** `const NAME = 'literal'` (a bare string constant). */
const bare = (source, name) => new RegExp(`\\bconst ${name} = '([^']*)'`).exec(source)?.[1]

test('HOST-PARITY-01 fishball-ui restates fishball-page\'s PAGE.root and PAGE.brandControl', () => {
  const page = read.page()
  assertRows([
    { label: 'client.js kit.pageRoot', got: stringKeyOf(read.uiClient(), 'kit', 'pageRoot'), expected: stringKeyOf(page, 'PAGE', 'root') },
    { label: 'client.brand.js BRAND.controlAttribute', got: stringKeyOf(read.brand(), 'BRAND', 'controlAttribute'), expected: stringKeyOf(page, 'PAGE', 'brandControl') },
  ])
})

test('HOST-PARITY-02 fishball-page\'s AVATAR.fish equals the brand chunk\'s BRAND.fish and eye colour', () => {
  const avatar = constantOf(read.page(), 'AVATAR')
  const brand = constantOf(read.brand(), 'BRAND')
  assertRows([
    { label: 'viewBox', got: `0 0 ${avatar.fish.box.width} ${avatar.fish.box.height}`, expected: brand.fish.viewBox },
    { label: 'body', got: avatar.fish.body, expected: brand.fish.body },
    { label: 'eye', got: avatar.fish.eye, expected: brand.fish.eye },
    { label: 'eyeColor', got: avatar.fish.eyeColor, expected: brand.accent.fishball.color },
  ])
})

test('HOST-PARITY-03 AVATAR.brand, BRAND.theme(s) equal ui-seam\'s SEAM_BRAND; the namespace is core\'s package name', () => {
  const seam = constantOf(read.seam(), 'SEAM_BRAND')
  const avatar = constantOf(read.page(), 'AVATAR').brand
  const brand = constantOf(read.brand(), 'BRAND')
  const core = JSON.parse(sourceOf(PKG + 'core/package.json')).name
  assertRows([
    { label: 'AVATAR.brand.field', got: avatar.field, expected: seam.setting },
    { label: 'AVATAR.brand.style', got: avatar.style, expected: seam.style },
    { label: 'AVATAR.brand.default', got: avatar.default, expected: seam.default },
    { label: 'AVATAR.brand.namespace', got: avatar.namespace, expected: core },
    { label: 'BRAND.theme styles', got: { fishball: brand.theme.fishball, deepseek: brand.theme.deepseek }, expected: seam.style },
    { label: 'BRAND.theme.default', got: brand.theme.default, expected: seam.default },
    { label: 'BRAND.themes', got: brand.themes, expected: Object.values(seam.style) },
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
  const notice = constantOf(read.notice(), 'PLUGIN_NOTICE_SOURCE')
  const ids = {
    pending: stringKeyOf(read.pending(), 'PENDING_REQUESTS', 'pluginId'),
    heartbeat: bare(read.heartbeat(), 'NAMESPACE'),
    taskboard: bare(read.taskboard(), 'NAMESPACE'),
    mail: bare(read.mailTriage(), 'PLUGIN_ID'),
  }
  const expected = [
    { kind: stringKeyOf(read.contracts(), 'MESSAGE', 'sourceKind') },
    { kind: notice.kind, pluginId: ids.pending },
    { kind: notice.kind, pluginId: ids.heartbeat },
    { kind: notice.kind, pluginId: ids.taskboard },
    { kind: notice.kind, form: notice.form, pluginId: ids.mail },
  ]
  assertRows(expected.map((want, i) => ({ label: `source ${i}`, got: sources[i], expected: want })).concat(
    [{ label: 'source count', got: sources.length, expected: expected.length }]))
})

test('HOST-PARITY-07 FRAME_READY equals the connector shell\'s copy of the contract', () => {
  assertRows([{ label: 'FRAME_READY', got: constantOf(read.page(), 'FRAME_READY'), expected: constantOf(read.shell(), 'FRAME_READY') }])
})

test('HOST-PARITY-08 fishball-page MESSAGE quote keys and meta equal MESSAGE_TOOL', () => {
  const copy = constantOf(read.page(), 'MESSAGE')
  const owner = read.messageTool()
  assertRows([
    { label: 'quoteArgument', got: copy.quoteArgument, expected: stringKeyOf(owner, 'MESSAGE_TOOL', 'quoteArgument') },
    { label: 'quoteMessageIdArgument', got: copy.quoteMessageIdArgument, expected: stringKeyOf(owner, 'MESSAGE_TOOL', 'quoteMessageIdArgument') },
    { label: 'quoteMeta', got: copy.quoteMeta, expected: stringKeyOf(owner, 'MESSAGE_TOOL', 'quoteMeta') },
  ])
})
