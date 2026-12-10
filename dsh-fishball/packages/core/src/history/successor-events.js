/**
 * The successor's seed log (docs/design/history-trim/ARCHITECTURE.md §2.2 `successorEvents`, §2.4
 * "Successor events"; block B3). Pure: the frozen manager log in, the successor's events and its SeqMap
 * out. SessionStore.stage runs DSH's stored-V4 check and Session.create before anything is written.
 *
 * Layout (G0-2: stored V4 numbers turns densely from 1 and keeps the system head inside turn 1):
 * 1. the policies, through DSH's own writers (setSandboxMode, setApprovalPolicy), as session.js configures;
 * 2. turn 1: an empty system head (node 0), then copies of the request header (and route context) in force
 *    at the cut, so recorded selection, retries' provider and developer `headerSeq` still resolve, and the
 *    session state from before the cut (HISTORY.successor.reseed: goal changes, the todo list, the working
 *    directory; owner Q11: only the context is slimmed); after turn 1 its title, historyTitle of its creation time;
 * 3. the model selection, after those copies, so it stays the newest choice (session.js recordedSelection);
 * 4. the inbox still pending at the cut, as one splice per target: DSH refuses to resume a log whose
 *    splices do not fold (dsh-agent-loop inbox.ts), and a claim in the tail may take a message queued
 *    before the cut;
 * 5. the tail: every event from the cut on, turns renumbered from 2. Current surface nodes are written
 *    as appends of their projected messages (image offload applied); a pruned tool/result stands at its
 *    original's position; the checkpoint (any other replacement) goes before the turn holding the next
 *    kept node. Compaction may split a turn (owner message shadowed, reply kept) but never separates a
 *    tool/result from its call, so a tool/call travels only with its carried result.
 * Direct replies: a fresh cutover for the new id where the source's stood (legacy turns stay before it),
 * then markers chosen by direct-reply.js's own turnReducer, so installDirectReplies({existingOnly}) accepts
 * the log. They equal the source's markers except for a split turn: its eligible owner message was
 * compacted away, so the reducer, like installDirectReplies, no longer selects its reply.
 *
 * Identity: seqMap.seqs lists the events copied at their own position, under coverage.js's SourceRefs
 * (original identity across generations). Synthetic events and relocated copies (head header and
 * context, the checkpoint) are not listed, which keeps the map monotone, as rebind.js successorSeqOf
 * needs. On a second rotation those refs name the first session, not the frozen one, so rebind gets
 * physicalSeqMap(seqMap, origin), whose refs name the frozen log's own seqs.
 */
import { foldSurface, isSurfaceEvent } from '@deepseek-ai/dsh-session'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import { DIRECT, turnReducer } from '../manager/direct-reply.js'
import { HISTORY } from './constants.js'
import { callRoots, sourceRefs } from './coverage.js'
import { HistoryError } from './errors.js'
import { historyTitle, titleData } from './archive-events.js'

const { event: EVENT, successor: HEAD, archive: ARCHIVE } = HISTORY

/** B3's own DSH vocabulary (dsh-session, dsh-agent, dsh-agent-loop, dsh-compaction-image-offload on 0.2.2-rc.3). */
const SUCCESSOR = Object.freeze({
  /**
   * Never carried: compaction brackets and titles cite shadowed nodes; end-seed markers and delivery
   * watermarks belong to the source's processes and id; image offload is applied to the messages; the
   * direct-reply records are written fresh for the new id.
   */
  dropped: Object.freeze([
    EVENT.compactionStart, EVENT.compactionSummary, EVENT.compactionEnd, 'compaction/prune', EVENT.sessionTitle,
    'session/title-llm-request', EVENT.endSeed, 'session-log-deepseek/delivery-accepted', 'image/offload', DIRECT.cutover, DIRECT.reply,
  ]),
  header: 'request/header',
  context: 'request/context',
  model: 'model/selection',
  inbox: 'agent/inbox/spliced',
  developer: 'developer/message',
  /** Data fields naming one earlier seq of the same log (developer/message, command/done). */
  seqFields: Object.freeze(['headerSeq', 'sourceEventSeq']),
  reason: Object.freeze({ fold: 'surface-fold', cutover: 'no-cutover' }),
})

