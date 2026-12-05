// Requirement 4 (settings redesign): the consultant card's model select. Unset '—' turns the consultant off; the
// effort control shows only for a model that offers efforts; every choice is saved at once through the row's form
// (✓ Saved, no staged footer); a save DSH refuses or that fails shows the failure line instead.
// Techniques: EP (stored → shown), DT (stored × choice → the one write), DT E1 (refused / failed save).
import assert from 'node:assert/strict'
import { CARD, EFFORT, MODEL, cardCase, openCard, show } from './support/card.mjs'

const THINK = Object.freeze({ ...MODEL['m-think'].route, reasoningEffort: EFFORT.ids[0] })
const write = (op, value) => ({ ns: CARD.row, ops: [op === 'set' ? { op, path: [CARD.field], value } : { op, path: [CARD.field] }] })

// [stored, shown model label, effort control shown with this effort (or null: no control)]
for (const [part, model, label, effort] of [
  ['unset', undefined, CARD.unset.label, null],
  ['with efforts', THINK, MODEL['m-think'].label, THINK.reasoningEffort],
  ['no efforts', MODEL['m-plain'].route, MODEL['m-plain'].label, null],
]) {
  cardCase('CO-CARD-EP-01', part, 'stored ' + show(model) + ' → the select shows ' + show(label) + ', effort ' + show(effort), async (t) => {
    const c = await openCard(t, { model })
    assert.equal(c.chosen(), label)
    assert.equal(c.effort()?.props.value ?? null, effort)
  })
}

// [stored, the user's choice (select label or effort name), the one write]
for (const [part, model, choose, expected] of [
  ['pick a model with efforts', undefined, (c) => c.pick(MODEL['m-think'].label), (w) => {
    const { reasoningEffort } = w.ops[0].value ?? {}
    assert.deepEqual(w, write('set', { ...MODEL['m-think'].route, reasoningEffort }), 'the model with one of its efforts')
    assert.ok(EFFORT.ids.includes(reasoningEffort), 'an offered effort: ' + show(w.ops[0].value))
  }],
  ['pick a model without efforts', THINK, (c) => c.pick(MODEL['m-plain'].label), (w) => assert.deepEqual(w, write('set', MODEL['m-plain'].route))],
  ['pick — (off)', THINK, (c) => c.pick(CARD.unset.label), (w) => assert.deepEqual(w, write('unset'))],
  ['pick another effort', THINK, (c) => c.view.pick(c.effort(), EFFORT.names[1]), (w) => assert.deepEqual(w, write('set', { ...THINK, reasoningEffort: EFFORT.ids[1] }))],
]) {
  cardCase('CO-CARD-DT-01', part, 'stored ' + show(model) + ', ' + part + ' → one write at once, ✓ Saved, no Save footer', async (t) => {
    const c = await openCard(t, { model })
    await choose(c)
    assert.equal(c.page.writes().length, 1, show(c.page.writes()))
    expected(c.page.writes()[0])
    assert.equal(c.view.saved(c.card()), true, 'no ✓ Saved')
    assert.deepEqual([c.view.saveButton(c.card()), c.view.phrases(c.card())], [undefined, []])
  })
}

cardCase('CO-CARD-ST-01', 'effort follows the model', 'picking a model with efforts shows the effort control; picking one without hides it', async (t) => {
  const c = await openCard(t)
  assert.equal(c.effort(), undefined, 'unset')
  await c.pick(MODEL['m-think'].label)
  assert.ok(c.effort(), 'with efforts')
  await c.pick(MODEL['m-plain'].label)
  assert.equal(c.effort(), undefined, 'without efforts')
})

for (const [part, answer] of [['refused', false], ['failed', 'reject']]) {
  cardCase('CO-CARD-DT-02', part, 'a ' + part + ' save shows the failure line and no ✓ Saved; the next accepted save clears it', async (t) => {
    const c = await openCard(t, { model: THINK })
    c.page.world.mutateAnswer = answer
    await c.pick(CARD.unset.label)
    assert.deepEqual([c.view.saved(c.card()), c.view.phrases(c.card()).length], [false, 1])
    c.page.world.mutateAnswer = true
    await c.pick(CARD.unset.label)
    assert.deepEqual([c.view.saved(c.card()), c.view.phrases(c.card())], [true, []])
  })
}
