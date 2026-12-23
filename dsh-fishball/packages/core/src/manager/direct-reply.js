/** Manager transcript selection and its log-owned rollout boundary. Neither appends chat text. */
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { decodeWakeSource, isWorkItem, WAKE_ORIGIN as O, WAKE_SOURCE } from 'fishball-shared/wake-source'
import { HOST } from '../events/constants.js'
import { MESSAGE_TOOL } from './message-tools.js'
import { isLegacyScheduleItem } from './legacy-schedule.js'
import { isOwnerSource, isProjectMessageSource } from './owner-source.js'
import { isPendingRequestReplyNotice } from './pending-requests.js'

const DIRECT = Object.freeze({
  version: 1,
  cutover: 'plugin:fishball/direct-reply-cutover',
  reply: 'plugin:fishball/direct-reply',
  stepStart: 'step/start', stepEnd: 'step/end', assistant: 'assistant/message', attempt: 'assistant/attempt',
  text: 'text', paragraph: '\n\n', tool: 'tool-call', completed: 'completed', retry: 'retry',
  sessions: 'sessions',
  invalidLog: 'Fishball direct replies require a compatible session log and a quiescent restart.',
  flushFailed: 'Fishball could not checkpoint its direct reply boundary.',
  replyFailed: 'Fishball could not checkpoint a selected reply (%s)',
})

// The host carries the owner's real prompt separately. Only an admitted card answer with
// its own blocks can contribute owner provenance from inside the non-owner composite.
function ownerMessage(message, items = decodeWakeSource(message)) {
  if (isProjectMessageSource(message)) return false
  if (!Array.isArray(message.content) || !message.content.length) return false
  if (isOwnerSource(message)) return true
  if (message.source?.kind !== WAKE_SOURCE.kind || items.length !== message.source.items?.length) return false
  let previousSeq
  let end = 0
  let answer = false
  for (const item of items) {
    if (previousSeq !== undefined && item.seq <= previousSeq) return false
    previousSeq = item.seq
    if (!item.blocks) continue
    const [start, next] = item.blocks
    if (start < end || next > message.content.length) return false
    if (item.origin === O.cardAnswer && next > start) answer = true
    end = next
  }
  return answer
}

// rc.3 records a native owner Retry/Continue as empty content with an rpcId and absent principal.
// Provider retry is an assistant/attempt event, not an append-surface user message.
function ownerRetry(message) {
  const source = message?.source
  return isOwnerSource(message, DIRECT.retry) && typeof source.rpcId === 'string' && source.rpcId.length > 0 && message.content?.length === 0
}

// Direct channels are work, not permission to reply to the owner. Keep legacy occurrence
// and reminder stamps: replay must not promote native schedules, schedule changes or older
// private notices.
function reportable(message, items) {
  if (isProjectMessageSource(message)) return false
  if (message.source?.kind === WAKE_SOURCE.legacy.eventBatch) return true
  return items.some((item) => {
    switch (item.origin) {
      case O.connector: return isWorkItem(item)
      case O.schedule: return !item.legacy || isLegacyScheduleItem(item)
      case O.pendingRequest: return !item.legacy || isPendingRequestReplyNotice(message)
      case O.projectMessage: return false
      default: return false
    }
  })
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

/** Who said a visible message (contracts `VisibleMessage`). */
export const VISIBLE_SPEAKER = Object.freeze({ owner: 'owner', project: 'project' })

const textOf = (content) => (Array.isArray(content) ? content : []).filter((block) => block.type === DIRECT.text).map((block) => block.text).join(DIRECT.paragraph)

/**
 * The conversation the owner sees in a Fishball session's log (contracts `VisibleMessage`): the owner's own messages and
 * the bubbles, which are sent messages and marked final replies. Thinking, tool output, attachments, wakes and card
 * answers are no text of either, so they are never in it.
 */
export function visibleMessages(events) {
  const messages = []
  const drafts = new Map()
  const add = ({ seq, time }, speaker, text) => { if (text.trim() !== '') messages.push(Object.freeze({ seq, at: time, speaker, text })) }
  for (const event of events) {
    const { type, data } = event
    if (type === HOST.userMessage && isAppendSurfaceEvent(event) && isOwnerSource(data)) add(event, VISIBLE_SPEAKER.owner, textOf(data.content))
    else if (deliveredMessage(event, data?.turn)) add(event, VISIBLE_SPEAKER.project, data.meta[MESSAGE_TOOL.meta])
    else if (type === DIRECT.assistant) drafts.set(event.seq, event)
    else if (type === DIRECT.reply) {
      const reply = drafts.get(pluginRecordOf(event)?.data.assistantSeq)
      if (reply !== undefined) add(reply, VISIBLE_SPEAKER.project, textOf(reply.data.message.content))
    }
  }
  return messages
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
        const items = decodeWakeSource(data)
        const owner = ownerMessage(data, items)
        hasOwner ||= owner
        if (current) {
          current.owner ||= owner
          current.retry ||= ownerRetry(data)
          current.eligible ||= owner || current.retry || reportable(data, items)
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
