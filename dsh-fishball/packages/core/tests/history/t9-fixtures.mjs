/**
 * The T9 rig (ARCHITECTURE.md §2.7, §2.8, §5.2, §5.3): one profile home and in-process DSH processes over it,
 * shared by t9-integration.mjs (HT-PORT, HT-INT, HT-T9), t9-kill.mjs (HT-KILL, also loaded by its child process)
 * and t9-faults.mjs (HT-ENOSPC, HT-CORRUPT). Registration-free and free of node:test, so a child can import it.
 *
 * Real parts, nothing faked on the host side: the current DSH's cordis, session, projection (with dsh-goal's and
 * dsh-plan-mode's real projection units, R7), agent, system prompt,
 * tools, llm, storage (json, domain), sandbox and approval policies, native tool executor, default model, JSONL
 * persistence, checkpoint policy, workspace, sqlite session query (content search on: openAt first-search), token
 * meter and basic compaction (auto off; the rig compacts with DSH's own compactNow), and agent loop; core's
 * session.js manager session and its historyPort(); history's SessionStore, journal store, durable files, rebind
 * registry, fence and coordinator (createRotation with every §2.7 dependency) or createHistory (index.js).
 * The only stand-ins: the model adapter (tests/manager/inproc.mjs fakeModel: answers text at once), recording
 * RebindParticipants (b6-fixtures.mjs), enabled(live) for createRotation, and the test-only faults port.
 * Black box: modules are imported bound to the current DSH; only exports and documented signatures are used.
 */
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { format } from 'node:util'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'
import { generate } from 'fishball-test-helpers/session-fixture'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { settleFor, untilOrFail } from 'fishball-test-helpers/wait'
import { INPROC, fakeModel } from '../manager/inproc.mjs'
import { moduleOf } from './b2-fixtures.mjs'
import { Participant, REQ as B6REQ, plain } from './b6-fixtures.mjs'
import { spyFs } from './b4-durable.mjs'

/** The requirements T9 adds (§2.8), restated; never read from the implementation. */
export const REQ = Object.freeze({
  ...B6REQ,
  /** §2.8 layer 3: the only event that is not a write. */
  notAWrite: 'session/end-seed',
  /** §2.8: session.start()'s line for any recovery refusal; never the damaged-record line. */
  startRefusal: 'history trim recovery keeps the manager unactivated',
  damaged: 'damaged',
  terminal: Object.freeze(['done', 'rolled-back']),
  successorPrefix: 'session-fishball-',
  ownedError: 'SessionAlreadyOwnedError',
  levels: Object.freeze({ warn: 'warn', error: 'error' }),
})

export const T9 = Object.freeze({
  tempPrefix: 'fbtest-ht-t9-',
  dirs: Object.freeze({ storage: 'storage', sessions: 'sessions', fishball: 'fishball', pointer: 'chat.json', history: 'history', parked: 'parked-generations' }),
  /** The manager's cwd as core's session.js makes it (<home>/fishball/assistant; observed on a created manager). */
  managerCwd: Object.freeze(['fishball', 'assistant']),
  memory: ':memory:', openAt: 'first-search',
  loggerName: 'fishball-history-t9',
  participants: Object.freeze(['t9-first', 't9-second']),
  services: Object.freeze({ agents: 'agents', profileContext: 'profileContext', compaction: 'compaction', query: 'sessionQuery', workspaces: 'workspaceRegistry', projections: 'sessionProjections' }),
  /** DSH's real operational-state units the hand-off compares (R7): [package, export], registered on sessionProjections. */
  units: Object.freeze([['dsh-goal', 'goalProjectionDefinition'], ['dsh-plan-mode', 'planProjectionDefinition']]),
  event: Object.freeze({ sessionEvent: 'session/event', compactionEnd: 'compaction/end', user: 'user/message', assistant: 'assistant/message' }),
  userSource: Object.freeze({ kind: 'user' }), role: 'user', textBlock: 'text',
  /** Harness waits only (never an oracle). */
  wait: Object.freeze({ stateMs: 120000, pollMs: 50, quietMs: 400, turnMs: 30000 }),
  fixtureSeed: 1,
  turnsBeforeCompaction: 3, ownerText: 'fbtest ht-t9 owner line ', afterCompaction: 'after the compaction',
  commandId: 'fbtest-ht-t9-compact',
  /** The child process (t9-child.mjs): its entry, its one environment variable (a JSON spec) and messages. */
  child: Object.freeze({
    entry: path.join(import.meta.dirname, 't9-child.mjs'), env: 'FBTEST_HT_T9_CHILD',
    mode: Object.freeze({ lease: 'lease', rotate: 'rotate' }),
    message: Object.freeze({ held: 'held', reached: 'reached', release: 'release', released: 'released', failed: 'failed' }),
    readyMs: 120000, exitMs: 20000, kill: 'SIGKILL',
  }),
})

