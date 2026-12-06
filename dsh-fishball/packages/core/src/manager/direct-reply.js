/** Manager transcript selection and its log-owned rollout boundary. Neither appends chat text. */
import { appendPluginRecord, isAppendSurfaceEvent, pluginRecordOf } from '@deepseek-ai/dsh-session'
import { MESSAGE } from '../../contracts/constants.js'
import { HOST } from '../events/constants.js'
import { isMailNoticeMessage } from './mail-wake.js'
import { MESSAGE_TOOL } from './message-tools.js'
import { isPendingRequestReplyNotice } from './pending-requests.js'
import { REMINDER_OCCURRENCE } from './reminder-tools.js'

const DIRECT = Object.freeze({
  version: 1,
  cutover: 'plugin:fishball/direct-reply-cutover',
  reply: 'plugin:fishball/direct-reply',
  stepStart: 'step/start', stepEnd: 'step/end', assistant: 'assistant/message', attempt: 'assistant/attempt',
  text: 'text', tool: 'tool-call', completed: 'completed', retry: 'retry',
  sessions: 'sessions',
  invalidLog: 'Fishball direct replies require a compatible session log and a quiescent restart.',
  flushFailed: 'Fishball could not checkpoint its direct reply boundary.',
  replyFailed: 'Fishball could not checkpoint a selected reply (%s)',
})

const ownerMessage = (message) => message?.source?.kind === HOST.userSource && message.source.principal === undefined
  && Array.isArray(message.content) && message.content.length > 0

// rc.3 records a native owner Retry/Continue as empty content with an rpcId and absent principal.
// Provider retry is an assistant/attempt event, not an append-surface user message.
function ownerRetry(message) {
  const source = message?.source
  return source?.kind === DIRECT.retry && source.principal === undefined
    && typeof source.rpcId === 'string' && source.rpcId.length > 0 && message.content?.length === 0
}

function eligible(message) {
  const source = message?.source
  return ownerMessage(message) || ownerRetry(message) || source?.kind === MESSAGE.sourceKind
    || REMINDER_OCCURRENCE.matches(message) || isMailNoticeMessage(message)
    // The reminder payload stays hidden, but Fishball can report its handling of the request.
    || isPendingRequestReplyNotice(message)
}

function hasReply(event) {
  const { message, interrupted } = event.data
  return isAppendSurfaceEvent(event) && interrupted !== true && Array.isArray(message?.content)
    && !message.content.some((block) => block.type === DIRECT.tool)
    && message.content.some((block) => block.type === DIRECT.text && typeof block.text === 'string' && block.text.trim() !== '')
}

/** A nested dispatch is enclosed by its parent run_code and has no turn field of its own. */
function deliveredMessage(event, turn) {
  const { type, data } = event
  const text = data?.meta?.[MESSAGE_TOOL.meta]
  if (typeof text !== 'string' || text.trim() === '') return false
  return (type === MESSAGE_TOOL.event.native && isAppendSurfaceEvent(event) && data.turn === turn && data.message?.isError !== true)
    || (type === MESSAGE_TOOL.event.program && data.name === MESSAGE_TOOL.send && data.isError === false)
}

/** The same reducer gates live selection, cold reconciliation and welcome completion. */
function turnReducer() {
  let current
  let lastTurn = 0
  let hasOwner = false
  return {
    get current() { return current },
    get lastTurn() { return lastTurn },
    get hasOwner() { return hasOwner },
    observe(event) {
      const data = event.data
      if (event.type === HOST.turnStart) {
        lastTurn = data.turn
        current = { turn: data.turn, startSeq: event.seq, eligible: false, owner: false, retry: false, sent: false }
        return
      }
      if (event.type === HOST.userMessage && isAppendSurfaceEvent(event)) {
        const owner = ownerMessage(data)
        hasOwner ||= owner
        if (current) {
          current.owner ||= owner
          current.retry ||= ownerRetry(data)
          current.eligible ||= eligible(data)
        }
        return
      }
      if (!current) return
      current.sent ||= deliveredMessage(event, current.turn)
      if (data?.turn !== current.turn) return
      switch (event.type) {
        case DIRECT.stepStart:
          // No backward search: starting a later step invalidates every earlier candidate.
          current.step = { number: data.step, ended: false, reply: undefined }
          break
        case DIRECT.assistant:
        case DIRECT.attempt:
          if (current.step?.number === data.step && !current.step.ended) {
            current.step.reply = event.type === DIRECT.assistant && hasReply(event) ? event : undefined
          }
          break
        case DIRECT.stepEnd:
          if (current.step?.number === data.step) current.step.ended = true
          break
        case HOST.turnEnd: {
          const closed = current
          current = undefined
          const assistantSeq = closed.step?.ended ? closed.step.reply?.seq : undefined
          if (data.reason?.kind !== DIRECT.completed) break
          if (closed.sent || (closed.eligible && assistantSeq !== undefined)) {
            return { turn: closed.turn, startSeq: closed.startSeq, assistantSeq: closed.sent ? undefined : assistantSeq,
              owner: closed.owner, retry: closed.retry }
          }
          break
        }
      }
    },
  }
}

