/**
 * Vocabulary of fishball-core's ask cards (task F-ASKCARD; K3 `contracts/ask-card.d.ts`, `ui.d.ts`
 * `asks`; R-FB-11, R-UI-12, R-CON-05, R-CON-06; PLAT-UC-07).
 *
 * The connector's values (event types, the answer tool, refusal codes, `disconnected`, the answer
 * words) are read from core's own copy of its MCP surface in `contracts/constants.js` (K3a `MCP`,
 * `LINK`, and `APPROVAL` for the decision and risk words; F-OWN-SCHEMA, design §1.0b row 1), as the
 * bridge façade reads them; nothing the connector owns is restated here.
 * What is left is this module's own: the card states, its storage domain, the filing tool, the
 * answer mapping the user chose, its owner-only routes and its log lines.
 */
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { APPROVAL, LINK, MCP } from '../../contracts/constants.js'
import { FACADE } from '../bridge/constants.js'

const REFUSAL = MCP.refusal
const DECISION = APPROVAL.decision
const RISK = APPROVAL.risk

/** `AskCard.state` (K3 PROPOSED, kept as proposed: v3-proposed-values.md row 52). */
export const CARD_STATE = Object.freeze({ open: 'open', answered: 'answered', closed: 'closed', voided: SEAM_TARGETS.ask.voided })

/** The manager’s filing tool name. */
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
  description: 'Show one row per question in Fishball and return a shared cardId immediately. Do not wait or poll. Answers arrive later as ONE user message that covers every card answered in that send: '
    + 'its envelope {cards: [{cardId, answers}]} groups the answers by cardId, each answer naming its question id; usually every open question is in it. If the user sends some first, each later message carries only the newly answered or skipped ones. An empty selection without text means skipped.',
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
  answerUnavailable: 'Fishball question answer could not be durably queued',
  /** Log line (printf) when a held reply did not reach Fishball and its questions went back to the pile (questions.js `release`). */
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
    exampleCall: Object.freeze({ questions: [{ id: 'q1', question: 'Which colour should the button be?', header: 'Colour', options: [{ label: 'Red', description: 'Warm accent' }, { label: 'Blue' }] }] }),
    rule: Object.freeze({
      questions: 'required, a non-empty array of question objects',
      question: 'must be an object {id, question, header?, options?, multi_select?}',
      text: 'required, a non-empty string',
      distinctId: (index) => `must be distinct; already used by questions[${index}].id`,
      optionalText: 'must be a string when given',
      options: 'must be an array of option objects when given',
      bareOption: 'must be an object {label, description?}, not a bare string',
      option: 'must be an object {label, description?}',
      distinctLabel: (index) => `must be distinct within the question; already used by options[${index}].label`,
      flag: 'must be true or false when given',
    }),
  }),
  fileUnavailable: 'Fishball question card could not be saved',
  malformed: 'fishball-core: malformed local question card',
  /** ask_user_withdraw (the user, 2026-11-28: "允许fishball移除掉提问卡内的问题"). */
  withdraw: Object.freeze({
    description: 'Withdraw pending questions from one of your own ask_user cards; returns immediately. Omit questionIds to withdraw every pending question (the report then covers every question on the card). '
      + 'Withdrawn rows leave the user\'s panel and never get an answer. Reports ids withdrawn, already answered, skipped or unknown; answered and skipped ones stand. '
      + 'Only for Fishball\'s own question cards, never permission cards or managed sessions\' questions.',
    invalid: 'Provide a cardId and, optionally, a list of question IDs.',
    unknownCard: 'unknown-card',
  }),
})