/** DSH plugins in load order: [package, loaded as a module row (true) or its default export, config(root)]. */
const PLUGINS = Object.freeze([
  ['dsh-session', false, () => ({})], ['dsh-session-projection', false, () => ({})], ['dsh-agent', false, () => ({})],
  ['dsh-system-prompt', false, () => ({})], ['dsh-tools', false, () => ({})], ['dsh-llm', false, () => ({})],
  ['dsh-storage', false, () => ({})], ['dsh-storage-json', true, (root) => ({ root: path.join(root, T9.dirs.storage) })],
  ['dsh-storage-domain', true, () => ({ backend: 'json' })],
  ['dsh-sandbox-policy', false, () => ({})], ['dsh-user-approval', false, () => ({})], [INPROC.executor, true, () => ({})],
  [INPROC.defaultModel, false, () => ({ provider: INPROC.provider, model: INPROC.models.dshDefault })],
  [INPROC.persistence, true, (root) => ({ root: path.join(root, T9.dirs.sessions), compression: 'none' })],
  [INPROC.checkpoint, true, () => ({})], ['dsh-workspace', false, () => ({})],
  ['dsh-session-query-sqlite', false, () => ({ path: T9.memory, openAt: T9.openAt })],
  ['dsh-token-meter', false, () => ({})], ['dsh-compaction-basic', false, () => ({ auto: false })],
])

let bound
/** The history modules and core's session.js, bound once. */
export async function t9Modules() {
  bound ??= (async () => {
    const names = ['rotation', 'index', 'recovery', 'fence', 'journal', 'durable', 'rebind', 'errors', 'session-store', 'constants']
    const mods = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await moduleOf(n)])))
    mods.session = await importBound(INPROC.modules.session)
    return mods
  })()
  return bound
}

/** A held promise: `wait()` resolves once `open()` is called. */
export function gate() {
  const opened = Promise.withResolvers()
  return { wait: () => opened.promise, open: () => opened.resolve(), promise: opened.promise }
}

/**
 * A faults port that holds the occurrence-th (point, phase) until released; `reached` resolves when it is
 * held. `match(point)` may be a string or a predicate (points carry session ids).
 */
export function barrier(match, phase, { occurrence = 1, onReach } = {}) {
  const reached = Promise.withResolvers()
  const hold = gate()
  let seen = 0
  const hit = (point) => (typeof match === 'function' ? match(point) : point === match)
  return {
    reached: reached.promise, open: hold.open,
    faults: async (arg) => {
      if (!(hit(arg.point) && arg.phase === phase && ++seen === occurrence)) return
      reached.resolve(arg)
      await onReach?.(arg)
      await hold.wait()
    },
  }
}
/** A faults port that throws (a crash, §2.7) at the occurrence-th (point, phase). */
export function crashAt(match, phase, occurrence = 1) {
  const error = new Error('injected crash (HT-T9 faults port)')
  let seen = 0
  const hit = (point) => (typeof match === 'function' ? match(point) : point === match)
  return { error, faults: async (arg) => { if (hit(arg.point) && arg.phase === phase && ++seen === occurrence) throw error } }
}
/** Points carrying an id ('stage:<id>', 'remove:<id>') matched by their prefix. */
export const pointOf = (prefix) => (point) => String(point).startsWith(prefix)

