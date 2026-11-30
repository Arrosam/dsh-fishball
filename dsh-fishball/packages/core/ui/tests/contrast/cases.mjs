/**
 * UI-FIX-F / RESHOOT black-box rows (README.md in this folder): WCAG contrast of the ask card's
 * reason placeholder and of the shared waiting pile's count badge, and the token-only rule, measured in a
 * real headless Chromium on what fishball-ui draws, with DSH's own theme and page styles (page.mjs).
 *
 * Techniques:
 * - Decision table UIFF-ASK-DT-01: card variant (free question, choice question; the permission and ask
 *   variants went with the permission card, R5 2026-11-30) × language × theme → the answer textarea shows
 *   the language's placeholder, painted at least WCAG.text against its own fill;
 * - Decision table RESHOOT-ASKBADGE-DT-01: card variant × language × theme, state open → the badge
 *   shows the shared open-request count, text at least WCAG.text against its own fill;
 * - EP UIFF-TOKENS-EP-01: every declaration of Fishball's own sheets that applies to a measured
 *   element (ask card, sidebar target list, open ask badge) is token-only;
 * - Decision table ASK-AMBER-DT-01 (the user, 2026-11-29, Part B): pile folded / open × theme → the
 *   root's border is a --dsw-alias-state-warn-* token (painted, visible), the heading carries a warn
 *   accent, and the heading title and count badge text reach WCAG.text on their painted backgrounds;
 * - EP ASK-AMBER-EP-01: pending rows → the pile and its hooks exist; an empty frame → no pile;
 * - Control UIFF-ORACLE-CTRL-01: the measuring sees the audited defect (DSH's default placeholder
 *   token and DSH's own warning Tag measure below 4.5:1), so a pass is not an artefact of the page.
 * The WCAG arithmetic itself (old UIFF-ORACLE-BVA-01) is fishball-test-helpers' (HLP-WCAG-*).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { backdrop, over } from 'fishball-test-helpers/wcag'
import { BROWSER, THEME, WCAG, chromeBinary, contrast, parseColour, shown, stopBrowser } from '../support/contrast.mjs'
import { byAttr } from 'fishball-test-helpers/react-shim'
import { ASK_BADGE, CARD_VARIANT, COLOUR_PROPS, CUSTOM_PROPERTY, DSH_TOKEN, HOOK, PLACEHOLDER, WARN_FRAME } from './constants.mjs'
import { BADGE_TARGET, PILE, PILE_TARGET, WARNING_CONTROL_TARGET, askDocument, badgeDocument, emptyDockTree, pileDocument, probed, sidebarDocument, warningControl } from './page.mjs'

const json = (v) => JSON.stringify(v)
const VARIANTS = Object.freeze(Object.keys(CARD_VARIANT))
const LANGS = Object.freeze(Object.keys(PLACEHOLDER))
const ASK_TARGET = `${HOOK.askCard} ${HOOK.reason}`
const token = (name) => `var(${name})`

/** The placeholder's painted colour and the textarea's painted fill. */
function placeholderPaint(result) {
  const fill = backdrop(result.layers)
  return { fill, ink: over(parseColour(result.placeholder.colour), fill, result.placeholder.opacity) }
}
/** The badge's painted fill and text, and the ratio. */
function badgePaint(result) {
  const fill = backdrop(result.toneLayers)
  const text = over(parseColour(result.text), fill)
  return { fill, text, ratio: contrast(text, fill) }
}
/** A browser row: skipped where no Chromium exists. */
function browserRow(id, row, title, fn) {
  caseTest(id, row, title, async (t) => {
    if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
    await fn(t)
  })
}