export const ASKS = Object.freeze({
  /** One DSH storage-domain table in the Fishball DSH: one record per ask `approvalId`. */
  domain: 'fishball_core_asks',
  table: 'cards',
  version: 1,
  tool: ASK_TOOL.fileCard,
  /**
   * The offer events a card can be filed for. `permission`: the user's answer of 2026-11-17 (F-FIX),
   * after C-WIRE-2 removed `ask_agent` ("不给ask_agent工具"), which left no producer of `ask`: a
   * permission request Fishball cannot decide may become a card on the Fishball page (e2e R2-06),
   * answered Allow once / Reject as Fishball's `approval_answer`. `ask` stays: K1 keeps the type
   * frozen. `question` and `plan-review`: a managed session's questions and plan reviews become
   * rows once handed to the user (MANAGED_CARD, the user's phase 2 of 2026-11-28).
   */
  eventTypes: Object.freeze([MCP.eventTypes.permission, MCP.eventTypes.ask, MCP.eventTypes.question, MCP.eventTypes.planReview]),
  /** The filing tool's one argument. */
  offerArgument: 'offer_id',
  /** The K1 `approval_answer` arguments that name the answered request and offer (connector input schema). */
  answerArguments: Object.freeze({ approvalId: 'approvalId', offerId: 'offerId' }),
  /**
   * Q3 = A (the user, 2026-11-15): the card offers exactly Allow and Reject, each with an optional
   * reason; free text goes into the reason. They are two final `approval_answer` decisions a
   * permission offer accepts (the connector's broker), so the choice is the K1 decision word itself.
   */
  choices: Object.freeze([DECISION.allow, DECISION.reject]),
  /** The choices of a card whose call arguments are not complete: the connector refuses an allow then (`arguments-incomplete`), so only Reject is offered (the user, 2026-11-17). */
  incompleteChoices: Object.freeze([DECISION.reject]),
  /**
   * The risk each choice is sent with. The connector's broker refuses an allow without risk `low`
   * and a reject without any risk (`risk-required`), and the card has no risk field, so core fills
   * it in (the user's choice, 2026-11-16): the user decided it, so an allow is low risk to them and
   * a reject is sent as high.
   */
  riskOf: Object.freeze({ [DECISION.allow]: RISK.low, [DECISION.reject]: RISK.high }),
  /** Correlated connector notice: the connector escalated the permission, so core files its card. */
  permissionEscalated: 'permission-escalated',
  /** The connector requires a reason, even when the user leaves it blank. */
  defaultReason: 'The user answered on Fishball\'s card.',
  /** Connector answers that mean the ask is no longer open there: the card closes. */
  closingCodes: Object.freeze([REFUSAL.alreadySettled, REFUSAL.expired]),
  /**
   * `approvals_list` refusals that mean every ask of that session ended (the session is gone). Any
   * other refusal (`not-managed`, `forbidden`, `disconnected`, a failure) says nothing about the
   * call, so its asks are kept for the next start.
   */
  endedCodes: Object.freeze([APPROVAL.refusal.unknownSession]),
})

/**
 * A managed session's question or plan review as a row in the pile (the user, 2026-11-28, phase 2;
 * all four answers of that day: collect a multi-question call's rows and send once, hand off
 * undecided ones at turn end, no notice, always on). The connector sends no handoff notice for
 * them, so core files the row itself once `question_answer` with `toUser` is accepted: Fishball's
 * own call, or core's at the end of the Fishball turn that left it undecided. The answer goes back
 * as Fishball's `question_answer` on the row's offer; the first answer wins, as on the session's own
 * card. A settlement (the user answered there) or a retirement (withdrawn, cancelled) closes it.
 */
export const MANAGED_CARD = Object.freeze({
  /**
   * The card `kind` of each offer type. Not the event types themselves: `question` is already the
   * kind of Fishball's own question cards (QUESTION_CARD.kind), which the page draws apart.
   */
  kindOf: Object.freeze({ [MCP.eventTypes.question]: 'managed-question', [MCP.eventTypes.planReview]: 'plan-review' }),
  /** The K1 `question_answer` arguments: the answered question and offer, the handoff flag and the answer parts (connector input schema). */
  answerArguments: Object.freeze({ questionId: 'questionId', offerId: 'offerId', toUser: 'toUser', answers: 'answers', approve: 'approve', feedback: 'feedback' }),
  /**
   * A final batch refused with any other code leaves the request open but cannot be fixed by
   * retrying the last row (e.g. `limit-exceeded` on an earlier row's text), so the collected rows
   * come back to be answered again. These codes keep them: never sent, maybe sent, or closing.
   */
  keepsCollected: Object.freeze([LINK.disconnected, MCP.refusal.operationFailed, MCP.refusal.alreadySettled, MCP.refusal.expired]),
})

/**
 * The Fishball notice for new rows in the "Waiting for you" panel (notices.js; the user,
 * 2026-11-29: every new item needing an answer is announced, one notice per arrival batch). It is
 * sent through embed-UI's `notify` with `important`, so the sidebar fish animates.
 */