const refKey = ({ sessionId, seq }) => JSON.stringify([sessionId, seq])
/** A user/message's data is its message; every other surface event nests it under `message`. */
const messageOf = ({ type, data }) => (type === EVENT.userMessage ? data : data.message)
const withMessage = ({ type, data }, message) => (type === EVENT.userMessage ? message : { ...data, message })

function foldOf(frozen, projections) {
  try {
    return foldSurface(frozen, projections)
  } catch (error) {
    throw new HistoryError(HISTORY.logCode.invalidLog, SUCCESSOR.reason.fold, error)
  }
}

/** The frozen log's own cutover: its first record (installDirectReplies refuses a second). */
function cutoverOf(frozen, sessionId) {
  const data = frozen.find(({ type }) => type === DIRECT.cutover)?.data
  if (data?.version !== DIRECT.version || data.sessionId !== sessionId) throw new HistoryError(HISTORY.logCode.invalidLog, SUCCESSOR.reason.cutover)
  return data
}

/** Each seq's open turn (its turn/start and turn/end included), each turn's start and the turn/end seqs. */
function turnsOf(frozen) {
  const at = []
  const starts = new Map()
  const ends = []
  let open = null
  for (const { type, seq, data } of frozen) {
    if (type === EVENT.turnStart) starts.set(open = data.turn, seq)
    at.push(open)
    if (type === EVENT.turnEnd) {
      ends.push(seq)
      open = null
    }
  }
  return { at, starts, ends }
}

/**
 * The current surface after node 0: nodes kept at a log position (`kept`: position → live seq), the
 * replacements that have none (`detached`: emission seq → live seqs), and the first tail seq (`cut`).
 */
function tailOf(frozen, fold, turns) {
  const shadowed = new Map(fold.replacements.map(({ seq, shadowedSeqs }) => [seq, shadowedSeqs]))
  // DSH lets a tool/result replacement rewrite exactly one tool/result's content (surface.ts).
  const placeOf = (seq) => (frozen[seq].type === EVENT.toolResult && shadowed.has(seq) ? placeOf(shadowed.get(seq)[0]) : seq)
  const headless = frozen[fold.nodes[0]]?.type === EVENT.systemMessage ? fold.nodes.slice(1) : fold.nodes
  const startOf = (seq) => (turns.at[seq] === null ? seq : turns.starts.get(turns.at[seq]))
  const kept = new Map()
  const detached = new Map()
  let pending = []
  let lastTurn
  for (const seq of headless) {
    const place = placeOf(seq)
    if (shadowed.has(place)) {
      pending.push(seq)
      continue
    }
    kept.set(place, seq)
    // Before the turn's start, unless that turn is already under way (a compaction inside a turn).
    if (pending.length > 0) detached.set(turns.at[place] === lastTurn ? place : startOf(place), pending)
    pending = []
    lastTurn = turns.at[place]
  }
  detached.set(frozen.length, pending)
  const first = Math.min(...kept.keys())
  const start = first === Infinity ? first : startOf(first)
  // Outside-turn events after the last dropped turn belong to the tail (the next turn's queued input).
  const dropped = turns.ends.findLast((seq) => seq < start)
  const cut = dropped === undefined ? Math.min(start, turns.starts.values().next().value ?? start) : dropped + 1
  return { kept, detached, cut: Math.min(cut, frozen.length) }
}

/**
 * The session state before the cut that turn 1 re-seeds (owner, Q11: everything but the context carries
 * over): every event of HEAD.reseed.all and the last of each HEAD.reseed.latest type.
 */
function reseededBefore(before) {
  const latest = HEAD.reseed.latest.map((type) => before.findLast((event) => event.type === type)).filter((event) => event !== undefined)
  return [...before.filter(({ type }) => HEAD.reseed.all.includes(type)), ...latest]
}

