/**
 * The question deck's test data and the approved design's words (v9, relayed by the lead; the owner's native
 * composer requirements R1–R7, 2026-12-11): Fishball's own question cards as core serves them on the page
 * connection's `asks` topic, projected cards (a Task Board review is a card of source 'fishball-taskboard:review'
 * with requiresAnswer: true), the answer route's body the deck POSTs for one captured send, and the public hooks
 * the deck draws. Every value is test data in the contract's shape or a word of the requirements (fishball-ui's
 * shared refusal words: client.js's kit); nothing comes from the asks chunks.
 */
import { DECK_LIVE } from './deck-live.mjs'
import { cardVersion } from './ask-card.mjs'

export const MANAGER = DECK_LIVE.manager
export const OTHER = DECK_LIVE.other

/** The requirements' words (en, and zh where the requirement gives it). */
export const WORDS = Object.freeze({
  waiting: 'Waiting for you',
  openLabel: Object.freeze({ en: 'Open the questions', zh: '打开问题' }),
  tag: Object.freeze({ question: 'Question', approval: 'Approval', review: 'Review' }),
  reviewTag: Object.freeze({ en: 'Review', zh: '复核' }),
  highRisk: 'High risk',
  approves: 'Approves the high-risk action',
  /** "Sent N answers · waiting for Fishball" (a prefix: the count's noun may be singular for 1). */
  sent: (n) => 'Sent ' + n + ' answer',
  sentTail: 'waiting for Fishball',
  taskReview: Object.freeze({ en: 'Task review', zh: '任务复核' }),
  /** R3: the removed answered marks (✓ on tabs, "✓ n" on the pile). */
  tick: '✓',
  cap: '99+',
  /** R4: the pick tooltip, the same Chinese words on en and zh pages. */
  pickTooltip: '再次点击以覆盖已输入文本',
  /** R7 (the owner's confirmed decision, 2026-12-13): Skip over typed text first asks; the same words on en and zh pages. */
  skipTooltip: 'click again to skip',
  /** P2 (the owner, 2026-12-11): an approval card's field holds free text that picks no option. */
  notApproving: Object.freeze({ en: 'Typed text does not approve. To approve, pick the approving option.', zh: '输入的文字不会批准该请求。要批准，请选择批准选项。' }),
  /**
   * v2 (the owner, 2026-12-15, review-card-reply): why a send is held back. choiceNeeded: text with no option on a
   * question with choiceRequired ("选择" + the option labels joined by "或"); noteNeeded: an option marked needsNote
   * selected without text.
   */
  choiceNeeded: Object.freeze({ en: (labels) => 'Choose ' + labels.join(' or '), zh: (labels) => '选择' + labels.join('或') }),
  noteNeeded: Object.freeze({ en: (label) => '“' + label + '” needs text', zh: (label) => '「' + label + '」需填写文字' }),
  /** v2: the invisible mark a single-choice click puts in DSH's draft (U+2060 WORD JOINER) instead of the label. */
  mark: '\u2060',
  /** R5 / R2: an unknown refusal code is shown as-is after fishball-ui's conflict sentence (client.js's shared refusal words). */
  /** H2 (the audit fixes, 2026-12-12): the reason of DSH's composer block while an answer posts. */
  posting: Object.freeze({ en: 'Sending your answer…', zh: '正在发送回答…' }),
  refusedCode: Object.freeze({ en: (code) => 'Fishball refused that. (' + code + ')', zh: (code) => 'Fishball 拒绝了此操作。（' + code + '）' }),
})

/** The public hooks (selectors) of the pile and the deck window. */
export const HOOK = Object.freeze({
  pile: '[data-fishball-asks]', toggle: '[data-fishball-asks-toggle]', count: '[data-fishball-asks-count]',
  deck: '[data-fishball-deck]', sheet: 'section.fb-deck-sheet', stack: '.fb-deck-stack',
  early: '[data-fishball-deck-early]',
  /** UI-2 (the owner, 2026-12-11): the pager (‹ › and "n / N") and the collapse ⌄ are gone; their hooks must not exist. */
  removedPager: Object.freeze(['[data-fishball-deck-prev]', '[data-fishball-deck-next]', '[data-fishball-deck-count]', '[data-fishball-deck-close]']),
  front: '[data-fishball-deck-front]', back: '.fb-deck-layer.fb-deck-back', tab: '.fb-deck-tab', body: '.fb-deck-body',
  option: (label) => '[data-fishball-deck-front] [data-fishball-deck-option="' + label + '"]',
  skip: '[data-fishball-deck-front] [data-fishball-deck-skip]',
  sent: '[data-fishball-deck-sent]', tooltip: '[data-fishball-deck-pick-warning]',
  /** DSH's composer editor and send button (the stand-in of this conversation). */
  dshInput: '#' + DECK_LIVE.ids.composer + ' ' + DECK_LIVE.composer.input, dshSend: '#' + DECK_LIVE.ids.composer + ' ' + DECK_LIVE.composer.send,
  notApproving: '[data-fishball-deck-front] [data-fishball-deck-not-approving]',
  /**
   * R6 (the owner, 2026-12-11): the ONE edge flash class on the answered front card's body; exit copies (drops) are
   * ghosts. The removed fling's hooks must never appear again.
   */
  flash: 'fb-deck-flash', ghost: 'fb-deck-ghost', frontBody: '[data-fishball-deck-front] .fb-deck-body',
  removedExit: Object.freeze(['fb-deck-flung', 'fb-deck-stamp', 'fb-deck-flings']),
  figure: '[data-fishball-deck-front] figure.fb-deck-figure', viewer: '[data-fishball-deck-viewer]',
  backTab: (key) => '.fb-deck-layer.fb-deck-back[data-key=' + JSON.stringify(String(key)) + '] .fb-deck-tab',
  retry: '[data-fishball-stream-retry]',
  /** The wake-queue rewrite (32d4929de): the deck's Retry of an answer whose result is uncertain (no answer, a 5xx). */
  answerRetry: '[data-fishball-deck-retry]',
  /** The removed answer-length hook: card answers have no length cap (no tooLong hold or hint). */
  removedTooLong: '[data-fishball-deck-too-long]',
})

