/**
 * The owner's own words for one board tool call (DESIGN.md §41.1): the host's snapshot, never a tool argument.
 * Its turn comes from DSH's own `tool/call` record of this call, so a model cannot name another turn.
 */
import { HOST } from './constants/host.js'

/** No owner input in the call's turn: stored as an empty list, never filled from an earlier turn. */
export const NO_OWNER_WORDS = Object.freeze([])

/**
 * @param {{ownerInputBlocks(session, turn: number): Promise<object[]>}} manager fishball-core's manager (T04): the last
 *   owner input admitted in that turn, as its original content blocks, or [] for none.
 * @param {{agent: {session}, callId: string}} exec the tool execution, already verified as the manager's.
 * @returns {Promise<object[]>} the blocks, or NO_OWNER_WORDS when DSH logged no call record (not a model step's call).
 *   A failed session read rejects: the caller writes nothing rather than store a guess.
 */
export async function ownerWordsOf(manager, exec) {
  const { session } = exec.agent
  const events = await session.readEvents(session.inheritedEventCount)
  const call = events.findLast((event) => event.type === HOST.toolCall && event.data.callId === exec.callId)
  return call ? manager.ownerInputBlocks(session, call.data.turn) : NO_OWNER_WORDS
}
