/**
 * Source logs, the requirement-derived expectation and DSH oracles of block B3's area (b3-successor.mjs,
 * HT-SUC). Registration-free. Black box: successor-events.js is never read; its contract is restated in
 * REQ (ARCHITECTURE.md §2.1, §2.2, §2.4 "Successor events", §5.1 HT-SUC; G0-2).
 *
 * - SourceLog: b1-log.mjs's builder plus the manager-log parts B3 reads (prelude, request header and
 *   context, developer tool additions, inbox splices, compactions between turns, metered prunes, image
 *   offload, titles, delivery markers, restarts, another plugin's records).
 * - SCENARIOS: named source logs, each with the successor layout the contract gives for it, written as
 *   rows (headRows, carry, row.*). Rows name source seqs only; expectedSuccessor() turns them into the
 *   exact events and SeqMap (renumbered turns, remapped seq references, projected messages, times).
 * - DSH oracles: storable (stored-V4 check and Session.create), modelContext (deriveMessages without
 *   node 0), directReplies (installDirectReplies with existingOnly), inboxAfter (DSH's inbox fold
 *   restated: dsh-agent-loop does not export it).
 * - tailOracle: the carried source seqs of any log (the T1 generator's), from the contract's cut rule.
 */
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { assertStorable } from 'fishball-test-helpers/session-fixture'
import { FIX, Log, plain, span, text } from './b1-log.mjs'
import { historyTitleOf } from './b2-fixtures.mjs'

/** fishball-core's folder (tests/history/ is two levels below it). */
const CORE = path.join(import.meta.dirname, '..', '..')
const bound = (file) => importBound(path.join(CORE, 'src', file))
export const successorModule = () => bound(path.join('history', 'successor-events.js'))
export const errorsModule = () => bound(path.join('history', 'errors.js'))
export const rebindModule = () => bound(path.join('history', 'rebind.js'))
export const directReplyModule = () => bound(path.join('manager', 'direct-reply.js'))
export const dshSession = () => importRuntime('dsh-session')
/** DSH's image-offload message projection (its package's ./projection export). */
export const imageOffloadProjection = async () => (await importRuntime('dsh-compaction-image-offload', path.join('lib', 'types', 'projection.js'))).imageOffloadProjection

const EVENT = Object.freeze({
  ...FIX.event,
  sandbox: 'sandbox/mode', approval: 'approval/policy', selection: 'model/selection', splice: 'agent/inbox/spliced',
  header: 'request/header', context: 'request/context', developer: 'developer/message', title: 'session/title',
  titleRequest: 'session/title-llm-request', endSeed: 'session/end-seed', delivery: 'session-log-deepseek/delivery-accepted',
  offload: 'image/offload', prune: 'compaction/prune', note: 'plugin:fishball-b3-test/note',
  goal: 'goal/change', todo: 'todo/write', workingDirectory: 'working-directory/change', permission: 'permission/preset',
})

/** The B3 contract as the block's requirements state it (never read from the implementation). */
export const REQ = Object.freeze({
  event: EVENT,
  /** Source events the successor never copies (§2.4 "Not carried"). */
  notCarried: Object.freeze([
    EVENT.compactionStart, EVENT.compactionSummary, EVENT.compactionEnd, EVENT.prune, EVENT.title, EVENT.titleRequest,
    EVENT.endSeed, EVENT.delivery, EVENT.offload, EVENT.cutover, EVENT.marker,
  ]),
  append: 'append',
  headTurn: 1,
  headStep: 1,
  firstCarriedTurn: 2,
  systemRole: 'system',
  systemSource: Object.freeze({ kind: 'system-prompt' }),
  messageIdSeparator: '#',
  /** The head's system/message seq: after the two policy events, turn/start and step/start. */
  systemSeq: 4,
  completed: Object.freeze({ kind: 'completed' }),
  cutoverVersion: 1,
  inboxStart: 0,
  inboxTarget: Object.freeze({ turn: 'next-turn', step: 'next-step' }),
  invalidLog: 'history-invalid-log',
  errorName: 'HistoryError',
  /** DSH's policy values (dsh-sandbox SandboxMode, dsh-user-approval ApprovalPolicy); the manager's pair first. */
  sandbox: Object.freeze(['read-only', 'workspace-write', 'danger-full-access']),
  approval: Object.freeze(['ask', 'never']),
  manager: Object.freeze({ sandbox: 'read-only', approval: 'ask' }),
  model: Object.freeze({ provider: 'fake-b3', model: 'fake-b3-model' }),
  modelWithEffort: Object.freeze({ provider: 'fake-b3', model: 'fake-b3-model', reasoningEffort: 'high' }),
  successorId: 'session-fishball-b3-successor',
  secondId: 'session-fishball-b3-second',
  otherSession: 'sess-b3-other',
  /** Stored V4 header of a staged successor (unseeded root session). */
  storedHeader: Object.freeze({ version: 4, isSeeded: false, delegationDepth: 0 }),
  cwd: '/work/fishball-b3',
  createdAt: FIX.t0,
  /**
   * Owner decision Q11: turn 1 re-seeds the state from before the cut (every event of an 'all' kind, the last
   * of each 'latest' kind, in log order) after the header and context copies; the title follows turn 1.
   */
  reseed: Object.freeze({ all: Object.freeze([EVENT.goal]), latest: Object.freeze([EVENT.todo, EVENT.workingDirectory, EVENT.permission]) }),
  titleSource: Object.freeze({ kind: 'user' }),
})

