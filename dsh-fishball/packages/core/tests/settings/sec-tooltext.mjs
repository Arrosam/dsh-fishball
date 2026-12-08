/**
 * SEC-M1 requirement 8, black box: the Connections tab holds a "Target tool text" card with two staged number fields
 * (`data-fishball-tool-text-setting` = descriptionChars / schemaChars): rules ≥ 0 and ≥ 1, placeholders 2000 and 8000,
 * saved to `toolText.*` in one mutate. An emptied field is not tested: the requirement is silent. The wake card (same
 * helper after the refactor) still behaves as before: SET4-STG-* in staged.mjs.
 * Techniques: BVA (descriptionChars -1 / 0, schemaChars 0 / 1), EP (non-integer), DT (one Save: the ops written).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { MARK, TAB, WORD } from './constants.mjs'
import { set, settingsPage } from './page.mjs'

const REQ = Object.freeze({
  title: 'Target tool text',
  mark: 'data-fishball-tool-text-setting',
  fields: Object.freeze({ descriptionChars: ['toolText', 'descriptionChars'], schemaChars: ['toolText', 'schemaChars'] }),
  placeholders: Object.freeze({ descriptionChars: '2000', schemaChars: '8000' }),
})
const text = (node) => (typeof node === 'string' ? node : (node?.children ?? []).map(text).join(''))

async function openCard(t, core = {}) {
  const page = await settingsPage(t, { core }, TAB.connections)
  const node = () => {
    const hits = page.cards(undefined).filter((card) => text(card).includes(REQ.title))
    assert.equal(hits.length, 1, 'the Connections tab has ' + hits.length + ' "' + REQ.title + '" cards')
    return hits[0]
  }
  const field = (name) => {
    const hits = page.within(node(), (n) => n.tag === 'input' && String(n.props[REQ.mark]) === name)
    assert.equal(hits.length, 1, 'field ' + name + ': ' + hits.length)
    return hits[0]
  }
  return { page, node, field, type: (name, value) => page.type(field(name), value), save: () => page.press(page.control(node(), MARK.save)) }
}
const sameOps = (actual, expected) => {
  const key = (op) => op.path.join('.')
  assert.deepEqual([...actual].sort((a, b) => key(a).localeCompare(key(b))), [...expected].sort((a, b) => key(a).localeCompare(key(b))))
}

export function registerSecToolTextSettingsCases() {
  caseTest('SEC-M1-SET-EP-01', 'card, fields and placeholders', 'the Connections tab holds one "Target tool text" card with two number fields whose placeholders are 2000 and 8000; they show the stored values', async (t) => {
    const empty = await openCard(t)
    for (const [name, placeholder] of Object.entries(REQ.placeholders)) assert.equal(String(empty.field(name).props.placeholder), placeholder, name)
    const stored = await openCard(t, { toolText: { descriptionChars: 123, schemaChars: 4567 } })
    assert.equal(String(stored.field('descriptionChars').props.value), '123')
    assert.equal(String(stored.field('schemaChars').props.value), '4567')
  })

  caseTest('SEC-M1-SET-DT-01', 'Save writes both fields', 'editing both fields then Save is one mutate setting toolText.descriptionChars and toolText.schemaChars; the card is clean and shows ✓ Saved', async (t) => {
    const c = await openCard(t)
    await c.type('descriptionChars', '0')
    await c.type('schemaChars', '1')
    await c.save()
    assert.equal(c.page.writes().length, 1, JSON.stringify(c.page.writes()))
    sameOps(c.page.writes()[0].ops, [set(REQ.fields.descriptionChars, 0), set(REQ.fields.schemaChars, 1)])
    assert.equal(c.page.dotted(c.node()), false)
    assert.ok(c.page.saved(c.node()), 'no ✓ Saved')
  })
  for (const [part, name, value, phrase] of [
    ['descriptionChars -1', 'descriptionChars', '-1', WORD.invalid.n0],
    ['descriptionChars 1.5', 'descriptionChars', '1.5', WORD.invalid.n0],
    ['schemaChars 0', 'schemaChars', '0', WORD.invalid.n1],
    ['schemaChars -1', 'schemaChars', '-1', WORD.invalid.n1],
    ['schemaChars 2.5', 'schemaChars', '2.5', WORD.invalid.n1],
  ]) {
    caseTest('SEC-M1-SET-BVA-01', part, `${part} then Save → nothing written; the phrase "${phrase}" under the field; the field is focused`, async (t) => {
      const c = await openCard(t)
      await c.type(name, value)
      await c.save()
      assert.deepEqual(c.page.writes(), [])
      assert.deepEqual(c.page.phrases(c.node()), [phrase])
      assert.deepEqual(c.page.focused(), [c.field(name).props.id])
    })
  }
}
