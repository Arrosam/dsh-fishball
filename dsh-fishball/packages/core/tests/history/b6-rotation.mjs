/**
 * HT-ROT: rotation.js createRotation(deps) (ARCHITECTURE.md §2.0) over the B6 rig. Techniques: ST (observe sequences →
 * jobs; the happy path with every write it makes; deferral storms and the retry backoff, review round 8), EP/DT (job
 * gating), DT (failure per point: a deferral before the commit leaves nothing durable, a failure after it is abandoned
 * with its failure and nothing removed, after publication the next job finishes forward). Jobs are counted through
 * enabled(live), consulted once per job that may start an attempt. Review round 9: where a job holds the process lock
 * (DT-04, P1 R1), a settle step that meets a busy lock (ST-23, P1 R3), the commit failing at the switch decided by what
 * chat.json names (DT-05, P2).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import {
  B6, LOG, NO_COMPACTION, REQ, assertNothingDeleted, hostError, historyError, modules, nth, once, parking, planOracle, plain, refusingLock, rigOf, searchDisabledError,
} from './b6-fixtures.mjs'
import { HUNG, bounded } from './t9-fixtures.mjs'

const indexIn = (timeline, entry, from = 0) => timeline.indexOf(entry, from)
const formats = async () => (await modules()).constants.HISTORY.log

/** Fixture events for observe(): the last completed end, a failed copy, the first settle after it. */
const EV = once(() => {
  const { events, bounds } = LOG()
  const last = bounds.at(-1)
  return {
    end: last.end, failedEnd: { ...last.end, data: { ...last.end.data, error: { message: 'compaction failed' } } },
    message: events.find((e) => e.seq > last.end.seq && e.type === REQ.event.assistant),
    attempt: events.find((e) => e.seq > last.end.seq && e.type === REQ.event.attempt),
  }
})

// ================================================================= the happy path, run once
const HAPPY = once(async () => {
  const rig = await rigOf()
  const before = { digest: await rig.sourceDigest(), kept: await rig.kept() }
  let allow = false
  const proc = await rig.start({ enabled: () => allow })
  await rig.quiet()
  assert.deepEqual(await rig.generations(), [], 'resume ran with enabled false')
  allow = true
  const live = proc.manager.live()
  proc.rotation.observe(live, EV().end)
  proc.rotation.observe(live, EV().message)
  await rig.until(SETTLED)
  const files = await rig.files()
  const journal = await rig.latest()
  const g = journal.generation
  const snapshot = {
    journal, g, pointer: await rig.pointer(), manifest: plain(await files.readManifest(g)), seqMap: plain(await files.readSeqMap(g)),
    ids: rig.store.ids(), live: proc.manager.live()?.id, journalFile: await rig.exists(files.paths(g).journal),
    timeline: [...rig.timeline], writes: [...rig.journalWrites],
  }
  const successor = journal.successor?.sessionId
  snapshot.successor = successor && plain(rig.store.archives.get(successor))
  snapshot.archive = plain(rig.store.archives.get(journal.archives[0]?.sessionId))
  snapshot.digest = await rig.sourceDigest()
  snapshot.storeOps = [...new Set(rig.store.calls.map(([op]) => op))].sort()
  // A second notice of the same boundary: coverage now starts from the manifest's, so nothing new.
  proc.rotation.notice(LOG().trigger)
  await rig.quiet()
  snapshot.generationsAfter = await rig.generations()
  await proc.rotation.close()
  return { rig, before, snapshot, oracle: await planOracle(LOG().events, rig.source) }
})

/** The settled states a job ends in. */
const SETTLED = Object.freeze([REQ.done, REQ.abandoned])
/** SessionStore's operations (I1, I2: the source is never retired, nothing removed). */
// HISTORY-SIZE: flush (a live session's tail written before the size is read) neither retires nor removes anything.
const STORE_OPS = Object.freeze(['flush', 'lease', 'readCold', 'release', 'stage', 'stat'])

// ================================================================= failure policy rows (DT)
/** expected.failure: the journal's failure is not asserted. */
const ANY = Symbol('any failure')
/**
 * [row, setup(rig, proc), options?, expected]. expected: state (undefined: no journal at all), failure ({code} |
 * undefined | ANY), pointer ('source' | 'successor'), successor / archives stored, changes ('none': no participant
 * touched; never a rebind back to the source, R1), retry ('none': the same boundary is not retried | 'done': after
 * undo(rig, proc) the next notice reaches done with the same ids), quiet (wait for the fakes only). Whatever the row,
 * nothing is deleted (I1): every session stays stored, the source byte-identical.
 */
