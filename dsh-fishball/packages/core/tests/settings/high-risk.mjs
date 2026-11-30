/**
 * H3 (the user, 2026-11-30: "This high-risk switch should be in Fishball"): core's settings page has a card
 * "High-risk approvals need your answer" / "高风险批准需要你的回答" with DSH's Switch. It is checked when the stored
 * `approvals.highRiskNeedsUser` is absent or true, unchecked when false; toggling writes
 * form.mutate([{op: 'set', path: ['approvals', 'highRiskNeedsUser'], value}]); a failed write shows a "not saved"
 * alert; the Switch is disabled when the form is not writable; the card has the look of the other cards
 * (fb-core-settings-card). Black box: core's client.js alone in the scripted DSH page (page.mjs).
 *
 * Techniques: EP HIGHRISK-SET-EP-01 (language → title), EP HIGHRISK-SET-EP-02 (stored absent / true / false /
 * malformed → checked), ST HIGHRISK-SET-ST-01 (on → off → on writes), DT HIGHRISK-SET-DT-01 (write refused /
 * rejected → alert), EP HIGHRISK-SET-EP-03 (not writable → disabled), EP HIGHRISK-SET-EP-04 (the card class).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { importBound } from 'fishball-test-helpers/bind'
import { CORE, DSH, SUBJECT } from './constants.mjs'
import { corePage, settle } from './page.mjs'

const H = Object.freeze({
  path: Object.freeze(['approvals', 'highRiskNeedsUser']),
  title: Object.freeze({ en: 'High-risk approvals need your answer', zh: '高风险批准需要你的回答' }),
  primitive: 'data-primitive',
  switch: 'Switch',
  cardClass: 'fb-core-settings-card',
  set: 'set',
  answer: Object.freeze({ refused: false, rejected: 'reject' }),
  waitMs: 3000, pollMs: 20,
})
const show = (v) => JSON.stringify(v)
const withSetting = (value) => ({ [H.path[0]]: { [H.path[1]]: value } })

/** The card titled `title` (a <section> or any element whose heading is the title), and its one Switch. */
function cardOf(page, title) {
  const headings = findAll(page.tree(), (n) => /^h[1-6]$/.test(n.tag) && textOf(n).trim() === title)
  assert.equal(headings.length, 1, 'cards titled ' + show(title) + ': ' + headings.length)
  const parents = new Map()
  const index = (nodes, parent) => { for (const n of nodes) if (typeof n !== 'string') { parents.set(n, parent); index(n.children ?? [], n) } }
  index(page.tree(), null)
  // The card is the nearest ancestor holding a Switch, widened to its own card-class box when it has one.
  let card = headings[0]
  while (card && !findAll([card], (n) => n.props[H.primitive] === H.switch).length) card = parents.get(card)
  assert.ok(card, 'no Switch around the card titled ' + show(title))
  for (let at = card; at; at = parents.get(at)) if (String(at.props.className ?? '').split(/\s+/).includes(H.cardClass)) { card = at; break }
  const [control, ...more] = findAll([card], (n) => n.props[H.primitive] === H.switch)
  assert.deepEqual(more, [], 'more than one Switch in the card')
  return { card, control, parents }
}
const toggle = async (control, on) => { control.props.onChange?.(on); await settle() }

