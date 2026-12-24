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
   * `approve: true` marks an approval card's "Allow once" (`FishballQuestionCard.approval`), on no other card;
   * `needsNote: true` an option that is answered only with the user's text (`custom`) beside it, on an approval
   * question (core marks its rejecting options so) or a provider's review card (its Send back) only; a plain question
   * card takes such an option alone.
   */
  readonly options?: readonly { readonly label: string; readonly description?: string; readonly approve?: true; readonly needsNote?: true }[]
  readonly multi_select?: boolean
  /**
   * An answer must pick an option: text alone is refused (a skip stays a skip). Like `needsNote`, held on an approval or
   * a provider's review card only: a plain question card takes text alone. Required on a question with an `approve` option.
   */
  readonly choiceRequired?: true
  /** Only with an `approve` option: the one request it approves (approvalId, or a prompt's promptId). */
  readonly request?: { readonly sessionId: string; readonly requestId: string }
  /** Optional: the managed-session request this question asks the user about (its approvalId); not reminded while pending. */
  readonly about?: { readonly sessionId: string; readonly requestId: string }
}

/** One argument of a request's call: joined, the parts' text is the argument; a `masked` part is a credential and has no text. */
export interface ApprovalCallField {
  readonly name: string
  readonly parts: readonly { readonly text?: string; readonly mark?: 'danger' | 'masked' }[]
  /** The tool is not known to declare this argument: its name is the session's own word, shown as such. */
  readonly extra?: true
}

/** Why an approval card can no longer allow its request; also the `reason` of a send refused for it. */
export type ApprovalUnavailable = 'request-ended' | 'request-changed' | 'request-moved' | 'request-unreadable'
  /** A card of its own, read-only: the owner's rejection did not reach the request's DSH, which may still be waiting. It shows the rejected call. */
  | 'rejection-undelivered'

/**
 * The permission request an approval card is about (src/asks/approval-requests.js), all of it read from the connector that
 * holds the call but `reason`, the session's own unverified words (one plain line, at most 160 code points). Every text is
 * data to show as text, never markup. The card has one question, id `approval`, with "Allow once" above "Reject".
 */
export interface ApprovalCardRequest {
  readonly targetId: string
  readonly endpointEpoch: string
  /** The DSH's name, or null while it has none. */
  readonly target: string | null
  readonly sessionId: string
  readonly title: string
  /** The approvalId; for a prompt DSH is already showing, its promptId, and then there is no `offerId`. */
  readonly requestId: string
  readonly offerId?: string
  readonly toolName: string
  readonly at: number
  readonly reason: string
  readonly assessment: {
    /** `unknown` is shown as unknown risk and treated as high. */
    readonly risk: 'low' | 'high' | 'unknown'
    readonly labels: readonly ('full-access' | 'recursive-delete' | 'delete' | 'overwrite' | 'publish' | 'upload' | 'system' | 'credential' | 'unknown')[]
    /** The session's sandbox mode, and the one this call asks for, when DSH would act on it (never a narrower one). */
    readonly mode?: string
    readonly requestedMode?: string
    readonly workdir?: string
    readonly fields: readonly ApprovalCallField[]
    /** Set: the card cannot allow the request, only reject it. */
    readonly blocked?: 'incomplete' | 'hidden'
  }
  /** Set: the card is read-only. */
  readonly unavailable?: ApprovalUnavailable
}

/** Pending questions from one manager-local batch; keeps the original card ID and common handle. */
export interface FishballQuestionCard {
  readonly kind: 'question'
  readonly cardId: string
  readonly version: string
  readonly handle: string
  readonly requiresAnswer?: true
  readonly source?: string
  /** The session that filed the card: main's, or a task's own Session (DESIGN §41, C01). */
  readonly sessionId: string
  /**
   * Only on a task's card (C01): the board task `sessionId` was bound to when it filed the card. Listed only while that
   * Session is still bound to this task; never on a projected (`source`) card.
   */
  readonly taskId?: string
  readonly questions: readonly FishballQuestion[]
  /** Only on an approval card. */
  readonly approval?: ApprovalCardRequest
  readonly askedAt: number
  readonly state: 'open'
  /**
   * Answers a send carried that DSH did not deliver (the user, 2026-11-30): their questions are
   * pending again and the panel marks them with these answers. `returnedAt` (epoch ms) names the
   * return, so the panel marks it and the notices announce it once.
   */
  readonly returnedAnswers?: readonly { readonly id: string; readonly selected: readonly string[]; readonly custom?: string; readonly returnedAt: number; readonly reason?: string }[]
}

