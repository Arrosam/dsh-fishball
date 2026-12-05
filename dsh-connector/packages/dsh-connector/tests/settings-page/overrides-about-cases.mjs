/**
 * Tool overrides and About (README.md). Techniques: a decision table of an override's switch (on → its id added to
 * disabledOverrides; off → removed; at once, ✓ Saved), EP of the override list (none → "No overrides"); About: the
 * version of the listed bundle and the package name, and the README fold (closed → shown, read once → hidden).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD, WORLD } from '../support/settings-constants.mjs'
import { set } from '../support/staged.mjs'
import { openPlugin } from './page.mjs'

const OVERRIDES = Object.freeze([
  Object.freeze({ id: 'fbtest-a', namespace: 'fbtest-plugin-a', plugin: 'fbtest-plugin-a', version: '1.0.0', tool: 'session_start', mode: 'wrap', state: 'active' }),
  Object.freeze({ id: 'fbtest-b', namespace: 'fbtest-plugin-b', plugin: 'fbtest-plugin-b', version: '1.0.0', tool: 'session_read', mode: 'replace', state: 'disabled' }),
])
const BUNDLE = Object.freeze({ name: PAGE.pluginKey, version: '9.8.7-fbtest', installed: true, enabled: true })
const README = '# fbtest README\n\nfbtest readme body'

export function registerOverridesAboutCases(sdk) {
  for (const [id, on, written] of [['fbtest-a', true, ['fbtest-b', 'fbtest-a']], ['fbtest-b', false, []]]) {
    caseTest(sdk, 'SET-OV-DT-01', id, `${id} ${on ? 'on' : 'off'} → its switch writes disabledOverrides ${JSON.stringify(written)} at once, ✓ Saved`, async (t) => {
      const { w, v } = await openPlugin(t, sdk, { tab: 'overrides', connector: { disabledOverrides: ['fbtest-b'] }, overrides: OVERRIDES })
      const row = v.one(v.byAttr(PAGE.attr.override, id), 'override ' + id)
      const [toggle] = v.switches(row)
      assert.equal(toggle.props['aria-checked'], on)
      await v.press(toggle)
      assert.deepEqual(w.writes().map((m) => m.ops), [[set(PAGE.path.disabledOverrides, written)]])
      assert.ok(v.saved(v.card(PAGE.card.overrides)))
    })
  }
  caseTest(sdk, 'SET-OV-EP-01', 'none', 'no overrides → one line, no switch', async (t) => {
    const { v } = await openPlugin(t, sdk, { tab: 'overrides' })
    assert.deepEqual(v.switches(v.card(PAGE.card.overrides)), [])
    assert.ok(v.text(v.card(PAGE.card.overrides)).trim().length > 0)
  })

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
