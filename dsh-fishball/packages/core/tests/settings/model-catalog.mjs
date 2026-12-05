/**
 * E-FIX-3 (B5) black-box rows: core's settings page reads DSH's model catalog under Cordis's inject
 * rule, as a real DSH (and a hosted child) applies it. Requirement (relayed by Fishball,
 * 2026-11-17): with DSH's `remote.session` service and a catalog, the "Fishball's model" select
 * lists each catalog model once, and a separate "Reasoning effort" select lists only the selected
 * model's efforts. A successful read never says "The models could not be read." / "无法读取模型。";
 * an empty catalog says "No model is configured in this DSH yet."; no `remote.session`, a rejected
 * read or `{ok:false}` → the page still renders and says the models could not be read; the page
 * never needs `remote.session` to register.
 *
 * Level: fishball-test-helpers' scripted page with core's client alone (page.mjs) and `remoteSession`
 * set: the current DSH's real Cordis applies the real client.js / client.settings.js, the Remote service carries Cordis's
 * own `remote` tracker and `remote.session` is its own plugin fiber's service, as DSH's gateway
 * mounts it, so a page that did not inject it cannot read it (EFIX3-SET-RULE-01 proves the harness
 * enforces that). Expected values are the requirement's (constants.mjs MODEL_SELECT, CATALOG).
 *
 * The model and effort pickers (SET-MODEL-PICKER-*, formerly model-picker.mjs) run over the same catalog:
 * a stored selection is shown in both pickers (ST-01); the effort resolution on a model switch (keep a
 * supported effort, else a supported default, else the first; DT-01) and the stale-effort clearing through a
 * model without efforts (ST-02: one effort, `efforts: []`, no reasoning) are steps of EFIX3-SET-UC-01.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { textOf } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { CATALOG, CATALOG_ANSWER, CORE, DSH, HARNESS, MARK, MODEL_SELECT } from './constants.mjs'
import { corePage, settle, show } from './page.mjs'

/** DSH's `remote.session` face: `modelCatalog()` answers as `how` says; every call counted. */
function sessionFace(catalog, how = CATALOG_ANSWER.ok) {
  const face = {
    calls: 0,
    async modelCatalog() {
      face.calls += 1
      if (how === CATALOG_ANSWER.rejects) throw new Error('fbtest catalog transport failure')
      if (how === CATALOG_ANSWER.refused) return { ok: false, error: { message: 'fbtest catalog refused' } }
      return { ok: true, value: structuredClone(catalog) }
    },
    $on: () => () => {},
  }
  return face
}

/** Core's settings page open (view `page`) with the session face given (`null`: no `remote.session`) and core's stored value. */
async function catalogPage(t, { lang = DSH.locales[0], session, core = {} } = {}) {
  const page = await corePage(t, { lang, core, remoteSession: session })
  // The catalog read is asynchronous: wait for it to have been asked and answered.
  if (session) await until(() => session.calls > 0, HARNESS.waitMs, HARNESS.pollMs)
  await settle()
  return page
}
const options = (page, nodes) => page.find((n) => n.tag === MODEL_SELECT.option, nodes)
const matchingOptions = (choices, name) => choices.filter((n) => textOf(n).includes(name))
const pageText = (page) => page.text(page.tree())
const failedShown = (page, lang) => pageText(page).includes(MODEL_SELECT.failed[lang])
/** Every model and effort name of a catalog, and how many options each must have. */
function expectedChoices(catalog) {
  return catalog.groups.flatMap((g) => g.models.flatMap((m) => (m.reasoning?.efforts?.length
    ? m.reasoning.efforts.map((e) => ({ label: `${m.name} / ${e.name}`, model: m.name, effort: e.name }))
    : [{ label: m.name, model: m.name }])))
}
const PICKER = {
  field: 'model',
  en: { model: "Fishball's model", effort: 'Reasoning effort', dshDefault: "This DSH's default model" },
  zh: { model: 'Fishball 的模型', effort: '推理强度', dshDefault: '此 DSH 的默认模型' },
}

// Keep the original two providers and mixed catalog, adding destinations for each resolution rule.
const [plainProvider, reasoningProvider] = CATALOG.mixed.groups
const [plain] = plainProvider.models
const [thinker] = reasoningProvider.models
const [quick, deep] = thinker.reasoning.efforts
const fast = { id: 'e-fast', name: 'Fbtest Fast Effort' }
const peak = { id: 'e-peak', name: 'Fbtest Peak Effort' }
const thinkingModel = (id, name, efforts, defaultEffort) => ({ id, name, reasoning: { efforts, defaultEffort: defaultEffort.id } })
const overlap = thinkingModel('m-overlap', 'Fbtest Overlap Model', [quick, deep], quick)
const fallback = thinkingModel('m-fallback', 'Fbtest Default Effort Model', [fast, peak], peak)
const invalidDefault = thinkingModel('m-invalid', 'Fbtest Unsupported Default Model', [quick, deep], peak)
/** SET-MODEL-PICKER-ST-02: one supported effort, and an empty effort list. */
const solo = { id: 'm-solo-effort', name: 'Fbtest Solo Effort Model', reasoning: { efforts: [deep] } }
const noEfforts = { id: 'm-no-efforts', name: 'Fbtest Empty Efforts Model', reasoning: { efforts: [] } }
const pickerCatalog = { groups: [
  { ...plainProvider, models: [...plainProvider.models, overlap, noEfforts] },
  { ...reasoningProvider, models: [...reasoningProvider.models, fallback, invalidDefault, solo] },
] }

