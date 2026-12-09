/**
 * Shared data, fakes and the rig of the B6 areas (b6-fence, b6-rotation, b6-recovery; ARCHITECTURE.md §2.3–§2.5).
 * Registration-free; history's modules are imported bound to the current DSH and only their exports are used.
 * Real: journal.js, durable.js, rebind.js, fence.js and the B1/B2/B3/B7 builders on a temp folder. Fakes: FakeSessions
 * (SessionStore in memory, one real file per session; stage / flush / readCold / lease / stat only, I1), FakeManager (the
 * session port: publish through the journal store's swap; the live manager follows the disk pointer when a quiesce
 * ends, I5), Participant (a recording RebindParticipant), B7's FakeQuery. The manager log is the T1 unit profile.
 * A Rig is one profile home that survives restarts; rig.boot() makes one process over the same files and sessions.
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { after } from 'node:test'
import { generate } from 'fishball-test-helpers/session-fixture'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { settleFor, until, untilOrFail } from 'fishball-test-helpers/wait'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { dshVerdict, moduleOf } from './b2-fixtures.mjs'
import { FakeQuery } from './b7-fixtures.mjs'
export { rejectsHistory } from './b4-durable.mjs'

/** §2.0, §2.5, §2.7 and §2 restated (never read from the implementation). */
export const REQ = Object.freeze({
  /** A successful attempt's journal states, in order. */
  success: Object.freeze(['staging', 'published', 'done']),
  done: 'done',
  abandoned: 'abandoned',
  code: Object.freeze({
    deferred: 'history-deferred', stepFailed: 'history-step-failed', pointerUnknown: 'history-pointer-unknown', corrupt: 'history-corrupt',
    verifyFailed: 'history-verify-failed', searchDisabled: 'history-search-disabled', noSpace: 'history-no-space',
    publishFailed: 'history-publish-failed', idConflict: 'history-id-conflict', invalidLog: 'history-invalid-log',
    /** I3 */
    ownerGap: 'history-owner-gap',
  }),
  reason: Object.freeze({ lock: 'lock', lease: 'lease', head: 'head', busy: 'busy', notOwned: 'not-owned', separator: ',' }),
  /** <home>/fishball/history/rotation; withFileLock adds '.lock'. */
  lock: Object.freeze({ folder: 'history', file: 'rotation', suffix: '.lock' }),
  fault: Object.freeze({ phases: Object.freeze(['before', 'after']) }),
  event: Object.freeze({ compactionEnd: 'compaction/end', assistant: 'assistant/message', attempt: 'assistant/attempt', endSeed: 'session/end-seed', turnEnd: 'turn/end', user: 'user/message' }),
  manifestRef: (g) => 'history/' + g + '/manifest.json',
  seqMapFile: 'seqmap.json',
  hostSearchDisabled: 'SESSION_QUERY_SEARCH_DISABLED',
})

const RIG = Object.freeze({
  prefix: 'ht-b6-', fishball: 'fishball', pointer: 'chat.json', sessions: 'sessions', logFile: 'session.jsonl',
  idPrefix: 'session-fishball-b6-', unrelated: 'session-fishball-b6-unrelated', other: 'session-fishball-b6-other',
  clockStart: 1790100000000, clockStep: 1000, quietMs: 250, timeoutMs: 60000,
  policy: Object.freeze({ sandbox: 'read-only', approval: 'ask' }),
  hostError: 'injected host error (HT-B6)', crash: 'injected crash (HT-B6 faults port)', owned: 'SessionAlreadyOwnedError',
  /** What dsh-atomic-write's withFileLock throws once its acquire timeout (~2 s) passed. */
  lockTimeout: 'atomic-write: timed out waiting for the writer lock (HT-B6 stand-in)',
})
export const B6 = RIG