export function registerContrastCases() {
  after(stopBrowser)
  // ======================================================== UIFF-ASK-DT-01: the reason placeholder
  for (const variant of VARIANTS) for (const lang of LANGS) for (const theme of THEME.all()) {
    browserRow('UIFF-ASK-DT-01', `${variant} ${lang} ${theme.id}`, `(${lang}, ${theme.id}) an open ${variant} row's answer textarea shows ${json(PLACEHOLDER[lang])}; its placeholder has at least ${WCAG.text}:1 against the textarea's own fill`, async (t) => {
      const drawn = await askDocument(t, variant, lang)
      const result = await probed(drawn, theme, { target: ASK_TARGET, root: HOOK.askCard })
      assert.equal(result.placeholderAttr, PLACEHOLDER[lang], 'placeholder text')
      const { fill, ink } = placeholderPaint(result)
      const ratio = contrast(ink, fill)
      t.diagnostic(`measured ${shown(ratio)}:1 (placeholder ${result.placeholder.colour} opacity ${result.placeholder.opacity}, fill ${json(result.layers)})`)
      assert.ok(ratio >= WCAG.text, `placeholder contrast ${shown(ratio)}:1 < ${WCAG.text}:1 (${theme.id}; placeholder ${result.placeholder.colour} opacity ${result.placeholder.opacity} over ${json(result.layers)})`)
    })
  }

  // ================================================== RESHOOT-ASKBADGE-DT-01: the shared count badge
  for (const variant of VARIANTS) for (const lang of LANGS) for (const theme of THEME.all()) {
    browserRow('RESHOOT-ASKBADGE-DT-01', `open ${variant} ${lang} ${theme.id}`, `(${lang}, ${theme.id}) the shared badge shows ${json(ASK_BADGE.singleRequestCount)} and meets ${WCAG.text}:1 text contrast`, async (t) => {
      const result = await probed(await badgeDocument(t, variant, lang), theme, { target: BADGE_TARGET, root: HOOK.body })
      assert.equal(result.shownText, ASK_BADGE.singleRequestCount, 'single-request badge count')
      const paint = badgePaint(result)
      t.diagnostic(`measured ${shown(paint.ratio)}:1 (text ${result.text}, badge ${json(result.toneLayers)})`)
      assert.ok(paint.ratio >= WCAG.text, `shared badge text contrast ${shown(paint.ratio)}:1 < ${WCAG.text}:1 (${theme.id})`)
    })
  }

  // ===================================================== UIFF-TOKENS-EP-01: DSH design tokens only
  const tokenRows = [
    ['ask card', (t) => askDocument(t, VARIANTS[0], LANGS[0]), { target: ASK_TARGET, root: HOOK.askCard }],
    // Re-baselined (MULTI-3): the status card is replaced by the sidebar target list.
    ['target list', (t) => sidebarDocument(t, LANGS[0]), { target: HOOK.expandedRow, root: HOOK.body }],
    ['shared badge', (t) => badgeDocument(t, VARIANTS[0], LANGS[0]), { target: BADGE_TARGET, root: HOOK.body }],
  ]
  for (const [label, draw, arg] of tokenRows) for (const theme of THEME.all()) {
    browserRow('UIFF-TOKENS-EP-01', `${label} ${theme.id}`, `(${theme.id}) the ${label}: every colour declaration of Fishball's own sheets on the measured elements uses DSH tokens, no hard-coded colour`, async (t) => {
      const result = await probed(await draw(t), theme, arg)
      const colourDecls = result.declarations.filter((d) => COLOUR_PROPS.includes(d.property) || d.property.startsWith(CUSTOM_PROPERTY))
      assert.ok(colourDecls.length > 0, 'precondition: Fishball\'s sheets colour the measured elements')
      assert.deepEqual(colourDecls.filter((d) => d.literals.length > 0).map((d) => `${d.selector} { ${d.property}: ${d.value} }`), [], 'declarations with hard-coded colours')
    })
  }

  // ======================================================= UIFF-ORACLE-CTRL-01: the defect is seen
  for (const theme of THEME.all()) {
    browserRow('UIFF-ORACLE-CTRL-01', `placeholder ${theme.id}`, `(${theme.id}) control: DSH's default placeholder token ${DSH_TOKEN.defaultPlaceholder} over the same textarea fill is below ${WCAG.text}:1`, async (t) => {
      const colour = token(DSH_TOKEN.defaultPlaceholder)
      const result = await probed(await askDocument(t, VARIANTS[0], LANGS[0]), theme, { target: ASK_TARGET, root: HOOK.askCard, colours: [colour] })
      const { fill } = placeholderPaint(result)
      const ratio = contrast(over(parseColour(result.colours[colour]), fill), fill)
      t.diagnostic(`control measured ${shown(ratio)}:1`)
      assert.ok(ratio < WCAG.text, `the default placeholder token measures ${shown(ratio)}:1, so the oracle cannot tell the audited defect apart`)
    })
  }
  browserRow('UIFF-ORACLE-CTRL-01', 'warning Tag light', `(light) control: DSH's own ${ASK_BADGE.openTone} Tag on the page background, outside the card, measures below ${WCAG.text}:1`, async (t) => {
    const drawn = warningControl(await askDocument(t, VARIANTS[0], LANGS[0]))
    const reference = await probed(drawn, THEME.light, { target: WARNING_CONTROL_TARGET, root: HOOK.body })
    const { ratio } = badgePaint(reference)
    t.diagnostic(`control measured ${shown(ratio)}:1 (text ${reference.text} over ${json(reference.toneLayers)})`)
    assert.ok(ratio < WCAG.text, `DSH's ${ASK_BADGE.openTone} Tag measures ${shown(ratio)}:1, so the oracle cannot tell the audited defect apart`)
  })
  // ======================================== ASK-AMBER-DT-01 / EP-01: the amber frame (the user, 2026-11-29, Part B)
  const warnIn = (d) => d.value.includes(WARN_FRAME.tokenPrefix)
  for (const open of [false, true]) for (const theme of THEME.all()) {
    const state = open ? 'open' : 'folded'
    browserRow('ASK-AMBER-DT-01', `${state} ${theme.id}`, `(${theme.id}) the ${state} pile with pending rows: its root has a ${WARN_FRAME.width} ${WARN_FRAME.primary} frame, the heading's warn accent is its small amber dot (no warn fill), and the heading title and count badge reach ${WCAG.text}:1 on their painted backgrounds`, async (t) => {
      const drawn = await pileDocument(t, { cards: WARN_FRAME.cards, open })
      // The root's frame (the approved redesign, the user, 2026-11-29): a 1px border in --dsw-alias-state-warn-primary,
      // declared in Fishball's own sheet and painted in that token's colour.
      const warnPrimary = token(WARN_FRAME.primary)
      const root = await probed(drawn, theme, { target: PILE_TARGET.root, root: PILE_TARGET.root, colours: [warnPrimary] })
      const frame = root.declarations.filter((d) => WARN_FRAME.frameProps.some((p) => d.property === p || d.property.startsWith(p + '-')) && d.value.includes(WARN_FRAME.primary))
      assert.ok(frame.length > 0, 'the pile root has no border declaration with ' + WARN_FRAME.primary + ': ' + json(root.declarations.filter((d) => WARN_FRAME.frameProps.some((p) => d.property.startsWith(p)))))
      assert.ok(frame.some((d) => d.value.includes(WARN_FRAME.width)), 'the frame is ' + WARN_FRAME.width + ' wide: ' + json(frame))
      const borders = root.outlines.filter((o) => o.kind.startsWith(WARN_FRAME.borderKind))
      assert.ok(borders.length > 0, 'the pile root paints no border')
      assert.ok(borders.every((o) => o.colour === root.colours[warnPrimary]), 'the frame is painted in ' + WARN_FRAME.primary + ' (' + root.colours[warnPrimary] + '): ' + json(borders))
      // The heading's warn accent is the small amber dot (span.fb-ask-beacon) painted in warn-primary, not a
      // tinted heading: no own-sheet background on the heading title or its containers names a warn token.
      const beacon = await probed(drawn, theme, { target: WARN_FRAME.beacon, root: PILE_TARGET.root, colours: [warnPrimary] })
      assert.equal(beacon.layers[0], beacon.colours[warnPrimary], 'the heading dot is painted in ' + WARN_FRAME.primary + ': ' + json(beacon.layers))
      const heading = await probed(drawn, theme, { target: PILE_TARGET.title, root: PILE_TARGET.root })
      const fills = heading.declarations.filter((d) => WARN_FRAME.fillProps.includes(d.property) && warnIn(d))
      assert.deepEqual(fills, [], 'the heading has no warn fill')
      for (const [label, target] of [['heading title', PILE_TARGET.title], ['count badge', PILE_TARGET.count]]) {
        const result = await probed(drawn, theme, { target, root: PILE_TARGET.root })
        const fill = backdrop(result.layers)
        const ratio = contrast(over(parseColour(result.text), fill), fill)
        t.diagnostic(`${label} measured ${shown(ratio)}:1 (text ${result.text}, layers ${json(result.layers)})`)
        assert.ok(ratio >= WCAG.text, `${label} contrast ${shown(ratio)}:1 < ${WCAG.text}:1 (${state}, ${theme.id}; text ${result.text} over ${json(result.layers)})`)
      }
      if (open) assert.equal(String(byAttr(drawn.tree, PILE.toggle)[0]?.props['aria-expanded']), 'true')
    })
    browserRow('ASK-AMBER-TOKENS-EP-01', `${state} ${theme.id}`, `(${theme.id}) the ${state} pile: every colour declaration of Fishball's own sheets on the heading title and the count badge uses DSH tokens only`, async (t) => {
      const drawn = await pileDocument(t, { cards: WARN_FRAME.cards, open })
      for (const target of [PILE_TARGET.title, PILE_TARGET.count]) {
        const result = await probed(drawn, theme, { target, root: PILE_TARGET.root })
        const colourDecls = result.declarations.filter((d) => COLOUR_PROPS.includes(d.property) || d.property.startsWith(CUSTOM_PROPERTY))
        assert.deepEqual(colourDecls.filter((d) => d.literals.length > 0).map((d) => `${d.selector} { ${d.property}: ${d.value} }`), [], 'declarations with hard-coded colours on ' + target)
      }
    })
  }
  caseTest('ASK-AMBER-EP-01', 'pending vs empty', 'pending rows → the pile root, its toggle and its count hooks are drawn; an empty frame → no pile at all', async (t) => {
    const { tree } = await pileDocument(t, { cards: WARN_FRAME.cards })
    for (const hook of [PILE.section, PILE.toggle, PILE.count]) assert.ok(byAttr(tree, hook).length > 0, 'no ' + hook)
    assert.equal(String(byAttr(tree, PILE.count)[0].props[PILE.count]), String(WARN_FRAME.cards))
    const empty = await emptyDockTree(t)
    assert.deepEqual(byAttr(empty, PILE.section), [], 'an empty pile is drawn')
  })
}
