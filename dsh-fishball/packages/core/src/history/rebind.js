/**
 * The rebind registry (docs/design/history-trim/ARCHITECTURE.md §2.2, §4; block B5). Every holder of
 * the manager's physical session id (the notify queue, mail wake, reminders, question cards) is one
 * RebindParticipant. The coordinator (B6) asks the registry, never a holder:
 * - `blockers(managerId)` under the fence: codes of holders that cannot change hands now (empty = may
 *   rotate). A holder whose check throws blocks too, so a failure defers and never cancels (§2.3);
 * - `rebind(change)` after the successor was reopened: each holder moves its references from
 *   `change.from` to `change.to`, in registration order. Every participant is idempotent, so
 *   recovery reruns the whole step after a crash (§2.5).
 * A new kind of reference adds a participant; the coordinator does not change (§3 open/closed).
 */
import Schema from '@deepseek-ai/schemastery'
import { HISTORY } from './constants.js'
import { SeqMapSchema } from './schema.js'

/** HISTORY.rebind (constants.js), re-exported for the participants. */
export const REBIND = HISTORY.rebind

const id = () => Schema.string().min(1).required()
// DSH's session header requires createdAt to be a non-negative safe integer (dsh-session index.ts).
const ChangeSchema = Schema.object({ from: id(), to: id(), createdAt: Schema.natural().max(Number.MAX_SAFE_INTEGER).required(), seqMap: SeqMapSchema.required() })

export class RebindError extends Error {
  constructor(code) {
    super(code)
    this.name = 'RebindError'
    this.code = code
  }
}

/**
 * The successor seq standing for `seq` of session `from`: the carried event itself, else the last
 * carried event before it. When every carried event follows `seq`, the seq just before the first of
 * them, so a fence at `seq` keeps every later carried event after it and every earlier one before
 * it (the SeqMap is monotone on carried events, ARCHITECTURE.md §2.1).
 * @param {object} seqMap  SeqMapSchema
 * @throws {RebindError} `REBIND.error.unmapped` when the SeqMap carries no event of `from`
 */
export function successorSeqOf(seqMap, from, seq) {
  const carried = seqMap.seqs.filter(({ source }) => source.sessionId === from).sort((left, right) => left.source.seq - right.source.seq)
  if (carried.length === 0) throw new RebindError(REBIND.error.unmapped)
  const floor = carried.findLast(({ source }) => source.seq <= seq)
  return floor ? floor.successorSeq : carried[0].successorSeq - 1
}

/**
 * A participant is `{id, blockers(managerId) → codes (empty = may rotate now), rebind({from, to, createdAt, seqMap})}`, rebind idempotent.
 * @returns {{register(participant: object): () => void, blockers(managerId: string): Promise<string[]>, rebind(change: object): Promise<void>}}
 */
export function createRebindRegistry() {
  const participants = new Map()
  return Object.freeze({
    register(participant) {
      const valid = typeof participant?.id === 'string' && participant.id !== '' && !participants.has(participant.id)
        && typeof participant.blockers === 'function' && typeof participant.rebind === 'function'
      if (!valid) throw new TypeError(REBIND.error.participant)
      participants.set(participant.id, participant)
      return () => { if (participants.get(participant.id) === participant) participants.delete(participant.id) }
    },
    /** Distinct codes in registration order; empty = every holder may change hands now. */
    async blockers(managerId) {
      if (typeof managerId !== 'string' || managerId === '') throw new TypeError(REBIND.error.managerId)
      const codes = new Set()
      for (const participant of [...participants.values()]) {
        try { for (const code of await participant.blockers(managerId)) codes.add(code) }
        catch { codes.add(REBIND.blocker.participantFailed) }
      }
      return [...codes]
    },
    /** Runs every participant in order; the first failure rejects, and a rerun repeats the idempotent whole. */
    async rebind(change) {
      const valid = ChangeSchema(change)
      if (valid.from === valid.to) throw new TypeError(REBIND.error.sameSession)
      for (const participant of [...participants.values()]) await participant.rebind(valid)
    },
  })
}
