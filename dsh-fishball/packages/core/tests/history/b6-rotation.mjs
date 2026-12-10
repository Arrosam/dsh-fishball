/**
 * HT-ROT: rotation.js createRotation(deps) → { observe, notice, recover, resume, close } (block B6;
 * ARCHITECTURE.md §2.3, §2.4, §2.6, §2.7 "Coordinator", "Failure policy"). Black box over the rig of
 * b6-fixtures.mjs: real journal store, durable files, rebind registry and fence on a temp home; fake
 * SessionStore, session port, participants and session query; the T1 unit manager log.
 *
 * Techniques: ST (trigger: observe sequences → jobs; the full happy path pending → … → cleaned with every
 * write it makes; a stale plan under the fence), EP/DT (job gating: enabled true / false / undefined, paused,
 * no coverage, closed, search disabled, a started generation continues), DT (failure policy per state:
 * roll-back of rotation-owned objects only, defer, roll-back-unless-written vs paused, forward).
 * Jobs are counted through enabled(live): a job that may start a new generation over a log with coverage
 * consults it exactly once (§2.7 "A job").
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { untilOrFail } from 'fishball-test-helpers/wait'
import {
  B6, LOG, NO_COMPACTION, REQ, Rig, changeFrozenPrefix, crashAt, hostError, historyError, modules, nth, planOracle, plain, searchDisabledError, stateIndex, between,
} from './b6-fixtures.mjs'

const rigs = []
after(() => { for (const rig of rigs) rig.dispose() })
const rigOf = async (options) => { const rig = await Rig.create(options); rigs.push(rig); return rig }
const once = (build) => { let value; return () => (value ??= build()) }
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
  const before = { digest: await rig.sourceDigest() }
  let allow = false
  const proc = await rig.start({ enabled: () => allow })
  await rig.quiet()
  assert.deepEqual(await rig.generations(), [], 'resume ran with enabled false')
  allow = true
  const live = proc.manager.live()
  proc.rotation.observe(live, EV().end)
  proc.rotation.observe(live, EV().message)
  await rig.until(['cleaned', REQ.rolledBack, REQ.paused])
  const files = await rig.files()
  const journal = await rig.latest()
  const g = journal.generation
  const snapshot = {
    journal, g, pointer: await rig.pointer(), manifest: plain(await files.readManifest(g)), seqMap: plain(await files.readSeqMap(g)),
    ids: rig.store.ids(), live: proc.manager.live()?.id, backup: await rig.backupExists(g), journalFile: await rig.exists(files.paths(g).journal),
    timeline: [...rig.timeline], writes: [...rig.journalWrites],
  }
  const successor = journal.successor?.sessionId
  snapshot.successor = successor && plain(rig.store.archives.get(successor))
  snapshot.archive = plain(rig.store.archives.get(journal.archives[0]?.sessionId))
  // A second notice of the same boundary: coverage now starts from the manifest's, so nothing new.
  proc.rotation.notice(LOG().trigger)
  await rig.quiet()
  snapshot.generationsAfter = await rig.generations()
  await proc.rotation.close()
  return { rig, before, snapshot, oracle: await planOracle(LOG().events, rig.source) }
})

/** Owned-only rule (§2.6) for any failure: unrelated kept, removals only of journal-named objects, source bytes kept. */
async function assertOwnedOnly(rig, journal, before, { sourceChanged = false } = {}) {
  assert.ok(rig.store.has(B6.unrelated), 'an unrelated session was removed')
  // From complete on, remove(old) is cleanUp's own step (§2.3), so a removal attempt of the source is allowed; also for a
  // generation paused at complete (§2.10: the guarded removal refused under the delete's lease; the source is kept).
  const reached = journal.state === REQ.paused ? journal.failure?.at : journal.state
  const removable = stateIndex(reached) >= stateIndex('complete') ? [rig.source] : []
  const owned = new Set([...journal.archives.map((a) => a.sessionId), journal.successor?.sessionId, ...removable].filter(Boolean))
  const removed = rig.store.calls.filter(([op]) => op === 'remove').map(([, id]) => id)
  assert.deepEqual(removed.filter((id) => !owned.has(id)), [], 'removed objects the journal does not name')
  assert.ok(rig.store.has(rig.source), 'the source log is gone')
  if (!sourceChanged) assert.deepEqual(await rig.sourceDigest(), before, 'the source log changed')
}

