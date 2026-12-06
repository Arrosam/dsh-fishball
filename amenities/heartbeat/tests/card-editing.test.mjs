// Requirements 2 and 3 (settings redesign): editing fishball-heartbeat's staged card. The three numbers are staged
// together; Save writes only the changed fields in one form.mutate (an emptied field unset); an invalid value shows
// a phrase under its field and writes nothing; edits report dirty to the host's registry with their discard.
// Techniques: EP (stored → shown), BVA (each field's bounds), DT (edits → the one mutate), ST (dirty → discard).
import assert from 'node:assert/strict'
import { CARD, FIELD, cardCase, openCard, set, show, unset } from './support/card.mjs'

const STORED = Object.freeze({ intervalSeconds: 240, maxConsecutive: 3, compactThresholdTokens: 300_000 })
/** Per field: invalid texts (below the minimum, above the max timer, a fraction, text) and the accepted bounds. */
const BOUNDS = Object.freeze({
  interval: Object.freeze({ invalid: ['0', String(CARD.maxTimerSeconds + 1), '1.5', 'x'], valid: [1, CARD.maxTimerSeconds] }),
  inARow: Object.freeze({ invalid: ['0', '1.5', 'x'], valid: [1] }),
  compact: Object.freeze({ invalid: ['0', '1.5', 'x'], valid: [1] }),
})
const byPath = (ops) => [...ops].sort((a, b) => a.path[0].localeCompare(b.path[0]))

cardCase('HB-CARD-EP-03', 'shown', 'the stored numbers are shown; with no own value Compact above is empty with ' + CARD.compactDefault + ' as placeholder', async (t) => {
  const { input } = await openCard(t, { user: { intervalSeconds: STORED.intervalSeconds, maxConsecutive: STORED.maxConsecutive } })
  assert.deepEqual(Object.keys(FIELD).map((f) => input(f).props.value), [String(STORED.intervalSeconds), String(STORED.maxConsecutive), ''])
  assert.equal(input('compact').props.placeholder, String(CARD.compactDefault))
})

for (const [field, { invalid, valid }] of Object.entries(BOUNDS)) {
  cardCase('HB-CARD-BVA-01', field, FIELD[field].label + ': ' + show(invalid) + ' then Save → a phrase under the field, nothing written', async (t) => {
    const { page, view, card, input } = await openCard(t)
    for (const text of invalid) {
      await view.type(input(field), text)
      await view.save(card())
      assert.equal(view.phrases(card()).length, 1, show(text) + ' phrases ' + show(view.phrases(card())))
      assert.equal(input(field).props['aria-invalid'], true, show(text) + ' marks its field')
    }
    assert.deepEqual(page.writes(), [])
  })
  cardCase('HB-CARD-BVA-02', field, FIELD[field].label + ': ' + show(valid) + ' are each saved as a number', async (t) => {
    const { page, view, card, input } = await openCard(t)
    for (const value of valid) {
      await view.type(input(field), String(value))
      await view.save(card())
      assert.deepEqual(page.writes().at(-1), { ns: CARD.row, ops: [set(field, value)] })
    }
    assert.deepEqual([page.writes().length, view.phrases(card())], [valid.length, []])
  })
}

// [edits, the one mutate's ops]: unchanged fields are left out; an emptied field (a timer, the defaulted one) is unset.
for (const [edits, ops] of [
  [{ inARow: '4' }, [set('inARow', 4)]],
  [{ interval: '', compact: '' }, [unset('interval'), unset('compact')]],
  [{ interval: '60', inARow: '1', compact: '1000' }, [set('interval', 60), set('inARow', 1), set('compact', 1000)]],
]) {
  cardCase('HB-CARD-DT-02', Object.keys(edits).join('+'), show(edits) + ' then Save → one mutate ' + show(ops) + '; clean, ✓ Saved', async (t) => {
    const { page, view, card, input } = await openCard(t, { user: STORED })
    for (const [field, text] of Object.entries(edits)) await view.type(input(field), text)
    await view.save(card())
    assert.equal(page.writes().length, 1, show(page.writes()))
    assert.deepEqual(byPath(page.writes()[0].ops), byPath(ops))
    assert.equal(view.saved(card()), true, 'no ✓ Saved')
    assert.equal(view.saveButton(card()), undefined, 'the footer stays')
  })
}

cardCase('HB-CARD-ST-02', 'dirty → discard', 'an edit reports dirty to the registry (Discard / Save shown, nothing written); the card\'s Discard and the registry\'s discard each restore the stored value and report clean', async (t) => {
  const { page, view, card, input } = await openCard(t, { user: STORED })
  const stored = String(STORED.maxConsecutive)
  for (const discard of [() => view.press(view.discardButton(card())), async () => { page.discardOf(Object.keys(page.dirty())[0])(); await page.settled() }]) {
    await view.type(input('inARow'), '9')
    const ids = Object.keys(page.dirty())
    assert.equal(ids.length, 1, 'one reporting card')
    assert.deepEqual([page.dirty()[ids[0]], Boolean(view.saveButton(card())), Boolean(view.discardButton(card()))], [true, true, true])
    await discard()
    assert.deepEqual([input('inARow').props.value, page.dirty()[ids[0]], Boolean(view.saveButton(card()))], [stored, false, false])
  }
  assert.deepEqual(page.writes(), [])
})