let cached
/** The modules under test and the delivered ones the fixtures use, bound once. */
export async function modules() {
  cached ??= (async () => {
    const names = ['fence', 'rotation', 'recovery', 'index', 'journal', 'durable', 'rebind', 'errors', 'coverage', 'projection', 'archive-events', 'session-store', 'successor-events', 'verify', 'constants']
    const loaded = await Promise.all(names.map(async (name) => [name, await moduleOf(name)]))
    return Object.fromEntries(loaded)
  })()
  return cached
}
export const historyError = async (code, reason) => new (await modules()).errors.HistoryError(code, reason)
export const hostError = (text = RIG.hostError) => Object.assign(new Error(text), { name: 'HostError' })

// ================================================================= the manager log (T1 generator)
export const once = (build) => { let value; return () => (value ??= build()) }
/** Completed compactions of a log with their settled seq and the first turn/end after it (a clean cut). */
function boundariesOf(events) {
  return events.filter((e) => e.type === REQ.event.compactionEnd && !e.data?.error).map((end) => {
    const settled = events.find((e) => e.seq > end.seq && (e.type === REQ.event.assistant || e.type === REQ.event.attempt))
    const cut = settled && events.find((e) => e.seq > settled.seq && e.type === REQ.event.turnEnd)
    return { end, settled, cut }
  }).filter((b) => b.cut)
}
/** The unit-profile manager log, its boundaries and two prefixes for the stale-plan rows. */
export const LOG = once(() => {
  const f = generate({ profile: 'unit', seed: 1 })
  const bounds = boundariesOf(f.events)
  const last = bounds.at(-1)
  return {
    header: f.header, events: f.events, bounds,
    trigger: { sessionId: f.header.id, compactionId: last.end.data.compactionId, endSeq: last.end.seq },
    /** up to the clean cut after the second-to-last boundary (a later compaction follows) */
    beforeLastCompaction: f.events.slice(0, bounds.at(-2).cut.seq + 1),
    /** up to the clean cut after the last boundary (no compaction follows) */
    afterLastBoundary: f.events.slice(0, last.cut.seq + 1),
  }
})
/** A log without any compaction (coverage undefined). */
export const NO_COMPACTION = once(() => generate({ profile: 'unit', seed: 3, compactEvery: 1000 }))

/** The contract's plan of a log (generation 0: no previous coverage, no SeqMap). */
export async function planOracle(events, sessionId) {
  const M = await modules()
  const origin = { sessionId }
  const cov = M.coverage.coverage(events, undefined, origin)
  const turns = M.projection.project(cov.covered, origin)
  const messages = turns.reduce((n, t) => n + (t.user ? 1 : 0) + t.assistant.length, 0)
  const endTime = events.find((e) => e.seq === cov.boundary.endSeq).time
  return { cov, turns, messages, createdAt: turns[0]?.time ?? endTime, plannedDigest: M['session-store'].eventsDigest([cov.boundary, turns]) }
}

// ================================================================= fakes
const plain = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
export const lineOf = (value) => JSON.stringify(value) + '\n'

