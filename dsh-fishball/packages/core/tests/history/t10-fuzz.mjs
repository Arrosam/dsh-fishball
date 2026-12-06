/**
 * HT-V2-FUZZ: a seeded property test of the history-trim end states (ARCHITECTURE.md §2.10 "Expected end states",
 * the "Always" bullet; I1–I5 through their observable effects; §2.3–§2.9 where §2.10 does not override them).
 * Black box over the B6 rig (b6-fixtures.mjs): the coordinator, recovery, journal store and durable files are the
 * real exports; the session store, the manager port and the participants are the rig's fakes, extended here only
 * where the §2.8 / §2.10 contract asks more of them (below).
 *
 * Per seed (a FIXED list, FUZZ.seeds): one profile whose manager log has an eligible boundary plus an UNRELATED
 * stored session (another log, never touched by the rotation), and 1–3 fault events drawn by a small deterministic
 * PRNG (FAULT). The first process starts a rotation (recover, activation, resume as the app does); then fresh
 * processes restart over the same files and sessions (recover, activation when recovery allows it, resume) until
 * the latest generation settles, at most FUZZ.restarts times. A last fresh process runs recover() as session.start
 * does, and the oracle checks, from durable state only:
 * - exactly one manager is activatable: recover() refuses only when the seed deliberately tampered with the pointer
 *   (then only with a documented stop code), and the durable pointer's session is stored, readable and not retired;
 *   without tampering it names the keeper of the latest generation's direction;
 * - every owner message durably accepted by any session (the source's own and each one this test wrote) is in the
 *   union of stored sessions;
 * - the unrelated session is byte-identical;
 * - the latest generation is cleaned, rolled-back or paused, unless recovery documented a halt;
 * - no orphan: stored sessions are the pointer's, the unrelated one, objects of a paused or unfinished generation,
 *   a cleaned generation's archives and successor, a rolled-back generation's source, and a rolled-back
 *   generation's successor or archive only when it received an owner message; a backup only in a paused or
 *   unfinished generation.
 *
 * Fake extensions (contract, not implementation): FuzzSessions.remove(id, guard, held) runs guard() under the write
 * lease (§2.8 layer 3, §2.10 I2) and an owner write needs the session's lease (a leased session refuses a resume,
 * §2.8 layer 1); FuzzManager passes publish(next, check) through to files.writePointer(next, check) (types.js
 * ManagerPort: the I3 compare-and-swap runs inside the durable commit), re-adopts the pointer from disk when a
 * quiesce ends (§2.10 I4) and activates the
 * unrelated session without a seed end (it is an ordinary log). A process death releases every lease.
 */
import assert from 'node:assert/strict'
import { describe } from 'node:test'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { caseTest } from 'fishball-test-helpers/cases'
import { B6, FakeManager, FakeSessions, LOG, NO_COMPACTION, REQ, Rig, hostError, modules, nth, plain } from './b6-fixtures.mjs'

