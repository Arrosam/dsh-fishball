/**
 * HT-V3-FUZZ: a seeded fault-injection property test of ARCHITECTURE.md §2.6 "Expected end states" (I1–I8, the settle
 * table) on the T9 rig; the oracle reads only the disk, DSH's persistence and DSH's session query. Per seed (mulberry32):
 * a T1 manager fixture, two unrelated sessions, every FUZZ.planModeEvery-th seed in plan mode, half the seeds a second
 * boundary, and 1–3 FAULT kinds (crash, pointer-error, journal-error, competing-pointer incl. a genuinely other session,
 * pointer-moved incl. back to the generation-0 source, lease-refused, owner-message, step-failure, late-write,
 * retrieval-crash, shadowed-owner), the first one reached by a fault-free run (REACHED). A seed with no effective fault
 * fails. After restarts until settled and a fresh process the oracle checks: settled (terminal or a documented stop),
 * pointer / manager / load (a fresh or foreign manager only after pointer-moved; after a move while running only ledger
 * and unrelated), chain, ledger (every accepted owner message found by search and read back), order (main-line
 * subsequence, every occurrence), copies (no orphan archive or successor, no text archived more often than accepted),
 * rebind (every done generation moved each participant), unrelated (byte-identical), kept (I1). CTL: a fault-free run per
 * fixture is clean; NEG: three mutations of a clean run are reported; SC: fixed plans for rare faults. Review round 7
 * mutation runs: dropping the identity dedupe (coverage), skipping the rebind, or verifyOwners always OK each fail.
 */
import assert from 'node:assert/strict'
import crypto, { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { after, before, describe } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import { settleFor } from 'fishball-test-helpers/wait'
import { INPROC } from '../manager/inproc.mjs'
import { HUNG, REQ as T9REQ, T9, T9Home, T9Process, bounded as boundedFor, idOf, readJson, withTail } from './t9-fixtures.mjs'
import { failedCheckpoint } from './t11-keep.mjs'

const require = createRequire(import.meta.url)

/** §2 restated (never read from the implementation). */
const REQ = Object.freeze({
  state: Object.freeze({ done: 'done', abandoned: 'abandoned', published: 'published' }),
  terminal: Object.freeze(['done', 'abandoned']),
  /** The documented stops (§2.0): a running journal may outlive the restarts only with this refusal (never for what chat.json names). */
  stops: Object.freeze([T9REQ.code.corrupt]),
  /** The kept-file check's violation kinds (I1). */
  byteKinds: Object.freeze(['deleted', 'rewritten']),
  /** The success-path journal states, in table order. */
  journalStates: Object.freeze(['staging', 'published', 'done']),
  /** The faults-port points of a fault-free run, in order (stage:<id> named by the staged object's role). */
  points: Object.freeze(['journal:staging', 'stage:archive', 'stage:successor', 'seqmap', 'manifest', 'pointer', 'journal:published', 'rebind', 'journal:done']),
  /** Points only a failure path reaches. */
  failurePoints: Object.freeze(['journal:abandoned']),
  phases: Object.freeze(['before', 'after']),
  stagePoint: /^stage:(.+)$/,
  /** §2.1 layout under <home>/fishball; the switch's own temp beside chat.json. */
  files: Object.freeze({ history: 'history', journal: 'journal.json', manifest: 'manifest.json', sessions: 'sessions', lock: 'session.lock', temp: '.tmp' }),
  event: Object.freeze({ user: 'user/message', assistant: 'assistant/message' }),
  ownerKind: 'user', textBlock: 'text',
  /** The page hides a question card's JSON envelope; archives keep the readable lines only (§2.2 project). */
  cardSuffix: '\n\nFishball question card answer: ',
  role: Object.freeze({ source: 'source', successor: 'successor', archive: 'archive' }),
  owned: 'SessionAlreadyOwnedError',
})

const FUZZ = Object.freeze({
  seeds: Object.freeze(Array.from({ length: 60 }, (_, i) => i + 1)),
  /** seeds side by side (independent homes); node:test suite concurrency */
  concurrency: 8,
  maxFaults: 3,
  /** restarts after the last eventful process; and the cap of processes per seed */
  restarts: 3, maxProcesses: 9,
  fixtureSeeds: Object.freeze([1, 2, 3, 4]),
  secondBoundaryOdds: 0.5,
  /** a crash point on the success path, else on the failure path (the abandoned journal write) */
  successPathOdds: 0.85,
  boundaryTurns: 2,
  /** negative control: the share of the pointed-to log's events a truncation keeps */
  truncateKeep: 0.5,
  /** pointer switches a fault may target (the first is the first publication; the second needs a second rotation) */
  switches: Object.freeze([1, 1, 2]),
  pointerModes: Object.freeze(['rename-refused', 'dir-fsync-errored']),
  journalModes: Object.freeze(['refused', 'renamed-then-errored']),
  /** equivalent: the expected session spelled with generation 0; target: the switch's own; foreign: a genuinely other session */
  competitorValues: Object.freeze(['equivalent', 'target', 'foreign']),
  leaseTargets: Object.freeze(['source']),
  ownerTargets: Object.freeze(['source', 'successor', 'archive']),
  steps: Object.freeze(['reopen', 'rebind']),
  /** pointer-moved: what chat.json becomes, and when (the first is reached by a fault-free run) */
  movedTo: Object.freeze(['deleted', 'foreign', 'source']),
  movedWhen: Object.freeze(['settled', 'running']),
  /** every n-th seed's manager log enters plan mode (a log-only plan/mode {active: true} at its tail) */
  planModeEvery: 5, planMode: 'plan/mode',
  errno: 'EIO',
  /** harness timing only (never an oracle) */
  wait: Object.freeze({ boundMs: 60000, pollMs: 150, stablePolls: 2, stableMs: 3000, jobStartMs: 5000, deliverMs: 8000, idleMs: 15000, searchPages: 50 }),
  caseTimeoutMs: 400000,
  tag: Object.freeze({ archive: 't11a-', successor: 'session-fishball-t11s-', unrelated: 'session-fishball-t11-unrelated-', foreign: 'session-fishball-t11-foreign', other: 'other-cwd', messageId: 'fbtest-ht-t11-u' }),
  text: Object.freeze({ owner: 'fbtest ht-t11 owner message', repeated: 'fbtest ht-t11 approve', unrelated: 'fbtest ht-t11 unrelated turn', placeholder: 'fbtest ht-t11 placeholder' }),
  crash: 'injected crash (HT-V3-FUZZ faults port)',
  hostError: 'injected host error (HT-V3-FUZZ)',
  hung: 'hung',
  /** log lines a hang report quotes */
  logTail: 8,
})

// ================================================================= PRNG (mulberry32; no dependency)
function prng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const pick = (rng, list) => list[Math.floor(rng() * list.length)]
const upTo = (rng, n) => 1 + Math.floor(rng() * n)
const at = (rng, points = REQ.points) => ({ point: pick(rng, points), phase: pick(rng, REQ.phases) })

/** The fault classes of the task, each drawing its parameters. */
const FAULT = Object.freeze({
  crash: (rng) => ({ kind: 'crash', ...at(rng, rng() < FUZZ.successPathOdds ? REQ.points : REQ.failurePoints) }),
  pointerError: (rng) => ({ kind: 'pointer-error', mode: pick(rng, FUZZ.pointerModes), n: pick(rng, FUZZ.switches) }),
  journalError: (rng) => ({ kind: 'journal-error', mode: pick(rng, FUZZ.journalModes), state: pick(rng, REQ.journalStates) }),
  competitor: (rng) => ({ kind: 'competing-pointer', value: pick(rng, FUZZ.competitorValues), n: pick(rng, FUZZ.switches) }),
  lease: (rng) => ({ kind: 'lease-refused', target: pick(rng, FUZZ.leaseTargets) }),
  owner: (rng) => ({ kind: 'owner-message', target: pick(rng, FUZZ.ownerTargets), ...at(rng) }),
  step: (rng) => ({ kind: 'step-failure', step: pick(rng, FUZZ.steps) }),
  late: () => ({ kind: 'late-write' }),
  retrieval: () => ({ kind: 'retrieval-crash' }),
  /** an owner message shadowed by a checkpoint whose compaction failed, appended between the plan and the fence (I3) */
  shadowed: () => ({ kind: 'shadowed-owner' }),
  moved: (rng) => ({ kind: 'pointer-moved', to: pick(rng, FUZZ.movedTo), when: pick(rng, FUZZ.movedWhen) }),
})
const pointIndex = (f) => REQ.points.indexOf(f.point) * REQ.phases.length + REQ.phases.indexOf(f.phase)
const fromStaged = (role) => (f) => pointIndex(f) >= pointIndex({ point: 'stage:' + role, phase: 'after' })
/** Whether a fault-free run reaches the fault (spec order): the first fault of a seed is one of these. */
const REACHED = Object.freeze({
  crash: (f) => REQ.points.includes(f.point),
  'pointer-error': (f) => f.n === 1,
  'journal-error': () => true,
  'competing-pointer': (f) => f.n === 1,
  'lease-refused': (f) => f.target === REQ.role.source,
  // the source is leased at every point (all are inside the fence or after it): only an archive and the successor once staged
  'owner-message': (f) => f.target !== REQ.role.source && fromStaged(f.target)(f),
  'step-failure': () => true,
  'late-write': () => true,
  'retrieval-crash': () => true,
  'shadowed-owner': () => true,
  'pointer-moved': (f) => f.when === FUZZ.movedWhen[0],
})
/** The seed's plan: fixture, second boundary, faults (the first one reached by a fault-free run). */
export function planOf(seed) {
  const planMode = seed % FUZZ.planModeEvery === 0
  const rng = prng(seed)
  const kinds = Object.values(FAULT)
  const fixtureSeed = pick(rng, FUZZ.fixtureSeeds)
  const second = rng() < FUZZ.secondBoundaryOdds
  const draw = () => pick(rng, kinds)(rng)
  let first = draw()
  while (!REACHED[first.kind](first)) first = draw()
  const faults = [first, ...Array.from({ length: upTo(rng, FUZZ.maxFaults) - 1 }, draw)]
  return { fixtureSeed, second, faults, planMode }
}

// ================================================================= small helpers
const ioError = () => Object.assign(new Error(FUZZ.errno + ': injected by HT-V3-FUZZ'), { code: FUZZ.errno })
const ownedError = () => Object.assign(new Error('session is owned (HT-V3-FUZZ)'), { name: REQ.owned })
const hostError = () => Object.assign(new Error(FUZZ.hostError), { name: 'HostError' })
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex')
const show = (value) => JSON.stringify(value)
const bounded = (promise, ms = FUZZ.wait.boundMs) => boundedFor(promise, ms)
async function pollUntil(fn, ms) {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await settleFor(FUZZ.wait.pollMs)) if (await fn()) return true
  return fn()
}
/** An owner message's readable text: the page hides a card answer's envelope. */
const readable = (text) => text.split(REQ.cardSuffix)[0]
/** A genuine owner message (§2.2 ownerMessage): a user/message whose source kind is the owner's, without a principal. */
const isOwner = (e) => e?.type === REQ.event.user && e.data?.source?.kind === REQ.ownerKind && !e.data?.principal
/** An event's readable, non-blank text blocks, in order. */
const textsOf = (e) => (e.data?.content ?? []).filter((b) => b.type === REQ.textBlock).map((b) => readable(b.text)).filter((t) => t.trim() !== '')
/** Genuine owner text blocks of a log in log order (every occurrence), envelope dropped. */
const ownerTexts = (events) => events.filter(isOwner).flatMap(textsOf)
/** Every assistant/message's text blocks (the replies an archive or the successor must keep, verbatim). */
const assistantTexts = (events) => events.filter((e) => e.type === REQ.event.assistant).flatMap(textsOf)
/** Authorship: text is a block of a genuine owner message (never an assistant message, a checkpoint, a notice or metadata). */
const holds = (event, text) => isOwner(event) && textsOf(event).includes(text)
/** How often each value occurs. */
const countsOf = (values) => values.reduce((counts, value) => counts.set(value, (counts.get(value) ?? 0) + 1), new Map())
/** The JSONL lines of a session file as events (the header and torn lines skipped). */
const linesOf = (bytes) => String(bytes).split('\n').flatMap((line) => { try { return [JSON.parse(line)] } catch { return [] } })

