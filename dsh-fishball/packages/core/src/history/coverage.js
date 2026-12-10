/**
 * What the next archive takes from one frozen log (docs/design/history-trim/ARCHITECTURE.md §2.2
 * "B1 builders"; block B1), and the compaction boundary that makes it eligible. Pure: events in,
 * plain data out.
 *
 * "Old" is what completed compaction checkpoints superseded (plan, "The retention boundary"), never
 * every row before an end sequence: the originals reached through each checkpoint's replacement
 * chain. Only append-surface events are originals; a replacement (an earlier checkpoint, a pruned
 * tool/result) is a model-only copy of the originals it replaced. A replacement still on the surface
 * keeps its originals out, because the successor carries that content (B3).
 */
import { isAppendSurfaceEvent, isReplacementSurfaceEvent, isSurfaceEvent, pluginRecordOf } from '@deepseek-ai/dsh-session'
import { DIRECT } from '../manager/direct-reply.js'
import { HISTORY } from './constants.js'

const { event: EVENT } = HISTORY
/** Q4: a settled model attempt after the end proves taskboard's memo reminder was dispatched. */
const SETTLED = Object.freeze([DIRECT.assistant, DIRECT.attempt])
/**
 * Whether `event` settles a completed compaction (Q4): the one rule of the restart scan below and the live
 * trigger (rotation.js observe), so they cannot diverge (review P3-12).
 */
export const settles = (event) => SETTLED.includes(event?.type)
const NOTHING_COVERED = Object.freeze({ sources: Object.freeze([]) })

/**
 * The SourceRef resolver of one log: `origin = {sessionId, seqMap?}`. An event the SeqMap lists was
 * carried from an earlier generation and keeps its original identity (schema.js SeqMapSchema); any other is
 * this log's own. Shared with projection.js so both name an event the same way.
 */
export function sourceRefs({ sessionId, seqMap }) {
  const carried = new Map(seqMap?.seqs.map(({ successorSeq, source }) => [successorSeq, source]))
  return (seq) => carried.get(seq) ?? { sessionId, seq }
}

const checkpointId = (event) => isReplacementSurfaceEvent(event) && event.type === EVENT.userMessage
  && event.data.source?.kind === HISTORY.checkpointSource ? event.data.source.compactionId : undefined

/**
 * The latest completed compaction: start, its checkpoint, then an end without error. A failed end,
 * a bracket without checkpoint (aborted) or an end with no start and checkpoint here (foreign) never
 * qualifies. A start after it still lacking its end means the surface may still change (in progress,
 * or a crashed close that already replaced nodes): no boundary until a later compaction completes.
 */
function latestCompaction(events) {
  const open = new Map()
  let latest
  for (const event of events) {
    const id = event.data?.compactionId
    if (event.type === EVENT.compactionStart) open.set(id, { seq: event.seq, checkpointed: false })
    else if (event.type === EVENT.compactionEnd) {
      if (open.get(id)?.checkpointed && event.data.error === undefined) latest = { compactionId: id, endSeq: event.seq }
      open.delete(id)
    } else {
      const bracket = open.get(checkpointId(event) ?? null)
      if (bracket) bracket.checkpointed = true
    }
  }
  return latest && ![...open.values()].some(({ seq }) => seq > latest.endSeq) ? latest : undefined
}

/**
 * The surface fold up to `endSeq`, node membership only: live nodes and what each replacement
 * shadowed. DSH's foldSurface also folds message projections and throws for one whose plugin is not
 * loaded here (image/offload); projections change content, never membership, so these sets are DSH's.
 */
function foldMembership(events, endSeq) {
  const nodes = []
  const shadowed = new Map()
  for (const event of events) {
    if (event.seq > endSeq) break
    if (isAppendSurfaceEvent(event)) nodes.push(event.seq)
    else if (isReplacementSurfaceEvent(event)) {
      const from = nodes.indexOf(event.surfaceOp.startSeq)
      shadowed.set(event.seq, nodes.splice(from, nodes.indexOf(event.surfaceOp.endSeq) - from + 1, event.seq))
    }
  }
  return { nodes, shadowed }
}

/** Originals superseded by the checkpoints on the surface at `endSeq` (each shadowed node is reached once). */
function superseded(events, endSeq, eventAt) {
  const { nodes, shadowed } = foldMembership(events, endSeq)
  const originals = new Set()
  const visit = (seq) => (shadowed.has(seq) ? shadowed.get(seq).forEach(visit) : originals.add(seq))
  for (const seq of nodes) if (checkpointId(eventAt(seq)) !== undefined) shadowed.get(seq).forEach(visit)
  return originals
}

/**
 * I6: a call is its occurrence, never its id (a later turn may reuse it). seq of an event naming a call (rootCallId,
 * a tool/result's toolCallId) → seq of the nearest preceding tool/call with that id; successor-events.js pairs alike.
 */