/**
 * One card's part of a send: any non-empty set of the card's still-pending questions (the full
 * batch included). A skip is an empty selection without custom text. `clicked: true` is required on an answer that
 * selects an `approve` option: the owner clicked it (else refused, reason `approve-not-clicked`); it is evidence for
 * core and never part of the delivered answer.
 */
export interface FishballQuestionReply {
  readonly cardId: string
  /** Echo the offered card version, including the provider's question binding. */
  readonly version: string
  readonly answers: readonly { readonly id: string; readonly selected: readonly string[]; readonly custom?: string; readonly clicked?: true }[]
}

/**
 * POST deck-close: the formal send of one issuer's live round (C02). `sessionId` names the Session that filed the
 * round's cards (main's while it is the manager's, or a task's own Session while it is bound to that task), never the
 * page's; `deckId` is that issuer's current round (`AskCardFrame.decks`). Only that round's held answers are released,
 * on that Session's own wake lane.
 */
export interface FishballDeckClose {
  readonly sessionId: string
  readonly deckId: string
}

/**
 * POST answer. Retry the identical body, including the same submissionId, on uncertain acceptance. Every card must be
 * the round's issuer's (`sessionId`, and the card's task for a task's card); answers are held until that round closes.
 */
export interface FishballQuestionSend extends FishballDeckClose {
  readonly submissionId: string
  readonly cards: readonly FishballQuestionReply[]
  readonly attachments?: readonly (
    | { readonly type: 'file'; readonly receiptId: string }
    | { readonly type: 'image'; readonly mediaType: string; readonly data: string; readonly name?: string }
  )[]
  /**
   * The conversation whose composer uploaded the `file` parts, when it is not the issuing Session: DSH's receipts belong
   * to that Session, and core resolves them there and nowhere else. It must be a conversation whose deck shows every card
   * of the send (main's, or a Project's whose subtree holds them); the files are delivered to the issuing Session.
   */
  readonly uploadSessionId?: string
}

/** Durable acceptance, never a model-delivery receipt. Empty dismissal returns closed: false. */
type DeckRefusal = {
  readonly ok: false
  readonly code: string
  /** Set with `invalid-arguments` where the user can act on it, and with `expired` for an approval card whose request cannot be answered so. */
  readonly reason?: 'approve-not-clicked' | 'file-unavailable' | ApprovalUnavailable | 'request-incomplete' | 'request-hidden' | 'request-unsupported'
}
type DeckAccepted = { readonly ok: true; readonly closed: boolean }
export type FishballDeckResult = DeckAccepted | DeckRefusal
export type FishballAnswerResult = (DeckAccepted & { readonly queued: true }) | DeckRefusal

/** One issuer's current round (C02): main's (no `taskId`) or a task Session's. */
export interface AskCardRound {
  readonly sessionId: string
  readonly taskId?: string
  readonly deckId: string
  /** Answers and skips held in this round, not yet sent. */
  readonly queuedCount: number
}

/** Snapshot on the asks-only SSE route and the shared page stream's asks topic. */
export interface AskCardFrame {
  readonly managerSessionId: string | null
  /** Main's current round (also in `decks` while it has an open question or held answers). */
  readonly deckId: string | null
  /** Answers and skips held in the current round, not including previously closed rounds. */
  readonly queuedCount: number
  /** Every current issuer's round with a listed open question or held answers, main's included (C02). */
  readonly decks: readonly AskCardRound[]
  readonly cards: readonly FishballQuestionCard[]
  /** PS1 W10: the board's Project tree/session mapping, when the held board port exposes it. */
  readonly projects?: readonly { readonly id: string; readonly parent_project_id: string | null; readonly projectSessionId: string | null }[]
  /** PS1 W10: Project Session id -> Project id map derived from `projects`. */
  readonly projectSessions?: Readonly<Record<string, string>>
  /** PS1 W10: viewing Project Session id -> its own-plus-descendants card scope (Q10). */
  readonly viewers?: Readonly<Record<string, { readonly kind: 'all' } | { readonly kind: 'subtree'; readonly projectId: string; readonly projectIds: readonly string[] }>>
}