function dropdowns(page, caption) {
  const labels = page.find((n) => n.tag === 'label' && textOf(n) === caption)
  return page.find((n) => n.tag === MODEL_SELECT.select
    && (n.props['aria-label'] === caption || (n.props.id && labels.some((label) => label.props.htmlFor === n.props.id))))
}
function exactlyOne(items, description) {
  assert.equal(items.length, 1, description)
  return items[0]
}
const dropdown = (page, caption) => exactlyOne(dropdowns(page, caption), 'expected one dropdown: ' + caption)
const namedOption = (choices, name) => exactlyOne(matchingOptions(choices, name), 'expected one option: ' + name)
const selectedOption = (select, choice) => assert.equal(select.props.value, choice.props.value, 'expected selected option: ' + textOf(choice))

async function choose(select, choice) {
  assert.ok(!select.props.disabled && !choice.props.disabled && !choice.props.hidden, 'option is not selectable: ' + textOf(choice))
  const { value } = choice.props
  select.props.onChange({ target: { value }, currentTarget: { value } })
  await settle()
}

function assertEffort(page, caption, model, expected) {
  const efforts = model?.reasoning?.efforts ?? []
  if (efforts.length === 0) {
    assert.equal(dropdowns(page, caption).length, 0, 'effort dropdown rendered without supported efforts')
    return
  }
  const select = dropdown(page, caption)
  assert.ok(!select.props.disabled, 'the effort dropdown must be selectable')
  const choices = options(page, select.children)
  assert.deepEqual(choices.map(textOf).sort(), efforts.map((effort) => effort.name).sort(), 'expected only supported efforts, each listed once')
  for (const choice of choices) assert.ok(!choice.props.disabled && !choice.props.hidden, 'supported effort is not selectable: ' + textOf(choice))
  selectedOption(select, namedOption(choices, expected.name))
}

function modelWrite(group, model, effort) {
  const path = [PICKER.field]
  const op = model
    ? { op: DSH.op.set, path, value: { provider: group.id, model: model.id, ...(effort && { reasoningEffort: effort.id }) } }
    : { op: DSH.op.unset, path }
  return { ns: CORE.namespace, ops: [op] }
}
/** The page itself rendered (its root and its form), whatever the catalog did. */
function assertPageRendered(page) {
  assert.equal(page.entries().length, 1, 'core registered no settings page')
  assert.ok(page.byAttr(MARK.page).length > 0, 'the page root is not rendered')
  assert.deepEqual(page.world.failedFibers, [], 'failed fibers')
  assert.deepEqual(page.world.errors, [], 'module errors')
}