export function registerHighRiskSettingCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  // ---------------------------------------------------------------- Node: core's Config (default on, loose)
  // The lead's update (f): a malformed stored value reads as on (the safety switch fails closed); core still starts.
  for (const [label, raw, expected] of [
    ['absent', {}, true],
    ['approvals absent', { other: 1 }, true],
    ['true', withSetting(true), true],
    ['false', withSetting(false), false],
    ['a string', withSetting('off'), true],
    ['a number', withSetting(0), true],
    ['null', withSetting(null), true],
  ]) {
    t('HIGHRISK-CFG-EP-01', label, `core's Config with approvals.highRiskNeedsUser ${label} parses and reads ${expected}`, async () => {
      const mod = await importBound(SUBJECT.config)
      const config = mod.Config(raw)
      assert.equal(mod.valueAt(config, [...H.path]), expected)
    })
  }

  for (const lang of DSH.locales) {
    t('HIGHRISK-SET-EP-01', lang, `(${lang}) core's settings page has one card titled ${show(H.title[lang])} holding one DSH Switch`, async (c) => {
      const page = await corePage(c, { lang })
      cardOf(page, H.title[lang])
    })
  }
  for (const [label, core, checked] of [
    ['absent', {}, true],
    ['approvals absent', { other: 1 }, true],
    ['true', withSetting(true), true],
    ['false', withSetting(false), false],
  ]) {
    t('HIGHRISK-SET-EP-02', label, `stored approvals.highRiskNeedsUser ${label} → the Switch is ${checked ? 'checked' : 'unchecked'}`, async (c) => {
      const page = await corePage(c, { core })
      assert.equal(Boolean(cardOf(page, H.title.en).control.props.checked), checked)
    })
  }
  t('HIGHRISK-SET-ST-01', 'on → off → on', "each toggle writes exactly mutate([{op: 'set', path: ['approvals', 'highRiskNeedsUser'], value}]) through core's form; the stored value and the Switch follow", async (c) => {
    const page = await corePage(c)
    for (const next of [false, true]) {
      const before = page.world.mutations.length
      await toggle(cardOf(page, H.title.en).control, next)
      assert.deepEqual(page.world.mutations.slice(before).map((m) => ({ ns: m.ns, ops: m.ops })), [{ ns: CORE.namespace, ops: [{ op: H.set, path: [...H.path], value: next }] }])
      assert.equal(page.coreValue()?.[H.path[0]]?.[H.path[1]], next)
      assert.equal(Boolean(cardOf(page, H.title.en).control.props.checked), next)
    }
  })
  for (const [row, answer] of Object.entries(H.answer)) {
    t('HIGHRISK-SET-DT-01', row, `the Host ${row} the write: a visible role=alert "not saved" line in the card; the stored value is unchanged`, async (c) => {
      const page = await corePage(c)
      page.world.mutateAnswer = answer
      await toggle(cardOf(page, H.title.en).control, false)
      const alertsOf = () => findAll([cardOf(page, H.title.en).card], (n) => n.props.role === 'alert' && textOf(n).trim() !== '')
      // Harness wait: the refusal lands after the write's promise settles.
      await until(async () => { await settle(); return alertsOf().length > 0 }, H.waitMs, H.pollMs)
      const alerts = alertsOf()
      assert.equal(alerts.length, 1, 'alerts: ' + show(alerts.map(textOf)))
      assert.match(textOf(alerts[0]), /not saved/i)
      assert.equal(page.coreValue()?.[H.path[0]]?.[H.path[1]], undefined)
    })
  }
  t('HIGHRISK-SET-EP-03', 'not writable', 'a form that is not writable → the Switch is disabled', async (c) => {
    const page = await corePage(c, { core: null })
    page.world.serve(CORE.namespace, {}, { writable: false })
    await settle()
    assert.equal(cardOf(page, H.title.en).control.props.disabled, true)
  })
  t('HIGHRISK-SET-EP-04', 'card look', `the card carries the class ${H.cardClass} the other cards carry`, async (c) => {
    const page = await corePage(c)
    const { card, parents } = cardOf(page, H.title.en)
    let at = card
    while (at && !String(at.props.className ?? '').split(/\s+/).includes(H.cardClass)) at = parents.get(at)
    assert.ok(at, 'no ' + H.cardClass + ' around the card')
    assert.ok(findAll(page.tree(), (n) => String(n.props.className ?? '').split(/\s+/).includes(H.cardClass)).length > 1, 'no other card has the class')
  })
}
