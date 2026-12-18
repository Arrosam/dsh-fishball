/**
 * C08 test data (DESIGN §41.1 Q2 / §41.2 C08): a long Chinese multiline free-form answer with blank lines, non-BMP
 * emoji and a unique trailing marker at the very end, and the same answer with a repeated body paragraph and an
 * extended last line. Test data only; every string is trimmed (core normalizes outer whitespace) and carries no
 * composer mark.
 */
import assert from 'node:assert/strict'

export const C08 = Object.freeze({
  /** Minimum code points required by the acceptance case (the old protocol cap was 500). */
  minCodePoints: 10_000,
  tail: 'C08-TRAILING-MARKER-🚀-END',
  repeatedParagraph: '重复的正文段落：这一段必须按原样保留每一次出现，绝不能去重。',
  repeatedTimes: 3,
  lastLine: '最后一行：保留原始换行与结尾。',
  extendedLastLine: '最后一行：已经延长，并保留所有重复段落。',
  start: '自由回答开始。\n\n',
  answerPrefix: 'Fishball question card answer: ',
  blank: '\n\n',
})

const BLOCK = '第一段：中文多行自由回答，保留每一个字符与换行。\n第二段：中间有空白行，也有非 BMP 表情 🚀 和 𠀀。\n\n'

/** A long base far over `C08.minCodePoints`, with blank lines and non-BMP emoji, ending in a newline. */
function base() {
  const parts = []
  let length = [...C08.start].length
  for (let index = 1; length < C08.minCodePoints; index += 1) {
    const piece = `第 ${index} 节\n` + BLOCK + (index % 5 === 0 ? '🌕🌕\n\n' : '')
    parts.push(piece)
    length += [...piece].length
  }
  return parts.join('')
}

/** One ordinary free-form answer: at least 10,000 code points, multiline, blank lines, non-BMP emoji, trailing marker. */
export function buildLongAnswer({ repeatParagraph = false, lastLine = C08.lastLine } = {}) {
  const repeated = repeatParagraph
    ? [C08.repeatedParagraph + '\n\n', '穿插的一段文字。\n\n', C08.repeatedParagraph + '\n\n', '再过一段。\n\n', C08.repeatedParagraph + '\n\n'].join('')
    : ''
  const text = C08.start + base() + repeated + lastLine + C08.tail
  assert.ok([...text].length >= C08.minCodePoints, 'harness: long answer code points')
  assert.equal(text.trim(), text, 'harness: the answer has no outer white space (core trims it)')
  assert.ok(text.endsWith(C08.tail), 'harness: trailing marker at the very end')
  return text
}

export const LONG_ANSWER = buildLongAnswer()
export const REPEATED_ANSWER = buildLongAnswer({ repeatParagraph: true, lastLine: C08.extendedLastLine })

/** How many times `needle` occurs in `text` (literal, non-overlapping). */
export const countOf = (text, needle) => text.split(needle).length - 1

/** The JSON envelope carried after the answer prefix on the last line of a reply text block. */
export function envelopeOf(text) {
  const separator = C08.blank + C08.answerPrefix
  const at = text.lastIndexOf(separator)
  assert.ok(at >= 0, 'no answer envelope in ' + JSON.stringify(text.slice(0, 200)))
  return JSON.parse(text.slice(at + separator.length))
}

/** The readable summary line before the blank line and envelope. */
export function summaryOf(text) {
  const at = text.lastIndexOf(C08.blank + C08.answerPrefix)
  assert.ok(at >= 0, 'no answer envelope in ' + JSON.stringify(text.slice(0, 200)))
  return text.slice(0, at)
}