export function callRoots(events) {
  const latest = new Map()
  return new Map(events.flatMap((event) => {
    if (event.type === EVENT.toolCall) latest.set(event.data.callId, event.seq)
    const id = event.data?.rootCallId ?? (event.type === EVENT.toolResult ? event.data.message.toolCallId : undefined)
    return id === undefined ? [] : [[event.seq, latest.get(id)]]
  }))
}

/** previous.sources per session, for the identity dedupe (and verify.js's owner conservation). */
export function coveredBy({ sources }) {
  const bySession = Map.groupBy(sources, ({ sessionId }) => sessionId)
  return ({ sessionId, seq }) => bySession.get(sessionId)?.some(({ fromSeq, toSeq }) => fromSeq <= seq && seq <= toSeq) ?? false
}

/** A turn-and-step index: the covered assistant messages' steps own their log-only events. */
function stepIndex() {
  const turns = new Map()
  return {
    add: ({ turn, step }) => turns.set(turn, (turns.get(turn) ?? new Set()).add(step)),
    has: (data) => turns.get(data?.turn)?.has(data?.step) ?? false,
  }
}

/**
 * The originals with the log-only events projection reads beside them, in seq order: their turn
 * brackets (a user/message has no turn field and belongs to the turn opened before it), the events
 * of a covered assistant message's step (tool/call, attempts, step brackets), nested dispatches of
 * those calls, the direct-reply records naming them and the cutover record.
 */
function withPairs(events, originals) {
  const turns = new Set()
  const steps = stepIndex()
  const assistants = new Set()
  let open
  for (const event of events) {
    if (event.type === EVENT.turnStart) open = event.data.turn
    if (originals.has(event.seq)) {
      turns.add(event.data.turn ?? open)
      if (event.type === DIRECT.assistant) {
        steps.add(event.data)
        assistants.add(event.seq)
      }
    }
    if (event.type === EVENT.turnEnd) open = undefined
  }
  const calls = new Set()
  const roots = callRoots(events)
  const paired = (event) => {
    const { data } = event
    if (event.type === EVENT.turnStart || event.type === EVENT.turnEnd) return turns.has(data.turn)
    const record = pluginRecordOf(event)
    if (record?.type === DIRECT.cutover) return true
    if (record?.type === DIRECT.reply) return assistants.has(record.data?.assistantSeq)
    if (isSurfaceEvent(event)) return false
    if (data?.rootCallId !== undefined) return calls.has(roots.get(event.seq))
    if (!steps.has(data)) return false
    if (event.type === EVENT.toolCall) calls.add(event.seq)
    return true
  }
  return events.filter((event) => originals.has(event.seq) || paired(event))
}

/** Inclusive ranges sorted by sessionId then fromSeq; overlapping or adjacent ones merged (schema.js CoverageSchema). */
function mergeRanges(ranges) {
  const order = (a, b) => (a.sessionId === b.sessionId ? a.fromSeq - b.fromSeq : a.sessionId < b.sessionId ? -1 : 1)
  const merged = []
  for (const range of ranges.toSorted(order)) {
    const last = merged.at(-1)
    if (last?.sessionId === range.sessionId && range.fromSeq <= last.toSeq + 1) last.toSeq = Math.max(last.toSeq, range.toSeq)
    else merged.push({ ...range })
  }
  return merged
}

/**
 * @param {object[]} events one log's events, contiguous from its first seq
 * @param {object} [previous] (CoverageSchema) what earlier generations archived
 * @param {{sessionId: string, seqMap?: object}} origin this log's identity (seqMap: SeqMapSchema)
 * @returns {{covered: object[], boundary: {compactionId: string, endSeq: number, settledSeq: number}, after: object}|undefined}
 *   undefined when nothing new is eligible (§2.2 "B1 builders")
 */
export function coverage(events, previous = NOTHING_COVERED, origin) {
  const latest = latestCompaction(events)
  if (latest === undefined || latest.compactionId === previous.lastCompactionId) return undefined
  const settled = events.find((event) => event.seq > latest.endSeq && settles(event))
  if (settled === undefined) return undefined
  const base = events[0].seq
  const refOf = sourceRefs(origin)
  const known = coveredBy(previous)
  const originals = new Set([...superseded(events, latest.endSeq, (seq) => events[seq - base])].filter((seq) => !known(refOf(seq))))
  if (originals.size === 0) return undefined
  const refs = [...originals].map((seq) => refOf(seq))
  return {
    covered: withPairs(events, originals),
    boundary: { ...latest, settledSeq: settled.seq },
    after: {
      sources: mergeRanges([...previous.sources, ...refs.map(({ sessionId, seq }) => ({ sessionId, fromSeq: seq, toSeq: seq }))]),
      lastCompactionId: latest.compactionId,
    },
  }
}
