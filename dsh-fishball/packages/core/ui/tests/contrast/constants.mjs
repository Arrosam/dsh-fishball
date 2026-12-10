/**
 * Vocabulary for the contrast rows (README.md in this folder).
 *
 * Sources, and only these: the user's UI-FIX-F requirements (2026-11-18: a placeholder at least 4.5:1
 * against its own fill, both DSH themes, DSH tokens only), the question deck's R12 (design v9, 2026-12-10:
 * the composer copy's placeholder and the pile count meet WCAG AA 4.5:1 in light and dark on DSH tokens);
 * WCAG 2.x (fishball-test-helpers/wcag); DSH's public theme (dsh-client-ui-theme: light is `body`, dark is
 * `body[data-ds-dark-theme]`) and its web frontend's shipped page. No value comes from the implementation.
 */

/** The deck's composer copy placeholder per language (R12 gives the English words; zh is checked as its own). */
export const DECK = Object.freeze({ placeholder: Object.freeze({ en: 'Type your answer, or pick an option', zh: null }) })

/** DSH's own default placeholder colour (the frontend's `::placeholder` rule): the 1.26:1 before UI-FIX-F. */
export const DSH_TOKEN = Object.freeze({ defaultPlaceholder: '--dsw-alias-label-dimmed' })

/** The measured elements' public hooks. */
export const HOOK = Object.freeze({
  deck: '[data-fishball-deck]',
  composer: '[data-fishball-deck-composer] textarea',
  pile: '[data-fishball-asks]',
  pileCount: '[data-fishball-asks-count]',
  /** The sidebar list's measured element: the expanded row's button (only the open row carries aria-expanded in the written HTML: a false prop is dropped). */
  expandedRow: 'button[aria-expanded]',
  body: 'body',
})

/** Colour-bearing properties a token-only check reads, per measured element. */
export const COLOUR_PROPS = Object.freeze(['color', 'background', 'background-color', 'box-shadow', 'border', 'border-color', 'outline', 'outline-color'])
/** CSS-wide or derived colour words that are not a hard-coded colour value. */
export const NOT_LITERAL = Object.freeze(['transparent', 'currentcolor', 'inherit', 'initial', 'unset', 'revert', 'none'])
/** A custom-property declaration (its value may hold a token). */
export const CUSTOM_PROPERTY = '--'
