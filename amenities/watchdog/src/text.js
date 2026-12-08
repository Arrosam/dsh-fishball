/** Text normalization shared by the brief tools, the verdict reader, the model setting and the judge's prompt. */
const ELLIPSIS = '…'

/** A string trimmed; anything else is the empty string. */
export const trimmed = (value) => (typeof value === 'string' ? value.trim() : '')

/**
 * `value` as JSON on one line, with no `<` or `>`. JSON.stringify already escapes line feeds and
 * carriage returns in strings; U+2028 and U+2029 are valid unescaped in JSON but read as line
 * breaks by some readers, and `<`/`>` are escaped so a fence marker built from them can never occur
 * inside the value. Each escape is JSON's own, so the value parses back unchanged.
 */
export const jsonLine = (value) => JSON.stringify(value).replace(/[\u2028\u2029<>]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** `text` cut to `chars` code points, the last one an ellipsis when it was cut. */
export function clip(text, chars) {
  const points = [...text]
  return points.length <= chars ? text : points.slice(0, chars - 1).join('') + ELLIPSIS
}
