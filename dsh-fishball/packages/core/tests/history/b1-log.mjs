/**
 * A tiny synthetic DSH log builder for the B1 builder tests (b1-coverage.mjs, b1-projection.mjs).
 * Events get contiguous seq from 0 and increasing time; surface events carry surfaceOp and the builder
 * keeps the current surface nodes, so a replace names a current range and cites every node it shadows
 * (DSH surface rules). The system head (node 0) is never replaced. valid() runs DSH's own Session.create
 * over the log, so a fixture shape mistake fails as a fixture error, not as a finding.
 *
 * Shapes follow DSH 0.2.2-rc.3 (dsh-session types.ts, dsh-compaction-basic region.ts) and the Fishball
 * records the history-trim spec names (ARCHITECTURE.md §2.2 "B1 builders").
 */
import { importDsh } from 'fishball-test-helpers/dsh'

/** Fixture vocabulary: one place for every value the B1 fixtures use. */
export const FIX = Object.freeze({
  session: 'sess-b1',
  /** An earlier generation a SeqMap carries events from, and a session id sorting before both. */
  carriedFrom: 'sess-b0',
  sortsFirst: 'sess-a0',
  t0: 1765000000000,
  dt: 1000,
  model: Object.freeze({ provider: 'fake', model: 'fake-model' }),
  callPrefix: 'call-',
  messagePrefix: 'm-',
  subCallSeparator: '/',
  foreignCompaction: 'cmp-foreign',
  compactionError: 'compaction failed',
  pruned: '[pruned]',
  summary: 'summary of earlier work',
  toolOk: 'ok',
  completed: 'completed',
  event: Object.freeze({
    turnStart: 'turn/start', turnEnd: 'turn/end', stepStart: 'step/start', stepEnd: 'step/end',
    system: 'system/message', user: 'user/message', assistant: 'assistant/message', attempt: 'assistant/attempt',
    call: 'tool/call', result: 'tool/result', ptcStart: 'tool/ptc-dispatch-start', ptc: 'tool/ptc-dispatch',
    compactionStart: 'compaction/start', compactionSummary: 'compaction/summary', compactionEnd: 'compaction/end',
    marker: 'plugin:fishball/direct-reply', cutover: 'plugin:fishball/direct-reply-cutover',
  }),
  append: 'append',
  replace: 'replace',
  cutoverVersion: 1,
  /** Source kinds of user-role messages (DSH, Fishball core). */
  source: Object.freeze({
    owner: Object.freeze({ kind: 'user' }),
    principal: Object.freeze({ kind: 'user', rpcId: 'rpc-2', principal: Object.freeze({ kind: 'agent', id: 'other' }) }),
    retry: Object.freeze({ kind: 'retry', rpcId: 'rpc-1' }),
    connector: Object.freeze({ kind: 'fishball-event', events: Object.freeze([Object.freeze({ key: 'evt-1' })]) }),
    notice: Object.freeze({ kind: 'fishball-notice', form: 'plugin', pluginId: 'fishball-pending-requests' }),
    mail: Object.freeze({ kind: 'fishball-notice', form: 'plugin', pluginId: 'fishball-mail-triage' }),
    reminder: Object.freeze({ kind: 'schedule' }),
    system: Object.freeze({ kind: 'system-prompt' }),
    checkpoint: 'compact-checkpoint',
    model: 'model',
    tool: 'tool',
  }),
  /** Message tool names (message-tools.js MESSAGE_TOOL) and unrelated tools. */
  tool: Object.freeze({ send: 'message_user', argument: 'message', meta: 'fishballMessage', other: 'read_file', program: 'run_code' }),
  error: Object.freeze({
    retracted: Object.freeze({ name: 'ToolError', code: 'UNKNOWN_TOOL' }),
    failed: Object.freeze({ name: 'ToolError', code: 'TOOL_FAILED' }),
  }),
  image: Object.freeze({ type: 'image', attachment: Object.freeze({ id: 'att-1', mediaType: 'image/png', bytes: 3, width: 1, height: 1 }) }),
})

