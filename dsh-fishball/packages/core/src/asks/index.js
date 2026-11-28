/**
 * fishball-core's ask cards, server half (task F-ASKCARD; K3 `contracts/ask-card.d.ts`, `ui.d.ts`
 * `asks`; R-FB-11, R-UI-12, R-CON-05, R-CON-06, R-CON-08; PLAT-UC-07; Q3 = A).
 *
 * A permission request (a `permission` offer; the user, 2026-11-17, after `ask_agent` was removed)
 * is Fishball's to answer. On an opted-in connector's handoff notice, core files the card. If its
 * deciding turn ended without an answer, core asks the connector to escalate the still-live offer.
 * The user answers Allow or Reject, with an optional reason, in Fishball's own conversation.
 * Core commits that answer as Fishball's `approval_answer` on the card's `offerId`.
 *
 * - `createAsks({targets, table, logger})`: takes each target's polls (`take`; every offer of `ASKS.eventTypes`,
 *   `settlement` and `retirement`; a page is read whoever the event was dispatched to, so an interceptor or Fishball
 *   taking it changes nothing here), and returns `service` (the K3 `fishballInstance.ui.asks`),
 *   `toolFor(source, name)` (one target's filing tool, raw DSH definition; core's target collection
 *   registers it in the manager's scope), `reconcile(source)` (below), `answered(source, args)`
 *   (Fishball's own accepted `approval_answer`), `voidWhere` and `close()`.
 *   `take(page, source)` resolves once the page's cards are stored, with the ids of the page's events whose card could not be stored
 *   (R-FIX F12: the caller must not let those be acked, or the offer is gone for good).
 * - `openAskCards(ctx, storageDomain)`: the durable table.
 * - `registerAskRoutes(ctx, options)`: the owner-only routes the browser half reads (routes.js).
 *
 * Startup reconciliation (Fishball's decision, 2026-11-16): `reconcile()` deletes every unfiled ask
 * whose call ended, so asks whose call died with a connector restart (which retires nothing) do not
 * stay recorded forever. F-WIRE calls it once per start, at the link's first `connected` status. An
 * ask's call is live while the connector lists it: `approval_answer` authorises an ask by the same
 * `liveOffers` port that `approvals_list` reads (dsh-connector src/mcp/tools/offers.js), so a session's
 * list omitting the ask, or `unknown-session`, means the call ended. Any other answer keeps the ask.
 *
 * First commit wins (R-CON-06): answers to one card run one after another, and only an open card
 * sends; so of two answers the second sees the first's outcome. The connector settles an ask once
 * whatever core does, so a lost race there answers `already-settled` / `expired`, and the card
 * closes. No timer (R-CON-05): a card waits until it is answered here or closed by an event.
 *
 * MULTI-1 (PLAN-MULTI §5; MULTI-0 `ask-card.d.ts`, `ui.d.ts`): one store and one service for every
 * target. Each target's pipeline hands its pages here with its trusted `source` (`take(result,
 * source)`); a card carries that source and its opaque `handle`, and `answer(handle, …)` commits
 * through the handle's own target only (`targets.callTool(source, …)`), never by a raw `approvalId`.
 * Each target has its own filing tool (`toolFor(source, name)`), which finds offers of that target
 * epoch only; its model-facing name is the caller's (the namespaced `ask_user`, PLAN-MULTI §4.4).
 * Removing a target or retiring its epoch voids its open cards (`voidWhere`), sending nothing.
 */
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { APPROVAL, LINK, MCP, TARGETS } from '../../contracts/constants.js'
import { tupleOfHandle } from '../targets/keys.js'
import { emitIsolated, subscribe } from '../link/listeners.js'
import { codeOf } from '../events/diagnostics.js'
import { renderJson } from '../tool-output.js'
import { ASKS, ASK_CODE, ASK_LOG, ASK_MISUSE, ASK_TOOL_DEFINITION, ASK_TEXT, CARD_STATE, MANAGED_CARD } from './constants.js'
import { answersOf, isRecord } from './question-shape.js'
import { cardKeyOf, cardOf, createCardStore, isManaged, pendingQuestionsOf, recordOf } from './store.js'

const isHandoff = (event) => event?.type === MCP.eventTypes.notice && event.payload?.code === ASKS.permissionEscalated