/** State in force at the cut that the head re-seeds: header copies, the route context, session state, the pending inbox. */
function stateAt(frozen, cut, kept) {
  const before = frozen.slice(0, cut)
  const cited = [...kept.values()].map((seq) => frozen[seq].data).filter((data) => data.headerSeq < cut).map(({ headerSeq }) => headerSeq)
  const inForce = before.findLast(({ type }) => type === SUCCESSOR.header)?.seq
  const headers = [...new Set([...cited, ...(inForce === undefined ? [] : [inForce])])].sort((a, b) => a - b)
  const inbox = {}
  for (const { type, data } of before) {
    if (type === SUCCESSOR.inbox) inbox[data.target] = (inbox[data.target] ?? []).toSpliced(data.start, data.removedCount ?? 0, ...data.inserted)
  }
  return {
    // In log order: a fold that reads one kind beside another (plan mode's activeAtLastHeader at each request/header)
    // replays the source's sequence (review P2-B).
    copies: [...headers.map((seq) => frozen[seq]), ...before.filter(({ type }) => type === SUCCESSOR.context).slice(-1), ...reseededBefore(before)]
      .sort((a, b) => a.seq - b.seq),
    inbox: Object.entries(inbox).filter(([, messages]) => messages.length > 0),
  }
}

/** The successor's log under construction: seqs, turn renumbering, references and the reply reducer. */
class SuccessorLog {
  constructor(sessionId, refOf, time) {
    Object.assign(this, { sessionId, refOf, time, events: [], seqs: [], turns: new Map(), moved: new Map(), reducer: turnReducer(), lastTurn: HEAD.headTurn })
  }

  /** @returns the turn the reducer closed with this event, if any */
  add(type, data, extra = {}, time = this.time) {
    const event = { type, seq: this.events.length, time, data, ...extra }
    this.events.push(event)
    return this.reducer.observe(event)
  }

  record(type, data) { return this.add(type, data, { ignorable: true }) }

  /** Copy a frozen event (with a replacing payload for a surface node), remapping turn and seq references. */
  copy(event, { data = event.data, surface = false, listed = true } = {}) {
    if (event.type === EVENT.turnStart) this.turns.set(event.data.turn, ++this.lastTurn)
    const sources = event.sourceEventSeqs?.map((seq) => this.moved.get(seq)).filter((seq) => seq !== undefined)
    const extra = { ...(surface ? { surfaceOp: HISTORY.surface.append } : {}), ...(event.ignorable ? { ignorable: true } : {}), ...(sources?.length ? { sourceEventSeqs: sources } : {}) }
    this.moved.set(event.seq, this.events.length)
    if (listed) this.seqs.push({ successorSeq: this.events.length, source: this.refOf(event.seq) })
    return this.add(event.type, this.#remap(data), extra, event.time)
  }

  #remap(data) {
    const out = { ...data }
    if (typeof data.turn === 'number' && this.turns.has(data.turn)) out.turn = this.turns.get(data.turn)
    for (const field of SUCCESSOR.seqFields) {
      if (!(field in data)) continue
      if (this.moved.has(data[field])) out[field] = this.moved.get(data[field])
      else delete out[field]
    }
    return out
  }

  /** Turn 1: the empty system head in its own step, then the request state in force. */
  head(copies) {
    const turn = HEAD.headTurn
    const step = HEAD.headStep
    this.add(EVENT.turnStart, { turn })
    this.add(DIRECT.stepStart, { turn, step })
    const id = this.sessionId + ARCHIVE.messageIdSeparator + this.events.length
    this.add(EVENT.systemMessage, { turn, step, message: { id, role: ARCHIVE.role.system, content: [], source: { kind: HEAD.systemSource } } }, { surfaceOp: HISTORY.surface.append })
    this.add(DIRECT.stepEnd, { turn, step })
    for (const event of copies) this.copy(event, { listed: false })
    this.add(EVENT.turnEnd, { turn, reason: { kind: DIRECT.completed } })
    // Its own start as the title (owner, Q11): the source's titles are dropped, never derived.
    this.add(EVENT.sessionTitle, titleData(historyTitle(this.createdAt)))
  }

  /** The fresh cutover at its own seq, after the turns that stay legacy (installDirectReplies' checks). */
  cutover() {
    this.cutoverSeq = this.events.length
    this.record(DIRECT.cutover, { version: DIRECT.version, sessionId: this.sessionId, afterSeq: this.cutoverSeq, lastLegacyTurn: this.reducer.lastTurn })
  }

  /** A completed direct turn the reducer selects gets its marker right after its turn/end. */
  mark(closed) {
    if (closed?.assistantSeq !== undefined && this.cutoverSeq !== undefined && closed.startSeq > this.cutoverSeq) {
      this.record(DIRECT.reply, { turn: closed.turn, assistantSeq: closed.assistantSeq })
    }
  }
}

