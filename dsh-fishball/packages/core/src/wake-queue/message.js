/**
 * The one combined message a wake hands Fishball (owner-approved design docs/design/wake-queue,
 * ARCH "One message, one outcome for its members"; manager ruling g): a frozen role-`user`
 * message with the core-created id of its handoff (queue.js `messageIdOf`), the content card E's
 * pure `assembleWake(records, present)` (notices.js) built, and the versioned non-owner source
 * `wakeSource(items)` (fishball-shared/wake-source). This module freezes that output and checks,
 * member by member, that a message the session admitted still carries what was frozen, so only
 * verified members settle as admitted (ARCH close step 5: an edited or removed reply must not
 * grant approval; PLAN: a pre-step filter that strips a member settles only the retained ones).
 * Pure: no clock, no I/O.
 */
import { isDeepStrictEqual } from 'node:util'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { decodeWakeSource, wakeSource, WAKE_ORIGIN, WAKE_ORIGIN_RULE, WAKE_SOURCE } from 'fishball-shared/wake-source'
import { PROJECT_MESSAGE } from '../../contracts/constants.js'
import { assembleWake } from './notices.js'
import { digest } from './store.js'

/** `role`: the composite's role (ARCH: a role-`user` message, never owner-sourced: its source is `WAKE_SOURCE.kind`). */
export const WAKE_MESSAGE = Object.freeze({ role: 'user' })
const PROJECT_MESSAGE_TEXT_BLOCK = 'text'

/**
 * The frozen composite message of one handoff.
 * @param {string} messageId - the handoff's id (queue.js `take`), never a caller's choice.
 * @param {{content: object[], items: object[]}} assembled - `assembleWake`'s output for the handoff's members, in `seq` order.
 * @returns {Readonly<object>} `{id, role, content, source}`, deeply frozen (a structured copy: later
 *   mutation of `assembled` cannot reach the message).
 */
export function freezeWakeMessage(messageId, { content, items }) {
  return freezeMessage({ id: messageId, role: WAKE_MESSAGE.role, content, source: wakeSource(items) })
}

/**
 * The frozen composite message of a handoff's members: card E's `assembleWake(records, present)`
 * frozen under `messageId` (`freezeWakeMessage`).
 * @param {string} messageId - the handoff's id.
 * @param {readonly object[]} records - its members (queue records), in `seq` order.
 * @param {(record: object) => object[]|undefined} present - a source's own blocks for a member, or undefined for its summary.
 */
export const buildWakeMessage = (messageId, records, present) => freezeWakeMessage(messageId, assembleWake(records, present))

/** Whether a queue record is main's coordinator message to a Project session (wake-source projectMessage). */
export const isProjectMessageRecord = (record) => record?.origin === WAKE_ORIGIN.projectMessage

/** Whether `message` is a raw Project coordinator message, identified only by its exact source kind. */
export const isProjectMessage = (message) => message?.source?.kind === PROJECT_MESSAGE.sourceKind

/**
 * The one raw user message of a Project coordinator record: exact source
 * `{kind: PROJECT_MESSAGE.sourceKind, projectId, fromSessionId}` and the record's exact text.
 * Its deterministic id is the queue handoff id (`queue.js` `projectMessageIdOf`).
 */
export function buildProjectMessage(messageId, record) {
  const ref = record?.payloadRef
  if (typeof messageId !== 'string' || messageId === '' || !isProjectMessageRecord(record)
    || typeof record.summary !== 'string' || typeof ref?.projectId !== 'string' || ref.projectId === ''
    || typeof ref?.fromSessionId !== 'string' || ref.fromSessionId === '') {
    throw new TypeError('a Project message needs a message id, a project, a sender and text')
  }
  return freezeMessage({
    id: messageId, role: WAKE_MESSAGE.role,
    content: [{ type: PROJECT_MESSAGE_TEXT_BLOCK, text: record.summary }],
    source: { kind: PROJECT_MESSAGE.sourceKind, projectId: ref.projectId, fromSessionId: ref.fromSessionId },
  })
}