/**
 * The successor's session/title data (Q6/Q11): 'Fishball：' + its creation time (options.createdAt, the clock read of
 * its header) as ISO 8601 UTC to the second; without createdAt, the time of the event at the cut.
 */
export const titleData = (time) => ({ title: historyTitleOf(time), messageSeqs: [], source: { ...REQ.titleSource } })

/** The Q11 re-seed of a log: source seqs before cut of every 'all' kind and the last of each 'latest' kind, in log order. */
export function reseedSeqs(events, cut) {
  const before = events.slice(0, cut)
  const all = before.filter((e) => REQ.reseed.all.includes(e.type)).map((e) => e.seq)
  const latest = REQ.reseed.latest.map((type) => before.findLast((e) => e.type === type)?.seq).filter((seq) => seq !== undefined)
  return [...all, ...latest].sort((a, b) => a - b)
}

/** Fixture vocabulary of the B3 source logs. */
const DATA = Object.freeze({
  ask: Object.freeze(['plan the week', 'check the board', 'move the shed', 'send the summary', 'tidy the folder', 'review the draft']),
  answer: Object.freeze(['week planned', 'board checked', 'shed moved', 'summary sent', 'folder tidy', 'draft reviewed']),
  calling: 'let me look',
  readArgs: Object.freeze({ path: 'notes.md' }),
  maxTokens: 4096,
  contextWindow: 128000,
  headerReason: Object.freeze({ initial: 'initial', change: 'change' }),
  tool: Object.freeze({ alpha: 'alpha_tool', beta: 'beta_tool', gamma: 'gamma_tool' }),
  developerSource: Object.freeze({ kind: 'tool-catalog' }),
  otherModel: Object.freeze({ provider: 'fake', model: 'fake-other-model' }),
  title: 'Week plan',
  titleProvider: 'fallback',
  titleSource: 'dsh-session-title-llm',
  titlePrompt: 'Name this session.',
  imageCaption: 'see the picture',
  image: Object.freeze({ type: 'image', attachment: Object.freeze({ attachmentId: 'att-b3-1', mediaType: 'image/png', bytes: 3, width: 1, height: 1 }) }),
  note: Object.freeze({ kind: 'unrelated plugin record' }),
  failure: Object.freeze({ kind: 'error', error: Object.freeze({ message: 'provider failed', code: 'RATE_LIMIT' }) }),
  compactionError: 'compaction failed',
  formatVersion: 4,
  tokens: 1,
  queued: 'queued while busy',
  steered: 'next step please',
  compactionId: (n) => 'cmp-b3-' + n,
  /** Message id prefix and first tool-call number of a second-rotation continuation (no id repeats a carried one). */
  continuation: Object.freeze({ prefix: 'r2-', calls: 100 }),
})
const E = EVENT

const toolDef = (name) => ({ name, description: name + ' does one thing', parameters: { type: 'object', properties: {} } })

/** b1-log.mjs's builder with the manager-log parts B3 reads; every helper returns the seqs it wrote. */
export class SourceLog extends Log {
  compactions = 0

  constructor(prefix = FIX.messagePrefix) {
    super()
    this.prefix = prefix
  }

  id() { return this.prefix + this.next }

  /** Continue an existing log (a successor): its events, surface nodes and last turn. */
  static over(events, foldSurface) {
    const log = new SourceLog(DATA.continuation.prefix)
    log.events = structuredClone(events)
    log.nodes = foldSurface(log.events).nodes
    log.turn = Math.max(...log.events.filter((e) => e.type === E.turnStart).map((e) => e.data.turn))
    log.calls = DATA.continuation.calls
    return log
  }

  prelude() {
    this.push(E.sandbox, { mode: REQ.manager.sandbox })
    this.push(E.approval, { policy: REQ.manager.approval })
    return this.push(E.selection, { ...FIX.model })
  }

  /** Opens a turn and its first step (turn 1 also holds the system head) with one input message. */
  open(ask, source = FIX.source.owner) {
    const start = this.turnStart()
    this.stepStart()
    const head = this.turn === 1 ? this.head() : undefined
    return { start, head, user: this.user(ask, source) }
  }

  /** Opens a turn that claims the first queued next-turn message (a splice right after turn/start). */
  openQueued(message) {
    const start = this.turnStart()
    this.splice(REQ.inboxTarget.turn, { removedCount: 1 })
    this.stepStart()
    return { start, user: this.append(E.user, message) }
  }

  /** The final step's answer (when given), then the step and turn end. */
  close(answer) {
    const reply = answer === undefined ? undefined : this.say(answer)
    this.stepEnd()
    return { reply, end: this.turnEnd() }
  }

