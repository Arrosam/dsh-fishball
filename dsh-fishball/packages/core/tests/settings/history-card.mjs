/**
 * HISTORY-SIZE requirement 4, black box: core's settings page, General tab, holds a "History" card
 * (data-settings-card fb.card.history, marked data-fishball-history) with one staged number field "New session above"
 * (data-fishball-history-setting = thresholdMB, unit MB, placeholder 50, rule: a whole number >= 1) saved to
 * historyTrim.thresholdMB in one mutate through DSH's config form, as the notice journal card does.
 * Techniques: EP (stored / never set; the card on General only), DT (one Save: the op written), BVA (0 / 1, -1, 1.5).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { MARK, TAB, TABS, WORD } from './constants.mjs'
import { set, settingsPage } from './page.mjs'

const REQ = Object.freeze({
  card: 'fb.card.history',
  cardMark: 'data-fishball-history',
  fieldMark: 'data-fishball-history-setting',
  field: 'thresholdMB',
  title: 'History',
  label: 'New session above',
  unit: 'MB',
  placeholder: '50',
  path: Object.freeze(['historyTrim', 'thresholdMB']),
})
const text = (node) => (typeof node === 'string' ? node : (node?.children ?? []).map(text).join(''))

async function openCard(t, core = {}) {
  const page = await settingsPage(t, { core }, TAB.general)
  const node = () => page.card(REQ.card)
  const field = () => {
    const hits = page.within(node(), (n) => n.tag === 'input' && String(n.props[REQ.fieldMark]) === REQ.field)
    assert.equal(hits.length, 1, 'thresholdMB fields: ' + hits.length)
    return hits[0]
  }
  return { page, node, field, type: (value) => page.type(field(), value), save: () => page.press(page.control(node(), MARK.save)) }
}

export function registerHistoryCardCases() {
  caseTest('HIST-SET-EP-01', 'card and field', 'General holds one History card (data-fishball-history) with one number field "New session above" in MB, placeholder 50, empty or 50 when never set', async (t) => {
    const c = await openCard(t)
    const card = c.node()
    assert.ok(card.props[REQ.cardMark] !== undefined && card.props[REQ.cardMark] !== false, 'the card has no ' + REQ.cardMark)
    assert.ok(text(card).includes(REQ.title), 'no "' + REQ.title + '" title')
    assert.ok(text(card).includes(REQ.unit), 'no MB unit')
    assert.equal(c.page.field(card, REQ.label), c.field(), 'the field is not labelled "' + REQ.label + '"')
    assert.equal(String(c.field().props.placeholder), REQ.placeholder)
    // "placeholder/default 50": a never-set threshold shows nothing (the placeholder) or the default itself.
    assert.ok([undefined, '', REQ.placeholder].includes(c.field().props.value === undefined ? undefined : String(c.field().props.value)), 'a never-set threshold shows ' + c.field().props.value)
    assert.deepEqual(c.page.writes(), [], 'opening the card wrote a setting')
  })
  caseTest('HIST-SET-EP-01', 'stored value', 'a stored historyTrim.thresholdMB 7 is shown in the field', async (t) => {
    const c = await openCard(t, { historyTrim: { thresholdMB: 7 } })
    assert.equal(String(c.field().props.value), '7')
  })
  for (const tab of TABS.filter((x) => x.id !== TAB.general)) {
    caseTest('HIST-SET-EP-02', tab.id, 'the ' + tab.label + ' tab has no History card', async (t) => {
      const page = await settingsPage(t, {}, tab.id)
      assert.deepEqual(page.cards(REQ.card), [])
    })
  }
  for (const value of ['1', '200']) {
    caseTest('HIST-SET-DT-01', 'Save ' + value, 'typing ' + value + ' then Save is one mutate setting historyTrim.thresholdMB to ' + value + '; the card is clean and shows ' + WORD.saved, async (t) => {
      const c = await openCard(t)
      await c.type(value)
      assert.equal(c.page.dotted(c.node()), true, 'the edit did not mark the card dirty')
      await c.save()
      const writes = c.page.writes()
      assert.equal(writes.length, 1, JSON.stringify(writes))
      assert.deepEqual(writes[0].ops, [set(REQ.path, Number(value))])
      assert.equal(c.page.dotted(c.node()), false)
      assert.ok(c.page.saved(c.node()), 'no ' + WORD.saved)
    })
  }
  for (const value of ['0', '-1', '1.5']) {
    caseTest('HIST-SET-BVA-01', value, value + ' then Save -> nothing written; the phrase "' + WORD.invalid.n1 + '" under the field; the field is focused', async (t) => {
      const c = await openCard(t)
      await c.type(value)
      await c.save()
      assert.deepEqual(c.page.writes(), [])
      assert.deepEqual(c.page.phrases(c.node()), [WORD.invalid.n1])
      assert.deepEqual(c.page.focused(), [c.field().props.id])
    })
  }
}
