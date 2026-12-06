/**
 * Shared data, fakes and logs of block B7's area (b7-verify.mjs, HT-VER; ARCHITECTURE.md §2.4 "B7 contract").
 * Registration-free. Black box: verify.js is imported bound to the current DSH and only its exports are used;
 * the expected verdicts are the contract's, never read from the implementation.
 *
 * - REQ, OK, failed(reason, code): the contract's verdicts.
 * - turnsOf, planOf, storedOf, restaged: ArchivePlans whose turns carry distinct SourceRefs, and the
 *   archives a correct stage would have stored (built with B2's archiveEvents and eventsDigest).
 * - FakeStore, FakeQuery: the two ports as plain objects. FakeQuery is a tiny search engine over the
 *   stored archives' text (a hit = an archive in a requested cwd holding the query as a whole token,
 *   case-insensitive), with decoy hits ranked first, paging by nextCursor and an injectable error.
 * - managerLog, OFFLOAD: verifyContext's logs, built with B1's Log (b1-log.mjs) and accepted by
 *   DSH's Session.create (with OFFLOAD.projection when they hold an offload record).
 */
import { FIX, Log } from './b1-log.mjs'
import { moduleOf } from './b2-fixtures.mjs'

export const verifyOf = () => moduleOf('verify')

/** The B7 contract's vocabulary (ARCHITECTURE.md §2.4). */
export const REQ = Object.freeze({
  code: Object.freeze({ verifyFailed: 'history-verify-failed', searchDisabled: 'history-search-disabled' }),
  reason: Object.freeze({ segments: 'segments', identity: 'identity', parity: 'parity', probe: 'probe', context: 'context', replies: 'replies' }),
  /** DSH session-query's error code for content search switched off. */
  hostSearchDisabled: 'SESSION_QUERY_SEARCH_DISABLED',
  cwdFilter: 'cwd',
  /** A word-like token: a maximal run of Unicode letters, digits and marks (the fake engine's tokenizer). */
  token: /[\p{L}\p{N}\p{M}]+/gu,
})
export const OK = Object.freeze({ ok: true })
export const failed = (reason, code = REQ.code.verifyFailed) => ({ ok: false, code, reason })
/** JSON view: undefined members dropped, so an absent and an undefined optional compare equal. */
export const plain = (value) => JSON.parse(JSON.stringify(value))
export const deepFreeze = (value) => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(deepFreeze)
  return value
}

// ================================================================= plans and stored archives
export const PLAN = Object.freeze({
  cwd: '/work/fishball-b7',
  otherCwd: '/work/fishball-b7-elsewhere',
  source: 'session-fishball-b7-source',
  otherSource: 'session-fishball-b7-earlier',
  archivePrefix: 'session-fishball-history-b7-',
  createdAt: 1765000000000,
  turnMs: 60000,
  generation: 1,
  compactionId: 'cmp-b7',
  textBlock: 'text',
  prose: 'prose',
  /** Fields a stored V4 header adds (HISTORY.storedHeader, the format version): never part of the rebuilt log. */
  storedExtra: Object.freeze({ version: 4, isSeeded: false, delegationDepth: 0 }),
})
export const archiveId = (index) => PLAN.archivePrefix + index
export const headerOf = (id, cwd = PLAN.cwd) => ({ id, cwd, createdAt: PLAN.createdAt })
export const text = (value) => ({ type: PLAN.textBlock, text: value })

/**
 * ArchiveTurns from rows [owner, ...replies]: owner undefined = no user part; a text is one block, an array
 * of texts several blocks. Every user part and reply gets its own SourceRef (consecutive seqs of PLAN.source).
 */
export function turnsOf(rows) {
  let seq = 0
  const ref = () => ({ sessionId: PLAN.source, seq: seq++ })
  const blocksOf = (value) => [value].flat().map(text)
  return rows.map(([owner, ...replies], index) => ({
    ...(owner === undefined ? {} : { user: { blocks: blocksOf(owner), source: ref() } }),
    assistant: replies.map((reply) => ({ blocks: blocksOf(reply), sources: [ref()], kind: PLAN.prose })),
    time: PLAN.createdAt + PLAN.turnMs * (index + 1),
  }))
}