// The reply rules have one source: history trim's projection and successor builders read them here
// (docs/design/history-trim/ARCHITECTURE.md §3) instead of restating them.
export { DIRECT, deliveredMessage, hasReply, ownerMessage, turnReducer }

/**
 * Run from factory setup / serial agent-created, not from first activation of an ambient live Agent.
 * Both hooks are inside native maintenance, before queued work can enter; restore already repaired
 * an open tail as interrupted. Missing metadata never labels an existing history as direct.
 */
export async function installDirectReplies(agentCtx, live, logger, { existingOnly = false } = {}) {
  const { session } = live
  const reducer = turnReducer()
  const candidates = new Map()
  let cutover
  let introduced = false
  let acceptedOwnerTurn

  const isDirect = (startSeq) => cutover !== undefined && startSeq > cutover.afterSeq
  const completesWelcome = (reply) => reply.owner || (reply.retry && reducer.hasOwner)
  const markReply = ({ turn, assistantSeq }) => appendPluginRecord(session, DIRECT.reply, { turn, assistantSeq })
  async function flush() {
    if (await agentCtx.get(DIRECT.sessions).flush(session) !== true) throw new Error(DIRECT.flushFailed)
  }

  for (const event of session.snapshotEvents()) {
    const reply = reducer.observe(event)
    if (existingOnly && event.type === HOST.turnStart && event.seq >= session.firstLiveSeq) throw new Error(DIRECT.invalidLog)
    if (reply && isDirect(reply.startSeq)) {
      if (reply.assistantSeq === undefined) introduced ||= completesWelcome(reply)
      else candidates.set(reply.turn, { ...reply, introduced: completesWelcome(reply) })
    }
    if (event.type === DIRECT.cutover) {
      const data = pluginRecordOf(event)?.data
      if (cutover || reducer.current || data?.version !== DIRECT.version || data.sessionId !== live.id
        || (existingOnly && event.seq >= session.firstLiveSeq)
        || data.afterSeq !== event.seq || data.lastLegacyTurn !== reducer.lastTurn) throw new Error(DIRECT.invalidLog)
      cutover = Object.freeze(data)
      introduced = reducer.hasOwner
    } else if (event.type === DIRECT.reply) {
      const data = pluginRecordOf(event)?.data
      const selected = candidates.get(data?.turn)
      if (!selected || selected.assistantSeq !== data.assistantSeq) throw new Error(DIRECT.invalidLog)
      candidates.delete(data.turn)
      introduced ||= selected.introduced
    }
  }
  if (reducer.current || (existingOnly && !cutover)) throw new Error(DIRECT.invalidLog)
  if (!cutover) {
    cutover = Object.freeze({ version: DIRECT.version, sessionId: live.id, afterSeq: session.seq, lastLegacyTurn: reducer.lastTurn })
    appendPluginRecord(session, DIRECT.cutover, cutover)
    introduced = reducer.hasOwner
  }
  // A crash can persist turn/end before the marker. Reconcile only proven direct completed turns;
  // the restored reducer does not select a crash-repaired or partially written assistant step.
  for (const reply of candidates.values()) {
    markReply(reply)
    introduced ||= reply.introduced
  }
  await flush()

  agentCtx.on(HOST.sessionEvent, (subject, event) => {
    if (subject !== session) return
    const reply = reducer.observe(event)
    if (event.type === HOST.turnEnd) acceptedOwnerTurn = undefined
    if (!reply || !isDirect(reply.startSeq)) return
    if (reply.assistantSeq === undefined) {
      // The send is already in the journal, so it can complete the welcome without a final marker.
      introduced ||= completesWelcome(reply)
      return
    }
    // rc.3 rejects reentrant append during publication. Schedule ahead of subsequent step
    // preparation; identify the closed turn explicitly even if another turn/start arrives first.
    queueMicrotask(async () => {
      try {
        markReply(reply)
        introduced ||= completesWelcome(reply)
        await flush()
      } catch (error) {
        logger?.warn(DIRECT.replyFailed, String(error?.code ?? error?.name ?? typeof error))
      }
    })
  })

  agentCtx.on(HOST.preStep, async ({ agent, turn }, next) => {
    const decision = await next()
    if (agent === live && decision.kind === HOST.enter && !introduced && isDirect(reducer.current?.startSeq)
      && decision.messages.some((message) => ownerMessage(message) || (reducer.hasOwner && ownerRetry(message)))) {
      // Only the accepted step batch, never inbox/queue submission. DSH refreshes runtime context
      // from this decision immediately before appending that batch and issuing its model request.
      acceptedOwnerTurn = turn
    }
    return decision
  })

  return Object.freeze({ cutover, welcome: () => !introduced && reducer.current !== undefined && acceptedOwnerTurn === reducer.current.turn })
}
