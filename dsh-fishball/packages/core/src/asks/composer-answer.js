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
 * `{marked, sections: [{cardId, questionId, answer}]}`. `marked`: some line is a header, so the
 * message is a block send and never the free-text fallback, even when none of its sections applies.
 * A section's answer runs to the next header, the end line or the end, trimmed; sections stop at the
 * first end line. A question id that does not URI-decode drops its section.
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
    marked: lines.some((line) => C.header.test(line)),
    sections: sections.filter(({ questionId }) => questionId !== undefined)
      .map(({ cardId, questionId, lines: body }) => ({ cardId, questionId, answer: body.join(C.blockJoin).trim() })),
  }
}

/**
 * One section's answer to `question` in the route's answer shape, or undefined for an empty one.
 * An option label (or, for multi_select, labels joined by the deck's separator, every one a label)
 * selects; anything else is the owner's own text, so free text never selects an approving option.
 */
export function composerAnswer({ id, options = [], multi_select: multi }, answer) {
  if (answer === '') return undefined
  if (answer === C.skip) return { id, selected: [] }
  const items = (multi === true ? answer.split(C.choiceSeparator) : [answer]).map((item) => item.trim())
  const labels = options.map(({ label }) => label)
  if (items.every((item) => labels.some((label) => label.trim() === item))) {
    return { id, selected: labels.filter((label) => items.includes(label.trim())) }
  }
  return { id, selected: [], custom: answer }
}
