// The staged scalar settings (R4, PG-UC / PG-BVA): DSH's own form stages typed values, blocks Save on a
// draft the field's schema refuses, and Save writes them in one mutate at the revision read.
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FORMS, PAGE } from './constants.mjs'
import { openAmenitiesPage } from './page.mjs'
import { edit, formSave, inputOf, lastMutation, opened, openRow, press, row, setOp, unsetOp } from './steps.mjs'

const settingsOf = (kind) => FORMS.flatMap((f) => f.settings.filter((s) => s.kind === kind).map((s) => ({ ...s, row: f.row })))
const [interval, second] = settingsOf('number')
const [text] = settingsOf('text')

forEachVersion((sdk) => {
  // Exact field bounds belong to the member schema; one field exercises each refusing path of the parser.
  row(sdk, 'PG-BVA-01', interval.name, `min−1 (${interval.min - 1}), max+1 (${interval.max + 1}), a fraction and text each block Save`, async (t) => {
    const { p, v } = await opened(t, sdk, interval.row)
    for (const value of [interval.min - 1, interval.max + 1, interval.min + 0.5, 'fbtest']) {
      await edit(p, inputOf(v, interval.name), String(value))
      const save = formSave(p, v)
      assert.equal(save?.props.disabled, true, value + ' blocks Save')
      await press(p, save)
    }
    assert.deepEqual(p.host(interval.row).mutations, [], 'nothing written')
  })

  row(sdk, 'PG-UC-02', interval.row, 'closing discards the draft; Save batches min and max as Numbers at the read revision; reset unsets', async (t) => {
    const p = await openAmenitiesPage(t, { sdk })
    const draft = await openRow(p, interval.row)
    const original = inputOf(draft, interval.name).props.value
    await edit(p, inputOf(draft, interval.name), String(interval.max))
    draft.close()
    const v = await openRow(p, interval.row)
    assert.equal(inputOf(v, interval.name).props.value, original)
    assert.deepEqual(p.host(interval.row).mutations, [], 'discard must not write')
    await edit(p, inputOf(v, interval.name), String(interval.min))
    await edit(p, inputOf(v, second.name), String(second.max))
    await press(p, formSave(p, v))
    assert.equal(p.host(interval.row).mutations.length, 1)
    assert.deepEqual(lastMutation(p, interval.row).ops, [...setOp(interval.name, interval.min), ...setOp(second.name, second.max)])
    assert.equal(lastMutation(p, interval.row).expected, PAGE.firstRevision)
    await press(p, v.button(p.text(PAGE.key.reset), v.setting(interval.name))[0])
    await press(p, formSave(p, v))
    assert.deepEqual(lastMutation(p, interval.row).ops, unsetOp(interval.name))
    assert.equal(Object.hasOwn(p.host(interval.row).user, interval.name), false)
  })

  row(sdk, 'PG-UC-03', interval.name, 'a stored number emptied and saved is an unset', async (t) => {
    const { p, v } = await opened(t, sdk, interval.row, { users: { [interval.row]: { [interval.name]: interval.min } } })
    assert.equal(inputOf(v, interval.name).props.value, String(interval.min), 'shows the stored value')
    await edit(p, inputOf(v, interval.name), '')
    await press(p, formSave(p, v))
    assert.deepEqual(lastMutation(p, interval.row)?.ops, unsetOp(interval.name))
    assert.equal(Object.hasOwn(p.host(interval.row).user, interval.name), false)
  })

  row(sdk, 'PG-UC-03/04', text.name, 'a stored text value is shown; typed and saved, the field sets the string; emptied and saved, it is an unset', async (t) => {
    const stored = 'https://agent.example/fbtest-stored.json'
    const { p, v } = await opened(t, sdk, text.row, { users: { [text.row]: { [text.name]: stored } } })
    assert.equal(inputOf(v, text.name).props.value, stored, 'shows the stored value')
    await edit(p, inputOf(v, text.name), text.sample)
    await press(p, formSave(p, v))
    assert.deepEqual(lastMutation(p, text.row)?.ops, setOp(text.name, text.sample))
    await edit(p, inputOf(v, text.name), '')
    await press(p, formSave(p, v))
    assert.deepEqual(lastMutation(p, text.row)?.ops, unsetOp(text.name))
    assert.equal(Object.hasOwn(p.host(text.row).user, text.name), false)
  })
})