const builders = async () => ({ ...(await moduleOf('archive-events')), ...(await moduleOf('session-store')) })
/** The archive events of turns under header (B2's archiveEvents). */
export const eventsOf = async (turns, header) => (await builders()).archiveEvents(turns, header)

/** An ArchivePlan of turns cut at ranges (turnRange [from, to) each), with each archive's correct digest for cwd. */
export async function planOf(turns, ranges, cwd = PLAN.cwd) {
  const { archiveEvents, eventsDigest } = await builders()
  const segments = ranges.map((turnRange, index) => ({
    sessionId: archiveId(index), turnRange, digest: eventsDigest(archiveEvents(turns.slice(...turnRange), headerOf(archiveId(index), cwd))),
  }))
  return {
    generation: PLAN.generation, sourceSessionId: PLAN.source, frozenHead: 0,
    boundary: { compactionId: PLAN.compactionId, endSeq: 0, settledSeq: 0 },
    turns, segments, coverageAfter: { sources: [], lastCompactionId: PLAN.compactionId },
  }
}

/** What a correct stage stored: id → {header, events}. */
export async function storedOf(plan) {
  const archives = new Map()
  for (const { sessionId, turnRange } of plan.segments) {
    archives.set(sessionId, { header: headerOf(sessionId), events: await eventsOf(plan.turns.slice(...turnRange), headerOf(sessionId)) })
  }
  return archives
}

/** A tamper: archive index's stored events rebuilt from change(a copy of its segment's turns). */
export const restaged = (index, change) => async (archives, plan) => {
  const stored = archives.get(archiveId(index))
  const turns = structuredClone(plan.turns.slice(...plan.segments[index].turnRange))
  stored.events = await eventsOf(change(turns) ?? turns, stored.header)
}

// ================================================================= the two ports
const FAKE = Object.freeze({
  missing: 'fake store: no such session',
  cursorPrefix: 'fake-cursor-',
  decoyPrefix: 'session-decoy-',
  userMessage: 'user/message',
})

/** SessionStore's stat and readCold over a Map id → {header, events, statError?, readError?}; calls go to log. */
export class FakeStore {
  constructor(archives, log = []) { this.archives = archives; this.log = log }
  async stat(id) {
    this.log.push(['stat', id])
    const stored = this.archives.get(id)
    if (stored?.statError) throw stored.statError
    return stored && { header: { ...stored.header, ...PLAN.storedExtra }, sizeBytes: 1 }
  }
  async readCold(id) {
    this.log.push(['readCold', id])
    const stored = this.archives.get(id)
    if (stored === undefined) throw new Error(FAKE.missing)
    if (stored.readError) throw stored.readError
    return structuredClone(stored.events)
  }
}

/** FakeQuery's cursor of the page starting at hit index from. */
export const cursorOf = (from) => FAKE.cursorPrefix + from

const textsOf = (events) => events.flatMap((event) => (event.type === FAKE.userMessage ? event.data.content : event.data?.message?.content) ?? [])
  .filter((block) => block.type === PLAN.textBlock).map((block) => block.text)
const tokensOf = (texts) => new Set(texts.flatMap((value) => value.match(REQ.token) ?? []).map((token) => token.toLowerCase()))

/**
 * sessionQuery.searchSessions over the store's archives. Options: decoys (hits of other sessions ranked
 * before every archive), pageSize, unindexed (archive ids the index lacks), filedUnder (archive id → the cwd the
 * index files it under, default its stored cwd), error and errorAt (thrown on the errorAt-th request, 1-based).
 * Requests are recorded as plain JSON.
 */
