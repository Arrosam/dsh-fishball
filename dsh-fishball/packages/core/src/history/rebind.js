/**
 * The rebind registry (ARCHITECTURE.md §4): every holder of the manager's physical session id (notify queue, mail wake,
 * reminders, question cards) is one RebindParticipant, so a new kind of reference adds a participant and the coordinator
 * does not change. `blockers` runs under the fence (a throwing check blocks too: a failure defers, never cancels);
 * `rebind` runs after the successor is reopened, in order, idempotent so recovery reruns the whole step (§2.4).
 */
import Schema from '@deepseek-ai/schemastery'
import { HISTORY } from './constants.js'
import { SeqMapSchema } from './schema.js'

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
 * The successor seq standing for `seq` of `from`: the carried event itself, else the last carried one before it, else the
 * seq just before the first, so a fence at `seq` keeps later carried events after it (the SeqMap is monotone, §2.1).
 */
export function successorSeqOf(seqMap, from, seq) {
  const carried = seqMap.seqs.filter(({ source }) => source.sessionId === from).sort((left, right) => left.source.seq - right.source.seq)
  if (carried.length === 0) throw new RebindError(REBIND.error.unmapped)
  const floor = carried.findLast(({ source }) => source.seq <= seq)
  return floor ? floor.successorSeq : carried[0].successorSeq - 1
}

/** A participant is `{id, blockers(managerId) → codes (empty = may rotate now), rebind({from, to, createdAt, seqMap})}`, rebind idempotent. */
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