  /** One tool step (call announced, called, settled; the result cites its call), then the next step opens. */
  toolStep(result = {}, name = FIX.tool.other, args = DATA.readArgs) {
    const assistant = this.say([text(DATA.calling), this.callBlock(name, args)])
    const { callId, seq: call } = this.call(name, args)
    const settled = this.result(callId, result)
    this.events[settled].sourceEventSeqs = [call]
    this.stepEnd()
    this.stepStart()
    return { assistant, call, result: settled }
  }

  header(tools = [toolDef(DATA.tool.alpha)], reason = DATA.headerReason.initial) {
    return this.push(E.header, { header: { config: { ...FIX.model, maxTokens: DATA.maxTokens }, tools }, reason })
  }

  context() { return this.push(E.context, { ...FIX.model, contextWindow: DATA.contextWindow }) }

  developer(toolName, headerSeq) {
    const message = { id: this.id(), role: 'developer', content: [{ type: 'tool-addition', toolName }], source: DATA.developerSource }
    return this.append(E.developer, { ...this.at(), message, headerSeq })
  }

  queued(value) { return { id: this.id(), role: 'user', content: [text(value)], source: FIX.source.owner } }
  splice(target, { removedCount, inserted = [] } = {}) {
    return this.push(E.splice, { target, start: REQ.inboxStart, ...(removedCount === undefined ? {} : { removedCount }), inserted })
  }

  /** A completed compaction between turns (turn null, as the manager's are) replacing [from, to]. */
  between([from, to]) {
    const compactionId = DATA.compactionId(++this.compactions)
    const start = this.push(E.compactionStart, { compactionId, turn: null })
    const summary = this.push(E.compactionSummary, {
      compactionId, summary: [text(FIX.summary)], shadowedRange: { start: from, end: to }, shadowedSeqs: this.shadowable(from, to), shadowedTokenCount: DATA.tokens, ...FIX.model,
    })
    const content = { id: this.id(), role: 'user', content: [text(FIX.summary)], source: { kind: FIX.source.checkpoint, compactionId } }
    const checkpoint = this.replace(E.user, content, from, to, [start, summary])
    return { start, summary, checkpoint, end: this.push(E.compactionEnd, { compactionId, turn: null }) }
  }

  /** A bracket between turns that failed before its checkpoint. */
  failedBracket() {
    const compactionId = DATA.compactionId(++this.compactions)
    this.push(E.compactionStart, { compactionId, turn: null })
    return this.push(E.compactionEnd, { compactionId, turn: null, error: DATA.compactionError })
  }

  /** DSH's tool-result pruner: the metering record, then the replacement copy. */
  meteredPrune(seq) {
    const meter = this.push(E.prune, { shadowedRange: { start: seq, end: seq }, shadowedSeqs: [seq], shadowedTokenCount: DATA.tokens })
    return { meter, replacement: this.prune(seq) }
  }

  offload(targets) { return this.push(E.offload, { targets }) }
  title() { return this.push(E.title, { title: DATA.title, messageSeqs: [], source: FIX.source.owner }) }
  titleRequest(userSeq) {
    const messages = [{ id: this.id(), role: 'user', content: [text(DATA.title)], source: { kind: DATA.titleSource } }]
    return this.push(E.titleRequest, { titleProvider: DATA.titleProvider, messageSeqs: [userSeq], route: { ...FIX.model }, system: DATA.titlePrompt, messages, maxTokens: DATA.maxTokens })
  }
  delivery() { return this.push(E.delivery, { sessionId: FIX.session, sessionFormatVersion: DATA.formatVersion, throughSeq: this.next - 1 }) }
  endSeed() { return this.push(E.endSeed, {}) }
  note() { return this.record(E.note, { ...DATA.note }) }
  selection(model) { return this.push(E.selection, { ...model }) }
  /** Session state events (Q11): a goal change (DSH dsh-goal's change record), a todo list, a working directory, a permission preset. */
  goal(change) { return this.push(E.goal, structuredClone(change)) }
  todo(todos) { return this.push(E.todo, { todos: structuredClone(todos) }) }
  workingDirectory(cwd) { return this.push(E.workingDirectory, { cwd }) }
  permission(preset) { return this.push(E.permission, { preset }) }
  failTurn() {
    this.stepEnd()
    return this.push(E.turnEnd, { turn: this.turn, reason: DATA.failure })
  }
}

// ------------------------------------------------------------------ expected layout rows

/** One successor event per row; seq rows name the source event they come from. */
export const row = Object.freeze({
  /** Copied at its own position (listed in the SeqMap); dataFrom = the pruned replacement whose data it carries. */
  copy: (seq, dataFrom) => ({ kind: 'copy', seq, ...(dataFrom === undefined ? {} : { dataFrom }) }),
  /** A relocated request header or context copy (not listed). */
  moved: (seq) => ({ kind: 'moved', seq }),
  /** The relocated compaction checkpoint (append, no sourceEventSeqs, not listed). */
  checkpoint: (seq) => ({ kind: 'checkpoint', seq }),
  cutover: () => ({ kind: 'cutover' }),
  marker: (assistantSeq) => ({ kind: 'marker', assistantSeq }),
  inbox: (target, inserted) => ({ kind: 'inbox', target, inserted }),
})