/**
 * @param {object[]} frozen  the complete frozen manager log, seq contiguous from 0
 * @param {{sessionId: string, origin: {sessionId: string, seqMap?: object}, policies: {sandbox: string, approval: string},
 *   model?: {provider: string, model: string, reasoningEffort?: string}, projections?: object[], createdAt?: number}} options
 *   `createdAt` the successor header's createdAt, which its title shows (default: the cut event's time)
 *   `sessionId` the successor's id; `origin` the frozen log's identity (B1); `projections` DSH's message
 *   projection definitions (`ctx.sessions.messageProjections`), needed for plugin events such as image/offload
 * @returns {{events: object[], seqMap: object}} seqMap: SeqMapSchema
 * @throws {HistoryError} logCode.invalidLog when DSH's surface fold rejects the log or it has no cutover of its own
 */
export function successorEvents(frozen, { sessionId, origin, policies, model, projections = [], createdAt }) {
  const fold = foldOf(frozen, projections)
  const source = cutoverOf(frozen, origin.sessionId)
  const { kept, detached, cut } = tailOf(frozen, fold, turnsOf(frozen))
  const state = stateAt(frozen, cut, kept)
  const log = new SuccessorLog(sessionId, sourceRefs(origin), (frozen[cut] ?? frozen.at(-1)).time)
  // The title's start: the successor's creation (its header's createdAt), else the cut's own time.
  log.createdAt = createdAt ?? log.time
  // DSH's own writers; each appends its one event to the session it is given.
  const writer = { append: (type, data) => log.add(type, data) }
  setSandboxMode(writer, policies.sandbox)
  setApprovalPolicy(writer, policies.approval)
  log.head(state.copies)
  if (model !== undefined) log.add(SUCCESSOR.model, model)
  for (const [target, inserted] of state.inbox) log.add(SUCCESSOR.inbox, { target, start: 0, inserted })

  const roots = callRoots(frozen)
  // A tool call, and a nested program dispatch under it (rootCallId), travels only with its carried result
  // (review P2-10), matched by occurrence (I6): a compacted root's nested message_user send is archived, never shown twice.
  const calls = new Set([...kept.keys()].filter((place) => frozen[place].type === EVENT.toolResult).map((place) => roots.get(place)))
  const carried = (event) => !SUCCESSOR.dropped.includes(event.type) && !isSurfaceEvent(event)
    && (event.type !== EVENT.toolCall || calls.has(event.seq))
    && (event.data?.rootCallId === undefined || calls.has(roots.get(event.seq)))
  /** A current node as an append of its projected message, at `place`'s position and under its identity. */
  const node = (seq, place = seq) => {
    const live = frozen[seq]
    const message = withMessage(live, fold.projectedMessages.get(seq) ?? messageOf(live))
    log.copy(frozen[place], { data: message, surface: true, listed: kept.get(place) === seq })
  }
  for (let seq = cut; seq <= frozen.length; seq++) {
    if (log.cutoverSeq === undefined && seq > source.afterSeq) log.cutover()
    for (const live of detached.get(seq) ?? []) node(live)
    const event = frozen[seq]
    if (kept.has(seq)) node(kept.get(seq), seq)
    else if (event !== undefined && carried(event)) log.mark(log.copy(event))
  }
  return { events: log.events, seqMap: { seqs: log.seqs, turns: [...log.turns].map(([sourceTurn, successorTurn]) => ({ sourceTurn, successorTurn })) } }
}

/**
 * The SeqMap with every source rewritten to the frozen log's own seq (carried events through the inverted
 * `origin.seqMap`). rebind.js successorSeqOf maps only entries that name the session being replaced, so B6
 * hands this one to RebindRegistry.rebind, while seqmap.json keeps original identity for coverage.
 * @param {object} seqMap  successorEvents' map
 * @param {{sessionId: string, seqMap?: object}} origin  the frozen log's identity
 */
export function physicalSeqMap({ seqs, turns }, { sessionId, seqMap }) {
  const physical = new Map(seqMap?.seqs.map(({ successorSeq, source }) => [refKey(source), successorSeq]))
  return { seqs: seqs.map(({ successorSeq, source }) => ({ successorSeq, source: { sessionId, seq: physical.get(refKey(source)) ?? source.seq } })), turns }
}
