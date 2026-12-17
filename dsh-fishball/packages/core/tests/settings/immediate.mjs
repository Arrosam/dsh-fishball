/**
 * Requirement (2), the kit's save rule for controls outside staged cards: the model select (General), the
 * sidebar logo's segmented control (General) and the high-risk switch (Approvals & wake) write through core's
 * form at once (one mutate, no Save) and show ✓ Saved in their card; a write DSH does not accept shows a
 * phrase instead. The controls show the stored values (absent = the defaults: DSH's default model, Fishball,
 * on).
 *
 * Techniques: DT (control × stored → written op), EP (stored absent / stored), DT E1 (write refused).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CARD, CATALOG, CORE, DSH, MARK, PATH, TAB, WORD } from './constants.mjs'
import { loadSettings, set, settingsPage, settingsWorld, show, textOf } from './page.mjs'

const [GROUP] = CATALOG.groups
const MODEL = GROUP.models[1]
/** The model row's copy key, which its select carries (data-settings-model). */
const MODEL_FIELD = 'fb.model'

/** The three controls: where each sits, how to find it, how to choose, what it writes, how it reads. */
const CONTROLS = Object.freeze({
  model: Object.freeze({
    tab: TAB.general, card: CARD.model,
    find: (page) => page.byAttr(MARK.model, MODEL_FIELD)[0],
    choose: async (page, node) => {
      const option = page.within(node, (n) => n.tag === 'option' && textOf(n).includes(MODEL.name))[0]
      node.props.onChange({ target: { value: option.props.value } })
      await page.settled()
    },
    op: set(PATH.model, { provider: GROUP.id, model: MODEL.id }),
    read: (page, node) => textOf(page.within(node, (n) => n.tag === 'option' && n.props.value === node.props.value)[0] ?? ''),
  }),
  logo: Object.freeze({
    tab: TAB.general, card: CARD.logo,
    find: (page) => page.within(page.card(CARD.logo), (n) => n.props[MARK.primitive] === MARK.segmented)[0],
    choose: async (page, node) => { node.props.onChange(node.props.options.find((o) => o.label === WORD.brand.deepseek).value); await page.settled() },
    op: set(PATH.brand, 'deepseek'),
    read: (_page, node) => node.props.options.find((o) => o.value === node.props.value)?.label,
  }),
  highRisk: Object.freeze({
    tab: TAB.approvals, card: CARD.approvals,
    find: (page) => page.within(page.byAttr(MARK.highRisk)[0], (n) => n.props[MARK.primitive] === MARK.switch)[0],
    choose: async (page, node, checked = false) => { node.props.onChange(checked); await page.settled() },
    op: set(PATH.highRisk, false),
    read: (_page, node) => node.props.checked,
  }),
})
const cardOf = (page, control) => page.card(CONTROLS[control].card)

