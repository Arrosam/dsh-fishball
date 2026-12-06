/**
 * Covered events → ArchiveTurn[] (docs/design/history-trim/ARCHITECTURE.md §2.2 "B1 builders"; block
 * B1): the owner's own text and every piece of assistant prose, verbatim, each tagged with how the
 * owner saw it. The rules are the manager's reply rules, imported from direct-reply.js, and the
 * page's legacy rule below; a shared fixture set checks parity with the page (§5.2 HT-PAGE-01)
 * rather than a second copy of its Definition. Pure: events in, plain data out.
 */
import { isReplacementSurfaceEvent, pluginRecordOf } from '@deepseek-ai/dsh-session'
import { DIRECT, deliveredMessage, ownerMessage } from '../manager/direct-reply.js'
import { QUESTION_CARD } from '../asks/constants.js'
import { MESSAGE_TOOL } from '../manager/message-tools.js'
import { HISTORY } from './constants.js'
import { sourceRefs } from './coverage.js'

const { event: EVENT, proseKind: KIND } = HISTORY

/**
 * Legacy message_user calls as the Fishball page still shows them (fishball-page client.js
 * messageDefinition): a native call or nested dispatch start before the cutover, unless DSH answered
 * it with UNKNOWN_TOOL. Restated here because that classic client chunk cannot export modules.
 */
const LEGACY = Object.freeze({ starts: Object.freeze([EVENT.toolCall, 'tool/ptc-dispatch-start']), retracted: 'UNKNOWN_TOOL' })

const nonblank = (text) => typeof text === 'string' && text.trim() !== ''
const textBlock = (text) => ({ type: DIRECT.text, text })
/** Text blocks verbatim and in order; images, reasoning and tool-call blocks carry no archive text. */
export const textBlocks = (content) => (Array.isArray(content) ? content : [])
  .filter((block) => block?.type === DIRECT.text && typeof block.text === 'string').map(({ text }) => textBlock(text))

const ENVELOPE = QUESTION_CARD.answerSummary.envelopeSeparator + QUESTION_CARD.answerPrefix
const isCardAnswers = (value) => typeof value?.cardId === 'string' && Array.isArray(value.answers)
const isEnvelope = (value) => isCardAnswers(value) || (Array.isArray(value?.cards) && value.cards.length > 0 && value.cards.every(isCardAnswers))

/**
 * A card answer's readable lines ("Answered: question → answer", asks/questions.js replyText) without
 * its trailing machine envelope: the owner (2026-12-06) wants plain conversation text in archives.
 * The page hides the same suffix (client.js answerEnvelopeRule), older builds' one-card body included;
 * anything that does not parse as an envelope stays verbatim. Undefined when nothing readable is left.
 */
function withoutEnvelope(text) {
  const start = text.lastIndexOf(ENVELOPE)
  if (start < 0) return text
  try {
    if (!isEnvelope(JSON.parse(text.slice(start + ENVELOPE.length)))) return text
  } catch { return text }
  return start === 0 ? undefined : text.slice(0, start)
}

/** The owner's text blocks, each card answer reduced to its readable lines. */
export const ownerBlocks = (content) => textBlocks(content).flatMap(({ text }) => {
  const readable = withoutEnvelope(text)
  return readable === undefined ? [] : [textBlock(readable)]
})

/** A native call records JSON text; a nested dispatch records the already normalized object. */
function legacyText(args) {
  let value = args
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return undefined }
  }
  const text = value?.[MESSAGE_TOOL.argument]
  return nonblank(text) ? text : undefined
}

/** The page's cutover check: this log's own boundary record, version 1, well-formed numbers. */
function validCutover(data, sessionId) {
  return data?.version === DIRECT.version && data.sessionId === sessionId
    && Number.isSafeInteger(data.afterSeq) && Number.isSafeInteger(data.lastLegacyTurn) && data.lastLegacyTurn >= 0
}

