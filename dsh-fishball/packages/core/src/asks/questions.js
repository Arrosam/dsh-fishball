/**
 * Fishball's own question cards in the waiting panel, including amenity questions it projects.
 * A managed session's request is never one of these cards; there is no connector offer lifecycle.
 */
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { MCP, TASK_TOOL } from '../../contracts/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { WAKE_STORE } from '../wake-queue/store.js'
import { emitIsolated, subscribe } from '../link/listeners.js'
import { NO_COMMIT_GATE } from '../manager/commit-gate.js'
import { renderJson } from '../tool-output.js'
import { HIGH_RISK } from './high-risk.js'
import { APPROVAL_CARD, ASK_LOG, ASK_ROUTE, ASK_TOOL, ASK_TOOL_DEFINITION, CARD_STATE, OWN_PERMISSION, QUESTION_CARD as Q, QUESTION_IMAGE } from './constants.js'
import { createImageStore, readImages } from './images.js'
import { attachmentPartsOf, hasUploads } from './attachments.js'
import { answerLine, answersOf, approvalAskOf, approvalQuestionOf, approvesUnclicked, approvingOptionOf, askProblems, isOutdatedApproval, isRecord, nonBlank, isSkip, offerProblems, refusal, questionsOf, questionSchema, QUESTION_PARAMETERS, WITHDRAW_PARAMETERS, viewerScopeIncludes, viewerScopeOf, withdrawalOf } from './question-shape.js'

const { refusal: REFUSAL } = MCP
const ok = Object.freeze({ ok: true })
/** Whether two bindings, or a binding and an answer's request, name the same request, and the same offer of it. */
const sameFields = (one, other, fields) => fields.every((field) => one?.[field] === other?.[field])
// Without the session: an answer may name a subagent's id for its root's request, and a request id is its connector's own.
const sameRequest = (one, other) => sameFields(one, other, ['targetId', 'endpointEpoch', 'requestId'])
const sameOffer = (one, other) => sameRequest(one, other) && sameFields(one, other, ['sessionId', 'offerId', 'bindingId'])
/** The binding of an answer call's request: its ids and the caller context the bridge attached (high-risk.js `caller`). */
const boundRequest = (request, caller) => ({ ...request, targetId: caller?.[HIGH_RISK.caller.targetId], endpointEpoch: caller?.[HIGH_RISK.caller.endpointEpoch],
  bindingId: caller?.[HIGH_RISK.caller.bindingId] })

export async function openQuestionCards(ctx, { defineDomain, domainTable }) {
  const domain = await ctx.storage.domain.open(defineDomain({
    name: Q.domain, version: Q.version, tables: { [Q.table]: domainTable(cardSchema) },
  }))
  return { table: domain.table(Q.table), close: () => domain.close() }
}

// The round cursor is a projection of a committed marker, never a second release flag. Keep
// its receipt after queue compaction so a lost POST response can be retried across restart.
const validRound = (body) => isRecord(body) && nonBlank(body.sessionId) && nonBlank(body.deckId)
const cardSchema = Object.freeze({
  parse(value) {
    // Main's copies of a task round (C05): checked copy by copy where they are read (answer-copies.js copyOf).
    if (value?.[Q.deck.copies] !== undefined) {
      if (!validRound(value.round) || !Array.isArray(value[Q.deck.copies])) throw new TypeError(Q.malformed)
      return value
    }
    if (value?.deckId === undefined) {
      const card = questionSchema.parse(value)
      if (card.receipts !== undefined && (!Array.isArray(card.receipts) || !card.receipts.every((receipt) =>
        receipt?.sessionId === card.sessionId && nonBlank(receipt.submissionId) && nonBlank(receipt.requestHash)
        && Number.isSafeInteger(receipt.seq) && typeof receipt.closed === 'boolean'))) throw new TypeError(Q.malformed)
      return card
    }
    if (!validRound(value) || !Number.isSafeInteger(value.seq)) throw new TypeError(Q.malformed)
    return value
  },
})

/** One readable answer and its trailing machine envelope per item. The page strips the context
 * heading and envelope inside that item's range before grouping. Legacy hashes used all parts. */
function replyText(parts, legacySingle = false) {
  const summary = parts.flatMap(({ record, answers }) => {
    const questionText = new Map(record.questions.map(({ id, question }) => [id, question]))
    return answers.map((answer) => answerLine(questionText.get(answer.id), answer))
  })
  const cards = parts.map(({ record, answers }) => ({ cardId: record.cardId, answers }))
  return summary.join(Q.answerSummary.lineBreak) + Q.answerSummary.envelopeSeparator + Q.answerPrefix + JSON.stringify(legacySingle ? cards[0] : { cards })
}

function requestedCards(cards) {
  if (!Array.isArray(cards) || cards.length === 0 || !cards.every((item) => isRecord(item) && nonBlank(item.cardId) && nonBlank(item.version))) return undefined
  return new Set(cards.map(({ cardId }) => cardId)).size === cards.length ? cards : undefined
}

/** ask_user's refusal: every problem by path, then a call that would be accepted. */
const invalidText = (problems) => `${Q.invalid.lead} ${problems.join(Q.invalid.separator)}.${Q.invalid.example}${JSON.stringify(Q.invalid.exampleCall)}`

const textBlock = (text) => ({ type: Q.deck.textBlock, text })
const replyContentHash = (text) => createHash(Q.deck.hash).update(text).digest(Q.deck.encoding)
const NO_ATTACHMENTS = Object.freeze({ ok: true, content: Object.freeze([]) })
/** Whether two lists of attachment blocks name the same stored attachments, in the same order. */
const sameAttachments = (blocks, kept) => blocks.length === kept.length
  && blocks.every((block, index) => block?.type === kept[index].type && block.attachment?.attachmentId === kept[index].attachment.attachmentId)

/** One key of several parts (a projected card's source and cardId). */
const keyOf = (...parts) => JSON.stringify(parts)
/** A provider's question as core persists it: without its display-only text (liveCards). */
const persistedQuestion = (question) => {
  if (!isRecord(question)) return question
  const { [Q.invalid.detailField]: _shown, ...kept } = question
  return kept
}
/** Whether a projected card can be stored as it is (questionSchema) and offered (offerProblems). */
function offerable(card) {
  try { questionSchema.parse(card) } catch { return false }
  if (card.source === OWN_PERMISSION.source) return true
  return offerProblems(card.questions).length === 0
}

/** A listed card's images: the route's url for each, with its pixel size and caption. */
const listedImages = (cardId, images) => images.map(({ width, height, caption }, index) => ({
  url: ASK_ROUTE.imageUrl(cardId, index + 1), width, height, ...(caption === undefined ? {} : { caption }),
}))

// Queue storage sorts JSON object keys. Hash the same data before and after that round trip.
export const digest = (value) => replyContentHash(JSON.stringify(value, (_, item) => isRecord(item)
  ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item))
// The issuer (sessionId and, for a task's card, taskId; plus any Project binding) is part of the version: an answer is
// bound to whom it answers. A task card's Project binding is its issue snapshot and never changes on a task move.
const versionOf = ({ cardId, sessionId, taskId, projectId, source, questions, askedAt, approval }) => digest({ cardId, sessionId, taskId, projectId, source, questions, askedAt, approval })
/** A card's issuer as stored and listed (C01; PS1 projectId binding): its session, task and/or Project binding. */
const issuerOf = ({ sessionId, taskId, projectId }) => ({
  sessionId,
  ...(taskId === undefined ? {} : { taskId }),
  ...(projectId === undefined ? {} : { projectId }),
})
/**
 * The issuer of a task's tool call: the calling Agent's session (never an argument) and the task the call names, which the
 * bound-task guard (task-tools.js) has already matched to that session's binding; undefined without a usable task id, so
 * a definition called outside the guard can never file or withdraw as main.
 */
const taskCaller = (input, exec) => (nonBlank(input?.[TASK_TOOL.argument])
  ? { sessionId: exec?.agent?.id, taskId: input[TASK_TOOL.argument] } : undefined)
const claimId = ({ sessionId, cardId, questionId }) => keyOf(sessionId, cardId, questionId)
const retryId = ({ sessionId, submissionId }) => keyOf(sessionId, submissionId)
const answerKey = ({ sessionId, deckId, submissionId, cardId, questionId }) => keyOf(sessionId, deckId, submissionId, cardId, questionId)
const roundKey = ({ sessionId, deckId }) => keyOf(sessionId, deckId)
/** One key of the request an approval card is about (sameRequest). */
const requestKey = ({ targetId, endpointEpoch, requestId }) => keyOf(targetId, endpointEpoch, requestId)
const receiptKey = (round) => Q.deck.receiptPrefix + digest(roundKey(round))
const copiesKey = (round) => Q.deck.copiesPrefix + digest(roundKey(round))
/** Whether a stored record is a round's copies for main (C05), not a card or a close. */
const isCopies = (record) => record[Q.deck.copies] !== undefined
const accepted = (closed) => ({ ok: true, queued: true, closed })
const expired = () => refusal(REFUSAL.expired)
const invalid = () => refusal(REFUSAL.invalidArguments)
const fileUnavailable = () => refusal(REFUSAL.invalidArguments, Q.sendRefusal.fileUnavailable)
const answerBlocks = ({ summary, payloadRef }) => [textBlock(summary), ...(payloadRef.attachments ?? [])]

function matchesAnswer(key, summary, payloadRef) {
  const { contentHash, ...binding } = payloadRef
  return key === answerKey(binding) && nonBlank(binding.questionId) && binding.answer?.id === binding.questionId
    && contentHash === digest([summary, binding])
}

/** Read a decoded card member after admission, even when its card and queue record are gone. */
export function admittedAnswerBlocks(sessionId, content, { origin, source, key, ref, blocks }) {
  if (origin !== WAKE_ORIGIN.cardAnswer || source !== Q.deck.source || ref?.sessionId !== sessionId) return
  if (!nonBlank(ref.submissionId) || (ref.attachments !== undefined && !Array.isArray(ref.attachments))) return
  // assembleWake prefixes every context member with one block. Never parse that heading
  // or split the answer text: the writer bound the entire text and attachment list together.
  const [, ...admitted] = content.slice(...blocks)
  const summary = admitted[0]?.text
  if (typeof summary !== 'string' || !matchesAnswer(key, summary, ref)) return
  if (isDeepStrictEqual(admitted, answerBlocks({ summary, payloadRef: ref }))) return admitted
}

