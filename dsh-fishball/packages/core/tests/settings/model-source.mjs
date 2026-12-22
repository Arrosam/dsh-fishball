/**
 * The model select's catalog source (kit useModelCatalog): DSH 0.3's `remote.models.catalog()` first,
 * falling back to legacy `remote.session.modelCatalog()` only when `remote.models` or its `catalog`
 * method is absent; `ok === true` answers populate the options, everything else (non-ok result,
 * undefined result, rejected promise or synchronous throw) degrades to the failed state (only the
 * unset option, select enabled, Unavailable state line, no uncaught failure and no fallback on error).
 *
 * Techniques: DT (service × method presence → source, answer × source → state), BVA (ready with zero
 * groups), EP (function vs non-function catalog member, absent vs present service).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CARD, CATALOG, CORE, EMPTY_CATALOG, MARK, MODELS_CATALOG, PATH, TAB, WORD } from './constants.mjs'
import { set, settingsPage, show, textOf } from './page.mjs'

/** The model row's copy key, which its select carries (data-settings-model). */
const MODEL_FIELD = 'fb.model'
const NON_FUNCTION_CATALOG = true
const FAILURE = Object.freeze({ message: 'scripted catalog failure', error: Object.freeze({ message: 'scripted catalog failure' }) })

const catalogLabels = (catalog) => catalog.groups.flatMap((group) => group.models.map((model) => group.name + ' / ' + model.name))
const optionLabels = (page, select) => page.within(select, (n) => n.tag === 'option').map((n) => textOf(n))
const modelSelect = (page) => page.byAttr(MARK.model, MODEL_FIELD)[0]
const unavailableLines = (page) => page.within(page.card(CARD.model), (n) => n.props.role === 'status' && textOf(n) === WORD.unavailable)
const legacyFace = (calls, answer = { ok: true, value: CATALOG }) => ({ async modelCatalog() { calls.legacy += 1; return answer } })

