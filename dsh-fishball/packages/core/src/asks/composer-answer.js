/**
 * Reading the answer block the owner sends from DSH's own composer (approach D, the owner,
 * 2026-12-11: "card = answer editor, real composer = sole send port"). The browser deck writes the
 * block at the start of the draft; the owner sends it as one ordinary user message. Pure: the
 * caller (questions.js) decides which card and question each section may settle.
 *
 *   [ask:<cardId>/<encodeURIComponent(questionId)>] <question, whitespace collapsed>
 *   <answer, one or more lines; exactly [skip] when skipped>
 *   ...
 *   [/ask]
 *   <the owner's own text, never part of an answer>
 */
import { QUESTION_CARD } from './constants.js'

const C = QUESTION_CARD.composerAnswer

/** A message's text: its text blocks joined, so a block boundary reads as a line break. */
export const messageText = (message) => (Array.isArray(message?.content) ? message.content : [])
  .filter((block) => block?.type === C.textBlock && typeof block.text === 'string')
  .map(({ text }) => text).join(C.blockJoin)

const decoded = (value) => { try { return decodeURIComponent(value) } catch { return undefined } }

/**
 * `{sections: [{cardId, questionId, answer}]}`. A section's answer runs to the next header, the end
 * line or the end, trimmed (the deck leaves out the end line while a card is expanded, so the owner's
 * text under its header is its answer); sections stop at the first end line. A question id that does
 * not URI-decode drops its section. Text with no header has no sections: it answers nothing.
 */
export function composerSections(text) {
  const lines = text.split(C.lineBreak)
  const sections = []
  let current
  for (const line of lines) {
    if (line.trim() === C.end) break
    const header = C.header.exec(line)
    if (header === null) { current?.lines.push(line); continue }
    current = { cardId: header[1], questionId: decoded(header[2]), lines: [] }
    sections.push(current)
  }
  return {
    sections: sections.filter(({ questionId }) => questionId !== undefined)
      .map(({ cardId, questionId, lines: body }) => ({ cardId, questionId, answer: body.join(C.blockJoin).trim() })),
  }
}

/**
 * The labels (trimmed) `text` lists, read against the KNOWN labels, never split first: a label may itself
 * hold the separator ("Yes, ship it"), as the deck reads it (fishball-ui client.asks-model.js `listOf`).
 * Each item is a label followed by the separator or the end, with white space around items ignored.
 * `undefined` when no reading consists of labels only (then the text is the owner's own).
 */
function labelsListed(text, labels) {
  const memo = new Map()
  const readFrom = (at) => {
    const start = text.length - text.slice(at).trimStart().length
    if (start >= text.length) return []
    if (memo.has(start)) return memo.get(start)
    let reading
    for (const label of labels) {
      if (!label || !text.startsWith(label, start)) continue
      const after = text.length - text.slice(start + label.length).trimStart().length
      if (after < text.length && !text.startsWith(C.choiceSeparator, after)) continue
      const rest = readFrom(after < text.length ? after + C.choiceSeparator.length : after)
      if (rest !== undefined) { reading = [label, ...rest]; break }
    }
    memo.set(start, reading)
    return reading
  }
  return readFrom(0)
}

/**
 * One section's answer to `question` in the route's answer shape, or undefined for an empty one.
 * An option label (or, for multi_select, labels joined by the deck's separator, every one a label)
 * selects; anything else is the owner's own text, so free text never selects an approving option.
 */
export function composerAnswer({ id, options = [], multi_select: multi }, answer) {
  if (answer === '') return undefined
  if (answer === C.skip) return { id, selected: [] }
  const labels = options.map(({ label }) => label)
  const known = labels.map((label) => label.trim())
  const listed = multi === true ? labelsListed(answer, known) : (known.includes(answer.trim()) ? [answer.trim()] : undefined)
  if (listed !== undefined) return { id, selected: labels.filter((label) => listed.includes(label.trim())) }
  return { id, selected: [], custom: answer }
}
