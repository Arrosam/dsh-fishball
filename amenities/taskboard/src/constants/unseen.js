/**
 * Characters nobody sees in a line of text (joiners, direction controls, Unicode tags), which can hide words from the owner
 * that main still reads: where they belong, and the rule that takes the others out.
 */

/** The Indic viramas, beside which a joiner picks the letter's form. */
const VIRAMA = '\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0bcd\\u0c4d\\u0ccd\\u0d4d\\u0dca'
/** Unicode tag characters spelling `region`, as the three subdivision flags carry them after a black flag. */
const tagged = (region) => [...region].map((letter) => `\\u{${(0xe0000 + letter.codePointAt(0)).toString(16)}}`).join('')
/** Every place where such a character belongs, with the characters around it that make it belong (regular expression text, no groups). */
export const JOINS = [
  `\\u{1F3F4}(?:${['gbeng', 'gbsct', 'gbwls'].map(tagged).join('|')})\\u{E007F}`,
  // An emoji, its presentation and skin tone, and more of them joined to it.
  '\\p{Extended_Pictographic}[\\uFE0E\\uFE0F]?\\p{Emoji_Modifier}?(?:\\u200D\\p{Extended_Pictographic}\\uFE0F?\\p{Emoji_Modifier}?)*',
  '[0-9#*]\\uFE0F\\u20E3',
  // Persian and its neighbours break a join inside a word; the word before may be Latin or a number.
  '(?<=[\\p{L}\\p{N}\\p{M}])\\u200C(?=\\p{Script=Arabic})',
  `(?<=[${VIRAMA}])[\\u200C\\u200D]|(?<=\\p{L})\\u200D(?=[${VIRAMA}])`,
].join('|')

/** In what the owner names or quotes also the chosen form of a Han character and of a Mongolian letter; a suggestion's title, a model's words, has no need of one. */
const FORMS = '\\p{Unified_Ideograph}[\\uFE00-\\uFE02\\u{E0100}-\\u{E01EF}]|(?<=(?![\\u180B-\\u180F])\\p{Script=Mongolian})[\\u180B-\\u180D\\u180F]'

/**
 * One place where they belong (captured, so a replacement keeps it), or one bidi, zero-width, invisible-operator or tag
 * character or variation selector that does not. The page's quotes restate it (client.resources.js BOARD.quote.unseen; tests/project-name-unseen ties them).
 */
export const UNSEEN = new RegExp(`(${JOINS}|${FORMS})|[\\u061C\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\uFEFF\\u{E0000}-\\u{E007F}\\p{Variation_Selector}]`, 'gu')
/** A text that shows something: one character that is no space, mark, format or ignorable one, nor one of the two blank symbols. */
export const VISIBLE = /[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\u2800\u{1D159}]/u
/** Ignorable characters UNSEEN leaves (fillers, soft hyphens), but no joiner, variation selector or tag: a kept one changes what is seen. */
const FILLERS = /(?![\u200C\u200D\u{E0000}-\u{E007F}\p{Variation_Selector}])\p{Default_Ignorable_Code_Point}/gu
/** `text` without the unseen characters that do not belong: again until nothing goes, since what one leaves behind may no longer belong either. */
export function withoutUnseen(text) {
  const cleaned = text.replace(UNSEEN, (_match, belongs) => belongs ?? '')
  return cleaned === text ? text : withoutUnseen(cleaned)
}
/** What `text` looks like, for telling two names apart. */
export const looksLike = (text) => withoutUnseen(text.replace(FILLERS, '')).trim()