const FAILURES = [
  ['the archive stage rejects (host error)', (rig) => { rig.store.fail.stage = nth(1, hostError()) },
    { state: REQ.abandoned, failure: { code: REQ.code.stepFailed }, pointer: 'source', successor: false, archives: false, changes: 'none', retry: 'none' }],
  ['the archive stage rejects history-id-conflict', async (rig) => { rig.store.fail.stage = nth(1, await historyError(REQ.code.idConflict)) },
    { state: REQ.abandoned, failure: { code: REQ.code.idConflict }, pointer: 'source', successor: false, archives: false, changes: 'none', retry: 'none' }],
  ['the discovery probe finds no archive', () => {}, { query: { unindexed: { includes: () => true } } },
    { state: REQ.abandoned, failure: { code: REQ.code.verifyFailed }, pointer: 'source', successor: false, archives: true, changes: 'none', retry: 'none' }],
  ['content search is disabled', () => {}, { query: 'disabled' },
    { state: REQ.abandoned, failure: { code: REQ.code.searchDisabled }, pointer: 'source', successor: false, archives: true, changes: 'none', retry: 'none', searchDisabled: true }],
  ['a participant blocks before the fence (defer)', (rig) => { rig.participants[1].codes = ['rebind-card-open'] },
    { state: undefined, pointer: 'source', changes: 'none', deferred: 'rebind-card-open', quiet: true, retry: 'done', undo: (rig) => { rig.participants[1].codes = [] } }],
  ['the manager is busy (defer)', (rig, proc) => { proc.manager.refuse = REQ.reason.busy },
    { state: undefined, pointer: 'source', changes: 'none', deferred: REQ.reason.busy, quiet: true, retry: 'done', undo: (rig, proc) => { proc.manager.refuse = undefined } }],
  ['the source lease is refused (defer)', (rig) => { rig.store.fail.lease = (id) => (id === rig.source ? hostError() : undefined) },
    { state: undefined, pointer: 'source', changes: 'none', deferred: REQ.reason.lease, quiet: true, retry: 'done', undo: (rig) => { delete rig.store.fail.lease } }],
  ['a blocker appears before the switch (defer after staging)', (rig) => { rig.store.fail.stage = nth(2, () => { rig.participants[0].codes = ['rebind-notice-pending'] }) },
    { state: REQ.abandoned, failure: undefined, pointer: 'source', successor: true, archives: true, changes: 'none', deferred: 'rebind-notice-pending', quiet: true, retry: 'done', undo: (rig) => { rig.participants[0].codes = [] } }],
  ['the successor stage rejects', (rig) => { rig.store.fail.stage = nth(2, hostError()) },
    { state: REQ.abandoned, failure: { code: REQ.code.stepFailed }, pointer: 'source', successor: false, archives: true, changes: 'none', retry: 'none' }],
  ['publishing rejects', (rig, proc) => { proc.manager.fail.publish = nth(1, hostError()) },
    { state: REQ.abandoned, failure: { code: REQ.code.stepFailed }, pointer: 'source', successor: true, archives: true, changes: 'none', retry: 'none' }],
  // After publication (R1): finish fails → the generation stays published, the pointer on the successor; the next job finishes forward.
  ['published: reopen rejects', (rig, proc) => { proc.manager.fail.reopen = nth(1, hostError()) },
    { state: 'published', failure: ANY, pointer: 'successor', successor: true, archives: true, quiet: true, retry: 'done' }],
  ['published: reopen answers another session', (rig, proc) => { proc.manager.hooks.reopenAs = B6.unrelated },
    { state: 'published', failure: ANY, pointer: 'successor', successor: true, archives: true, quiet: true, retry: 'done', undo: (rig, proc) => { delete proc.manager.hooks.reopenAs } }],
  ['published: a participant rejects', (rig) => { rig.participants[1].fail = nth(1, hostError()) },
    { state: 'published', failure: ANY, pointer: 'successor', successor: true, archives: true, quiet: true, retry: 'done' }],
]

/** Review round 9 (harness bounds and injected values; the oracles are in each case). */
const R9 = Object.freeze({
  /** P1 R1: "at once" = well under withFileLock's ~2 s acquire timeout. */
  freeMs: 1000,
  /** P1 R1 control: how long an exclusive() from another chain is watched while the commit holds the lock. */
  heldMs: 300,
  /** A job's whole run on the rig, as a bound (a stopped coordinator never gets there). */
  settleMs: 8000,
  value: 'fbtest-ht-r9-exclusive',
  blocker: 'rebind-notice-pending',
  eio: Object.freeze({ code: 'EIO', message: 'EIO: i/o error, unlink rotation.lock (HT-R9 injected after the rename)' }),
})
const eioError = () => Object.assign(new Error(R9.eio.message), { code: R9.eio.code })

/**
 * P1 R1 rows: [row, arm(rig, proc, park, ctl) parking the next job there, whether the process lock is free while parked].
 * The plan (whenIdle, cold read) runs unlocked; the commit inside the fence hold holds the lock (the control row).
 */
const PARKS = [
  ['waiting for live.whenIdle()', (rig, proc, park) => { proc.manager.hooks.whenIdle = park.park }, true],
  ['in the plan\'s cold read (before the quiesce)', (rig, proc, park) => {
    const from = rig.timeline.length
    const own = rig.store.readCold.bind(rig.store)
    let parked = false
    rig.store.readCold = async (id) => {
      if (!parked && id === rig.source && !rig.timeline.slice(from).includes('manager:quiesce')) { parked = true; await park.park() }
      return own(id)
    }
  }, true],
  ['inside the commit, right after the staging journal (control)', (rig, proc, park, ctl) => { ctl.fault = (arg) => arg.point === 'journal:staging' && arg.phase === 'after' }, false],
]

/**
 * P2 rows: [row, at the first switch ('before' | 'after' the rename), fault(rig) → the rejection (undefined: the real
 * switch then refuses), expected]. expected.published: §2.0 settle row "staging, chat.json names its successor" →
 * published, finished forward to done, never abandoned; expected.state / failure: abandoned with or without a
 * failure, nothing rebound; expected.stops: an uncertain switch stops the coordinator (unchanged), the next start decides.
 */