export function registerImmediateCases() {
  caseTest('SET4-IMM-EP-02', 'catalog refused', 'a failed remote.models.catalog read leaves the stored choice intact', async (t) => {
    const model = { provider: GROUP.id, model: MODEL.id }
    let requested = false
    const remoteModels = { async catalog() {
      requested = true
      return { ok: false, error: { code: 'models/provider-models-unavailable' } }
    } }
    const page = await settingsPage(t, { core: { model }, remoteModels }, TAB.general)
    assert.ok(requested)
    assert.ok(page.card(CARD.model))
    assert.deepEqual(page.coreValue().model, model)
    assert.deepEqual(page.writes(), [])
  })
  for (const [name, control] of Object.entries(CONTROLS)) {
    caseTest('SET4-IMM-DT-01', name, 'changing the ' + name + ' control writes ' + show(control.op) + ' through core\'s form at once (one mutate, no Save) and shows ✓ Saved in its card, with no staged footer', async (t) => {
      const page = await settingsPage(t, {}, control.tab)
      await control.choose(page, control.find(page))
      assert.deepEqual(page.writes(), [{ ns: CORE.namespace, ops: [control.op] }])
      assert.ok(page.saved(cardOf(page, name)), 'no ✓ Saved in the card')
      assert.equal(page.control(cardOf(page, name), MARK.save), undefined, 'a Save footer on an immediate control')
    })
  }
  for (const [part, core, expected] of [
    ['absent', {}, { model: 'This DSH\'s default model', logo: WORD.brand.fishball, highRisk: true }],
    ['stored', { model: { provider: GROUP.id, model: MODEL.id }, brandStyle: 'deepseek', approvals: { highRiskNeedsUser: false } }, { model: GROUP.name + ' / ' + MODEL.name, logo: WORD.brand.deepseek, highRisk: false }],
  ]) {
    caseTest('SET4-IMM-EP-01', part, 'with the three settings ' + part + ', the controls show ' + show(expected), async (t) => {
      const page = await settingsPage(t, { core })
      const shown = {}
      for (const [name, control] of Object.entries(CONTROLS)) {
        await page.selectTab(control.tab)
        shown[name] = control.read(page, control.find(page))
      }
      assert.deepEqual(shown, expected)
    })
  }
  caseTest('SET4-IMM-DT-01', 'E1 refused', 'DSH refuses the switch\'s write: no ✓ Saved, a phrase in the card, the stored value unchanged', async (t) => {
    const page = await settingsPage(t, {}, TAB.approvals)
    page.world.mutateAnswer = false
    await CONTROLS.highRisk.choose(page, CONTROLS.highRisk.find(page))
    assert.equal(page.saved(cardOf(page, 'highRisk')), false)
    assert.equal(page.phrases(cardOf(page, 'highRisk')).length, 1)
    assert.equal(page.coreValue().approvals, undefined)
  })

  // U11: the scripted page stops at DSH’s Switch contract. Keyboard, focus and motion need the browser.
  for (const [part, core, initial, retry] of [
    ['default on → off', {}, true, false],
    ['stored off → on', { approvals: { highRiskNeedsUser: false } }, false, false],
    ['refusal → retry', {}, true, true],
  ]) {
    caseTest('U11-IMM-ST-01', part, 'one write per attempt; Plugins reopens the saved switch without writing again', async (t) => {
      const page = await loadSettings(t, settingsWorld({ core }))
      await page.openWindow()
      await page.selectTab(TAB.approvals)
      const control = CONTROLS.highRisk
      const card = () => page.card(control.card)
      const target = !initial
      const write = { ns: CORE.namespace, ops: [set(PATH.highRisk, target)] }
      const change = async () => {
        const node = control.find(page)
        assert.ok(page.shown(node) && !node.props.disabled)
        assert.equal(node.props.checked, initial)
        await control.choose(page, node, target)
      }
      assert.deepEqual(page.writes(), [])
      if (retry) {
        const accepted = page.world.mutateAnswer
        page.world.mutateAnswer = false
        await change()
        assert.deepEqual(page.writes(), [write])
        assert.equal(page.saved(card()), false)
        assert.ok(page.phrases(card()).some(Boolean))
        assert.equal(page.coreValue().approvals, undefined)
        page.world.mutateAnswer = accepted
      }
      await change()
      const attempts = retry ? [write, write] : [write]
      assert.deepEqual(page.writes(), attempts)
      assert.equal(page.coreValue().approvals.highRiskNeedsUser, target)
      assert.equal(control.find(page).props.checked, target)
      assert.ok(page.saved(card()))
      assert.deepEqual(page.phrases(card()), [])

      await page.unmount(DSH.settingsSection)
      await page.openPlugin()
      await page.selectTab(TAB.approvals)
      assert.equal(control.find(page).props.checked, target)
      assert.equal(page.saved(card()), false)
      assert.deepEqual(page.writes(), attempts)
    })
  }
}
