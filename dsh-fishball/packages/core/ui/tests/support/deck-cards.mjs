/**
 * The question deck's test data and the approved design's words (v9, relayed by the lead; approach D, the
 * owner 2026-12-11): Fishball's own question cards as core serves them on the page connection's `asks`
 * topic, projected cards (a Task Board review is a card of source 'fishball-taskboard:review' with
 * requiresAnswer: true), the answers' block the deck writes into DSH's composer draft, and the public hooks
 * the deck draws. Every value is test data in the contract's shape or a word of the requirements; nothing
 * comes from the implementation.
 */
import { DECK_LIVE } from './deck-live.mjs'

export const MANAGER = DECK_LIVE.manager
export const OTHER = DECK_LIVE.other

/** The requirements' words (en, and zh where the requirement gives it). */
export const WORDS = Object.freeze({
  waiting: 'Waiting for you',
  openLabel: Object.freeze({ en: 'Open the questions', zh: '打开问题' }),
  placeholder: 'Type your answer, or pick an option',
  /** The card field's arrow (approach D): it confirms the answer, it never sends. */
  sendLabel: Object.freeze({ en: 'Confirm this answer', zh: '确认此回答' }),
  tag: Object.freeze({ question: 'Question', approval: 'Approval', review: 'Review' }),
  reviewTag: Object.freeze({ en: 'Review', zh: '复核' }),
  highRisk: 'High risk',
  approves: 'Approves the high-risk action',
  /** "Sent N answers · waiting for Fishball" (a prefix: the count's noun may be singular for 1). */
  sent: (n) => 'Sent ' + n + ' answer',
  sentTail: 'waiting for Fishball',
  taskReview: Object.freeze({ en: 'Task review', zh: '任务复核' }),
  done: (k) => '✓ ' + k,
  tick: '✓',
  cap: '99+',
  /** The pick warning (the owner's rule "丢字二次确认", 2026-12-11): an option clicked while the field holds typed text. */
  pickWarning: Object.freeze({ en: 'Selecting an option will clear the text you typed', zh: '选择选项会覆盖掉输入的文本' }),
  /** P2 (the owner, 2026-12-11): an approval card's field holds free text that picks no option. */
  notApproving: Object.freeze({ en: 'Typed text does not approve. To approve, pick the approving option.', zh: '输入的文字不会批准该请求。要批准，请选择批准选项。' }),
  /** D4: a question's maxLength exceeded by the field's trimmed text (code points). */
  tooLong: Object.freeze({ en: (n) => 'At most ' + n + ' characters.', zh: (n) => '最多 ' + n + ' 字。' }),
  /** E1: the front card's footer status: "✓ Skipped" or "✓ Answered · “<text>”" (en / zh). */
  status: Object.freeze({
    skipped: Object.freeze({ en: '✓ Skipped', zh: '✓ 已跳过' }),
    answered: Object.freeze({ en: (text) => '✓ Answered · “' + text + '”', zh: (text) => '✓ 已回答 · “' + text + '”' }),
  }),
})

/** The public hooks (selectors) of the pile and the deck window. */
export const HOOK = Object.freeze({
  pile: '[data-fishball-asks]', toggle: '[data-fishball-asks-toggle]', count: '[data-fishball-asks-count]',
  deck: '[data-fishball-deck]', sheet: 'section.fb-deck-sheet', stack: '.fb-deck-stack',
  early: '[data-fishball-deck-early]', prev: '[data-fishball-deck-prev]', next: '[data-fishball-deck-next]', close: '[data-fishball-deck-close]',
  front: '[data-fishball-deck-front]', back: '.fb-deck-layer.fb-deck-back', tab: '.fb-deck-tab', body: '.fb-deck-body',
  option: (label) => '[data-fishball-deck-front] [data-fishball-deck-option="' + label + '"]',
  skip: '[data-fishball-deck-front] [data-fishball-deck-skip]',
  composer: '[data-fishball-deck-composer] textarea', send: '[data-fishball-deck-send]', sent: '[data-fishball-deck-sent]',
  warning: '[data-fishball-deck-front] [data-fishball-deck-pick-warning]', dshComposer: '[data-fbtest-default-composer] textarea',
  notApproving: '[data-fishball-deck-front] [data-fishball-deck-not-approving]',
  /**
   * B (the owner, 2026-12-11): the ONE edge flash class (client.asks-style.js), on the answered front card's body and on
   * the composer copy for a pick; exit copies (drops) are ghosts. The removed fling's hooks must never appear again.
   */
  flash: 'fb-deck-flash', ghost: 'fb-deck-ghost', frontBody: '[data-fishball-deck-front] .fb-deck-body', cmpCard: '.fb-cmp-card',
  removedExit: Object.freeze(['fb-deck-flung', 'fb-deck-stamp', 'fb-deck-flings']),
  figure: '[data-fishball-deck-front] figure.fb-deck-figure', viewer: '[data-fishball-deck-viewer]',
  backTab: (key) => '.fb-deck-layer.fb-deck-back[data-key=' + JSON.stringify(String(key)) + '] .fb-deck-tab',
  retry: '[data-fishball-stream-retry]',
})

/** sessionStorage keys (interface facts; A7: open and order together say which card is expanded). */
export const STORE = Object.freeze({ open: 'fishball-asks:open', order: 'fishball-asks:order', answers: 'fishball-asks:answers', drafts: 'fishball-asks:drafts', returned: 'fishball-asks:returned', composer: 'fishball-asks:composer' })