const temps = new TempDirsHelper()

/** One profile home (temp folder) that outlives its processes. */
export class T9Home {
  /** A fresh home; `root` reuses an existing folder (a child process gets its parent's). */
  static create(root) {
    const home = new T9Home()
    home.owned = root === undefined
    home.root = root ?? temps.make(T9.tempPrefix)
    home.directory = path.join(home.root, T9.dirs.fishball)
    home.pointerFile = path.join(home.directory, T9.dirs.pointer)
    home.lockFile = path.join(home.directory, REQ.lock.folder, REQ.lock.file)
    home.cwd = path.join(home.root, ...T9.managerCwd)
    fs.mkdirSync(home.cwd, { recursive: true })
    return home
  }
  dispose() { if (this.owned) temps.remove(this.root) }
  /** A plain journal store for the test's own reads. */
  async files() { return (await t9Modules()).journal.createJournalStore({ directory: this.directory, pointerFile: this.pointerFile, now: () => Date.now() }) }
  async latest() { return plain(await (await this.files()).latestJournal()) }
  async pointer() { return plain(await (await this.files()).readPointer()) }
  async pointerBytes() { return fsp.readFile(this.pointerFile, 'utf8').catch(() => undefined) }
  async generations() { return (await this.files()).generations() }
  async journalOf(g) { return plain(await (await this.files()).readJournal(g)) }
  async journalPath(g) { return (await this.files()).paths(g).journal }
  /** Waits (harness) until the latest journal is in one of states. */
  async until(states, timeoutMs = T9.wait.stateMs) {
    await untilOrFail(async () => states.includes((await this.latest())?.state), timeoutMs, 'journal ' + states.join('|'))
    return this.latest()
  }
  /**
   * Waits (harness) until a generation later than `generation` is in one of states. A wait for "the next
   * rotation" must name the generation it follows: right after a triggering turn the latest journal can still be
   * the earlier (terminal) one, because the job the trigger queued has not written its first journal yet.
   */
  async untilAfter(generation, states, timeoutMs = T9.wait.stateMs) {
    const later = async () => { const j = await this.latest(); return j?.generation > generation && states.includes(j.state) }
    await untilOrFail(later, timeoutMs, 'a generation after ' + generation + ' in ' + states.join('|'))
    return this.latest()
  }
  /**
   * The sessions a finished history keeps (§2.10 "What is kept"): every generation's source, archives and successor
   * that were stored (a failed generation's orphans too), and the pointer's session; nothing is ever deleted.
   */
  async keptSessions(exists) {
    const ids = new Set([(await this.pointer()).sessionId])
    for (const g of await this.generations()) {
      const j = await this.journalOf(g)
      for (const id of [j?.sourceSessionId, ...(j?.archives ?? []).map((a) => a.sessionId), j?.successor?.sessionId]) if (id && await exists(id)) ids.add(id)
    }
    return [...ids].sort()
  }
  /** The T1 manager fixture for this home's manager cwd, on the rig's model. */
  fixture(seed = T9.fixtureSeed) {
    return generate({ profile: 'unit', seed, cwd: this.cwd, model: { provider: INPROC.provider, model: INPROC.models.dshDefault } })
  }
}

/** fixture ({header, events}) with log-only events appended: entries [type, data | (time) → data], each 1 ms after the last. */
export function withTail(fixture, entries) {
  const events = [...fixture.events]
  for (const [type, data] of entries) {
    const time = events.at(-1).time + 1
    events.push({ type, seq: events.length, time, data: typeof data === 'function' ? data(time) : data })
  }
  return { ...fixture, events }
}