/**
 * Storage keys (interface facts). sessionStorage: `open` and `order` (A7: together they say which card is expanded).
 * localStorage (the audit fix M2, 2026-12-12: the storage DSH keeps its composer draft in): `drafts(sessionId)` holds
 * the manager conversation's draft binding as JSON {draftKey: the bound card's entry key or null, drafts: {entryKey:
 * {text, references, command, picks}}}.
 */
export const STORE = Object.freeze({ open: 'fishball-asks:open', order: 'fishball-asks:order', drafts: (sessionId) => 'fishball-asks:drafts.' + sessionId })
/** The draft binding's sessionStorage keys before M2 (2026-12-12): nothing may be written there any more. */
export const RETIRED_STORE = Object.freeze(['fishball-asks:draft-key', 'fishball-asks:drafts'])

/** The window's height cap (CSS px): UI-4 (2026-12-11) set 720; the owner's rework item 2 (2026-12-12) raised it by 50%. */
export const MAX_SHEET_PX = 1080
/** The cap before the rework (CSS px): a distance just above it is no longer clamped. */
export const OLD_MAX_SHEET_PX = 720

const AT = Date.UTC(2026, 11, 1, 9, 30)
let made = 0
/**
 * One of Fishball's own open question cards; each card made is asked one minute after the previous one. Its version
 * (echoed by the deck's answer) follows its final card id unless `extra` names one.
 */
export function qCard(questions, extra = {}) {
  made += 1
  const card = { kind: 'question', state: 'open', cardId: 'fbtest-deck-card-' + made, sessionId: MANAGER, askedAt: AT + made * 60_000, questions, ...extra }
  return { version: cardVersion(card.cardId), ...card }
}
const options = (labels) => labels.map((l) => (typeof l === 'string' ? { label: l } : l))
export const free = (id, question, extra = {}) => ({ id, question, ...extra })
export const single = (id, question, labels, extra = {}) => ({ id, question, options: options(labels), ...extra })
export const multi = (id, question, labels, extra = {}) => ({ id, question, options: options(labels), multi_select: true, ...extra })
/**
 * The `asks` frame for the manager (`rows` only when given). Core's round fields (deckId, queuedCount) are left to
 * deck-live's simulated round, which stamps the current round on delivery and moves on only when a round closes.
 */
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
  option: Object.freeze({ final: '接受', step: '批准', sendBack: '退回' }),
  question: Object.freeze({
    final: '接受此任务？',
    step: (stage, stages, name) => '复核第 ' + stage + '/' + stages + ' 阶段：' + name + '。批准此步骤？',
  }),
})
/**
 * A Task Board review as core projects it (fishball-taskboard src/panels.js; v2, the owner 2026-12-15): one question
 * whose id is the review id, the task title as its header, two options (接受 / 批准, then 退回 marked needsNote),
 * choiceRequired, requiresAnswer and the source.
 */
export const reviewCard = (id, title, { question = REVIEW.question.final, option = REVIEW.option.final, ...extra } = {}) =>
  qCard([single(id, question, [option, { label: REVIEW.option.sendBack, needsNote: true }], { header: title, choiceRequired: true })], { cardId: id, requiresAnswer: true, source: REVIEW_SOURCE, ...extra })
/** Another amenity's projected card (any other source). */
export const projectedCard = (questions, source, extra = {}) => qCard(questions, { requiresAnswer: true, source, ...extra })
/** An amenity's contributed (non-answerable) row of the frame's `rows`, drawn by the fishball.waiting.row slot. */
export const ROW_SOURCE = 'fbtest-amenity'
export const contributedRow = (id, title, extra = {}) => ({ id, source: ROW_SOURCE, title, ...extra })

/** Whether `selected` names an option of `q` marked approve: true. */
const approves = (q, selected) => (q.options ?? []).some((option) => option.approve === true && selected.includes(option.label))
/** One wire answer of the route (R2): {id, selected, custom?}, plus clicked: true when it selects the approving option. */
export const wireAnswer = (q, selected, custom) => ({ id: q.id, selected, ...(custom === undefined ? {} : { custom }), ...(approves(q, selected) ? { clicked: true } : {}) })
/**
 * The answer route's body for ONE captured send (core/contracts/ask-card.d.ts FishballQuestionSend): the card's
 * conversation, the live round and a submission id (as deck-live's posts() reports them once checked: DECK_LIVE.wire),
 * exactly one card with its version and one question; `attachments` (UI-5, the owner 2026-12-11: the composer's images
 * and files, DSH's SubmitAttachment parts in order) only when the send carried some.
 */
export const answerBody = (card, q, selected, custom, attachments) => ({
  sessionId: card.sessionId, deckId: DECK_LIVE.wire.round, submissionId: DECK_LIVE.wire.submission,
  cards: [{ cardId: card.cardId, version: card.version, answers: [wireAnswer(q, selected, custom)] }], ...(attachments ? { attachments } : {}),
})
/** R2: the multi-select list separator. */
export const LIST_SEPARATOR = ', '
/** A one-question card for each of `n` free-text questions. */
export const freeCards = (n, prefix = 'FBTEST-Q') => Array.from({ length: n }, (_x, i) => qCard([free('q', prefix + ' ' + (i + 1) + '?')]))