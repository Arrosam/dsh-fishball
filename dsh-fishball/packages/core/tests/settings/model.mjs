/**
 * FOLLOWMODEL, the General settings model/effort control: it reads and writes the hosting DSH's default
 * model through DSH's own `agent-default-model` config form (fields provider, model, reasoningEffort),
 * never fishball-core's namespace (whose stale model value, if any, is ignored). It offers no unset/"use
 * DSH default" choice; the stored DSH default always shows. On a model change an effort the new model
 * supports is kept, otherwise the catalog default (or first supported) effort is used, and the effort
 * select is absent when the model advertises no effort. The controls' labels are localized in English
 * and Chinese.
 *
 * Techniques: EP (DSH default with/without reasoning, stale core model, failed catalog), DT (choice ×
 * written default × effort outcome, no unset option), ST (choose model/effort → form mutate → shown),
 * EP locale en/zh.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CARD, CATALOG, CORE, DSH, MARK, TAB } from './constants.mjs'
import { settingsPage, textOf } from './page.mjs'

const [GROUP] = CATALOG.groups
const ALPHA = Object.freeze({ provider: GROUP.id, model: GROUP.models[0].id, name: GROUP.models[0].name })
const BETA = Object.freeze({ provider: GROUP.id, model: GROUP.models[1].id, name: GROUP.models[1].name, efforts: GROUP.models[1].reasoning.efforts, defaultEffort: GROUP.models[1].reasoning.defaultEffort })
const NS = DSH.defaultModelNamespace
const selection = (model, reasoningEffort) => ({ provider: model.provider, model: model.model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) })

const card = (page) => page.card(CARD.model)
const selects = (page) => page.within(card(page), (n) => n.tag === 'select')
const options = (page, select) => page.within(select, (n) => n.tag === 'option')
const optionWith = (page, select, predicate) => options(page, select).find((o) => predicate(textOf(o)))
const modelSelect = (page) => selects(page).find((s) => optionWith(page, s, (t) => t.includes(ALPHA.name) || t.includes(BETA.name))) ?? selects(page)[0]
const selectedText = (page, select) => textOf(options(page, select).find((o) => o.props.value === select.props.value) ?? '')
/** The reasoning-effort control is DSH's SegmentedControl primitive (options carry value/label). */
const effortControl = (page) => page.within(card(page), (n) => n.props?.[MARK.primitive] === MARK.segmented && Array.isArray(n.props.options))[0]
const effortOption = (control, predicate) => control.props.options.find((o) => !o.disabled && predicate(o))
const effortLabel = (control) => control?.props.options.find((o) => o.value === control.props.value)?.label ?? ''
const pick = async (page, select, predicate) => {
  const option = optionWith(page, select, predicate)
  assert.ok(option, 'no option matching the choice; options: ' + JSON.stringify(options(page, select).map(textOf)))
  select.props.onChange({ target: { value: option.props.value } })
  await page.settled()
}
const pickModel = (page, model) => pick(page, modelSelect(page), (t) => t.includes(model.name))
const pickEffort = async (page, effort) => {
  const control = effortControl(page)
  const option = effortOption(control, (o) => o.label.includes(effort.name))
  assert.ok(option, 'no enabled effort option matching ' + effort.name + ': ' + JSON.stringify(control?.props.options))
  control.props.onChange(option.value)
  await page.settled()
}
const writesAllToDefault = (page, where) => {
  const writes = page.writes()
  assert.ok(writes.length > 0, where + ': the control wrote nothing')
  for (const w of writes) assert.equal(w.ns, NS, where + ': wrote outside DSH\'s default-model form: ' + JSON.stringify(w))
  assert.equal(writes.some((w) => w.ns === CORE.namespace), false, where + ': wrote fishball-core\'s namespace')
}

