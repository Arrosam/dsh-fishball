/**
 * What one turn's own events prove (host-contract.md §二), read from the session log. Pure over an
 * array of events from the turn's `turn/start` through its `turn/end`.
 * - The final text: only a `completed` turn whose last assistant message is not interrupted and
 *   calls no tool; its text blocks joined in order. An empty, truncated or tool-ended turn has none.
 * - The route: that message's `source.provider/model`, the request that produced the text.
 * - Independent receipts: successful calls of tools that are not the board's own, including the
 *   tool calls made inside a `run_code` program (`tool/ptc-dispatch`). The `run_code` call itself
 *   only reports its inner calls and is never a receipt.
 * - The admitted input: whether the turn ran the board's continuation and whether a human wrote.
 */
import { HOST, TOOL_NAMES } from './constants.js'
import { CONTINUATION_SOURCE } from './judge-constants.js'

const textOf = (message) => (message?.content ?? []).filter((block) => block.type === HOST.textBlock).map((block) => block.text).join('')
const callsOf = (message) => (message?.content ?? []).filter((block) => block.type === HOST.toolCallBlock)

/**
 * @param events - the turn's events, `turn/start` first and `turn/end` last.
 * @returns {{completed, reason, finalText?, route?, receipts: string[], continuationIds: string[], human: boolean}}
 */
export function readTurn(events) {
  const end = events.at(-1)
  const reason = end?.type === HOST.turnEnd ? end.data.reason : undefined
  const names = new Map()
  const receipts = []
  const continuationIds = []
  let human = false
  let last
  for (const event of events) {
    if (event.type === HOST.assistantMessage) {
      last = event.data
      for (const call of callsOf(event.data.message)) names.set(call.id, call.name)
    } else if (event.type === HOST.toolResult) {
      const id = event.data.message?.toolCallId
      const name = names.get(id)
      if (name !== undefined && name !== HOST.ptcTool && !TOOL_NAMES.includes(name) && event.data.message.isError !== true && event.data.error === undefined) receipts.push(id)
    } else if (event.type === HOST.ptcDispatch) {
      if (!TOOL_NAMES.includes(event.data.name) && event.data.isError !== true && event.data.error === undefined) receipts.push(event.data.subCallId)
    } else if (event.type === HOST.userMessage) {
      const kind = event.data.source?.kind
      if (kind === CONTINUATION_SOURCE) continuationIds.push(event.data.id)
      else if (HOST.humanSources.includes(kind)) human = true
    }
  }
  const completed = reason?.kind === HOST.completed
  const finalText = completed && last && last.interrupted !== true && callsOf(last.message).length === 0 ? textOf(last.message) : undefined
  const source = last?.message?.source
  return {
    completed, reason, receipts, continuationIds, human,
    ...(finalText !== undefined && finalText.trim() !== '' ? { finalText } : {}),
    ...(typeof source?.provider === 'string' && typeof source?.model === 'string' ? { route: { provider: source.provider, model: source.model } } : {}),
  }
}

/**
 * Whether a failed turn ended on the provider's quota or rate limit (dsh-llm's QUOTA,
 * ACCOUNT_QUOTA, RATE_LIMIT or an HTTP 429). The loop records the failure under `error`; the
 * code is also read beside it, where a flattened record keeps it.
 */
export function isQuotaFailure(reason) {
  if (reason?.kind !== HOST.error) return false
  const failure = reason.error ?? reason
  return failure.status === HOST.rateLimitStatus || HOST.quotaCodes.includes(failure.code) || HOST.quotaCodes.includes(reason.code)
}

/**
 * Whether the session waits on a human, from its own log: a native question left pending
 * (`continued`) and not yet answered, or a permission asked and not yet decided.
 */
export function waitsOnHuman(events) {
  const questions = new Set()
  const approvals = new Set()
  const pending = (content) => {
    const text = (content ?? []).find((block) => block.type === HOST.textBlock)?.text
    try { return JSON.parse(text)?.pending === true } catch { return false }
  }
  for (const event of events) {
    if (event.type === HOST.toolResult && pending(event.data.message?.content)) questions.add(event.data.message.toolCallId)
    else if (event.type === HOST.ptcDispatch && pending(event.data.content)) questions.add(event.data.subCallId)
    else if (event.type === HOST.userMessage && event.data.source?.kind === HOST.questionReplySource) questions.delete(event.data.source.callId)
    else if (event.type === HOST.approvalAsked) approvals.add(event.data.id)
    else if (event.type === HOST.approvalDecided) approvals.delete(event.data.id)
  }
  return questions.size > 0 || approvals.size > 0
}