/**
 * Fishball's own question cards, the only cards of the "Waiting for you" panel (R-FB-11, PLAT-UC-07).
 * Types only. Core builds them in `packages/core/src/asks/questions.js`; fishball-ui's
 * `client.asks.js` draws them over core's routes and the page stream's `asks` topic.
 *
 * The target-bound permission `AskCard` and its `AskCardAnswer` (F-ASKCARD, F-FIX) are removed (the
 * user, 2026-11-30: only Fishball asks the user; a managed session's question, plan review or
 * permission request is never a card). Fishball asks the user with its own card and answers the
 * session itself. A card has no time limit (R-CON-05): it stays until answered or withdrawn.
 */

export interface FishballQuestion {
  readonly id: string
  readonly question: string
  readonly header?: string
  /**
   * `approve: true` marks the one option that approves a high-risk permission request (src/asks/high-risk.js);
   * `needsNote: true` an option that is answered only with the user's text (`custom`) beside it.
   */
  readonly options?: readonly { readonly label: string; readonly description?: string; readonly approve?: true; readonly needsNote?: true }[]
  readonly multi_select?: boolean
  /** An answer must pick an option: text alone is refused (a skip stays a skip). Required on a question with an `approve` option. */
  readonly choiceRequired?: true
  /** Required with an `approve` option: the one request it approves (approvalId, or a prompt's promptId). */
  readonly request?: { readonly sessionId: string; readonly requestId: string }
  /** Optional: the managed-session request this question asks the user about (its approvalId); not reminded while pending. */
  readonly about?: { readonly sessionId: string; readonly requestId: string }
}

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
  readonly cards: readonly FishballQuestionCard[]
}