/** How a compaction bracket ends (decision-table inputs). */
export const BRACKET = Object.freeze({
  completed: Object.freeze({ start: true, checkpoint: true, end: true }),
  failedAfterCheckpoint: Object.freeze({ start: true, checkpoint: true, end: true, error: true }),
  failed: Object.freeze({ start: true, end: true, error: true }),
  aborted: Object.freeze({ start: true, end: true }),
  open: Object.freeze({ start: true }),
  foreign: Object.freeze({ end: true, foreign: true }),
})

const E = FIX.event
/** A string becomes one text block; an array is used as the content as is. */
export const blocks = (content) => typeof content === 'string' ? [{ type: 'text', text: content }] : content
export const text = (value) => ({ type: 'text', text: value })
/** Inclusive seq range. */
export const span = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

export class Log {
  events = []
  nodes = []
  turn = 0
  step = 0
  calls = 0

  get next() { return this.events.length }
  at() { return { turn: this.turn, step: this.step } }
  id() { return FIX.messagePrefix + this.next }
  timeOf(seq) { return this.events[seq].time }
  /** Every seq from 'from' through the last event. */
  since(from) { return span(from, this.next - 1) }

  push(type, data, extra = {}) {
    const seq = this.next
    this.events.push({ type, seq, time: FIX.t0 + seq * FIX.dt, data, ...extra })
    return seq
  }
  append(type, data) {
    const seq = this.push(type, data, { surfaceOp: FIX.append })
    this.nodes.push(seq)
    return seq
  }
  /** Current surface nodes from startSeq through endSeq (never the head). */
  shadowable(startSeq, endSeq) {
    const from = this.nodes.indexOf(startSeq)
    const to = this.nodes.indexOf(endSeq)
    if (from < 1 || to < from) throw new Error('fixture: ' + startSeq + '..' + endSeq + ' is not a current surface range after the head')
    return this.nodes.slice(from, to + 1)
  }
  replace(type, data, startSeq, endSeq, cites = []) {
    const shadowed = this.shadowable(startSeq, endSeq)
    const seq = this.push(type, data, { surfaceOp: { op: FIX.replace, startSeq, endSeq }, sourceEventSeqs: [...cites, ...shadowed] })
    this.nodes.splice(this.nodes.indexOf(startSeq), shadowed.length, seq)
    return seq
  }
  record(type, data) { return this.push(type, data, { ignorable: true }) }