const SWITCH = [
  ['publish rejects after switching (EIO, not pointer-unknown)', 'after', () => eioError(), { published: true }],
  ['publish rejects after switching (a deferral)', 'after', () => historyError(REQ.code.deferred, REQ.reason.lock), { published: true }],
  ['publish rejects without switching (EIO before the rename)', 'before', () => eioError(), { state: REQ.abandoned, failure: true }],
  ['a deferral right before the rename (a blocker appears)', 'before', (rig) => { rig.participants[0].codes = [R9.blocker] }, { state: REQ.abandoned, failure: false }],
  ['pointer-unknown after the rename', 'after', () => historyError(REQ.code.pointerUnknown), { stops: true }],
]
/** The first manager.publish of proc rejects per a SWITCH row; rig.switched records whether chat.json named the successor. */
function failSwitch(rig, proc, at, fault) {
  const own = proc.manager.publish.bind(proc.manager)
  let first = true
  proc.manager.publish = async (next, ...rest) => {
    if (!first) return own(next, ...rest)
    first = false
    if (at === 'before') {
      const error = await fault(rig)
      if (error) throw error
      return own(next, ...rest)
    }
    await own(next, ...rest)
    rig.switched = (await rig.pointer())?.sessionId === next.sessionId
    throw await fault(rig)
  }
}

/** Every stored session beyond the source and the unrelated one. */
const created = (rig) => rig.store.ids().filter((id) => id !== rig.source && id !== B6.unrelated)

