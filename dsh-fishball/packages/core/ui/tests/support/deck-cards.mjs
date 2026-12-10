/**
 * The question deck's test data and the approved design's words (v9, relayed by the lead): Fishball's own
 * question cards as core serves them on the page connection's `asks` topic, the contributed review rows,
 * and the public hooks the deck draws. Every value is test data in the contract's shape or a word of the
 * requirements; nothing comes from the implementation.
 */
import { DECK_LIVE } from './deck-live.mjs'

export const MANAGER = DECK_LIVE.manager
export const OTHER = DECK_LIVE.other

/** The requirements' words (en, and zh where the requirement gives it). */
export const WORDS = Object.freeze({
  waiting: 'Waiting for you',
  openLabel: Object.freeze({ en: 'Open the questions', zh: '打开问题' }),
  sendAnswered: 'Send answered',
  placeholder: 'Type your answer, or pick an option',
  reviewPlaceholder: 'Decide on the card above',
  sendLabel: 'Send answer',
  tag: Object.freeze({ question: 'Question', approval: 'Approval', review: 'Review' }),
  highRisk: 'High risk',
  approves: 'Approves the high-risk action',
  sent: (n) => 'Sent ' + n + ' answer',
  sentTail: 'waiting for Fishball',
  refusal: Object.freeze({
    en: 'Nothing was sent: Fishball refused these answers as a whole. Your answers are kept; send again.',
    zh: '没有发送任何回答：Fishball 整体拒绝了这些回答。你的回答已保留，请重新发送。',
  }),
  /** The kit's refusal reason for code 'expired' (fishball-ui's refusal words). */
  expired: 'This request is no longer open.',
  taskReview: Object.freeze({ en: 'Task review', zh: '任务复核' }),
  stage: Object.freeze({ en: (s, n, name) => 'Review stage ' + s + '/' + n + ': ' + name, zh: '复核阶段' }),
  done: (k) => '✓ ' + k,
  tick: '✓',
  cap: '99+',
  /** The multi-select pick warning (the owner, 2026-12-11): an option clicked while the answer box holds typed text. */
  pickWarning: Object.freeze({ en: 'Changing the options will clear the answer box', zh: '更改选项会清空对话框' }),
})

/** The public hooks (selectors) of the pile and the deck window. */
export const HOOK = Object.freeze({
  pile: '[data-fishball-asks]', toggle: '[data-fishball-asks-toggle]', count: '[data-fishball-asks-count]',
  deck: '[data-fishball-deck]', sheet: 'section.fb-deck-sheet', stack: '.fb-deck-stack',
  early: '[data-fishball-deck-early]', prev: '[data-fishball-deck-prev]', next: '[data-fishball-deck-next]', close: '[data-fishball-deck-close]',
  front: '[data-fishball-deck-front]', back: '.fb-deck-layer.fb-deck-back', tab: '.fb-deck-tab', body: '.fb-deck-body',
  option: (label) => '[data-fishball-deck-front] [data-fishball-deck-option="' + label + '"]',
  skip: '[data-fishball-deck-front] [data-fishball-deck-skip]',
  composer: '[data-fishball-deck-composer] textarea', send: '[data-fishball-deck-send]',
  figure: '[data-fishball-deck-front] figure.fb-deck-figure', viewer: '[data-fishball-deck-viewer]',
  backTab: (key) => '.fb-deck-layer.fb-deck-back[data-key=' + JSON.stringify(String(key)) + '] .fb-deck-tab',
  retry: '[data-fishball-stream-retry]',
})

/** sessionStorage keys (interface facts). */
export const STORE = Object.freeze({ open: 'fishball-asks:open', answers: 'fishball-asks:answers', drafts: 'fishball-asks:drafts', returned: 'fishball-asks:returned' })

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
/** A contributed review row (the Task Board's shape). */
export const reviewRow = (id, title, extra = {}) => ({ id, source: 'fishball-taskboard', title, ...extra })
/** A one-question card for each of `n` free-text questions. */
export const freeCards = (n, prefix = 'FBTEST-Q') => Array.from({ length: n }, (_x, i) => qCard([free('q', prefix + ' ' + (i + 1) + '?')]))
