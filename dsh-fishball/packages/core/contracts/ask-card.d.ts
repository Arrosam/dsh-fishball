/**
 * The ask card: a request Fishball cannot decide, shown to the user in Fishball's own conversation
 * (task K3 freezes its fields; R-FB-11, PLAT-UC-07; S4-Q2 decided). Types only. F-ASKCARD builds it
 * in `packages/core/src/asks/` (the store, the `ask_user` filing tool, the answer commit); the card
 * itself is drawn by fishball-ui's `client.asks.js` (F-UI; a flat client chunk: DSH serves no chunk
 * from a folder), over core's routes.
 *
 * Amended by F-FIX (the user, 2026-11-17): with `ask_agent` removed (C-WIRE-2), a card is filed for
 * a `permission` offer (and for the frozen `ask` type, which nothing produces today). The user's
 * answer "Show arguments and reason" adds `arguments`, `argumentsStatus` and `reason`, and a call
 * whose arguments are not complete offers Reject only (the connector refuses an allow then).
 *
 * The card has no time limit (R-CON-05): it stays open until it is answered here or the request is
 * settled elsewhere. The main DSH shows no card for it (R-UI-12).
 *
 * R-FB-11 fixes what the card shows: the asking session, the question, and the answer choices. The
 * values come from the offer event's payload, which is K1's descriptor (`approvalId`, `offerId`,
 * `prompt`, `title`, `at`, `arguments`, `argumentsStatus`, `reason`). The field names and `state`
 * values are as proposed (v3-proposed-values.md rows 51–52, DECIDED: keep). Q3 = A (the user,
 * 2026-11-15) fixes the answer: Allow and Reject, each with an optional reason, the free text going
 * into the reason (F-ASKCARD amendment, Fishball's decision 2026-11-16).
 */
import type { TargetSource } from './targets.js'

/**
 * - `approvalId` / `offerId`: the request id and its current offer id (K1's descriptor); the
 *   answer is committed through core's link on `offerId`, first commit wins (OQ-14). A newer offer
 *   of the same request replaces the card, unfiled, until Fishball files it again;
 * - `sessionId`, `sessionTitle`: the asking session (`sessionTitle` is `null` when unknown);
 * - `question`: the request as the connector summarises it (the descriptor's `prompt`);
 * - `arguments`: the call's arguments as the connector sent them (text, possibly truncated), or
 *   `null` when the descriptor has none; `argumentsStatus`: K1's `complete` / `truncated` /
 *   `unavailable`, or `null`;
 * - `reason`: the session's own reason for the call, or `null` when it gave none;
 * - `choices`: the answers offered: `['allow', 'reject']` (Q3 = A; K1's `approval_answer` decision
 *   words, whatever the descriptor lists), or `['reject']` when `argumentsStatus` is set and not
 *   `complete`;
 * - `askedAt`: epoch milliseconds of the request;
 * - `state`: `open` until an answer is committed (`answered`) or the request is settled or withdrawn
 *   elsewhere (`closed`). A late answer on a non-open card changes nothing.
 *   MULTI-0: `voided` when its target was removed or its endpoint epoch retired (Q07): read-only
 *   history, never answered, and nothing is sent remotely for it;
 * - MULTI-0 `handle`: the card's opaque target-qualified handle (`TARGETS.key`, kind `approval`):
 *   the only id the UI keys, posts and answers by. Core resolves it to the stored target, epoch and
 *   remote `approvalId`; two targets' equal `approvalId`s are two cards with two handles;
 * - MULTI-0 `source`: the trusted target id/epoch plus the untrusted names, shown as plain text.
 */
export interface AskCard {
  readonly handle: string
  readonly source: TargetSource
  readonly approvalId: string
  readonly offerId: string
  readonly sessionId: string
  readonly sessionTitle: string | null
  readonly question: string
  readonly arguments: string | null
  readonly argumentsStatus: 'complete' | 'truncated' | 'unavailable' | null
  readonly reason: string | null
  readonly choices: readonly ('allow' | 'reject')[]
  readonly askedAt: number
  readonly state: 'open' | 'answered' | 'closed' | 'voided'
}