/** SessionStore (§2.2) in memory; each session also has a real jsonl file at stat().location.path. */
export class FakeSessions {
  constructor(rig) {
    this.rig = rig
    this.archives = new Map() // id → {header, events}; B7's FakeQuery reads this name
    this.held = new Set()
    this.calls = []
    /** op → (…args) => Error | undefined: a rejection injected before the op acts. */
    this.fail = {}
  }
  fileOf(id) { return path.join(this.rig.root, RIG.sessions, id, RIG.logFile) }
  async #enter(op, args) {
    this.calls.push([op, args[0]?.id ?? args[0]])
    this.rig.note('store:' + op + ':' + (args[0]?.id ?? args[0]))
    const error = this.fail[op]?.(...args)
    if (error) throw error
  }
  async #write(id) {
    const stored = this.archives.get(id)
    await fsp.mkdir(path.dirname(this.fileOf(id)), { recursive: true })
    await fsp.writeFile(this.fileOf(id), lineOf(stored.header) + stored.events.map(lineOf).join(''))
  }
  /** Test-only: store a session as it is (no validation). */
  async put(header, events) { this.archives.set(header.id, { header: structuredClone(header), events: structuredClone(events) }); await this.#write(header.id) }
  /** Test-only: a write the session accepted (events renumbered from its head). */
  async append(id, events) {
    const stored = this.archives.get(id)
    const base = stored.events.length
    stored.events.push(...events.map((e, i) => ({ ...structuredClone(e), seq: base + i })))
    await this.#write(id)
  }
  async stage(header, events) {
    await this.#enter('stage', [header])
    const M = await modules()
    const stored = { ...header, version: 4, isSeeded: false, delegationDepth: 0 }
    const verdict = await dshVerdict(events, header)
    if (verdict.create || verdict.stored) throw new M.errors.HistoryError(REQ.code.invalidLog)
    const existing = this.archives.get(header.id)
    if (existing) {
      const same = Object.entries(stored).every(([k, v]) => existing.header[k] === v) && M['session-store'].eventsDigest(existing.events) === M['session-store'].eventsDigest(events)
      if (!same) throw new M.errors.HistoryError(REQ.code.idConflict)
      return
    }
    await this.put(stored, events)
  }
  /** SessionStore.flush(id): DSH's write of a live session's unflushed tail; this store holds no live session. */
  async flush(id) { await this.#enter('flush', [id]) }
  async readCold(id) {
    await this.#enter('readCold', [id])
    const stored = this.archives.get(id)
    if (!stored) throw hostError('no such session ' + id)
    return structuredClone(stored.events)
  }
  async lease(id) {
    await this.#enter('lease', [id])
    if (this.held.has(id)) throw Object.assign(new Error('session is owned'), { name: RIG.owned })
    this.held.add(id)
    let open = true
    return { release: async () => { if (open) { open = false; this.held.delete(id); this.calls.push(['release', id]); this.rig.note('store:release:' + id) } } }
  }
  async stat(id) {
    await this.#enter('stat', [id])
    const stored = this.archives.get(id)
    if (!stored) return undefined
    return { header: structuredClone(stored.header), location: { kind: 'jsonl', path: this.fileOf(id) }, sizeBytes: (await fsp.stat(this.fileOf(id))).size }
  }
  has(id) { return this.archives.has(id) }
  ids() { return [...this.archives.keys()].sort() }
}

/** fail on the nth call (1-based) of a FakeSessions/FakeManager op, optionally only for ids that match. */
export const nth = (n, error, match = () => true) => { let seen = 0; return (arg) => (match(arg) && ++seen === n ? (typeof error === 'function' ? error(arg) : error) : undefined) }

/** The session port of §2.7 over the real journal store; activation of a staged log appends session/end-seed (G0-1). */
export class FakeManager {
  constructor(rig, files) {
    Object.assign(this, { rig, files, policy: RIG.policy, pointer: undefined, agent: undefined, refuse: undefined, hooks: {}, fail: {} })
  }
  async load() { this.pointer = await this.files.readPointer(); this.agent = this.pointer && await this.activate(this.pointer.sessionId) }
  agentOf(id) {
    return { id, whenIdle: async () => { this.rig.note('manager:whenIdle'); await this.hooks.whenIdle?.() }, runMaintenance: async (fn) => fn?.() }
  }
  async activate(id) {
    const stored = this.rig.store.archives.get(id)
    if (stored && id !== this.rig.source && stored.events.at(-1)?.type !== REQ.event.endSeed) await this.rig.store.append(id, [{ type: REQ.event.endSeed, time: this.rig.now(), data: {} }])
    return this.agentOf(id)
  }
  live() { return this.agent }
  recorded() { return this.pointer }
  /** When a quiesce ends the live manager follows the disk pointer (I5), whoever moved it. */
  async quiesce(fn) {
    this.rig.note('manager:quiesce')
    if (this.refuse) throw await historyError(REQ.code.deferred, this.refuse)
    await this.hooks.quiesce?.()
    this.agent = undefined
    try { return await fn({ id: this.pointer.sessionId }) } finally {
      this.pointer = plain(await this.files.readPointer()) ?? this.pointer
      this.agent = await this.activate(this.pointer.sessionId)
    }
  }
  /** publish(next, expected, check): the journal store's compare-and-swap (I2); an error is not read back (I7). */
  async publish(next, expected, check) {
    this.rig.note('manager:publish:' + next.sessionId)
    const error = this.fail.publish?.(next)
    if (error) throw error
    await this.files.writePointer(next, expected, check)
    this.pointer = plain(next)
  }
  async reopen() {
    this.rig.note('manager:reopen')
    await this.hooks.reopen?.()
    const error = this.fail.reopen?.()
    if (error) throw error
    this.agent = await this.activate(this.hooks.reopenAs ?? this.pointer.sessionId)
    return this.agent
  }
}

/** A recording RebindParticipant. */
export class Participant {
  constructor(id, rig) { Object.assign(this, { id, rig, codes: [], changes: [], blockerCalls: [], fail: undefined }) }
  async blockers(managerId) { this.rig.note('blockers:' + this.id); this.blockerCalls.push(managerId); return [...this.codes] }
  async rebind(change) {
    this.rig.note('rebind:' + this.id + ':' + change.from + '>' + change.to)
    this.changes.push(plain(change))
    const error = this.fail?.(change)
    if (error) throw error
  }
}

/** A logger whose every method records its arguments (DSH loggers take printf formats). */
export function recordingLogger(rig) {
  const entries = []
  const logger = new Proxy({}, { get: (_, key) => (typeof key === 'symbol' || key === 'then' ? undefined : (...args) => { entries.push({ level: key, args }); rig.note('log:' + key) }) })
  return { entries, logger, count: (format) => entries.filter((e) => e.args.includes(format)).length }
}

const temps = new TempDirsHelper()
/** The journal store's synchronous members (path arithmetic), passed through unwrapped. */
const SYNC_FILES = Object.freeze(['paths', 'manifestRef'])

/** DSH's session projection registry with dsh-goal's and dsh-plan-mode's units (the hand-off's state check, I3); answers {registry, dispose}. */
export async function operationalRegistry() {
  const { Context } = await importRuntime('cordis')
  const ctx = new Context()
  await ctx.plugin((await importRuntime('dsh-session-projection')).default).await()
  const registry = ctx.get(HISTORY_SERVICES.sessionProjections)
  registry.register((await importRuntime('dsh-goal')).goalProjectionDefinition)
  registry.register((await importRuntime('dsh-plan-mode')).planProjectionDefinition)
  return { registry, dispose: () => ctx.fiber.dispose() }
}
const HISTORY_SERVICES = Object.freeze({ sessionProjections: 'sessionProjections' })
let shared
/** One registry for the unit cases that call verifyContext directly (kept for the test process: it holds only the units). */
export const sharedRegistry = async () => (shared ??= operationalRegistry()).then(({ registry }) => registry)

/** One profile home; boot() starts one process over it. */
export class Rig {
  /** operational: DSH's session projection registry the coordinator compares state with at the hand-off (default: operationalRegistry(); null: none). */
  static async create({ events = LOG().events, header = LOG().header, pointer = true, operational } = {}) {
    const rig = new Rig()
    const own = operational === undefined ? await operationalRegistry() : undefined
    rig.operational = own?.registry ?? operational
    rig.disposeRegistry = own?.dispose
    rig.root = temps.make(RIG.prefix)
    rig.directory = path.join(rig.root, RIG.fishball)
    rig.pointerFile = path.join(rig.directory, RIG.pointer)
    rig.source = header.id
    rig.sourceHeader = header
    rig.store = new FakeSessions(rig)
    await rig.store.put(header, events)
    await rig.store.put({ ...header, id: RIG.unrelated }, events)
    rig.participants = ['p-first', 'p-second'].map((id) => new Participant(id, rig))
    if (pointer) await rig.writePointer({ sessionId: header.id })
    return rig
  }
  constructor() { this.activity = 0; this.timeline = []; this.ids = 0; this.clock = RIG.clockStart }
  note(entry) { this.activity++; this.timeline.push(entry) }
  now() { return (this.clock += RIG.clockStep) }
  newId(prefix) { this.ids++; return (typeof prefix === 'string' ? prefix : RIG.idPrefix) + this.ids }
  dispose() { temps.remove(this.root); this.disposeRegistry?.() }
  async writePointer(pointer) {
    await fsp.mkdir(this.directory, { recursive: true })
    await fsp.writeFile(this.pointerFile, lineOf(pointer))
  }
  async removePointer() { await fsp.rm(this.pointerFile, { force: true }) }

  /** A plain journal store (no recording) for the test's own reads. */
  async files() {
    const M = await modules()
    return M.journal.createJournalStore({ directory: this.directory, pointerFile: this.pointerFile, now: () => this.now() })
  }
  async latest() { return plain(await (await this.files()).latestJournal()) }
  async pointer() { return plain(await (await this.files()).readPointer()) }
  async generations() { return (await this.files()).generations() }
  async exists(file) { return fsp.access(file).then(() => true, () => false) }
  /** Every stored session's log bytes (I1), for assertNothingDeleted(rig, earlier). */
  async kept() {
    const sessions = {}
    for (const id of this.store.ids()) sessions[id] = await fsp.readFile(this.store.fileOf(id), 'utf8').catch(() => undefined)
    return { sessions }
  }
  async sourceDigest() { return (await modules()).durable.createDurableFiles().digestOf(this.store.fileOf(this.source)) }

  /**
   * One process: options enabled(live), faults, query (FakeQuery options), durable(real) → port,
   * failJournal(next) → Error, lock (fence lock override), backoffMs (the retry backoff; 0: a notice retries at once),
   * recoverBackoffMs (recover()'s pause between attempts on a busy process lock; omitted: the coordinator's default),
   * thresholdBytes (HISTORY-SIZE: the stored-log size a switch must exceed, read at each attempt; default () => 0, so
   * every stored log, which is never empty, is larger and the cases written before the threshold keep switching).
   */
  async boot({ enabled = () => true, faults, query = {}, durable, failJournal, lock, backoffMs = 0, recoverBackoffMs, thresholdBytes = () => 0 } = {}) {
    const M = await modules()
    const real = await this.files()
    const rig = this
    // Every journal-store call is activity; journal writes are recorded with the source state at that moment.
    const files = Object.freeze(Object.fromEntries(Object.entries(real).map(([key, fn]) => [key, SYNC_FILES.includes(key) ? fn : async (...args) => {
      rig.note('files:' + key)
      if (key === 'writeJournal') {
        const error = failJournal?.(args[0])
        if (error) throw error
        const written = await fn(...args)
        rig.note('journal:' + args[0].state)
        rig.journalWrites.push({ state: args[0].state, source: rig.store.has(rig.source) })
        return written
      }
      return fn(...args)
    }])))
    this.journalWrites ??= []
    const durableFiles = durable ? durable(M.durable.createDurableFiles()) : M.durable.createDurableFiles()
    const registry = M.rebind.createRebindRegistry()
    for (const p of this.participants) registry.register(p)
    const fence = M.fence.createFence({ lockFile: path.join(this.directory, REQ.lock.folder, REQ.lock.file), store: this.store, registry, ...(lock ? { lock } : {}) })
    const manager = new FakeManager(this, files)
    const log = recordingLogger(this)
    const enabledCalls = []
    const faultLog = []
    const proc = {
      files, manager, registry, fence, log, enabledCalls, faultLog,
      query: new FakeQuery(this.store, query),
    }
    proc.rotation = M.rotation.createRotation({
      files, durable: durableFiles, store: this.store, manager, registry, fence, query: proc.query,
      projections: () => [],
      // DSH's session projection registry for the hand-off's operational-state check (I3)
      operational: () => this.operational,
      enabled: (live) => { enabledCalls.push(live?.id); this.note('enabled'); return enabled(live, proc) },
      newId: (...args) => this.newId(...args), now: () => this.now(), logger: log.logger, backoffMs, thresholdBytes,
      ...(recoverBackoffMs === undefined ? {} : { recoverBackoffMs }),
      faults: async (arg) => { faultLog.push(plain(arg)); this.note('fault:' + arg?.point + ':' + arg?.phase); await faults?.(arg) },
    })
    return proc
  }

  /** The app's order: recover, activate, resume (which may itself run a job, so setup(rig, proc) runs before it). */
  async start(options, setup) {
    const proc = await this.boot(options)
    await proc.rotation.recover()
    await proc.manager.load()
    await setup?.(this, proc)
    await proc.rotation.resume()
    return proc
  }

  /** A process whose faults port throws at the occurrence-th (point, phase) of resume()'s job; answers {proc, crash, outcome}. */
  async crashRun(point, phase, { occurrence = 1, normalize = (p) => p, setup, ...options } = {}) {
    const crash = crashAt(this, normalize, point, phase, occurrence)
    const proc = await this.boot({ ...options, faults: crash.faults })
    await proc.rotation.recover()
    await proc.manager.load()
    await setup?.(this, proc)
    const outcome = await proc.rotation.resume().then(() => undefined, (error) => error)
    await this.quiet()
    return { proc, crash, outcome }
  }

  /** Harness timing only: wait until the fakes saw no call for quietMs. */
  async quiet(ms = RIG.quietMs) {
    for (let last = -1, deadline = Date.now() + RIG.timeoutMs; last !== this.activity && Date.now() < deadline;) {
      last = this.activity
      await settleFor(ms)
    }
  }
  /** Wait until the latest journal is in one of states, then until the fakes are quiet. */
  async until(states, what = states.join('|'), timeoutMs = RIG.timeoutMs) {
    await untilOrFail(async () => states.includes((await this.latest())?.state), timeoutMs, 'journal ' + what)
    await this.quiet()
  }
}
export { until }

const rigs = []
after(() => { for (const rig of rigs) rig.dispose() })
/** A Rig disposed when the run ends. */
export const rigOf = async (options) => { const rig = await Rig.create(options); rigs.push(rig); return rig }

/** A crash run: faults throw at the occurrence-th (point, phase) whose normalized point equals point. */
export function crashAt(rig, normalize, point, phase, occurrence = 1) {
  const crash = { error: new Error(RIG.crash), thrown: false }
  let seen = 0
  crash.faults = async (arg) => {
    if (crash.thrown) return
    if (normalize(arg.point) === point && arg.phase === phase && ++seen === occurrence) { crash.thrown = true; throw crash.error }
  }
  return crash
}

/**
 * A stand-in for withFileLock(file, op) (the fence's lock option): the n-th take (1-based) is refused as the real lock
 * refuses after its acquire timeout while refuses(n) is true; `takes` records the time of every take.
 */
export function refusingLock(refuses) {
  const lock = { takes: [], refuses }
  lock.run = async (file, op) => {
    lock.takes.push(Date.now())
    if (lock.refuses(lock.takes.length)) throw new Error(RIG.lockTimeout)
    return op()
  }
  return lock
}

/** A park point: park() waits until open(); reached resolves at the first park. */
export function parking() {
  const reached = Promise.withResolvers()
  const opened = Promise.withResolvers()
  return { reached: reached.promise, open: () => opened.resolve(), park: () => { reached.resolve(); return opened.promise } }
}

/** I1: every session of an earlier rig.kept() snapshot is still stored and starts with its earlier bytes. */
export async function assertNothingDeleted(rig, earlier, label = '') {
  const now = await rig.kept()
  for (const [id, bytes] of Object.entries(earlier.sessions)) {
    assert.ok(rig.store.has(id), label + 'session ' + id + ' deleted')
    if (bytes !== undefined) assert.ok(now.sessions[id]?.startsWith(bytes), label + 'session ' + id + ' rewritten or truncated')
  }
}

/** The content-search-disabled error of DSH's session query. */
export async function searchDisabledError() {
  const { SessionQueryError } = await importRuntime('dsh-session-query')
  return new SessionQueryError('content search is off', REQ.hostSearchDisabled)
}

export { plain }