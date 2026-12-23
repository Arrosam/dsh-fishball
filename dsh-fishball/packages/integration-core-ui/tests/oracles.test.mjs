// The suite's own pass conditions, checked without a DSH: each input below once passed an older,
// weaker check while breaking the contract it stood for (R3 review findings 1, 2 and 8).
import assert from 'node:assert/strict'
import test from 'node:test'
import { ROW_STATE, rowsNotIn } from './support/rows.mjs'

const MARKUP_TAG = /<([a-z][\w-]*)/gi
import { markupElements } from './asks/cases.mjs'
import { ASK } from './asks/constants.mjs'
import { assertEmptyStrip } from './system/model-strip.mjs'

test('row state: a guard or picker the probe does not find is neither off nor back on', () => {
  const rows = [{ id: 'listed-off', present: true, disabled: true, active: false }, { id: 'missing', present: false, disabled: false, active: false }]
  assert.deepEqual(rowsNotIn(rows, ['listed-off', 'missing', 'unlisted'], ROW_STATE.off), ['missing', 'unlisted'])
  assert.deepEqual(rowsNotIn(rows, ['missing', 'unlisted'], ROW_STATE.running), ['missing', 'unlisted'])
  assert.deepEqual(rowsNotIn([{ id: 'idle', present: true, disabled: false, active: false }], ['idle'], ROW_STATE.running), ['idle'])
  assert.deepEqual(rowsNotIn(rows, ['missing', 'unlisted'], ROW_STATE.absent), [])
  // DSH's base `rows` op has no `active`: judging it there is a mismatch, not a pass.
  assert.deepEqual(rowsNotIn([{ id: 'base', present: true, disabled: false }], ['base'], ROW_STATE.stopped), ['base'])
})
test('strip: an off frame, or one listing a target, is not the standalone empty strip', () => {
  const frame = { on: true, title: 'Fishball', empty: 'No DSH yet', notices: [], targets: [], words: {}, mainIcon: null, mainIconBoard: 'absent' }
  assertEmptyStrip(frame)
  for (const wrong of [{ on: false }, { targets: [{ targetId: 't' }] }, { empty: '' }, { empty: null }]) {
    assert.throws(() => assertEmptyStrip({ ...frame, ...wrong }), JSON.stringify(wrong))
  }
})
test('markup: the fixture markup names only inert custom tags, so an element it creates is never one the dock draws', () => {
  const named = [ASK.fixture.markupQuestion, ASK.fixture.markupHeader, ASK.fixture.markupOption].flatMap((text) => [...text.matchAll(MARKUP_TAG)].map((m) => m[1]))
  assert.ok(named.length > 0, 'the fixture holds no markup')
  // A custom element name needs a hyphen; no HTML element the dock could draw has one.
  assert.deepEqual(named.filter((tag) => !ASK.markupTags.includes(tag) || !tag.includes('-')), [])
  assert.deepEqual(markupElements(['div', 'b', 'i', 'fbtest-markup-h', 'button']), ['fbtest-markup-h'])
})