/** Policies, head turn 1 (empty system head, header and context copies, Q11 re-seeded state), the title, model, inbox seeds. */
export function headRows({ headers = [], context, reseed = [], inbox = [] } = {}) {
  return [
    { kind: 'sandbox' }, { kind: 'approval' }, { kind: 'turnStart' }, { kind: 'stepStart' }, { kind: 'system' }, { kind: 'stepEnd' },
    ...headers.map(row.moved), ...(context === undefined ? [] : [row.moved(context)]), ...reseed.map(row.moved), { kind: 'turnEnd' },
    { kind: 'title' }, { kind: 'model' }, ...inbox,
  ]
}

const isReplacement = (event) => event.surfaceOp !== undefined && event.surfaceOp !== REQ.append
/**
 * Copy rows for source seqs from..to: events of a not-carried type and replacements (never at their own
 * position) are left out; skip names the shadowed or unpaired events; pruned maps an original
 * tool/result to the replacement whose content it carries.
 */
export function carry(events, from, to, { skip = [], pruned = {} } = {}) {
  return span(from, to)
    .filter((seq) => !REQ.notCarried.includes(events[seq].type) && !isReplacement(events[seq]) && !skip.includes(seq))
    .map((seq) => row.copy(seq, pruned[seq]))
}

/** SourceRef resolver of a log (§2.2 "Identity"). */
export const refOf = (origin) => (seq) => origin.seqMap?.seqs.find((entry) => entry.successorSeq === seq)?.source ?? { sessionId: origin.sessionId, seq }

/**
 * The exact successor the contract describes for rows over frozen: synthetic events at the time of the
 * event at the cut, copies at their own time with turns renumbered from 2 and seq references
 * remapped (unmapped sourceEventSeqs dropped), surface copies as projected appends.
 */
export async function expectedSuccessor(frozen, rows, { sessionId, origin, policies, model, projections, createdAt }) {
  const { foldSurface } = await dshSession()
  const projected = foldSurface(frozen, projections ?? []).projectedMessages
  const live = model === undefined ? rows.filter((r) => r.kind !== 'model') : rows
  const at = new Map()
  const turns = new Map()
  live.forEach((r, seq) => {
    if (r.seq === undefined) return
    at.set(r.seq, seq)
    if (r.kind === 'copy' && frozen[r.seq].type === E.turnStart) turns.set(frozen[r.seq].data.turn, REQ.firstCarriedTurn + turns.size)
  })
  // "Synthetic events take the time of the first tail event": the tail is every event from the cut on,
  // so the event at the cut, even when it is itself not carried (a marker, a compaction start).
  const time = frozen[(await tailOracle(frozen, projections)).cut].time
  let lastTurn = 0
  const copy = (r, seq) => {
    const source = frozen[r.seq]
    const dataSeq = r.dataFrom ?? r.seq
    const message = projected.get(dataSeq)
    let data = structuredClone(frozen[dataSeq].data)
    if (message !== undefined) data = source.type === E.user ? structuredClone(message) : { ...data, message: structuredClone(message) }
    if (typeof data.turn === 'number') data.turn = turns.get(data.turn)
    if (data.headerSeq !== undefined) data.headerSeq = at.get(data.headerSeq)
    if (data.sourceEventSeq !== undefined) data.sourceEventSeq = at.get(data.sourceEventSeq)
    const refs = (source.sourceEventSeqs ?? []).filter((s) => at.has(s)).map((s) => at.get(s))
    return {
      type: source.type, seq, time: source.time, data,
      ...(source.surfaceOp === undefined ? {} : { surfaceOp: REQ.append }),
      ...(refs.length === 0 ? {} : { sourceEventSeqs: refs }),
      ...(source.ignorable === true ? { ignorable: true } : {}),
    }
  }
  const head = { turn: REQ.headTurn, step: REQ.headStep }
  const build = (r, seq) => {
    const synthetic = (type, data, extra = {}) => ({ type, seq, time, data, ...extra })
    switch (r.kind) {
      case 'copy': return copy(r, seq)
      case 'moved': return { type: frozen[r.seq].type, seq, time: frozen[r.seq].time, data: structuredClone(frozen[r.seq].data) }
      case 'checkpoint': return { type: frozen[r.seq].type, seq, time: frozen[r.seq].time, data: structuredClone(frozen[r.seq].data), surfaceOp: REQ.append }
      case 'sandbox': return synthetic(E.sandbox, { mode: policies.sandbox })
      case 'approval': return synthetic(E.approval, { policy: policies.approval })
      case 'turnStart': return synthetic(E.turnStart, { turn: REQ.headTurn })
      case 'stepStart': return synthetic(E.stepStart, { ...head })
      case 'system': return synthetic(E.system, { ...head, message: { id: sessionId + REQ.messageIdSeparator + seq, role: REQ.systemRole, content: [], source: { ...REQ.systemSource } } }, { surfaceOp: REQ.append })
      case 'stepEnd': return synthetic(E.stepEnd, { ...head })
      case 'turnEnd': return synthetic(E.turnEnd, { turn: REQ.headTurn, reason: { ...REQ.completed } })
      case 'title': return synthetic(E.title, titleData(createdAt ?? time))
      case 'model': return synthetic(E.selection, { ...model })
      case 'inbox': return synthetic(E.splice, { target: r.target, start: REQ.inboxStart, inserted: structuredClone(r.inserted) })
      case 'cutover': return synthetic(E.cutover, { version: REQ.cutoverVersion, sessionId, afterSeq: seq, lastLegacyTurn: lastTurn }, { ignorable: true })
      case 'marker': return synthetic(E.marker, { turn: turns.get(frozen[r.assistantSeq].data.turn), assistantSeq: at.get(r.assistantSeq) }, { ignorable: true })
      default: throw new Error('fixture: unknown row kind ' + r.kind)
    }
  }
  const events = live.map((r, seq) => {
    const event = build(r, seq)
    if (event.type === E.turnStart) lastTurn = event.data.turn
    return event
  })
  const ref = refOf(origin)
  const seqs = live.flatMap((r, successorSeq) => (r.kind === 'copy' ? [{ successorSeq, source: ref(r.seq) }] : []))
  return { events, seqMap: { seqs, turns: [...turns].map(([sourceTurn, successorTurn]) => ({ sourceTurn, successorTurn })) } }
}

