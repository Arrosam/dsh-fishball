/**
 * The owner's own words for one board tool call (DESIGN.md §41.1): the host's snapshot, never a tool argument.
 * Its turn comes from DSH's own `tool/call` record of the model's call, so a model cannot name another turn.
 */
import { HOST } from './constants/host.js'

/** No owner input in the call's turn: stored as an empty list, never filled from an earlier turn. */
export const NO_OWNER_WORDS = Object.freeze([])

/**
 * DSH's `tool/call` record of the model call behind `exec`, or undefined for a call outside a model step.
 * DSH logs it only for the model's own call. A program call (PTC, under its own `…:ptc:n` id) is logged as a dispatch
 * instead, so it is resolved through the model call that owns it (`rootCallId`). The last record is the running one: a
 * model server may repeat its call ids.
 */
export async function loggedCallOf(exec) {
  const { session } = exec.agent
  const callId = exec.rootCallId ?? exec.callId
  const events = await session.readEvents(session.inheritedEventCount)
  return events.findLast((event) => event.type === HOST.toolCall && event.data.callId === callId)
}

/**
 * @param {{ownerInputBlocks(session, turn: number): Promise<object[]>}} manager fishball-core's manager (T04): the last
 *   owner input admitted in that turn, as its original content blocks, or [] for none.
 * @param {{agent: {session}, callId: string, rootCallId?: string}} exec the tool execution, already verified as the manager's.
 * @returns {Promise<object[]>} the blocks, or NO_OWNER_WORDS when DSH logged no model call for it (a call outside a model step).
 *   A failed session read rejects: the caller writes nothing rather than store a guess.
 */
export async function ownerWordsOf(manager, exec) {
  const call = await loggedCallOf(exec)
  return call ? manager.ownerInputBlocks(exec.agent.session, call.data.turn) : NO_OWNER_WORDS
}