export const ASK_NOTICE = Object.freeze({
  tool: FACADE.notifyTool,
  important: true,
  /** One new row: its title, as the row's own title line names it. */
  single: (title) => `Fishball: ${title}`,
  /** Several new rows in one batch. */
  several: (count) => `Fishball: ${count} questions need your answer`,
  titleSeparator: ' · ',
  /** embed-UI notify's limit in code points (dsh-connector `NOTIFY.maxChars`, R-FN-01), restated: a longer message is refused. */
  maxChars: 4000,
  ellipsis: '…',
})

/** Whether an offer event goes to the user when the Fishball turn it was admitted to ends undecided. */
export const handsOffAtTurnEnd = (event) => Object.hasOwn(MANAGED_CARD.kindOf, event?.type)
  || (event?.type === MCP.eventTypes.permission && event.payload?.autoEscalatePermissions === true)

/** The filing tool's own refusal: no offer event of `ASKS.eventTypes` with that offer id was seen. PROPOSED spelling. */
export const ASK_CODE = Object.freeze({ unknownOffer: 'unknown-offer' })

/** The filing tool's model-facing texts (English only, Q7). PROPOSED wording. */
export const ASK_TEXT = Object.freeze({
  description: 'Legacy fallback: show a permission request in this chat only if its offer does not enable automatic permission cards. If automatic cards are enabled, escalate instead; do not call this tool for the same request. '
    + 'Give the event\'s offer id. The user answers Allow once or Reject, with an optional reason; their answer is sent for you, '
    + 'and the request\'s settlement event tells you the outcome. Do not answer the request yourself after filing it.',
  offerArgument: 'The `offer.offerId` of the permission event to show.',
})

/**
 * The tool in the raw form `ctx.tools.register` takes (JSON Schema, as the bridge façade registers
 * its tools), so it needs no `defineTool` and no dsh-tools import here. A raw definition gets no
 * argument validation from DSH, so `execute` checks `offer_id` itself; any other argument is
 * ignored. The output schema is empty (any JSON: a card or a refusal), as the façade's TOOL_OUTPUT;
 * the result renders as core's other JSON tools do (src/tool-output.js).
 */
export const ASK_TOOL_DEFINITION = Object.freeze({
  parameters: Object.freeze({
    type: 'object',
    properties: Object.freeze({ [ASKS.offerArgument]: Object.freeze({ type: 'string', description: ASK_TEXT.offerArgument }) }),
    required: Object.freeze([ASKS.offerArgument]),
    additionalProperties: false,
  }),
  schema: Object.freeze({}),
})

/**
 * The owner-only Fetch routes of the Fishball DSH the card is drawn from (core's own page; the main
 * DSH registers nothing, R-UI-12, Q-U2). Paths are relative to DSH's page in the browser half.
 */
export const ASK_ROUTE = Object.freeze({
  events: '/api/fishball/asks/events',
  answer: '/api/fishball/asks/answer',
  get: 'GET',
  post: 'POST',
  requestBody: 'buffered',
  /** One send of Fishball's own question cards: `{cards: [{cardId, answers}]}` (questions.js `answer`). */
  cardsField: 'cards',
  /** The older one-card body `{cardId, answers}`, a send of that one card; `cards` wins when a body has both. */
  cardIdField: 'cardId',
  /** The answer body's fields for a target's card: a permission's `choice` and `text`, a managed question's `answers`, a plan review's `approve` and `feedback`. */
  answerFields: Object.freeze(['choice', 'text', 'answers', 'approve', 'feedback']),
})

export const ASK_HTTP = Object.freeze({
  ok: 200,
  badRequest: 400,
  // An unknown card handle (MULTI-0 `SEAM_TARGETS.http`, the answer route's own status for it).
  notFound: SEAM_TARGETS.http.notFound,
  conflict: 409,
  json: Object.freeze({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }),
  eventStream: Object.freeze({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' }),
  frame: (json) => `data: ${json}\n\n`,
})

/** Background log lines (printf format); never a question, reason or token. */
export const ASK_LOG = Object.freeze({
  malformed: 'offer event %s ignored: malformed payload',
  commitFailed: 'ask card %s: the answer could not be sent (%s)',
  handoffFailed: 'permission handoff failed (%s)',
  noticeFailed: 'Fishball notice for new asks failed (%s)',
  writeFailed: 'ask card store write failed (%s)',
  reconciled: 'ask card reconciliation: %d ended unfiled ask(s) deleted, %d kept',
  reconcileFailed: 'ask card reconciliation: a session\'s asks were kept (%s)',
})

export const ASK_MISUSE = Object.freeze({
  record: 'fishball asks: malformed card record',
  targets: 'fishball asks: targets must provide callTool and live',
})