export function registerModelCatalogCases() {
  // ---------------------------------------------------------------- EFIX3-SET-UC-01: the catalog is listed (main flow), en and zh
  for (const lang of DSH.locales) {
    caseTest('EFIX3-SET-UC-01 SET-MODEL-PICKER-DT-01 SET-MODEL-PICKER-ST-02', `main ${lang}`, `remote.session provided (own fiber, Cordis's rule): one option per model, a separate supported-effort dropdown, and unchanged model writes; no "${MODEL_SELECT.failed[lang]}"`, async (t) => {
      const session = sessionFace(pickerCatalog)
      const page = await catalogPage(t, { lang, session })
      assertPageRendered(page)
      assert.ok(session.calls >= 1, 'the page never asked for the catalog')
      assert.equal(failedShown(page, lang), false, 'the page says the models could not be read')

      const labels = PICKER[lang]
      const modelSelect = () => dropdown(page, labels.model)
      const choices = options(page, modelSelect().children)
      const models = pickerCatalog.groups.flatMap((group) => group.models)
      const defaultChoice = namedOption(choices, labels.dshDefault)
      const listed = new Set([defaultChoice, ...models.map((model) => namedOption(choices, model.name))])
      assert.equal(listed.size, models.length + 1, 'each model and the DSH default need distinct options')
      assert.equal(choices.length, listed.size, 'expected only catalog models and the DSH default: ' + show(choices.map(textOf)))
      for (const effort of [quick, deep, fast, peak]) {
        assert.deepEqual(matchingOptions(choices, effort.name), [], 'effort listed in the model dropdown: ' + effort.name)
      }
      selectedOption(modelSelect(), defaultChoice)
      assertEffort(page, labels.effort)
      assert.deepEqual(page.world.mutations, [], 'displaying the catalog must not save')

      const expectedWrites = []
      for (const [caption, choiceName, group, model, effort] of [
        [labels.model, thinker.name, reasoningProvider, thinker, quick], // No default: first supported.
        [labels.effort, deep.name, reasoningProvider, thinker, deep],
        [labels.model, overlap.name, plainProvider, overlap, deep], // Keep deep even though quick is the default.
        [labels.model, fallback.name, reasoningProvider, fallback, peak], // Deep is unsupported; use peak, not first-listed fast.
        [labels.model, invalidDefault.name, reasoningProvider, invalidDefault, quick], // Both current and advertised default are unsupported.
        [labels.model, solo.name, reasoningProvider, solo, deep], // One effort: its only choice.
        [labels.model, noEfforts.name, plainProvider, noEfforts], // efforts: [] → no effort dropdown, no reasoningEffort.
        [labels.model, thinker.name, reasoningProvider, thinker, quick], // The cleared effort stays cleared: the first, not Solo's deep.
        [labels.model, plain.name, plainProvider, plain], // Hide the effort dropdown and save without reasoningEffort.
        [labels.model, labels.dshDefault],
      ]) {
        const select = dropdown(page, caption)
        await choose(select, namedOption(options(page, select.children), choiceName))
        const modelPicker = modelSelect()
        selectedOption(modelPicker, namedOption(options(page, modelPicker.children), model?.name ?? labels.dshDefault))
        assertEffort(page, labels.effort, model, effort)
        expectedWrites.push(modelWrite(group, model, effort))
        assert.deepEqual(page.world.mutations.map(({ ns, ops }) => ({ ns, ops })), expectedWrites)
      }
    })
  }

  // ---------------------------------------------------------------- SET-MODEL-PICKER-ST-01: a stored selection
  caseTest('SET-MODEL-PICKER-ST-01', 'stored selection', 'the stored model and effort are shown in their own pickers without a write; choosing another effort writes the model with it', async (t) => {
    const labels = PICKER.en
    const stored = { provider: reasoningProvider.id, model: thinker.id, reasoningEffort: deep.id }
    const page = await catalogPage(t, { session: sessionFace(pickerCatalog), core: { [PICKER.field]: stored } })
    const modelSelect = dropdown(page, labels.model)
    selectedOption(modelSelect, namedOption(options(page, modelSelect.children), thinker.name))
    assertEffort(page, labels.effort, thinker, deep)
    assert.deepEqual(page.world.mutations, [], 'rendering the stored values must not save')
    const effortSelect = dropdown(page, labels.effort)
    await choose(effortSelect, namedOption(options(page, effortSelect.children), quick.name))
    assertEffort(page, labels.effort, thinker, quick)
    assert.deepEqual(page.world.mutations.map(({ ns, ops }) => ({ ns, ops })), [modelWrite(reasoningProvider, thinker, quick)])
  })

  // ---------------------------------------------------------------- EFIX3-SET-BVA-01: catalog size 0 / 1
  caseTest('EFIX3-SET-BVA-01', '0 groups', `an empty catalog (groups: []) → "${MODEL_SELECT.none.en}"; no "could not be read"`, async (t) => {
    const page = await catalogPage(t, { session: sessionFace(CATALOG.empty) })
    assertPageRendered(page)
    assert.ok(pageText(page).includes(MODEL_SELECT.none.en), 'no "none configured" line: ' + pageText(page))
    assert.equal(failedShown(page, DSH.locales[0]), false)
  })

  // ---------------------------------------------------------------- EFIX3-SET-DT-01: service × answer → line
  const rules = [
    ['rule 1', 'no remote.session service at all', null],
    ['rule 2', 'remote.session answers {ok:false}', CATALOG_ANSWER.refused],
    ['rule 3', 'remote.session rejects', CATALOG_ANSWER.rejects],
  ]
  for (const [rule, title, how] of rules) {
    for (const lang of DSH.locales) {
      caseTest('EFIX3-SET-DT-01', `${rule} ${lang}`, `${title} → the page still registers and renders and says "${MODEL_SELECT.failed[lang]}"`, async (t) => {
        const page = await catalogPage(t, { lang, session: how === null ? null : sessionFace(CATALOG.mixed, how) })
        assertPageRendered(page)
        assert.ok(failedShown(page, lang), 'no "could not be read" line: ' + pageText(page))
        assert.deepEqual(options(page).filter((n) => expectedChoices(CATALOG.mixed).some((c) => textOf(n).includes(c.model))).map(textOf), [], 'catalog options shown although the read failed')
      })
    }
  }
}
