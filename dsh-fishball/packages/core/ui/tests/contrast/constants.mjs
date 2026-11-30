/**
 * Vocabulary for the UI-FIX-F / RESHOOT contrast rows (README.md in this folder).
 *
 * Sources, and only these: the user's UI-FIX-F requirements (2026-11-18: the reason textarea's
 * placeholder at least 4.5:1 against the textarea's own fill, both DSH themes, DSH tokens only,
 * behaviour unchanged) and RESHOOT fix 1 (2026-11-18: the open ask card's warning badge); WCAG 2.x
 * (fishball-test-helpers/wcag); DSH's public theme (dsh-client-ui-theme: light is `body`, dark is
 * `body[data-ds-dark-theme]`) and its web frontend's shipped page. No value comes from the
 * implementation, which these rows never read.
 */

/**
 * The page languages and the placeholder each one shows. NO-DIRECT-TO-USER part 2 (the user, 2026-11-30,
 * R5) removed the permission card and its "Reason" / "理由" box; the measured box is now an own question
 * row's answer box, whose placeholder is its label (the question-card rows' words, question.custom).
 */
export const PLACEHOLDER = Object.freeze({ en: 'Your own answer (optional)', zh: '你自己的回答（可选）' })

/** DSH's own default placeholder colour (the frontend's `::placeholder` rule): the 1.26:1 before UI-FIX-F. */
export const DSH_TOKEN = Object.freeze({ defaultPlaceholder: '--dsw-alias-label-dimmed' })

/** The drawn cards' public hooks. */
export const HOOK = Object.freeze({
  askCard: '[data-fishball-ask]',
  reason: 'textarea',
  /** The sidebar list's measured element: the expanded row's button (only the open row carries aria-expanded in the written HTML: a false prop is dropped). */
  expandedRow: 'button[aria-expanded]',
  body: 'body',
  /** The DSH stand-in's primitive name for a Tag. */
  tagPrimitive: 'Tag',
})

/** The shared pile replaces per-card warning Tags; its total must still meet text contrast in both themes. */
export const ASK_BADGE = Object.freeze({
  singleRequestCount: '1',
  openTone: 'warning',
  /** Test-owned handles for the shared badge and the DSH warning Tag control. */
  marker: 'data-fbtest-ask-badge',
  reference: 'data-fbtest-reference-tag',
  referenceText: 'FBTEST reference Tag',
})

/**
 * The card variants the decision tables draw (re-baselined by R5, 2026-11-30: only Fishball's own question
 * cards are drawn): a free-text question, and a question with options and a header (its answer box is the
 * optional custom answer). Each is one lone row, which starts open.
 */
export const CARD_VARIANT = Object.freeze({
  'free question': Object.freeze({}),
  'choice question': Object.freeze({ header: 'FBTEST-H Branch', options: Object.freeze([{ label: 'Preview' }, { label: 'Stable' }]) }),
})

/**
 * The pending pile's amber frame (the user, 2026-11-29, Part B): DSH's warning tokens
 * (dsh-client-ui-theme --dsw-alias-state-warn-*), the properties that draw a frame, and the fixture's
 * open-card count.
 */
export const WARN_FRAME = Object.freeze({
  tokenPrefix: '--dsw-alias-state-warn-', frameProps: Object.freeze(['border', 'outline', 'box-shadow']), cards: 2,
  /** The approved redesign (the user, 2026-11-29): a 1px warn-primary frame, and the heading's accent is its small amber dot. */
  primary: '--dsw-alias-state-warn-primary', width: '1px', borderKind: 'border-', beacon: '.fb-ask-beacon',
  fillProps: Object.freeze(['background', 'background-color']),
})

/** Colour-bearing properties a token-only check reads, per measured element. */
export const COLOUR_PROPS = Object.freeze(['color', 'background', 'background-color', 'box-shadow', 'border', 'border-color', 'outline', 'outline-color'])
/** CSS-wide or derived colour words that are not a hard-coded colour value. */
export const NOT_LITERAL = Object.freeze(['transparent', 'currentcolor', 'inherit', 'initial', 'unset', 'revert', 'none'])
/** A custom-property declaration (its value may hold a token). */
export const CUSTOM_PROPERTY = '--'