// Core's own copy of the connector's MCP surface (K3a; F-OWN-SCHEMA), under the names this module reads.
const REFUSAL = MCP.refusal
const TOOL = MCP.tools
const EVENT_TYPE = MCP.eventTypes

export { openAskCards } from './store.js'
export { registerAskRoutes } from './routes.js'
export { ASKS, ASK_TOOL, CARD_STATE, MANAGED_CARD } from './constants.js'

const refusal = (code) => Object.freeze({ ok: false, code })
const OK = Object.freeze({ ok: true })
const NO_FAILURES = Object.freeze([])

/** `{choice, text?}` with a Q3 = A choice and an optional string reason; else undefined. */
function answerOf(answer) {
  if (answer === null || typeof answer !== 'object' || !ASKS.choices.includes(answer.choice)) return undefined
  if (answer.text !== undefined && typeof answer.text !== 'string') return undefined
  return answer
}

/**
 * A managed row's answer (MANAGED_CARD): `{answers}` for a question's rows (question-shape.js
 * items), or `{approve, feedback?}` for a plan review; else undefined. Checked against the card's
 * questions only once the card is known.
 */
const PART = MANAGED_CARD.answerArguments
function managedAnswerOf(answer) {
  if (!isRecord(answer)) return undefined
  const { [PART.answers]: answers, [PART.approve]: approve, [PART.feedback]: feedback } = answer
  if (Array.isArray(answers) && approve === undefined && feedback === undefined) return { [PART.answers]: answers }
  if (typeof approve !== 'boolean' || answers !== undefined) return undefined
  if (feedback !== undefined && (typeof feedback !== 'string' || approve)) return undefined
  return answer
}

/**
 * The K1 `question_answer` answer part of a plan review: the connector composes the batch. Keep
 * planning sends trimmed feedback only when there is some, because it refuses a blank one.
 */
function planAnswerOf({ [PART.approve]: approve, [PART.feedback]: feedback }) {
  const text = feedback?.trim() ?? ''
  return approve || text === '' ? { [PART.approve]: approve } : { [PART.approve]: approve, [PART.feedback]: text }
}

/** The K1 `approval_answer` answer for the user's choice (the mapping the user chose, constants.js). */
function approvalAnswerOf({ choice, text }) {
  const reason = text?.trim() ?? ''
  return { decision: choice, risk: ASKS.riskOf[choice], reason: reason === '' ? ASKS.defaultReason : reason }
}

/**
 * Serial chains keyed by id: `run(key, task)` starts `task` after every earlier task of `key`. The
 * same rule as the connector's answer queue (dsh-connector src/mcp/tools/offers.js `serial`),
 * copied because the two sides share no package (requirements 1.39).
 */
function keyedSerial() {
  const tails = new Map()
  return (key, task) => {
    const run = (tails.get(key) ?? Promise.resolve()).then(task)
    const tail = run.then(() => undefined, () => undefined)
    tails.set(key, tail)
    void tail.then(() => { if (tails.get(key) === tail) tails.delete(key) })
    return run
  }
}

/**
 * @param {object} options
 * @param {{callTool(source: object, name: string, args: object): Promise<object>, live(source: object): boolean}} options.targets
 *   the targets' links: a call through the link of `source`'s target epoch (`disconnected` when it
 *   is not current), and whether that epoch is current
 * @param {object} options.table the card KvTable, from `openAskCards`
 * @param {{warn: Function}} [options.logger] the background log
 * @param {<T>(task: () => Promise<T>, sources: object[]) => Promise<T>} [options.batch] runs a polled
 *   page's intake and a turn end's handoffs as one arrival batch of their target epochs (`sources`),
 *   so their new rows get one Fishball notice (notices.js)
 */