// ================================================================= the fs interception (fs-level faults)
const INTERCEPT = { worlds: new Set(), saved: undefined, handles: new WeakMap() }
const worldOf = (file) => { for (const w of INTERCEPT.worlds) if (w.owns(file)) return w }
async function installFs() {
  const promises = require('node:fs/promises')
  const probe = await promises.open(os.tmpdir(), 'r')
  const proto = Object.getPrototypeOf(probe)
  await probe.close()
  const saved = INTERCEPT.saved = { rename: promises.rename, open: promises.open, sync: proto.sync, proto, promises }
  promises.rename = async (from, to) => { const w = worldOf(to); return w ? w.rename(saved.rename, from, to) : saved.rename(from, to) }
  promises.open = async (file, ...rest) => {
    const handle = await saved.open(file, ...rest)
    if (worldOf(file)) INTERCEPT.handles.set(handle, String(file))
    return handle
  }
  proto.sync = async function sync() {
    const file = INTERCEPT.handles.get(this)
    const w = file && worldOf(file)
    if (w) await w.beforeSync(file)
    return saved.sync.call(this)
  }
  syncBuiltinESMExports()
}
function restoreFs() {
  const saved = INTERCEPT.saved
  if (!saved) return
  Object.assign(saved.promises, { rename: saved.rename, open: saved.open })
  saved.proto.sync = saved.sync
  syncBuiltinESMExports()
  INTERCEPT.saved = undefined
}

/** Effective-fault statistics over the module's seeds (printed after the suite). */
const STATS = { seeds: 0, failed: 0, faults: {}, effective: {}, effectiveSeeds: 0 }
function count(world) {
  STATS.seeds++
  if (world.faults.some((f) => f.effect)) STATS.effectiveSeeds++
  for (const f of world.faults) {
    const key = [f.kind, f.mode, f.to, f.when].filter(Boolean).join(':')
    STATS.faults[key] = (STATS.faults[key] ?? 0) + 1
    if (f.effect) STATS.effective[key] = (STATS.effective[key] ?? 0) + 1
  }
}

