// The suite's own pass conditions, checked without a DSH: each input below once passed an older,
// weaker check while breaking the contract it stood for (R3 review findings 1, 2 and 8).
import assert from 'node:assert/strict'
import test from 'node:test'
import { ROW_STATE, rowsNotIn } from './support/rows.mjs'
import { markupElements } from './asks/cases.mjs'
import { assertEmptyStrip } from './system/model-strip.mjs'

test('row state: a guard or picker the probe does not find is neither off nor back on', () => {
  const rows = [{ id: 'listed-off', present: true, disabled: true, active: false }, { id: 'missing', present: false, disabled: false, active: false }]
  assert.deepEqual(rowsNotIn(rows, ['listed-off', 'missing', 'unlisted'], ROW_STATE.off), ['missing', 'unlisted'])
  assert.deepEqual(rowsNotIn(rows, ['missing', 'unlisted'], ROW_STATE.running), ['missing', 'unlisted'])
  assert.deepEqual(rowsNotIn([{ id: 'idle', present: true, disabled: false, active: false }], ['idle'], ROW_STATE.running), ['idle'])
  assert.deepEqual(rowsNotIn(rows, ['missing', 'unlisted'], ROW_STATE.absent), [])
})
test('strip: an off frame, or one listing a target, is not the standalone empty strip', () => {
  const frame = { on: true, title: 'Fishball', empty: 'No DSH yet', notices: [], targets: [], words: {}, brandStyle: {} }
  assertEmptyStrip(frame)
  for (const wrong of [{ on: false }, { targets: [{ targetId: 't' }] }, { empty: '' }, { empty: null }]) {
    assert.throws(() => assertEmptyStrip({ ...frame, ...wrong }), JSON.stringify(wrong))
  }
})
test('markup: an element the markup creates counts even where the dock draws its own tags', () => {
  assert.deepEqual(markupElements(['div', 'b', 'i', 'fbtest-markup-h', 'button']), ['fbtest-markup-h'])
})
