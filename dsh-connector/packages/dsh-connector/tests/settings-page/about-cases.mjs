/**
 * About (README.md): the version of the listed bundle and the package name, and the README fold (closed → shown,
 * read once → hidden). Technique: ST.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { PAGE, WORD } from '../support/settings-constants.mjs'
import { openPlugin } from './page.mjs'

const BUNDLE = Object.freeze({ name: PAGE.pluginKey, version: '9.8.7-fbtest', installed: true, enabled: true })
const README = '# fbtest README\n\nfbtest readme body'

export function registerAboutCases(sdk) {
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
