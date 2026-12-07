/**
 * What the next archive takes from one frozen log, and the compaction boundary that makes it eligible
 * (ARCHITECTURE.md §2.2). Pure. "Old" is what completed checkpoints superseded, never every row before an end seq:
 * the append-surface originals reached through each checkpoint's replacement chain. A replacement still on the
 * surface keeps its originals out, because the successor carries that content.
 */
import { isAppendSurfaceEvent, isReplacementSurfaceEvent, isSurfaceEvent, pluginRecordOf } from '@deepseek-ai/dsh-session'
import { DIRECT } from '../manager/direct-reply.js'
import { HISTORY } from './constants.js'

const { event: EVENT } = HISTORY
/** Q4: a settled model attempt after the end proves taskboard's memo reminder was dispatched. */
const SETTLED = Object.freeze([DIRECT.assistant, DIRECT.attempt])
/** Whether `event` settles a completed compaction (Q4); shared with rotation.js observe so the two cannot diverge. */
export const settles = (event) => SETTLED.includes(event?.type)
const NOTHING_COVERED = Object.freeze({ sources: Object.freeze([]) })

/** One log's SourceRef resolver (§2.2 Identity); shared with projection.js so both name an event the same way. */
export function sourceRefs({ sessionId, seqMap }) {
  const carried = new Map(seqMap?.seqs.map(({ successorSeq, source }) => [successorSeq, source]))
  return (seq) => carried.get(seq) ?? { sessionId, seq }
}

const checkpointId = (event) => isReplacementSurfaceEvent(event) && event.type === EVENT.userMessage
  && event.data.source?.kind === HISTORY.checkpointSource ? event.data.source.compactionId : undefined

/** The latest completed compaction (§2.2); none while a later start lacks its end (the surface may still change). */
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
 * The surface fold up to `endSeq`, membership only. Not DSH's foldSurface: it also folds message projections and throws
 * for one whose plugin is not loaded here (image/offload); projections never change membership.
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
 * §2.5 I8: a call is its occurrence, never its id (a later turn may reuse it). seq of an event naming a call (rootCallId,
 * a tool/result's toolCallId) → seq of the nearest preceding tool/call with that id.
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

/** The originals plus their log-only pairs, in seq order (§2.2 `covered`). */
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

/** §2.2: `{covered, boundary, after}`, or undefined when nothing new is eligible. `previous` is every earlier generation's coverage. */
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
    // Only this generation's ranges (a manifest never copies earlier ones; steps.js lineageOf unites them).
    after: {
      sources: mergeRanges(refs.map(({ sessionId, seq }) => ({ sessionId, fromSeq: seq, toSeq: seq }))),
      lastCompactionId: latest.compactionId,
    },
  }
}