export function registerModelSourceCases() {
  const sourceRows = [
    ['remote.models service absent (older host)', (calls) => ({ remoteSession: legacyFace(calls) }), CATALOG, 0, 1],
    ['remote.models without catalog member', (calls) => ({ models: {}, remoteSession: legacyFace(calls) }), CATALOG, 0, 1],
    ['remote.models.catalog non-function', (calls) => ({ models: { catalog: NON_FUNCTION_CATALOG }, remoteSession: legacyFace(calls) }), CATALOG, 0, 1],
    ['DSH 0.3 remote.models.catalog with no session.modelCatalog', (calls) => ({
      models: { async catalog() { calls.models += 1; return { ok: true, value: MODELS_CATALOG } } },
      remoteSession: {},
    }), MODELS_CATALOG, 1, 0],
    ['both catalogs served and different: primary wins', (calls) => ({
      models: { catalog() { calls.models += 1; return Promise.resolve({ ok: true, value: MODELS_CATALOG }) } },
      remoteSession: legacyFace(calls),
    }), MODELS_CATALOG, 1, 0],
    ['primary ready with zero groups (empty boundary, sync return)', (calls) => ({
      models: { catalog() { calls.models += 1; return { ok: true, value: EMPTY_CATALOG } } },
      remoteSession: legacyFace(calls),
    }), EMPTY_CATALOG, 1, 0],
  ]
  for (const [part, build, expected, modelsCalls, legacyCalls] of sourceRows) {
    caseTest('SET4-MCAT-DT-01', part, part + ': the model select lists ' + show([WORD.modelDefault, ...catalogLabels(expected)]), async (t) => {
      const calls = { models: 0, legacy: 0 }
      const page = await settingsPage(t, build(calls), TAB.general)
      const labels = [WORD.modelDefault, ...catalogLabels(expected)]
      await page.until(() => show(optionLabels(page, modelSelect(page))) === show(labels))
      const select = modelSelect(page)
      assert.deepEqual(optionLabels(page, select), labels)
      assert.equal(calls.models, modelsCalls, 'remote.models.catalog calls')
      assert.equal(calls.legacy, legacyCalls, 'legacy remote.session.modelCatalog calls')
      assert.ok(!select.props.disabled, 'select disabled in ready state')
      assert.equal(unavailableLines(page).length, 0, 'Unavailable line shown for a ready catalog')
      assert.deepEqual(page.world.failedFibers, [])
      if (expected !== CATALOG) {
        for (const label of catalogLabels(CATALOG)) assert.ok(!optionLabels(page, select).includes(label), 'legacy-only option shown: ' + label)
      }
    })
  }

  const failureRows = [
    ['primary non-ok result', (calls) => ({
      models: { async catalog() { calls.models += 1; return { ok: false, error: FAILURE.error } } },
      remoteSession: legacyFace(calls),
    }), 1, 0],
    ['primary undefined result', (calls) => ({
      models: { async catalog() { calls.models += 1; return undefined } },
      remoteSession: legacyFace(calls),
    }), 1, 0],
    ['primary rejected promise', (calls) => ({
      models: { async catalog() { calls.models += 1; throw new Error(FAILURE.message) } },
      remoteSession: legacyFace(calls),
    }), 1, 0],
    ['primary synchronous throw', (calls) => ({
      models: { catalog() { calls.models += 1; throw new Error(FAILURE.message) } },
      remoteSession: legacyFace(calls),
    }), 1, 0],
    ['fallback legacy non-ok result (remote.models absent)', (calls) => ({
      remoteSession: legacyFace(calls, { ok: false, error: FAILURE.error }),
    }), 0, 1],
    ['neither catalog method: remote.session without modelCatalog', () => ({ remoteSession: {} }), 0, 0],
    ['neither service present: no remote.models and no remote.session', () => ({ remoteSession: null }), 0, 0],
  ]
  for (const [part, build, modelsCalls, legacyCalls] of failureRows) {
    caseTest('SET4-MCAT-DT-02', part, part + ' → only the default option, select enabled, one Unavailable status line, no crash and no fallback on error', async (t) => {
      const calls = { models: 0, legacy: 0 }
      const page = await settingsPage(t, build(calls), TAB.general)
      await page.until(() => unavailableLines(page).length === 1)
      const select = modelSelect(page)
      assert.deepEqual(optionLabels(page, select), [WORD.modelDefault])
      assert.equal(calls.models, modelsCalls, 'remote.models.catalog calls')
      assert.equal(calls.legacy, legacyCalls, 'legacy remote.session.modelCatalog calls')
      assert.ok(!select.props.disabled, 'select stuck disabled (loading) on failed catalog')
      assert.ok(page.shown(unavailableLines(page)[0]), 'Unavailable line hidden')
      assert.deepEqual(page.world.failedFibers, [])
    })
  }

  caseTest('SET4-MCAT-ST-01', 'pick a primary model', 'with only remote.models.catalog served, picking one of its options writes {provider, model} through core\'s form and shows the model', async (t) => {
    const calls = { models: 0, legacy: 0 }
    const page = await settingsPage(t, {
      models: { async catalog() { calls.models += 1; return { ok: true, value: MODELS_CATALOG } } },
      remoteSession: {},
    }, TAB.general)
    const group = MODELS_CATALOG.groups[0]
    const model = group.models[1]
    const label = group.name + ' / ' + model.name
    await page.until(() => optionLabels(page, modelSelect(page)).includes(label))
    const select = modelSelect(page)
    const option = page.within(select, (n) => n.tag === 'option' && textOf(n) === label)[0]
    select.props.onChange({ target: { value: option.props.value } })
    await page.settled()
    assert.equal(calls.models, 1)
    assert.deepEqual(page.writes(), [{ ns: CORE.namespace, ops: [set(PATH.model, { provider: group.id, model: model.id })] }])
    assert.equal(textOf(page.within(modelSelect(page), (n) => n.tag === 'option' && n.props.value === modelSelect(page).props.value)[0] ?? ''), label)
  })
}
