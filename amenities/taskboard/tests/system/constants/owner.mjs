/**
 * The owner's decisions and the closes they cause (ST31, Q E/F/G, AP, V3 Send back): close ends, Drop / Reopen, Approve,
 * Send back and the review-decision refusals. Sources as in ../constants.mjs.
 */
import { unique } from './harness.mjs'

/**
 * ST31 (the user, 2026-11-30: a task entering done or dropped detaches, stops and releases ALL its sessions; C §3.1):
 * the closing targets, and a closed binding's endReason (Fishball's update and the start-up sweep: closed; Drop: dropped).
 */
export const CLOSING = Object.freeze(['done', 'dropped'])
export const CLOSE_END = Object.freeze({ closed: 'closed', dropped: 'dropped' })
/**
 * Q (the lead's requirements of 2026-11-30): Drop's per-binding outcomes and owner activity, Reopen's instruction bound
 * (Unicode code points after trimming) and wake, and the facts Fishball's guide (G) must state.
 */
export const OWNER = Object.freeze({
  outcome: Object.freeze({ released: 'released', stopped: 'stopped', detached: 'detached', failed: 'failed' }),
  ownerKind: 'owner',
  statusLine: (from, to) => from + ' → ' + to,
  sessionKeys: Object.freeze(['bindingId', 'outcome', 'sessionId', 'targetId']),
  instructionMax: 500,
  /** B (the user, 2026-11-30): the reopen's activity line carries the instruction. */
  reopenedLine: (instruction) => 'reopened by the owner: ' + instruction,
  field: Object.freeze({ taskId: 'taskId', expectedVersion: 'expectedVersion', instruction: 'instruction', reviewId: 'reviewId' }),
  guideSection: 'fishball-taskboard',
  guide: Object.freeze([
    ['names taskboard_read', /taskboard_read/],
    ['speaks of quotes', /quot/i],
    ['names the id', /\bid\b/],
    ['names the title', /\btitle\b/i],
    ['speaks of dropping', /drop/i],
    ['speaks of reopening', /reopen/i],
  ]),
  /** Test data: an emoji is one code point and two UTF-16 units. */
  emoji: '🐟',
  instruction: (label) => 'fbtest continue ' + label + ' ' + unique(),
  hostileInstruction: 'fbtest say "hi" to <b>them</b> \\ now',
  /** Test data: whitespace only (blank after trimming). */
  blank: '   ',
  /**
   * C §3.1 (the lead, 2026-11-30): the host's fixed text per close outcome, the same for every close, and the
   * per-session line the owner line and the notice carry.
   */
  outcomeText: Object.freeze({
    released: 'stopped and released to the user',
    stopped: 'stopped, but it could not be released (it is no longer attached; it is still yours to manage)',
    detached: 'detached only (it still serves another open task, or was attached while the task closed)',
    failed: 'could not be stopped or released, so it may still be running; detached',
  }),
  sessionLine: (sessionId, targetId, outcome) => 'session ' + sessionId + ' on ' + targetId + ': ' + OWNER.outcomeText[outcome],
})
/** Code points of a string (an emoji counts once). */
export const codePoints = (s) => [...s].length
/**
 * AP: the owner's Approve (C §3.1 "Approve", §4; the approved design docs/proposals/taskboard-approve/; the lead,
 * 2026-11-30): its route, the owner line, Fishball's decision notice (the title JSON-quoted) and the guide line, verbatim.
 */
export const APPROVE = Object.freeze({
  route: '/api/fishball-taskboard/approve',
  /** V3 (the lead, 2026-12-04): reviewId is mandatory; test data for a task that has no review (refused by status). */
  noReview: 'r_fbtest_none',
  ownerText: 'approved by the owner',
  /** C §3.1 Approve: "approved by the owner" then "; " and each OWNER.sessionLine joined by "; ". */
  ownerLine: (lines) => [APPROVE.ownerText, ...lines].join('; '),
  decisionNotice: (title, id) => 'Task board: Review approved ' + JSON.stringify(title) + ' (task ' + id + '). Task is done. This is information only; no further work is requested.',
  guideLine: '- Besides drop and reopen (below), the user can approve a task that is awaiting_review from the board: it becomes done and the board queues the decision. That notice is information only; do not start more work on the task because of it.',
  /** Test data: a title JSON must escape (quotes, a backslash, markup). */
  hostileTitle: () => 'fbtest "approve" \\ <b>me</b> ' + unique(),
})
/** V3 (the lead, 2026-12-04): the refusals of an owner review decision, Send back's and Approve's alike. */
export const REVIEW_DECISION = Object.freeze({ statusChanged: 'REVIEW_STATUS_CHANGED', replaced: 'REVIEW_REPLACED', busy: 'REVIEW_SESSION_BUSY', unavailable: 'REVIEW_UNAVAILABLE' })
/**
 * V3 Send back (the lead's contract, "Owner routes"): the route, the refusal codes and the wake's dedupe-key ending.
 * Card answers (Send back's feedback and Accept's optional note) have no length cap (the owner removed the
 * 500-code-point bound); only non-blank text is required. The waiting panel's review row is gone (the owner,
 * 2026-12-11): see REVIEW_CARD.
 */