export function registerModelCases() {
  caseTest('SET4-MOD-EP-01', 'read', 'the control reads DSH\'s default model (including reasoning effort), ignoring a stale fishball-core.model value', async (t) => {
    const page = await settingsPage(t, {
      core: { model: { provider: 'legacy-provider', model: 'legacy-model' } },
      dshDefault: selection(BETA, 'high'),
    }, TAB.general)
    const model = modelSelect(page)
    assert.ok(model, 'no model select in the General model card')
    assert.ok(selectedText(page, model).includes(BETA.name), 'model select shows: ' + selectedText(page, model))
    const effort = effortControl(page)
    assert.ok(effort && page.shown(effort), 'the effort select is shown for a reasoning model')
    assert.ok(effortLabel(effort).includes('High'), 'effort control shows: ' + effortLabel(effort))
    assert.deepEqual(page.writes(), [], 'reading the control wrote nothing')
    assert.deepEqual(page.defaultModel(), selection(BETA, 'high'), 'the DSH default is untouched by reading')
  })

  caseTest('SET4-MOD-EP-02', 'no reasoning', 'for a DSH default model advertising no reasoning effort, no effort select is shown and no write is made', async (t) => {
    const page = await settingsPage(t, { dshDefault: selection(ALPHA) }, TAB.general)
    assert.ok(selectedText(page, modelSelect(page)).includes(ALPHA.name), 'model select shows the DSH default')
    const effort = effortControl(page)
    assert.ok(effort === undefined || !page.shown(effort), 'an effort select is shown for a model without reasoning')
    assert.deepEqual(page.writes(), [])
  })

  caseTest('SET4-MOD-DT-01', 'model change', 'choosing another model writes the provider/model to DSH\'s default-model form at once (✓ Saved); an unsupported effort is dropped and a reasoning model gets its catalog default effort', async (t) => {
    const page = await settingsPage(t, { dshDefault: selection(BETA, 'high') }, TAB.general)
    // Reasoning model with an effort → model without reasoning: model written, effort removed.
    await pickModel(page, ALPHA)
    assert.ok(await page.until(() => page.defaultModel()?.model === ALPHA.model), 'DSH default model did not become ' + ALPHA.model + ': ' + JSON.stringify(page.defaultModel()))
    assert.equal(page.defaultModel().provider, ALPHA.provider)
    assert.equal('reasoningEffort' in page.defaultModel(), false, 'the removed model\'s effort must not remain: ' + JSON.stringify(page.defaultModel()))
    writesAllToDefault(page, 'model change')
    assert.ok(page.saved(card(page)), 'no ✓ Saved in the model card')
    assert.equal(page.control(card(page), MARK.save), undefined, 'a Save footer on an immediate control')
    assert.equal(page.coreValue().model, undefined, 'the stale fishball-core.model was written')

    // Back to the reasoning model: provider/model written and a supported effort chosen (catalog default or first supported).
    await pickModel(page, BETA)
    assert.ok(await page.until(() => page.defaultModel()?.model === BETA.model), 'DSH default model did not become ' + BETA.model + ': ' + JSON.stringify(page.defaultModel()))
    assert.equal(page.defaultModel().provider, BETA.provider)
    assert.ok(BETA.efforts.some((e) => e.id === page.defaultModel().reasoningEffort), 'effort must be one the model supports: ' + JSON.stringify(page.defaultModel()))
    writesAllToDefault(page, 'model change back')
  })

  caseTest('SET4-MOD-DT-02', 'effort change', 'choosing a reasoning effort writes only DSH\'s default reasoningEffort, keeping provider and model', async (t) => {
    const page = await settingsPage(t, { dshDefault: selection(BETA, 'high') }, TAB.general)
    await pickEffort(page, BETA.efforts.find((e) => e.id === 'low'))
    assert.ok(await page.until(() => page.defaultModel()?.reasoningEffort === 'low'), 'DSH default effort did not become low: ' + JSON.stringify(page.defaultModel()))
    assert.deepEqual({ provider: page.defaultModel().provider, model: page.defaultModel().model }, { provider: BETA.provider, model: BETA.model })
    writesAllToDefault(page, 'effort change')
    assert.ok(page.saved(card(page)), 'no ✓ Saved in the model card')
  })

  caseTest('SET4-MOD-DT-03', 'no unset option', 'the model picker offers only catalog models: no unset/"use DSH default" choice and no empty value', async (t) => {
    const page = await settingsPage(t, { dshDefault: selection(BETA, 'high') }, TAB.general)
    const model = modelSelect(page)
    const all = options(page, model)
    assert.equal(all.length, GROUP.models.length, 'one option per catalog model: ' + JSON.stringify(all.map(textOf)))
    for (const option of all) {
      const text = textOf(option)
      assert.ok(option.props.value !== undefined && String(option.props.value).length > 0, 'an option has an empty value: ' + JSON.stringify(option.props))
      assert.doesNotMatch(text, /unset|use dsh|this dsh|default model/i, 'a use-default/unset choice is offered: ' + text)
      assert.equal(option.props.disabled === true, false, 'model option disabled: ' + text)
    }
    assert.ok(all.some((o) => textOf(o).includes(ALPHA.name)) && all.some((o) => textOf(o).includes(BETA.name)), 'catalog models are listed')
    assert.ok(selectedText(page, model).includes(BETA.name), 'the stored DSH default is selected')
  })

  caseTest('SET4-MOD-EP-05', 'nothing chosen', 'with a blank DSH default the picker says so instead of showing the first model as chosen, and a model can be chosen', async (t) => {
    // fishball-desktop ships the default blank. A browser draws a select's first option when no option has its value.
    const page = await settingsPage(t, { dshDefault: { provider: '', model: '' } }, TAB.general)
    const model = modelSelect(page)
    const [first, ...models] = options(page, model)
    assert.equal(first.props.value, model.props.value, 'the shown option is not the select\'s value: ' + textOf(first))
    assert.equal(first.props.disabled, true, '"nothing chosen" can be chosen')
    assert.match(textOf(first), /not set/i)
    assert.equal(models.length, GROUP.models.length, 'every catalog model is still offered')
    await pickModel(page, ALPHA)
    assert.ok(await page.until(() => page.defaultModel()?.model === ALPHA.model), 'DSH default model did not become ' + ALPHA.model + ': ' + JSON.stringify(page.defaultModel()))
    assert.equal(options(page, modelSelect(page)).length, GROUP.models.length, 'the entry stays after a choice')
  })

  caseTest('SET4-MOD-EP-03', 'catalog refused', 'a failed model catalog read leaves DSH\'s default selection intact and writes nothing', async (t) => {
    let requested = false
    const remoteModels = { async catalog() {
      requested = true
      return { ok: false, error: { code: 'models/provider-models-unavailable' } }
    } }
    const page = await settingsPage(t, { dshDefault: selection(BETA, 'high'), remoteModels }, TAB.general)
    assert.ok(requested, 'the page did not try to read the model catalog')
    assert.ok(card(page), 'the model card is missing')
    assert.deepEqual(page.defaultModel(), selection(BETA, 'high'), 'the DSH default was changed without a catalog')
    assert.deepEqual(page.writes(), [])
  })

  for (const lang of ['en', 'zh']) {
    caseTest('SET4-MOD-EP-04', lang, 'the model and effort controls render localized labels and the stored DSH default in ' + lang, async (t) => {
      const page = await settingsPage(t, { lang, dshDefault: selection(BETA, 'high') }, TAB.general)
      const node = card(page)
      assert.ok(selectedText(page, modelSelect(page)).includes(BETA.name), 'model name shown')
      assert.ok(effortControl(page) && page.shown(effortControl(page)), 'effort control shown')
      const labels = page.within(node, (n) => n.tag === 'label').map((n) => textOf(n).trim()).filter(Boolean)
      assert.ok(labels.length > 0, 'no localizable labels in the model card')
      assert.equal(labels.includes(''), false)
      assert.ok(effortOption(effortControl(page), (o) => o.value === 'high') !== undefined, 'the High effort choice is offered')
      const text = textOf(node)
      if (lang === 'zh') {
        assert.match(labels.join(' '), /[\u4e00-\u9fff]/, 'Chinese labels must be translated: ' + JSON.stringify(labels))
        assert.match(text, /[\u4e00-\u9fff]/, 'Chinese model card copy must be translated')
      }
      assert.equal(text.includes('This DSH\'s default model'), false, 'the retired unset copy is still shown')
    })
  }
  caseTest('SET4-MOD-EP-04', 'en/zh differ', 'the model card labels and copy differ between English and Chinese', async (t) => {
    const [en, zh] = await Promise.all([
      settingsPage(t, { lang: 'en', dshDefault: selection(BETA, 'high') }, TAB.general),
      settingsPage(t, { lang: 'zh', dshDefault: selection(BETA, 'high') }, TAB.general),
    ])
    const labelsOf = (page) => page.within(card(page), (n) => n.tag === 'label').map((n) => textOf(n).trim()).filter(Boolean)
    const [enLabels, zhLabels] = [labelsOf(en), labelsOf(zh)]
    assert.notDeepEqual(enLabels, zhLabels, 'the English and Chinese labels are identical: ' + JSON.stringify(enLabels))
    assert.notEqual(textOf(card(en)), textOf(card(zh)), 'the English and Chinese card copy are identical')
  })
}
