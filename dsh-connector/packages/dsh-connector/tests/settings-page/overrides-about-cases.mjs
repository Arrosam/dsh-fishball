/**
 * Tool overrides and About (README.md). Tool overrides under name shadowing (docs/design/override-name-shadowing
 * UI.md §2.1–§2.4): a read-only list, one group per shadowed built-in tool in the state route's order, its rows newest
 * first and the Built in row (sub dsh-connector) last; each row's word (Active / Shadowed / Quarantined), every row but
 * the active one dimmed; no switch, no Mode tag, no write; the tab purpose; "No overrides" when nothing is shadowed.
 * Techniques: EP of the list (none, groups, each row state, each language), DT of a row's state → word and dim.
 * About: the version of the listed bundle and the package name, and the README fold (closed → shown, read once → hidden).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { openPlugin } from './page.mjs'

const OV = WORD.overrides
const STATE = Object.freeze({ active: 'active', shadowed: 'shadowed', quarantined: 'quarantined' })
/** Fixture: the state route's `overrides` (UI.md §2.3), two groups; the second's plugin is quarantined. */
const PLUGIN = Object.freeze({ a: 'fbtest-plugin-a', b: 'fbtest-plugin-b' })
const VERSION = Object.freeze({ a: '0.3.1', b: '1.2.0' })
const OVERRIDES = Object.freeze([
  Object.freeze({ tool: 'session_start', rows: Object.freeze([
    Object.freeze({ plugin: PLUGIN.a, version: VERSION.a, state: STATE.active }),
    Object.freeze({ plugin: PLUGIN.b, version: VERSION.b, state: STATE.shadowed }),
    Object.freeze({ builtIn: true, state: STATE.shadowed }),
  ]) }),
  Object.freeze({ tool: 'approval_answer', rows: Object.freeze([
    Object.freeze({ plugin: PLUGIN.b, version: VERSION.b, state: STATE.quarantined }),
    Object.freeze({ builtIn: true, state: STATE.active }),
  ]) }),
])
const BUNDLE = Object.freeze({ name: PAGE.pluginKey, version: '9.8.7-fbtest', installed: true, enabled: true })
const README = '# fbtest README\n\nfbtest readme body'

/** The words a row shows, in order: its name, its sub line, its state word. */
const rowWords = (row, lang) => (row.builtIn ? [OV.builtIn[lang], OV.builtInSub] : [row.plugin, row.version]).concat(OV.state[row.state][lang])
/** Whether `words` appear in `text` in this order. */
function inOrder(text, words) {
  let at = 0
  for (const word of words) {
    at = text.indexOf(word, at)
    if (at < 0) return false
    at += word.length
  }
  return true
}
const dimmed = (v, node) => v.find((n) => String(n.props.className ?? '').split(' ').includes(WORLD.dimClass), node).map((n) => v.text(n))
const TAB = 'overrides'
const openOverrides = (t, sdk, options) => openPlugin(t, sdk, { tab: TAB, ...options })

export function registerOverridesAboutCases(sdk) {
  caseTest(sdk, 'SET-OV-EP-01', 'none', 'nothing shadowed → "No overrides", no switch, no group', async (t) => {
    const { v } = await openOverrides(t, sdk)
    const card = v.card(PAGE.card.overrides)
    assert.deepEqual(v.switches(card), [])
    assert.equal(v.text(card).includes(OV.none.en), true, v.text(card))
    assert.deepEqual(v.byAttr(PAGE.attr.override, undefined, card), [])
  })

  for (const lang of ['en', 'zh']) {
    caseTest(sdk, 'SET-OV-EP-02', lang, `(${lang}) one group per shadowed tool in the state's order, headed by the tool name; rows in order with name, sub and state word; Built in (dsh-connector) last; the tab purpose; nothing of the v1 tab`, async (t) => {
      const { w, v } = await openOverrides(t, sdk, { lang, overrides: OVERRIDES })
      const card = v.card(PAGE.card.overrides)
      const groups = v.byAttr(PAGE.attr.override, undefined, card)
      assert.deepEqual(groups.map((g) => g.props[PAGE.attr.override]), OVERRIDES.map((g) => g.tool))
      for (const [i, group] of OVERRIDES.entries()) {
        const text = v.text(groups[i])
        assert.ok(inOrder(text, [group.tool, ...group.rows.flatMap((row) => rowWords(row, lang))]), group.tool + ': ' + text)
      }
      assert.ok(v.text().includes(OV.purpose[lang]), 'no tab purpose')
      for (const old of OV.removed) assert.equal(v.text().includes(old), false, 'still shows ' + old)
      assert.deepEqual(v.switches(card), [], 'a switch is shown')
      assert.deepEqual(w.writes(), [], 'the tab wrote settings')
    })
  }

  for (const group of OVERRIDES) {
    caseTest(sdk, 'SET-OV-DT-01', group.tool, `${group.tool}: every row but the active one is dimmed (${group.rows.map((row) => row.state).join(', ')})`, async (t) => {
      const { v } = await openOverrides(t, sdk, { overrides: OVERRIDES })
      const node = v.byAttr(PAGE.attr.override, group.tool)[0]
      const dim = dimmed(v, node)
      for (const row of group.rows) {
        const name = row.builtIn ? OV.builtIn.en : row.plugin
        // A plugin may appear in another group; within this group its row is the one with its name.
        assert.equal(dim.some((text) => text.includes(name)), row.state !== STATE.active, name + ' ' + row.state + ': ' + JSON.stringify(dim))
      }
    })
  }

  caseTest(sdk, 'SET-ABOUT-ST-01', 'README', 'About shows the bundle\'s version and the package; the README is folded until Show README, read once, and folds again', async (t) => {
    const { w, v } = await openPlugin(t, sdk, { tab: 'about', bundles: [BUNDLE], readme: README })
    assert.ok(await w.until(() => v.text(v.card(PAGE.card.about)).includes(BUNDLE.version)), 'no version')
    assert.ok(v.text(v.card(PAGE.card.about)).includes(PAGE.pluginKey))
    const readmeShown = () => v.find((n) => n.tag === 'pre' && v.shown(n) && v.text(n) === README).length === 1
    assert.equal(readmeShown(), false)
    await v.press(v.button(WORD.readme))
    assert.ok(await w.until(readmeShown), 'the README did not open')
    await v.press(v.button(WORD.readme))
    await v.press(v.button(WORD.readme))
    assert.deepEqual([readmeShown(), w.readmeCalls], [true, 1])
  })
}
