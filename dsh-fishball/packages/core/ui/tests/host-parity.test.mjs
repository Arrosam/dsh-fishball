/**
 * HOST-PARITY (R3): every constant fishball-page's and fishball-ui's browser files restate must equal its
 * owner's export. One table per owner; a mismatch lists every row. Lives in fishball-ui's suite because
 * fishball-ui declares fishball-page and fishball-shared; a change inside fishball-page's folder is
 * its own workspace's, so see the report on selection.
 *
 * Rows whose owner has no public export yet (core's pending-requests pluginId, ANSWER_ENVELOPE, the
 * amenities' plugin ids, the connector's frame-ready wire value) are `todo` until the builder's hand-off
 * table names the export; they are listed so the gap is visible, not skipped silently.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { SEAM_BRAND } from 'fishball-shared/ui-seam'
import { assertRows, constantOf, sourceOf, stringKeyOf, uiFile } from './host/browser-constants.mjs'

const page = sourceOf('fishball-page/client')
const brand = uiFile('client.brand.js')
const uiClient = uiFile('client.js')

caseTest('HOST-PARITY-01', 'page → ui', 'fishball-ui restates fishball-page\'s PAGE.root and PAGE.brandControl exactly', () => {
  assertRows([
    { label: 'client.js pageRoot', got: stringKeyOf(uiClient, 'kit', 'pageRoot'), expected: stringKeyOf(page, 'PAGE', 'root') },
    { label: 'client.brand.js BRAND.controlAttribute', got: stringKeyOf(brand, 'BRAND', 'controlAttribute'), expected: stringKeyOf(page, 'PAGE', 'brandControl') },
  ])
})

caseTest('HOST-PARITY-02', 'brand → page', 'fishball-page\'s AVATAR.fish equals the brand chunk\'s BRAND.fish (viewBox, body, eye) and eye colour', () => {
  const avatar = constantOf(page, 'AVATAR')
  const fish = constantOf(brand, 'BRAND').fish
  const accent = constantOf(brand, 'BRAND').accent.fishball.color
  assert.equal(`0 0 ${avatar.fish.box.width} ${avatar.fish.box.height}`, fish.viewBox, 'viewBox')
  assert.equal(avatar.fish.body, fish.body, 'body path')
  assert.equal(avatar.fish.eye, fish.eye, 'eye path')
  assert.equal(avatar.fish.eyeColor, accent, 'eye colour')
})

caseTest('HOST-PARITY-03', 'seam → page, ui', 'AVATAR.brand and BRAND.theme equal fishball-shared\'s SEAM_BRAND (setting, styles, default)', () => {
  const avatar = constantOf(page, 'AVATAR').brand
  const theme = constantOf(brand, 'BRAND').theme
  assertRows([
    { label: 'AVATAR.brand.field', got: avatar.field, expected: SEAM_BRAND.setting },
    { label: 'AVATAR.brand.style', got: avatar.style, expected: SEAM_BRAND.style },
    { label: 'AVATAR.brand.default', got: avatar.default, expected: SEAM_BRAND.default },
    { label: 'BRAND.theme styles', got: { fishball: theme.fishball, deepseek: theme.deepseek }, expected: SEAM_BRAND.style },
    { label: 'BRAND.theme.default', got: theme.default, expected: SEAM_BRAND.default },
  ])
})

// Owners without a public export today: pending the builder's hand-off table (stage 2).
for (const [id, what] of [
  ['HOST-PARITY-04', 'HIDDEN_INPUT.sources equal their owners: core MESSAGE.sourceKind and PENDING_REQUESTS.pluginId, the heartbeat, taskboard and mail-triage plugin ids'],
  ['HOST-PARITY-05', 'ANSWER_ENVELOPE.separator and prefix equal core\'s asks constants'],
  ['HOST-PARITY-06', 'FRAME_READY equals the connector contract\'s frame-ready wire value'],
]) test(`${id} ${what}`, { todo: 'owner export named by the builder\'s hand-off' }, () => assert.fail('pending'))
