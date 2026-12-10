/**
 * Vocabulary of fishball-core's question cards, the "Waiting for you" panel (K3 `contracts/ask-card.d.ts`;
 * R-FB-11, R-UI-12, R-CON-05).
 *
 * Only Fishball's own questions are cards (the user, 2026-11-30: only Fishball asks the user). A
 * managed session's question, plan review or permission request never reaches the user from
 * Fishball's side: no card, no row, no notice. Fishball asks the user with its own card and answers
 * the session itself (`question_answer`, `approval_answer`). The permission card store, its
 * `ask_user({offer_id})` filing tool and the automatic and turn-end escalations are removed.
 */
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'

/** A listed card's state (`FishballQuestionCard.state`): only pending questions are listed. */
export const CARD_STATE = Object.freeze({ open: 'open' })

/** Fishball's own question tools (unprefixed, manager-only). */
export const ASK_TOOL = Object.freeze({ fileCard: 'ask_user', withdrawQuestions: 'ask_user_withdraw' })

export const QUESTION_CARD = Object.freeze({
  kind: 'question',
  idPrefix: 'question-',
  nativeTool: 'ask_user_question',
  domain: 'fishball_core_questions',
  table: 'questions',
  version: 1,
  replySource: Object.freeze({ kind: 'user' }),
  event: Object.freeze({ session: 'session/event', admitted: 'user/message' }),
  services: Object.freeze({ sessions: 'sessions', agents: 'agents' }),
  /** The option field that marks a question's approving choice (src/asks/high-risk.js). */
  approveFlag: 'approve',
  /**
   * The question field naming the one request its approve option authorises (the user, 2026-11-30:
   * an approval is bound to that exact request): `{sessionId, requestId}`, the request id being the
   * permission's approvalId (approval_answer) or the prompt's promptId (prompt_answer).
   */
  requestField: 'request',
  requestFields: Object.freeze({ sessionId: 'sessionId', requestId: 'requestId' }),
  /**
   * The question field naming the managed-session request it asks the user about (design
   * wake-prompt-optimization D2): `{sessionId, requestId}` as `request`. Optional on any question;
   * an approve question's `request` counts as its `about`. While such a question is pending the
   * undecided-request reminder leaves that request out (manager/pending-requests.js).
   */
  aboutField: 'about',
  description: 'Show one row per question in Fishball and return a shared cardId immediately. Do not wait or poll. The user answers later in their own message: it quotes the question (a Markdown blockquote) and the rest of the message is the answer, which may be an option\'s label, edited or not, or their own words; one message may quote several questions. '
    + 'An answer may instead arrive as one message whose envelope {cards: [{cardId, answers}]} groups answers by cardId, each naming its question id; an empty selection without text there means skipped. To ask the user to approve a high-risk permission request, use one single-choice question with request {sessionId, requestId} (the request\'s approvalId, or a prompt\'s promptId) whose approving option has approve: true; then cite that cardId and question id as userApproval in the allow of that very request. Only a reply that is the approving option\'s exact label approves; any other reply approves nothing.'
    + ' When a question asks the user about a managed session\'s request, set about {sessionId, requestId} (requestId: the request\'s approvalId): that request is then not reminded while the question is open.'
    + ' For a multi-choice question set multi_select: true (snake_case): the user may pick several options, and the reply names them.',
  answerPrefix: 'Fishball question card answer: ',
  /** The readable lines above the envelope (questions.js replyText): "Answered: 测试 1 → 能看到". */
  answerSummary: Object.freeze({
    answered: (question, answer) => `Answered: ${question} → ${answer}`,
    skipped: (question) => `Skipped: ${question}`,
    choiceSeparator: ', ',
    lineBreak: '\n',
    /** Between the summary and the envelope: a blank line. fishball-page (client.js ANSWER_ENVELOPE) restates it with the prefix. */
    envelopeSeparator: '\n\n',
  }),
  /**
   * Composer replies (the owner, 2026-12-09: a question card is answered with DSH's own composer; an
   * option only puts its text there, and only the sent message counts). The page quotes the question
   * into the composer with DSH's Quote, which the sent message carries as a Markdown blockquote (each
   * line `> `, ui-primitives formatQuoteText). The owner's own admitted message that quotes a pending
   * question's exact text answers it with the message's unquoted text (composer-reply.js).
   * `quoteLine`: a blockquote line and its marker (up to three leading spaces, as Markdown and DSH's
   * message-quotes rule read one), so any answer line the user starts with `>` reads
   * as a quote too; `lineBreak`: any line ending; `space`: runs of white space, compared as one
   * space, since a quote may be rewrapped. Only the owner's message counts (manager/owner-source.js).
   */
  composerReply: Object.freeze({ quoteLine: /^ {0,3}> ?/, lineBreak: /\r\n?|\n/, lineJoin: '\n', space: /\s+/g, oneSpace: ' ' }),
  answerUnavailable: 'Fishball question answer could not be durably queued',
  /** Log line (printf) when DSH did not deliver a reply and its questions went back to the pile (questions.js `release`). */
  answerReturned: 'question answer did not reach Fishball; %d card(s) back in the pile',
  /**
   * ask_user's refusal of malformed arguments (the user, 2026-11-28: name the exact field and the
   * rule, and show a valid call; the onboarding lab's model needed three tries on the old generic
   * text). `questionsOf` reports every problem as "<path>: <rule>"; this frames them.
   */
  invalid: Object.freeze({
    lead: 'ask_user: invalid arguments.',
    /** The argument's own name, the root of every reported path. */
    field: 'questions',
    separator: '; ',
    pathSeparator: ': ',
    example: ' Example of a valid call: ',
    /**
     * Known misnamings of a question field → its real name. Other unknown fields are dropped, but
     * these are refused: the connector's managed-session questions spell it `multiSelect`, the
     * model copied that, and the card was silently filed single-choice (user-reported twice).
     */
    misnamed: Object.freeze({ multiSelect: 'multi_select' }),
    exampleCall: Object.freeze({ questions: [{ id: 'q1', question: 'Which colour should the button be?', header: 'Colour', options: [{ label: 'Red', description: 'Warm accent' }, { label: 'Blue' }] }] }),
    rule: Object.freeze({
      questions: 'required, a non-empty array of question objects',
      question: 'must be an object {id, question, header?, options?, multi_select?, request?, about?}',
      text: 'required, a non-empty string',
      distinctId: (index) => `must be distinct; already used by questions[${index}].id`,
      optionalText: 'must be a string when given',
      options: 'must be an array of option objects when given',
      bareOption: 'must be an object {label, description?}, not a bare string',
      option: 'must be an object {label, description?, approve?}',
      distinctLabel: (index) => `must be distinct within the question; already used by options[${index}].label`,
      flag: 'must be true or false when given',
      misnamed: (field) => `not a field; use ${field}`,
      oneApprove: 'at most one option may have approve: true',
      approveSingle: 'must not be true on a question with an approve option',
      request: 'must be {sessionId, requestId}, both non-empty strings',
      about: 'must be {sessionId, requestId}, both non-empty strings',
      requestNeeded: 'required on a question with an approve option: {sessionId, requestId} of the request it approves',
      approveNeeded: 'needs exactly one option with approve: true',
    }),
  }),
  fileUnavailable: 'Fishball question card could not be saved',
  malformed: 'fishball-core: malformed local question card',
  /** ask_user_withdraw (the user, 2026-11-28: "允许fishball移除掉提问卡内的问题"). */
  withdraw: Object.freeze({
    description: 'Withdraw pending questions from one of your own ask_user cards; returns immediately. Omit questionIds to withdraw every pending question (the report then covers every question on the card). '
      + 'Withdrawn rows leave the user\'s panel and never get an answer. Reports ids withdrawn, already answered, skipped or unknown; answered and skipped ones stand. '
      + 'Only for your own ask_user cards.',
    invalid: 'Provide a cardId and, optionally, a list of question IDs.',
    unknownCard: 'unknown-card',
  }),
})

