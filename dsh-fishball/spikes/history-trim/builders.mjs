/**
 * Spike-quality pure builders for G0 (not the B2/B3 implementation): an importer-shaped archive log
 * and a successor seed cut from a frozen compacted log. They exist to ask DSH whether it accepts
 * such logs; the real builders follow the contracts in dsh-fishball/packages/core/src/history/.
 */
import { randomUUID } from 'node:crypto'

const SEQ_KEY = /Seqs?$/

/** Importer-shaped events (dsh-deepseek-chat-import conversation.ts LogBuilder): one user and one assistant message per turn. */
export function archiveEvents(turns, { modelSource, time, title }) {
  const events = []
  const add = (event) => { events.push({ ...event, seq: events.length, time }); return events.length - 1 }
  turns.forEach((entry, index) => {
    const turn = index + 1
    const step = 1
    add({ type: 'turn/start', data: { turn } })
    add({ type: 'step/start', data: { turn, step } })
    // An empty system head holds surface node 0 (the importer's rule, conversation.ts).
    if (turn === 1) add({ type: 'system/message', data: { turn, step, message: { id: randomUUID(), role: 'system', content: [], source: { kind: 'system-prompt' } } }, surfaceOp: 'append' })
    add({ type: 'user/message', data: { id: randomUUID(), role: 'user', content: [{ type: 'text', text: entry.user }], source: { kind: 'user' } }, surfaceOp: 'append' })
    add({ type: 'assistant/message', data: { turn, step, message: { id: randomUUID(), role: 'assistant', content: entry.assistant.map((text) => ({ type: 'text', text })), source: { kind: 'model', ...modelSource } }, stream: [] }, surfaceOp: 'append' })
    add({ type: 'step/end', data: { turn, step } })
    add({ type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
    if (turn === 1 && title) add({ type: 'session/title', data: { title, messageSeqs: [], source: { kind: 'user' } } })
  })
  return events
}

/** Replace every seq-valued field (`*Seq`, `*Seqs`) through `map`; unmapped references are reported, not guessed. */
function remap(value, map, unmapped, pathName) {
  if (Array.isArray(value)) return value.map((item, i) => remap(item, map, unmapped, pathName + '[' + i + ']'))
  if (value === null || typeof value !== 'object') return value
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (SEQ_KEY.test(key) && (typeof item === 'number' || Array.isArray(item))) {
      const one = (seq) => { if (typeof seq !== 'number') return seq; if (map.has(seq)) return map.get(seq); unmapped.push(pathName + '.' + key + '=' + seq); return seq }
      out[key] = Array.isArray(item) ? item.map(one) : one(item)
    } else {
      out[key] = remap(item, map, unmapped, pathName + '.' + key)
    }
  }
  return out
}

/** The turn each event belongs to (between its turn/start and turn/end), or null outside any turn. */
function turnIndex(frozen) {
  const of = new Map()
  let open = null
  for (const e of frozen) {
    if (e.type === 'turn/start') open = e.data.turn
    of.set(e.seq, open)
    if (e.type === 'turn/end') open = null
  }
  return of
}

/**
 * Successor seed from a frozen log whose newest completed compaction is the boundary. Stored V4 logs
 * number turns densely from 1, keep the system head inside an open turn and step, and keep every
 * message inside its turn and step (dsh-session-format-v3-to-v4 relationships.ts); a compaction may
 * split a turn (it shadowed a turn's user message and kept its reply). So the seed is: the
 * non-surface prelude before turn 1; turn 1 holding only a fresh empty system head; the checkpoint as
 * an ordinary append outside any turn (where compaction wrote it); then every turn that still has a
 * live surface node, whole envelope with its live nodes only (a tool call only with its carried
 * result); then the non-turn events after the checkpoint. Compaction and title records are left out.
 * Turns are renumbered from 2, seqs re-sequenced, seq references remapped (unmapped ones reported).
 */
export function successorEvents(frozen, { surfaceNodes }) {
  const checkpoint = frozen.findLast((e) => e.type === 'user/message' && e.surfaceOp?.op === 'replace')
  if (checkpoint === undefined) throw new Error('no compaction checkpoint in the frozen log')
  const { startSeq, endSeq } = checkpoint.surfaceOp
  const live = new Set(surfaceNodes)
  const turnOf = turnIndex(frozen)
  const firstTurn = frozen.find((e) => e.type === 'turn/start')?.seq ?? frozen.length
  const omitted = new Set(['compaction/start', 'compaction/summary', 'compaction/end', 'session/title', 'session/title-llm-request'])
  const isSurface = (e) => 'surfaceOp' in e
  const headSeq = frozen.find((e) => e.type === 'system/message' && live.has(e.seq))?.seq
  const carriedTurns = new Set(frozen.filter((e) => isSurface(e) && live.has(e.seq) && e.seq !== headSeq && e !== checkpoint && turnOf.get(e.seq) !== null).map((e) => turnOf.get(e.seq)))
  const resultCalls = new Set(frozen.filter((e) => e.type === 'tool/result' && live.has(e.seq)).map((e) => e.data.message.toolCallId))
  const keep = (e) => {
    if (e === checkpoint || omitted.has(e.type) || e.seq < firstTurn) return false
    const turn = turnOf.get(e.seq)
    if (turn === null) return e.seq > checkpoint.seq && (!isSurface(e) || live.has(e.seq))
    if (!carriedTurns.has(turn)) return false
    if (e.type === 'tool/call') return resultCalls.has(e.data.callId)
    return !isSurface(e) || live.has(e.seq)
  }
  const prelude = frozen.filter((e) => e.seq < firstTurn && !isSurface(e))
  const tail = frozen.filter(keep)
  const headTurn = 1
  const turnMap = new Map([...carriedTurns].sort((a, b) => a - b).map((turn, i) => [turn, headTurn + 1 + i]))
  const time = checkpoint.time
  const head = [
    { type: 'turn/start', data: { turn: headTurn } },
    { type: 'step/start', data: { turn: headTurn, step: 1 } },
    { type: 'system/message', data: { turn: headTurn, step: 1, message: { id: randomUUID(), role: 'system', content: [], source: { kind: 'system-prompt' } } }, surfaceOp: 'append' },
    { type: 'step/end', data: { turn: headTurn, step: 1 } },
    { type: 'turn/end', data: { turn: headTurn, reason: { kind: 'completed' } } },
  ].map((e) => ({ ...e, time, origin: null }))
  const carried = [...prelude.map((e) => ({ ...e, origin: e.seq })), ...head, { ...checkpoint, origin: checkpoint.seq }, ...tail.map((e) => ({ ...e, origin: e.seq }))]
  const map = new Map(carried.filter((e) => e.origin !== null).map((e) => [e.origin, carried.indexOf(e)]))
  const unmapped = []
  const events = carried.map((e, index) => {
    const { seq, origin, surfaceOp, sourceEventSeqs, data, ...rest } = e
    const renumbered = data && typeof data.turn === 'number' && origin !== null ? { ...data, turn: turnMap.get(data.turn) ?? data.turn } : data
    const out = { ...rest, data: origin === null ? data : remap(renumbered, map, unmapped, '#' + origin), seq: index }
    if (e.origin === checkpoint.seq) return { ...out, surfaceOp: 'append' }
    return { ...out, ...(surfaceOp === undefined ? {} : { surfaceOp: remap(surfaceOp, map, unmapped, '#' + origin) }), ...(sourceEventSeqs === undefined ? {} : { sourceEventSeqs: remap({ sourceEventSeqs }, map, unmapped, '#' + origin).sourceEventSeqs }) }
  })
  return { events, seqMap: carried.map((e, index) => ({ successorSeq: index, sourceSeq: e.origin })), turnMap: Object.fromEntries(turnMap), unmapped, replaced: { startSeq, endSeq } }
}