  turnStart() { this.turn += 1; this.step = 0; return this.push(E.turnStart, { turn: this.turn }) }
  turnEnd() { return this.push(E.turnEnd, { turn: this.turn, reason: { kind: FIX.completed } }) }
  stepStart() { this.step += 1; return this.push(E.stepStart, this.at()) }
  stepEnd() { return this.push(E.stepEnd, this.at()) }
  head() { return this.append(E.system, { ...this.at(), message: { id: this.id(), role: 'system', content: [], source: FIX.source.system } }) }
  user(content, source = FIX.source.owner) { return this.append(E.user, { id: this.id(), role: 'user', content: blocks(content), source }) }
  say(content) {
    const message = { id: this.id(), role: 'assistant', content: blocks(content), source: { kind: FIX.source.model, ...FIX.model } }
    return this.append(E.assistant, { ...this.at(), message, stream: [] })
  }
  attempt() { return this.push(E.attempt, { ...this.at(), stream: [] }) }
  /** The tool-call block of the next call(), for the assistant message that requests it. */
  callBlock(name, args) { return { type: 'tool-call', id: FIX.callPrefix + (this.calls + 1), name, arguments: JSON.stringify(args) } }
  /** A model tool call (raw JSON-string arguments); returns its seq and callId. */
  call(name, args) {
    const callId = FIX.callPrefix + ++this.calls
    return { callId, seq: this.push(E.call, { ...this.at(), callId, name, arguments: JSON.stringify(args) }) }
  }
  result(callId, { content = FIX.toolOk, isError, error, meta } = {}) {
    const message = { id: this.id(), role: 'tool', toolCallId: callId, content: blocks(content), source: { kind: FIX.source.tool, callId }, ...(isError ? { isError: true } : {}) }
    return this.append(E.result, { ...this.at(), message, ...(error ? { error } : {}), ...(meta === undefined ? {} : { meta }) })
  }
  /** The pruner's replacement copy of one tool/result (same data and meta, pruned content). */
  prune(seq) {
    const data = this.events[seq].data
    return this.replace(E.result, { ...data, message: { ...data.message, content: blocks(FIX.pruned) } }, seq, seq)
  }
  /** A nested program dispatch under rootCallId: its start, and its settlement unless settled is false. */
  ptc(rootCallId, name, args, { settled = true, isError = false, meta } = {}) {
    const ids = { rootCallId, parentCallId: rootCallId, subCallId: rootCallId + FIX.subCallSeparator + this.next, name, arguments: args }
    const start = this.push(E.ptcStart, ids)
    if (!settled) return { start }
    return { start, done: this.push(E.ptc, { ...ids, isError, content: blocks(FIX.toolOk), ...(meta === undefined ? {} : { meta }) }) }
  }
  cutover(patch = {}) {
    return this.record(E.cutover, { version: FIX.cutoverVersion, sessionId: FIX.session, afterSeq: this.next, lastLegacyTurn: this.turn, ...patch })
  }
  marker(assistantSeq, turn = this.turn) { return this.record(E.marker, { turn, assistantSeq }) }

  /** One compaction bracket of kind (BRACKET); with a checkpoint it replaces range [startSeq, endSeq]. */
  compaction(compactionId, kind, range) {
    const out = {}
    const id = kind.foreign ? FIX.foreignCompaction : compactionId
    if (kind.start) out.start = this.push(E.compactionStart, { compactionId: id, turn: this.turn })
    if (kind.checkpoint) {
      const shadowedSeqs = this.shadowable(...range)
      out.summary = this.push(E.compactionSummary, {
        compactionId: id, summary: FIX.summary, shadowedRange: { start: range[0], end: range[1] }, shadowedSeqs, shadowedTokenCount: 0, ...FIX.model,
      })
      const checkpoint = { id: this.id(), role: 'user', content: blocks(FIX.summary), source: { kind: FIX.source.checkpoint, compactionId: id } }
      out.checkpoint = this.replace(E.user, checkpoint, range[0], range[1], [out.start, out.summary])
    }
    if (kind.end) out.end = this.push(E.compactionEnd, { compactionId: id, turn: this.turn, ...(kind.error ? { error: FIX.compactionError } : {}) })
    return out
  }

  /** One whole turn: the owner's ask and one step answering it; turn 1 also holds the system head. */
  exchange(ask, answer) {
    const start = this.turnStart()
    this.stepStart()
    const head = this.turn === 1 ? this.head() : undefined
    const user = this.user(ask)
    const reply = this.say(answer)
    this.stepEnd()
    return { start, head, user, reply, end: this.turnEnd() }
  }

  /** The log, after DSH's Session.create accepted it; a refusal is a fixture mistake. */
  async valid() {
    const { Session, SessionId } = await importDsh('dsh-session')
    try { Session.create(SessionId(FIX.session), this.events) } catch (error) { throw new Error('fixture is not a valid DSH log: ' + error.message) }
    return this.events
  }
}

/** A SourceRef of this log (or of another session). */
export const ref = (seq, sessionId = FIX.session) => ({ sessionId, seq })
/** The origin of the log; carried lists [successorSeq, SourceRef] pairs of an earlier generation (the SeqMap). */
export const originOf = (carried) => carried
  ? { sessionId: FIX.session, seqMap: { seqs: carried.map(([successorSeq, source]) => ({ successorSeq, source })), turns: [] } }
  : { sessionId: FIX.session }
/** JSON view: drops undefined members, so an absent and an undefined optional compare equal. */
export const plain = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