/** A recording note sink for b6-fixtures' Participant. */
const SINK = Object.freeze({ note() {} })

/**
 * One in-process DSH over a home. Options:
 * - coordinator: 'rotation' (createRotation, every §2.7 dependency) | 'history' (createHistory) | 'none';
 * - seed: stage the T1 manager fixture and point chat.json at it before the manager starts (a fresh home);
 * - enabled(live) (rotation only, default true), faults (rotation only), durablePort (spyFs options for
 *   durable.js's fs port), storeWrap(store) (a SessionStore decorator), onRequest (the model's request hook);
 * - participants: the recording participants' ids (default T9.participants);
 * - recover: pass the coordinator's recover() to session.start() (default true, as main/index.js does);
 * - newId(prefix?) (rotation only): the coordinator's id source (default prefix + UUID);
 * - filesWrap(files), portWrap(port) (rotation only): decorators of the journal store and the session port the
 *   coordinator gets (a fault after a real write, e.g. a failed read-back after the rename).
 */
export class T9Process {
  static async open(home, options = {}) {
    const p = new T9Process(home, options)
    await p.#compose()
    return p
  }
  constructor(home, options) {
    Object.assign(this, { home, options, logs: [], state: { requests: [], holdNext: undefined, onRequest: options.onRequest } })
  }
  async #compose() {
    const { home, options } = this
    const M = await t9Modules()
    const cordis = await importDsh(INPROC.cordis)
    const ctx = this.ctx = new cordis.Context()
    ctx.logger.exporter({ levels: { default: 3 }, export: (m) => this.logs.push({ name: m.name, type: m.type, text: format(...m.args) }) })
    for (const [name, row, config] of PLUGINS) {
      const mod = await importDsh(name)
      await ctx.plugin(row ? mod : mod.default, config(home.root)).await()
    }
    const projections = ctx.get(T9.services.projections)
    for (const [name, unit] of T9.units) projections.register((await importDsh(name))[unit])
    ctx.llm.registerAdapter([INPROC.provider], fakeModel((await importDsh(INPROC.llm)).LlmAdapter, this.state))
    await ctx.plugin((await importDsh(INPROC.agentLoop)).default, { agents: [], maxParallelToolCalls: 1 }).await()
    ctx.provide(T9.services.profileContext, { home: home.root })
    const store = new M['session-store'].SessionStore(ctx)
    this.store = options.storeWrap ? options.storeWrap(store) : store
    if (options.seed) await this.seed()
    this.manager = M.session.createManagerSession(ctx, {
      // main/index.js's manager-only X2 setup: the manager's session/event feeds observe (§2.7 wiring).
      setup: (agentCtx) => agentCtx.on(T9.event.sessionEvent, (session, event) => this.coordinator?.observe(ctx.agents.get(session.id) ?? { id: session.id }, event)),
      published: async () => {},
      model: () => undefined,
    })
    this.port = this.manager.historyPort()
    this.participants = (options.participants ?? T9.participants).map((id) => new Participant(id, SINK))
    const logger = ctx.logger(T9.loggerName)
    if (options.coordinator === 'history') {
      this.coordinator = M.index.createHistory(ctx, { session: this.port, participants: this.participants, logger })
    } else if (options.coordinator !== 'none') {
      const registry = M.rebind.createRebindRegistry()
      for (const participant of this.participants) registry.register(participant)
      this.faultLog = []
      this.coordinator = M.rotation.createRotation({
        files: options.filesWrap ? options.filesWrap(this.port.files) : this.port.files,
        durable: options.durablePort ? M.durable.createDurableFiles(spyFs(options.durablePort).port) : M.durable.createDurableFiles(),
        store: this.store, manager: options.portWrap ? options.portWrap(this.port) : this.port, registry,
        fence: M.fence.createFence({ lockFile: home.lockFile, store: this.store, registry }),
        query: ctx.get(T9.services.query),
        projections: () => ctx.sessions.messageProjections,
        operational: () => ctx.get(T9.services.projections),
        enabled: (live) => (options.enabled ?? (() => true))(live),
        newId: options.newId ?? ((prefix) => (typeof prefix === 'string' ? prefix : REQ.successorPrefix) + randomUUID()),
        now: () => Date.now(), logger,
        faults: async (arg) => { this.faultLog.push(plain(arg)); await options.faults?.(arg) },
      })
    }
    this.startOutcome = await this.manager.start(this.coordinator && options.recover !== false ? { recover: () => this.coordinator.recover() } : undefined)
  }
  /** Stage the T1 fixture as the manager's log and record it (the §8.1 placement). */
  async seed() {
    const f = this.home.fixture()
    await this.store.stage(f.header, f.events)
    // A fresh home: no pointer is expected (§2.10 I2, the first record expects none).
    await (await this.home.files()).writePointer({ sessionId: f.header.id }, undefined)
    this.home.seeded = f
  }
  /** The app's order after start(): activation, then resume() at app ready (§2.7 wiring). */
  async ready() {
    const agent = await this.manager.activate()
    await this.coordinator?.resume()
    return agent
  }
  /** One owner message on agent; resolves once its model request started (the turn may still run). */
  async startTurn(agent, text) {
    const llm = await importDsh(INPROC.llm)
    const from = this.state.requests.length
    agent.followup(llm.freezeMessage({ id: 'fbtest-ht-t9-u' + randomUUID(), role: T9.role, content: [{ type: T9.textBlock, text }], source: T9.userSource }))
    await untilOrFail(() => this.state.requests.length > from, T9.wait.turnMs, 'model request')
  }
  /** One owner turn on agent; resolves when the agent is idle again. */
  async turn(agent, text) {
    await this.startTurn(agent, text)
    await agent.whenIdle()
  }
  /** A completed compaction of the live manager, then a settled turn (the §2.3 trigger, Q4). */
  async boundary(agent, turns = T9.turnsBeforeCompaction) {
    for (let i = 0; i < turns; i++) await this.turn(agent, T9.ownerText + i)
    const result = await this.compact(agent)
    if (!result) throw new Error('harness: compactNow compacted nothing')
    await this.turn(agent, T9.ownerText + T9.afterCompaction)
    return result
  }
  /** A live session other than the manager, made by DSH's agents in the manager's cwd, after one owner turn; answers its handle. */
  async openSession(sessionId) {
    const handle = await this.ctx.get(T9.services.agents).create({ sessionId, agentOptions: { provider: INPROC.provider, model: INPROC.models.dshDefault }, meta: { cwd: this.home.cwd } })
    // One turn, so DSH has a durable log to keep (a created session with no turn is not stored).
    await this.turn(handle.agent, T9.ownerText + sessionId)
    return handle
  }
  /** A session other than the manager, made by DSH's agents in the manager's cwd (a resumable stored log). */
  async createSession(sessionId) {
    const handle = await this.openSession(sessionId)
    await this.ctx.sessions.flush(handle.agent.session)
    await handle.dispose()
    return sessionId
  }
  /** DSH's own manual compaction of the live manager (dsh-compaction-basic compactNow). */
  compact(agent) { return this.ctx.get(T9.services.compaction).compactNow(agent, new AbortController().signal, T9.commandId) }
  /** A session's durable events (cold read through DSH's persistence). */
  async events(id) { return this.store.readCold(id) }
  async exists(id) { return (await this.ctx.sessionPersistence.stat(id)) !== undefined }
  async listed() { return (await this.ctx.sessionPersistence.list()).map((item) => item.header?.id ?? item.id) }
  /** Whether id is a member of the manager cwd's workspace and not archived there (§2.10: the source is never retired). */
  async member(id) {
    const registry = this.ctx.get(T9.services.workspaces)
    const members = (await registry.resolveByPath(this.home.cwd))?.sessionIds ?? []
    return members.includes(id) && !(registry.archivedSessionIds ?? []).includes(id)
  }
  /** Resume id through DSH's agents (a stale tab's POST resumes the session the same way); answers the handle. */
  resumeElsewhere(id) { return this.ctx.get(T9.services.agents).resume({ resumeSessionId: id }) }
  logText(fragment) { return this.logs.filter((l) => l.text.includes(fragment)) }
  async quiet(ms = T9.wait.quietMs) { await settleFor(ms) }
  async close() {
    if (this.closed) return
    this.closed = true
    await this.coordinator?.close().catch(() => {})
    this.manager?.close()
    await this.ctx.fiber.dispose()
  }
}

