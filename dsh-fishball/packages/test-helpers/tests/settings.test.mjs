/**
 * fishball-test-helpers ./settings: DSH's settings service serves a row's volatile fields (EP: served, absent row) and
 * answers a save (DT: the ops' paths × the stored value above a live field → written or refused whole).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { importDsh } from '../dsh.mjs'
import { assertField, fieldsOf, servedNamespace, settingsWrite } from '../settings.mjs'

const ROW = Object.freeze({ id: 'fbtest-row', field: 'everySeconds', fallback: 30 })

test('HLP-SET-EP-01 a volatile number field is read back from the Config and served by DSH under the row id', async () => {
  const { default: Schema } = await importDsh('schemastery')
  const Config = Schema.object({ [ROW.field]: Schema.natural().default(ROW.fallback).description('fbtest').volatile() })
  assertField(fieldsOf(Config)[ROW.field], { type: 'number', volatile: true, default: ROW.fallback, description: 'fbtest' }, ROW.field)
  const served = await servedNamespace({ id: ROW.id, Config })
  assert.equal(served?.ns, ROW.id)
})

const set = (path, value) => ({ op: 'set', path, value })
/** `plain` is an ordinary object holding a live leaf and an ordinary one; `live` is an object live as a whole. */
const WRITE_ROWS = Object.freeze([
  { row: 1, why: 'a live leaf', ops: [set(['plain', 'leaf'], 'new')], stored: { plain: { leaf: 'new', fixed: 'f' } } },
  { row: 2, why: 'two live paths', ops: [set(['plain', 'leaf'], 'new'), set(['live', 'part'], 'p')], stored: { plain: { leaf: 'new', fixed: 'f' }, live: { part: 'p' } } },
  { row: 3, why: 'a live object, whole', ops: [set(['live'], { part: 'p' })], stored: { plain: { leaf: 'old', fixed: 'f' }, live: { part: 'p' } } },
  { row: 4, why: 'the object above a live leaf', ops: [set(['plain'], { leaf: 'new' })], refused: 'plain' },
  { row: 5, why: 'an ordinary leaf', ops: [set(['plain', 'fixed'], 'new')], refused: 'plain.fixed' },
  { row: 6, why: 'an unknown field', ops: [set(['nowhere'], 1)], refused: 'nowhere' },
  { row: 7, why: 'a live leaf, then one refused path', ops: [set(['plain', 'leaf'], 'new'), set(['nowhere'], 1)], refused: 'nowhere' },
  { row: 8, why: 'a live path beside a stored text where the object belongs', raw: { plain: 'text' }, ops: [set(['live', 'part'], 'p')], refused: 'plain' },
])
test('HLP-SET-DT-01 settingsWrite answers as DSH does: every path under a volatile node is written; one other path refuses the whole save and leaves the stored config', async () => {
  const { default: Schema } = await importDsh('schemastery')
  const Config = Schema.object({
    plain: Schema.object({ leaf: Schema.string().volatile(), fixed: Schema.string() }).loose(),
    live: Schema.object({ part: Schema.string() }).volatile(),
  })
  for (const { row, why, raw = { plain: { leaf: 'old', fixed: 'f' } }, ops, stored = raw, refused } of WRITE_ROWS) {
    const answer = await settingsWrite({ id: ROW.id, Config, raw, ops })
    const label = 'row ' + row + ', ' + why
    assert.equal(answer.ok, refused === undefined, label + ': ' + answer.error)
    if (refused) assert.equal(answer.error, `Config field "${refused}" is not volatile`, label)
    assert.deepEqual(answer.config, stored, label)
  }
})