// ================================================================= one seed's world
class World {
  constructor(seed, plan) {
    Object.assign(this, { seed, ...plan, ledger: [], seen: new Map(), violations: [], reported: new Set(), messages: 0, swaps: 0, processes: 0, lastEventful: 0, log: [], managersAllowed: new Set(), rebinds: [], unbound: new Set() })
  }
  get rendered() { return 'seed ' + this.seed + ' fixture ' + this.fixtureSeed + (this.second ? ' +second boundary' : '') + (this.planMode ? ' +plan mode' : '') + ' faults ' + show(this.faults) }
  owns(file) {
    const f = String(file)
    return [this.home.root, this.realRoot].some((root) => f.startsWith(root + path.sep))
  }
  canonical(file) { const f = String(file); return f.startsWith(this.realRoot + path.sep) ? this.home.root + f.slice(this.realRoot.length) : f }
  get pointerFile() { return this.home.pointerFile }
  violate(kind, detail) {
    const key = kind + ' ' + detail
    if (this.reported.has(key)) return
    this.reported.add(key)
    this.violations.push({ kind, detail })
  }
  fire(f, outcome, effective = true) {
    f.fired = (f.fired ? f.fired + '; ' : '') + 'p' + this.processes + (this.point ? ' @' + this.point : '') + ': ' + outcome
    f.effect ||= effective
    if (effective) this.lastEventful = this.processes
  }
  pending(kind, match = () => true) { return this.active ? this.faults.find((f) => f.kind === kind && !f.fired && match(f)) : undefined }

  // ------------------------------------------------------------- durable facts (disk, read by the test)
  generations() {
    const dir = path.join(this.home.directory, REQ.files.history)
    let names = []
    try { names = fs.readdirSync(dir) } catch { return [] }
    return names.filter((n) => /^\d+$/.test(n)).map(Number).sort((a, b) => a - b)
  }
  journal(g) { return readJson(path.join(this.home.directory, REQ.files.history, String(g), REQ.files.journal)) }
  latest() { const g = this.generations().at(-1); return g === undefined ? undefined : this.journal(g) }
  pointer() { return readJson(this.pointerFile) }
  roleOf(id) { return id.includes(FUZZ.tag.archive) ? REQ.role.archive : id.startsWith(FUZZ.tag.successor) ? REQ.role.successor : REQ.role.source }