// ------------------------------------------------------------------ scenarios (source log + rows)

const A = DATA.ask
const R = DATA.answer
const principal = FIX.source.principal
export const baseOptions = (extra = {}) => ({ sessionId: REQ.successorId, origin: { sessionId: FIX.session }, policies: { ...REQ.manager }, model: { ...REQ.model }, ...extra })

/** Prelude, cutover, turn 1 (owner, header, context, marker) and the opening of turn 2 (another agent's message: no marker). */
function opening(b, { cutover = {}, header = [toolDef(DATA.tool.alpha)] } = {}) {
  b.prelude()
  if (cutover !== false) b.cutover(cutover)
  const t1 = b.open(A[0])
  const h1 = b.header(header)
  const c1 = b.context()
  const t1c = b.close(R[0])
  b.marker(t1c.reply)
  const t2 = b.open(A[1], principal)
  return { t1, h1, c1, t1c, t2 }
}

/**
 * Compaction after turn 3 splits it (its owner message shadowed, its reply kept); turn 4 follows. cutover: patch, or false for none.
 * Q11 hooks, each called with the builder: before (inside turn 2, before the cut), edge (between turns 2 and 3: the event at
 * the cut; where the contract puts such a log-only tail event relative to the checkpoint is open, so no exact rows), atCut
 * (inside turn 3, the tail's first turn) and tail (after turn 4).
 */
export function splitTurn({ cutover, before, edge, atCut, tail } = {}) {
  const b = new SourceLog()
  const { t1, c1 } = opening(b, { cutover })
  const h2 = b.header([toolDef(DATA.tool.alpha)], DATA.headerReason.change)
  before?.(b)
  b.close(R[1])
  edge?.(b)
  const t3 = b.open(A[2])
  atCut?.(b)
  const t3c = b.close(R[2])
  b.marker(t3c.reply)
  const { checkpoint } = b.between([t1.user, t3.user])
  b.open(A[3])
  const t4c = b.close(R[3])
  b.marker(t4c.reply)
  tail?.(b)
  const e = b.events
  return {
    events: e,
    rows: edge ? undefined : [...headRows({ headers: [h2], context: c1, reseed: reseedSeqs(e, t3.start) }), row.cutover(), row.checkpoint(checkpoint),
      ...carry(e, t3.start, t3c.end, { skip: [t3.user] }), ...carry(e, t3c.end + 1, t4c.end), row.marker(t4c.reply), ...carry(e, t4c.end + 1, e.length - 1)],
  }
}

/** Whole turns 1-3 shadowed; an owner message queued during turn 3 is pending at the cut; a model change is the cut event. */
function queuedInput({ nextStep = false } = {}) {
  const b = new SourceLog()
  const { t1, c1, h1 } = opening(b)
  b.close(R[1])
  b.open(A[2])
  const queued = b.queued(DATA.queued)
  b.splice(REQ.inboxTarget.turn, { inserted: [queued] })
  if (nextStep) b.splice(REQ.inboxTarget.step, { inserted: [b.queued(DATA.steered)] })
  const t3c = b.close(R[2])
  b.marker(t3c.reply)
  const sel = b.selection(DATA.otherModel)
  const { checkpoint } = b.between([t1.user, t3c.reply])
  b.openQueued(queued)
  const t4c = b.close(R[3])
  b.marker(t4c.reply)
  const e = b.events
  return {
    events: e,
    rows: nextStep ? undefined : [...headRows({ headers: [h1], context: c1, inbox: [row.inbox(REQ.inboxTarget.turn, [queued])] }), row.cutover(),
      ...carry(e, sel, sel), row.checkpoint(checkpoint), ...carry(e, sel + 1, t4c.end), row.marker(t4c.reply)],
  }
}