const FUZZ = Object.freeze({
  seeds: Object.freeze(Array.from({ length: 240 }, (_, i) => i + 1)),
  /** seeds run side by side (independent homes); node:test suite concurrency */
  concurrency: 8,
  maxFaults: 3,
  /** fresh processes after the first one */
  restarts: 3,
  quietMs: 100,
  caseTimeoutMs: 120000,
  /** range of the global faults-port call index a step-timed event lands on (a full run makes about 46 calls) */
  span: Object.freeze({ crash: 50, step: 60 }),
  /** n-th occurrence ranges of fs-level events */
  pointerWrites: 2, journalWrites: 14, leaseCalls: 3,
  errno: 'EIO',
  marker: 'fbtest ht-v2-fuzz owner message ',
  cardSuffix: '\n\nFishball question card answer: ',
  terminal: Object.freeze(['cleaned', 'rolled-back', 'paused']),
  /** §2.10 settle table: the documented stops a tampered pointer may cause */
  halts: Object.freeze([REQ.code.pointerUnknown, REQ.code.rollbackInterrupted]),
  ownerKind: 'user',
  journalFile: 'journal.json',
  garbage: '{"generation":',
  /**
   * Faults whose effect the contract makes invisible at the end (§2.10 "Expected end states", I3, I4): a crash is
   * recovered and the same boundary rotates again; a journal or pointer write that reached disk and then reported an
   * error is reconciled from disk. A seed whose effective faults are all of these ends cleaned.
   */
  transparent: Object.freeze(['crash', 'journal-renamed-then-errored', 'pointer-error:renamed-then-errored', 'pointer-error:read-back']),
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

/**
 * The fault classes (task list): each draws its parameters. "at" = the global faults-port call index (counted over
 * every process of the seed) at which a step-timed event fires; "n" = the n-th occurrence of an fs-level write.
 */
const FAULT = Object.freeze({
  crash: (rng) => ({ kind: 'crash', at: upTo(rng, FUZZ.span.crash) }),
  pointerError: (rng) => ({ kind: 'pointer-error', n: upTo(rng, FUZZ.pointerWrites), mode: pick(rng, ['before-rename', 'renamed-then-errored', 'read-back']) }),
  journalError: (rng) => ({ kind: 'journal-renamed-then-errored', n: upTo(rng, FUZZ.journalWrites) }),
  manifest: (rng) => ({ kind: 'manifest', at: upTo(rng, FUZZ.span.step), mode: pick(rng, ['missing', 'garbage', 'wrong-previous']) }),
  lease: (rng) => ({ kind: 'lease-refused-once', target: pick(rng, ['source', 'successor']), n: upTo(rng, FUZZ.leaseCalls) }),
  pointerRace: (rng) => ({ kind: 'pointer-race', n: upTo(rng, FUZZ.pointerWrites) }),
  pointerSwitch: (rng) => ({ kind: 'pointer-switch', at: upTo(rng, FUZZ.span.step), to: pick(rng, ['source', 'unrelated']) }),
  owner: (rng) => ({ kind: 'owner-message', at: upTo(rng, FUZZ.span.step), target: pick(rng, ['source', 'successor', 'archive']) }),
  stepFailure: (rng) => ({ kind: 'step-failure', step: pick(rng, ['reopen', 'rebind', 'retire']) }),
})
/** The seed's fault events, in draw order. */
export function faultsOf(seed) {
  const rng = prng(seed)
  const kinds = Object.values(FAULT)
  return Array.from({ length: upTo(rng, FUZZ.maxFaults) }, () => pick(rng, kinds)(rng))
}

// ================================================================= fakes extended to the §2.8 / §2.10 contract
const ownedError = () => Object.assign(new Error('session is owned'), { name: B6.owned })
const ioError = () => Object.assign(new Error(FUZZ.errno + ': injected by HT-V2-FUZZ'), { code: FUZZ.errno })

class FuzzSessions extends FakeSessions {
  /**
   * §2.8 layer 3 / §2.10 I2: the guard runs under the delete's own write lease (the caller's kept one, else ours).
   * Removing an absent session is a no-op (§2.2 remove acts on stat().location; I5 "skipped when already absent").
   */
  async remove(id, guard, held) {
    if (!this.has(id)) return super.remove(id)
    const own = held ? undefined : await this.lease(id)
    try {
      if (typeof guard === 'function') await guard()
      await super.remove(id)
    } finally {
      await own?.release()
    }
  }
}

class FuzzManager extends FakeManager {
  /** §2.10 I4: when a quiesce ends the pointer is re-adopted from disk before the manager reopens. */
  async quiesce(fn) {
    this.rig.note('manager:quiesce')
    if (this.refuse) throw new (await modules()).errors.HistoryError(REQ.code.deferred, this.refuse)
    this.agent = undefined
    try { return await fn({ id: this.pointer.sessionId }) } finally {
      this.pointer = await this.files.readPointer().catch(() => this.pointer)
      if (this.pointer) this.agent = await this.activate(this.pointer.sessionId)
    }
  }
  /** types.js ManagerPort: publish(next, check) hands check to writePointer (I3 compare-and-swap before the rename). */
  async publish(next, check) {
    this.rig.note('manager:publish:' + next.sessionId)
    const error = this.fail.publish?.(next)
    if (error) throw error
    await this.files.writePointer(next, check)
    const back = await this.files.readPointer()
    if (!isDeepStrictEqual(plain(back), plain(next))) throw new (await modules()).errors.HistoryError(REQ.code.publishFailed)
    this.pointer = back
  }
  /** The unrelated session is an ordinary log: activating it appends nothing. */
  async activate(id) { return id === B6.unrelated ? this.agentOf(id) : super.activate(id) }
}

// ================================================================= the log facts
/** Text blocks of genuine owner messages (§2.2 projection: source kind user, no principal), card envelope dropped. */
function ownerTexts(events) {
  return events.filter((e) => e.type === REQ.event.user && e.data?.source?.kind === FUZZ.ownerKind && !e.data?.principal)
    .flatMap((e) => (e.data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text.split(FUZZ.cardSuffix)[0]))
    .filter((text) => text.trim() !== '')
}
const inJson = (json, text) => json.includes(JSON.stringify(text).slice(1, -1))
/** One owner turn appended after a log's last event (turn/start, the message, turn/end). */
function ownerTurn(events, text) {
  const template = LOG().events.find((e) => e.type === REQ.event.user && e.data?.source?.kind === FUZZ.ownerKind)
  const turn = Math.max(0, ...events.map((e) => e.data?.turn).filter(Number.isInteger)) + 1
  const user = structuredClone(template)
  user.data = { ...user.data, id: 'fuzz-' + text.replace(/\W+/g, '-'), content: [{ type: 'text', text }] }
  return [{ type: 'turn/start', time: 0, data: { turn } }, user, { type: REQ.event.turnEnd, time: 0, data: { turn, reason: { kind: 'completed' } } }]
}

// ================================================================= one seed's world
class World {
  static async create(seed) {
    const w = new World(seed)
    const M = await modules()
    w.M = M
    w.rig = await Rig.create()
    const rig = w.rig
    rig.store = Object.assign(new FuzzSessions(rig), { archives: rig.store.archives })
    const other = NO_COMPACTION()
    await rig.store.put({ ...other.header, id: B6.unrelated }, other.events)
    w.unrelatedBytes = await fsp.readFile(rig.store.fileOf(B6.unrelated))
    w.unrelatedEvents = plain(rig.store.archives.get(B6.unrelated).events)
    w.plain = M.journal.createJournalStore({ directory: rig.directory, pointerFile: rig.pointerFile, now: () => rig.now() })
    w.tempSuffix = M.constants.HISTORY.files.tempSuffix
    w.port = w.fsPort()
    // Every journal / pointer write of the processes goes through the fs port (journal store and durable files).
    rig.files = async () => M.journal.createJournalStore({ directory: rig.directory, pointerFile: rig.pointerFile, now: () => rig.now(), files: M.durable.createDurableFiles(w.port) })
    for (const f of w.faults) w.arm(f)
    return w
  }
  constructor(seed) {
    Object.assign(this, { seed, faults: faultsOf(seed), calls: 0, pointerRenames: 0, pointerCloses: 0, journalRenames: 0, accepted: [], tampered: [], unknownPointers: new Set(), process: 0, crashed: -1 })
  }
  get rendered() { return 'seed ' + this.seed + ' faults ' + JSON.stringify(this.faults) }
  /** Records what an event did; effect = false when it changed nothing (no target, a refused write). */
  fire(f, outcome, effect = true) {
    f.fired = (f.fired ? f.fired + '; ' : '') + 'p' + this.process + '#' + this.calls + (this.point ? ' (' + this.point + ')' : '') + ': ' + outcome
    f.effect ||= effect
  }
  get successorId() { return this.latestSync?.successor?.sessionId }

  /** Faults armed for the whole seed (they persist across processes: the store and participants are the home's). */
  arm(f) {
    const { rig } = this
    if (f.kind === 'lease-refused-once') {
      const match = (id) => (f.target === 'source' ? id === rig.source : id !== undefined && id === this.successorId)
      rig.store.fail.lease = nth(f.n, () => { this.fire(f, 'refused ' + f.target); return ownedError() }, match)
    }
    if (f.kind === 'step-failure' && f.step === 'rebind') rig.participants[1].fail = nth(1, () => { this.fire(f, 'rebind failed'); return hostError() })
    if (f.kind === 'step-failure' && f.step === 'retire') rig.store.fail.retire = nth(1, () => { this.fire(f, 'retire failed'); return hostError() })
  }

  /** node:fs/promises with the fs-level faults (pointer and journal renames, read-back, the CAS window). */
  fsPort() {
    const w = this
    const pointerTemp = () => w.rig.pointerFile + w.tempSuffix
    return {
      ...fsp,
      async rename(from, to) {
        if (String(to) === w.rig.pointerFile) {
          const n = ++w.pointerRenames
          const f = w.faults.find((x) => x.kind === 'pointer-error' && x.n === n)
          if (f?.mode === 'before-rename') { w.fire(f, 'rename refused'); throw ioError() }
          await fsp.rename(from, to)
          if (f?.mode === 'renamed-then-errored') { w.fire(f, 'renamed, then error'); throw ioError() }
          if (f?.mode === 'read-back') { w.fire(f, 'renamed, next read fails'); w.failPointerRead = true }
          return
        }
        if (path.basename(String(to)) === FUZZ.journalFile) {
          const n = ++w.journalRenames
          const f = w.faults.find((x) => x.kind === 'journal-renamed-then-errored' && x.n === n)
          await fsp.rename(from, to)
          if (f) { w.fire(f, 'journal renamed, then error'); throw ioError() }
          return
        }
        return fsp.rename(from, to)
      },
      async readFile(file, ...rest) {
        if (String(file) === w.rig.pointerFile && w.failPointerRead) { w.failPointerRead = false; throw ioError() }
        return fsp.readFile(file, ...rest)
      },
      async open(file, ...rest) {
        const handle = await fsp.open(file, ...rest)
        if (String(file) !== pointerTemp()) return handle
        // The CAS window (§2.10 I3): after the temp is fsynced and closed, before the rename.
        return new Proxy(handle, {
          get: (target, key) => (key === 'close' ? async () => {
            await target.close()
            const n = ++w.pointerCloses
            const f = w.faults.find((x) => x.kind === 'pointer-race' && x.n === n)
            if (f) { await w.tamper(B6.unrelated); w.fire(f, 'competing pointer before the rename') }
          } : typeof target[key] === 'function' ? target[key].bind(target) : target[key]),
        })
      },
    }
  }
  /** A pointer written from outside; one naming a session already deleted is deliberately unknown (nothing can undo it). */
  async tamper(sessionId) {
    if (!this.rig.store.has(sessionId)) this.unknownPointers.add(sessionId)
    await fsp.writeFile(this.rig.pointerFile, JSON.stringify({ sessionId }) + '\n')
    this.tampered.push(sessionId)
  }

  /** An owner's message through DSH: accepted only by a stored session nobody else holds the lease of. */
  async ownerWrite(f, id) {
    const store = this.rig.store
    if (!id || !store.has(id)) return this.fire(f, 'no ' + f.target, false)
    if (store.held.has(id)) return this.fire(f, 'refused (leased) ' + id, false)
    const text = FUZZ.marker + this.seed + '-' + (this.accepted.length + 1)
    await store.append(id, ownerTurn(store.archives.get(id).events, text))
    this.accepted.push({ id, text })
    this.fire(f, 'accepted by ' + id)
  }
  async damageManifest(f) {
    const g = (await this.plain.generations()).at(-1)
    const file = g === undefined ? undefined : this.plain.paths(g).manifest
    const raw = file && await fsp.readFile(file, 'utf8').catch(() => undefined)
    if (raw === undefined) return this.fire(f, 'no manifest', false)
    if (f.mode === 'missing') await fsp.rm(file)
    if (f.mode === 'garbage') await fsp.writeFile(file, FUZZ.garbage)
    if (f.mode === 'wrong-previous') await fsp.writeFile(file, JSON.stringify({ ...JSON.parse(raw), previous: B6.unrelated }) + '\n')
    this.fire(f, f.mode + ' g' + g)
  }

  /** The faults port of every process: step-timed events on the global call index; a crash throws. */
  async onFault({ point, phase } = {}) {
    const at = ++this.calls
    this.point = point + '/' + phase
    this.latestSync = plain(await this.plain.latestJournal().catch(() => undefined))
    const j = this.latestSync
    let crash
    for (const f of this.faults.filter((x) => x.at === at)) {
      if (f.kind === 'owner-message') await this.ownerWrite(f, f.target === 'source' ? this.rig.source : f.target === 'successor' ? j?.successor?.sessionId : j?.archives?.[0]?.sessionId)
      if (f.kind === 'manifest') await this.damageManifest(f)
      if (f.kind === 'pointer-switch') { await this.tamper(f.to === 'source' ? this.rig.source : B6.unrelated); this.fire(f, 'pointer to ' + f.to) }
      if (f.kind === 'crash') { this.fire(f, 'crash'); crash = new Error(B6.crash) }
    }
    if (crash) { this.crashed = this.process; throw crash }
  }

  /** A fresh process over the home (the previous one is gone, its leases with it). */
  async boot(stepFaults = true) {
    await this.proc?.rotation.close().catch(() => {})
    this.rig.store.held.clear()
    this.proc = await this.rig.boot({ faults: stepFaults ? (arg) => this.onFault(arg) : undefined, durable: () => this.M.durable.createDurableFiles(this.port) })
    // The rig builds a FakeManager; this seed's processes use the §2.10 I4 manager (same state, more contract).
    Object.setPrototypeOf(this.proc.manager, FuzzManager.prototype)
    return this.proc
  }
  /** One app process: recover, activation when recovery allows it, resume at app ready. Answers the refusal. */
  async run(index) {
    this.process = index
    const proc = await this.boot()
    const reopen = this.faults.find((f) => f.kind === 'step-failure' && f.step === 'reopen')
    if (reopen && !this.reopenArmed) {
      this.reopenArmed = true
      proc.manager.fail.reopen = nth(1, () => { this.fire(reopen, 'reopen failed'); return hostError() })
    }
    const refusal = await proc.rotation.recover().then(() => undefined, (error) => error)
    if (!refusal) {
      await proc.manager.load()
      await proc.rotation.resume().catch(() => {})
    }
    await this.rig.quiet(FUZZ.quietMs)
    return refusal
  }
  async latest() { return plain(await this.plain.latestJournal()) }

  /** First process, restarts until settled (at most FUZZ.restarts), then the oracle's own recover(). */
  async drive() {
    await this.run(0)
    for (let i = 1; i <= FUZZ.restarts; i++) {
      const refusal = await this.run(i)
      const state = (await this.latest().catch(() => undefined))?.state
      // A crash inside recover() is a crash, not a refusal: the next process recovers again.
      if (this.crashed !== i && (refusal || FUZZ.terminal.includes(state))) break
    }
    this.process = 'oracle'
    this.refusal = await (await this.boot(false)).rotation.recover().then(() => undefined, (error) => error)
    await this.rig.quiet(FUZZ.quietMs)
    await this.proc.rotation.close().catch(() => {})
  }

  /** The end state in one line (diagnostics). */
  async outcome() {
    const j = await this.latest().catch(() => undefined)
    return 'latest g' + j?.generation + ' ' + j?.state + (j?.failure ? ' (' + j.failure.code + ')' : '') + ', recover ' + (this.refusal ? 'refused ' + (this.refusal.code ?? this.refusal) : 'ok') + ', pointer ' + JSON.stringify(await this.plain.readPointer().catch(() => undefined))
  }

  // ================================================================= the oracle (§2.10 "Always")
  async violations() {
    const out = []
    const store = this.rig.store
    const pointer = await this.plain.readPointer().catch((error) => ({ unreadable: String(error?.code ?? error) }))
    const latest = await this.latest().catch((error) => ({ corrupt: String(error?.code ?? error) }))
    const refusalCode = this.refusal && (this.refusal.code ?? String(this.refusal))
    const tampered = this.tampered.length > 0

    // one activatable manager (I1)
    if (this.refusal && !(tampered && FUZZ.halts.includes(refusalCode))) out.push('recover() refused (' + refusalCode + ') without a deliberate pointer tamper')
    if (!pointer?.sessionId) out.push('the durable pointer is unreadable or absent: ' + JSON.stringify(pointer))
    else {
      const id = pointer.sessionId
      if (this.unknownPointers.has(id)) { /* written from outside after its session was deleted: deliberately unknown */ }
      else if (!store.has(id)) out.push('the pointer names a deleted session ' + id)
      else if (!(await store.readCold(id).then(() => true, () => false))) out.push('the pointer session does not read ' + id)
      if (store.retired.has(id) && !this.refusal) out.push('the pointer names a retired (not resumable) session ' + id)
    }
    // a settled generation, its keeper named by the pointer
    if (latest === undefined) out.push('harness: no generation started')
    else if (latest.corrupt) out.push('the latest journal is unreadable: ' + latest.corrupt)
    else if (!FUZZ.terminal.includes(latest.state) && !this.refusal) out.push('the latest generation ' + latest.generation + ' is ' + latest.state + ' (not settled, no documented halt)')
    if (latest?.state && !tampered && pointer?.sessionId && !this.refusal) {
      const keeper = { cleaned: [latest.successor?.sessionId], 'rolled-back': [latest.sourceSessionId], paused: [latest.sourceSessionId, latest.successor?.sessionId] }[latest.state] ?? []
      if (keeper.length && !keeper.includes(pointer.sessionId)) out.push('the pointer names ' + pointer.sessionId + ', not the keeper of the ' + latest.state + ' generation ' + latest.generation + ' (' + keeper.join(' | ') + ')')
      if (latest.state === 'cleaned' && pointer.generation !== latest.generation) out.push('the cleaned generation is ' + latest.generation + ', the pointer says ' + pointer.generation)
    }
    // I3: a pointer naming an unrelated session (a competing writer) is never overwritten by the rotation
    if (this.tampered.at(-1) === B6.unrelated && pointer?.sessionId !== B6.unrelated) out.push('a competing pointer naming ' + B6.unrelated + ' was overwritten (now ' + JSON.stringify(pointer) + ')')
    // only transparent faults took effect: the rotation ends cleaned
    const effective = this.faults.filter((f) => f.effect).map((f) => f.kind + (f.mode ? ':' + f.mode : ''))
    if (latest?.state && latest.state !== 'cleaned' && effective.every((k) => FUZZ.transparent.includes(k))) out.push('only transparent faults took effect (' + effective.join(', ') + '), but the latest generation is ' + latest.state + (latest.failure ? ' (' + latest.failure.code + ')' : ''))
    // owner messages: the source's own and each accepted one, in the union of stored sessions
    const union = store.ids().map((id) => JSON.stringify(store.archives.get(id).events)).join('\n')
    for (const text of ownerTexts(LOG().events)) if (!inJson(union, text)) out.push('a source owner message is in no stored session: ' + JSON.stringify(text.slice(0, 40)))
    for (const { id, text } of this.accepted) if (!inJson(union, text)) out.push('an owner message accepted by ' + id + ' is in no stored session (' + text + ')')
    // the unrelated session
    const bytes = await fsp.readFile(store.fileOf(B6.unrelated)).catch(() => undefined)
    if (!bytes || !bytes.equals(this.unrelatedBytes) || !store.has(B6.unrelated)) out.push('the unrelated session changed or is gone')
    // orphans and backups
    const allowed = new Set([B6.unrelated, pointer?.sessionId])
    const received = new Set(this.accepted.map((a) => a.id))
    for (const g of await this.plain.generations()) {
      const j = plain(await this.plain.readJournal(g).catch(() => undefined))
      if (!j) continue
      const objects = [j.successor?.sessionId, ...j.archives.map((a) => a.sessionId)]
      const unfinished = j.state === 'paused' || !FUZZ.terminal.includes(j.state)
      if (unfinished || j.state === 'cleaned') objects.forEach((id) => allowed.add(id))
      if (unfinished || j.state === 'rolled-back') allowed.add(j.sourceSessionId)
      if (j.state === 'rolled-back') objects.filter((id) => received.has(id)).forEach((id) => allowed.add(id))
      if (!unfinished && await this.rig.exists(this.plain.paths(g).backup)) out.push('a backup outside a paused or unfinished generation: g' + g + ' (' + j.state + ')')
    }
    const orphans = store.ids().filter((id) => !allowed.has(id))
    if (orphans.length) out.push('orphan sessions: ' + orphans.join(', '))
    return out
  }
}

export function registerFuzzCases() {
  describe('HT-V2-FUZZ', { concurrency: FUZZ.concurrency }, () => {
    for (const seed of FUZZ.seeds) {
      caseTest('HT-V2-FUZZ-ST', 'seed ' + String(seed).padStart(3, '0'), 'random faults (crash, pointer / journal write errors, manifest damage, lease refusal, competing pointer, owner messages, a post-publication step failure), restarts until settled: one activatable manager, no lost owner message, unrelated session unchanged, a settled generation, no orphan (§2.10)', { timeout: FUZZ.caseTimeoutMs }, async (tc) => {
        const w = await World.create(seed)
        let found, outcome
        try {
          // Harness: the unrelated log shares no owner text with the manager's, so the union check is not vacuous.
          const unrelated = JSON.stringify(w.unrelatedEvents)
          assert.ok(ownerTexts(LOG().events).every((text) => !inJson(unrelated, text)), 'harness: the unrelated log repeats a manager owner message')
          await w.drive()
          found = await w.violations()
          outcome = await w.outcome()
        } catch (error) {
          found = ['harness/run error: ' + (error?.stack ?? error)]
        } finally {
          await w.proc?.rotation.close().catch(() => {})
          w.rig.dispose()
        }
        tc.diagnostic(w.rendered + ' → ' + outcome)
        if (found.length) assert.fail(w.rendered + ' → ' + outcome + '\n  ' + found.join('\n  '))
      })
    }
  })
}