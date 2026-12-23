/** R3B-07 at the child side of the documented #view=chat&lang=… landing. */
import { caseTest } from 'fishball-test-helpers/cases'
import { en, framedTab, openChild, settings, zh } from '../support/child-locale.mjs'

export function registerEmbedLocaleCases() {
  for (const [row, saved, late] of [['late child', zh, true], ['ready match', en, false]]) {
    caseTest('R3B-07', row, 'after the English landing, native Chinese survives a replacement page on the same document', async (t) => {
      const pref = settings(saved, late)
      const child = await openChild(t, framedTab(en), pref)
      if (late) pref.loaded()
      await child.settle()
      await child.displays(en)
      child.locale.setLocale(zh) // Native Language row's action, after startup is over.
      await child.settle()
      await child.displays(zh)
      await child.replace()
      await child.displays(zh)
    })
  }
  caseTest('R3B-07', 'pending replacement', 'a replacement page mounted before the first settings read finishes the English handoff', async (t) => {
    const pref = settings(zh, true)
    const child = await openChild(t, framedTab(en), pref)
    await child.replace()
    pref.loaded()
    await child.settle()
    await child.displays(en)
  })
  caseTest('R3B-07', 'reload', 'each new child document shows the selected Chinese on an English browser', async (t) => {
    const pref = settings(en, false)
    for (const load of ['first visit', 'reload']) await t.test(load, async (c) => {
      const child = await openChild(c, framedTab(zh), pref)
      await child.displays(zh)
      if (load === 'first visit') {
        child.locale.setLocale(en) // Reload must honor its own admission, not inherit the last UI.
        await child.settle()
        await child.displays(en)
      }
    })
  })
}