/**
 * The Fishball notice for new rows in the "Waiting for you" panel (notices.js; the user,
 * 2026-11-29: every new item needing an answer is announced, one notice per arrival batch). It is
 * sent through embed-UI's `notify` with `important`, so the sidebar fish animates.
 */
export const ASK_NOTICE = Object.freeze({
  important: true,
  /** One new row: its title, as the row's own title line names it. */
  single: (title) => `Fishball: ${title}`,
  /** Several new rows in one batch. */
  several: (count) => `Fishball: ${count} questions need your answer`,
  severalItems: (count) => `Fishball: ${count} items need your attention`,
})

/**
 * The question tools are raw definitions (JSON Schema, as the bridge façade registers its tools), so
 * they need no `defineTool` and no dsh-tools import here. Their output schema is empty (any JSON: a
 * card id, a report or a refusal), as the façade's TOOL_OUTPUT; the result renders as core's other
 * JSON tools do (src/tool-output.js).
 */
export const ASK_TOOL_DEFINITION = Object.freeze({ schema: Object.freeze({}) })

/**
 * The owner-only Fetch routes of the Fishball DSH the card is drawn from (core's own page; the main
 * DSH registers nothing, R-UI-12, Q-U2). Paths are relative to DSH's page in the browser half.
 */
export const ASK_ROUTE = Object.freeze({
  events: '/api/fishball/asks/events',
  answer: '/api/fishball/asks/answer',
  /** One send of Fishball's own question cards: `{cards: [{cardId, answers}]}` (questions.js `answer`). */
  cardsField: 'cards',
  /** The older one-card body `{cardId, answers}`, a send of that one card; `cards` wins when a body has both. */
  cardIdField: 'cardId',
})

export const ASK_HTTP = Object.freeze({
  ok: 200,
  badRequest: 400,
  // An unknown card handle (MULTI-0 `SEAM_TARGETS.http`, the answer route's own status for it).
  notFound: SEAM_TARGETS.http.notFound,
  conflict: 409,
})

/** Background log lines (printf format); never a question, reason or token. */
export const ASK_LOG = Object.freeze({
  commitFailed: 'ask card %s: the answer could not be sent (%s)',
  noticeFailed: 'Fishball notice for new asks failed (%s)',
})
