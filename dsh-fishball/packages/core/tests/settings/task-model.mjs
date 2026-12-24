/**
 * The Task session model card (General tab): core's own `taskModel` setting, never DSH's default. Requirements:
 * the model select offers "Follow Fishball" and the catalog's models, the effort control "Model default" and the model's
 * efforts; the card says it affects task sessions only, shows the model in use and where it comes from, resets to
 * inherit, and names a saved effort the model does not support and a saved model DSH does not offer.
 *
 * Techniques: DT (saved setting × catalog), ST (choose → reset), EP (locale en/zh).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CATALOG, CORE, MARK, TAB } from './constants.mjs'
import { settingsPage, textOf } from './page.mjs'

const [GROUP] = CATALOG.groups
const [PLAIN, REASONING] = GROUP.models
const CARD_KEY = 'fb.card.taskModel'
const EFFECTIVE = 'data-fishball-task-model-effective'
const SOURCE = 'data-fishball-task-model-source'
const saved = (model, reasoningEffort) => ({ provider: GROUP.id, model: model.id ?? model, ...(reasoningEffort ? { reasoningEffort } : {}) })
const MAIN = saved(REASONING, 'high')
const nameOf = (list, id) => list.find((entry) => entry.id === id).name

const open = (t, taskModel, options = {}) => settingsPage(t, { dshDefault: MAIN, core: taskModel ? { taskModel } : {}, ...options }, TAB.general)
const card = (page) => page.card(CARD_KEY)
const select = (page) => page.within(card(page), (n) => n.tag === 'select')[0]
const optionsOf = (page) => page.within(select(page), (n) => n.tag === 'option')
const effort = (page) => page.within(card(page), (n) => n.props?.[MARK.primitive] === MARK.segmented && Array.isArray(n.props.options))[0]
const marked = (page, mark) => textOf(page.within(card(page), (n) => n.props?.[mark] !== undefined)[0])
const resetButton = (page) => page.within(card(page), (n) => n.tag === 'button' && /reset|恢复/i.test(textOf(n)))[0]
const pick = async (page, value) => { select(page).props.onChange({ target: { value } }); await page.settled() }
const stored = (page) => page.coreValue().taskModel ?? {}
const onlyCore = (page) => assert.ok(page.writes().every((write) => write.ns === CORE.namespace), 'wrote outside core: ' + JSON.stringify(page.writes()))

export function registerTaskModelCases() {
  caseTest('SET-TASKMODEL-DT-01', 'inherited', 'unset: Follow Fishball is chosen, no effort control, main\'s model and effort in use, inherited, no reset', async (t) => {
    const page = await open(t)
    assert.equal(select(page).props.value, '')
    assert.match(textOf(optionsOf(page)[0]), /follow Fishball/i)
    assert.equal(optionsOf(page).length, GROUP.models.length + 1)
    assert.equal(effort(page), undefined)
    assert.ok(marked(page, EFFECTIVE).includes(REASONING.name) && marked(page, EFFECTIVE).includes(nameOf(REASONING.reasoning.efforts, 'high')), marked(page, EFFECTIVE))
    assert.match(marked(page, SOURCE), /inherited/i)
    assert.equal(resetButton(page), undefined)
    assert.match(textOf(card(page)), /Project sessions and worker sessions are not affected/)
    assert.deepEqual(page.phrases(card(page)), [])
    assert.deepEqual(page.writes(), [])
  })

  // The owner's acceptance requirement (2026-12-22): an unset card says so in the owner's language and names the model tasks
  // really run on and where it comes from; Fishball never chooses or stores one for the owner.
  const UNSET = { en: { follow: /^follow Fishball$/i, source: /^inherited from Fishball$/i }, zh: { follow: /^跟随 Fishball$/, source: /^继承自 Fishball$/ } }
  for (const [lang, words] of Object.entries(UNSET)) {
    caseTest('SET-TASKMODEL-DT-05', 'unset, ' + lang, 'Follow Fishball is the chosen option, main\'s actual model (and effort, when it has one) and its source are named, for each main model; nothing is selected or stored', async (t) => {
      for (const [main, shown] of [[MAIN, [REASONING.name, nameOf(REASONING.reasoning.efforts, 'high')]], [saved(REASONING, 'low'), [REASONING.name, nameOf(REASONING.reasoning.efforts, 'low')]], [saved(PLAIN), [PLAIN.name]]]) {
        const page = await open(t, undefined, { lang, dshDefault: main })
        const chosen = optionsOf(page).filter((option) => option.props.value === select(page).props.value)
        assert.equal(chosen.length, 1, 'one option is chosen')
        assert.match(textOf(chosen[0]).trim(), words.follow)
        for (const word of shown) assert.ok(marked(page, EFFECTIVE).includes(word), word + ' in use: ' + marked(page, EFFECTIVE))
        assert.match(marked(page, SOURCE).trim(), words.source)
        assert.deepEqual([page.writes(), stored(page), page.defaultModel()], [[], {}, main], 'nothing selected or stored')
      }
    })
  }

  caseTest('SET-TASKMODEL-ST-01', 'choose, effort, default, reset', 'each choice is saved in core at once and DSH\'s default never changes', async (t) => {
    const page = await open(t)
    const choice = optionsOf(page).find((option) => textOf(option).includes(REASONING.name)).props.value
    await pick(page, choice)
    assert.ok(await page.until(() => stored(page).model === REASONING.id))
    assert.equal(stored(page).reasoningEffort, undefined, 'a chosen model starts on its own default effort')
    assert.match(marked(page, SOURCE), /set here/i)
    const [modelDefault] = effort(page).props.options
    assert.match(modelDefault.label, /model default/i)
    assert.ok(!modelDefault.disabled)
    effort(page).props.onChange('low')
    assert.ok(await page.until(() => stored(page).reasoningEffort === 'low'))
    assert.equal(stored(page).model, REASONING.id)
    effort(page).props.onChange(modelDefault.value)
    assert.ok(await page.until(() => stored(page).reasoningEffort === undefined))
    await page.press(resetButton(page))
    assert.ok(await page.until(() => stored(page).model === undefined && stored(page).provider === undefined))
    assert.match(marked(page, SOURCE), /inherited/i)
    onlyCore(page)
    assert.deepEqual(page.defaultModel(), MAIN)
  })

  // RV-S10 (the owner, 2026-12-22): an unsupported effort stops task sessions with an error; the card says so and claims no
  // other effort in use.
  const STOPS = { en: { error: /\bturns end in an error\b/i, fallback: /\bis used\b/i }, zh: { error: /以错误结束/, fallback: /因此使用/ } }
  for (const [lang, words] of Object.entries(STOPS)) {
    caseTest('SET-TASKMODEL-DT-02', 'unsupported effort, ' + lang, 'a saved effort the model lacks is named once with what happens: task sessions end in an error and do not use the model\'s default; no default effort is shown in use; nothing is written', async (t) => {
      for (const [model, name] of [[REASONING, 'with efforts'], [PLAIN, 'without efforts']]) {
        const page = await open(t, saved(model, 'no-such-effort'), { lang })
        const text = textOf(card(page))
        assert.equal(page.phrases(card(page)).filter((phrase) => phrase.includes('no-such-effort')).length, 1, name + ': ' + text)
        assert.match(text, words.error, name)
        assert.doesNotMatch(text, words.fallback, name)
        for (const { name: label } of model.reasoning?.efforts ?? []) assert.equal(marked(page, EFFECTIVE).includes(label), false, name + ', shown in use: ' + marked(page, EFFECTIVE))
        assert.deepEqual(page.writes(), [], name)
      }
    })
  }

  caseTest('SET-TASKMODEL-DT-03', 'unavailable model', 'a saved model DSH does not offer stays shown as the model in use, with an error and a reset', async (t) => {
    const page = await open(t, saved('gone-model'))
    assert.ok(marked(page, EFFECTIVE).includes('gone-model'))
    assert.match(marked(page, SOURCE), /set here/i)
    assert.equal(page.phrases(card(page)).filter((phrase) => /not available/i.test(phrase)).length, 1)
    assert.ok(resetButton(page))
    assert.deepEqual(page.writes(), [])
  })

  caseTest('SET-TASKMODEL-DT-04', 'catalog refused', 'without a catalog the saved model is not called unavailable', async (t) => {
    const page = await open(t, saved(REASONING, 'low'), { remoteModels: { async catalog() { return { ok: false, error: { code: 'x' } } } } })
    assert.ok(marked(page, EFFECTIVE).includes(REASONING.id))
    assert.deepEqual(page.phrases(card(page)), [])
  })

  caseTest('SET-TASKMODEL-EP-01', 'zh', 'the card is in Chinese', async (t) => {
    const page = await open(t, saved('gone-model'), { lang: 'zh' })
    const text = textOf(card(page))
    for (const word of ['任务会话模型', '在此设置', '恢复为跟随 Fishball', '该模型不可用']) assert.ok(text.includes(word), word + ': ' + text)
    assert.match(textOf(optionsOf(page)[0]), /跟随 Fishball/)
  })
}