export const SEND_BACK = Object.freeze({
  route: '/api/fishball-taskboard/send-back',
  field: 'feedback',
  code: REVIEW_DECISION,
  dedupeEnd: (reviewId) => 'owner:' + reviewId,
  feedback: (label) => 'fbtest feedback ' + label + ' ' + unique(),
})
/**
 * Test data for card answers: the removed 500-code-point bound and answers at and beyond it, in multibyte and astral
 * text (emoji count as one code point each, so a UTF-16 truncation would lose the end).
 */
const CARD_ANSWER_LEGACY_MAX = 500
const CARD_ANSWER_LONG = CARD_ANSWER_LEGACY_MAX + 120
export const CARD_ANSWER = Object.freeze({
  legacyMax: CARD_ANSWER_LEGACY_MAX,
  long: CARD_ANSWER_LONG,
  /** An answer of exactly `length` code points: trimmed, Chinese words, astral emoji and a trailing astral marker. */
  make: (label, length = CARD_ANSWER_LONG) => {
    const cells = [...('fbtest ' + label + ' 退回理由 🚀 ')]
    const cycle = ['修', '改', '🐟', '补', '图', '返', '回']
    for (let index = 0; cells.length < length - 1; index += 1) cells.push(cycle[index % cycle.length])
    cells.push('🎯')
    return cells.join('')
  },
})
/**
 * The owner's decision of 2026-12-11 (T1–T4): a pending review is a question card in the waiting panel, exactly like
 * Fishball's question card. The Task Board registers waiting source `source` with a questions provider and no rows; the
 * old row source (`retiredSource`) is gone. One card per pending review (a task's own review while awaiting_review, each
 * step review of a running procedure): cardId and question.id are the review id, askedAt the task's updatedAt, header
 * the task title, the question by kind, two options (the accept label: Accept for a final review, Approve for a step
 * review; then Send back) and a Markdown detail with the review fields and the current roster ('- <title or sessionId>
 * (<state>)'; a step's own workers only; the sessions section omitted when none). The feedback questions provider is
 * unchanged (`feedbackSource`).
 * The card's fixed words (question, option labels, detail headings, refusal reasons) follow DSH's Settings → Language
 * preference (the owner, 2026-12-16): Chinese (`words.zh`) only when it is `zh`; unset or any other value is English
 * (`words.en`, also the top-level words: a fresh world's preference is unset). The review's own texts stay as written.
 * A label is not the only answer token: every language's label of an option decides it (an open card keeps working
 * across a language change, the earlier Chinese-only labels included).
 */
const reviewWords = ({ question, option, heading, refused }) => Object.freeze({
  question: Object.freeze(question), option: Object.freeze(option), heading: Object.freeze(heading),
  /**
   * D2 (item D, 2026-12-11): why a reply was refused, as the reason onAnswer throws (`field`, core's
   * QUESTION_CARD.refusedReason): built from the board's own refusal. <session> is the session's title, else its id.
   */
  refused: Object.freeze({ field: 'reason', ...refused }),
})
const REVIEW_WORDS = Object.freeze({
  en: reviewWords({
    question: { final: 'Accept this task?', step: (stage, stages, name) => 'Review stage ' + stage + '/' + stages + ': ' + name + '. Approve this step?' },
    option: { final: 'Accept', step: 'Approve', sendBack: 'Send back' },
    heading: { what: '**What to accept**', how: '**How to verify**', sessions: '**Attached sessions**' },
    refused: {
      busy: (session, state) => 'Not done: session ' + session + ' is working (' + state + '). Try again once it is idle.',
      unreachable: (session) => 'Not done: session ' + session + ' could not be reached. Try again once it is available.',
      stale: 'Not done: this task changed meanwhile. Check it and try again.',
      boardUnavailable: 'Not done: the task board is unavailable right now. Try again later.',
      other: (code) => 'Not done: ' + code,
    },
  }),
  zh: reviewWords({
    question: { final: '接受此任务？', step: (stage, stages, name) => '复核第 ' + stage + '/' + stages + ' 阶段：' + name + '。批准此步骤？' },
    option: { final: '接受', step: '批准', sendBack: '退回' },
    heading: { what: '**验收内容**', how: '**如何验证**', sessions: '**关联会话**' },
    refused: {
      busy: (session, state) => '未完成：会话 ' + session + ' 正在工作（' + state + '），请在它空闲后重试。',
      unreachable: (session) => '未完成：无法连接会话 ' + session + '。请在它可用后重试。',
      stale: '未完成：任务已更新，请重新查看后再决定。',
      boardUnavailable: '未完成：任务板暂不可用，请稍后重试。',
      other: (code) => '未完成：' + code,
    },
  }),
})
export const REVIEW_CARD = Object.freeze({
  source: 'fishball-taskboard:review',
  retiredSource: 'fishball-taskboard',
  feedbackSource: 'fishball-taskboard:feedback',
  /**
   * Review-card-reply v2 (the owner, 2026-12-15): two options, accept (a final review's / a step's label) and send back
   * (needsNote); the question requires a choice. One answer carries the choice and the note: accept approves with it as
   * feedback, send back sends back with it as the reason; any other answer is refused.
   */
  ...REVIEW_WORDS.en,
  words: REVIEW_WORDS,
  /** DSH's Settings → Language values the rows set: unset (null), DSH's two ids, and another language DSH offers. */
  preference: Object.freeze({ unset: null, en: 'en', zh: 'zh', other: 'ja' }),
  /** Test data: a label no copy has. */
  unknownLabel: 'fbtest Maybe',
  bullet: '- ',
  sessionLine: (name, state) => REVIEW_CARD.bullet + name + ' (' + state + ')',
})