/** Turn 3 split after its tool step (the shadowed call is dropped); turn 4 keeps a pruned and a plain tool pair. */
function toolPairs() {
  const b = new SourceLog()
  const { t1, h1, c1 } = opening(b)
  b.close(R[1])
  const t3 = b.open(A[2])
  const step3 = b.toolStep()
  const t3c = b.close(R[2])
  b.marker(t3c.reply)
  const { checkpoint } = b.between([t1.user, step3.result])
  b.open(A[3])
  const pruned = b.toolStep()
  const { replacement } = b.meteredPrune(pruned.result)
  b.toolStep()
  const t4c = b.close(R[3])
  b.marker(t4c.reply)
  const e = b.events
  return {
    events: e,
    rows: [...headRows({ headers: [h1], context: c1 }), row.cutover(), row.checkpoint(checkpoint),
      ...carry(e, t3.start, t3c.end, { skip: [t3.user, step3.assistant, step3.call, step3.result] }),
      ...carry(e, t3c.end + 1, t4c.end, { pruned: { [pruned.result]: replacement } }), row.marker(t4c.reply)],
  }
}

/** Turn 3 (owner image, a tool result with an image) kept whole; turn 4 offloads both images. */
function offloadedImages() {
  const b = new SourceLog()
  const { t1, h1, c1 } = opening(b)
  const t2c = b.close(R[1])
  const t3 = b.open([text(A[2]), DATA.image])
  const step = b.toolStep({ content: [text(DATA.imageCaption), DATA.image] })
  const t3c = b.close(R[2])
  b.marker(t3c.reply)
  const { checkpoint } = b.between([t1.user, t2c.reply])
  b.open(A[3])
  b.offload([{ seq: t3.user, imageIndexes: [0] }, { seq: step.result, imageIndexes: [0] }])
  const t4c = b.close(R[3])
  b.marker(t4c.reply)
  const e = b.events
  return {
    events: e, needsProjection: true,
    rows: [...headRows({ headers: [h1], context: c1 }), row.cutover(), row.checkpoint(checkpoint),
      ...carry(e, t3.start, t3c.end), row.marker(t3c.reply), ...carry(e, t3c.end + 1, t4c.end), row.marker(t4c.reply)],
  }
}

/** Developer tool additions citing an earlier header (h1), the header in force at the cut (h2) and a tail header (h4). */
function developerAdditions() {
  const b = new SourceLog()
  const alpha = toolDef(DATA.tool.alpha)
  const beta = toolDef(DATA.tool.beta)
  const { t1, h1, c1 } = opening(b, { header: [alpha] })
  const h2 = b.header([alpha, beta], DATA.headerReason.change)
  const t2c = b.close(R[1])
  const t3 = b.open(A[2])
  b.developer(DATA.tool.alpha, h1)
  b.developer(DATA.tool.beta, h2)
  const t3c = b.close(R[2])
  b.marker(t3c.reply)
  const { checkpoint } = b.between([t1.user, t2c.reply])
  b.open(A[3])
  const h4 = b.header([alpha, beta, toolDef(DATA.tool.gamma)], DATA.headerReason.change)
  b.developer(DATA.tool.gamma, h4)
  const t4c = b.close(R[3])
  b.marker(t4c.reply)
  const e = b.events
  return {
    events: e,
    rows: [...headRows({ headers: [h1, h2], context: c1 }), row.cutover(), row.checkpoint(checkpoint),
      ...carry(e, t3.start, t3c.end), row.marker(t3c.reply), ...carry(e, t3c.end + 1, t4c.end), row.marker(t4c.reply)],
  }
}

/** Legacy turns 1-3 (turn 2 split), then a restart writes the cutover; direct turns 4 (marked) and 5 (no marker). */
function legacyTurns() {
  const b = new SourceLog()
  b.prelude()
  const t1 = b.open(A[0])
  const h1 = b.header()
  const c1 = b.context()
  const t1c = b.close(R[0])
  const t2 = b.open(A[1])
  b.close(R[1])
  b.open(A[2])
  const t3c = b.close(R[2])
  const { checkpoint } = b.between([t1.user, t2.user])
  b.endSeed()
  b.cutover()
  const t4 = b.open(A[3])
  const t4c = b.close(R[3])
  b.marker(t4c.reply)
  b.open(A[4], principal)
  const t5c = b.close(R[4])
  const e = b.events
  return {
    events: e,
    rows: [...headRows({ headers: [h1], context: c1 }), row.checkpoint(checkpoint), ...carry(e, t1c.end + 1, t3c.end, { skip: [t2.user] }),
      row.cutover(), ...carry(e, t4.start, t4c.end), row.marker(t4c.reply), ...carry(e, t4c.end + 1, t5c.end)],
  }
}

/** Titles, a restart, a delivery marker, a failed bracket (not carried); another plugin's record and a model change (carried). */
function logOnlyRecords() {
  const b = new SourceLog()
  const { t1, h1, c1 } = opening(b)
  const t2c = b.close(R[1])
  const t3 = b.open(A[2])
  b.title()
  b.titleRequest(t3.user)
  const t3c = b.close(R[2])
  b.marker(t3c.reply)
  b.endSeed()
  b.note()
  b.selection(DATA.otherModel)
  b.delivery()
  b.failedBracket()
  const { checkpoint } = b.between([t1.user, t2c.reply])
  b.open(A[3])
  const t4c = b.close(R[3])
  b.marker(t4c.reply)
  const e = b.events
  return {
    events: e,
    rows: [...headRows({ headers: [h1], context: c1 }), row.cutover(), row.checkpoint(checkpoint),
      ...carry(e, t3.start, t3c.end), row.marker(t3c.reply), ...carry(e, t3c.end + 1, t4c.end), row.marker(t4c.reply)],
  }
}

