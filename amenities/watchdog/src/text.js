/** Text normalization shared by the brief tools, the verdict reader and the model setting. */
const ELLIPSIS = '…'

/** A string trimmed; anything else is the empty string. */
export const trimmed = (value) => (typeof value === 'string' ? value.trim() : '')

/** `text` cut to `chars` code points, the last one an ellipsis when it was cut. */
export function clip(text, chars) {
  const points = [...text]
  return points.length <= chars ? text : points.slice(0, chars - 1).join('') + ELLIPSIS
}
