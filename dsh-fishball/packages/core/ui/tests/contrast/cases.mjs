/**
 * UI-FIX-F / RESHOOT black-box rows re-baselined for the question deck (owner-approved design v9, R12,
 * 2026-12-10; README.md in this folder): WCAG contrast of the closed pile's count, and the token-only rule, measured in a real headless Chromium on what fishball-ui
 * draws with DSH's own page and theme styles.
 *
 * Pages: the deck rows use the live deck page (../support/deck-live.mjs: fishball-ui's real entry and asks
 * chunks, DSH's page styles and theme sheets, light = body, dark = body[data-ds-dark-theme]); the sidebar
 * target list keeps the scripted page written into a DSH document (page.mjs).
 *
 * Techniques:
 * - DECK-CONTRAST-DT-01 and the control UIFF-ORACLE-CTRL-01 measured the card's answer field's placeholder; the
 *   owner's native composer requirements (R1, 2026-12-11) removed that field, and the rows with it;
 * - Decision table DECK-CONTRAST-DT-02: theme → the pile count's text at least WCAG.text on its painted backdrop;
 * - EP UIFF-TOKENS-EP-01: every colour declaration of Fishball's own sheets on a measured element is token-only.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { backdrop, over } from 'fishball-test-helpers/wcag'
import { BROWSER, PROBE, THEME, WCAG, chromeBinary, contrast, parseColour, shown, stopBrowser } from '../support/contrast.mjs'
import { deckLive } from '../support/deck-live.mjs'
import { deckFrame, qCard, single } from '../support/deck-cards.mjs'
import { COLOUR_PROPS, CUSTOM_PROPERTY, HOOK, LANG, NOT_LITERAL } from './constants.mjs'
import { probed, sidebarDocument } from './page.mjs'

const json = (v) => JSON.stringify(v)

/** A browser row: skipped where no Chromium exists. */
function browserRow(id, row, title, fn) {
  caseTest(id, row, title, async (t) => {
    if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
    await fn(t)
  })
}
const colourDeclarations = (result) => result.declarations.filter((d) => COLOUR_PROPS.includes(d.property) || d.property.startsWith(CUSTOM_PROPERTY))
const hardCoded = (result) => colourDeclarations(result).filter((d) => d.literals.length > 0).map((d) => `${d.selector} { ${d.property}: ${d.value} }`)

export function registerContrastCases() {
  after(stopBrowser)
  const live = deckLive()
  after(() => live.stop())
  /** The live deck in `lang` and `theme`: the pile closed (`open: false`) or the window open. */
  async function deckPage(t, { lang = 'en', theme = THEME.light, open = true } = {}) {
    const d = await live.open(t, { lang })
    await d.deliver(deckFrame([qCard([single('q', 'FBTEST-CONTRAST question?', ['FBTEST yes', 'FBTEST no'])])]))
    if (open) await d.openDeck()
    await d.run('(() => { document.body.toggleAttribute("data-ds-dark-theme", ' + json(theme.dark) + '); return true })()')
    await d.settle()
    return {
      d,
      /** fishball-test-helpers' colour probe on the live page; Fishball's sheets are the ones mounted after DSH's. */
      async probe(arg) {
        const result = await d.run('(' + PROBE + ')(' + json({ ownSheetsFrom: await d.run('deckProbe.dshSheets'), notLiteral: NOT_LITERAL, ...arg }) + ')')
        assert.equal(result.missing, undefined, 'no element ' + json(result.missing))
        return result
      },
    }
  }

  // ======================================================== DECK-CONTRAST-DT-02: the closed pile's count
  for (const theme of THEME.all()) {
    browserRow('DECK-CONTRAST-DT-02', `pile count ${theme.id}`, `(${theme.id}) the closed pile's count ("· 1") is painted at least ${WCAG.text}:1 on its backdrop`, async (t) => {
      const { probe } = await deckPage(t, { theme, open: false })
      const result = await probe({ target: HOOK.pileCount, root: HOOK.pile })
      assert.ok(result.shownText.includes('1'), 'the count: ' + json(result.shownText))
      const fill = backdrop(result.layers)
      const ratio = contrast(over(parseColour(result.text), fill), fill)
      t.diagnostic(`measured ${shown(ratio)}:1 (text ${result.text}, layers ${json(result.layers)})`)
      assert.ok(ratio >= WCAG.text, `pile count contrast ${shown(ratio)}:1 < ${WCAG.text}:1 (${theme.id})`)
    })
  }

  // ===================================================== UIFF-TOKENS-EP-01: DSH design tokens only
  const deckTokenRows = [
    ['front card option', { open: true }, { target: HOOK.option, root: HOOK.deck }],
    ['pile count', { open: false }, { target: HOOK.pileCount, root: HOOK.pile }],
  ]
  for (const [label, options, arg] of deckTokenRows) for (const theme of THEME.all()) {
    browserRow('UIFF-TOKENS-EP-01', `${label} ${theme.id}`, `(${theme.id}) the ${label}: every colour declaration of Fishball's own sheets on the measured elements uses DSH tokens, no hard-coded colour`, async (t) => {
      const { probe } = await deckPage(t, { theme, ...options })
      const result = await probe(arg)
      assert.ok(colourDeclarations(result).length > 0, 'precondition: Fishball\'s sheets colour the measured elements')
      assert.deepEqual(hardCoded(result), [], 'declarations with hard-coded colours')
    })
  }
  // Re-baselined (MULTI-3): the status card is replaced by the sidebar target list.
  for (const theme of THEME.all()) {
    browserRow('UIFF-TOKENS-EP-01', `target list ${theme.id}`, `(${theme.id}) the target list: every colour declaration of Fishball's own sheets on the measured elements uses DSH tokens, no hard-coded colour`, async (t) => {
      const result = await probed(await sidebarDocument(t, LANG), theme, { target: HOOK.expandedRow, root: HOOK.body })
      assert.ok(colourDeclarations(result).length > 0, 'precondition: Fishball\'s sheets colour the measured elements')
      assert.deepEqual(hardCoded(result), [], 'declarations with hard-coded colours')
    })
  }
}