/** No compaction (boundary): everything from turn 1 on is the tail, except the source's system head. */
function noCompaction() {
  const b = new SourceLog()
  b.prelude()
  b.cutover()
  const t1 = b.open(A[0])
  b.header()
  b.context()
  const t1c = b.close(R[0])
  b.marker(t1c.reply)
  b.open(A[1])
  const t2c = b.close(R[1])
  b.marker(t2c.reply)
  const e = b.events
  return {
    events: e,
    rows: [...headRows(), row.cutover(), ...carry(e, t1.start, t1c.end, { skip: [t1.head] }), row.marker(t1c.reply),
      ...carry(e, t1c.end + 1, t2c.end), row.marker(t2c.reply)],
  }
}

/** Carried turns of each direct-reply class: owner prose (marked), owner send, error end, Retry (marked), another plugin's notice. */
function markerTable() {
  const b = new SourceLog()
  const { t1, h1, c1 } = opening(b)
  const t2c = b.close(R[1])
  const { checkpoint } = b.between([t1.user, t2c.reply])
  const turns = []
  const owner = b.open(A[2])
  turns.push({ start: owner.start, ...b.close(R[2]) })
  b.marker(turns.at(-1).reply)
  const send = b.open(A[3])
  const args = { [FIX.tool.argument]: R[3] }
  b.say([text(DATA.calling), b.callBlock(FIX.tool.send, args)])
  const { callId } = b.call(FIX.tool.send, args)
  b.result(callId, { meta: { [FIX.tool.meta]: R[3] } })
  b.stepEnd()
  b.stepStart()
  turns.push({ start: send.start, ...b.close(R[3]) })
  const failed = b.open(A[4])
  b.attempt()
  turns.push({ start: failed.start, end: b.failTurn() })
  const retry = b.open([], FIX.source.retry)
  turns.push({ start: retry.start, ...b.close(R[4]) })
  b.marker(turns.at(-1).reply)
  const notice = b.open(A[5], FIX.source.notice)
  turns.push({ start: notice.start, ...b.close(R[5]) })
  const e = b.events
  const marked = new Set([0, 3])
  return {
    events: e,
    rows: [...headRows({ headers: [h1], context: c1 }), row.cutover(), row.checkpoint(checkpoint),
      ...turns.flatMap((t, i) => [...carry(e, t.start, t.end), ...(marked.has(i) ? [row.marker(t.reply)] : [])])],
  }
}

/**
 * Second rotation: the frozen log is splitTurn's expected successor (origin with its SeqMap), plus
 * turn 4, a compaction shadowing its checkpoint copy and its split turn's reply, and turn 5.
 */
export async function secondRotation() {
  const first = splitTurn()
  const firstOptions = baseOptions()
  const expected = await expectedSuccessor(first.events, first.rows, firstOptions)
  const { foldSurface } = await dshSession()
  const s = expected.events
  const find = (type, turn) => s.find((x) => x.type === type && (turn === undefined || x.data.turn === turn)).seq
  const b = SourceLog.over(s, foldSurface)
  b.open(A[4])
  const t4c = b.close(R[4])
  b.marker(t4c.reply)
  const { checkpoint } = b.between([s.find((x) => x.type === E.user && x.data.source?.kind === FIX.source.checkpoint).seq, find(E.assistant, 2)])
  b.open(A[5])
  const t5c = b.close(R[5])
  b.marker(t5c.reply)
  const e = b.events
  return {
    events: e, firstEvents: first.events, firstExpected: expected, firstOptions,
    options: { sessionId: REQ.secondId, origin: { sessionId: REQ.successorId, seqMap: expected.seqMap }, policies: { ...REQ.manager }, model: { ...REQ.model } },
    rows: [...headRows({ headers: [find(E.header)], context: find(E.context) }), row.cutover(), row.checkpoint(checkpoint),
      ...carry(e, find(E.turnStart, 3), find(E.turnEnd, 3)), row.marker(find(E.assistant, 3)),
      ...carry(e, find(E.turnEnd, 3) + 1, t4c.end), row.marker(t4c.reply), ...carry(e, t4c.end + 1, t5c.end), row.marker(t5c.reply)],
  }
}

/**
 * Named scenarios: build() -> {events, rows?, needsProjection?, options?}. A scenario without rows has an
 * order the contract leaves open (two inbox targets): only the DSH oracles judge it.
 */
export const SCENARIOS = Object.freeze({
  'split turn': () => splitTurn(),
  'whole turns, queued input': () => queuedInput(),
  'two inbox targets pending': () => queuedInput({ nextStep: true }),
  'tool pairs, pruned result': toolPairs,
  'offloaded images': offloadedImages,
  'developer tool additions': developerAdditions,
  'legacy turns before the cutover': legacyTurns,
  'log-only records': logOnlyRecords,
  'no compaction': noCompaction,
  'direct-reply eligibility': markerTable,
  'second rotation': secondRotation,
})

