/**
 * Cards as core serves them on the page connection's `asks` topic: `{managerSessionId, deckId, queuedCount, cards}`
 * (`askFrame` leaves the round fields to the page's stand-in of core: deck-live stamps them). Since
 * NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, final: "Only Fishball may ask the user.") the feed holds
 * Fishball's own question cards only (K3 `FishballQuestionCard`: kind 'question', cardId as handle, the
 * manager session, pending questions, askedAt, state open), and the pile draws only those (R5).
 * `askCard()` therefore makes a one-question card; `removedPermissionCard()` makes the removed
 * target permission card's shape (with its `source`), which a stale or foreign frame may still carry
 * and which must never be drawn. Every value here is test data in the contract's shape.
 */

/** The cards' public hooks and the contract's words. */
export const ASK = Object.freeze({
  card: 'data-fishball-ask',
  /** The question deck's closed pile counts the pending entries here (design v9, 2026-12-10). */
  pileCount: 'data-fishball-asks-count',
  expanded: 'aria-expanded',
  choice: 'data-fishball-ask-choice',
  /** The removed DSH source line's hook (TGT-ASK, the approved redesign, 2026-11-29). */
  source: 'data-fishball-ask-source',
  kind: 'question',
  state: Object.freeze({ open: 'open', answered: 'answered', closed: 'closed', voided: 'voided' }),
  /** The removed permission card's words (R5: none is drawn). */
  removed: Object.freeze({ allowOnce: 'Allow once', reject: 'Reject', permission: 'Permission', choices: Object.freeze(['allow', 'reject']) }),
})

/**
 * A card's version as core offers it (FishballQuestionReply.version: the deck echoes it with each answer). Core derives
 * it from the card; test data only needs it stable and per card, so it is named after the card id.
 */
export const cardVersion = (cardId) => 'fbtest-version-' + cardId

/** Test data (not product ids). */
export const ASK_FIXTURE = Object.freeze({
  managerSession: 'fbtest-fishball',
  askingSession: 'fbtest-s1',
  title: 'FBTEST-T staging migration',
  question: 'FBTEST-Q Use the staging database?',
  numberSeparator: ' #',
  reason: 'FBTEST-R the session asked',
  argumentsText: '{"path":"/tmp/fbtest"}',
  askedAt: 1_800_000_000_000,
  handlePrefix: 'fbtest-handle-',
  cardPrefix: 'fbtest-card-',
  questionPrefix: 'fbtest-q-',
  approvalPrefix: 'fbtest-ask-',
  offerSuffix: '.r1',
  /** The question round of a page whose harness simulates none (deck-live keeps its own rounds). */
  deckId: 'fbtest-round-static',
  source: Object.freeze({ targetId: 't-aaaaaaaaaaaaaaaa', endpointEpoch: 'e-aaaaaaaaaaaaaaaa', serverName: 'Office-DSH', name: 'Office-DSH' }),
})

let made = 0
/**
 * One of Fishball's own question cards with one free-text question; every card made gets its own id,
 * question and time. Fields may be overridden.
 */
export function askCard({ state = ASK.state.open, ...overrides } = {}) {
  made += 1
  const cardId = ASK_FIXTURE.cardPrefix + made
  return {
    kind: ASK.kind, cardId, handle: cardId, version: cardVersion(cardId), sessionId: ASK_FIXTURE.managerSession,
    questions: [{ id: ASK_FIXTURE.questionPrefix + made, question: ASK_FIXTURE.question + ASK_FIXTURE.numberSeparator + made }],
    askedAt: ASK_FIXTURE.askedAt + made, state, ...overrides,
  }
}
export const askCards = (n, options) => Array.from({ length: n }, () => askCard(options))

/** The removed target permission card (MULTI-0 AskCard): no `kind`, a `source`, Allow / Reject choices. */
export function removedPermissionCard({ state = ASK.state.open, ...overrides } = {}) {
  made += 1
  const approvalId = ASK_FIXTURE.approvalPrefix + made
  return {
    handle: ASK_FIXTURE.handlePrefix + made, source: { ...ASK_FIXTURE.source }, approvalId, offerId: approvalId + ASK_FIXTURE.offerSuffix,
    sessionId: ASK_FIXTURE.askingSession, sessionTitle: ASK_FIXTURE.title, question: ASK_FIXTURE.question + ASK_FIXTURE.numberSeparator + made,
    arguments: ASK_FIXTURE.argumentsText, argumentsStatus: 'complete', reason: ASK_FIXTURE.reason, choices: [...ASK.removed.choices],
    askedAt: ASK_FIXTURE.askedAt + made, state, ...overrides,
  }
}

/** The `asks` topic's frame, without core's round fields (deck-live's simulated round adds them). */
export const askFrame = (cards, managerSessionId = ASK_FIXTURE.managerSession) => ({ managerSessionId, cards })
/**
 * A frame with core's round fields for a harness that simulates no round (nothing it posts can close one): a live
 * round with no reply held. Fields the frame already carries are kept.
 */
export const inRound = (frame, deckId = ASK_FIXTURE.deckId) => ({ deckId, queuedCount: 0, ...frame })