const AT = Date.UTC(2026, 11, 1, 9, 30)
let made = 0
/** One of Fishball's own open question cards; each card made is asked one minute after the previous one. */
export function qCard(questions, extra = {}) {
  made += 1
  return { kind: 'question', state: 'open', cardId: 'fbtest-deck-card-' + made, sessionId: MANAGER, askedAt: AT + made * 60_000, questions, ...extra }
}
const options = (labels) => labels.map((l) => (typeof l === 'string' ? { label: l } : l))
export const free = (id, question, extra = {}) => ({ id, question, ...extra })
export const single = (id, question, labels, extra = {}) => ({ id, question, options: options(labels), ...extra })
export const multi = (id, question, labels, extra = {}) => ({ id, question, options: options(labels), multi_select: true, ...extra })
/** The `asks` frame for the manager (`rows` only when given). */
export const deckFrame = (cards, rows, managerSessionId = MANAGER) => ({ managerSessionId, cards, ...(rows ? { rows } : {}) })
/** A deck entry's key: JSON.stringify([cardId, questionId]). */
export const entryKey = (card, q = card.questions[0]) => JSON.stringify([card.cardId, q.id])
/** The Task Board's projected review source (a review is a question card of this source). */
export const REVIEW_SOURCE = 'fishball-taskboard:review'
/**
 * A Task Board review's words (item C, the owner reads Chinese only, 2026-12-11): Chinese only, whatever the UI
 * language — the final review's question and option, a step review's question (stage n/N and the step) and option.
 */
export const REVIEW = Object.freeze({
  option: Object.freeze({ final: '接受', step: '批准' }),
  question: Object.freeze({
    final: '接受此任务？或填写退回理由',
    step: (stage, stages, name) => '复核第 ' + stage + '/' + stages + ' 阶段：' + name + '。批准此步骤？或填写退回理由',
  }),
})
/**
 * A Task Board review as core projects it (fishball-taskboard src/panels.js): one question whose id is the
 * review id, the task title as its header, one option (接受 / 批准), requiresAnswer and the source.
 */
export const reviewCard = (id, title, { question = REVIEW.question.final, option = REVIEW.option.final, ...extra } = {}) =>
  qCard([single(id, question, [option], { header: title })], { cardId: id, requiresAnswer: true, source: REVIEW_SOURCE, ...extra })
/** Another amenity's projected card (any other source). */
export const projectedCard = (questions, source, extra = {}) => qCard(questions, { requiresAnswer: true, source, ...extra })
/** An amenity's contributed (non-answerable) row of the frame's `rows`, drawn by the fishball.waiting.row slot. */
export const ROW_SOURCE = 'fbtest-amenity'
export const contributedRow = (id, title, extra = {}) => ({ id, source: ROW_SOURCE, title, ...extra })

/** The answers' block's words (R3): one section per answered question, then the end line. */
export const BLOCK = Object.freeze({ skip: '[skip]', end: '[/ask]', newline: '\n' })
/** A question's header line: '[ask:<cardId>/<encodeURIComponent(questionId)>] <question, whitespace runs as one space>'. */
export const headerOf = (card, q) => '[ask:' + card.cardId + '/' + encodeURIComponent(q.id) + '] ' + q.question.replace(/\s+/g, ' ').trim()
/** The sections of `answers` = [[card, question, answer]]: each header line, its answer (trimmed, or BLOCK.skip), a newline. */
const sectionsOf = (answers) => answers.map(([card, q, text]) => headerOf(card, q) + BLOCK.newline + (text === BLOCK.skip ? BLOCK.skip : text.trim()) + BLOCK.newline).join('')
/**
 * The block the deck writes at the start of DSH's draft for `answers` = [[card, question, answer]] in deck
 * order, no card expanded (A5); `answer` is the text (trimmed here) or BLOCK.skip. No answers → ''.
 */
export function blockOf(answers) {
  return answers.length === 0 ? '' : sectionsOf(answers) + BLOCK.end + BLOCK.newline
}
/**
 * DSH's draft the deck writes (A4/A5): `answers` as for blockOf (the expanded question left out), `open` = [card,
 * question, text = ''] the expanded front card, or null when none is expanded (then blockOf(answers)). Expanded: the
 * answered sections, then the expanded card's header line LAST, a newline and its answer text exactly as on the card
 * (no [/ask]: everything after that header is its answer).
 */
/**
 * The expanded card's text as the deck itself writes it under the header: a line ended by a newline (empty: nothing).
 * Text the owner types after the header in DSH's composer is left exactly as typed. (A4 does not say whether the
 * deck ends that text with a newline; this follows the sections' own line form and the implementation of 2026-12-11.)
 */
export const asWritten = (text) => (text === '' ? '' : text + BLOCK.newline)
export function draftOf(answers, open = null) {
  if (!open) return blockOf(answers)
  const [card, q, text = ''] = open
  return sectionsOf(answers) + headerOf(card, q) + BLOCK.newline + text
}
/** A one-question card for each of `n` free-text questions. */
export const freeCards = (n, prefix = 'FBTEST-Q') => Array.from({ length: n }, (_x, i) => qCard([free('q', prefix + ' ' + (i + 1) + '?')]))
