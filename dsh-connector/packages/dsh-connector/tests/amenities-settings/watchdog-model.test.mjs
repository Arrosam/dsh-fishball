// Watchdog's dedicated model selector (PG-MD-*): a select over DSH's live model catalog that writes
// `{provider, model, reasoningEffort?}` at once, and whose empty option unsets the field.
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { CATALOG, PAGE } from './constants.mjs'
import { textOf } from './page.mjs'
import { edit, lastMutation, opened, row, setOp, unsetOp } from './steps.mjs'

const WD_ROW = 'dsh-connector-watchdog'
const MODEL_FIELD = 'model'
const choiceVal = (sel) => JSON.stringify([sel.provider, sel.model, sel.reasoningEffort ?? null])
const pick = (p, v, value) => edit(p, v.select(MODEL_FIELD), value)
const emptyOption = (v) => v.options(v.select(MODEL_FIELD)).find((o) => o.props.value === '')

forEachVersion((sdk) => {
  row(sdk, 'PG-MD-EP-01', 'options', 'model selector defaults to disabled (empty) and lists plain + per-effort catalog models in en and zh', async (t) => {
    for (const lang of [PAGE.lang.en, PAGE.lang.zh]) {
      const { p, v } = await opened(t, sdk, WD_ROW, { lang })
      assert.equal(v.select(MODEL_FIELD).props.value, '', 'unset by default')
      const opts = v.options(v.select(MODEL_FIELD)).map((o) => [o.props.value, textOf(o)])
      assert.deepEqual(opts, [
        ['', p.text(PAGE.key.modelDisabled, lang)],
        [choiceVal(CATALOG.plainSelection), 'Cheap / Mini'],
        [choiceVal(CATALOG.effortSelection), 'Cheap / Mini Reason · Low'],
        [choiceVal({ ...CATALOG.effortSelection, reasoningEffort: 'high' }), 'Cheap / Mini Reason · High'],
      ])
    }
  })

  row(sdk, 'PG-MD-UC-01', 'select switch clear', 'selecting a plain model, switching to an effort model and disabling each write immediately', async (t) => {
    const { p, v } = await opened(t, sdk, WD_ROW)
    const host = p.host(WD_ROW)
    for (const selection of [CATALOG.plainSelection, CATALOG.effortSelection]) {
      await pick(p, v, choiceVal(selection))
      assert.deepEqual(lastMutation(p, WD_ROW)?.ops, setOp(MODEL_FIELD, selection))
      assert.deepEqual(host.user[MODEL_FIELD], selection)
    }
    assert.equal(v.select(MODEL_FIELD).props.value, choiceVal(CATALOG.effortSelection))
    await pick(p, v, '')
    assert.deepEqual(lastMutation(p, WD_ROW)?.ops, unsetOp(MODEL_FIELD))
    assert.equal(Object.hasOwn(host.user, MODEL_FIELD), false)
    assert.equal(v.select(MODEL_FIELD).props.value, '')
    assert.equal(host.mutations.length, 3)
  })

  row(sdk, 'PG-MD-DT-01', 'inherited', 'over an inherited model the empty option names that model (en, zh) instead of "Disabled"; clearing the override re-inherits it', async (t) => {
    for (const lang of [PAGE.lang.en, PAGE.lang.zh]) {
      const { p, v } = await opened(t, sdk, WD_ROW, { lang, inherited: { [WD_ROW]: { [MODEL_FIELD]: CATALOG.plainSelection } }, users: { [WD_ROW]: { [MODEL_FIELD]: CATALOG.effortSelection } } })
      const inheritedLabel = p.text(PAGE.key.modelInherited, lang)?.replace('{model}', 'Cheap / Mini')
      assert.equal(v.select(MODEL_FIELD).props.value, choiceVal(CATALOG.effortSelection), 'the override is shown')
      assert.equal(textOf(emptyOption(v)), inheritedLabel, lang + ': the empty option names the inherited model')
      await pick(p, v, '')
      assert.deepEqual(lastMutation(p, WD_ROW)?.ops, unsetOp(MODEL_FIELD))
      assert.equal(v.select(MODEL_FIELD).props.value, choiceVal(CATALOG.plainSelection), 'the inherited model is effective again')
      assert.equal(textOf(emptyOption(v)), inheritedLabel, lang + ': still names it after the unset')
    }
  })

  row(sdk, 'PG-MD-DT-01', 'stale-saved', 'a saved model missing from the catalog stays selected with a readable fallback label and can still be cleared', async (t) => {
    const { p, v } = await opened(t, sdk, WD_ROW, { users: { [WD_ROW]: { [MODEL_FIELD]: CATALOG.staleSelection } } })
    const staleVal = choiceVal(CATALOG.staleSelection)
    assert.equal(v.select(MODEL_FIELD).props.value, staleVal)
    assert.equal(textOf(v.options(v.select(MODEL_FIELD)).find((o) => o.props.value === staleVal)), 'removed / old-mini · medium')
    await pick(p, v, '')
    assert.deepEqual(lastMutation(p, WD_ROW)?.ops, unsetOp(MODEL_FIELD))
  })

  row(sdk, 'PG-MD-ST-01', 'catalog-states', 'missing/failed/empty catalog shows status note without breaking other settings; refused save shows alert', async (t) => {
    for (const [label, remoteSession, key] of [
      ['absent remote.session', null, PAGE.key.modelFailed],
      ['rejected modelCatalog', { modelCatalog: async () => { throw new Error('boom') } }, PAGE.key.modelFailed],
      ['empty catalog', { modelCatalog: async () => ({ ok: true, value: CATALOG.empty }) }, PAGE.key.modelNone],
    ]) {
      const { p, v } = await opened(t, sdk, WD_ROW, { remoteSession })
      assert.ok(v.statuses().some((s) => textOf(s).includes(p.text(key))), label + ': status note shown')
      assert.ok(v.inputs().length > 0, label + ': scalar settings still rendered')
    }
    const { p, v } = await opened(t, sdk, WD_ROW)
    p.refuseNext(WD_ROW)
    await pick(p, v, choiceVal(CATALOG.plainSelection))
    assert.ok(v.alerts().some((a) => textOf(a).includes(p.text(PAGE.key.modelSaveFailed))), 'refused save shows alert')
    assert.equal(Object.hasOwn(p.host(WD_ROW).user, MODEL_FIELD), false, 'refused choice was not stored')
    assert.equal(v.select(MODEL_FIELD).props.value, '', 'refused choice was not applied')
  })
})
