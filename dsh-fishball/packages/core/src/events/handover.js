/**
 * The live half of every hand-over of a message core puts into the Fishball agent (design §6.4;
 * spike V3-S2 `a499141`): it follows the agent through its public live events and tells the owner
 * what became of each of its messages. Since the wake queue (owner-approved design
 * docs/design/wake-queue, card C) its owners only observe: the one place that decides when
 * Fishball is idle and starts an automatic turn is the queue's driver (wake-queue/driver.js), and
 * nothing here waits for idle or sends. Users: that driver (the composite wake message) and, until
 * their own cards replace it, the question-card replies (asks/questions.js).
 */
import { REASON } from '../../contracts/constants.js'
import { HOST } from './constants.js'

/** `claimVerdict`'s answer for a claim whose members go back to pending (no admission happened). */
const REDELIVER = Symbol('redeliver')

/**
 * What the end of the turn that claimed a message, before admitting it, means (the user's decision
 * 2026-11-14 1.B; S2-Q3 A; for reminders the user's decision 2026-11-18 "如果被停止了就丢掉").
 * Such a claim reached no model (S2 §2.1 item 5).
 * - owner teardown (`aborted` by `disposed`, which is not the user's decision): deliver again;
 * - a user Stop: discard (S2-Q3 A);
 * - an error, a blocked step, a stop by a parent or a hook, or any other end: discard.
 * The verdict is the claim's; the owner applies it per member (`owner.dropped`): the wake driver
 * dismisses only the members claimed with the message, and gives back those a direct step drained
 * into it unless the REASON is its explicit dismissal (wake-queue/driver.js `directDismissals`).
 * @returns {string|symbol} a REASON to discard with, or REDELIVER.
 */
function claimVerdict(end) {
  if (end?.kind === HOST.aborted && end.reason?.kind === HOST.causeDisposed) return REDELIVER
  return end?.kind === HOST.aborted && end.reason?.kind === HOST.causeUser ? REASON.userStopped : REASON.claimTurnEnded
}

/**
 * Follows each agent an owner hands messages to, all through the agent's public live events
 * (dsh-agent, both SDKs), never its log:
 * - `agent/inbox/claimed`: a turn took the message (it is admitted, or its turn ends next);
 * - `agent/inbox/discarded`: removed from the inbox before admission. Any removal but core's own
 *   housekeeping (`removeCopy`) counts as the user's (events B1, 2026-11-14; R-FIX F11), though
 *   DSH's shutdown, archive and queue edits report the same event (docs/reviews/dsh-queue-probe.md);
 * - `session/event`: the admission (`user/message` with the message id), and the end of a turn that
 *   claimed it without admitting it, decided by `claimVerdict`.
 * A message is forgotten here as soon as its outcome is told; the owner keeps its own record.
 * @param {object} owner
 * @param {(messageId: string, agent: object) => boolean} owner.isMine whether the owner handed this message over for `agent`
 * @param {(messageId: string, message: object, agent: object) => void} owner.admitted the session admitted it
 *   (`message`: the admitted `user/message` data, as the session recorded it)
 * @param {(messageId: string, reason: string, agent: object, failed?: boolean) => void} owner.dropped it ended unadmitted
 *   (a REASON; the owner decides what that means for each of the message's members); `failed`: its turn ended in an error,
 *   which drops the message for good, read or not (owner, 2026-11-14, again 2026-12-24)
 * @param {(messageId: string, agent: object) => void} owner.redeliver its claiming turn ended by owner teardown
 * @param {() => boolean} owner.closed whether the owner stopped (then nothing is told)
 * @param {(session: object, agent: object) => unknown} [owner.flush] an optional `session/flush` listener
 * @param {(agent: object, payload: object, next: Function) => Promise<object>} [owner.preStep] an
 *   optional `agent/pre-step` waterfall listener. Not called once the owner stopped.
 */
export function createHandover({ isMine, admitted, dropped, redeliver, closed, flush, preStep }) {
  const watched = new WeakSet()
  // messageId → the agent whose turn claimed it and has not admitted it yet.
  const claimed = new Map()
  // Message ids core itself is removing (housekeeping, see `removeCopy`).
  const removing = new Set()

  function observe(agent, event) {
    const messageId = event.data?.id
    if (event.type === HOST.userMessage && isMine(messageId, agent)) {
      claimed.delete(messageId)
      return admitted(messageId, event.data, agent)
    }
    if (event.type !== HOST.turnEnd) return undefined
    const verdict = claimVerdict(event.data?.reason)
    for (const [claimedId, owner] of [...claimed]) {
      if (owner !== agent) continue
      claimed.delete(claimedId)
      if (verdict === REDELIVER) { redeliver(claimedId, agent); continue }
      dropped(claimedId, verdict, agent, event.data?.reason?.kind === HOST.error)
      // DSH gave the unread message back to the inbox before it logged this end: dropped, it must not be read by a later turn.
      // Not from within the event: the inbox writes to the same session log.
      queueMicrotask(() => { if (!closed()) removeCopy(agent, claimedId) })
    }
    return undefined
  }

  function watch(agent) {
    if (watched.has(agent)) return
    watched.add(agent)
    const mine = (payload) => !closed() && payload.agent === agent && isMine(payload.message?.id, agent)
    agent.ctx.on(HOST.inboxClaimed, (payload) => { if (mine(payload)) claimed.set(payload.message.id, agent) })
    agent.ctx.on(HOST.inboxDiscarded, (payload) => {
      if (!mine(payload) || removing.has(payload.message.id)) return
      claimed.delete(payload.message.id)
      dropped(payload.message.id, REASON.userStopped, agent)
    })
    agent.ctx.on(HOST.sessionEvent, (session, event) => { if (!closed() && session === agent.session) observe(agent, event) })
    if (flush !== undefined) agent.ctx.on(HOST.sessionFlush, (session) => (session === agent.session ? flush(session, agent) : undefined))
    if (preStep !== undefined) {
      agent.ctx.on(HOST.preStep, (payload, next) => (closed() || (payload?.agent !== undefined && payload.agent !== agent) ? next() : preStep(agent, payload, next)))
    }
  }

  /**
   * Removes a pending copy of `messageId` as core's own housekeeping (a stale copy an earlier
   * process left), never told as the user's discard. Returns whether one was pending.
   */
  function removeCopy(agent, messageId) {
    removing.add(messageId)
    try { return agent.inbox.remove(messageId) } finally { removing.delete(messageId) }
  }

  return Object.freeze({
    watch,
    removeCopy,
    /**
     * A message the owner put into one of `agent`'s steps or turns itself, with no inbox claim:
     * from now on it is decided as a claim is, by its admission or its turn's end.
     */
    claim: (agent, messageId) => { claimed.set(messageId, agent) },
    /** Forget a message's claim (the owner settled it another way). */
    forget: (messageId) => { claimed.delete(messageId) },
  })
}
