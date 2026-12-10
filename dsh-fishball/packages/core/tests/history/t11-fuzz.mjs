/**
 * HT-V3-FUZZ (t11): a seeded fault-injection property test of history trim v3's expected end states
 * (docs/design/history-trim/ARCHITECTURE.md §2.10 "Expected end states", invariants I1–I7, the settle table; narrowed
 * by the owner, round 6: R1 forward only after publication, R2 a late write is only logged, R3 a done generation never
 * follows the pointer). Black box: the oracle is independent of the implementation and reads only the disk, DSH's persistence and
 * DSH's session query (the backing query of the manager's search tools).
 *
 * Rig: the T9 rig (t9-fixtures.mjs): a real in-process DSH per "process" over one profile home (JSONL persistence,
 * workspace, sqlite content search, agent loop with the in-process fake model), core's real manager session and
 * historyPort(), history's real SessionStore, journal store, durable files, fence and createRotation. A restart is a
 * fresh process over the same home: recover() inside session.start, activation, resume() at app ready.
 *
 * Per seed (a FIXED list, FUZZ.seeds; mulberry32, no dependency): a T1 manager fixture (one of FUZZ.fixtureSeeds)
 * seeded as the manager, two unrelated sessions (one in the manager's cwd, one in another cwd), then 1–3 faults:
 * - crash: the faults port throws at a (point, phase) of §2.7/§2.10 (journal:<state>, stage:<archive|successor>,
 *   seqmap, manifest, pointer, rebind; before/after), first occurrence in the seed;
 * - pointer-error: EIO on the n-th pointer switch: its rename over chat.json refused (publish-failed: rolled back, the
 *   coordinator keeps running), or the parent directory's fsync after that rename (pointer-unknown: the coordinator
 *   stops, the next start decides from disk) (R5, I7);
 * - journal-error: EIO on the journal write of one state (refused, or renamed then EIO) (I7);
 * - competing-pointer: another writer's chat.json at the n-th switch, between the switch's read and its rename; the
 *   switch then overwrites it (accepted: its value names the same manager session, "equivalent": generation 0 spelled
 *   out, or the switch's own target, "target") (R5);
 * - pointer-moved: chat.json deleted by hand or moved to another stored session (FUZZ.tag.foreign, the manager's cwd)
 *   between two processes, after a generation settled ("settled") or while one is running or published ("running"):
 *   settled + deleted → the next activation creates a fresh manager and nothing is rebound; settled + foreign → that
 *   session is the manager; running → every later start refuses (history-pointer-unknown, a documented stop) (R3).
 *   Owner messages accepted before the move leave the main line (the move breaks it by hand);
 * - lease-refused: the write lease of the source (fence) refused once;
 * - owner-message: an owner's message (DSH: resume and followup, as a stale tab; the live manager's own turn when
 *   the target is live) to the source, the successor or an archive at a (point, phase);
 * - step-failure: reopen or the second participant's rebind fails once (post-publication: the generation stays
 *   published and a later job finishes forward, R1);
 * - late-write: an owner's message to the old source after the generation is done (only logged, R2);
 * - retrieval-crash: a crash inside the plan step's cold read of the manager's log (no journal yet, or the latest
 *   terminal or pending), before any archive is written (R7).
 * Every FUZZ.planModeEvery-th seed's manager log enters plan mode in its tail (a second boundary compacts it: R7).
 * Half the seeds also drive a second real boundary (owner turns, DSH's compactNow, a settled turn) once the first
 * generation settled, so later faults get a rotation from a successor (generation 2, lineage of two).
 * fs-level faults are injected by intercepting node:fs/promises (rename, open + FileHandle.sync), routed to
 * the seed whose home the path is in; the faults port is the coordinator's test-only port.
 *
 * Every fault records whether it was effective: it fired into a real operation (an error thrown into it, a crash
 * inside a job, a competing pointer the switch met) or durably changed a session (an accepted owner message). A seed
 * with no effective fault fails. The first fault of each seed is drawn from the faults that a fault-free run reaches.
 *
 * Oracle (after the last process: restarts until settled, at most FUZZ.restarts after the last eventful one; then a
 * fresh process over the same home: recovery, activation, resume, trim disabled):
 * - settled: after the last restart the latest generation is done or rolled-back, or start-up refuses with a
 *   documented stop (history-pointer-unknown, history-corrupt);
 * - pointer / manager / load: chat.json names the seeded manager or a session some generation's journal names as its
 *   source or successor (a fresh manager would hold none of the history; only a pointer-moved fault allows a fresh
 *   manager or the foreign session); exactly one live session, the manager, and it is that one; it loads
 *   (sessionQuery.readSession). After a pointer move during a running generation: start-up refuses with
 *   history-pointer-unknown, no manager activates, and only ledger and unrelated are checked;
 * - chain: every session the pointer's manifest lineage names (each generation's archives and its previous session,
 *   following manifest.previous to the manifest whose current it is) loads. The archive chain the ledger is read in is
 *   {pointer} ∪ that lineage ∪ every session any generation's journal names (source, archives, successor; rolled-back
 *   generations included: spec decision of 2026-12-06, nothing is deleted and all of them are in the
 *   manager's cwd, read by the search tools);
 * - ledger: every owner message occurrence a session durably accepted (the fixture's genuine owner text blocks, and
 *   each unique message the test wrote, recorded only after its user/message line was read back from the session's
 *   JSONL file) is found by sessionQuery.searchSessions (cwd = the manager's) in a session of the archive chain, and
 *   readSession of that session holds it as a block of a genuine owner message (user/message, source kind user, no
 *   principal; card envelope dropped), never only in an assistant message, a checkpoint, a notice or metadata;
 * - order: the main-line ledger (messages accepted while chat.json named their session; the fixture's, in log order) is a
 *   subsequence of the owner messages of the pointer's chain read in generation order (each lineage generation's
 *   archives, oldest first, then the pointed-to session): every occurrence counts, so two equal messages must be two;
 * - unrelated: both unrelated session folders are byte-identical to their state before the first rotation;
 * - kept (I1): at every faults-port call, after every process and at the end, every file that ever existed under
 *   <home>/sessions still exists and holds its earlier bytes as a prefix (appends only); a session.lock only has to
 *   exist.
 * Negative controls (HT-V3-FUZZ-NEG) must each be reported: the pointed-to log truncated, a required archive removed,
 * an owner event's text replaced while the text stays in metadata (the inbox record and the title), one of two equal
 * owner messages dropped, two owner messages swapped. HT-V3-FUZZ-CTL is
 * the positive control (a fault-free run per fixture: done, no violation).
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
import { REQ as T9REQ, T9, T9Home, T9Process, idOf, withTail } from './t9-fixtures.mjs'

const require = createRequire(import.meta.url)

/** §2.10 restated (never read from the implementation). */
const REQ = Object.freeze({
  state: Object.freeze({ done: 'done', rolledBack: 'rolled-back' }),
  terminal: Object.freeze(['done', 'rolled-back']),
  /** The settle table's documented stops (§2.10): a running journal may outlive the restarts only with one of these refusals. */
  stops: Object.freeze([T9REQ.code.pointerUnknown, T9REQ.code.corrupt]),
  /** The kept-file check's violation kinds (I1). */
  byteKinds: Object.freeze(['deleted', 'rewritten']),
  /** The success-path journal states, in table order. */
  journalStates: Object.freeze(['pending', 'planned', 'archived', 'archive-verified', 'fenced', 'successor-staged', 'published', 'done']),
  /** The faults-port points of a fault-free run, in order (stage:<id> named by the staged object's role). */
  points: Object.freeze(['journal:pending', 'journal:planned', 'stage:archive', 'journal:archived', 'journal:archive-verified', 'journal:fenced',
    'stage:successor', 'seqmap', 'manifest', 'journal:successor-staged', 'pointer', 'journal:published', 'rebind', 'journal:done']),
  /** Points only a failure path reaches. */
  failurePoints: Object.freeze(['journal:rolled-back']),
  phases: Object.freeze(['before', 'after']),
  stagePoint: /^stage:(.+)$/,
  /** §2.1 layout under <home>/fishball; the switch's own temp beside chat.json. */
  files: Object.freeze({ history: 'history', journal: 'journal.json', manifest: 'manifest.json', sessions: 'sessions', lock: 'session.lock', temp: '.tmp' }),
  event: Object.freeze({ user: 'user/message', title: 'session/title' }),
  ownerKind: 'user', textBlock: 'text',
  /** The page hides a question card's JSON envelope; archives keep the readable lines only (§2.2 project). */
  cardSuffix: '\n\nFishball question card answer: ',
  role: Object.freeze({ source: 'source', successor: 'successor', archive: 'archive' }),
  owned: 'SessionAlreadyOwnedError',
})