/**
 * @param {object} options
 * @param {object} options.queue the instance's durable wake queue. Register both wakeSources on
 *   its driver before replay/start. prepare(live) runs before restored inbox copies are released.
 * @param {string} options.imageDirectory absolute directory of core's copies of card images (main:
 *   <profile home>/fishball/question-images); a card's copies go when it settles
 * @param {(agent: object, parts: object[], uploader?: object) => Promise<{ok: true, content: object[]} | {ok: false, code: string}>} [options.admitAttachments]
 *   the durable blocks of a send's composer attachments for the manager's agent (attachments.js
 *   `createAnswerAttachments`), or the send's refusal; without it a send with attachments is refused
 * @param {(sessionId: string) => object | null | undefined} [options.viewerOf] the deck scope of a Project conversation as
 *   the asks frame names it (question-shape.js viewerScopeOf); without it no Project conversation may answer another
 *   Session's card with its own uploads
 * @param {(sessionId: string) => string | null} [options.taskOf] the board task a session is bound to now (task-tools.js
 *   `taskOf`), or null; without it no session is a task's, so no task card is current
 * @param {(taskId: string, events: object[], sessionId: string) => Promise<void>} [options.enqueueForTask] the one entry
 *   for a task's wakes (wake-queue/recipients.js `enqueueForTask`): a task round's answers and close go only through it,
 *   onto that task Session's own lane with its delivery identity (C02); `sessionId` is the issuing Session the task's
 *   binding must still name (main/index.js refuses otherwise); without it a task round is refused and nothing is written
 * @param {(sessionId: string) => string|null|undefined} [options.projectOf] PS1: the Project a Project Session is bound
 *   to now (the board's committed `projectIdForSession`), or null. Archive state is ignored here so a Project card of an
 *   archived Project stays listed and answerable from main; the Project lane's standing holds delivery.
 * @param {(projectId: string) => string|null|undefined} [options.projectSessionOf] PS1: the bound Session id of a
 *   non-Default Project (the board's committed `projectSessionIdFor`). `p_default` is resolved internally to main's
 *   current Session id at call time and never stored or looked up here.
 * @param {(projectId: string, events: object[], sessionId: string) => Promise<void>} [options.enqueueForProject] PS1:
 *   the Project lane's enqueue (like `enqueueForTask`, with the Project binding and delivery identity); a non-Default
 *   Project round goes only through it; without it a Project round is refused and nothing is written
 * @param {(taskId: string) => string|null|undefined} [options.taskProjectOf] PS1: the task's current `project_id` on the
 *   board (`p_default` for a Default/legacy task; undefined/null when unknown or unavailable). Used for a new task
 *   card's issue-time `projectId` snapshot and for the live viewer scope of its listed card and round (a later move
 *   changes the live scope, never the stored snapshot or version).
 * @param {{of(round: {sessionId: string, deckId: string}, taskId: string, answers: {cardId: string, question: string, answer: object}[]): object[],
 *   sent(copies: object[]): void|Promise<void>}} [options.copies] main's silent copy of a task round's answers (C05, answer-copies.js
 *   `createAnswerCopies`): `of` makes them when the round's close is sent; they are stored before the close and count
 *   once it exists (`answerCopies`); `sent` is told once the close is queued (C05a: awaited so the pinned main's record
 *   is durable before the send answers). Without it no copy is made.
 * @param {{run(work: Function): Promise<any>}} [options.commitGate] serializes the round's formal send commit with
 *   main's Clear switch (C05a; main/index.js passes one shared gate to both), pinning the main recorded at the first
 *   successful send; defaults to no gate.
 * @param {(answered: {taskId: string, sessionId: string, cardId: string, questionId: string, answer: object}) => Promise<void>} [options.feedbackAnswered]
 *   C04: reports an owner's answer to a task's card, admitted in the issuing Session, to the task board (its port's
 *   `feedbackAnswered`), so a block of that task waiting on exactly that question unlocks; it rejects while the board
 *   cannot take the report, and the answer's outcome then stays unapplied (see settleAnswer)
 * @param {object} [options.approvals] the live requests behind approval cards (approval-requests.js `createApprovalRequests`);
 *   without it no approval card can be filed or answered
 */
