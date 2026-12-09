/**
 * A question card's answer read from the owner's own composer message (constants.js
 * QUESTION_CARD.composerReply; the owner, 2026-12-09). Pure: questions.js decides which cards the
 * quoted questions belong to and records the answers.
 */
import { isOwnerSource } from '../manager/owner-source.js'
import { QUESTION_CARD } from './constants.js'

const R = QUESTION_CARD.composerReply
const flat = (text) => text.trim().replace(R.space, R.oneSpace)

const textOf = (message) => message.content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join(R.lineJoin)

/**
 * Whether an admitted message is the owner's own composer message: the owner's source
 * (owner-source.js), and not a pile answer core sent with the same source (its envelope prefix),
 * whose summary could otherwise quote a question that itself starts with `> `.
 */
export const isOwnerReply = (message) => isOwnerSource(message) && Array.isArray(message.content)
  && !textOf(message).includes(QUESTION_CARD.answerPrefix)

/**
 * A message's quoted blocks (each flattened to one line, as `quotes` compares them) and the rest of
 * its text, the answer. Only text blocks count.
 * @returns {{quotes: string[], answer: string}}
 */
export function replyOf(message) {
  const text = textOf(message)
  const quotes = []
  const rest = []
  let block
  const close = () => { if (block !== undefined) quotes.push(flat(block.join(R.oneSpace))); block = undefined }
  for (const line of text.split(R.lineBreak)) {
    if (R.quoteLine.test(line)) (block ??= []).push(line.replace(R.quoteLine, ''))
    else { close(); rest.push(line) }
  }
  close()
  return { quotes, answer: rest.join(R.lineJoin).trim() }
}

/** Whether a flattened quote is this question's text. */
export const quotes = (question, quote) => flat(question.question) === quote

/**
 * The wire answer of `question` for the answer text: an option's exact label picks that option (so
 * an approving option, sent as it was put in, still approves; high-risk.js), any other text is the
 * user's own answer.
 */
export function answerTo(question, answer) {
  const picked = question.options?.find(({ label }) => label === answer)
  return picked ? { id: question.id, selected: [picked.label] } : { id: question.id, selected: [], custom: answer }
}