/**
 * The log-wide facts the per-event rules need: the cutover, the direct-reply records and the retracted calls. A
 * retraction answers one call occurrence, the nearest earlier start with its id (§2.10 I8): a later turn may reuse the id.
 */
 * The log-wide facts the per-event rules need: the cutover, the direct-reply records and the retracted calls. A
 * retraction answers one call occurrence, the nearest earlier start with its id (§2.10 I8): a later turn may reuse the id.
 */
  const starts = new Map()
function replyRules(covered, sessionId) {
  let cutover
  const markers = new Map()
  const starts = new Map()
  const retracted = new Set()
    else if (LEGACY.starts.includes(event.type)) starts.set(event.data.subCallId ?? event.data.callId, event.seq)
  for (const event of covered) {
      retracted.add(starts.get(event.data.message.toolCallId))
    if (record?.type === DIRECT.cutover && cutover === undefined && validCutover(record.data, sessionId)) cutover = record.data
    else if (record?.type === DIRECT.reply) markers.set(record.data?.assistantSeq, record.data?.turn)
    else if (LEGACY.starts.includes(event.type)) starts.set(event.data.subCallId ?? event.data.callId, event.seq)
    else if (event.type === EVENT.toolResult && event.data.message?.isError === true && event.data.error?.code === LEGACY.retracted) {
      retracted.add(starts.get(event.data.message.toolCallId))
    }
    legacy: ({ seq, data }) => cutover !== undefined && seq <= cutover.afterSeq && data.name === MESSAGE_TOOL.send && !retracted.has(seq),
    /** A selected reply: its record names this message and turn, after the cutover in a direct turn. */
    direct: ({ seq, data }) => cutover !== undefined && markers.has(seq) && markers.get(seq) === data.turn
      && data.turn > cutover.lastLegacyTurn && seq > cutover.afterSeq,
    legacy: ({ seq, data }) => cutover !== undefined && seq <= cutover.afterSeq && data.name === MESSAGE_TOOL.send && !retracted.has(seq),
  }
}

/** One event's archive content: `{user}`, `{kind, blocks}`, or undefined. Replacement copies are model-only. */
function contentOf(event, rules) {
  const { type, data } = event
  if (isReplacementSurfaceEvent(event)) return undefined
  if (type === EVENT.userMessage) return ownerMessage(data) ? { user: ownerBlocks(data.content) } : undefined
  if (type === DIRECT.assistant) return { kind: rules.direct(event) ? KIND.directReply : KIND.prose, blocks: textBlocks(data.message?.content) }
  if (deliveredMessage(event, data?.turn)) return { kind: KIND.sent, blocks: [textBlock(data.meta[MESSAGE_TOOL.meta])] }
  const legacy = LEGACY.starts.includes(type) && rules.legacy(event) ? legacyText(data.arguments) : undefined
  return legacy === undefined ? undefined : { kind: KIND.legacySent, blocks: [textBlock(legacy)] }
}

/**
 * @param {object[]} covered coverage()'s `covered`, in seq order
 * @param {{sessionId: string, seqMap?: import('./types.js').SeqMap}} origin the log's identity (coverage.js sourceRefs)
 * @returns {import('./types.js').ArchiveTurn[]} source turns with content; steering splits a turn at each later owner message
 */
export function project(covered, origin) {
  const refOf = sourceRefs(origin)
  const rules = replyRules(covered, origin.sessionId)
  const turns = []
  let inTurn = false
  let current
  const open = (event) => {
    current = { assistant: [], time: event.time }
    turns.push(current)
  }
  for (const event of covered) {
    if (event.type === EVENT.turnStart || event.type === EVENT.turnEnd) {
      inTurn = event.type === EVENT.turnStart
      current = undefined
      continue
    }
    const content = contentOf(event, rules)
    if (content === undefined || (content.user ?? content.blocks).length === 0) continue
    if (current === undefined || !inTurn || (content.user && (current.user || current.assistant.length > 0))) open(event)
    const source = refOf(event.seq)
    if (content.user) current.user = { blocks: content.user, source }
    else current.assistant.push({ blocks: content.blocks, sources: [source], kind: content.kind })
  }
  return turns
}