export class FakeQuery {
  constructor(store, { decoys = 0, pageSize = Number.MAX_SAFE_INTEGER, unindexed = [], filedUnder = {}, error, errorAt = 1 } = {}, log = []) {
    Object.assign(this, { store, decoys, pageSize, unindexed, filedUnder, error, errorAt, log })
    this.requests = []
  }
  async searchSessions(request) {
    this.requests.push(plain(request))
    this.log.push(['search', request.query])
    if (this.error && this.requests.length >= this.errorAt) throw this.error
    const cwds = request.sessionFilters?.find((filter) => filter.kind === REQ.cwdFilter)?.values
    const term = String(request.query).toLowerCase()
    const archives = [...this.store.archives].filter(([id, stored]) => !this.unindexed.includes(id)
      && (cwds === undefined || cwds.includes(this.filedUnder[id] ?? stored.header.cwd)) && tokensOf(textsOf(stored.events)).has(term))
    const hits = [
      ...Array.from({ length: this.decoys }, (_, n) => ({ id: FAKE.decoyPrefix + n, cwd: PLAN.cwd })),
      ...archives.map(([, stored]) => stored.header),
    ].map((header) => ({ header, live: false, persisted: true, bestMatch: { snippet: '' } }))
    const from = request.cursor === undefined ? 0 : Number(String(request.cursor).slice(FAKE.cursorPrefix.length))
    const to = from + this.pageSize
    return { items: hits.slice(from, to), ...(to < hits.length ? { nextCursor: cursorOf(to) } : {}) }
  }
}

// ================================================================= verifyContext logs
/** A plugin message projection (DSH's image/offload slot): replaces one message's content with a text. */
export const OFFLOAD = Object.freeze({
  type: 'image/offload',
  text: 'image offloaded to a file',
  projection: Object.freeze({
    type: 'image/offload',
    project(event, context) {
      const target = event.data.targetSeq
      const prior = context.messages.get(target) ?? context.events[target - context.baseSeq].data
      return new Map([[target, { ...prior, content: [text(event.data.text)] }]])
    },
  }),
})

export const CONTEXT = Object.freeze({
  source: FIX.session,
  successor: 'session-fishball-b7-successor',
  renamedPrefix: 'fresh-',
  systemPrompt: 'You are the Fishball manager.',
  /** [ask, answer] per turn: turn 1 before the cutover (legacy), the rest direct. */
  exchanges: Object.freeze([Object.freeze(['Plan the shed move', 'Monday works.']), Object.freeze(['Draft the note', 'Here is the draft.'])]),
  pendingAsk: 'And the review?',
})

/**
 * One manager log: turn 1, the direct-reply cutover, the later turns. Options: exchanges; cutover
 * (null = none; a function of the Log giving a patch, default: names id); marker ('valid' | 'wrong' for the
 * last turn's reply, default none); system (head prompt text); offload (an OFFLOAD record over turn 1's ask,
 * after turn 1); openTail (a last turn left open after its ask); renamed (fresh message ids);
 * extraCutover (a second cutover at the end).
 */
export function managerLog(id, { exchanges = CONTEXT.exchanges, cutover = () => ({}), marker, system, offload = false, openTail = false, renamed = false, extraCutover = false } = {}) {
  const log = new Log()
  const turns = exchanges.map(([ask, answer], index) => {
    const turn = log.exchange(ask, answer)
    if (index === 0 && offload) log.push(OFFLOAD.type, { targetSeq: turn.user, text: OFFLOAD.text })
    if (index === 0 && cutover !== null) log.cutover({ sessionId: id, ...cutover(log) })
    return turn
  })
  if (marker !== undefined) log.marker(turns.at(-1).reply + (marker === 'valid' ? 0 : 1))
  if (openTail) { log.turnStart(); log.stepStart(); log.user(CONTEXT.pendingAsk) }
  if (extraCutover) log.cutover({ sessionId: id })
  return log.events.map((event) => {
    const data = event.data
    if (event.type === FIX.event.system && system !== undefined) return { ...event, data: { ...data, message: { ...data.message, content: [text(system)] } } }
    if (!renamed) return event
    if (data?.message?.id !== undefined) return { ...event, data: { ...data, message: { ...data.message, id: CONTEXT.renamedPrefix + data.message.id } } }
    if (data?.role !== undefined && data.id !== undefined) return { ...event, data: { ...data, id: CONTEXT.renamedPrefix + data.id } }
    return event
  })
}
/** A copy of events without the event at seq index, the rest keeping their seqs (a seq gap). */
export const withGap = (events, index) => events.filter((_, i) => i !== index)
