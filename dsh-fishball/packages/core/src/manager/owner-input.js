import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session'
import { admittedAnswerBlocks } from '../asks/questions.js'
import { HOST } from '../events/constants.js'
import { completeWakeItems } from '../wake-queue/message.js'
import { isOwnerSource, isProjectMessageSource } from './owner-source.js'

/** Native copies keep this source kind alongside their answer ID, never the owner prompt kind. */
export const TASK_ANSWER_COPY = Object.freeze({ kind: 'fishball-task-answer-copy' })

function ownerBlocks(sessionId, message) {
  // A coordinator message to a Project session is never the owner's words.
  if (isProjectMessageSource(message)) return undefined
  if (isOwnerSource(message)) return message.content.length ? message.content : undefined
  // Only an actual answer inside a wake can speak for the owner. A source tagged
  // as a copy, a schedule or a retry cannot qualify, regardless of its text or role.
  let submissionId
  let last
  for (const item of completeWakeItems(message) ?? []) {
    const blocks = admittedAnswerBlocks(sessionId, message.content, item)
    if (!blocks) continue
    // One send may answer several questions, each rendered as a separate member.
    if (submissionId !== item.ref.submissionId) {
      submissionId = item.ref.submissionId
      last = []
    }
    last.push(...blocks)
  }
  return last
}

/**
 * Read the last owner input admitted in one open or completed DSH turn. The session
 * and turn number come from the host, not tool arguments. Returns the original blocks
 * in order or [] for no input; session read errors propagate. No queue or history writes.
 */
export async function ownerInputBlocks(session, turn) {
  const events = await session.readEvents(session.inheritedEventCount)
  const start = events.findLastIndex(event => event.type === HOST.turnStart && event.data.turn === turn)
  if (start < 0) return []
  let last = []
  // user/message has no turn field. Bound the scan before considering even owner-sourced data.
  for (let i = start + 1; i < events.length; i++) {
    const event = events[i]
    if (event.type === HOST.turnStart || (event.type === HOST.turnEnd && event.data.turn === turn)) break
    if (event.type === HOST.userMessage && isAppendSurfaceEvent(event)) {
      last = ownerBlocks(session.id, event.data) ?? last
    }
  }
  return last
}