export function registerRotationCases() {
  // ============================================================== trigger (ST)
  const M_ = 'manager'
  const O_ = 'other'
  for (const [row, steps, jobs] of [
    ['end, then assistant/message', [[M_, 'end'], [M_, 'message']], 1],
    ['end, then assistant/attempt', [[M_, 'end'], [M_, 'attempt']], 1],
    ['failed end (data.error), then a settle', [[M_, 'failedEnd'], [M_, 'message']], 0],
    ['end alone', [[M_, 'end']], 0],
    ['end, then another session\'s settle', [[M_, 'end'], [O_, 'message']], 0],
    ['end, another session\'s settle, then the manager\'s', [[M_, 'end'], [O_, 'message'], [M_, 'attempt']], 1],
    ['end, settle, end, settle (two boundaries, one after the other)', [[M_, 'end'], [M_, 'message'], [M_, 'end'], [M_, 'attempt']], 2],
  ]) {
    caseTest('HT-ROT-ST-01', row, 'observe: ' + row + ' → ' + jobs + ' job(s)', async () => {
      const rig = await rigOf()
      const proc = await rig.start({ enabled: () => false })
      await rig.quiet()
      const base = proc.enabledCalls.length // resume()'s own boundary scan (§2.3) may have run a job
      for (const [who, name] of steps) {
        proc.rotation.observe(who === M_ ? proc.manager.live() : proc.manager.agentOf(B6.other), EV()[name])
        await rig.quiet()
      }
      assert.equal(proc.enabledCalls.length - base, jobs, 'jobs (enabled consulted)')
      assert.deepEqual(await rig.generations(), [], 'enabled false starts no generation')
      await proc.rotation.close()
    })
  }
  caseTest('HT-ROT-ST-02', 'notices during a job', 'three notices arriving while a job runs collapse into exactly one rerun (two jobs in all)', async () => {
    const rig = await rigOf()
    let first
    const proc = await rig.start({ enabled: (live, p) => { if (p.enabledCalls.length === first) for (let i = 0; i < 3; i++) p.rotation.notice(LOG().trigger); return false } })
    await rig.quiet()
    const base = proc.enabledCalls.length
    first = base + 1
    proc.rotation.notice(LOG().trigger)
    await rig.quiet()
    assert.equal(proc.enabledCalls.length - base, 2)
  })

  // ============================================================== job gating (EP/DT)
  for (const [row, options, setup, expected] of [
    ['enabled false', { enabled: () => false }, () => {}, { generations: [], rowAbsent: 0 }],
    ['enabled undefined, resume and two boundaries', { enabled: () => undefined }, () => {}, { generations: [], rowAbsent: 1, jobs: 3, twice: true }],
    ['no coverage (no compaction in the log)', {}, () => {}, { generations: [], log: NO_COMPACTION }],
    ['the coordinator is closed', {}, async (rig, proc) => { await proc.rotation.close() }, { generations: [], jobs: 0 }],
  ]) {
    caseTest('HT-ROT-DT-01', row, 'job gating: ' + row + ' → generations ' + JSON.stringify(expected.generations), async () => {
      const log = expected.log?.()
      const rig = await rigOf(log ? { events: log.events, header: log.header } : {})
      const proc = await rig.start(options, setup)
      await rig.quiet()
      const journal = await rig.latest()
      const trigger = log ? { sessionId: log.header.id, compactionId: 'cmp-none', endSeq: 1 } : LOG().trigger
      for (let i = 0; i < (expected.twice ? 2 : 1); i++) { proc.rotation.notice(trigger); await rig.quiet() }
      assert.deepEqual(await rig.generations(), expected.generations)
      if (expected.jobs !== undefined) assert.equal(proc.enabledCalls.length, expected.jobs, 'jobs')
      if (expected.rowAbsent !== undefined) assert.equal(proc.log.count((await formats()).rowAbsent), expected.rowAbsent, 'rowAbsent logs')
      assert.equal(rig.store.calls.filter(([op]) => op === 'stage').length, 0, 'nothing staged')
    })
  }
  caseTest('HT-ROT-DT-02', 'published generation, enabled false', 'a published generation is finished by the next job even when enabled(live) is false', async () => {
    const rig = await rigOf()
    const { crash, proc: first } = await rig.crashRun('journal:published', 'after')
    assert.equal(crash.thrown, true, 'the crash point was reached')
    await first.rotation.close()
    const proc = await rig.start({ enabled: () => false })
    proc.rotation.notice(LOG().trigger)
    await rig.until([REQ.done])
    assert.deepEqual(await rig.generations(), [1])
  })

  // ============================================================== the happy path (ST)
  /** One happy-path run judged by every [row, what, check]; every failed check is reported. */
  const CHECKS = []
  const happy = (row, title, fn) => CHECKS.push([row, title, fn])
  happy('states', 'one observed boundary writes the journal exactly three times: staging → published → done', ({ snapshot }) => {
    assert.deepEqual(snapshot.writes.map((w) => w.state), REQ.success)
  })
  happy('journal', 'the done journal: generation 1, the observed trigger, frozen.head = the log\'s last seq, plannedDigest = eventsDigest([boundary, turns]), one archive {id, digest}, the successor\'s createdAt, stagedHead and digest, frozen.bytes / sha256 = the source log file at the fence, no failure', async ({ rig, before, snapshot, oracle }) => {
    const { journal } = snapshot
    const { eventsDigest } = (await modules())['session-store']
    assert.equal(journal.generation, 1)
    assert.equal(journal.sourceSessionId, rig.source)
    assert.deepEqual(journal.trigger, { compactionId: LOG().trigger.compactionId, endSeq: LOG().trigger.endSeq })
    assert.equal(journal.frozen.head, LOG().events.at(-1).seq)
    assert.equal(journal.plannedDigest, oracle.plannedDigest)
    assert.deepEqual(journal.archives, [{ sessionId: snapshot.archive.header.id, digest: eventsDigest(snapshot.archive.events) }])
    assert.equal(journal.successor.createdAt, snapshot.successor.header.createdAt)
    const staged = snapshot.successor.events.slice(0, journal.successor.stagedHead + 1)
    assert.equal(journal.successor.digest, eventsDigest(staged))
    assert.deepEqual({ bytes: journal.frozen?.bytes, sha256: journal.frozen?.sha256 }, before.digest, 'frozen bytes / sha256')
    assert.equal(journal.failure, undefined)
    assert.equal(snapshot.journalFile, true, 'the journal is kept as a tombstone')
  })
  happy('pointer', 'the published pointer is {sessionId: successor, generation: 1, manifest: history/1/manifest.json}; the live manager is the successor', ({ snapshot }) => {
    assert.deepEqual(snapshot.pointer, { sessionId: snapshot.journal.successor.sessionId, generation: 1, manifest: REQ.manifestRef(1) })
    assert.equal(snapshot.live, snapshot.journal.successor.sessionId)
  })
  happy('archive', 'the archive: header {id, cwd: the manager\'s, createdAt: the first turn\'s time}; its events are archiveEvents(project(covered), header)', async ({ rig, snapshot, oracle }) => {
    const M = await modules()
    const id = snapshot.journal.archives[0].sessionId
    const header = { id, cwd: rig.sourceHeader.cwd, createdAt: oracle.createdAt }
    assert.deepEqual({ id: snapshot.archive.header.id, cwd: snapshot.archive.header.cwd, createdAt: snapshot.archive.header.createdAt }, header)
    assert.equal(M['session-store'].eventsDigest(snapshot.archive.events), M['session-store'].eventsDigest(M['archive-events'].archiveEvents(oracle.turns, header)))
  })
  happy('manifest and seqmap', 'manifest.json = {generation, previous: source, current: successor, frozenHead: H, archives [{id, digest, messages = owner messages + assistant entries}], seqMap: seqmap.json, coverage: the plan\'s coverageAfter, createdAt}; seqmap.json maps carried successor events to source events of the same type and time', async ({ rig, snapshot, oracle }) => {
    const { manifest, seqMap, journal } = snapshot
    assert.deepEqual({ ...manifest, createdAt: undefined }, {
      generation: 1, previous: rig.source, current: journal.successor.sessionId, frozenHead: LOG().events.at(-1).seq,
      archives: [{ sessionId: journal.archives[0].sessionId, digest: journal.archives[0].digest, messages: oracle.messages }],
      seqMap: REQ.seqMapFile, coverage: plain(oracle.cov.after), createdAt: undefined,
    })
    assert.ok(Number.isSafeInteger(manifest.createdAt))
    assert.ok(seqMap.seqs.length > 0)
    for (const { successorSeq, source } of seqMap.seqs) {
      const from = LOG().events[source.seq]
      const to = snapshot.successor.events[successorSeq]
      assert.equal(source.sessionId, rig.source)
      assert.deepEqual([to.type, to.time], [from.type, from.time], 'seq ' + source.seq)
    }
  })
  happy('successor', 'the successor: header {cwd: the source\'s, agentPreset: the source\'s, createdAt: now()}; its staged events pass verifyContext against the frozen source', async ({ rig, snapshot }) => {
    const M = await modules()
    const { header } = snapshot.successor
    assert.equal(header.cwd, rig.sourceHeader.cwd)
    assert.equal(header.agentPreset, rig.sourceHeader.agentPreset)
    assert.ok(header.createdAt >= B6.clockStart, 'createdAt comes from now()')
    const staged = snapshot.successor.events.slice(0, snapshot.journal.successor.stagedHead + 1)
    assert.deepEqual(await M.verify.verifyContext(LOG().events, { id: header.id, events: staged }, [], rig.operational), { ok: true })
  })
  happy('rebind', 'every participant gets exactly one change {from: source, to: successor, createdAt: the successor\'s stored header.createdAt, seqMap: physicalSeqMap(seqMap, origin)}, after published and before done', async ({ rig, snapshot }) => {
    const { physicalSeqMap } = (await modules())['successor-events']
    const expected = { from: rig.source, to: snapshot.journal.successor.sessionId, createdAt: snapshot.successor.header.createdAt, seqMap: plain(physicalSeqMap(snapshot.seqMap, { sessionId: rig.source })) }
    for (const p of rig.participants) assert.deepEqual(p.changes, [expected], p.id)
    const tl = snapshot.timeline
    const at = indexIn(tl, 'rebind:' + rig.participants[0].id + ':' + expected.from + '>' + expected.to)
    assert.ok(at > indexIn(tl, 'journal:published') && at < indexIn(tl, 'journal:done'), 'rebind between published and done')
  })
  happy('ordering', 'the staging journal before any stage, every stage and publish inside the quiesce, between staging and published; the source log at every journal write; the store is only staged, read, leased and stat-ed (I1, I2)', ({ rig, snapshot }) => {
    const tl = snapshot.timeline
    const succ = snapshot.journal.successor.sessionId
    const inside = (entry, from, to) => { const i = indexIn(tl, entry); assert.ok(i > indexIn(tl, from) && i < indexIn(tl, to), entry + ' between ' + from + ' and ' + to) }
    for (const entry of ['store:stage:' + snapshot.journal.archives[0].sessionId, 'store:stage:' + succ, 'manager:publish:' + succ]) inside(entry, 'journal:staging', 'journal:published')
    assert.ok(indexIn(tl, 'manager:quiesce') < indexIn(tl, 'journal:staging'), 'staging before the quiesce')
    for (const w of snapshot.writes) assert.equal(w.source, true, 'source log at ' + w.state)
    assert.deepEqual(snapshot.storeOps.filter((op) => !STORE_OPS.includes(op)), [], 'store operations beyond stage / flush / readCold / lease / stat')
  })
  happy('end state', 'done keeps everything: the store holds the source (byte-identical, not retired), the archive, the successor and the unrelated session; a second notice of the same boundary starts no generation', async ({ rig, before, snapshot }) => {
    assert.deepEqual(snapshot.ids, [rig.source, snapshot.journal.archives[0].sessionId, snapshot.journal.successor.sessionId, B6.unrelated].sort())
    assert.deepEqual(snapshot.digest, before.digest, 'the source log changed')
    assert.deepEqual(snapshot.generationsAfter, [1])
    await assertNothingDeleted(rig, before.kept)
  })

  caseTest('HT-ROT-ST-03', 'the happy path', 'one observed boundary rotates to done: ' + CHECKS.map(([row]) => row).join(', '), async () => {
    const run = await HAPPY()
    const failed = []
    for (const [row, title, check] of CHECKS) await Promise.resolve().then(() => check(run)).catch((e) => failed.push(row + ' (' + title + '): ' + e.message.split('\n')[0]))
    assert.deepEqual(failed, [], failed.join('; '))
  })

  // ============================================================== review round 8: an attempt is atomic until the switch (ST)
  const STORM = 10
  /** [row, prefix of the log, setup(rig, proc) making every attempt defer, undo, sessions and journals the storm leaves]. */
  const STORMS = [
    ['a blocker before the fence', undefined, (rig) => { rig.participants[1].codes = ['rebind-card-open'] }, (rig) => { rig.participants[1].codes = [] }, 0],
    ['the manager refuses the quiesce (busy)', undefined, (rig, proc) => { proc.manager.refuse = REQ.reason.busy }, (rig, proc) => { proc.manager.refuse = undefined }, 0],
    ['the source lease is refused', undefined, (rig) => { rig.store.fail.lease = (id) => (id === rig.source ? hostError() : undefined) }, (rig) => { delete rig.store.fail.lease }, 0],
    // One event per quiesce: the frozen head never is the planned one, or the log ends inside a turn (busy at the plan).
    ['the log grows during every quiesce (R8 P1)', () => LOG().afterLastBoundary, (rig, proc) => {
      proc.rest = LOG().events.slice(LOG().afterLastBoundary.length)
      proc.manager.hooks.quiesce = async () => { if (proc.rest.length > 0) await rig.store.append(rig.source, [proc.rest.shift()]) }
    }, async (rig, proc) => { delete proc.manager.hooks.quiesce; await rig.store.append(rig.source, proc.rest.splice(0)) }, 0],
    // Clear at the archive's (re)stage, raised at the successor's: every attempt reaches the switch's check and defers there.
    ['a blocker appears right before every switch', undefined, (rig) => { rig.store.fail.stage = (header) => { rig.participants[0].codes = header.id.startsWith('session-fishball-history-') ? [] : ['rebind-notice-pending'] } },
      (rig) => { delete rig.store.fail.stage; rig.participants[0].codes = [] }, 1],
  ]
  for (const [row, prefix, setup, undo, journals] of STORMS) {
    caseTest('HT-ROT-ST-20', row, 'a deferral storm (' + STORM + ' notices): ' + row + ' → ' + (journals ? 'one recorded attempt, its archive and successor created once' : 'no journal and no session') + '; one LOG.starved line; once it clears, done in at most one generation with one archive and one successor', async () => {
      const rig = await rigOf(prefix ? { events: prefix() } : {})
      const proc = await rig.start({}, setup)
      for (let i = 1; i < STORM; i++) { await rig.quiet(); proc.rotation.notice(LOG().trigger) }
      await rig.quiet()
      assert.equal((await rig.generations()).length, journals, 'recorded attempts')
      assert.equal(created(rig).length, journals * 2, 'sessions created: ' + created(rig))
      if (journals) assert.deepEqual([(await rig.latest()).state, (await rig.latest()).failure], [REQ.abandoned, undefined])
      assert.equal(proc.log.count((await formats()).starved), 1, 'LOG.starved after ' + STORM + ' skipped attempts')
      await undo(rig, proc)
      proc.rotation.notice(LOG().trigger)
      await rig.until([REQ.done])
      const done = await rig.latest()
      assert.deepEqual(await rig.generations(), [1])
      assert.deepEqual(created(rig), [done.archives[0].sessionId, done.successor.sessionId].sort())
      // R8 P3: the trigger is the boundary the recorded plan archived.
      const oracle = await planOracle(await rig.store.readCold(rig.source).then((events) => events.slice(0, done.frozen.head + 1)), rig.source)
      assert.deepEqual([done.trigger.compactionId, done.plannedDigest], [oracle.cov.boundary.compactionId, oracle.plannedDigest])
      await proc.rotation.close()
    })
  }

  caseTest('HT-ROT-ST-21', 'a new compaction between plan and fence', 'the source gains a later completed compaction while the manager is quiesced: the attempt defers with nothing durable; the next one plans and records the new boundary as its trigger (R8 P3), done with one archive', async () => {
    const rig = await rigOf({ events: LOG().beforeLastCompaction })
    const rest = LOG().events.slice(LOG().beforeLastCompaction.length)
    let grown = false
    const proc = await rig.start({}, (r, p) => { p.manager.hooks.quiesce = async () => { if (!grown) { grown = true; await rig.store.append(rig.source, rest) } } })
    await rig.quiet()
    assert.deepEqual([grown, await rig.generations(), created(rig)], [true, [], []], 'the deferred attempt left something')
    proc.rotation.notice(LOG().trigger)
    await rig.until([REQ.done])
    const done = await rig.latest()
    const full = await planOracle(LOG().events, rig.source)
    assert.deepEqual([done.trigger, done.plannedDigest, done.frozen.head], [{ compactionId: LOG().trigger.compactionId, endSeq: LOG().trigger.endSeq }, full.plannedDigest, LOG().events.at(-1).seq])
    assert.deepEqual(rig.journalWrites.map((w) => w.state), REQ.success, 'a journal write before the deferral')
    assert.deepEqual(created(rig), [done.archives[0].sessionId, done.successor.sessionId].sort())
    await proc.rotation.close()
  })

  caseTest('HT-ROT-ST-22', 'retry backoff', 'after a deferred attempt no attempt starts within backoffMs (notices and settled model attempts only re-arm); the first settled attempt after it retries without a new compaction', async () => {
    const backoffMs = 3600000
    const rig = await rigOf()
    const proc = await rig.start({ backoffMs }, (r) => { r.participants[1].codes = ['rebind-card-open'] })
    await rig.quiet()
    const attempts = () => rig.participants[1].blockerCalls.length
    const first = attempts()
    assert.ok(first > 0, 'the first attempt asked the blockers')
    rig.participants[1].codes = []
    for (let i = 0; i < 3; i++) { proc.rotation.notice(LOG().trigger); proc.rotation.observe(proc.manager.live(), EV().message); await rig.quiet() }
    assert.equal(attempts(), first, 'an attempt inside the backoff')
    assert.deepEqual(await rig.generations(), [])
    rig.clock += backoffMs
    proc.rotation.observe(proc.manager.live(), EV().attempt)
    await rig.until([REQ.done])
    await proc.rotation.close()
  })

  // ============================================================== failure policy (DT)
  for (const [row, setup, maybeOptions, maybeExpected] of FAILURES) {
    const [options, expected] = maybeExpected === undefined ? [{}, maybeOptions] : [maybeOptions, maybeExpected]
    caseTest('HT-ROT-DT-03', row, row + ' → ' + (expected.state ?? 'no journal') + (expected.failure?.code ? ' (' + expected.failure.code + ')' : '') + '; nothing is deleted', async () => {
      const rig = await rigOf()
      const before = await rig.sourceDigest()
      const kept = await rig.kept()
      const formatsNow = await formats()
      const bootOptions = { ...options, query: options.query === 'disabled' ? { error: await searchDisabledError() } : options.query }
      const proc = await rig.start(bootOptions, setup)
      proc.formats = formatsNow
      if (expected.quiet) await rig.quiet()
      else await rig.until([expected.state, ...SETTLED])
      const journal = await rig.latest()
      assert.equal(journal?.state, expected.state)
      if (expected.state === undefined) assert.deepEqual(created(rig), [], 'a deferral before the commit created a session')
      if (expected.failure === undefined) assert.equal(journal?.failure, undefined, 'no failure recorded')
      else if (expected.failure !== ANY) assert.deepEqual(journal.failure, expected.failure)
      const pointer = await rig.pointer()
      const succ = journal?.successor?.sessionId
      if (expected.pointer === 'source') assert.deepEqual(pointer, { sessionId: rig.source }, 'pointer still on the source (generation 0)')
      else assert.equal(pointer.sessionId, succ)
      if (journal) {
        assert.equal(rig.store.has(succ), expected.successor, 'successor stored')
        assert.equal(journal.archives.some((a) => rig.store.has(a.sessionId)), expected.archives, 'archives stored')
        // §2.0: every stored history session is one this journal recorded before creating it.
        assert.deepEqual(created(rig).filter((id) => id !== succ && !journal.archives.some((a) => a.sessionId === id)), [], 'an unrecorded session')
      }
      // I1: nothing deleted, the source byte-identical, no store operation beyond the four.
      await assertNothingDeleted(rig, kept)
      assert.deepEqual(await rig.sourceDigest(), before, 'the source log changed')
      assert.deepEqual([...new Set(rig.store.calls.map(([op]) => op))].filter((op) => !STORE_OPS.includes(op)), [], 'store operations beyond stage / flush / readCold / lease / stat')
      const changes = rig.participants.flatMap((p) => p.changes)
      if (expected.changes === 'none') assert.deepEqual(changes, [], 'participants touched')
      assert.deepEqual(changes.filter((c) => c.to === rig.source), [], 'a participant was rebound back to the source (R1)')
      if (expected.deferred) assert.ok(proc.log.entries.some((e) => e.args.includes(proc.formats.deferred) && e.args.some((a) => String(a).includes(expected.deferred))), 'deferral logged (LOG.deferred) with its reason')
      if (expected.searchDisabled) assert.equal(proc.log.count((await formats()).searchDisabled), 1, 'search-disabled logged')
      // What the next notice of the same boundary does.
      expected.undo?.(rig, proc)
      const generations = await rig.generations()
      proc.rotation.notice(LOG().trigger)
      if (expected.retry === REQ.done) {
        await rig.until(SETTLED)
        const done = await rig.latest()
        assert.equal(done.state, REQ.done)
        assert.deepEqual(await rig.generations(), generations.length ? generations : [1], 'the same generation finished')
        if (journal) assert.deepEqual([done.archives, done.successor.sessionId], [journal.archives, journal.successor.sessionId], 'ids reused')
        assert.deepEqual(created(rig), [done.archives[0].sessionId, done.successor.sessionId].sort(), 'one archive and one successor in all')
        assert.equal(rig.store.has(rig.source), true, 'the source log is gone')
        assert.deepEqual(rig.participants.flatMap((p) => p.changes).filter((c) => c.to === rig.source), [], 'a participant was rebound back to the source (R1)')
        await assertNothingDeleted(rig, kept)
      } else {
        await rig.quiet()
        if (expected.retry === 'none') assert.deepEqual(await rig.generations(), generations, 'no new generation for the same boundary')
        if (expected.retry === 'none') assert.deepEqual(await rig.latest(), journal)
      }
      if (expected.searchDisabled) assert.equal(proc.log.count((await formats()).searchDisabled), 1, 'search-disabled logged once')
      await proc.rotation.close()
    })
  }

  // ============================================================== review round 9 P1 R1: where a job holds the process lock (DT)
  for (const [row, arm, free] of PARKS) {
    const what = free
      ? 'does not hold the process lock: an exclusive() from another async chain takes it at once (well under the ~2 s lock timeout); released, the job still reaches done'
      : 'holds the process lock: an exclusive() from another async chain does not run while it is parked; released, the job reaches done'
    caseTest('HT-ROT-DT-04', row, 'R1: a job parked ' + row + ' ' + what, async () => {
      const rig = await rigOf()
      const park = parking()
      const ctl = { allow: false }
      // The real lock (dsh-atomic-write withFileLock); the faults port parks where ctl.fault matches, once.
      const proc = await rig.start({ enabled: () => ctl.allow, faults: async (arg) => { if (ctl.fault?.(arg)) { ctl.fault = undefined; await park.park() } } })
      try {
        await rig.quiet()
        arm(rig, proc, park, ctl)
        ctl.allow = true
        proc.rotation.notice(LOG().trigger)
        assert.notEqual(await bounded(park.reached, R9.settleMs), HUNG, 'harness: the job never parked ' + row)
        let ran = false
        const other = proc.fence.exclusive(async () => { ran = true; return R9.value })
        const got = await bounded(other, free ? R9.freeMs : R9.heldMs)
        if (free) assert.deepEqual(got, { value: R9.value }, 'exclusive() from another chain while the job is parked: ' + (got === HUNG ? 'still waiting after ' + R9.freeMs + ' ms' : got.error?.message))
        else assert.equal(ran, false, 'exclusive() from another chain ran while the commit was in progress')
        park.open()
        await other.catch(() => {})
        await rig.until([REQ.done, REQ.abandoned], 'settled', R9.settleMs)
        assert.equal((await rig.latest()).state, REQ.done, 'the parked job did not reach done')
      } finally {
        park.open()
        await proc.rotation.close()
      }
    })
  }

  // ============================================================== review round 9 P1 R3: settle meets a busy lock (ST)
  caseTest('HT-ROT-ST-23', 'the settle step meets a busy process lock', 'R3: jobs whose settle step cannot take the process lock (refused, as withFileLock after its timeout) end quietly as deferrals: nothing journaled, staged or rebound, no job failure and no stop logged; once the lock is free the next notice runs a job to done', async () => {
    const rig = await rigOf()
    const lock = refusingLock(() => false)
    const ctl = { allow: false }
    const proc = await rig.start({ lock: lock.run, enabled: () => ctl.allow })
    try {
      await rig.quiet()
      const f = await formats()
      lock.refuses = () => true
      ctl.allow = true
      const takes = lock.takes.length
      for (let i = 0; i < 2; i++) { proc.rotation.notice(LOG().trigger); await rig.quiet() }
      assert.ok(lock.takes.length > takes, 'harness: no job asked for the process lock')
      assert.deepEqual([await rig.generations(), created(rig)], [[], []], 'a job went past the refused lock')
      assert.deepEqual(rig.participants.flatMap((p) => p.changes), [], 'a participant was rebound')
      for (const format of [f.stopped, f.jobFailed]) assert.equal(proc.log.count(format), 0, 'logged: ' + format)
      lock.refuses = () => false
      proc.rotation.notice(LOG().trigger)
      await rig.until([REQ.done, REQ.abandoned], 'settled', R9.settleMs)
      assert.equal((await rig.latest()).state, REQ.done, 'the job after the lock was freed')
      assert.equal(proc.log.count(f.stopped), 0, 'the coordinator stopped')
    } finally { await proc.rotation.close() }
  })

  // ============================================================== review round 9 P2: the commit fails at the switch (DT)
  for (const [row, at, fault, expected] of SWITCH) {
    const outcome = expected.published ? 'published → done: every reference rebound to the successor, never abandoned, the coordinator not stopped'
      : expected.stops ? 'the coordinator stops (unchanged): staging kept, chat.json the successor\'s, nothing more written in process; the next start finishes to done'
        : 'abandoned ' + (expected.failure ? 'with' : 'without') + ' a failure, chat.json the source, nothing rebound, the coordinator not stopped'
    caseTest('HT-ROT-DT-05', row, 'P2: ' + row + ' → ' + outcome, async () => {
      const rig = await rigOf()
      const f = await formats()
      const proc = await rig.boot()
      await proc.rotation.recover()
      await proc.manager.load()
      failSwitch(rig, proc, at, fault)
      await proc.rotation.resume().catch(() => {})
      await rig.quiet()
      const journal = await rig.latest()
      const succ = journal?.successor?.sessionId
      assert.ok(succ, 'harness: no staging journal (' + journal?.state + ')')
      if (at === 'after') assert.equal(rig.switched, true, 'harness: chat.json did not name the successor after the switch')
      const changes = () => rig.participants.map((p) => p.changes.map((c) => c.from + '>' + c.to))
      const states = () => rig.journalWrites.map((w) => w.state)
      try {
        if (expected.published) {
          // Finished forward in this job, or by the next one (forward only); never abandoned.
          if (journal.state === 'published') { proc.rotation.notice(LOG().trigger); await rig.until([REQ.done], 'done', R9.settleMs) }
          assert.deepEqual(states(), REQ.success, 'journal writes')
          assert.deepEqual(await rig.pointer(), { sessionId: succ, generation: journal.generation, manifest: REQ.manifestRef(journal.generation) }, 'chat.json')
          assert.deepEqual(changes(), rig.participants.map(() => [rig.source + '>' + succ]), 'every participant rebound once to the successor')
          assert.equal(proc.manager.live()?.id, succ, 'the live manager')
          assert.equal(proc.log.count(f.stopped), 0, 'the coordinator stopped')
        } else if (expected.stops) {
          assert.deepEqual([journal.state, states()], ['staging', ['staging']], 'the stopped attempt moved on in process')
          assert.equal((await rig.pointer())?.sessionId, succ, 'chat.json')
          proc.rotation.notice(LOG().trigger)
          await rig.quiet()
          assert.deepEqual(states(), ['staging'], 'the stopped coordinator wrote again')
          await proc.rotation.close()
          const next = await rig.start()
          await rig.until([REQ.done], 'done', R9.settleMs)
          assert.deepEqual(changes(), rig.participants.map(() => [rig.source + '>' + succ]), 'every participant rebound once to the successor')
          await next.rotation.close()
        } else {
          assert.equal(journal.state, expected.state)
          assert.equal(Boolean(journal.failure?.code), expected.failure, 'failure ' + JSON.stringify(journal.failure))
          assert.deepEqual(await rig.pointer(), { sessionId: rig.source }, 'chat.json')
          assert.deepEqual(changes(), rig.participants.map(() => []), 'a participant was rebound')
          assert.equal(proc.log.count(f.stopped), 0, 'the coordinator stopped')
        }
      } finally { await proc.rotation.close() }
    })
  }
}