export function createQuestionCards({ table, resolveAgent, ownsSession, queue, logger, waiting, managerSessionId, imageDirectory,
  admitAttachments = async () => refusal(REFUSAL.operationFailed), viewerOf = () => null, taskOf = () => null,
  projectOf = () => null, projectSessionOf = () => null,
  enqueueForTask = () => Promise.reject(new Error(Q.answerUnavailable)),
  enqueueForProject = () => Promise.reject(new Error(Q.answerUnavailable)), taskProjectOf,
  feedbackAnswered = async () => {}, copies, commitGate = NO_COMMIT_GATE, approvals }) {
  const listeners = new Set()
  const images = createImageStore(imageDirectory)
  const warnFailed = (error) => logger?.warn(ASK_LOG.commitFailed, Q.kind, codeOf(error))
  // Outcome failures must propagate to the queue so that its durable replay survives. Only
  // owner/tool requests translate a storage error to a refusal.
  let tail = Promise.resolve()
  let closed = false
  const serialize = (task) => {
    const result = tail.then(() => {
      if (closed) throw new Error(Q.answerUnavailable)
      return task()
    })
    tail = result.catch(warnFailed)
    return result
  }
  const run = (task) => serialize(task).catch(() => refusal(REFUSAL.operationFailed))
  /**
   * W11: while the one serialized card write is paused in a projected card's provider.onAnswer, a Task
   * Board close it drives may call back into this card writer (withdrawTask before unbinding, or a
   * task turn's ask_user/ask_user_withdraw while stopActivity waits for it to idle). Those operations
   * must not queue behind the paused write (the provider is waiting for them). They touch only stored
   * task cards, never the projected card the paused write is settling, so they run inline; every
   * other operation still queues on `serialize` in order. The counter is non-zero only across that
   * one await and is cleared in `finally`, so it cannot outlive the provider call.
   */
  let providerWaits = 0
  let providerWork = Promise.resolve()
  const runWhileProvider = (task) => {
    if (providerWaits <= 0) return run(task)
    const guarded = async () => {
      if (closed) throw new Error(Q.answerUnavailable)
      return task()
    }
    // Inline calls run one at a time; the paused serialized write drains them before it continues.
    const result = providerWork.then(guarded).catch(() => refusal(REFUSAL.operationFailed))
    providerWork = result.then(() => undefined)
    return result
  }
  const publish = () => emitIsolated(listeners)
  /** Board Project reads are optional and fail closed (no port / a port away = no bound Project). */
  const projectOfSession = (sessionId) => {
    try { const projectId = nonBlank(sessionId) ? projectOf(sessionId) : undefined; return nonBlank(projectId) && projectId !== Q.project.defaultProjectId ? projectId : undefined } catch { return undefined }
  }
  /** `p_default` resolves at call time to main's current Session id; a non-Default Project uses its bound Session. */
  const projectSessionOfId = (projectId) => {
    if (!nonBlank(projectId)) return undefined
    if (projectId === Q.project.defaultProjectId) { const main = managerSessionId?.(); return nonBlank(main) ? main : undefined }
    try { const id = projectSessionOf(projectId); return nonBlank(id) ? id : undefined } catch { return undefined }
  }
  /** A task's current Project on the board; undefined when no task-project read is wired (legacy card behavior). */
  const projectOfTaskId = (taskId) => {
    if (typeof taskProjectOf !== 'function' || !nonBlank(taskId)) return undefined
    try { const projectId = taskProjectOf(taskId); return nonBlank(projectId) ? projectId : undefined } catch { return undefined }
  }
  /** A task issuer gains its issue-time Project snapshot when the board read is available (never an argument). */
  const taskProjectIssuer = (issuer) => {
    if (issuer === undefined || issuer.taskId === undefined || issuer.projectId !== undefined) return issuer
    const projectId = projectOfTaskId(issuer.taskId)
    return projectId === undefined ? issuer : { ...issuer, projectId }
  }
  /**
   * Whether an issuer still holds its cards (C01): main's while its session is the manager's, as before; a task's while
   * its session is still bound to that task on the board; a Project's while its Session is still bound to that Project
   * (archive state is deliberately not read here: an archived Project's cards stay answerable from main and only their
   * Project-lane delivery is held). A main card has neither binding. A main Clear changes only the manager's id, so it
   * neither hides nor withdraws a task's or Project's card.
   */
  const issuerCurrent = ({ sessionId, taskId, projectId }) => (
    taskId !== undefined ? taskOf(sessionId) === taskId
      : projectId !== undefined && projectId !== Q.project.defaultProjectId ? projectOfSession(sessionId) === projectId
        : ownsSession(sessionId))
  /**
   * Same issuer identity. A task's identity is its session + task (its stored projectId is an issue snapshot, never
   * compared with a moved task's live Project); a Project card's is its session + projectId; main's is its session
   * alone (also accepting a p_default-scoped projected card owned by main).
   */
  const sameIssuer = (record, issuer) => record.sessionId === issuer.sessionId && record.taskId === issuer.taskId
    && (issuer.projectId === undefined
      ? (issuer.taskId !== undefined || record.projectId === undefined || record.projectId === Q.project.defaultProjectId)
      : record.projectId === issuer.projectId)
  const records = () => [...table.entries()].flatMap(([, record]) => record.deckId === undefined && !isCopies(record) ? [record] : [])
  /** A task card/round's live scope Project: current project_id, else its stored issue snapshot (or the issuer's). */
  function taskScopeProjectOf(sessionId, taskId, issuerProjectId) {
    if (taskId === undefined) return issuerProjectId
    const live = projectOfTaskId(taskId)
    if (live !== undefined) return live
    const storedCards = records().filter((record) => record.sessionId === sessionId && record.taskId === taskId && nonBlank(record.projectId))
    const stored = storedCards.find((record) => !record.settled && openOf(record).length > 0)
      ?? storedCards.reduce((latest, record) => (record.askedAt ?? 0) > (latest?.askedAt ?? -1) ? record : latest, undefined)
    return nonBlank(stored?.projectId) ? stored.projectId : issuerProjectId
  }
  /**
   * Stores a card's next state; a settled stub keeps no images, so their copies go with it. A
   * failed removal is only logged: the answer stands, and the next start's prune removes them.
   */
  async function save(record, next) {
    await table.put(next.cardId, next)
    if (next.settled && record[QUESTION_IMAGE.field]) await images.remove(next.cardId).catch((error) => logger?.warn(ASK_LOG.imageCleanupFailed, codeOf(error)))
  }
  // Copies of cards that settled or were never stored (a crash between the copy and the table write).
  void run(() => images.prune(new Set(records().filter(({ settled, [QUESTION_IMAGE.field]: kept }) => !settled && kept).map(({ cardId }) => cardId))))
  /**
   * The providers' live questions, each as `{card, shown}`: `card` is what core persists once it is answered,
   * `shown` the provider's question as the deck draws it. The provider owns the live question; core stores
   * only the question binding and reply state, and never its display text (`detail`): a provider may show more
   * than an ask_user detail may hold (a Task Board review joins two 2000-character fields with its roster),
   * while the stored record is checked against ask_user's caps (questionSchema): kept, that text would make
   * the answer's first write fail. A card whose persisted form could not be stored or offered is not listed
   * at all (logged), so the deck never shows a card that cannot be answered.
   */
  const unoffered = new Set()
  /**
   * The providers' live cards, each with the issuer lane its answer goes to: a card naming projectId `p_default`
   * belongs to main at call time (current manager Session); a card naming a non-Default Project belongs to that
   * Project's bound Session and is never silently routed to main when the binding is missing (legacy Project without a
   * session stays unavailable). A card naming no Project is main's as before.
   */
  const liveCards = () => {
    const mainSessionId = managerSessionId?.()
    const mainOwned = nonBlank(mainSessionId) && ownsSession(mainSessionId)
    // During main's own composition the notices read the feed before `waiting` is assigned; only that TDZ access is
    // guarded (a provider's own ReferenceError still propagates). Once the registry exists this sees every provider.
    let registry
    try { registry = waiting?.() } catch (error) {
      if (error instanceof ReferenceError) return []
      throw error
    }
    const listed = registry?.questions() ?? []
    return listed.flatMap(({ cardId, question, askedAt, source, projectId, direct, approval }) => {
      let sessionId = mainSessionId
      if (projectId === undefined) {
        if (!mainOwned) return []
      } else if (!nonBlank(projectId)) {
        return []
      } else if (projectId === Q.project.defaultProjectId) {
        if (!mainOwned) return []
      } else {
        sessionId = projectSessionOfId(projectId)
        if (!nonBlank(sessionId)) return []
      }
      const card = { cardId, sessionId, questions: [persistedQuestion(question)], askedAt, source, ...(projectId === undefined ? {} : { projectId }), ...(direct === true ? { direct } : {}),
        // Core's own source alone: no other provider can register that name (own-permissions.js), so none can offer an approval.
        ...(source === OWN_PERMISSION.source ? { [APPROVAL_CARD.field]: approval } : {}) }
      if (offerable(card)) return [{ card, shown: question }]
      // Read on every frame: each card is reported once, not on every read.
      const reported = keyOf(source, cardId)
      if (!unoffered.has(reported)) { unoffered.add(reported); logger?.warn(ASK_LOG.projectedRefused, source) }
      return []
    })
  }
  const projected = () => liveCards().map(({ card }) => card)
  /** The projected cards of `sessionId`'s round: only main's are projected, so a task's round has none (C02). */
  const projectedFor = (sessionId) => projected().filter((card) => card.sessionId === sessionId)
  function recordOf(cardId, live = projected()) {
    const stored = table.get(cardId)
    if (stored && !stored.source) return stored
    const current = live.find((card) => card.cardId === cardId)
    if (!current || (stored && stored.source !== current.source)) return undefined
    // A retired manager's reply cannot settle or hide a question from the current manager.
    if (stored?.sessionId !== current.sessionId) return current
    return stored.settled ? stored : { ...stored, ...current }
  }

  // Claims are projections, not another outbox. Rebuild them synchronously before the first
  // frame, including an admitted set whose card writes were interrupted. A detached handoff
  // remains claimed until its individual outcomes have been applied.
  const claims = new Map()
  const submissions = new Map()
  const rounds = new Map()
  const ended = new Set()
  /** Main's silent copies of task rounds (C05), by round key, as stored; a round's count only once it is closed (ended). */
  const copied = new Map()
  const initialDeck = (sessionId) => digest([Q.deck.source, sessionId])
  const currentDeck = (sessionId) => rounds.get(sessionId) ?? initialDeck(sessionId)
  const currentSession = (sessionId) => ownsSession(sessionId) && managerSessionId?.() === sessionId
  /**
   * The issuer whose round `sessionId` names now (C02): main's while that Session is the manager's, a task's while its
   * Session is bound to a task (taskOf); else undefined. A round is always one issuing Session's, so an answer goes to
   * the Session that asked, never to the page's (main's) identity; every card of a send must be this issuer's.
   */
  function issuerOfSession(sessionId) {
    if (currentSession(sessionId)) return { sessionId }
    const taskId = taskOf(sessionId)
    if (nonBlank(taskId)) return { sessionId, taskId }
    const projectId = projectOfSession(sessionId)
    return projectId !== undefined ? { sessionId, projectId } : undefined
  }
  /** Whether `issuer` still issues `sessionId`'s round, read again after an await (attachment admission). */
  const stillIssuer = (issuer) => {
    const now = issuerOfSession(issuer.sessionId)
    return now !== undefined && sameIssuer(now, issuer)
  }
  // A task's round lives on that task Session's own lane (C02), so recovery and settlement read every lane, not only main's.
  const laneOf = (target) => (typeof queue?.forTarget === 'function' ? queue.forTarget(target) : queue)
  const lanes = () => (typeof queue?.targets === 'function' ? queue.targets().map(laneOf) : [queue].filter(Boolean))
  function rememberClose(round) {
    ended.add(roundKey(round))
    rounds.set(round.sessionId, digest(roundKey(round)))
  }
  function rememberAnswer(ref) {
    submissions.set(retryId(ref), { requestHash: ref.requestHash, closed: ref.closed })
    claims.set(claimId(ref), ref)
  }
  // A receipt lives with the card change, so a crash midway through projection cannot repeat
  // an approval or give a previously returned answer back a second time.
  const applied = new Set()
  const markers = []
  for (const [, record] of table.entries()) {
    if (isCopies(record)) copied.set(roundKey(record.round), record[Q.deck.copies])
    if (record.deckId !== undefined) markers.push(record)
    for (const receipt of record.receipts ?? []) {
      submissions.set(retryId(receipt), receipt)
      applied.add(receipt.seq)
    }
  }
  for (const { origin, seq, payloadRef: ref } of lanes().flatMap((lane) => [...lane.pending(), ...lane.unapplied().flatMap(({ members }) => members)])) {
    if (origin === WAKE_ORIGIN.deckClose) markers.push({ ...ref, seq })
    if (origin === WAKE_ORIGIN.cardAnswer && !applied.has(seq)) rememberAnswer(ref)
  }
  markers.sort((a, b) => a.seq - b.seq).forEach(rememberClose)

  /** The requests whose rejection is being sent now, by requestKey (sendRejection). */
  const rejecting = new Set()
  // Cards of a build before this one: their approvals ended, which main is told once (noticeUpgrade).
  const isUpgrade = table.get(APPROVAL_CARD.upgrade.cardId) === undefined && [...table.entries()].length > 0
  const upgraded = new Set()
  // An earlier build's open approval questions are withdrawn (isOutdatedApproval); openOf already hides them, whether or not
  // this write lands. Other questions of the same card stay.
  void run(async () => {
    for (const record of records()) {
      const outdated = (record.settled || record.source ? [] : record.questions).filter((question) => isOutdatedApproval(record, question)).map(({ id }) => id)
      const { next } = outdated.length === 0 ? {} : withdrawalFrom(record, outdated)
      if (next === undefined) continue
      await save(record, next)
      publish()
      upgraded.add(record.sessionId)
    }
    await finishUpgraded()
  })
  /** Ends the rounds that withdrawal completed; a task's waits until the board's port can name its issuer (bindingsChanged). */
  async function finishUpgraded() {
    for (const sessionId of upgraded) {
      if (issuerOfSession(sessionId) === undefined) continue
      upgraded.delete(sessionId)
      await finishIfComplete(sessionId)
    }
  }

  const held = (round) => [...claims.values()].filter((ref) => roundKey(ref) === roundKey(round))
  /**
   * An issuer's current round as the frame names it: its issuer, round id and the answers and skips it holds (deck).
   * A task round also names the task's live Project scope when the board read is available, so a Project viewer can
   * filter rounds by the task's current `project_id`.
   */
  function roundOf(issuer) {
    const deckId = currentDeck(issuer.sessionId)
    const projectId = taskScopeProjectOf(issuer.sessionId, issuer.taskId, issuer.projectId)
    return { ...issuer, ...(projectId === undefined ? {} : { projectId }), deckId, queuedCount: held({ sessionId: issuer.sessionId, deckId }).length }
  }
  /**
   * Main's round as before (`deckId`, `queuedCount`), and `decks` (C02): the round of every current issuer, main's
   * included, with a listed open question or answers held in its current round, so a held answer can be looked up and a
   * client learns the round id it answers and closes a task's cards under.
   */
  function deck(viewer) {
    const scope = viewerScopeOf(viewer)
    const sessionId = managerSessionId?.()
    const main = sessionId && ownsSession(sessionId) ? roundOf({ sessionId }) : { deckId: null, queuedCount: 0 }
    const open = new Set(visibleRecords().filter((record) => pendingOf(record).length > 0).map((record) => record.sessionId))
    const decks = [...new Set([...open, ...[...claims.values()].map((ref) => ref.sessionId)])].flatMap((id) => {
      const issuer = issuerOfSession(id)
      const round = issuer === undefined ? undefined : roundOf(issuer)
      return round !== undefined && (open.has(id) || round.queuedCount > 0) ? [round] : []
    })
    if (scope.kind === Q.viewerScope.all) return { deckId: main.deckId, queuedCount: main.queuedCount, decks }
    // A Project/task viewer's own deck is looked up in `decks`; main's round is not part of its scope.
    return { deckId: null, queuedCount: 0, decks: decks.filter((entry) => viewerScopeIncludes(scope, entry.projectId)) }
  }
  const claimedAnswers = ({ sessionId, cardId, outbox = [] }) => [
    ...outbox.flatMap(({ answers }) => answers), // Legacy claims until recovery.
    ...[...claims.values()].filter((ref) => ref.sessionId === sessionId && ref.cardId === cardId).map(({ answer }) => answer),
  ]
  const queuedIds = (record) => claimedAnswers(record).map(({ id }) => id)
  /** Whether the card that a rejection did not arrive (sendRejection) says nothing now: it is being sent, or its request is over. */
  const isTold = (record) => rejecting.has(requestKey(record.approval)) || approvals?.stateOf(record.approval, issuerOf(record)) === APPROVAL_CARD.unavailable.ended
  /** A stored card's questions still open to an answer, whether or not its issuer is current now. */
  function openOf(record) {
    if (!record || record.settled || (record.undelivered === true && isTold(record))) return []
    const claimed = new Set([...(record.answeredIds ?? []), ...(record.withdrawnIds ?? []), ...queuedIds(record)])
    return record.questions.filter((question) => !claimed.has(question.id) && !isOutdatedApproval(record, question))
  }
  /** The questions the panel lists: a current issuer's open ones (issuerCurrent). */
  const pendingOf = (record) => (record && issuerCurrent(record) ? openOf(record) : [])
  /**
   * Whether `questionId` of card `cardId` waits in the owner's deck for exactly the issuer `{sessionId, taskId}` (C04,
   * the task board's check before a task's block waits on it): a stored card that Session filed for that task, not
   * settled, with that question neither answered, withdrawn nor holding a queued answer (openOf). False for anything
   * else, malformed input included; it reads only.
   */
  function taskQuestionOpen(query) {
    if (!isRecord(query)) return false
    const { sessionId, taskId, cardId, questionId } = query
    if (![sessionId, taskId, cardId, questionId].every(nonBlank)) return false
    const record = table.get(cardId)
    if (!record || record.deckId !== undefined || record.source || !sameIssuer(record, { sessionId, taskId })) return false
    return openOf(record).some(({ id }) => id === questionId)
  }

  /**
   * The cards the panel may show: the stored cards (main's and the tasks'; pendingOf keeps only current issuers'), then
   * the projected ones. This is what the owner sees, not what a caller may operate: each tool acts on its own issuer's.
   */
  function visibleRecords(live = projected()) {
    return [...records().filter(({ source }) => !source), ...live.map(({ cardId }) => recordOf(cardId, live)).filter((record) => record?.source)]
  }

  /** The owner-facing reason a provider's refusal carries (`Q.refusedReason`), or undefined. */
  const reasonOf = (error) => {
    const reason = error?.[Q.refusedReason]
    return typeof reason === 'string' && reason.trim() !== '' ? reason : undefined
  }
  /** Return the owner's marks for correction, with the provider's reason when it gave one. */
  function returnedWith(record, answers, reason) {
    const ids = new Set(answers.map(({ id }) => id))
    const kept = (record.returnedAnswers ?? []).filter(({ id }) => !ids.has(id))
    const stamp = { returnedAt: Date.now(), ...(reason === undefined ? {} : { [Q.refusedReason]: reason }) }
    return [...kept, ...answers.map((answer) => ({ ...answer, ...stamp }))]
  }

  const confirmedIds = ({ answeredIds = [] }, { answers }) => [...new Set([...answeredIds, ...answers.map(({ id }) => id)])]
  // Only legacy outboxes could have recorded a skip before admission.
  const skippedIds = ({ skippedIds: recorded = [], outbox = [] }) => [...new Set([...recorded,
    ...outbox.flatMap(({ answers }) => answers.filter(isSkip).map(({ id }) => id))])]
  /**
   * A card with nothing left to show or deliver shrinks to a stub. The stub keeps the id lists, so
   * a later ask_user_withdraw still reports those questions as answered, skipped or withdrawn.
   * Stubs settled by builds before ask_user_withdraw kept no ids: their questions report `unknown`.
   */
  const settledOr = (record, next) => {
    const { cardId, questions, withdrawnIds = [], approvedIds = [], usedApprovalIds = [] } = next
    const answeredIds = next.answeredIds ?? []
    if (next.outbox?.length || answeredIds.length + withdrawnIds.length !== questions.length) return next
    // An approval or a rejection still in hand stays bound to its request after the card settles.
    const { assessment: _assessment, ...binding } = next.approval ?? {}
    return { cardId, ...issuerOf(next), ...(record.source ? { source: record.source } : {}), settled: true, receipts: next.receipts, answeredIds, skippedIds: skippedIds(next), withdrawnIds, approvedIds, usedApprovalIds, ...(next.approval === undefined ? {} : { approval: binding, declined: next.declined }) }
  }

  /**
   * The questions a delivered reply approved (high-risk.js): the user picked the option the card
   * marked `approve`. Only an admitted reply counts, so an answer DSH never delivered
   * to Fishball approves nothing; a skip or free text never does. `clicked`: the send carried the click's evidence
   * (Q.clickedFlag), which checkCards requires. A card an earlier build filed, or an answer it queued, approves nothing.
   */
  const approvedBy = (record, answers, clicked) => (record.approval === undefined || !clicked ? [] : answers.filter((answer) =>
    approvingOptionOf(record.questions.find(({ id }) => id === answer.id), answer) !== undefined && answer.selected.length === 1).map(({ id }) => id))
  /** Whether `answers` hold the owner's rejection of the request `record` is about. */
  const declines = (record, answers) => record.approval !== undefined && answers.some((answer) => !isSkip(answer)
    && approvingOptionOf(approvalQuestionOf(record.approval), answer) === undefined)
  const declinedBy = (record, answers) => (declines(record, answers) ? { declined: true } : {})
  /** Whether the owner rejected this request on a card, sent or not: final from the moment the answer is accepted. */
  const declined = (request) => records().some((record) => sameRequest(record.approval, request)
    && (record.declined === true || declines(record, claimedAnswers(record))))

  /** Why the approval card `record` can no longer allow its request, by core's own records, or undefined. */
  const unavailableOf = (record) => (record.undelivered === true ? APPROVAL_CARD.unavailable.undelivered : record.declined === true || record.over === true ? APPROVAL_CARD.unavailable.ended
    
    // A task session's own request is listed only while it waits (own-permissions.js).
    : record.source === OWN_PERMISSION.source ? undefined
      : approvals === undefined ? APPROVAL_CARD.unavailable.ended : approvals.stateOf(record.approval, issuerOf(record)))
  /** The decisions a send makes on approval cards: `{record, allows}` each; a skip is none. */
  const decisionsIn = (cards) => cards.flatMap(({ cardId, answers }) => {
    const record = table.get(cardId)
    // A task session's own request (own-permissions.js) has no DSH to read: `answer` decides it.
    return record?.approval === undefined || record.source || record.settled || !Array.isArray(answers) ? []
      : answers.filter((answer) => isRecord(answer) && Array.isArray(answer.selected) && !isSkip(answer)).map((answer) => ({ record, allows: answer[Q.clickedFlag] === true }))
  })
  /**
   * Why a decision may not be taken, by core's own records, or undefined. A rejection only needs that the request is not known
   * to be another one now: it is taken while its DSH cannot be read or its call shown, since it allows nothing.
   */
  const stops = (reason, allows) => (reason !== undefined && (allows || APPROVAL_CARD.over.includes(reason)) ? reason : undefined)
  // A rejection stands; words DSH gave back may be sent again.
  const heldNow = ({ record, allows }) => (record.declined === true && !allows ? undefined : stops(unavailableOf(record), allows))
  /** The same, read live first. Outside the card writer: a DSH that hangs must not hold up any other card. */
  async function heldLive(cards) {
    for (const decision of decisionsIn(cards)) {
      const { record, allows } = decision
      const known = heldNow(decision)
      const reason = known ?? (record.declined === true && !allows ? undefined : stops(await approvals.check(record.approval, issuerOf(record), allows), allows))
      // Core's ledger never hears that a restart of its DSH ended a request: kept (`over`), so the card says so from now on.
      if (known === undefined && reason === APPROVAL_CARD.unavailable.ended) await run(() => keepOver(record.cardId))
      if (reason !== undefined) return reason
    }
    return undefined
  }

  async function keepOver(cardId) {
    const card = table.get(cardId)
    if (card === undefined || card.settled) return
    await save(card, { ...card, over: true })
    publish()
  }

  /**
   * Sends the owner's rejection of `record`'s request to its DSH, whenever the round itself is sent. The owner must not
   * believe it arrived when it did not: a card saying so is stored first, hidden while the send runs (`rejecting`, memory
   * only), and withdrawn once the DSH took it. So a failure, and a stop in between, leave that card.
   */
  async function sendRejection(record, text) {
    const { approval } = record
    const key = requestKey(approval)
    rejecting.add(key)
    const told = records().find((other) => other.undelivered === true && !other.settled && sameRequest(other.approval, approval))
      ?? await storeCard(issuerOf(record), { questions: [approvalQuestionOf(approval)], approval, undelivered: true }).catch(warnFailed)
    // Not taken, yet over: answered or withdrawn elsewhere, so there is nothing to tell.
    const isOver = async () => [APPROVAL_CARD.unavailable.ended, APPROVAL_CARD.unavailable.changed].includes(await approvals.check(approval, issuerOf(record), false))
    void approvals.reject(approval, text).then(() => true, (error) => { warnFailed(error); return isOver().catch(() => false) }).then((over) => run(async () => {
      if (over && told?.cardId !== undefined) await withdrawTold(table.get(told.cardId))
      rejecting.delete(key)
      publish()
    }))
  }
  /** Withdraws a card that a rejection did not arrive, once there is nothing to tell; the round it held up may then be complete. */
  async function withdrawTold(card) {
    const { next } = card === undefined || card.settled ? {} : withdrawalFrom(card)
    if (next === undefined) return
    await save(card, next)
    publish()
    await finishIfComplete(card.sessionId)
  }

  const missingProviders = new Set()
  /** Project only verified admission, preserving a legacy share or the queue outcome when the
   * provider is missing. A provider refusal is terminal: return only its untaken answers. `clicked`: approvedBy's. */
  async function settle(record, answers, rest = {}, clicked = false) {
    let taken = answers
    let refusal
    if (record.source) {
      // A missing provider leaves this outcome unapplied. Its callback is idempotent on rebind.
      const provider = waiting?.()?.questionSource(record.source)
      if (!provider) { missingProviders.add(record.source); return false }
      taken = []
      for (const answer of answers) {
        const { id, selected, custom } = answer
        providerWaits += 1
        try {
          await provider.onAnswer({ cardId: record.cardId, questionId: id, selected: [...selected], custom })
        } catch (error) { refusal = error; break }
        finally {
          providerWaits -= 1
          if (providerWaits === 0) {
            const pending = providerWork
            providerWork = Promise.resolve()
            await pending
          }
        }
        taken.push(answer)
      }
    }
    const completed = confirmedIds(record, { answers: taken })
    const approvedIds = [...new Set([...(record.approvedIds ?? []), ...approvedBy(record, taken, clicked)])]
    const skipped = [...new Set([...skippedIds(record), ...taken.filter(isSkip).map(({ id }) => id)])]
    const returned = refusal === undefined ? {} : { returnedAnswers: returnedWith(record, answers.slice(taken.length), reasonOf(refusal)) }
    await save(record, settledOr(record, { ...record, ...rest, ...returned, skippedIds: skipped, answeredIds: completed, approvedIds, ...declinedBy(record, taken) }))
    if (refusal !== undefined) { warnFailed(refusal); logger?.warn(Q.answerReturned, 1) }
    return true
  }

  // Provider disappearance is not a withdrawal. Remember the providers of outstanding
  // questions across disconnects and restart; only a bound provider can report their removal.
  const observed = new Map()
  function providersOf(sessionId, live) {
    const sources = new Set(live.map(({ source }) => source))
    const known = observed.get(sessionId) ?? []
    for (const source of known) if (!waiting?.()?.questionSource(source)) sources.add(source)
    observed.set(sessionId, sources)
    return [...sources]
  }
  function completeRound(round, live, proposed = [], sources = providersOf(round.sessionId, live)) {
    for (const ref of held(round)) {
      for (const source of ref.providers) if (!sources.includes(source)) sources.push(source)
    }
    if (sources.some((source) => !waiting?.()?.questionSource(source))) return false
    const removing = new Set(proposed.map(claimId))
    // Only the round's own issuer's questions hold its close: each issuer has its own round (C02), so another's pending card neither holds nor completes it.
    return !visibleRecords(live).some((record) => record.sessionId === round.sessionId && pendingOf(record)
      .some(({ id }) => !removing.has(claimId({ sessionId: round.sessionId, cardId: record.cardId, questionId: id }))))
  }

  /**
   * Queues a round's inputs on its issuer's own lane (C02; PS1 Project lane): main's (including a p_default-scoped
   * projected card owned by main) on main's lane as before; a task's only through `enqueueForTask`; a Project's only
   * through `enqueueForProject`, which addresses that Project's bound Session and stamps its delivery identity, so the
   * driver re-checks the binding before hand-over and answers never reach main. `p_default` never uses the Project lane:
   * its owning Project session is main, resolved at call time.
   */
  const enqueueFor = (issuer, inputs) => {
    if (issuer.taskId !== undefined) return enqueueForTask(issuer.taskId, inputs, issuer.sessionId)
    if (issuer.projectId !== undefined && issuer.projectId !== Q.project.defaultProjectId) return enqueueForProject(issuer.projectId, inputs, issuer.sessionId)
    return queue.enqueue(inputs)
  }

  /**
   * Main's copies of a task round's answers at its close (C05): the answers it already holds and those this commit adds,
   * each with its question as the card asks it. Main's own round has none: main received those answers itself.
   */
  function copiesOf(issuer, round, events) {
    if (copies === undefined || issuer.taskId === undefined) return []
    const answers = [...held(round), ...events.map(({ payloadRef }) => payloadRef)].map(({ cardId, questionId, answer, projected }) => ({
      cardId, answer, question: (projected?.questions ?? table.get(cardId)?.questions)?.find(({ id }) => id === questionId)?.question,
    }))
    return copies.of(round, issuer.taskId, answers)
  }

  /**
   * A task round's close is its formal send (C05). Main's copies of its answers are stored before the close and count
   * only once the close exists (`answerCopies` reads closed rounds), so a crash or a refused close in between leaves no
   * copy of an unsent round, and the next close of that round stores them again. They stay out of the close marker,
   * which reaches the task's own log and must stay `{sessionId, deckId}` for the queue's idempotent retry.
   */
  async function storeCopies(issuer, round, events) {
    const sent = copiesOf(issuer, round, events)
    // An earlier refused close of this round may have stored copies: this close's (possibly none) replace them.
    if (sent.length === 0 && !copied.has(roundKey(round))) return sent
    await table.put(copiesKey(round), { round, [Q.deck.copies]: sent })
    copied.set(roundKey(round), sent)
    return sent
  }

  // The marker, not an independent pending flag, releases the whole round. The queue's one
  // append is the transaction: never publish a partial multi-card submission or a close alone. An explicit close and
  // the close a last answer completes both commit here.
  async function commitRound(issuer, round, events, finish) {
    const inputs = [...events]
    if (finish) inputs.push({ origin: WAKE_ORIGIN.deckClose, source: Q.deck.source, key: roundKey(round),
      wake: true, summary: Q.deck.markerSummary, payloadRef: round })
    let sent = []
    const commit = async () => {
      if (finish) sent = await storeCopies(issuer, round, events)
      await enqueueFor(issuer, inputs)
      for (const event of events) rememberAnswer(event.payloadRef)
      if (finish) rememberClose(round)
    }
    // C05a: a round's close is its formal send. Under the shared gate, the main read for the copies and the queue
    // commit that makes the close durable cannot be separated by main's Clear, so the first successful send pins
    // one main id; a failed close stores no counted copy and its retry decides again. Held answers write no copies.
    if (finish) await commitGate.run(commit)
    else await commit()
    publish()
    if (sent.length > 0) await copies.sent(sent)
  }

  async function finishIfComplete(sessionId) {
    const issuer = issuerOfSession(sessionId)
    if (issuer === undefined) return
    const round = { sessionId, deckId: currentDeck(sessionId) }
    if (held(round).length && completeRound(round, projectedFor(sessionId))) await commitRound(issuer, round, [], true)
  }

  function closeDeck(body) {
    if (!validRound(body)) return Promise.resolve(invalid())
    const { sessionId, deckId } = body
    const round = { sessionId, deckId }
    return run(async () => {
      const issuer = issuerOfSession(sessionId)
      if (issuer === undefined) return expired()
      if (ended.has(roundKey(round))) return { ok: true, closed: true }
      if (currentDeck(sessionId) !== deckId) return expired()
      if (!held(round).length) return { ok: true, closed: false }
      await commitRound(issuer, round, [], true)
      return { ok: true, closed: true }
    })
  }

  /** Each card of a send, item by item: the round's own `issuer`'s (C02), at its offered version, with open questions only. */
  function checkCards(issuer, cards, live) {
    const checked = []
    for (const { cardId, version, answers: input } of cards) {
      const record = recordOf(cardId, live)
      if (!record || record.deckId !== undefined) return refusal(table.get(cardId)?.source ? REFUSAL.expired : SEAM_TARGETS.refusal.unknownTarget)
      if (!sameIssuer(record, issuer)) return expired()
      if (record.settled) {
        if (Array.isArray(input) && input.some(answer => record.withdrawnIds?.includes(answer?.id))) return expired()
        return refusal(REFUSAL.alreadySettled)
      }
      if (versionOf(record) !== version) return expired()
      if (approvesUnclicked(record.questions, input)) return refusal(REFUSAL.invalidArguments, Q.sendRefusal.notClicked)
      const answers = answersOf(record.questions, input, { projected: Boolean(record.source) })
      if (!answers || (record.source && answers.some(isSkip))) return invalid()
      const open = new Set(pendingOf(record).map(({ id }) => id))
      for (const answer of answers) {
        if (record.withdrawnIds?.includes(answer.id)) return expired()
        if (!open.has(answer.id)) return refusal(REFUSAL.alreadySettled)
        const approves = approvingOptionOf(record.questions.find(({ id }) => id === answer.id), answer) !== undefined
        checked.push({ record, answer, sessionId: issuer.sessionId, cardId, version, questionId: answer.id, ...(approves ? { [Q.clickedFlag]: true } : {}) })
      }
    }
    return { ok: true, members: checked }
  }

  function answerEvent({ record, ...binding }, submission, attachments) {
    const summary = replyText([{ record, answers: [binding.answer] }])
    const payloadRef = {
      ...binding, ...submission,
      // Native questions already have a durable record. A provider can unload immediately
      // after acceptance, so keep its validated, display-free question until settlement.
      ...(record.source ? { projected: {
        source: record.source, questions: record.questions, askedAt: record.askedAt,
        ...(record.projectId === undefined ? {} : { projectId: record.projectId }),
      } } : {}),
      ...(attachments.length ? { attachments } : {}),
    }
    payloadRef.contentHash = digest([summary, payloadRef])
    return { origin: WAKE_ORIGIN.cardAnswer, source: Q.deck.source, key: answerKey(payloadRef), wake: false, summary, payloadRef }
  }

  /**
   * The answers to `direct` projected questions: they are for whoever the provider passes them to, not for the session whose
   * deck shows them, so they go to the provider at once and never on that session's lane (a manager's escalated question is
   * its Task's to hear; the manager may be busy, or archived). Each card's write keeps the submission's receipt, so an exact
   * retry answers the same; a provider's refusal gives the answer back as ever. False: the provider is away and nothing was
   * written.
   */
  async function answeredDirectly(round, members, submission) {
    if (members.some(({ record }) => !waiting?.()?.questionSource(record.source))) return false
    for (const { record, answer } of members) {
      const receipts = [...(record.receipts ?? []), { seq: Q.directReceipt, sessionId: round.sessionId, ...submission }]
      const returnedAnswers = (record.returnedAnswers ?? []).filter(({ id }) => id !== answer.id)
      if (!await settle(record, [answer], { receipts, returnedAnswers })) return false
    }
    submissions.set(retryId({ sessionId: round.sessionId, submissionId: submission.submissionId }), submission)
    return true
  }

  /**
   * Whether conversation `viewer` may lend its uploads to an answer of `members`: the card's own Session, or a
   * conversation whose deck shows every one of those cards (main's: all; a Project's: its subtree). Receipts stay bound
   * to the Session that uploaded them; this only bounds which Session a send may name for them.
   */
  function mayUploadFrom(viewer, issuer, members) {
    if (viewer === issuer.sessionId || currentSession(viewer)) return true
    const scope = projectOfSession(viewer) === undefined ? viewerScopeOf(null) : viewerScopeOf(viewerOf(viewer) ?? null)
    return members.every(({ record }) => viewerScopeIncludes(scope, scopeProjectOf(record)))
  }

  /** Accept one immutable submission. An exact retry, even after admission/compaction, returns
   * its original result without resolving an expired upload or touching the next round. `sessionId` names the round's
   * issuing Session (C02), main's or a task's, and every card must be that issuer's; the answers go to its lane only.
   * `uploadSessionId` names the conversation whose composer staged the send's files (the issuing Session when absent). */
  function answer(body) {
    if (!validRound(body) || !nonBlank(body.submissionId)) return Promise.resolve(invalid())
    const { sessionId, deckId, submissionId, cards, attachments, uploadSessionId } = structuredClone(body)
    const parts = attachmentPartsOf(attachments)
    if (!requestedCards(cards) || !parts || (uploadSessionId !== undefined && !nonBlank(uploadSessionId))) return Promise.resolve(invalid())
    const round = { sessionId, deckId }
    // Hashed only when given, so a send of an earlier build still retries as itself.
    const requestHash = digest([round, cards, parts, ...(uploadSessionId === undefined ? [] : [uploadSessionId])])
    const uploadedIn = hasUploads(parts) ? uploadSessionId ?? sessionId : sessionId
    const admit = (unread) => run(async () => {
      const issuer = issuerOfSession(sessionId)
      if (issuer === undefined) return expired()
      const retry = submissions.get(retryId({ sessionId, submissionId }))
      // A direct answer was recorded before its round could end (`answeredDirectly`), and a card that came meanwhile keeps it open.
      if (retry) return retry.requestHash === requestHash ? accepted(retry.closed && ended.has(roundKey(round))) : refusal(REFUSAL.alreadySettled)
      if (deckId !== currentDeck(sessionId)) return expired()
      let live = projectedFor(sessionId)
      let checked = checkCards(issuer, cards, live)
      if (!checked.ok) return checked
      // A provider takes words only: refused before any file is stored, rather than dropping the owner's files unsaid.
      const filesNotTaken = () => parts.length > 0 && checked.members.some(({ record }) => record.direct === true)
      if (filesNotTaken()) return { ...refusal(REFUSAL.invalidArguments), ...Q.filesNotTaken }
      let admission = NO_ATTACHMENTS
      if (parts.length) {
        // Admitted for the issuing Session's own Agent: the one the answer is delivered to.
        const agent = await resolveAgent(sessionId)
        if (agent?.id !== sessionId || !stillIssuer(issuer)) return expired()
        // Checked before that Session is resolved: a send can neither wake nor probe a conversation it may not name.
        if (!mayUploadFrom(uploadedIn, issuer, checked.members)) return fileUnavailable()
        const uploader = uploadedIn === sessionId ? agent : await resolveAgent(uploadedIn)
        if (uploader?.id !== uploadedIn) return fileUnavailable()
        admission = await admitAttachments(agent, parts, uploader)
        if (!admission.ok) return refusal(admission.code, admission.reason)
        if (!stillIssuer(issuer)) return expired()
        // Projected questions can change during upload, independently of the card writer.
        live = projectedFor(sessionId)
        checked = checkCards(issuer, cards, live)
        if (!checked.ok) return checked
        if (!mayUploadFrom(uploadedIn, issuer, checked.members)) return fileUnavailable()
        if (filesNotTaken()) return { ...refusal(REFUSAL.invalidArguments), ...Q.filesNotTaken }
      }
      // What the live read found, and what core has learned since.
      const reason = unread ?? decisionsIn(cards).map(heldNow).find((held) => held !== undefined)
        // An own request's call that cannot be shown whole is allowed by nobody, as any other.
        ?? checked.members.filter(({ record, [Q.clickedFlag]: allows }) => record.source && allows).map(({ record }) => APPROVAL_CARD.blocked[record.approval?.assessment.blocked]).find((held) => held !== undefined)
      if (reason !== undefined) return refusal(REFUSAL.expired, reason)
      const forProvider = checked.members.filter(({ record }) => record.direct === true)
      if (forProvider.length > 0) {
        // The round ends with this answer only when it holds others to send (`finishIfComplete`). A page told so of a round
        // that goes on would lock every later card in it.
        const finishes = forProvider.length === checked.members.length && held(round).length > 0 && completeRound(round, live, forProvider)
        if (!await answeredDirectly(round, forProvider, { submissionId, requestHash, closed: finishes })) return refusal(REFUSAL.operationFailed)
        checked.members = checked.members.filter(({ record }) => record.direct !== true)
        live = projectedFor(sessionId)
        if (checked.members.length === 0) {
          // Answers held for this round may have waited for this very card.
          await finishIfComplete(sessionId)
          publish()
          return accepted(ended.has(roundKey(round)))
        }
      }
      const providers = providersOf(sessionId, live)
      // A projected waiting-provider question (a task board review or feedback row) is an owner decision whose
      // provider.onAnswer performs the board write. Finish its round on this answer even while other cards of
      // the same issuer round stay open: the round close is the deck-close wake that promptly resumes the owning
      // Project session (or main for a Default task, Q10) and releases the held card-answer under the existing
      // on-deck-close rule. The remaining open cards move to the issuer's next round and stay answerable.
      const projectedAnswer = checked.members.some(({ record }) => record.source !== undefined)
      const finish = completeRound(round, live, checked.members, providers)
        || (projectedAnswer && providers.every((source) => waiting?.()?.questionSource(source)))
      const submission = { deckId, submissionId, requestHash, closed: finish, providers }
      const events = checked.members.map((member, index, all) => answerEvent(member, submission,
        index === all.length - 1 ? admission.content : NO_ATTACHMENTS.content))
      await commitRound(issuer, round, events, finish)
      // Durable first, so nothing can allow the request again; then its session hears of it at once.
      for (const { record, answer } of checked.members) if (declines(record, [answer])) await sendRejection(record, answer.custom)
      return accepted(finish)
    })
    return decisionsIn(cards).length === 0 ? admit() : heldLive(cards).then(admit)
  }

  /**
   * Whether a round's records of `sessionId` may be handed over (C02): main's recorded Session, as before (also before
   * it is published), or a Session bound to a task; the task lane's own standing (Q04) re-checks the binding and
   * generation at every hand-over and admission.
   */
  const issuesRecords = (sessionId) => ownsSession(sessionId) || nonBlank(taskOf(sessionId)) || projectOfSession(sessionId) !== undefined
  const isCurrent = ({ payloadRef }) => !closed && issuesRecords(payloadRef.sessionId)
  async function settleAnswer({ seq, key, summary, payloadRef, target }, outcome) {
    const { sessionId, submissionId, cardId, questionId, version, answer, projected, requestHash, closed: finished, [Q.clickedFlag]: clicked = false } = payloadRef
    // A retired manager's outcome is not applied (as before). A task lane's outcome always is: it was admitted or
    // dismissed in its own Session (Q04 checked that identity), and it touches only that Session's own card. Its binding
    // is not read here: a replay at start can run before the board registers its port, and an outcome resolved
    // unapplied would be dropped for good, leaving the question open to a second answer after the next restart.
    if (applied.has(seq) || (target?.sessionId === undefined ? !ownsSession(sessionId) : target.sessionId !== sessionId)) return
    const stored = table.get(cardId)
    const record = projected ? { ...(stored?.sessionId === sessionId ? stored : {}), ...projected, cardId, sessionId } : stored
    if (!record || record.sessionId !== sessionId || record.settled) throw new Error(Q.malformed)
    const receipts = [...(record.receipts ?? []), { seq, sessionId, submissionId, requestHash, closed: finished }]
    const returnedAnswers = (record.returnedAnswers ?? []).filter(({ id }) => id !== questionId)
    // The driver verified the actual admitted item and its blocks. Independently check the
    // durable content and question version before spending any authority on this answer.
    if (outcome === WAKE_STORE.outcome.admitted && matchesAnswer(key, summary, payloadRef) && version === versionOf(record)) {
      // C04: a task's admitted answer is the board's to know first, before the card's own write: the question stays
      // claimed (not open to a second answer, nor to a new block on it) until both landed, and a report that fails leaves
      // this outcome unapplied for replayAnswers, so the board never misses it. A repeated report is a no-op there.
      if (record.taskId !== undefined) await feedbackAnswered({ taskId: record.taskId, sessionId, cardId, questionId, answer })
      if (!await settle(record, [answer], { receipts, returnedAnswers }, clicked)) throw new Error(Q.answerUnavailable)
    } else if (outcome === WAKE_STORE.outcome.discarded) {
      // User Stop is terminal but never approves a request or calls a provider.
      const answeredIds = confirmedIds(record, { answers: [answer] })
      await save(record, settledOr(record, { ...record, receipts, returnedAnswers, answeredIds, ...declinedBy(record, [answer]) }))
    } else {
      await save(record, { ...record, receipts, returnedAnswers: returnedWith(record, [answer]), ...declinedBy(record, [answer]) })
      logger?.warn(Q.answerReturned, 1)
    }
    applied.add(seq)
    // Snapshots can read between writes even without a change notification. Keep
    // dismissed answers claimed until the whole return is durable, then expose it once.
    const entry = laneOf(target).unapplied().find(({ members }) => members.some(member => member.seq === seq))
    const answers = entry?.members.filter(member => member.origin === WAKE_ORIGIN.cardAnswer) ?? []
    const returning = entry?.outcome === WAKE_STORE.outcome.dismissed
    if (!returning) claims.delete(claimId(payloadRef))
    if (answers.some(member => !applied.has(member.seq))) return
    if (returning) {
      for (const member of answers) {
        const id = claimId(member.payloadRef)
        if (claims.get(id)?.submissionId === member.payloadRef.submissionId) claims.delete(id)
      }
    }
    publish()
  }
  const wakeSources = Object.freeze([
    { origin: WAKE_ORIGIN.cardAnswer, isCurrent, present: answerBlocks,
      settle: (member, outcome) => serialize(() => settleAnswer(member, outcome)) },
    { origin: WAKE_ORIGIN.deckClose, isCurrent,
      settle: ({ seq, payloadRef }) => serialize(() => table.put(receiptKey(payloadRef), { ...payloadRef, seq })) },
  ])
  /**
   * Replays the answer outcomes not yet applied on every lane (main's and each task's): a provider that came back
   * (providerChanged), or the task board's port registered again (C04: an admitted task answer waits for its report).
   */
  function replayAnswers() {
    for (const lane of lanes()) {
      if (lane.unapplied().some(({ members }) => members.some(({ origin }) => origin === WAKE_ORIGIN.cardAnswer))) {
        void lane.replayOutcomes().catch(warnFailed)
      }
    }
  }

  // Pre-queue outboxes are reconciliation evidence only. Never turn them into a new submission
  // or infer a close from a restart. Keep the original share order when checking the log hash.
  const cardsOfReply = (cardId, reply) => reply.cards ?? [cardId]
  // In send order (`queuedAt`; replies of older builds first).
  const outstanding = new Map(records().flatMap(({ cardId, outbox = [] }) => outbox.map((reply) => [reply, cardsOfReply(cardId, reply)]))
    .sort(([left], [right]) => (left.queuedAt ?? 0) - (right.queuedAt ?? 0)).map(([reply, cards]) => [reply.messageId, cards]))
  /** A reply's shares that are still queued, `[{record, reply}]` in the send's order. */
  const partsOf = (messageId) => (outstanding.get(messageId) ?? []).flatMap((cardId) => {
    const record = table.get(cardId)
    const reply = record?.outbox?.find((item) => item.messageId === messageId)
    return reply === undefined ? [] : [{ record, reply }]
  })
  const textOf = (parts, legacySingle) => replyText(parts.map(({ record, reply }) => ({ record, answers: reply.answers })), legacySingle)
  // Every share of a reply keeps the same attachment blocks (the send's), so any share tells them.
  const keptAttachments = (reply) => reply?.attachments ?? []
  const attachmentsOf = (parts) => keptAttachments(parts[0]?.reply)
  const admitted = (live, id) => live.session.snapshotEvents().find((event) => event.type === Q.event.admitted && event.data.id === id)?.data
  function matchesLegacy(message, parts) {
    const { record, reply } = parts[0]
    const expected = parts.find(({ reply }) => reply.contentHash !== undefined)?.reply.contentHash
      ?? (parts.length === cardsOfReply(record.cardId, reply).length ? replyContentHash(textOf(parts)) : undefined)
    const [block, ...attached] = message.content ?? []
    if (message.source?.kind !== Q.replySource.kind || block?.type !== Q.deck.textBlock
        || typeof block.text !== 'string' || !sameAttachments(attached, attachmentsOf(parts))) return false
    // Before grouped sends, a one-card envelope was the card object itself (no cards array).
    return replyContentHash(block.text) === expected
      || (!reply.cards && !reply.contentHash && block.text === textOf(parts, true))
  }

  /** One notice in main's deck that the upgrade ended earlier approvals and rules. On a fresh install its settled record is stored at once, so it never shows. */
  async function noticeUpgrade(sessionId) {
    const { cardId, question } = APPROVAL_CARD.upgrade
    const kept = table.get(cardId)
    // Unread when main was cleared: it goes to the new main.
    if (kept !== undefined && (kept.settled || kept.sessionId === sessionId || claimedAnswers(kept).length > 0)) return
    await table.put(cardId, kept !== undefined || isUpgrade ? { cardId, sessionId, questions: [{ id: cardId, question, [Q.notice.flag]: true }], askedAt: Date.now() } : { cardId, sessionId, settled: true })
    publish()
  }

  /** Before DSH releases restored work, remove only a positively identified parked legacy copy. */
  function prepare(live) {
    if (ownsSession(live.id)) void run(() => noticeUpgrade(live.id))
    if (!ownsSession(live.id) || !outstanding.size) return
    for (const message of [...(live.inbox?.nextStep ?? []), ...(live.inbox?.nextTurn ?? [])]) {
      const parts = partsOf(message.id)
      if (parts.length && parts.every(({ record }) => record.sessionId === live.id) && matchesLegacy(message, parts)) {
        live.inbox.remove(message.id)
      }
    }
  }

  async function reconcile(live, messageId) {
    const parts = partsOf(messageId)
    if (!parts.length || !ownsSession(live.id) || parts.some(({ record }) => record.sessionId !== live.id)) return
    const message = admitted(live, messageId)
    const verified = message && matchesLegacy(message, parts)
    // Older native sends did not store a hash. Preserve the full proof on every remaining
    // share before compacting the first one, so a crash midway cannot erase that proof.
    if (verified && parts.length > 1) {
      const contentHash = replyContentHash(message.content[0].text)
      for (const { record, reply } of parts) {
        if (reply.contentHash) continue
        const outbox = record.outbox.map((item) => item === reply ? { ...reply, contentHash } : item)
        await table.put(record.cardId, { ...record, outbox })
      }
    }
    for (const { record, reply } of partsOf(messageId)) {
      const outbox = record.outbox.filter((item) => item !== reply)
      if (verified) {
        await settle(record, reply.answers, { outbox })
      } else {
        const ids = new Set(reply.answers.map(({ id }) => id))
        await save(record, { ...record, outbox, skippedIds: (record.skippedIds ?? []).filter((id) => !ids.has(id)),
          returnedAnswers: returnedWith(record, reply.answers) })
      }
    }
    if (!partsOf(messageId).length) outstanding.delete(messageId)
    publish()
  }
  async function recover(liveAgent) {
    const pending = records().find(({ sessionId, outbox }) => outbox?.length && ownsSession(sessionId))
    if (!pending) return
    const { sessionId } = pending
    const live = liveAgent?.(sessionId) ?? await resolveAgent(sessionId)
    if (live?.id !== sessionId || !ownsSession(sessionId)) return
    prepare(live)
    // Hot reload can join a manager between claim and admission. Do not give claimed input
    // back until that turn finishes, and never hold the card writer while waiting for it.
    await live.whenIdle?.()
    for (const messageId of [...outstanding.keys()]) await run(() => reconcile(live, messageId))
  }

  /**
   * One user approval for a high-risk allow (high-risk.js; the user, 2026-11-30): `{cardId,
   * questionId}` of a card of the manager's, or (C06) of the bound task Session issuing this
   * work-tool call, whose delivered answer approved that question (`approvedIds`), and which is about
   * exactly this call's request (`sameOffer`: DSH, epoch, session, request and offer, a task's binding): an approval
   * authorises only the request it was asked about, and a card of an earlier build none. The caller must be the card's own issuer: main's current manager
   * for a main card, or the task Session bound to the card's task and to this call's worker for a
   * task's card (the bridge admitted the work-session binding and pending work request before the
   * gate called this). Knowing a card or question id proves nothing. It is used up here, so one
   * answer approves one request once; `give` returns it after a call that surely did not land. `assessment`: the request's
   * as read for this call, which must be the one the card showed.
   * Serialized with every other card write.
   * @returns {Promise<{ok: true} | {ok: false, code: string}>}
   */
  function useApproval({ cardId, questionId }, request, give = false, caller, assessment) {
    return run(async () => {
      const record = table.get(cardId)
      // C06/PS1: a Project card (projectId, no taskId) — or a Project-scoped projected card — is never approval proof,
      // even when its question carries approve:true and the owner picked it. Bound task cards (taskId + projectId)
      // and main-manager cards keep their proof; the switch-off path stays in high-risk.js.
      if (record !== undefined && record.taskId === undefined && record.projectId !== undefined) return refusal(HIGH_RISK.refusal.projectCard)
      const C = HIGH_RISK.caller
      const task = caller?.[C.task]
      // C06: the caller's identity is the DSH task Session bound to the card's task (task tools guard and
      // bridge workTask), never an argument naming a card/question/request; main's card stays main's.
      const owns = record !== undefined && (task === undefined
        ? record.taskId === undefined && record.projectId === undefined && ownsSession(record.sessionId)
        : isRecord(task) && nonBlank(task[C.taskId]) && nonBlank(caller[C.taskSessionId]) && nonBlank(caller[C.workerSessionId])
          && record.taskId === task[C.taskId] && record.sessionId === caller[C.taskSessionId]
          && request?.[Q.requestFields.sessionId] === caller[C.workerSessionId] && issuerCurrent(record))
      if (!owns) return refusal(HIGH_RISK.refusal.unknownCard)
      if (record.approval === undefined) return refusal(HIGH_RISK.refusal.outdated)
      const used = record.usedApprovalIds ?? []
      if (give) {
        if (used.includes(questionId)) await table.put(cardId, { ...record, usedApprovalIds: used.filter((id) => id !== questionId) })
        return ok
      }
      if (!(record.approvedIds ?? []).includes(questionId) || declined(record.approval)) return refusal(HIGH_RISK.refusal.notApproved)
      if (used.includes(questionId)) return refusal(HIGH_RISK.refusal.used)
      // A prompt keeps its id when its session's mode changes, so what the owner saw must also still be so.
      if (!sameOffer(record.approval, boundRequest(request, caller)) || digest(assessment) !== record.approval.shown) return refusal(HIGH_RISK.refusal.otherRequest)
      await table.put(cardId, { ...record, usedApprovalIds: [...used, questionId] })
      return ok
    })
  }

  /**
   * Withdrawing `questionIds` (every question the card asked when omitted) of a stored own card, the one rule both
   * withdrawals share: the report `{ok, cardId, withdrawn, answered, skipped, unknown}` and the card's next state, or
   * undefined when no question is newly withdrawn. Answered, queued and skipped questions stand (reported, not refused);
   * a question withdrawn before is reported withdrawn again without a write, so repeats are idempotent.
   */
  function withdrawalFrom(record, questionIds) {
    const { cardId, questions = [], answeredIds = [], withdrawnIds = [] } = record
    const skipped = new Set([...skippedIds(record), ...claimedAnswers(record).filter(isSkip).map(({ id }) => id)])
    const answered = new Set([...answeredIds, ...queuedIds(record)])
    const asked = new Set([...questions.map(({ id }) => id), ...answered, ...withdrawnIds])
    const requested = questionIds ?? [...asked]
    const report = { ok: true, cardId, withdrawn: [], answered: [], skipped: [], unknown: [] }
    for (const id of requested) {
      if (!asked.has(id)) report.unknown.push(id)
      else if (skipped.has(id)) report.skipped.push(id)
      else if (answered.has(id)) report.answered.push(id)
      else report.withdrawn.push(id)
    }
    const added = report.withdrawn.filter((id) => !withdrawnIds.includes(id))
    return { report, next: added.length === 0 ? undefined : settledOr(record, { ...record, withdrawnIds: [...withdrawnIds, ...added] }) }
  }

  /**
   * ask_user_withdraw: removes still-pending questions of `issuer`'s own card (withdrawalFrom).
   * Only cards this module files are reachable, and only by their issuer while it is current (issuerCurrent): another
   * session's or task's card answers exactly as an unknown one, so the refusal tells nothing about it.
   */
  function withdraw(issuer, { cardId, questionIds }) {
    return runWhileProvider(async () => {
      const record = table.get(cardId)
      if (issuer === undefined || record === undefined || record.deckId !== undefined || record.source || !sameIssuer(record, issuer)
        || !issuerCurrent(issuer)) return refusal(Q.withdraw.unknownCard)
      const { report, next } = withdrawalFrom(record, questionIds)
      if (next !== undefined) {
        await save(record, next)
        publish()
      }
      // Retrying an already durable withdrawal must also repair a refused marker write.
      if (report.withdrawn.length) await finishIfComplete(issuer.sessionId)
      return report
    })
  }

  /**
   * C07: every still-open question of `taskId`'s own cards withdrawn before the board closes the task (done or dropped),
   * while the task still binds its Session. Cards are found by their recorded task, and each one with an open question is
   * withdrawn only while the board's binding still names its issuing Session for that task (issuerCurrent, read in the
   * card writer, so no answer or new card interleaves): one it cannot confirm (no port, a failed read, another binding)
   * refuses the whole call `task-not-owned` with nothing written, since the close must not unbind a task whose cards may
   * still stand. A card with no open question needs no confirmation and is only reported.
   * Unlike ask_user_withdraw this never completes a round (finishIfComplete): an answer the owner already gave stays
   * held on the task's lane as it was, so a closing task gets no answer and no extra wake from its own close.
   * @returns {Promise<{ok: true, taskId: string, cards: object[]} | {ok: false, code: string}>} `cards`: one
   *   withdrawalFrom report per stored card of the task, settled stubs included, so a repeat reports the same ids;
   *   `invalid-arguments` for a blank id; a failed write `operation-failed` (a retry repeats only what is missing).
   */
  function withdrawTask(taskId) {
    if (!nonBlank(taskId)) return Promise.resolve(invalid())
    return runWhileProvider(async () => {
      const own = records().filter((record) => !record.source && record.taskId === taskId)
      if (own.some((record) => openOf(record).length > 0 && !issuerCurrent(record))) return refusal(TASK_TOOL.refusal.notOwned)
      const cards = []
      let changed = false
      try {
        for (const record of own) {
          const { report, next } = withdrawalFrom(record)
          if (next !== undefined) {
            await save(record, next)
            changed = true
          }
          cards.push(report)
        }
      } finally {
        // Whatever became durable is shown at once, also when a later card's write failed.
        if (changed) publish()
      }
      return { ok: true, taskId, cards }
    })
  }

  /** Files a new card of `issuer` with `fields`, and copies of its `pictures` (images.js); refused once the issuer is not current. */
  async function storeCard(issuer, fields, pictures = []) {
    if (issuer === undefined || !issuerCurrent(issuer)) return refusal(REFUSAL.expired)
    const cardId = Q.idPrefix + randomUUID()
    // Copies first, so a stored card never names a missing copy; a failed write leaves none.
    try {
      if (pictures.length > 0) await images.save(cardId, pictures)
      await table.put(cardId, { cardId, ...fields, ...issuerOf(issuer), askedAt: Date.now() })
    } catch (error) {
      await images.remove(cardId).catch(() => {})
      throw error
    }
    publish()
    return { cardId }
  }
  /** ask_user's approval form: the card of a live request, all of it the system's but the reason (approval-requests.js). */
  async function fileApproval(issuer, input) {
    const ask = approvalAskOf(input, issuer?.taskId === undefined ? [] : [TASK_TOOL.argument])
    if (ask === undefined) throw new TypeError(APPROVAL_CARD.invalid)
    if (issuer === undefined || !issuerCurrent(issuer)) throw new Error(Q.fileUnavailable)
    const refuse = (reason) => { throw new Error(Object.hasOwn(APPROVAL_CARD.why, reason ?? '') ? APPROVAL_CARD.notFiled + APPROVAL_CARD.why[reason] : Q.fileUnavailable) }
    const found = await approvals?.find(ask.requestRef, issuer) ?? { ok: false, reason: APPROVAL_CARD.unavailable.unreadable }
    if (!found.ok) refuse(found.reason)
    const approval = { ...found.approval, shown: digest(found.approval.assessment), [APPROVAL_CARD.reason]: ask.reason }
    const result = await runWhileProvider(async () => {
      // One request has one open question, and a rejected one none. A card its issuer lost or the owner skipped asks no more.
      const asked = declined(approval) || records().some((record) => record.approval !== undefined && sameOffer(record.approval, approval) && issuerCurrent(record)
        && (openOf(record).length > 0 || (!record.settled && claimedAnswers(record).some((answer) => !isSkip(answer)))))
      return asked ? refusal(REFUSAL.alreadySettled, APPROVAL_CARD.unavailable.asked) : storeCard(issuer, { questions: [approvalQuestionOf(approval)], approval })
    })
    if (result.cardId === undefined) refuse(result.reason)
    return result
  }
  /**
   * ask_user for one kind of caller. `callerOf(input, exec)` names the issuer `{sessionId, taskId?}` the card is filed
   * for (issuerOf), or undefined; the card is written only while that issuer is current (issuerCurrent).
   */
  const fileTool = (callerOf, description = Q.description) => ({
    name: ASK_TOOL.fileCard,
    description,
    parameters: QUESTION_PARAMETERS,
    output: { schema: ASK_TOOL_DEFINITION.schema, render: renderJson },
    async execute(input, exec) {
      const issuer = taskProjectIssuer(callerOf(input, exec))
      if (isRecord(input) && Object.hasOwn(input, APPROVAL_CARD.field)) return fileApproval(issuer, input)
      // A raw definition gets no validation from DSH (constants.js ASK_TOOL_DEFINITION).
      const problems = askProblems(input)
      if (problems.length > 0) throw new TypeError(invalidText(problems))
      // The files are read once, here: the copy kept is the bytes checked.
      const read = await readImages(input[QUESTION_IMAGE.field])
      if (read.problems.length > 0) throw new TypeError(invalidText(read.problems))
      const questions = questionsOf(input.questions)
      const context = input[Q.invalid.contextField]
      const result = await runWhileProvider(() => storeCard(issuer, {
        questions,
        ...(context === undefined ? {} : { [Q.invalid.contextField]: context }),
        ...(read.images.length === 0 ? {} : { [QUESTION_IMAGE.field]: read.images.map(({ bytes, ...kept }) => kept) }),
      }, read.images))
      if (result.cardId === undefined) throw new Error(Q.fileUnavailable)
      return result
    },
  })
  /** ask_user_withdraw for one kind of caller (`callerOf` as fileTool's). */
  const withdrawTool = (callerOf) => ({
    name: ASK_TOOL.withdrawQuestions,
    description: Q.withdraw.description,
    parameters: WITHDRAW_PARAMETERS,
    output: { schema: ASK_TOOL_DEFINITION.schema, render: renderJson },
    async execute(input, exec) {
      // A raw definition gets no validation from DSH (constants.js ASK_TOOL_DEFINITION).
      const withdrawal = withdrawalOf(input)
      if (withdrawal === undefined) throw new TypeError(Q.withdraw.invalid)
      return withdraw(callerOf(input, exec), withdrawal)
    },
  })
  /**
   * A Project session's trusted card identity: from its project role setup (never a tool argument), never `p_default`
   * (Default is main's root Project session, whose cards are main cards). A blank/unsafe identity is a wiring error.
   */
  function projectIdentityOf(identity, projectIdArg) {
    const sessionId = typeof identity === 'string' ? identity : identity?.sessionId
    const projectId = typeof identity === 'string' ? projectIdArg : identity?.projectId
    if (!nonBlank(sessionId) || !nonBlank(projectId) || projectId === Q.project.defaultProjectId) throw new TypeError(Q.projectTools.identity)
    return Object.freeze({ sessionId, projectId })
  }
  const projectDefinitions = (identity, projectIdArg) => {
    const trusted = projectIdentityOf(identity, projectIdArg)
    return [fileTool(() => trusted, Q.projectDescription), withdrawTool(() => trusted)]
  }

  /** The live viewer scope Project of a card: a task card follows its task's current project_id; others their binding. */
  function scopeProjectOf(record) {
    if (record.taskId !== undefined) {
      const live = projectOfTaskId(record.taskId)
      if (live !== undefined) return live
    }
    return nonBlank(record.projectId) ? record.projectId : undefined
  }
  /** `record`'s panel item with its `pending` questions as given, or none when there are none (list, openStored). */
  function cardItem(record, pending) {
    const { cardId, askedAt, sessionId, taskId, approval, [Q.invalid.contextField]: context, [QUESTION_IMAGE.field]: kept } = record
    // A rejection DSH gave back is shown as open, so its words can be sent again; an allow of it stays refused (approvalHeld).
    const { shown: _shown, bindingId: _bindingId, ...listed } = approval ?? {}
    const unavailable = approval === undefined || pending.length === 0 || (record.declined === true && record.returnedAnswers?.length > 0) ? undefined : unavailableOf(record)
    const projectId = scopeProjectOf(record)
    const issuer = { sessionId, ...(taskId === undefined ? {} : { taskId }), ...(projectId === undefined ? {} : { projectId }) }
    // Answers DSH did not deliver come back marked; projected feedback can't be skipped.
    const returned = (record.returnedAnswers ?? []).filter(({ id }) => pending.some((question) => question.id === id))
    return pending.length === 0 ? [] : [{
      kind: Q.kind, handle: cardId, cardId, ...issuer, version: versionOf(record), questions: pending, askedAt, state: CARD_STATE.open,
      ...(context === undefined ? {} : { [Q.invalid.contextField]: context }),
      ...(kept === undefined ? {} : { [QUESTION_IMAGE.field]: listedImages(cardId, kept) }),
      // A projected card names its source, so the deck can tag it (a Task Board review reads as Review).
      ...(record.source ? { requiresAnswer: true, source: record.source } : {}),
      ...(approval === undefined ? {} : { approval: { ...listed, ...(unavailable === undefined ? {} : { unavailable }) } }),
      ...(returned.length > 0 ? { returnedAnswers: returned } : {}),
    }]
  }

  return Object.freeze({
    /**
     * The panel's cards, oldest first: every card with a pending question of a current issuer (the manager's, and each
     * task's still bound to it, and each Project session still bound to its Project), each naming its issuer
     * (`sessionId`, `taskId` for a task's, `projectId` for a task's/Project's live scope). Optional `viewer` filters
     * by the Q10 scope (all for main incl. Default, subtree for a Project, none for a task). The owner's view only:
     * never a tool's result, so no caller reads another issuer's questions through it.
     */
    list: (viewer) => {
      const scope = viewerScopeOf(viewer)
      if (scope.kind === Q.viewerScope.none) return Object.freeze([])
      const live = liveCards()
      const bySession = new Map()
      for (const { card } of live) {
        if (!bySession.has(card.sessionId)) bySession.set(card.sessionId, [])
        bySession.get(card.sessionId).push(card)
      }
      const mainId = managerSessionId?.()
      providersOf(mainId, bySession.get(mainId) ?? [])
      for (const [sessionId, cards] of bySession) if (sessionId !== mainId) providersOf(sessionId, cards)
      // A projected question shows as its provider draws it now (its display text, the current roster), never
      // as core persisted it (liveCards).
      const display = new Map(live.map(({ card, shown }) => [card.cardId, shown]))
      const shownOf = (cardId, question) => (display.get(cardId)?.id === question.id ? display.get(cardId) : question)
      return Object.freeze(visibleRecords(live.map(({ card }) => card)).flatMap((record) =>
        cardItem(record, pendingOf(record).map((question) => (record.source ? shownOf(record.cardId, question) : question))))
        .filter((item) => viewerScopeIncludes(scope, item.projectId))
        .sort((a, b) => a.askedAt - b.askedAt))
    },
    /**
     * Every stored own card with an open question as list() would show it, also those it does not list now because
     * their issuer is not current (C01: a task's card before the board's port registers, or while it is away). Only the
     * notices' memory reads it (notices.js), so a card listed again is not announced as new; never shown, never a tool result.
     */
    openStored: () => records().filter(({ source }) => !source).flatMap((record) => cardItem(record, openOf(record))),
    providerChanged() {
      publish()
      // A provider may belong to main or to a Project: their held-answer rounds are asked to finish. Task rounds are
      // deliberately left alone here: a provider change is not a task card send/close.
      const sessions = new Set()
      for (const ref of claims.values()) {
        const issuer = issuerOfSession(ref.sessionId)
        if (issuer !== undefined && issuer.taskId === undefined) sessions.add(ref.sessionId)
      }
      for (const sessionId of sessions) void run(() => finishIfComplete(sessionId))
      // onAnswer itself can publish a provider change. Do not recursively replay a projection
      // in flight; retry only when a previously missing provider actually becomes available.
      const rebound = [...missingProviders].filter((source) => waiting?.()?.questionSource(source))
      if (!rebound.length) return
      for (const source of rebound) missingProviders.delete(source)
      if (outstanding.size) void recover().catch(warnFailed)
      replayAnswers()
    },
    onChange: (fn) => subscribe(listeners, fn),
    /** Main's silent copies of every task round sent so far (C05): only closed rounds'; unchecked stored data. */
    answerCopies: () => [...copied].flatMap(([key, kept]) => (ended.has(key) && Array.isArray(kept) ? kept : [])),
    /** The board's task bindings may have changed (its port came or went): which task cards are listed may differ (C01). */
    bindingsChanged() {
      publish()
      if (upgraded.size > 0) void run(finishUpgraded)
      const over = records().filter((record) => record.undelivered === true && !record.settled && !rejecting.has(requestKey(record.approval)) && isTold(record))
      if (over.length > 0) void run(async () => { for (const { cardId } of over) await withdrawTold(table.get(cardId)) })
    },
    replayAnswers, taskQuestionOpen,
    answer, closeDeck, deck, wakeSources, prepare, recover,
    /**
     * Image n (1-based) of an unsettled listed card (a current issuer's): `{bytes, type}`, or undefined for an
     * unknown card or index, a settled card, or a copy no longer on disk. A card whose answers are
     * queued but not yet delivered is still served: a refused or returned send shows it again.
     */
    async image(cardId, n) {
      const record = typeof cardId === 'string' ? table.get(cardId) : undefined
      const kept = record && !record.settled && !record.source && issuerCurrent(record) ? record[QUESTION_IMAGE.field] : undefined
      const meta = Number.isSafeInteger(n) && n >= 1 ? kept?.[n - 1] : undefined
      if (meta === undefined) return undefined
      const bytes = await images.read(cardId, n)
      return bytes === undefined ? undefined : { bytes, type: meta.type }
    },
    useApproval,
    /** Whether the owner rejected the request an answer call names (high-risk.js). */
    declined: (request, caller) => declined(boundRequest(request, caller)),
    /** C07: the board's withdrawal of a closing task's open questions (withdrawTask), only through `taskCards` (task-cards.js). */
    withdrawTask,
    toolFor: (sessionId) => fileTool(() => ({ sessionId })),
    withdrawToolFor: (sessionId) => withdrawTool(() => ({ sessionId })),
    /**
     * PS1: a Project session's ask_user and ask_user_withdraw, mounted only by its Project role setup. The trusted
     * `{sessionId, projectId}` comes from that setup's identity, never from tool arguments; the issuer is current
     * only while the Project session is still bound to that Project (issuerCurrent), and its rounds answer/close on
     * the Project lane (enqueueForProject). A Project card is never C06 approval proof.
     */
    projectToolDefinitions: (identity, projectId) => projectDefinitions(identity, projectId),
    projectToolFor: (identity, projectId) => projectDefinitions(identity, projectId)[0],
    projectWithdrawToolFor: (identity, projectId) => projectDefinitions(identity, projectId)[1],
    /**
     * A task Session's ask_user and ask_user_withdraw (C01), to be registered only through the bound-task guard
     * (fishballInstance.taskTools.register), which requires the caller's own taskId. The issuer is the calling Agent's
     * session with that task (taskCaller), checked again against the board when the card is written or withdrawn.
     */
    taskToolDefinitions: () => [fileTool(taskCaller, Q.taskDescription), withdrawTool(taskCaller)],
    close() {
      closed = true
      listeners.clear()
      return tail
    },
  })
}