/**
 * A child process (t9-child.mjs) running the rig over `spec.root`; `next(type)` resolves with the next message of
 * that type (rejects on a 'failed' message or an exit first), `kill()` is a real SIGKILL (no clean-up runs).
 */
export function spawnChild(spec) {
  const child = fork(T9.child.entry, { env: { ...process.env, [T9.child.env]: JSON.stringify(spec) }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (d) => { output += d })
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })))
  const next = (type) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('child: no ' + type + ' message\n' + output)), T9.child.readyMs)
    const done = (fn, value) => { clearTimeout(timer); child.off('message', onMessage); fn(value) }
    const onMessage = (msg) => {
      if (msg?.type === type) done(resolve, msg)
      else if (msg?.type === T9.child.message.failed) done(reject, new Error('child failed: ' + msg.error + '\n' + output))
    }
    child.on('message', onMessage)
    exited.then((e) => done(reject, new Error('child exited ' + JSON.stringify(e) + ' before ' + type + '\n' + output)))
  })
  return {
    child, next, exited, output: () => output,
    send: (type) => child.send({ type }),
    async kill() { child.kill(T9.child.kill); return exited },
  }
}
/** A second process holding the write lease of `sessionId` (§5.2 HT-INT-05) until stop(). */
export async function holdLease(root, sessionId) {
  const c = spawnChild({ mode: T9.child.mode.lease, root, sessionId })
  await c.next(T9.child.message.held)
  let stopped
  return { stop: () => (stopped ??= (async () => { c.send(T9.child.message.release); await c.next(T9.child.message.released).catch(() => {}); await c.exited })()) }
}