// ================================================================= failure policy rows (DT)
const SUCC = (rig) => (id) => id !== rig.source && id !== B6.unrelated
/** Harness bound for a roll back intent to be journaled (never an oracle). */
const INTENT_MS = 60000
/**
 * [row, setup(rig, proc), expected]. expected: state, failure ({code, at} | {at} any code | undefined), pointer
 * ('source' | 'successor'), successor / archives stored, backup kept, changes ('none' | 'back' | 'kept'),
 * retry ('none': the same boundary is not retried | 'cleaned': after undo(rig, proc), the next notice finishes |
 * 'rolled-back': after undo, the next notice finishes the roll back), intent (the roll back intent, §2.10 I5, is
 * journaled in the same state and kept).
 */
const FAILURES = [
  ['planned: the archive stage rejects (host error)', (rig) => { rig.store.fail.stage = nth(1, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'planned' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'none', retry: 'none' }],
  ['planned: the archive stage rejects history-id-conflict', async (rig) => { rig.store.fail.stage = nth(1, await historyError(REQ.code.idConflict)) },
    { state: REQ.rolledBack, failure: { code: REQ.code.idConflict, at: 'planned' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'none', retry: 'none' }],
  ['archived: the discovery probe finds no archive', () => {}, { query: { unindexed: { includes: () => true } } },
    { state: REQ.rolledBack, failure: { code: REQ.code.verifyFailed, at: 'archived' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'none', retry: 'none' }],
  ['archived: content search is disabled', () => {}, { query: 'disabled' },
    { state: REQ.rolledBack, failure: { code: REQ.code.searchDisabled, at: 'archived' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'none', retry: 'none', searchDisabled: true }],
  ['archive-verified: a participant blocks (defer)', (rig) => { rig.participants[1].codes = ['rebind-card-open'] },
    { state: 'archive-verified', failure: undefined, pointer: 'source', successor: false, archives: true, backup: false, changes: 'none', deferred: 'rebind-card-open', retry: 'cleaned', undo: (rig) => { rig.participants[1].codes = [] } }],
  ['archive-verified: the manager is busy (defer)', (rig, proc) => { proc.manager.refuse = REQ.reason.busy },
    { state: 'archive-verified', failure: undefined, pointer: 'source', successor: false, archives: true, backup: false, changes: 'none', deferred: REQ.reason.busy, retry: 'cleaned', undo: (rig, proc) => { proc.manager.refuse = undefined } }],
  ['archive-verified: the source lease is refused (defer)', (rig) => { rig.store.fail.lease = (id) => (id === rig.source ? hostError() : undefined) },
    { state: 'archive-verified', failure: undefined, pointer: 'source', successor: false, archives: true, backup: false, changes: 'none', deferred: REQ.reason.lease, retry: 'cleaned', undo: (rig) => { delete rig.store.fail.lease } }],
  ['fenced: not enough free space', () => {}, { durable: (real) => ({ ...real, ensureSpace: async () => { throw await historyError(REQ.code.noSpace) }, freeBytes: async () => 0 }) },
    { state: REQ.rolledBack, failure: { code: REQ.code.noSpace, at: 'fenced' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'none', retry: 'none' }],
  ['backed-up: the successor stage rejects', (rig) => { rig.store.fail.stage = nth(2, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'backed-up' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'none', retry: 'none' }],
  // §2.10: the source no longer holds its frozen content (a change inside its frozen prefix; a later append is allowed),
  // so the roll back's guard refuses: paused with the failure it was rolling back for, every copy kept.
  ['backed-up: the successor stage rejects after the old log\'s frozen prefix changed', (rig) => {
    rig.store.fail.stage = nth(2, () => { void changeFrozenPrefix(rig, rig.source); return hostError() })
  }, { state: REQ.paused, failure: { code: REQ.code.stepFailed, at: 'backed-up' }, pointer: 'source', successor: false, archives: true, backup: true, changes: 'none', retry: 'none', sourceChanged: true, paused: true }],
  ['successor-staged: publishing rejects', (rig, proc) => { proc.manager.fail.publish = nth(1, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'successor-staged' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'none', retry: 'none' }],
  ['published: reopen rejects, the successor accepted no write', (rig, proc) => { proc.manager.fail.reopen = nth(1, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'published' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'back', retry: 'none' }],
  ['published: reopen answers another session', (rig, proc) => { proc.manager.hooks.reopenAs = B6.unrelated },
    { state: REQ.rolledBack, failure: { at: 'published' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'back', retry: 'none' }],
  ['reopened: a participant rejects, no write', (rig) => { rig.participants[1].fail = nth(1, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'reopened' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'back', retry: 'none' }],
  ['reopened: a participant rejects after the successor accepted a write', (rig, proc) => {
    rig.participants[1].fail = nth(1, hostError())
    proc.manager.hooks.reopen = async () => { const id = proc.manager.pointer.sessionId; await rig.store.append(id, [LOG().events.find((e) => e.type === REQ.event.user)]) }
  }, { state: REQ.paused, failure: { code: REQ.code.stepFailed, at: 'reopened' }, pointer: 'successor', successor: true, archives: true, backup: true, changes: 'kept', retry: 'none', paused: true }],
  ['rebound: retire rejects, no write', (rig) => { rig.store.fail.retire = nth(1, hostError()) },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'rebound' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'back', retry: 'none' }],
  ['retired: the complete journal write rejects, no write', () => {}, { failJournal: nth(1, hostError(), (next) => next.state === 'complete') },
    { state: REQ.rolledBack, failure: { code: REQ.code.stepFailed, at: 'retired' }, pointer: 'source', successor: false, archives: false, backup: false, changes: 'back', retry: 'none' }],
  // §2.10: a refused fence over the successor inside the reverse body is a deferral: the intent stays (not paused) and the
  // next job retries it; once the fence is free the roll back finishes.
  ['published: reopen rejects and the rollback fence is refused (intent kept, retried)', (rig, proc) => {
    proc.manager.fail.reopen = nth(1, hostError())
    rig.store.fail.lease = (id) => (SUCC(rig)(id) ? hostError() : undefined)
  }, { state: 'published', intent: true, failure: { code: REQ.code.stepFailed, at: 'published' }, pointer: 'successor', successor: true, archives: true, backup: true, changes: 'none', retry: REQ.rolledBack, undo: (rig) => { delete rig.store.fail.lease } }],
  ['complete: removing the old log rejects (forward)', (rig) => { rig.store.fail.remove = nth(1, hostError(), (id) => id === rig.source) },
    { state: 'complete', pointer: 'successor', successor: true, archives: true, backup: true, changes: 'forward', retry: 'cleaned', undo: () => {} }],
  ['complete: the successor changed below stagedHead (cleanup refused)', (rig, proc) => {
    proc.manager.hooks.reopen = async () => { const s = rig.store.archives.get(proc.manager.pointer.sessionId); s.events[1] = { ...s.events[1], time: s.events[1].time + 1 } }
  // §2.10: a guard refusal at complete (the successor no longer holds its frozen content) pauses; nothing is retried.
  }, { state: REQ.paused, failure: { at: 'complete' }, pointer: 'successor', successor: true, archives: true, backup: true, changes: 'forward', paused: true, retry: 'none' }],
]

export function registerRotationCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, fn)

  t('HT-ROT-EP-01', 'exports', 'rotation.js exports createRotation; the coordinator has observe, notice, recover, resume, close; index.js exports createHistory; recovery.js exports recover', async () => {
    const M = await modules()
    assert.equal(typeof M.rotation.createRotation, 'function')
    assert.equal(typeof M.index.createHistory, 'function')
    assert.equal(typeof M.recovery.recover, 'function')
    const rig = await rigOf()
    const proc = await rig.boot()
    for (const name of ['observe', 'notice', 'recover', 'resume', 'close']) assert.equal(typeof proc.rotation[name], 'function', name)
  })

  // ============================================================== trigger (ST)
  const M_ = 'manager'
  const O_ = 'other'
  for (const [row, steps, jobs] of [
    ['end, then assistant/message', [[M_, 'end'], [M_, 'message']], 1],
    ['end, then assistant/attempt', [[M_, 'end'], [M_, 'attempt']], 1],
    ['end, then two settles (disarmed after the first)', [[M_, 'end'], [M_, 'message'], [M_, 'attempt']], 1],
    ['failed end (data.error), then a settle', [[M_, 'failedEnd'], [M_, 'message']], 0],
    ['end alone', [[M_, 'end']], 0],
    ['a settle alone', [[M_, 'message']], 0],
    ['end, then another session\'s settle', [[M_, 'end'], [O_, 'message']], 0],
    ['another session\'s end, then the manager\'s settle', [[O_, 'end'], [M_, 'message']], 0],
    ['end, another session\'s settle, then the manager\'s', [[M_, 'end'], [O_, 'message'], [M_, 'attempt']], 1],
    ['end, settle, end, settle (two boundaries, one after the other)', [[M_, 'end'], [M_, 'message'], [M_, 'end'], [M_, 'attempt']], 2],
  ]) {
    t('HT-ROT-ST-01', row, 'observe: ' + row + ' → ' + jobs + ' job(s)', async () => {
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
  t('HT-ROT-ST-02', 'notices during a job', 'three notices arriving while a job runs collapse into exactly one rerun (two jobs in all)', async () => {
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
    ['the latest generation is paused', {}, async (rig) => {
      const files = await rig.files()
      const { durable } = await modules()
      await durable.createDurableFiles().writeJson(files.paths(1).journal, {
        version: 1, generation: 1, state: REQ.paused, sourceSessionId: rig.source, trigger: { compactionId: 'cmp-earlier', endSeq: 1 }, archives: [],
        failure: { code: REQ.code.stepFailed, at: 'reopened' }, updatedAt: 1,
      })
    }, { generations: [1], jobs: 0, unchanged: true }],
    ['the coordinator is closed', {}, async (rig, proc) => { await proc.rotation.close() }, { generations: [], jobs: 0 }],
  ]) {
    t('HT-ROT-DT-01', row, 'job gating: ' + row + ' → generations ' + JSON.stringify(expected.generations), async () => {
      const log = expected.log?.()
      const rig = await rigOf(log ? { events: log.events, header: log.header } : {})
      const proc = await rig.start(options, setup)
      await rig.quiet()
      const journal = await rig.latest()
      const trigger = log ? { sessionId: log.header.id, compactionId: 'cmp-none', endSeq: 1 } : LOG().trigger
      for (let i = 0; i < (expected.twice ? 2 : 1); i++) { proc.rotation.notice(trigger); await rig.quiet() }
      assert.deepEqual(await rig.generations(), expected.generations)
      if (expected.unchanged) assert.deepEqual(await rig.latest(), journal)
      if (expected.jobs !== undefined) assert.equal(proc.enabledCalls.length, expected.jobs, 'jobs')
      if (expected.rowAbsent !== undefined) assert.equal(proc.log.count((await formats()).rowAbsent), expected.rowAbsent, 'rowAbsent logs')
      assert.equal(rig.store.calls.filter(([op]) => op === 'stage').length, 0, 'nothing staged')
    })
  }
  t('HT-ROT-DT-02', 'started generation, enabled false', 'a started, non-terminal generation is continued by the next job even when enabled(live) is false', async () => {
    const rig = await rigOf()
    const { crash, proc: first } = await rig.crashRun('journal:archive-verified', 'after')
    assert.equal(crash.thrown, true, 'the crash point was reached')
    await first.rotation.close()
    const proc = await rig.start({ enabled: () => false })
    proc.rotation.notice(LOG().trigger)
    await rig.until(['cleaned', REQ.rolledBack, REQ.paused])
    assert.equal((await rig.latest()).state, 'cleaned')
    assert.deepEqual(await rig.generations(), [1])
  })

  // ============================================================== the happy path (ST)
  const happy = (id, row, title, fn) => t(id, row, title, async () => fn(await HAPPY()))
  happy('HT-ROT-ST-03', 'states', 'one observed boundary runs the journal through pending → planned → archived → archive-verified → fenced → backed-up → successor-staged → published → reopened → rebound → retired → complete → cleaned, in table order', ({ snapshot }) => {
    assert.deepEqual(dedupe(snapshot.writes.map((w) => w.state)), REQ.success)
  })
  happy('HT-ROT-ST-04', 'journal', 'the cleaned journal: generation 1, the observed trigger, frozenHead = the log\'s last seq, plannedDigest = eventsDigest([boundary, turns]), one archive intent/staged/verified, the successor\'s stagedHead and digest, the backup, no failure', async ({ rig, before, snapshot, oracle }) => {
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
    assert.deepEqual({ bytes: journal.backup.bytes, sha256: journal.backup.sha256 }, before.digest)
    assert.equal(journal.failure, undefined)
    assert.equal(snapshot.journalFile, true, 'the journal is kept as a tombstone')
  })
  happy('HT-ROT-ST-05', 'pointer', 'the published pointer is {sessionId: successor, generation: 1, manifest: history/1/manifest.json}; the live manager is the successor', ({ snapshot }) => {
    assert.deepEqual(snapshot.pointer, { sessionId: snapshot.journal.successor.sessionId, generation: 1, manifest: REQ.manifestRef(1) })
    assert.equal(snapshot.live, snapshot.journal.successor.sessionId)
  })
  happy('HT-ROT-ST-06', 'archive', 'the archive: header {id, cwd: the manager\'s, createdAt: the first turn\'s time}; its events are archiveEvents(project(covered), header)', async ({ rig, snapshot, oracle }) => {
    const M = await modules()
    const id = snapshot.journal.archives[0].sessionId
    const header = { id, cwd: rig.sourceHeader.cwd, createdAt: oracle.createdAt }
    assert.deepEqual({ id: snapshot.archive.header.id, cwd: snapshot.archive.header.cwd, createdAt: snapshot.archive.header.createdAt }, header)
    assert.equal(M['session-store'].eventsDigest(snapshot.archive.events), M['session-store'].eventsDigest(M['archive-events'].archiveEvents(oracle.turns, header)))
  })
  happy('HT-ROT-ST-07', 'manifest and seqmap', 'manifest.json = {generation, previous: source, current: successor, frozenHead: H, archives [{id, digest, messages = owner messages + assistant entries}], seqMap: seqmap.json, coverage: the plan\'s coverageAfter, createdAt}; seqmap.json maps carried successor events to source events of the same type and time', async ({ rig, snapshot, oracle }) => {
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
  happy('HT-ROT-ST-08', 'successor', 'the successor: header {cwd: the source\'s, agentPreset: the source\'s, createdAt: now()}; its staged events pass verifyContext against the frozen source', async ({ rig, snapshot }) => {
    const M = await modules()
    const { header } = snapshot.successor
    assert.equal(header.cwd, rig.sourceHeader.cwd)
    assert.equal(header.agentPreset, rig.sourceHeader.agentPreset)
    assert.ok(header.createdAt >= B6.clockStart, 'createdAt comes from now()')
    const staged = snapshot.successor.events.slice(0, snapshot.journal.successor.stagedHead + 1)
    assert.deepEqual(await M.verify.verifyContext(LOG().events, { id: header.id, events: staged }, []), { ok: true })
  })
  happy('HT-ROT-ST-09', 'rebind', 'every participant gets exactly one change {from: source, to: successor, createdAt: the successor\'s stored header.createdAt, seqMap: physicalSeqMap(seqMap, origin)}, after reopened and before rebound', async ({ rig, snapshot }) => {
    const { physicalSeqMap } = (await modules())['successor-events']
    const expected = { from: rig.source, to: snapshot.journal.successor.sessionId, createdAt: snapshot.successor.header.createdAt, seqMap: plain(physicalSeqMap(snapshot.seqMap, { sessionId: rig.source })) }
    for (const p of rig.participants) assert.deepEqual(p.changes, [expected], p.id)
    const tl = snapshot.timeline
    const at = indexIn(tl, 'rebind:' + rig.participants[0].id + ':' + expected.from + '>' + expected.to)
    assert.ok(at > indexIn(tl, 'journal:reopened') && at < indexIn(tl, 'journal:rebound'), 'rebind between reopened and rebound')
  })
  happy('HT-ROT-ST-10', 'ordering', 'publish between successor-staged and published; retire(old) between rebound and retired; remove(old) and the backup only between complete and cleaned (both still there at complete)', ({ rig, snapshot }) => {
    const tl = snapshot.timeline
    const succ = snapshot.journal.successor.sessionId
    const inside = (entry, from, to) => { const i = indexIn(tl, entry); assert.ok(i > indexIn(tl, 'journal:' + from) && i < indexIn(tl, 'journal:' + to), entry + ' between ' + from + ' and ' + to) }
    inside('manager:publish:' + succ, 'successor-staged', 'published')
    inside('store:retire:' + rig.source, 'rebound', 'retired')
    inside('store:remove:' + rig.source, 'complete', 'cleaned')
    for (const w of snapshot.writes) {
      assert.equal(w.backup, between(w.state, 'backed-up', 'complete'), 'backup folder at ' + w.state)
      assert.equal(w.source, w.state !== 'cleaned', 'source log at ' + w.state)
    }
  })
  happy('HT-ROT-ST-11', 'end state', 'after cleanup the store holds the successor, the archive and the unrelated session only; the backup folder is gone; a second notice of the same boundary starts no generation', ({ snapshot }) => {
    assert.deepEqual(snapshot.ids, [snapshot.journal.archives[0].sessionId, snapshot.journal.successor.sessionId, B6.unrelated].sort())
    assert.equal(snapshot.backup, false)
    assert.deepEqual(snapshot.generationsAfter, [1])
  })

  // ============================================================== stale plan under the fence (ST)
  for (const [row, prefix, boundary, stale] of [
    ['a later completed compaction arrived (stale)', () => LOG().beforeLastCompaction, () => LOG().bounds.at(-2), true],
    ['only later turns arrived (same boundary)', () => LOG().afterLastBoundary, () => LOG().bounds.at(-1), false],
  ]) {
    t('HT-ROT-ST-12', row, 'the log grew before the fence: ' + row + (stale ? ' → archives removed, back to planned with a new plan at H, then cleaned' : ' → no re-plan, the successor and manifest are built at H'), async () => {
      const rig = await rigOf({ events: prefix() })
      const rest = LOG().events.slice(prefix().length)
      let grown = false
      const b = boundary()
      const proc = await rig.start({}, (r, p) => { p.manager.hooks.quiesce = async () => { if (!grown) { grown = true; await rig.store.append(rig.source, rest) } } })
      proc.rotation.notice({ sessionId: rig.source, compactionId: b.end.data.compactionId, endSeq: b.end.seq })
      await rig.until(['cleaned', REQ.rolledBack, REQ.paused])
      const journal = await rig.latest()
      assert.equal(journal.state, 'cleaned')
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
      assert.deepEqual(rig.store.ids(), [journal.archives[0].sessionId, journal.successor.sessionId, B6.unrelated].sort(), 'the stale plan\'s archive is removed')
      await proc.rotation.close()
    })
  }

  // ============================================================== failure policy (DT)
  for (const [row, setup, maybeOptions, maybeExpected] of FAILURES) {
    const [options, expected] = maybeExpected === undefined ? [{}, maybeOptions] : [maybeOptions, maybeExpected]
    t('HT-ROT-DT-03', row, 'failure at ' + row + ' → ' + expected.state + (expected.failure?.code ? ' (' + expected.failure.code + ')' : '') + '; only rotation-owned objects are undone', async () => {
      const rig = await rigOf()
      const before = await rig.sourceDigest()
      const formatsNow = await formats()
      const bootOptions = { ...options, query: options.query === 'disabled' ? { error: await searchDisabledError() } : options.query }
      const proc = await rig.start(bootOptions, setup)
      proc.formats = formatsNow
      if (expected.deferred) await rig.quiet()
      else if (expected.intent) { await untilOrFail(async () => (await rig.latest())?.reverse === true, INTENT_MS, 'the roll back intent'); await rig.quiet() }
      else await rig.until([expected.state, 'cleaned', REQ.rolledBack, REQ.paused])
      const journal = await rig.latest()
      assert.equal(journal.state, expected.state)
      if (expected.intent) assert.equal(journal.reverse, true, 'the roll back intent was not kept')
      if (expected.failure === undefined) assert.equal(journal.failure, undefined, 'no failure recorded')
      else if (expected.failure.code) assert.deepEqual(journal.failure, expected.failure)
      else assert.equal(journal.failure?.at, expected.failure.at)
      const pointer = await rig.pointer()
      const succ = journal.successor?.sessionId
      if (expected.pointer === 'source') assert.deepEqual(pointer, { sessionId: rig.source }, 'pointer back on the source (generation 0)')
      else assert.equal(pointer.sessionId, succ)
      assert.equal(Boolean(succ) && rig.store.has(succ), expected.successor, 'successor stored')
      // After publication §2.7 names only the successor's removal; archives and backup are then not asserted.
      if (expected.changes !== 'back') assert.equal(journal.archives.some((a) => rig.store.has(a.sessionId)), expected.archives, 'archives stored')
      if (expected.changes !== 'back') assert.equal(await rig.backupExists(journal.generation), expected.backup, 'backup kept')
      await assertOwnedOnly(rig, journal, before, { sourceChanged: expected.sourceChanged })
      const changes = rig.participants.flatMap((p) => p.changes)
      if (expected.changes === 'none') assert.deepEqual(changes, [], 'participants touched')
      if (expected.changes === 'back') {
        for (const p of rig.participants) {
          const last = p.changes.at(-1)
          if (last === undefined) continue // a participant after the failing one was never moved
          assert.deepEqual([last.from, last.to, last.createdAt], [succ, rig.source, rig.sourceHeader.createdAt], p.id + ' rebound back')
        }
        assert.equal(rig.store.retired.has(rig.source), false, 'the source is restored')
        assert.equal(proc.manager.live()?.id, rig.source)
      }
      if (expected.deferred) assert.ok(proc.log.entries.some((e) => e.args.includes(proc.formats.deferred) && e.args.some((a) => String(a).includes(expected.deferred))), 'deferral logged (LOG.deferred) with its reason')
      if (expected.paused) assert.equal(proc.log.count((await formats()).paused), 1, 'paused logged')
      if (expected.searchDisabled) assert.equal(proc.log.count((await formats()).searchDisabled), 1, 'search-disabled logged')
      if (expected.noRemove) assert.equal(rig.store.calls.some(([op, id]) => op === 'remove' && id === rig.source), false, 'old log removal attempted')
      // What the next notice of the same boundary does.
      expected.undo?.(rig, proc)
      const generations = await rig.generations()
      proc.rotation.notice(LOG().trigger)
      if (expected.retry === 'cleaned') {
        await rig.until(['cleaned', REQ.rolledBack, REQ.paused])
        const done = await rig.latest()
        assert.equal(done.state, 'cleaned')
        assert.deepEqual(await rig.generations(), generations, 'the same generation finished')
        assert.deepEqual(done.archives.map((a) => a.sessionId), journal.archives.map((a) => a.sessionId), 'archives reused')
        assert.equal(rig.store.has(rig.source), false)
        assert.equal(await rig.backupExists(done.generation), false)
      } else if (expected.retry === REQ.rolledBack) {
        await rig.until(['cleaned', REQ.rolledBack, REQ.paused])
        const done = await rig.latest()
        assert.deepEqual([done.state, done.failure], [REQ.rolledBack, expected.failure], 'the retried roll back')
        assert.deepEqual(await rig.generations(), generations, 'the same generation finished')
        assert.deepEqual(await rig.pointer(), { sessionId: rig.source })
        assert.equal(rig.store.has(succ), false, 'successor kept')
        assert.equal(done.archives.some((a) => rig.store.has(a.sessionId)), false, 'archives kept')
        assert.equal(await rig.backupExists(done.generation), false, 'backup kept')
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