/** Scenarios whose seed order the contract leaves open: no exact layout. */
export const UNORDERED = Object.freeze(['two inbox targets pending'])

/** One scenario with its successor options (projections when it needs them). */
export async function scenario(name) {
  const built = await SCENARIOS[name]()
  const options = built.options ?? baseOptions(built.needsProjection ? { projections: [await imageOffloadProjection()] } : {})
  return { ...built, options }
}

// ------------------------------------------------------------------ test helpers shared by the successor areas

/** Memoize an async build by key (one build per scenario, shared by its cases; a rejection fails each case of the row). */
export const once = (build) => {
  const cache = new Map()
  return (key) => {
    if (!cache.has(key)) cache.set(key, build(key))
    return cache.get(key)
  }
}
/** An event's type and JSON data (seq, time and envelope flags dropped). */
export const pick = ({ type, data }) => ({ type, data: plain(data) })

// ------------------------------------------------------------------ DSH oracles

export const storedHeaderOf = (id) => ({ ...REQ.storedHeader, id, createdAt: REQ.createdAt, cwd: REQ.cwd })

/** DSH's stored-V4 check and Session.create over the log, under an unseeded header (throws DSH's error). */
export const storable = (events, id) => assertStorable({ header: storedHeaderOf(id), events: structuredClone(events) })

/** The model context: deriveMessages() without surface node 0's message (JSON view). */
export async function modelContext(id, events, projections) {
  const { Session } = await dshSession()
  const session = Session.create(id, structuredClone(events), storedHeaderOf(id), undefined, projections)
  const head = session.surface.nodes[0]
  const all = session.deriveMessages()
  const headMessage = head === undefined ? null : session.deriveEventMessage(events[head])
  return plain(headMessage === null ? all : all.slice(1))
}

/** installDirectReplies(..., {existingOnly: true}) over the log: {error} or {cutover, appended events}. */
export async function directReplies(id, events) {
  const { Session } = await dshSession()
  const { installDirectReplies } = await directReplyModule()
  const session = Session.create(id, structuredClone(events), storedHeaderOf(id))
  const before = session.snapshotEvents().length
  const agentCtx = { get: () => ({ flush: async () => true }), on() {} }
  try {
    const installed = await installDirectReplies(agentCtx, { id, session }, undefined, { existingOnly: true })
    return { cutover: plain(installed.cutover), appended: plain(session.snapshotEvents().slice(before)) }
  } catch (error) {
    return { error: String(error?.message ?? error) }
  }
}

/** DSH's inbox fold (dsh-agent-loop inbox.ts) restated: pending message ids per target; throws on an invalid splice. */
export function inboxAfter(events) {
  const state = { [REQ.inboxTarget.turn]: [], [REQ.inboxTarget.step]: [] }
  for (const event of events) {
    if (event.type !== E.splice) continue
    const { target, start, removedCount = 0, inserted } = event.data
    const list = state[target]
    if (start > list.length || start + removedCount > list.length) throw new Error('invalid inbox splice at seq ' + event.seq)
    state[target] = list.toSpliced(start, removedCount, ...inserted.map((m) => m.id))
  }
  return state
}

/** Turn ranges {turn, start, end?} of a log, in order. */
function turnRanges(events) {
  const ranges = []
  for (const event of events) {
    if (event.type === E.turnStart) ranges.push({ turn: event.data.turn, start: event.seq })
    else if (event.type === E.turnEnd) ranges.at(-1).end = event.seq
  }
  return ranges
}

/**
 * The contract's cut and carried source seqs for any log: kept nodes (node 0 system head excluded) at
 * their positions (a tool/result replacement at its original's); the cut after the last turn ending
 * before the turn holding the first of them; carried = tail events not of a not-carried type, surface
 * events only when kept at their position, tool calls only with their result.
 */
export async function tailOracle(events, projections) {
  const { foldSurface } = await dshSession()
  const { nodes } = foldSurface(events, projections ?? [])
  const kept = nodes.filter((seq, i) => !(i === 0 && events[seq].type === E.system))
  const positionOf = (seq) => (!isReplacement(events[seq]) ? seq : events[seq].type === E.result ? events[seq].surfaceOp.startSeq : undefined)
  const placed = new Set(kept.map(positionOf).filter((seq) => seq !== undefined))
  const first = Math.min(...placed)
  const turns = turnRanges(events)
  const holder = turns.find((t) => t.start <= first && first <= (t.end ?? Infinity))
  const before = turns.filter((t) => t.end !== undefined && t.end < holder.start).at(-1)
  const cut = before ? before.end + 1 : turns[0].start
  const results = new Set(events.filter((e) => placed.has(e.seq) && e.type === E.result).map((e) => e.data.message.toolCallId))
  const carried = events.filter((e) => e.seq >= cut && !REQ.notCarried.includes(e.type)
    && (e.surfaceOp !== undefined ? placed.has(e.seq) : e.type !== E.call || results.has(e.data.callId))).map((e) => e.seq)
  return { cut, carried, placed }
}
