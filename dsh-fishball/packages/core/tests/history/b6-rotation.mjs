/**
 * HT-ROT: rotation.js createRotation(deps) (ARCHITECTURE.md §2.3, §2.4) over the B6 rig. Techniques: ST (observe
 * sequences → jobs; the happy path with every write it makes; a stale plan under the fence), EP/DT (job gating), DT
 * (failure per state: rolled back with nothing removed before publication, deferred, or published and finished forward
 * by the next job, never rebound back). Jobs are counted through enabled(live), consulted once per job that may start.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import {
  B6, LOG, NO_COMPACTION, REQ, assertNothingDeleted, hostError, historyError, modules, nth, once, planOracle, plain, rigOf, searchDisabledError, stateIndex,
} from './b6-fixtures.mjs'

const dedupe = (states) => states.filter((s, i) => s !== states[i - 1])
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
const SETTLED = Object.freeze([REQ.done, REQ.rolledBack])
/** SessionStore's operations (I1, I2: the source is never retired, nothing removed). */
const STORE_OPS = Object.freeze(['lease', 'readCold', 'release', 'stage', 'stat'])

// ================================================================= failure policy rows (DT)
/** expected.failure: the journal's failure is not asserted. */
const ANY = Symbol('any failure')
/**
 * [row, setup(rig, proc), expected]. expected: state, failure ({code, at} | {at} any code | undefined | 'any': not
 * asserted), pointer ('source' | 'successor'), successor / archives stored, changes ('none': no participant touched;
 * never a rebind back to the source, R1), retry ('none': the same boundary is not retried | 'done': after undo(rig, proc), the next notice finishes the
 * same generation), quiet (the job stops without settling: wait for the fakes only). Whatever the row, nothing is deleted
 * (I1): every session stays stored, the source byte-identical.
 */
