// Shared test readers for the board's theme colour (main-session appearance): the page publishes the main session's
// accent on <html> as --fishball-theme (fishball-page); the board root binds --fb-tb-theme to it and its hover rules
// overlay 30% of it (falling back to Fishball magenta when nothing is published). Test data and pure readers only.
import { parseColour } from 'fishball-test-helpers/wcag'

/** The requirement's contract for the theme binding (test data, not read from the client). */
export const MAIN_THEME = Object.freeze({
  /** Published on <html> (document.documentElement, inline) by fishball-page while it is mounted. */
  pageVar: '--fishball-theme',
  /** The board's own theme property, declared by the board root's CSS as var(--fishball-theme). */
  boardVar: '--fb-tb-theme',
  /** The brand accent: always Fishball magenta, never recoloured by the theme or a DeepSeek override. */
  accentVar: '--fb-tb-accent', accent: '#EC0A6E',
  /** The hover overlay's fallback when no theme is published. */
  fallback: '#EC0A6E',
  share: 0.3,
  /** Retired hooks: the root's theme attribute and the page's DeepSeek brand attribute. */
  retired: Object.freeze({ themeAttr: 'data-fishball-theme', pageBrand: 'data-fishball-page-brand', deepseek: 'deepseek' }),
  /** One 8-bit step and a half per channel and alpha: rounding of a computed colour. */
  tolerance: 1.5 / 255,
  /**
   * The Project page avatar (lead's defect list D3, 2026-12-21): its hover mixes the theme into its own background, as
   * the Home tile's does; a coloured seat's own background is the seat surface property.
   */
  avatar: Object.freeze({ cls: 'fb-tb-project-avatar', colored: 'data-fishball-icon-color', seatSurface: 'var(--fb-tb-seat-surface)' }),
})

/** A regular-expression source matching `text` literally. */
export const esc = (text) => text.replace(/[.*+?^${}()|[\]\\#-]/g, '\\$&')
/** var(--fb-tb-theme, #EC0A6E): the hover's theme reference with its magenta fallback. */
const THEME_REF = String.raw`var\(\s*` + esc(MAIN_THEME.boardVar) + String.raw`\s*,\s*` + esc(MAIN_THEME.fallback) + String.raw`\s*\)`
/** The hover overlay's head as a regular-expression source: `color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%,`. */
export const OVERLAY = String.raw`color-mix\(\s*in\s+srgb\s*,\s*` + THEME_REF + String.raw`\s+30%\s*,`
/** The whole overlay over `own` (a background's CSS text): color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%, own). */
export const overlayOver = (own) => 'color-mix(in srgb, var(' + MAIN_THEME.boardVar + ', ' + MAIN_THEME.fallback + ') 30%, ' + own + ')'
/** Two CSS value texts are the same up to white space and letter case. */
export const sameCss = (a, b) => [a, b].map((text) => String(text ?? '').replace(/\s+/g, '').toLowerCase()).reduce((x, y) => x === y)

/**
 * Publish (`hex`) or withdraw (`null`) the main theme the way fishball-page does: an inline custom property on <html>.
 * Runs in Chromium through the harness page object.
 */
export const publishTheme = (page, hex) => page.evaluate(({ name, value }) => {
  const style = document.documentElement.style
  if (value === null) style.removeProperty(name)
  else style.setProperty(name, value)
  return document.documentElement.style.getPropertyValue(name)
}, { name: MAIN_THEME.pageVar, value: hex })

/** color-mix(in srgb, top share, bottom): premultiplied interpolation of {r, g, b, a} colours. */
export function srgbMix(top, bottom, share) {
  const a = top.a * share + bottom.a * (1 - share)
  const channel = (k) => (a === 0 ? 0 : (top[k] * top.a * share + bottom[k] * bottom.a * (1 - share)) / a)
  return { r: channel('r'), g: channel('g'), b: channel('b'), a }
}
/** Two {r, g, b, a} colours agree within the rounding tolerance. */
export const near = (x, y, tolerance = MAIN_THEME.tolerance) => ['r', 'g', 'b', 'a'].every((k) => Math.abs(x[k] - y[k]) <= tolerance)
/** The colour stops of a computed background-image (rgb()/rgba()/color(srgb …)), parsed. */
export const gradientStops = (image) => (String(image).match(/(rgba?\([^)]*\)|color\([^)]*\))/g) ?? []).map(parseColour)

// ---- Stylesheet readers (the generated board sheets) ----
/** Flat list of {selector, decls} from CSS text, descending into at-rule blocks. */
export function cssRules(text) {
  const out = []
  let depth = 0; let start = 0; let prelude = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '{') { if (depth === 0) { prelude = text.slice(start, i).trim(); start = i + 1 } depth++ }
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        const body = text.slice(start, i)
        if (prelude.startsWith('@')) out.push(...cssRules(body))
        else out.push({ selector: prelude, decls: body })
        start = i + 1
      }
    }
  }
  return out
}
/** Split a selector list / a selector at top level (outside parentheses). */
export function splitTop(text, sep) {
  const parts = []; let depth = 0; let cur = ''
  for (const ch of text) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (depth === 0 && sep.test(ch)) { parts.push(cur); cur = ''; continue }
    cur += ch
  }
  parts.push(cur)
  return parts.map((p) => p.trim()).filter(Boolean)
}
/** The last compound of a selector (its subject). */
export const subjectOf = (selector) => splitTop(selector, /[\s>+~]/).at(-1) ?? ''
/** Declarations of a rule body as {property: value} (properties lower-cased; custom properties keep their name). */
export const declsOf = (decls) => Object.fromEntries(splitTop(decls, /;/).map((d) => d.trim()).filter(Boolean).map((d) => { const at = d.indexOf(':'); return [d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim()] }))
/** Every rule of the board's sheets, flattened, with its parsed declarations. */
export const sheetRules = (tab) => tab.sheets().flatMap(cssRules).map((r) => ({ selector: r.selector, decls: declsOf(r.decls) }))