/**
 * The user's answer (Q3 = A): one of the card's `choices`, and an optional reason. A blank or absent
 * `text` is sent with core's fixed default reason, because the connector requires one (Fishball's
 * decision 2026-11-16). A choice the card does not offer is refused `invalid-arguments`.
 */
export type AskCardAnswer = { readonly choice: 'allow' | 'reject'; readonly text?: string }

export interface FishballQuestion {
  readonly id: string
  readonly question: string
  readonly header?: string
  readonly options?: readonly { readonly label: string; readonly description?: string }[]
  readonly multi_select?: boolean
}

/**
 * Phase 2 (the user, 2026-11-28): a managed session's question or plan review handed to the user,
 * listed beside permission cards. It is an AskCard with these two fields more (permission cards
 * have neither), so a reader typed for AskCard keeps working; `ui.asks` (ui.d.ts) lists both, as
 * the user approved widening K3 the same day.
 * - `kind`: `managed-question` or `plan-review`;
 * - `questions`: the questions still waiting for a row answer, in the row shape (`detail` is a
 *   plan review's plan). A question card's rows are collected and sent as one batch by the last row.
 * Answered with a `ManagedAskAnswer`; its `choices` mean nothing for it.
 */
export interface ManagedAskCard extends AskCard {
  readonly kind: 'managed-question' | 'plan-review'
  readonly questions: readonly (FishballQuestion & { readonly detail?: string })[]
}

/**
 * A managed question card's row answers: one item per question answered now (a skip is an empty
 * selection without custom text). Core keeps them until every question of the call has one, then
 * sends the whole batch as Fishball's `question_answer`.
 */
export type ManagedQuestionAnswer = {
  readonly answers: readonly { readonly id: string; readonly selected: readonly string[]; readonly custom?: string }[]
}

/** A plan review's answer: `approve: true` alone, or `approve: false` (keep planning) with optional feedback. */
export type PlanReviewAnswer = { readonly approve: true } | { readonly approve: false; readonly feedback?: string }

/** The answer a `ManagedAskCard` takes; an answer of another card kind's shape is refused `invalid-arguments`. */
export type ManagedAskAnswer = ManagedQuestionAnswer | PlanReviewAnswer

/** Pending questions from one manager-local batch; keeps the original card ID and common handle. */
export interface FishballQuestionCard {
  readonly kind: 'question'
  readonly cardId: string
  readonly handle: string
  readonly sessionId: string
  readonly questions: readonly FishballQuestion[]
  readonly askedAt: number
  readonly state: 'open'
  /**
   * Answers a send carried that DSH did not deliver (the user, 2026-11-30): their questions are
   * pending again and the panel marks them with these answers. `returnedAt` (epoch ms) names the
   * return, so the panel marks it and the notices announce it once.
   */
  readonly returnedAnswers?: readonly { readonly id: string; readonly selected: readonly string[]; readonly custom?: string; readonly returnedAt: number }[]
}

/**
 * One card's part of a send: any non-empty set of the card's still-pending questions (the full
 * batch included). A skip is an empty selection without custom text.
 */
export interface FishballQuestionReply {
  readonly cardId: string
  readonly answers: readonly { readonly id: string; readonly selected: readonly string[]; readonly custom?: string }[]
}

/**
 * POST one send of the pile (the user, 2026-11-30): every own card answered in it, distinct cardIds,
 * all or nothing, delivered to Fishball as ONE message. A bare `FishballQuestionReply` body is
 * still accepted as a send of that one card.
 */
export interface FishballQuestionSend {
  readonly cards: readonly FishballQuestionReply[]
}

/** Snapshot on the asks-only SSE route and the shared page stream's asks topic. */
export interface AskCardFrame {
  readonly managerSessionId: string | null
  readonly cards: readonly (AskCard | ManagedAskCard | FishballQuestionCard)[]
}