  // ------------------------------------------------------------- I1 kept-file snapshots
  async scan() {
    const out = new Map()
    const walk = async (dir) => {
      let entries = []
      try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        const file = path.join(dir, e.name)
        if (e.isDirectory()) await walk(file)
        else if (!e.name.endsWith(REQ.files.temp)) out.set(path.relative(this.home.root, file), await fsp.readFile(file).catch(() => undefined))
      }
    }
    await walk(path.join(this.home.root, REQ.files.sessions))
    return out
  }
  /** Every session file seen before is still there and appended to only; a lock file only has to exist. */
  async checkKept(when) {
    const now = await this.scan()
    for (const [rel, before] of this.seen) {
      const bytes = now.get(rel)
      if (bytes === undefined) this.violate('deleted', rel + ' (gone ' + when + ')')
      else if (path.basename(rel) === REQ.files.lock) continue
      else if (bytes.length < before.size || sha(bytes.subarray(0, before.size)) !== before.hash) this.violate('rewritten', rel + ' lost or rewrote earlier bytes (' + when + ')')
    }
    for (const [rel, bytes] of now) if (bytes !== undefined) this.seen.set(rel, { size: bytes.length, hash: sha(bytes) })
  }
  async folderHash(p, id) {
    const dir = path.dirname((await p.ctx.sessionPersistence.stat(id)).location.path)
    const names = (await fsp.readdir(dir)).sort()
    return sha(Buffer.concat(await Promise.all(names.map(async (n) => Buffer.concat([Buffer.from(n + '\0'), await fsp.readFile(path.join(dir, n))])))))
  }

  // ------------------------------------------------------------- owner messages (the ledger)
  /** How often text is a genuine owner block in id's JSONL file as persisted now. */
  async stored(p, id, text) {
    const stat = await p.ctx.sessionPersistence.stat(id).catch(() => undefined)
    const bytes = stat && await fsp.readFile(stat.location.path).catch(() => undefined)
    return bytes === undefined ? 0 : ownerTexts(linesOf(bytes)).filter((t) => t === text).length
  }
  nextText() { return FUZZ.text.owner + ' s' + this.seed + 'n' + (++this.messages) + ' ' + randomUUID().slice(0, 8) }
  /** An owner's message to id (the live manager's turn, else a stale tab's resume); ledgered once persisted, main-line when chat.json named id. */
  async deliver(p, id, text = this.nextText()) {
    if (!id) return { refused: 'no session' }
    const main = this.pointer()?.sessionId === id
    const before = await this.stored(p, id, text)
    const live = p.port.live()
    let handle
    if (!(live && idOf(live) === id)) {
      // a stale tab's POST carries the page's model selection (an archive records none)
      const resumed = await bounded(p.ctx.get(T9.services.agents).resume({ resumeSessionId: id, agentOptions: { provider: INPROC.provider, model: INPROC.models.dshDefault } }), FUZZ.wait.idleMs)
      if (resumed === HUNG || resumed.error) return { refused: resumed === HUNG ? FUZZ.hung : resumed.error?.name ?? String(resumed.error) }
      handle = resumed.value
    }
    const agent = handle?.agent ?? live
    try {
      const llm = await importDsh(INPROC.llm)
      agent.followup(llm.freezeMessage({ id: FUZZ.tag.messageId + randomUUID(), role: T9.role, content: [{ type: T9.textBlock, text }], source: T9.userSource }))
      const stored = await pollUntil(async () => { await p.ctx.sessions.flush(agent.session).catch(() => {}); return (await this.stored(p, id, text)) > before }, FUZZ.wait.deliverMs)
      await bounded(agent.whenIdle(), FUZZ.wait.idleMs)
      await p.ctx.sessions.flush(agent.session).catch(() => {})
      if (!stored) return { refused: 'not stored' }
      this.ledger.push({ text, by: id, main })
      return { accepted: text }
    } finally {
      await handle?.dispose().catch(() => {})
    }
  }

  // ------------------------------------------------------------- fs-level faults (called by the interception)
  /** The switch's own temp beside chat.json (<file>.<unique>.tmp). */
  isSwitchTemp(file) { const name = path.basename(this.canonical(file)); return path.dirname(this.canonical(file)) === path.dirname(this.pointerFile) && name.startsWith(path.basename(this.pointerFile) + '.') && name.endsWith(REQ.files.temp) }
  async rename(real, from, to) {
    const dst = this.canonical(to)
    if (this.active && dst === this.pointerFile && this.isSwitchTemp(from)) {
      const n = ++this.swaps
      const competitor = this.pending('competing-pointer', (f) => f.n === n)
      if (competitor) {
        const current = readJson(this.pointerFile)
        const value = this.competitorValue(competitor, current)
        fs.writeFileSync(this.pointerFile, JSON.stringify(value) + '\n')
        this.fire(competitor, 'chat.json ← ' + show(value) + ' between the read and the rename', !isDeepStrictEqual(value, current))
      }
      const error = this.pending('pointer-error', (f) => f.n === n && f.mode === 'rename-refused')
      if (error) { this.fire(error, 'rename over chat.json refused'); throw ioError() }
      await real(from, to)
      this.renamed = n
      return
    }
    if (this.active && path.basename(dst) === REQ.files.journal) {
      const state = readJson(this.canonical(from))?.state
      const error = this.pending('journal-error', (f) => f.state === state)
      if (error?.mode === 'refused') { this.fire(error, 'journal ' + state + ' refused'); throw ioError() }
      await real(from, to)
      if (error) { this.fire(error, 'journal ' + state + ' renamed, then EIO'); throw ioError() }
      return
    }
    return real(from, to)
  }
  async beforeSync(file) {
    if (!this.active || this.canonical(file) !== this.home.directory || this.renamed === undefined) return
    const n = this.renamed
    this.renamed = undefined
    const error = this.pending('pointer-error', (f) => f.n === n && f.mode === 'dir-fsync-errored')
    if (error) { this.fire(error, 'directory fsync after the rename: EIO'); throw ioError() }
  }
  /** The pointer the switch under way installs: its own temp beside chat.json (<file>.<unique>.tmp; the newest one). */
  switchTemp() {
    const folder = path.dirname(this.pointerFile)
    const temps = fs.readdirSync(folder).filter((n) => n.startsWith(path.basename(this.pointerFile) + '.') && n.endsWith(REQ.files.temp)).map((n) => path.join(folder, n))
    const newest = temps.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
    return newest && readJson(newest)
  }
  /** A competitor's pointer: the switch's own target, or the expected manager session with generation 0 spelled out. */
  competitorValue(f, current, temp = this.switchTemp()) {
    if (f.value === 'target' && !temp) this.violate('harness', 'competing-pointer "target": the switch\'s own temp was not found')
    if (f.value === 'target' && temp) return temp
    if (f.value === 'foreign') return { sessionId: FUZZ.tag.foreign }
    return current?.generation === undefined ? { ...current, generation: 0 } : { ...current }
  }

  // ------------------------------------------------------------- port / store faults
  wrapStore(store) {
    const w = this
    return new Proxy(store, {
      get(target, key) {
        if (key === 'readCold') {
          return async (id, ...rest) => {
            // the plan's read of the manager's log: no generation yet, or the latest terminal
            const j = w.latest()
            const planning = id === w.pointer()?.sessionId && (!j || REQ.terminal.includes(j.state))
            const f = planning && w.pending('retrieval-crash')
            if (f) { w.fire(f, 'crash inside the plan step\'s read of ' + id); w.crashed = w.processes; throw new Error(FUZZ.crash) }
            return target.readCold(id, ...rest)
          }
        }
        if (key === 'lease') {
          return async (id, ...rest) => {
            const j = w.latest()
            // §2.0: the fence leases the pointer's session before any journal of its attempt exists
            const role = id === j?.sourceSessionId || id === w.pointer()?.sessionId ? REQ.role.source : id === j?.successor?.sessionId ? REQ.role.successor : undefined
            const f = role && w.pending('lease-refused', (x) => x.target === role)
            if (f) { w.fire(f, 'lease of the ' + role + ' refused'); throw ownedError() }
            return target.lease(id, ...rest)
          }
        }
        const value = target[key]
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }
  wrapPort(port, holder) {
    const w = this
    return Object.freeze({
      ...port,
      // shadowed-owner: on the live manager between the plan and the fence (§2.0: that attempt defers, the next plan declines)
      quiesce: async (fn) => {
        const shadowed = holder.p && w.pending('shadowed-owner')
        if (shadowed) {
          const text = await failedCheckpoint(holder.p, port.live() ?? await holder.p.manager.activate()).catch((error) => { w.log.push('shadow: ' + error.message.split('\n')[0]) })
          w.fire(shadowed, text === undefined ? 'no owner message on the surface to shadow' : 'owner message shadowed by a failed compaction', text !== undefined)
        }
        return port.quiesce(fn)
      },
      reopen: async (...args) => {
        const f = w.pending('step-failure', (x) => x.step === 'reopen')
        if (f) { w.fire(f, 'reopen failed'); throw hostError() }
        return port.reopen(...args)
      },
    })
  }
  armRebind(p) {
    p.participants[1].fail = () => {
      const f = this.pending('step-failure', (x) => x.step === 'rebind')
      if (!f) return undefined
      this.fire(f, 'rebind failed')
      return hostError()
    }
  }
  /** The faults port of every process (the coordinator's test-only port): kept-file check, owner messages, crashes. */
  async onFault(arg, holder) {
    if (!this.active) return
    const point = String(arg.point).replace(REQ.stagePoint, (_, id) => 'stage:' + this.roleOf(id))
    this.point = point + '/' + arg.phase
    await this.checkKept('at ' + this.point)
    const hit = (f) => f.point === point && f.phase === arg.phase
    const owner = holder.p && this.pending('owner-message', hit)
    if (owner) {
      const j = this.latest()
      const id = { source: j?.sourceSessionId ?? this.pointer()?.sessionId, successor: j?.successor?.sessionId, archive: j?.archives?.[0]?.sessionId }[owner.target]
      const r = await this.deliver(holder.p, id)
      this.fire(owner, r.accepted ? 'accepted by the ' + owner.target + ' ' + id : 'refused by the ' + owner.target + ' (' + r.refused + ')', Boolean(r.accepted))
    }
    const crash = this.pending('crash', hit)
    if (crash) { this.fire(crash, 'crash'); this.crashed = this.processes; throw new Error(FUZZ.crash) }
  }

  // ------------------------------------------------------------- processes
  async setup() {
    this.home = T9Home.create()
    this.realRoot = fs.realpathSync(this.home.root)
    const base = this.home.fixture.bind(this.home)
    this.home.fixture = () => (this.planMode ? withTail(base(this.fixtureSeed), [[FUZZ.planMode, { active: true }]]) : base(this.fixtureSeed))
    INTERCEPT.worlds.add(this)
    const p = await T9Process.open(this.home, { coordinator: 'none', seed: true })
    try {
      this.source = this.home.seeded.header.id
      for (const text of ownerTexts(this.home.seeded.events)) {
        if (await this.stored(p, this.source, text) < 1) throw new Error('harness: a fixture owner message is not stored: ' + text.slice(0, 40))
        this.ledger.push({ text, by: this.source, main: true })
      }
      const other = path.join(this.home.root, FUZZ.tag.other)
      await fsp.mkdir(other, { recursive: true })
      this.unrelated = {}
      for (const cwd of [this.home.cwd, other]) {
        const id = FUZZ.tag.unrelated + Object.keys(this.unrelated).length
        const handle = await p.ctx.get(T9.services.agents).create({ sessionId: id, agentOptions: { provider: INPROC.provider, model: INPROC.models.dshDefault }, meta: { cwd } })
        await p.turn(handle.agent, FUZZ.text.unrelated + ' ' + id)
        await p.ctx.sessions.flush(handle.agent.session)
        await handle.dispose()
        this.unrelated[id] = await this.folderHash(p, id)
      }
      // pointer-moved "foreign": another stored session in the manager's cwd (not an unrelated one: it may become the manager)
      if (this.faults.some((f) => (f.kind === 'pointer-moved' && f.to === FUZZ.movedTo[1]) || (f.kind === 'competing-pointer' && f.value === 'foreign'))) {
        const handle = await p.ctx.get(T9.services.agents).create({ sessionId: FUZZ.tag.foreign, agentOptions: { provider: INPROC.provider, model: INPROC.models.dshDefault }, meta: { cwd: this.home.cwd } })
        await p.turn(handle.agent, FUZZ.text.unrelated + ' ' + FUZZ.tag.foreign)
        await p.ctx.sessions.flush(handle.agent.session)
        await handle.dispose()
      }
    } finally {
      await p.close()
    }
    await this.checkKept('after the setup')
    this.active = true
  }
  options(extra = {}) {
    const holder = {}
    return {
      holder,
      options: {
        coordinator: 'rotation',
        newId: (prefix) => (typeof prefix === 'string' ? prefix + FUZZ.tag.archive : FUZZ.tag.successor) + randomUUID(),
        faults: (arg) => this.onFault(arg, holder),
        storeWrap: (store) => this.wrapStore(store),
        portWrap: (port) => this.wrapPort(port, holder),
        ...extra,
      },
    }
  }
  /** Harness: until the latest journal is terminal and stable for stablePolls polls, or non-terminal and unchanged for stableMs. */
  async settle(p, generation) {
    if (generation !== undefined) await pollUntil(() => (this.latest()?.generation ?? -1) > generation, FUZZ.wait.jobStartMs)
    let last
    let same = 0
    let since = Date.now()
    for (const deadline = Date.now() + FUZZ.wait.boundMs; Date.now() < deadline;) {
      await p.quiet(FUZZ.wait.pollMs)
      const j = this.latest()
      const key = show([j?.generation, j?.state, j?.updatedAt])
      if (key === last) same++
      else { same = 0; since = Date.now() }
      last = key
      if (REQ.terminal.includes(j?.state) ? same >= FUZZ.wait.stablePolls : Date.now() - since >= FUZZ.wait.stableMs) return
    }
  }
  async close(p) {
    for (const x of p.participants ?? []) this.rebinds.push(...x.changes.map((c) => [x.id, c.from, c.to]))
    if ((await bounded(p.close())) === HUNG) { this.hung = true; this.violate('hung', 'process ' + this.processes + ' did not close') }
  }
  /** The second boundary on the live manager (owner turns, DSH's compactNow, a settled turn): the next rotation. */
  async boundary(p) {
    const agent = p.port.live()
    if (!agent) return
    // the same text twice: multiplicity (two equal owner messages are two occurrences)
    for (let i = 0; i < FUZZ.boundaryTurns; i++) await this.deliver(p, idOf(agent), FUZZ.text.repeated)
    const compacted = await bounded(p.compact(agent))
    if (compacted === HUNG || compacted.error || !compacted.value) { this.log.push('p' + this.processes + ': compactNow compacted nothing'); return }
    const generation = this.latest()?.generation ?? -1
    await this.deliver(p, idOf(agent))
    this.secondDone = true
    this.lastEventful = this.processes
    this.log.push('p' + this.processes + ': second boundary')
    await this.settle(p, generation)
  }
  /** One app process: recover (in start), activation, resume; then the in-process actions; close. */
  async process() {
    this.processes++
    const moved = this.movePointer()
    const { holder, options } = this.options()
    const opened = await bounded(T9Process.open(this.home, options))
    if (opened === HUNG || opened.error) { this.violate('harness', 'process ' + this.processes + ' did not open: ' + (opened.error?.stack ?? FUZZ.hung)); return }
    const p = holder.p = opened.value
    this.armRebind(p)
    const ready = await bounded(p.ready())
    // An in-process "process" cannot be killed: a hung job keeps its process lock, so the seed stops here (reported).
    if (ready === HUNG) { this.hung = true; this.violate('hung', 'process ' + this.processes + ': activation + resume did not settle in ' + FUZZ.wait.boundMs + ' ms (latest ' + this.summary() + '; last logs: ' + show(p.logs.slice(-FUZZ.logTail).map((l) => l.text)) + ')') }
    if (this.hung) return
    await this.settle(p)
    // a job after the activation for sure (resume() may have run before it, leaving no live manager to plan on)
    // after a move, a job after the activation for sure (resume() may run before it, leaving no live manager to plan on)
    if (moved) { await bounded(p.coordinator.resume()); await this.settle(p); this.checkMoved(p, moved) }
    let j = this.latest()
    if (this.second && !this.secondDone && this.crashed !== this.processes && REQ.terminal.includes(j?.state)) await this.boundary(p)
    j = this.latest()
    const late = this.pending('late-write')
    if (late && this.crashed !== this.processes && j?.state === REQ.state.done && this.pointer()?.sessionId === j.successor?.sessionId) {
      const r = await this.deliver(p, j.sourceSessionId)
      this.fire(late, r.accepted ? 'accepted by the done source ' + j.sourceSessionId : 'refused (' + r.refused + ')', Boolean(r.accepted))
    }
    const outcome = ready === HUNG ? FUZZ.hung : ready.error ? (ready.error.code ?? ready.error.message) : 'ok'
    this.log.push('p' + this.processes + ': ready ' + outcome + ', latest ' + this.summary())
    await this.close(p)
    await this.checkKept('after process ' + this.processes)
  }
  /** The sessions a manager may be without a pointer fault: the seeded manager, every generation's source and successor. */
  managerIds() { return new Set([this.source, ...this.generations().map((g) => this.journal(g)).filter(Boolean).flatMap((j) => [j.sourceSessionId, j.successor?.sessionId])]) }
  /** pointer-moved, right before a process starts: chat.json deleted or naming the foreign session (R3). */
  movePointer() {
    const j = this.latest()
    const settled = REQ.terminal.includes(j?.state)
    const f = j && this.pending('pointer-moved', (x) => (x.when === FUZZ.movedWhen[0]) === settled)
    if (!f) return undefined
    const before = this.pointer()
    const deleted = f.to === FUZZ.movedTo[0]
    // foreign: another stored session; source: the seeded generation-0 manager, moved back by hand
    const to = deleted ? undefined : f.to === FUZZ.movedTo[1] ? FUZZ.tag.foreign : this.source
    if (deleted ? before === undefined : before?.sessionId === to) { this.fire(f, 'chat.json already ' + (to ?? 'absent'), false); return undefined }
    if (deleted) fs.rmSync(this.pointerFile, { force: true })
    else fs.writeFileSync(this.pointerFile, JSON.stringify({ sessionId: to }) + '\n')
    this.fire(f, 'chat.json ' + (deleted ? 'deleted' : '→ ' + to) + ' with g' + j.generation + ' ' + j.state)
    // the move breaks the main line by hand: earlier messages are only required to stay findable
    for (const e of this.ledger) e.main = false
    // §2.0: no start refuses for what chat.json names; a staging attempt is abandoned, a published one ends done unbound
    if (deleted) this.freshAllowed = true
    else this.managersAllowed.add(to)
    if (j.state === REQ.state.published) this.unbound.add(j.generation)
    return { deleted, to, generation: j.generation, managers: this.managerIds() }
  }
  /** The start right after a pointer move: no refusal, nothing rebound, a fresh manager / the session chat.json names. */
  checkMoved(p, moved) {
    const refusal = p.logText(T9REQ.startRefusal).map((l) => l.text).join(' ')
    if (refusal) this.violate('pointer-moved', 'the start after the move during g' + moved.generation + ' refused: ' + refusal)
    if (this.latest()?.generation === moved.generation) {
      const rebound = p.participants.flatMap((x) => x.changes)
      if (rebound.length) this.violate('pointer-moved', 'participants rebound after the move: ' + show(rebound))
    }
    const id = this.pointer()?.sessionId
    const expected = moved.deleted ? id !== undefined && !moved.managers.has(id) && !Object.hasOwn(this.unrelated, id) : id === moved.to
    if (!expected) this.violate('pointer-moved', 'after the move chat.json names ' + id + (moved.deleted ? ', not a fresh manager' : ', not ' + moved.to))
  }
  summary() {
    const j = this.latest()
    const pointer = this.pointer()
    const named = pointer?.sessionId === undefined ? 'none' : pointer.sessionId === j?.successor?.sessionId ? 'successor' : pointer.sessionId === j?.sourceSessionId ? 'source' : pointer.sessionId
    return (j ? 'g' + j.generation + ' ' + j.state + (j.failure ? ' (' + j.failure.code + ')' : '') : 'none') + ', pointer ' + named + (pointer?.generation === undefined ? '' : ' g' + pointer.generation)
  }
  settledNow() { return REQ.terminal.includes(this.latest()?.state) && this.crashed !== this.processes }
  async drive() {
    await this.process()
    while (!this.hung && this.processes < FUZZ.maxProcesses) {
      await this.process()
      const quiet = this.lastEventful < this.processes
      if ((quiet && this.settledNow()) || this.processes - this.lastEventful > FUZZ.restarts) break
    }
  }

  // ------------------------------------------------------------- the oracle (§2.6 "Expected end states")
  /** The pointer's manifest lineage, newest first: each manifest, then the one whose current is its previous. */
  lineage(pointer) {
    const lineage = []
    const manifests = this.generations().map((g) => readJson(path.join(this.home.directory, REQ.files.history, String(g), REQ.files.manifest))).filter(Boolean)
    let m = pointer.manifest ? readJson(path.join(this.home.directory, pointer.manifest)) : undefined
    if (pointer.manifest && !m) this.violate('chain', 'the pointer\'s manifest ' + pointer.manifest + ' is unreadable')
    if (m && m.current !== pointer.sessionId) this.violate('chain', 'the pointer\'s manifest names current ' + m.current + ', not ' + pointer.sessionId)
    while (m && !lineage.includes(m)) {
      lineage.push(m)
      const previous = m.previous
      m = previous && manifests.find((x) => x.current === previous)
    }
    return lineage
  }
  /**
   * Order and multiplicity: the main-line ledger is a subsequence of the chain's owner messages in generation order (each
   * lineage generation's archives, oldest first, then the pointed-to session), each text as often as it was accepted.
   */
  async checkOrder(query, pointer, lineage) {
    const ids = [...lineage.toReversed().flatMap((m) => (m.archives ?? []).map((a) => a.sessionId)), pointer.sessionId]
    const sequence = []
    for (const id of ids) sequence.push(...ownerTexts((await query.readSession(id).catch(() => undefined))?.events ?? []))
    const main = this.ledger.filter((e) => e.main)
    let at = 0
    for (const [i, e] of main.entries()) {
      const k = sequence.indexOf(e.text, at)
      if (k < 0) return this.violate('order', 'main-line owner message ' + (i + 1) + '/' + main.length + ' (accepted by ' + this.roleOf(e.by) + ' ' + e.by + ') is not found after position ' + at + ' of the ' + sequence.length + ' owner messages of the chain read in generation order: ' + show(e.text.slice(0, 60)))
      at = k + 1
    }
    for (const [text, accepted] of countsOf(main.map((e) => e.text))) {
      const copies = countsOf(sequence).get(text)
      if (copies !== accepted) this.violate('order', 'a main-line owner message accepted ' + accepted + ' time(s) occurs ' + copies + ' time(s) in the chain: ' + show(text.slice(0, 60)))
    }
  }
  /**
   * Assistant replies (cheap): on an unbroken main line every assistant/message text of the seeded manager log is, in
   * order, in the chain read in generation order (archives keep prose verbatim, the successor carries the tail).
   */
  async checkReplies(query, pointer, lineage) {
    if (this.ledger.some((e) => !e.main)) return
    const ids = [...lineage.toReversed().flatMap((m) => (m.archives ?? []).map((a) => a.sessionId)), pointer.sessionId]
    const sequence = []
    for (const id of ids) sequence.push(...assistantTexts((await query.readSession(id).catch(() => undefined))?.events ?? []))
    let at = 0
    for (const [i, text] of assistantTexts(this.home.seeded.events).entries()) {
      const k = sequence.indexOf(text, at)
      if (k < 0) return this.violate('replies', 'assistant reply ' + (i + 1) + ' of the seeded log is not found after position ' + at + ' of the chain: ' + show(text.slice(0, 60)))
      at = k + 1
    }
  }
  /** Every session any generation's journal names (source, archives, successor), read from history/<g>/journal.json. */
  journalNamed() {
    return this.generations().map((g) => this.journal(g)).filter(Boolean)
      .flatMap((j) => [j.sourceSessionId, j.successor?.sessionId, ...(j.archives ?? []).map((a) => a.sessionId)]).filter(Boolean)
  }
  /** A fresh process over the home (trim disabled, no faults): recovery, activation, resume; then every check. */
  async oracle({ semanticOnly = false } = {}) {
    this.active = false
    if (this.hung) return
    const last = this.latest()
    const p = await T9Process.open(this.home, { coordinator: 'rotation', enabled: () => false })
    try {
      // Settlement: after the last restart the latest generation is terminal, or start-up refuses with a documented stop
      // (session.start's refusal line names its code, §2.8).
      const refusal = p.logText(T9REQ.startRefusal).map((l) => l.text).join(' ')
      if (last && !REQ.terminal.includes(last.state) && !REQ.stops.some((code) => refusal.includes(code))) this.violate('settled', 'generation ' + last.generation + ' is still ' + last.state + ' after the last restart' + (refusal ? ' (' + refusal + ')' : ''))
      const activated = await bounded(p.manager.activate())
      await bounded(p.coordinator.resume())
      await p.quiet(FUZZ.wait.pollMs)
      const query = p.ctx.get(T9.services.query)
      const pointer = this.pointer()
      if (!pointer?.sessionId) { this.violate('pointer', 'chat.json is unreadable or names no session: ' + show(pointer)); return }
      const id = pointer.sessionId
      // The pointer names the seeded manager or a session a generation's journal names as source or successor: no
      // history path may leave the manager on a session outside the rotation (a fresh manager loses every chain), unless
      // a pointer-moved fault put it there (a fresh manager after a deletion, the foreign session).
      const fresh = this.freshAllowed && !Object.hasOwn(this.unrelated, id)
      if (!this.managerIds().has(id) && !this.managersAllowed.has(id) && !fresh) this.violate('pointer', 'chat.json names ' + id + ', neither the seeded manager nor any generation\'s source or successor')
      if (activated === HUNG || activated.error) this.violate('manager', 'no manager activates: ' + (activated === HUNG ? FUZZ.hung : (activated.error.code ?? '') + ' ' + activated.error.message))
      else if (idOf(activated.value) !== id) this.violate('manager', 'the activated manager is ' + idOf(activated.value) + ', the pointer names ' + id)
      const live = (await query.listSessions()).filter((r) => r.live).map((r) => r.header.id)
      if (live.length !== 1 || live[0] !== id) this.violate('manager', 'live sessions ' + show(live) + ', expected exactly the pointer\'s ' + id)
      const head = await query.readSession(id).catch((error) => ({ error }))
      if (head.error) { this.violate('load', 'the pointed-to session ' + id + ' does not load: ' + head.error.message); return }
      const lineage = this.lineage(pointer)
      const chain = new Set(lineage.flatMap((m) => [m.previous, ...(m.archives ?? []).map((a) => a.sessionId)]).filter((x) => x && x !== id))
      for (const member of chain) {
        const read = await query.readSession(member).catch((error) => ({ error }))
        if (read.error) this.violate('chain', 'the chain\'s ' + this.roleOf(member) + ' ' + member + ' does not load: ' + read.error.message)
      }
      // Every object any generation created lives in the manager's cwd and is read by
      // the search tools, so the archive chain is every session any generation's journal names (abandoned
      // ones included); the lineage above stays the set that must load (a removed lineage archive is a violation).
      await this.checkOrder(query, pointer, lineage)
      await this.checkReplies(query, pointer, lineage)
      await this.checkLedger(p, query, new Set([id, ...chain, ...this.journalNamed()]), head.session.cwd)
    } finally {
      await this.close(p)
      if (!semanticOnly) await this.checkKept('at the oracle')
      await this.checkCopies()
      this.checkRebinds()
    }
  }
  /**
   * No orphan (every stored archive or successor named by a journal, §2.0) and no text archived more often than accepted
   * by the published archives (an abandoned attempt's archive that no publication reused is the documented orphan, I1);
   * no two publications name one archive (a retry reuses an abandoned attempt's ids, never a published one's).
   */
  async checkCopies() {
    const journals = this.generations().map((g) => this.journal(g)).filter(Boolean)
    const named = new Set(journals.flatMap((j) => [j.successor?.sessionId, ...(j.archives ?? []).map((a) => a.sessionId)].filter(Boolean)))
    const published = journals.filter((j) => j.state === REQ.state.published || j.state === REQ.state.done).flatMap((j) => j.archives.map((a) => a.sessionId))
    if (new Set(published).size !== published.length) this.violate('duplicate', 'two publications name one archive: ' + show(published))
    const archived = []
    for (const bytes of (await this.scan()).values()) {
      const [header, ...events] = bytes === undefined ? [] : linesOf(bytes)
      const role = typeof header?.id === 'string' && Number.isSafeInteger(header.createdAt) ? this.roleOf(header.id) : REQ.role.source
      if (role === REQ.role.source) continue
      if (!named.has(header.id)) this.violate('orphan', 'the ' + role + ' ' + header.id + ' is named by no journal')
      else if (role === REQ.role.archive && published.includes(header.id)) archived.push(...ownerTexts(events))
    }
    const accepted = countsOf(this.ledger.map((e) => e.text))
    for (const [text, copies] of countsOf(archived)) {
      if (copies > (accepted.get(text) ?? 0)) this.violate('duplicate', 'archived ' + copies + ' times, accepted ' + (accepted.get(text) ?? 0) + ': ' + show(text.slice(0, 60)))
    }
  }
  /** Participant rebind: every done generation (but one whose chat.json was deleted at published) moved each participant from its source to its successor. */
  checkRebinds() {
    for (const j of this.generations().map((g) => this.journal(g))) {
      if (j?.state !== REQ.state.done || this.unbound.has(j.generation)) continue
      for (const id of T9.participants) {
        if (!this.rebinds.some(([who, from, to]) => who === id && from === j.sourceSessionId && to === j.successor.sessionId)) this.violate('rebind', id + ' was never moved from g' + j.generation + '\'s source to its successor')
      }
    }
  }
  /** ledger and unrelated: every accepted owner message found (search + read) in scope; the unrelated folders unchanged. */
  async checkLedger(p, query, scope, cwd) {
    // Per distinct text, as many stored occurrences in the chain as acceptances (two equal texts need two copies).
    const accepted = countsOf(this.ledger.map((e) => e.text))
    for (const [text, acceptedBy] of new Map(this.ledger.map((e) => [e.text, e.by]))) {
      const hits = []
      let cursor
      for (let page = 0; page < FUZZ.wait.searchPages; page++) {
        const result = await query.searchSessions({ query: text, sessionFilters: [{ kind: 'cwd', values: [cwd] }], ...(cursor ? { cursor } : {}) })
        hits.push(...result.items.map((h) => h.header.id))
        cursor = result.nextCursor
        if (!cursor) break
      }
      let found = 0
      for (const hit of new Set(hits.filter((h) => scope.has(h)))) {
        found += (await query.readSession(hit).catch(() => undefined))?.events.filter((e) => holds(e, text)).length ?? 0
      }
      if (found < accepted.get(text)) this.violate('ledger', found + ' of ' + accepted.get(text) + ' copies, accepted by ' + this.roleOf(acceptedBy) + ' ' + acceptedBy + ', not found in the pointer\'s chain (search hits ' + show(hits.map((h) => (scope.has(h) ? 'chain:' : 'outside:') + h)) + '): ' + show(text.slice(0, 60)))
    }
    for (const [unrelated, hash] of Object.entries(this.unrelated)) {
      const now = await this.folderHash(p, unrelated).catch(() => undefined)
      if (now !== hash) this.violate('unrelated', 'the unrelated session ' + unrelated + (now ? ' changed' : ' is gone'))
    }
  }
  dispose() { INTERCEPT.worlds.delete(this); this.home?.dispose() }
}

/** One seed: setup, drive, oracle; answers {world, violations}. */
async function runSeed(seed, plan = planOf(seed)) {
  const w = new World(seed, plan)
  try {
    await w.setup()
    await w.drive()
    await w.oracle()
  } catch (error) {
    w.violate('harness', error?.stack ?? String(error))
  }
  return w
}
/** The rendered failure of a world. */
const report = (w) => w.rendered + '\n  run: ' + w.log.join(' | ') + '\n  faults: ' + w.faults.map((f) => f.kind + ' → ' + (f.fired ?? 'not fired') + (f.effect ? ' [effective]' : '')).join('; ') + '\n  violations:\n    ' + w.violations.map((v) => v.kind + ': ' + v.detail).join('\n    ')

/** A fault-free run that reaches done, then two equal owner messages to the successor manager (they live there only). */
async function cleanWorld(seed, fixtureSeed) {
  const w = new World(seed, { fixtureSeed, second: false, faults: [] })
  await w.setup()
  await w.process()
  const j = w.latest()
  assert.equal(j?.state, REQ.state.done, 'harness: the fault-free run ended ' + w.summary() + '\n' + report(w))
  const { holder, options } = w.options()
  holder.p = await T9Process.open(w.home, options)
  await holder.p.ready()
  for (let i = 0; i < FUZZ.boundaryTurns; i++) assert.ok((await w.deliver(holder.p, j.successor.sessionId, FUZZ.text.repeated)).accepted, 'harness: the successor manager refused an owner message')
  await w.close(holder.p)
  await w.checkKept('after the successor message')
  return w
}
/** Rewrites a session's JSONL file through fn(events) → events (header kept). */
async function rewriteLog(p, id, fn) {
  const file = (await p.ctx.sessionPersistence.stat(id)).location.path
  const [header, ...events] = linesOf(await fsp.readFile(file))
  await fsp.writeFile(file, [header, ...fn(events)].map((e) => JSON.stringify(e)).join('\n') + '\n')
}
/** Rewrites the pointed-to log's owner text blocks through edit(text). */
function editOwners(w, edit) {
  const id = w.pointer().sessionId
  return probe(w, (p) => rewriteLog(p, id, (events) => events.map((e) => (isOwner(e)
    ? { ...e, data: { ...e.data, content: e.data.content.map((b) => (b.type === REQ.textBlock ? { ...b, text: edit(readable(b.text)) } : b)) } }
    : e))))
}
/** A probe process that only reads (no coordinator, no recovery). */
async function probe(w, fn) {
  const p = await T9Process.open(w.home, { coordinator: 'none', recover: false })
  try { return await fn(p) } finally { await p.close() }
}

/** The first of the two equal owner messages in the pointed-to log replaced by a placeholder. */
const dropRepeated = (w) => { let seen = 0; return editOwners(w, (text) => (text === FUZZ.text.repeated && seen++ === 0 ? FUZZ.text.placeholder : text)) }
/** The negative controls: each mutation after a clean run must be reported by the oracle (semantic part included). */
const NEGATIVE = Object.freeze([
  ['truncated pointed-to log', 'ledger', async (w) => {
    const id = w.pointer().sessionId
    await probe(w, (p) => rewriteLog(p, id, (events) => events.slice(0, Math.floor(events.length * FUZZ.truncateKeep))))
  }],
  ['required archive removed', 'chain', async (w) => {
    const manifest = readJson(path.join(w.home.directory, w.pointer().manifest))
    const archive = manifest.archives[0].sessionId
    await probe(w, async (p) => fsp.rm(path.dirname((await p.ctx.sessionPersistence.stat(archive)).location.path), { recursive: true }))
  }],
  ['one of two equal owner messages dropped', 'order', dropRepeated],
])

/** [row, plan]: fixed plans of HT-V3-FUZZ-SC. */
const SCENARIOS = Object.freeze([
  ['chat.json moved back to the generation-0 source after done', { fixtureSeed: FUZZ.fixtureSeeds[0], second: false, planMode: false, faults: [{ kind: 'pointer-moved', to: 'source', when: 'settled' }] }],
  ['an owner message shadowed by a failed compaction before the fence', { fixtureSeed: FUZZ.fixtureSeeds[1], second: true, planMode: false, faults: [{ kind: 'shadowed-owner' }] }],
])

export function registerV3FuzzCases() {
  describe('HT-V3-FUZZ', { concurrency: FUZZ.concurrency }, () => {
    before(installFs)
    after(() => {
      restoreFs()
      console.log('HT-V3-FUZZ stats ' + show(STATS))
    })

    for (const fixtureSeed of FUZZ.fixtureSeeds) {
      caseTest('HT-V3-FUZZ-CTL', 'fixture ' + fixtureSeed, 'positive control: a fault-free rotation reaches done and the oracle reports no violation (§2.4)', { timeout: FUZZ.caseTimeoutMs }, async () => {
        const w = await cleanWorld(0, fixtureSeed)
        try {
          await w.oracle()
          assert.deepEqual(w.violations, [], report(w))
        } finally { w.dispose() }
      })
    }

    for (const [row, kind, mutate] of NEGATIVE) {
      caseTest('HT-V3-FUZZ-NEG', row, 'negative control: after a clean run, ' + row + ' is reported by the oracle (a ' + kind + ' violation from its search/read part, and the full oracle)', { timeout: FUZZ.caseTimeoutMs }, async (t) => {
        const w = await cleanWorld(0, FUZZ.fixtureSeeds[0])
        try {
          // The control's bytes are judged against a clean baseline: every byte violation after it is the control's own.
          await w.checkKept('before the mutation')
          assert.deepEqual(w.violations, [], 'harness: the clean run already has violations: ' + report(w))
          await mutate(w)
          await w.oracle({ semanticOnly: true })
          assert.ok(w.violations.some((v) => v.kind === kind), 'the oracle missed it: ' + report(w))
          await w.checkKept('after the mutation')
          assert.ok(w.violations.some((v) => REQ.byteKinds.includes(v.kind)), 'the kept-file check missed the mutation: ' + report(w))
          t.diagnostic(w.violations.map((v) => v.kind + ': ' + v.detail).join(' || '))
        } finally { w.dispose() }
      })
    }

    /** One run judged: an effective fault, then no violation. */
    const judged = (seed, plan, stats) => async (t) => {
      const w = await runSeed(seed, plan)
      try {
        if (!w.faults.some((f) => f.effect)) w.violate('fault', 'no injected fault was effective')
        if (stats) { count(w); if (w.violations.length) STATS.failed++ }
        t.diagnostic(w.rendered + ' → ' + w.summary())
        if (w.violations.length) assert.fail(report(w))
      } finally { w.dispose() }
    }
    // Fixed plans for faults the random draw reaches rarely; judged like a seed (review round 7, P2-3).
    for (const [row, plan] of SCENARIOS) caseTest('HT-V3-FUZZ-SC', row, row + ': restarts until settled; the same oracle as every seed', { timeout: FUZZ.caseTimeoutMs }, judged(0, plan, false))
    for (const seed of FUZZ.seeds) {
      const plan = planOf(seed)
      caseTest('HT-V3-FUZZ-ST', 'seed ' + String(seed).padStart(3, '0'), plan.faults.map((f) => f.kind).join(' + ') + (plan.second ? ' + second boundary' : '') + ': restarts until settled; one live manager on a loadable pointer, every accepted owner message in its chain (search + read), no duplicate or orphan, every participant moved, unrelated sessions unchanged, nothing deleted (§2.4)', { timeout: FUZZ.caseTimeoutMs }, judged(seed, plan, true))
    }
  })
}