/** Whether `message` carries exactly the record's coordinator text under the expected id and exact source. */
export function projectMessageMatches(record, message, messageId) {
  if (!isProjectMessageRecord(record) || !isProjectMessage(message)) return false
  const ref = record.payloadRef
  return message.id === messageId && message.role === WAKE_MESSAGE.role
    && isDeepStrictEqual(message.content, [{ type: PROJECT_MESSAGE_TEXT_BLOCK, text: record.summary }])
    && isDeepStrictEqual(message.source, { kind: PROJECT_MESSAGE.sourceKind, projectId: ref?.projectId, fromSessionId: ref?.fromSessionId })
}

/** Canonical JSON (sorted object keys) so a persisted copy of a message hashes identically. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((item) => item === undefined ? 'null' : canonical(item)).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Fingerprint of what the queue froze for a handoff (Q05): rendered content, original member order
 * (`source.idSeqs`, when a direct step extended it) and decoded source items. Sources such as connector
 * events render a fresh fence and the board renders relative ages, so recovery cannot re-render them;
 * the driver records this digest in the Session log before the message can be admitted (or in the
 * queue's fallback state) and compares it with the persisted `user/message` at reconciliation.
 */
export const wakeDigest = (message) => digest(canonical(isProjectMessage(message)
  ? [message.role, message.content, message.source]
  : [message.content, message.source?.idSeqs ?? null, decodeWakeSource(message)]))

/** Whether `message` is a composite wake message (by its source kind; the id prefix alone is queue.js `isWakeMessageId`). */
export const isWakeMessage = (message) => message?.source?.kind === WAKE_SOURCE.kind

/** Unlike history display, attribution needs an ordered, complete partition of the admitted blocks. */
export function completeWakeItems(message) {
  if (!isWakeMessage(message) || message.role !== WAKE_MESSAGE.role || !Array.isArray(message.content)) return
  const items = decodeWakeSource(message)
  if (!items.length || items.length !== message.source.items.length) return
  let end = 0
  let previousSeq
  for (const { seq, origin, blocks } of items) {
    if (previousSeq !== undefined && seq <= previousSeq) return
    previousSeq = seq
    if (WAKE_ORIGIN_RULE[origin].rendered !== Boolean(blocks)) return
    if (!blocks) continue
    if (blocks[0] !== end) return
    end = blocks[1]
  }
  if (end === message.content.length) return items
}

const blocksOf = (message, item) => item.blocks && message.content.slice(...item.blocks)

/**
 * Splits the members of a frozen message by what the session admitted under its id: a member is
 * verified when the admitted message still carries its entire item (including origin, ref and range) and the
 * exact content of its block range (text, selections and attachment blocks alike); any other
 * member (stripped by a pre-step filter, or changed) is unverified and must not settle as admitted.
 * @param {object} frozen - `freezeWakeMessage`'s message.
 * @param {object} admitted - the `user/message` data the session recorded with the same id.
 * @returns {{verified: number[], unverified: number[]}} member `seq`s, in order.
 */
export function verifyAdmission(frozen, admitted) {
  const carried = new Map()
  if (admitted?.id === frozen.id && Array.isArray(admitted.content)) {
    // A filter may remove a member, but no content may sit outside the frozen ranges
    // still declared by the admitted source. A forged extra item cannot extend them.
    let covered = 0
    const ranges = new Map(decodeWakeSource(frozen).map(({ seq, blocks }) => [seq, blocks]))
    for (const item of decodeWakeSource(admitted)) {
      if (item.blocks) {
        const [start, end] = item.blocks
        if (start !== covered || !isDeepStrictEqual(item.blocks, ranges.get(item.seq))) {
          carried.clear()
          break
        }
        covered = end
      }
      // An ambiguous duplicate cannot stand in for a single admitted answer.
      if (!item.legacy) carried.set(item.seq, carried.has(item.seq) ? undefined : item)
    }
    if (covered !== admitted.content.length) carried.clear()
  }
  const verified = []
  const unverified = []
  for (const item of decodeWakeSource(frozen)) {
    const same = isDeepStrictEqual(item, carried.get(item.seq))
      && isDeepStrictEqual(blocksOf(frozen, item), blocksOf(admitted, item))
    ;(same ? verified : unverified).push(item.seq)
  }
  return { verified, unverified }
}