const FAILURES = [
  ['planned: the archive stage rejects (host error)', (rig) => { rig.store.fail.stage = nth(1, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'planned' }, pointer: 'source', successor: false, archives: false, changes: 'none', retry: 'none' }],
  ['planned: the archive stage rejects history-id-conflict', async (rig) => { rig.store.fail.stage = nth(1, await historyError(REQ.code.idConflict)) },
    { state: REQ.rolledBack, failure: { code: REQ.code.idConflict, at: 'planned' }, pointer: 'source', successor: false, archives: false, changes: 'none', retry: 'none' }],
  ['archived: the discovery probe finds no archive', () => {}, { query: { unindexed: { includes: () => true } } },
    { state: REQ.rolledBack, failure: { code: REQ.code.verifyFailed, at: 'archived' }, pointer: 'source', successor: false, archives: true, changes: 'none', retry: 'none' }],
  ['archived: content search is disabled', () => {}, { query: 'disabled' },
    { state: REQ.rolledBack, failure: { code: REQ.code.searchDisabled, at: 'archived' }, pointer: 'source', successor: false, archives: true, changes: 'none', retry: 'none', searchDisabled: true }],
  ['archive-verified: a participant blocks (defer)', (rig) => { rig.participants[1].codes = ['rebind-card-open'] },
    { state: 'archive-verified', failure: undefined, pointer: 'source', successor: false, archives: true, changes: 'none', deferred: 'rebind-card-open', quiet: true, retry: 'done', undo: (rig) => { rig.participants[1].codes = [] } }],
  ['archive-verified: the manager is busy (defer)', (rig, proc) => { proc.manager.refuse = REQ.reason.busy },
    { state: 'archive-verified', failure: undefined, pointer: 'source', successor: false, archives: true, changes: 'none', deferred: REQ.reason.busy, quiet: true, retry: 'done', undo: (rig, proc) => { proc.manager.refuse = undefined } }],
  ['archive-verified: the source lease is refused (defer)', (rig) => { rig.store.fail.lease = (id) => (id === rig.source ? hostError() : undefined) },
    { state: 'archive-verified', failure: undefined, pointer: 'source', successor: false, archives: true, changes: 'none', deferred: REQ.reason.lease, quiet: true, retry: 'done', undo: (rig) => { delete rig.store.fail.lease } }],
  ['fenced: the successor stage rejects', (rig) => { rig.store.fail.stage = nth(2, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'fenced' }, pointer: 'source', successor: false, archives: true, changes: 'none', retry: 'none' }],
  ['successor-staged: publishing rejects', (rig, proc) => { proc.manager.fail.publish = nth(1, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'successor-staged' }, pointer: 'source', successor: true, archives: true, changes: 'none', retry: 'none' }],
  // After publication (R1): finish fails → the generation stays published, the pointer on the successor; the next job finishes forward.
  ['published: reopen rejects', (rig, proc) => { proc.manager.fail.reopen = nth(1, hostError()) },
    { state: 'published', failure: ANY, pointer: 'successor', successor: true, archives: true, quiet: true, retry: 'done' }],
  ['published: reopen answers another session', (rig, proc) => { proc.manager.hooks.reopenAs = B6.unrelated },
    { state: 'published', failure: ANY, pointer: 'successor', successor: true, archives: true, quiet: true, retry: 'done', undo: (rig, proc) => { delete proc.manager.hooks.reopenAs } }],
  ['published: a participant rejects', (rig) => { rig.participants[1].fail = nth(1, hostError()) },
    { state: 'published', failure: ANY, pointer: 'successor', successor: true, archives: true, quiet: true, retry: 'done' }],
]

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
  caseTest('HT-ROT-DT-02', 'started generation, enabled false', 'a started, non-terminal generation is continued by the next job even when enabled(live) is false', async () => {
    const rig = await rigOf()
    const { crash, proc: first } = await rig.crashRun('journal:archive-verified', 'after')
    assert.equal(crash.thrown, true, 'the crash point was reached')
    await first.rotation.close()
    const proc = await rig.start({ enabled: () => false })
    proc.rotation.notice(LOG().trigger)
    await rig.until(SETTLED)
    assert.equal((await rig.latest()).state, REQ.done)
    assert.deepEqual(await rig.generations(), [1])
  })

  // ============================================================== the happy path (ST)
  /** One happy-path run judged by every [row, what, check]; every failed check is reported. */
  const CHECKS = []
  const happy = (row, title, fn) => CHECKS.push([row, title, fn])
  happy('states', 'one observed boundary runs the journal through pending → planned → archived → archive-verified → fenced → successor-staged → published → done, in table order', ({ snapshot }) => {
    assert.deepEqual(dedupe(snapshot.writes.map((w) => w.state)), REQ.success)
  })
  happy('journal', 'the done journal: generation 1, the observed trigger, frozenHead = the log\'s last seq, plannedDigest = eventsDigest([boundary, turns]), one archive intent/staged/verified, the successor\'s stagedHead and digest, frozen.bytes / sha256 = the source log file at the fence, no failure', async ({ rig, before, snapshot, oracle }) => {
    const { journal } = snapshot
    const { eventsDigest } = (await modules())['session-store']
    assert.equal(journal.generation, 1)
    assert.equal(journal.sourceSessionId, rig.source)
    assert.deepEqual(journal.trigger, { compactionId: LOG().trigger.compactionId, endSeq: LOG().trigger.endSeq })
    assert.equal(journal.frozenHead, LOG().events.at(-1).seq)
    assert.equal(journal.plannedDigest, oracle.plannedDigest)
    assert.equal(journal.archives.length, 1)
    assert.deepEqual({ ...journal.archives[0], digest: undefined, sessionId: undefined }, { intent: true, staged: true, verified: true, digest: undefined, sessionId: undefined })
    assert.equal(journal.archives[0].digest, eventsDigest(snapshot.archive.events))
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
  happy('ordering', 'publish between successor-staged and published; the source log at every journal write; the store is only staged, read, leased and stat-ed (I1, I2)', ({ rig, snapshot }) => {
    const tl = snapshot.timeline
    const succ = snapshot.journal.successor.sessionId
    const inside = (entry, from, to) => { const i = indexIn(tl, entry); assert.ok(i > indexIn(tl, 'journal:' + from) && i < indexIn(tl, 'journal:' + to), entry + ' between ' + from + ' and ' + to) }
    inside('manager:publish:' + succ, 'successor-staged', 'published')
    for (const w of snapshot.writes) assert.equal(w.source, true, 'source log at ' + w.state)
    assert.deepEqual(snapshot.storeOps.filter((op) => !STORE_OPS.includes(op)), [], 'store operations beyond stage / readCold / lease / stat')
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

  // ============================================================== stale plan under the fence (ST)
  for (const [row, prefix, boundary, stale] of [
    ['a later completed compaction arrived (stale)', () => LOG().beforeLastCompaction, () => LOG().bounds.at(-2), true],
    ['only later turns arrived (same boundary)', () => LOG().afterLastBoundary, () => LOG().bounds.at(-1), false],
  ]) {
    caseTest('HT-ROT-ST-12', row, 'the log grew before the fence: ' + row + (stale ? ' → back to planned with a new plan at H (the stale plan\'s archive kept, unreferenced), then done' : ' → no re-plan, the successor and manifest are built at H'), async () => {
      const rig = await rigOf({ events: prefix() })
      const rest = LOG().events.slice(prefix().length)
      let grown = false
      const b = boundary()
      const proc = await rig.start({}, (r, p) => { p.manager.hooks.quiesce = async () => { if (!grown) { grown = true; await rig.store.append(rig.source, rest) } } })
      proc.rotation.notice({ sessionId: rig.source, compactionId: b.end.data.compactionId, endSeq: b.end.seq })
      await rig.until(SETTLED)
      const journal = await rig.latest()
      assert.equal(journal.state, REQ.done)
      const states = dedupe(rig.journalWrites.map((w) => w.state))
      const replanned = states.indexOf('planned', states.indexOf('archive-verified')) > 0
      assert.equal(replanned, stale, 'went back to planned: ' + states.join(' → '))
      const H = LOG().events.at(-1).seq
      const manifest = plain(await (await rig.files()).readManifest(journal.generation))
      assert.equal(manifest.frozenHead, H)
      const full = await planOracle(LOG().events, rig.source)
      const early = await planOracle(prefix(), rig.source)
      assert.deepEqual(manifest.coverage, plain((stale ? full : early).cov.after))
      assert.equal(journal.frozenHead, stale ? H : prefix().at(-1).seq)
      assert.equal(journal.plannedDigest, (stale ? full : early).plannedDigest)
      const staged = rig.store.calls.filter(([op]) => op === 'stage').map(([, id]) => id).filter((id) => id !== journal.successor.sessionId)
      assert.equal(new Set(staged).size, stale ? 2 : 1, 'archives staged')
      // I1: the stale plan's archive stays as an unreferenced orphan.
      assert.deepEqual(rig.store.ids(), [...new Set([rig.source, ...staged, journal.successor.sessionId, B6.unrelated])].sort(), 'a staged session was removed')
      await proc.rotation.close()
    })
  }

  // ============================================================== a blocker inside the fenced span (ST, review round 7 P1)
  caseTest('HT-ROT-ST-13', 'a blocker after the fence on five jobs', 'a blocker appearing after the fence defers back to archive-verified in the same generation on each of five jobs: one archive and one successor in all, both reused once it clears, then done', async () => {
    const rig = await rigOf()
    let block = true
    const created = () => rig.store.ids().filter((id) => id !== rig.source && id !== B6.unrelated)
    const proc = await rig.start({ faults: ({ point, phase }) => { if (block && point === 'journal:fenced' && phase === 'after') rig.participants[0].codes = ['rebind-notice-pending'] } })
    for (let job = 1; job <= 5; job++) {
      if (job > 1) proc.rotation.notice(LOG().trigger)
      await rig.quiet()
      rig.participants[0].codes = []
      const journal = await rig.latest()
      assert.deepEqual([journal.generation, journal.state, journal.failure], [1, 'archive-verified', undefined], 'job ' + job)
      assert.equal(created().length, 2, 'job ' + job + ': one archive and one successor, not ' + created())
    }
    block = false
    proc.rotation.notice(LOG().trigger)
    await rig.until(SETTLED)
    const done = await rig.latest()
    assert.deepEqual([done.generation, done.state], [1, REQ.done])
    assert.deepEqual(created(), [done.archives[0].sessionId, done.successor.sessionId].sort())
    await proc.rotation.close()
  })

  // ============================================================== the pointer moved back by hand (ST, review round 7 P3)
  caseTest('HT-ROT-ST-14', 'done, the source moved back by hand', 'after done, chat.json moved back to the generation-0 source by hand: its next jobs archive nothing again (every published manifest\'s coverage counts), no new generation', async () => {
    const rig = await rigOf()
    const first = await rig.start()
    await rig.until(SETTLED)
    await first.rotation.close()
    await rig.writePointer({ sessionId: rig.source })
    const ids = rig.store.ids()
    const proc = await rig.start()
    proc.rotation.notice(LOG().trigger)
    await rig.quiet()
    assert.deepEqual(await rig.generations(), [1])
    assert.deepEqual(rig.store.ids(), ids, 'archived again')
    await proc.rotation.close()
  })

  // ============================================================== failure policy (DT)
  for (const [row, setup, maybeOptions, maybeExpected] of FAILURES) {
    const [options, expected] = maybeExpected === undefined ? [{}, maybeOptions] : [maybeOptions, maybeExpected]
    caseTest('HT-ROT-DT-03', row, 'failure at ' + row + ' → ' + expected.state + (expected.failure?.code ? ' (' + expected.failure.code + ')' : '') + '; nothing is deleted', async () => {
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
      assert.equal(journal.state, expected.state)
      if (expected.failure === undefined) assert.equal(journal.failure, undefined, 'no failure recorded')
      else if (expected.failure === ANY) { /* not asserted */ } else if (expected.failure.code) assert.deepEqual(journal.failure, expected.failure)
      else if (expected.failure.at) assert.equal(journal.failure?.at, expected.failure.at)
      const pointer = await rig.pointer()
      const succ = journal.successor?.sessionId
      if (expected.pointer === 'source') assert.deepEqual(pointer, { sessionId: rig.source }, 'pointer back on the source (generation 0)')
      else assert.equal(pointer.sessionId, succ)
      assert.equal(Boolean(succ) && rig.store.has(succ), expected.successor, 'successor stored')
      assert.equal(journal.archives.some((a) => rig.store.has(a.sessionId)), expected.archives, 'archives stored')
      // I1: nothing deleted, the source byte-identical, no store operation beyond the four.
      await assertNothingDeleted(rig, kept)
      assert.deepEqual(await rig.sourceDigest(), before, 'the source log changed')
      for (const a of journal.archives.filter((x) => x.staged)) assert.ok(rig.store.has(a.sessionId), 'staged archive ' + a.sessionId + ' deleted')
      assert.deepEqual([...new Set(rig.store.calls.map(([op]) => op))].filter((op) => !STORE_OPS.includes(op)), [], 'store operations beyond stage / readCold / lease / stat')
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
        assert.deepEqual(await rig.generations(), generations, 'the same generation finished')
        assert.deepEqual(done.archives.map((a) => a.sessionId), journal.archives.map((a) => a.sessionId), 'archives reused')
        assert.equal(rig.store.has(rig.source), true, 'the source log is gone')
        assert.deepEqual(rig.participants.flatMap((p) => p.changes).filter((c) => c.to === rig.source), [], 'a participant was rebound back to the source (R1)')
        await assertNothingDeleted(rig, kept)
      } else {
        await rig.quiet()
        if (expected.retry === 'none') assert.deepEqual(await rig.generations(), generations, 'no new generation for the same boundary')
        if (expected.retry === 'none') assert.deepEqual((await rig.latest()).state, journal.state)
      }
      if (expected.searchDisabled) assert.equal(proc.log.count((await formats()).searchDisabled), 1, 'search-disabled logged once')
      await proc.rotation.close()
    })
  }
}

export { stateIndex }
