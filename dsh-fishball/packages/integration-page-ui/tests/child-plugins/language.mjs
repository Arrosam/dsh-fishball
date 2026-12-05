// R4 (the notice follows the UI language) and R5 (the hiding follows DSH's words in the active language).
import assert from 'node:assert/strict'
import { DSH, LANG } from './constants.mjs'
import { assertInstallEntriesHidden, bar, notices, view } from './fixture.mjs'

const ONLY_EN = Object.freeze({ en: 1, zh: 0 })
const ONLY_ZH = Object.freeze({ en: 0, zh: 1 })

export function registerLanguageCases({ cpTest, pageOf, inJa }) {
  // CP-R4-01 (the en notice once, en from the start) is the first state of CP-R4-03.
  cpTest('CP-R4-02', 'zh', 'in Chinese from the start the toolbar shows the Chinese notice', async () => {
    assert.deepEqual(notices(await view(await pageOf(LANG.zh), LANG.zh)), ONLY_ZH)
  })
  cpTest('CP-R4-03', 'en → zh → en', 'the notice shows once in English and follows each language switch', async () => {
    const page = await pageOf(LANG.en)
    const seen = [notices(await view(page, LANG.en))]
    for (const lang of [LANG.zh, LANG.en]) {
      await page.setLang(lang)
      seen.push(notices(await view(page, lang)))
    }
    assert.deepEqual(seen, [ONLY_EN, ONLY_ZH, ONLY_EN])
  })
  cpTest('CP-R4-04', 'ja', 'a language without its own notice shows DSH\'s fallback (en), not Chinese', async () => {
    assert.deepEqual(notices(await view(await inJa(), LANG.ja.id)), ONLY_EN)
  })

  cpTest('CP-R5-01', 'zh', 'in Chinese from the start the install entries are hidden in Chinese markup', async () => {
    await assertInstallEntriesHidden(await pageOf(LANG.zh), LANG.zh, 'zh')
  })
  for (const [row, from, to] of [['en → zh', LANG.en, LANG.zh], ['zh → en', LANG.zh, LANG.en]]) {
    cpTest(from === LANG.en ? 'CP-R5-02' : 'CP-R5-03', row, 'after switching the language the redrawn page keeps them hidden', async () => {
      const page = await pageOf(from)
      await page.setLang(to)
      await assertInstallEntriesHidden(page, to, row)
    })
  }
  cpTest('CP-R5-04', 'ja', 'in a further language DSH has words for (ja) they are hidden in its markup', async () => {
    const page = await inJa()
    await assertInstallEntriesHidden(page, LANG.ja.id, 'ja')
    bar(await view(page, LANG.ja.id, { tabs: [DSH.discoverId] }), false, 'ja: [Discover] on Installed')
  })
}