const FUZZ = Object.freeze({
  seeds: Object.freeze(Array.from({ length: 300 }, (_, i) => i + 1)),
  /** seeds side by side (independent homes); node:test suite concurrency */
  concurrency: 8,
  maxFaults: 3,
  /** restarts after the last eventful process; and the cap of processes per seed */
  restarts: 3, maxProcesses: 9,
  fixtureSeeds: Object.freeze([1, 2, 3, 4]),
  secondBoundaryOdds: 0.5,
  /** a crash point on the success path, else on the failure path (the rolled-back journal write) */
  successPathOdds: 0.85,
  boundaryTurns: 2,
  /** negative control: the share of the pointed-to log's events a truncation keeps */
  truncateKeep: 0.5,
  /** pointer switches a fault may target (the first is the first publication; the second needs a second rotation) */
  switches: Object.freeze([1, 1, 2]),
  pointerModes: Object.freeze(['rename-refused', 'dir-fsync-errored']),
  journalModes: Object.freeze(['refused', 'renamed-then-errored']),
  competitorValues: Object.freeze(['equivalent', 'target']),
  leaseTargets: Object.freeze(['source']),
  ownerTargets: Object.freeze(['source', 'successor', 'archive']),
  steps: Object.freeze(['reopen', 'rebind']),
  /** pointer-moved: what chat.json becomes, and when (the first is reached by a fault-free run) */
  movedTo: Object.freeze(['deleted', 'foreign']),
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
  // the source is the live manager until the fence leases it; an archive and the successor once staged
  'owner-message': (f) => (f.target === REQ.role.source ? pointIndex(f) < pointIndex({ point: 'journal:fenced', phase: 'before' }) : fromStaged(f.target)(f)),
  'step-failure': () => true,
  'late-write': () => true,
  'retrieval-crash': () => true,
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
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return undefined } }
const HUNG = Symbol(FUZZ.hung)
/** promise's {value} | {error}, or HUNG after ms (harness bound; a hung step is reported, never waited for). */
async function bounded(promise, ms = FUZZ.wait.boundMs) {
  let timer
  const hung = new Promise((resolve) => { timer = setTimeout(() => resolve(HUNG), ms) })
  try { return await Promise.race([Promise.resolve(promise).then((value) => ({ value }), (error) => ({ error })), hung]) } finally { clearTimeout(timer) }
}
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
    Object.assign(this, { seed, ...plan, ledger: [], seen: new Map(), violations: [], reported: new Set(), messages: 0, swaps: 0, processes: 0, lastEventful: 0, log: [], managersAllowed: new Set() })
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
  /**
   * An owner's message to id through DSH (the live manager's own turn, else a resume as a stale tab); ledgered once
   * persisted, as main-line when chat.json named id at that moment (the ledger's order and multiplicity are checked
   * for main-line messages, §2.10 expected end states).
   */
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
    return current?.generation === undefined ? { ...current, generation: 0 } : { ...current }
  }

  // ------------------------------------------------------------- port / store faults
  wrapStore(store) {
    const w = this
    return new Proxy(store, {
      get(target, key) {
        if (key === 'readCold') {
          return async (id, ...rest) => {
            // the plan step's read of the manager's log: no generation yet, or the latest terminal or still pending
            const j = w.latest()
            const planning = id === w.pointer()?.sessionId && (!j || REQ.terminal.includes(j.state) || j.state === REQ.journalStates[0])
            const f = planning && w.pending('retrieval-crash')
            if (f) { w.fire(f, 'crash inside the plan step\'s read of ' + id); w.crashed = w.processes; throw new Error(FUZZ.crash) }
            return target.readCold(id, ...rest)
          }
        }
        if (key === 'lease') {
          return async (id, ...rest) => {
            const j = w.latest()
            const role = id === j?.sourceSessionId ? REQ.role.source : id === j?.successor?.sessionId ? REQ.role.successor : undefined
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
  wrapPort(port) {
    const w = this
    return Object.freeze({
      ...port,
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
      if (this.faults.some((f) => f.kind === 'pointer-moved' && f.to === FUZZ.movedTo[1])) {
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
        portWrap: (port) => this.wrapPort(port),
        ...extra,
      },
    }
  }
  /**
   * Harness: until the latest journal is terminal and unchanged for FUZZ.wait.stablePolls polls, or a non-terminal one
   * is unchanged for FUZZ.wait.stableMs (a deferred or stopped generation); a job in flight between two journal writes
   * (the successor build) is never taken for settled.
   */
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
    if (moved) this.checkMoved(p, moved)
    let j = this.latest()
    if (this.second && !this.secondDone && this.crashed !== this.processes && [REQ.state.done, REQ.state.rolledBack].includes(j?.state)) await this.boundary(p)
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
    if (deleted) fs.rmSync(this.pointerFile, { force: true })
    else fs.writeFileSync(this.pointerFile, JSON.stringify({ sessionId: FUZZ.tag.foreign }) + '\n')
    this.fire(f, 'chat.json ' + (deleted ? 'deleted' : '→ ' + FUZZ.tag.foreign) + ' with g' + j.generation + ' ' + j.state, deleted ? before !== undefined : before?.sessionId !== FUZZ.tag.foreign)
    // the move breaks the main line by hand: earlier messages are only required to stay findable
    for (const e of this.ledger) e.main = false
    if (!settled) this.refusalExpected = true
    else if (deleted) this.freshAllowed = true
    else this.managersAllowed.add(FUZZ.tag.foreign)
    return { deleted, settled, generation: j.generation, managers: this.managerIds() }
  }
  /** The start right after a pointer move: running → refused (pointer-unknown); settled → nothing rebound, a fresh manager / the foreign one. */
  checkMoved(p, moved) {
    const refusal = p.logText(T9REQ.startRefusal).map((l) => l.text).join(' ')
    if (!moved.settled) {
      if (!refusal.includes(T9REQ.code.pointerUnknown)) this.violate('pointer-moved', 'the start after the move during g' + moved.generation + ' did not refuse with ' + T9REQ.code.pointerUnknown + ': ' + (refusal || 'no refusal'))
      return
    }
    if (this.latest()?.generation === moved.generation) {
      const rebound = p.participants.flatMap((x) => x.changes)
      if (rebound.length) this.violate('pointer-moved', 'participants rebound after the move: ' + show(rebound))
    }
    const id = this.pointer()?.sessionId
    const expected = moved.deleted ? id !== undefined && !moved.managers.has(id) && !Object.hasOwn(this.unrelated, id) : id === FUZZ.tag.foreign
    if (!expected) this.violate('pointer-moved', 'after the move chat.json names ' + id + (moved.deleted ? ', not a fresh manager' : ', not ' + FUZZ.tag.foreign))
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

  // ------------------------------------------------------------- the oracle (§2.10 "Expected end states")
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
   * Multiplicity and order: the main-line ledger (in acceptance order) is a subsequence of the owner messages of the
   * pointer's chain read in generation order: each lineage generation's archives, oldest first, then the pointed-to
   * session (which carries the tail). Two equal owner messages must be two occurrences, and a ledgered text occurs in the
   * chain exactly as often as it was accepted on the main line (no extra copy).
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
      if (this.refusalExpected) {
        // a pointer moved during a running or published generation: every start refuses (a documented stop)
        if (!refusal.includes(T9REQ.code.pointerUnknown)) this.violate('pointer-moved', 'the final start did not refuse with ' + T9REQ.code.pointerUnknown + ': ' + (refusal || 'no refusal'))
        if (activated !== HUNG && !activated.error) this.violate('manager', 'a manager activated over a refused pointer: ' + idOf(activated.value))
        await this.checkLedger(p, query, new Set([this.source, ...this.journalNamed()]), this.home.cwd)
        return
      }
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
      // Spec decision (lead, 2026-12-06): every object any generation created lives in the manager's cwd and is read by
      // the search tools, so the archive chain is every session any generation's journal names (rolled-back
      // ones included); the lineage above stays the set that must load (a removed lineage archive is a violation).
      await this.checkOrder(query, pointer, lineage)
      await this.checkLedger(p, query, new Set([id, ...chain, ...this.journalNamed()]), head.session.cwd)
    } finally {
      await this.close(p)
      if (!semanticOnly) await this.checkKept('at the oracle')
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

/** A fault-free run that reaches done, then owner messages to the successor manager (they live there only): two equal, one unique. */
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
  const r = await w.deliver(holder.p, j.successor.sessionId)
  assert.ok(r.accepted, 'harness: the successor manager refused an owner message (' + r.refused + ')')
  w.successorOnly = r.accepted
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
/** Rewrites the pointed-to log's owner text blocks through edit(text) and every other event through other(event). */
function editOwners(w, edit, other = (e) => e) {
  const id = w.pointer().sessionId
  return probe(w, (p) => rewriteLog(p, id, (events) => events.map((e) => (isOwner(e)
    ? { ...e, data: { ...e.data, content: e.data.content.map((b) => (b.type === REQ.textBlock ? { ...b, text: edit(readable(b.text)) } : b)) } }
    : other(e)))))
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
  ['owner event dropped, text left in metadata', 'ledger', (w) => editOwners(w, (text) => (text === w.successorOnly ? FUZZ.text.placeholder : text),
    (e) => (e.type === REQ.event.title ? { ...e, data: { ...e.data, title: w.successorOnly } } : e))],
  ['one of two equal owner messages dropped', 'order', dropRepeated],
  ['two owner messages swapped', 'order', (w) => { let seen = 0; return editOwners(w, (text) => (text === FUZZ.text.repeated && ++seen === FUZZ.boundaryTurns ? w.successorOnly : text === w.successorOnly ? FUZZ.text.repeated : text)) }],
  // round 5: counter-examples to a subsequence-only order check and a text-deduped ledger
  ['an extra copy of an owner message (its text block twice)', 'order', (w) => probe(w, (p) => rewriteLog(p, w.pointer().sessionId, (events) => events.map((e) => (holds(e, w.successorOnly)
    ? { ...e, data: { ...e.data, content: [...e.data.content, { type: REQ.textBlock, text: w.successorOnly }] } } : e))))],
  ['one of two equal owner messages dropped (search + read)', 'ledger', dropRepeated],
])

export function registerV3FuzzCases() {
  describe('HT-V3-FUZZ', { concurrency: FUZZ.concurrency }, () => {
    before(installFs)
    after(() => {
      restoreFs()
      console.log('HT-V3-FUZZ stats ' + show(STATS))
    })

    for (const fixtureSeed of FUZZ.fixtureSeeds) {
      caseTest('HT-V3-FUZZ-CTL', 'fixture ' + fixtureSeed, 'positive control: a fault-free rotation reaches done and the oracle reports no violation (§2.10)', { timeout: FUZZ.caseTimeoutMs }, async () => {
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

    for (const seed of FUZZ.seeds) {
      const plan = planOf(seed)
      caseTest('HT-V3-FUZZ-ST', 'seed ' + String(seed).padStart(3, '0'), plan.faults.map((f) => f.kind).join(' + ') + (plan.second ? ' + second boundary' : '') + ': restarts until settled; one live manager on a loadable pointer, every accepted owner message in its chain (search + read), unrelated sessions unchanged, nothing deleted (§2.10)', { timeout: FUZZ.caseTimeoutMs }, async (t) => {
        const w = await runSeed(seed, plan)
        try {
          if (!w.faults.some((f) => f.effect)) w.violate('fault', 'no injected fault was effective')
          count(w)
          if (w.violations.length) STATS.failed++
          t.diagnostic(w.rendered + ' → ' + w.summary())
          if (w.violations.length) assert.fail(report(w))
        } finally { w.dispose() }
      })
    }
  })
}