export function createAsks({ targets, table, logger, batch = (task) => task() }) {
  if (typeof targets?.callTool !== 'function' || typeof targets?.live !== 'function') throw new TypeError(ASK_MISUSE.targets)
  const listeners = new Set()
  const list = () => Object.freeze(store.cards().map(cardOf))
  const store = createCardStore(table, () => emitIsolated(listeners, list()))
  const serial = keyedSerial()
  const pendingHandoffs = new Map()
  const failedIntake = new Map()
  const epochKey = ({ targetId, endpointEpoch }) => JSON.stringify([targetId, endpointEpoch])
  let intake = Promise.resolve()
  let closed = false

  /** Apply a card-able offer or one of its lifecycle events. */
  async function takeOne(event, source) {
    if (isHandoff(event)) {
      const record = store.byOffer(source, event.correlationId)
      if (record?.autoEscalatePermissions === true && record.state === CARD_STATE.open && targets.live(source)) {
        // Its panel row is announced with every other new row (notices.js).
        await store.file(record.key, record.offerId, true)
      }
    } else if (ASKS.eventTypes.includes(event?.type)) {
      const record = recordOf(event, source)
      if (record === undefined) { logger?.warn(ASK_LOG.malformed, String(event.eventId)); return }
      await store.add(record)
    } else if (event?.type === EVENT_TYPE.settlement) {
      if (typeof event.payload?.approvalId === 'string') await store.close(cardKeyOf(source, event.payload.approvalId))
    } else if (event?.type === EVENT_TYPE.retirement) {
      const key = store.keyOfEvent(source, event.payload?.retiredEventId)
      if (key !== undefined) await store.close(key)
    }
  }

  // Pages are taken in order. Ordinary events in the same page are applied in commit order, before
  // handoff notices, so we don't show a new card for a request already settled in that page. Returns the page's
  // promise, so a caller that owns the poll pipeline (core's main row) can store the cards before it
  // lets the same events be acked (F-WIRE: "store the card before the ack"); the link ignores it.
  // The promise resolves to the ids of the events whose write failed: those stay unacked at the
  // caller, so the connector offers them again and the write is retried at the next poll.
  /** One polled page of the target epoch `source` (see above); resolves to the ids of the events not stored. */
  function take(result, source) {
    if (closed || result?.ok !== true || !Array.isArray(result.events)) return intake.then(() => NO_FAILURES)
    const events = [...result.events]
    // Each event's failure is its own: a later settlement in the same page must still close its
    // card, because an acked page is never polled again.
    const page = intake.then(() => batch(async () => {
      const failed = []
      const epoch = epochKey(source)
      const blocked = failedIntake.get(epoch) ?? new Set()
      // Apply closures first. A lifecycle write failure leaves a dependent handoff unacked too.
      for (const event of [...events.filter((event) => !isHandoff(event)), ...events.filter(isHandoff)]) {
        if (closed) break
        if (isHandoff(event) && blocked.size > 0) { failed.push(event.eventId); continue }
        try {
          await takeOne(event, source)
          blocked.delete(event?.eventId)
        } catch (error) {
          logger?.warn(ASK_LOG.writeFailed, codeOf(error))
          failed.push(event?.eventId)
          if (!isHandoff(event)) blocked.add(event?.eventId)
        }
      }
      if (blocked.size === 0) failedIntake.delete(epoch)
      else failedIntake.set(epoch, blocked)
      return Object.freeze(failed)
    }, [source]))
    intake = page.then(() => undefined)
    return page
  }

  /**
   * A card write after the connector answered. Its failure is only logged: the connector's answer
   * stands whatever the table says, so `answer` still reports it (K3 `Promise<UiResult>` never
   * rejects), and the ask's settlement event moves the card at the next poll.
   */
  async function recorded(write) {
    try { await write() } catch (error) { logger?.warn(ASK_LOG.writeFailed, codeOf(error)) }
  }

  /** One answer tool's call for a card (`approval_answer` or `question_answer`), and the connector's answer applied to it. */
  async function commit(record, toolName, args) {
    let result
    try {
      result = await targets.callTool(record.source, toolName, { sessionId: record.sessionId, offerId: record.offerId, ...args })
    } catch (error) {
      // Sent, outcome unknown: the card stays open, and the ask's settlement closes it if it landed.
      logger?.warn(ASK_LOG.commitFailed, record.approvalId, codeOf(error))
      return refusal(REFUSAL.operationFailed)
    }
    // Both moves name the answered offer, so a newer offer that replaced it meanwhile stays as it is.
    if (result?.ok === true) { await recorded(() => store.answered(record.key, record.offerId)); return OK }
    const code = typeof result?.code === 'string' ? result.code : REFUSAL.operationFailed
    if (ASKS.closingCodes.includes(code)) await recorded(() => store.closeOffer(record.key, record.offerId))
    // `disconnected` (never sent) and the connector's own refusals leave the ask waiting there,
    // so the card stays open for another answer.
    else if (code !== LINK.disconnected) logger?.warn(ASK_LOG.commitFailed, record.approvalId, code)
    return refusal(code)
  }

  const commitPermission = (record, answer) => {
    // A choice the card does not offer (Allow on incomplete arguments) is refused before sending.
    if (!record.choices.includes(answer.choice)) return refusal(REFUSAL.invalidArguments)
    return commit(record, TOOL.approvalAnswer, { approvalId: record.approvalId, answer: approvalAnswerOf(answer) })
  }

  /**
   * A managed row's answer. A plan review is one row and sends at once. A question call's rows are
   * collected on the card (the user, 2026-11-28: collect, then send once), because the connector
   * takes one batch covering every question of the call; the last row sends the whole batch in
   * question order. A send that never went or may have gone keeps the earlier rows' answers and
   * leaves the last row open; any other refusal (`MANAGED_CARD.keepsCollected`) brings every row
   * back, since one of the earlier answers may be what the connector refused.
   */
  async function commitManaged(record, answer) {
    const questionId = { [PART.questionId]: record.approvalId }
    if (record.kind === MANAGED_CARD.kindOf[EVENT_TYPE.planReview]) {
      return answer[PART.approve] === undefined ? refusal(REFUSAL.invalidArguments) : commit(record, TOOL.questionAnswer, { ...questionId, ...planAnswerOf(answer) })
    }
    const items = answer[PART.answers]
    if (items === undefined) return refusal(REFUSAL.invalidArguments)
    const collected = record.collected ?? []
    if (items.some((item) => collected.some(({ id }) => id === item?.id))) return refusal(REFUSAL.alreadySettled)
    const checked = answersOf(pendingQuestionsOf(record), items)
    if (checked === undefined) return refusal(REFUSAL.invalidArguments)
    const next = [...collected, ...checked]
    if (next.length < record.questions.length) {
      const moved = await store.collect(record.key, record.offerId, next)
      return moved === undefined ? refusal(REFUSAL.expired) : OK
    }
    const answers = record.questions.map(({ id }) => next.find((item) => item.id === id))
    const result = await commit(record, TOOL.questionAnswer, { ...questionId, [PART.answers]: answers })
    if (result.ok !== true && collected.length > 0 && !MANAGED_CARD.keepsCollected.includes(result.code)) {
      await recorded(() => store.collect(record.key, record.offerId, []))
    }
    return result
  }

  const service = Object.freeze({
    list,
    onChange: (fn) => subscribe(listeners, fn),
    /**
     * Commits the user's answer once, through the card's own target (MULTI-0: by its `handle`).
     * Argument checks come first and send nothing; a handle that names no card of core's answers
     * `unknown-target`; then a card that is not filed, closed or voided answers `expired`, and an
     * answered one `already-settled` (the K1 refusals a second answer gets at the connector).
     * A permission card takes `{choice, text?}`; a managed question or plan review the answer of
     * `managedAnswerOf`. An answer of the other card kind's shape is refused `invalid-arguments`.
     */
    answer(handle, answer) {
      const permission = answerOf(answer)
      const managed = managedAnswerOf(answer)
      if (typeof handle !== 'string' || (permission === undefined && managed === undefined)) return Promise.resolve(refusal(REFUSAL.invalidArguments))
      const tuple = tupleOfHandle(handle)
      // Only a card's own kind of handle names a card (an event or session handle never does).
      const key = tuple?.kind === TARGETS.key.kind.approval ? cardKeyOf(tuple, tuple.remoteId) : undefined
      if (key === undefined || store.get(key) === undefined) return Promise.resolve(refusal(SEAM_TARGETS.refusal.unknownTarget))
      return serial(key, async () => {
        const record = store.get(key)
        if (record?.filed !== true || record.state === CARD_STATE.closed || record.state === CARD_STATE.voided) return refusal(REFUSAL.expired)
        if (record.state === CARD_STATE.answered) return refusal(REFUSAL.alreadySettled)
        const checked = isManaged(record) ? managed : permission
        if (checked === undefined) return refusal(REFUSAL.invalidArguments)
        return (isManaged(record) ? commitManaged : commitPermission)(record, checked)
      })
    },
  })

  /**
   * The startup reconciliation of one target epoch (see the header). Its candidates are that epoch's
   * unfiled asks recorded when it begins, after the pages already polled are taken; an ask that
   * arrives meanwhile is not one.
   * @returns {Promise<{deleted: number, kept: number}>}
   */
  async function reconcile(source) {
    await intake
    const bySession = Map.groupBy(store.unfiled(source), (record) => record.sessionId)
    let deleted = 0
    for (const [sessionId, records] of bySession) {
      const ended = await endedOf(source, sessionId, records)
      // On the intake chain, where offers are added: an unfiled record is deleted only there, so
      // the delete can never remove a newer offer that replaced it (store.js header).
      const drops = intake.then(async () => { for (const record of ended) await store.dropUnfiled(record.key, record.offerId) })
      // A failed delete fails this reconciliation, as before, but never the chain later pages wait on.
      intake = drops.catch(() => {})
      await drops
      deleted += ended.length
    }
    const kept = [...bySession.values()].reduce((sum, records) => sum + records.length, 0) - deleted
    logger?.info?.(ASK_LOG.reconciled, deleted, kept)
    return { deleted, kept }
  }

  /** The records of one session whose call ended, by its `approvals_list` answer; none when unsure. */
  async function endedOf(source, sessionId, records) {
    let result
    try { result = await targets.callTool(source, TOOL.approvalsList, { sessionId }) } catch (error) {
      logger?.warn(ASK_LOG.reconcileFailed, codeOf(error))
      return []
    }
    if (result?.ok === true && Array.isArray(result.approvals)) {
      const live = new Set(result.approvals.map((descriptor) => descriptor?.approvalId))
      return records.filter((record) => !live.has(record.approvalId))
    }
    return ASKS.endedCodes.includes(result?.code) ? records : []
  }

  /** `ask_user({offer_id})` of target epoch `source`: files that offer as a card (idempotent while open). */
  async function fileCard(source, args) {
    const offerId = args?.[ASKS.offerArgument]
    if (typeof offerId !== 'string' || offerId === '') return refusal(REFUSAL.invalidArguments)
    // A tool kept by a model after its target went: nothing of another target is ever filed.
    if (!targets.live(source)) return refusal(SEAM_TARGETS.refusal.unknownTarget)
    // After the ask events already polled are taken, so a card filed right after its event is found.
    await intake
    const record = store.byOffer(source, offerId)
    // A managed question is handed to the user through `question_answer` toUser, never filed here,
    // or its row would show without the connector knowing the user was asked.
    if (record === undefined || isManaged(record)) return refusal(store.wasClosed(source, offerId) ? REFUSAL.expired : ASK_CODE.unknownOffer)
    if (record.state !== CARD_STATE.open) return refusal(REFUSAL.expired)
    await store.file(record.key, offerId)
    const filed = store.get(record.key)
    // A newer offer that replaced this one meanwhile is not filed by it: this offer has expired.
    return filed?.offerId === offerId && filed.filed === true && filed.state === CARD_STATE.open ? { ok: true, card: cardOf(filed) } : refusal(REFUSAL.expired)
  }

  /**
   * The filing tool of one target epoch, in the raw form `tools.register` takes, under the
   * model-facing `name` the caller gives it (the namespaced `ask_user`) and the caller's
   * `description` (its own, with the target's name framed as data).
   */
  const toolFor = (source, name, description = ASK_TEXT.description) => Object.freeze({
    name,
    description,
    parameters: ASK_TOOL_DEFINITION.parameters,
    output: {
      schema: ASK_TOOL_DEFINITION.schema,
      render: renderJson,
    },
    execute: async (args) => {
      try { return await fileCard(source, args) } catch (error) {
        logger?.warn(ASK_LOG.writeFailed, codeOf(error))
        return refusal(REFUSAL.operationFailed)
      }
    },
  })

  /**
   * The handoff call of an undecided record: a permission's `escalate` (the connector's correlated
   * notice then files the card), or a managed question's `toUser`, which sends no notice, so its
   * acceptance files the row here (MANAGED_CARD). Either row is announced by notices.js.
   */
  async function handOff(record) {
    if (!isManaged(record)) {
      return targets.callTool(record.source, TOOL.approvalAnswer, {
        sessionId: record.sessionId, approvalId: record.approvalId, offerId: record.offerId,
        answer: { decision: APPROVAL.decision.escalate },
      })
    }
    const result = await targets.callTool(record.source, TOOL.questionAnswer, {
      sessionId: record.sessionId, offerId: record.offerId, [PART.questionId]: record.approvalId, [PART.toUser]: true,
    })
    // The connector refuses a second toUser `expired`. Fishball's own toUser may have landed while
    // its result was lost (an aborted turn), so a question its list still shows is filed all the same.
    if (result?.ok === true || (result?.code === REFUSAL.expired && await stillListed(record))) await store.file(record.key, record.offerId, true)
    return result
  }

  /** Whether the connector still lists the record's offer as live (`approvals_list`); false when unsure. */
  async function stillListed(record) {
    const listed = await targets.callTool(record.source, TOOL.approvalsList, { sessionId: record.sessionId }).catch(() => undefined)
    return listed?.ok === true && Array.isArray(listed.approvals) && listed.approvals.some((descriptor) => descriptor?.offerId === record.offerId)
  }

  /**
   * Hand undecided offers admitted to the ending manager turn back to the user: opted-in
   * permissions, and every managed question and plan review (the user, 2026-11-28: as permissions).
   */
  async function escalatePending(refs) {
    // The batch starts once earlier pages are taken, so it holds the handoffs only, not the intake queue.
    await intake
    return batch(() => handOffAll(refs), refs.map(({ source }) => source))
  }

  async function handOffAll(refs) {
    await intake
    for (const { source, eventId } of refs) {
      if (closed || !targets.live(source)) continue
      const key = store.keyOfEvent(source, eventId)
      if (key === undefined) continue
      await serial(key, async () => {
        const record = store.get(key)
        pendingHandoffs.delete(key)
        if (closed || record?.eventId !== eventId || !(record.autoEscalatePermissions || isManaged(record))
          || record.state !== CARD_STATE.open || record.automaticallyFiled) return
        // Only the connector can say it is still live.
        try {
          const result = await handOff(record)
          if (result?.code === LINK.disconnected) pendingHandoffs.set(key, { source, eventId })
        } catch (error) {
          pendingHandoffs.set(key, { source, eventId })
          logger?.warn(ASK_LOG.handoffFailed, codeOf(error))
        }
      })
    }
  }

  function retryHandoffs(source) {
    const epoch = epochKey(source)
    return escalatePending([...pendingHandoffs.values()].filter((ref) => epochKey(ref.source) === epoch))
  }

  /** Runs `task(key, offerId)` on the intake chain for a card-able request of `source`; nothing for malformed ids. */
  function onIntake(source, approvalId, offerId, task) {
    if (typeof approvalId !== 'string' || typeof offerId !== 'string') return intake
    const run = intake.then(() => task(cardKeyOf(source, approvalId), offerId))
    intake = run.catch((error) => logger?.warn(ASK_LOG.writeFailed, codeOf(error)))
    return intake
  }

  /**
   * Final manager answers don't emit a settlement. Retire their pending or automatically filed
   * card. `args` are `approval_answer`'s, or `question_answer`'s (`questionId` is the request's approvalId).
   */
  function answered(source, args) {
    const approvalId = args?.[ASKS.answerArguments.approvalId] ?? args?.[PART.questionId]
    return onIntake(source, approvalId, args?.[ASKS.answerArguments.offerId], (key, offerId) => {
      const record = store.get(key)
      return record?.autoEscalatePermissions === true || isManaged(record) ? store.closeOffer(key, offerId) : store.dropUnfiled(key, offerId)
    })
  }

  /** Fishball's own accepted `question_answer` with `toUser`: its question or plan review becomes a row (MANAGED_CARD). */
  function handedToUser(source, args) {
    return onIntake(source, args?.[PART.questionId], args?.[PART.offerId],
      (key, offerId) => (isManaged(store.get(key)) ? store.file(key, offerId, true) : undefined))
  }

  /**
   * Voids the open cards of every target epoch `retired(source)` names (MULTI-1, Q07), after the
   * pages already polled are taken and on the intake chain, so a page of that epoch still in flight
   * cannot re-open one. Sends nothing remote.
   */
  function voidWhere(retired) {
    for (const [key, ref] of pendingHandoffs) if (retired(ref.source)) pendingHandoffs.delete(key)
    const run = intake.then(() => store.voidWhere(retired))
    intake = run.catch(() => {})
    return run
  }

  return Object.freeze({
    service,
    take,
    toolFor,
    reconcile,
    answered,
    handedToUser,
    escalatePending,
    retryHandoffs,
    voidWhere,
    /** Resolves once every page taken so far is stored. */
    drained: () => intake,
    /** Stops taking pages; cards and the table stay as they are (the table is the caller's). */
    close() {
      closed = true
      listeners.clear()
    },
  })
}