/** One case's home and processes (node:test `t`); one teardown closes every process, then removes the home. */
export function t9Scope(t) {
  const home = T9Home.create()
  const procs = []
  t.after(async () => { for (const p of procs.reverse()) await p.close().catch(() => {}); home.dispose() })
  return { home, open: async (options) => { const p = await T9Process.open(home, options); procs.push(p); return p } }
}
/**
 * A seeded rotation process whose job crashes (§2.7 faults) at (point, phase); answers the source id and the
 * latest journal once the process is closed (and the closed process: its recording participants). setup(p) runs
 * before ready().
 */
export async function cutRun(s, point, phase, { occurrence = 1, setup } = {}) {
  const crash = crashAt(point, phase, occurrence)
  const p = await s.open({ coordinator: 'rotation', seed: true, faults: crash.faults })
  await setup?.(p)
  const outcome = await p.ready().then(() => undefined, (e) => e)
  if (outcome !== crash.error) throw new Error('harness: the job did not crash at ' + point + ' ' + phase + ' (' + (outcome?.message ?? 'no crash') + ')')
  await p.close()
  return { source: s.home.seeded.header.id, journal: await s.home.latest(), proc: p }
}

/** idOf(agent or handle): the session id of what resolveAgent / activate / resume answered. */
export const idOf = (x) => x?.id ?? x?.agent?.id ?? x?.session?.id

export { plain }
