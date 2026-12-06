/**
 * HT-REC and HT-CRASH: startup recovery (recovery.js recover({ files, store, durable }) and the coordinator's
 * recover(), then resume()) and the test-only faults port (block B6; ARCHITECTURE.md §2.5, §2.6, §2.7
 * "Faults", "Recovery", §5.3). Black box over the rig of b6-fixtures.mjs.
 *
 * - HT-REC-DT-01: every row of the §2.7 recovery table, through both entry points. Each state is reached by a
 *   real run cut at the fault point after that state's journal write (or a completed / failed run), then the
 *   pointer or the old log is changed where the row says so.
 * - HT-CRASH-<point>-<phase>: for every durable write of a successful rotation (the points §2.7 lists), every
 *   occurrence is cut before and after: the crash propagates out of resume() unchanged, no failure policy runs,
 *   the coordinator closes; a fresh process then recovers per the table, and resume() plus the next boundary
 *   end with exactly one cleaned generation, one resumable pointer, no orphan or duplicate archive or successor,
 *   and a backup that existed from backed-up until complete.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import fsp from 'node:fs/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { B6, LOG, REQ, Rig, between, changeFrozenPrefix, hostError, modules, nth, plain, rejectsHistory, stateIndex } from './b6-fixtures.mjs'

const rigs = []
after(() => { for (const rig of rigs) rig.dispose() })
const rigOf = async (options) => { const rig = await Rig.create(options); rigs.push(rig); return rig }
const SETTLED = Object.freeze(['cleaned', REQ.rolledBack, REQ.paused])
const CONTINUE_MS = 20000

/** The durable writes of §2.7 "Faults", in step order; ids are placeholders resolved per run. */
const POINTS = Object.freeze([
  'journal:pending', 'journal:planned', 'stage:<archive>', 'journal:archived', 'journal:archive-verified', 'journal:fenced', 'backup',
  'journal:backed-up', 'stage:<successor>', 'seqmap', 'manifest', 'journal:successor-staged', 'pointer', 'journal:published',
  'journal:reopened', 'rebind', 'journal:rebound', 'retire', 'journal:retired', 'journal:complete', 'remove:<source>', 'backup-removed', 'journal:cleaned',
])

/** One successful run with a recording faults port: its points (normalized) and the ids to normalize with. */
let recorded
const recording = () => (recorded ??= (async () => {
  const rig = await rigOf()
  const proc = await rig.start()
  await rig.until(SETTLED)
  const journal = await rig.latest()
  const ids = { '<archive>': journal.archives[0]?.sessionId, '<successor>': journal.successor?.sessionId, '<source>': rig.source }
  const normalize = (point) => Object.entries(ids).reduce((p, [name, id]) => (id ? p.split(id).join(name) : p), String(point))
  await proc.rotation.close()
  return { state: journal.state, normalize, points: proc.faultLog.map((f) => ({ point: normalize(f.point), phase: f.phase })) }
})())

/** §2.7 recovery table: the class of (latest journal state, which id the pointer names). */
function classOf(journal, pointer) {
  if (journal === undefined) return 'nothing'
  const owner = pointer === undefined ? 'none' : pointer.sessionId === journal.sourceSessionId ? 'source' : pointer.sessionId === journal.successor?.sessionId ? 'successor' : 'other'
  const s = journal.state
  if (REQ.recovery.nothing.includes(s)) return 'nothing'
  if (owner === 'source' && REQ.recovery.keep.includes(s)) return 'keep'
  if (owner === 'source' && REQ.recovery.dropUnverified.includes(s)) return 'dropUnverified'
  if (owner === 'source' && (REQ.recovery.rollBack.includes(s) || s === 'published')) return 'rollBack'
  if (owner === 'successor' && s === 'successor-staged') return 'published'
  if (owner === 'successor' && REQ.recovery.forward.includes(s)) return 'forward'
  // T9 §2.8: past published with the pointer back on the source = a post-publication rollback cut before its journal write.
  if (owner === 'source' && REQ.recovery.forward.includes(s)) return 'rollbackInterrupted'
  return 'failClosed'
}

/** What a process start sees, to compare after recovery. */
async function stateOf(rig) {
  return { journal: await rig.latest(), pointer: await rig.pointer(), ids: rig.store.ids(), digest: await rig.sourceDigest().catch(() => undefined) }
}

/** §2.10 I2: the codes a guard refusal pauses with. */
const PAUSE_CODES = Object.freeze(['history-pointer-unknown', 'history-corrupt', 'history-not-owned', 'history-late-write'])
/** The per-class assertions right after recovery (§2.7 table; §2.10 for pausedKept). */
async function assertRecovered(rig, cls, before) {
  const now = await stateOf(rig)
  const j = now.journal
  const stored = (id) => rig.store.has(id)
  switch (cls) {
    case 'nothing': case 'keep':
      assert.deepEqual(now, before, 'recovery changed something')
      break
    case 'dropUnverified':
      assert.equal(j.state, 'planned')
      for (const a of j.archives) {
        const was = before.journal.archives.find((b) => b.sessionId === a.sessionId)
        if (was?.verified) assert.ok(stored(a.sessionId), 'a verified archive was removed')
        else assert.deepEqual([stored(a.sessionId), a.staged], [false, undefined], 'unverified archive ' + a.sessionId)
      }
      assert.deepEqual(now.pointer, before.pointer)
      break
    case 'rollBack':
      assert.equal(j.state, REQ.rolledBack)
      assert.equal(j.failure, undefined, 'a crash rollback records no failure')
      if (j.successor) assert.equal(stored(j.successor.sessionId), false, 'successor kept')
      for (const a of j.archives) assert.equal(stored(a.sessionId), false, 'archive kept ' + a.sessionId)
      assert.equal(await rig.backupExists(j.generation), false, 'backup kept')
      assert.deepEqual(now.pointer, { sessionId: rig.source })
      assert.ok(stored(rig.source) && stored(B6.unrelated))
      assert.equal(rig.store.retired.has(rig.source), false)
      break
    case 'pausedKept':
      // §2.10 I1/I2: the source no longer holds its frozen content, so the roll back's guard refuses: paused with the
      // refusal's code (a crash intent has no failure of its own), and every copy kept.
      assert.equal(j.state, REQ.paused)
      assert.ok(PAUSE_CODES.includes(j.failure?.code), 'failure ' + JSON.stringify(j.failure ?? null))
      if (j.successor) assert.ok(stored(j.successor.sessionId), 'successor deleted')
      for (const a of j.archives) assert.ok(stored(a.sessionId), 'archive deleted ' + a.sessionId)
      assert.equal(await rig.backupExists(j.generation), true, 'backup deleted')
      assert.deepEqual(now.pointer, { sessionId: rig.source })
      assert.ok(stored(rig.source) && stored(B6.unrelated))
      break
    case 'published':
      assert.ok(stateIndex(j.state) >= stateIndex('published'), 'journal ' + j.state)
      assert.equal(j.failure, undefined)
      break
    case 'forward':
      assert.ok(stateIndex(j.state) >= stateIndex(before.journal.state), 'journal went back to ' + j.state)
      assert.ok(stored(j.successor.sessionId))
      break
    default:
      assert.fail('unexpected class ' + cls)
  }
}

/** After resume() (and one more boundary): exactly one cleaned generation and nothing left over. */
async function assertFinal(rig, proc) {
  const j = await rig.latest()
  assert.equal(j.state, 'cleaned', 'latest generation ' + j.generation + ' is ' + j.state)
  assert.deepEqual(await rig.pointer(), { sessionId: j.successor.sessionId, generation: j.generation, manifest: REQ.manifestRef(j.generation) })
  assert.deepEqual(rig.store.ids(), [...j.archives.map((a) => a.sessionId), j.successor.sessionId, B6.unrelated].sort(), 'orphan, duplicate or missing sessions')
  assert.equal(rig.store.retired.has(j.successor.sessionId), false)
  for (const g of await rig.generations()) assert.equal(await rig.backupExists(g), false, 'backup left in generation ' + g)
  for (const p of rig.participants) assert.equal(p.changes.at(-1)?.to, j.successor.sessionId, p.id + ' names the manager')
  assert.equal(proc.manager.live()?.id, j.successor.sessionId)
  for (const w of rig.journalWrites) if (between(w.state, 'backed-up', 'complete')) assert.equal(w.backup, true, 'no backup at a ' + w.state + ' write')
}

// ================================================================= recovery table rows (DT)
/** How a row reaches its state: a cut run, a full run or a failing run, then an optional change. */
const cut = (point, phase = 'after', occurrence = 1) => async (rig) => { const r = await rig.crashRun(point, phase, { occurrence, normalize: (await recording()).normalize }); await r.proc.rotation.close() }
const full = (setup) => async (rig) => { const proc = await rig.start({}, setup); await rig.until(SETTLED); await rig.quiet(); await proc.rotation.close() }
const other = (rig) => rig.writePointer({ sessionId: B6.other })
const ROWS = [
  // [row, reach, change, class]
  ['none, pointer names the source', async () => {}, undefined, 'nothing'],
  ['none, no pointer (fresh profile)', async () => {}, (rig) => rig.removePointer(), 'nothing'],
  ['cleaned, successor', full(), undefined, 'nothing'],
  ['rolled-back (with failure), source', full((rig) => { rig.store.fail.stage = nth(1, hostError()) }), undefined, 'nothing'],
  ['paused, successor', full((rig, proc) => {
    rig.participants[1].fail = nth(1, hostError())
    proc.manager.hooks.reopen = async () => rig.store.append(proc.manager.pointer.sessionId, [LOG().events.find((e) => e.type === REQ.event.user)])
  }), undefined, 'nothing'],
  ['pending, source', cut('journal:pending'), undefined, 'keep'],
  ['archive-verified, source', cut('journal:archive-verified'), undefined, 'keep'],
  ['planned (archive staged, its flag not yet journaled), source', cut('stage:<archive>'), undefined, 'dropUnverified'],
  ['archived, source', cut('journal:archived'), undefined, 'dropUnverified'],
  ['fenced, source', cut('journal:fenced'), undefined, 'rollBack'],
  ['backed-up, source', cut('journal:backed-up'), undefined, 'rollBack'],
  // §2.10: the source is judged by its frozen prefix (a later append is allowed), so the change is inside it.
  ['backed-up, source, the old log\'s frozen prefix changed', cut('journal:backed-up'), (rig) => changeFrozenPrefix(rig, rig.source), 'pausedKept'],
  ['successor-staged, source', cut('journal:successor-staged'), undefined, 'rollBack'],
  ['successor-staged, successor (the rename was durable)', cut('pointer'), undefined, 'published'],
  ['published, source (the rename was lost)', cut('journal:published'), (rig) => rig.writePointer({ sessionId: rig.source }), 'rollBack'],
  ...['published', 'reopened', 'rebound', 'retired', 'complete'].map((s) => [s + ', successor', cut('journal:' + s), undefined, 'forward']),
  ['pending, a pointer naming another session', cut('journal:pending'), other, 'failClosed'],
  ['archive-verified, no pointer', cut('journal:archive-verified'), (rig) => rig.removePointer(), 'failClosed'],
  ['fenced, a pointer naming another session', cut('journal:fenced'), other, 'failClosed'],
  ['successor-staged, a pointer naming another session', cut('journal:successor-staged'), other, 'failClosed'],
  ['published, a pointer naming another session', cut('journal:published'), other, 'failClosed'],
  // T9 §2.8: every state past published with the pointer on the source (published + source keeps its rollback row above).
  ...['reopened', 'rebound', 'retired', 'complete'].map((s) => [s + ', the source', cut('journal:' + s), (rig) => rig.writePointer({ sessionId: rig.source }), 'rollbackInterrupted']),
  ['a corrupt journal', cut('journal:archived'), async (rig) => fsp.writeFile((await rig.files()).paths(1).journal, '{"version":1,"generation'), 'corrupt'],
]
/** The fail-closed classes and their codes (nothing changes; §2.7 table, §2.8 interrupted rollback). */
const FAIL_CLOSED = Object.freeze({ failClosed: REQ.code.pointerUnknown, corrupt: REQ.code.corrupt, rollbackInterrupted: REQ.code.rollbackInterrupted })
const ENTRY = Object.freeze({
  coordinator: async (rig) => { const proc = await rig.boot(); return { proc, recover: () => proc.rotation.recover() } },
  'recovery.js': async (rig) => {
    const M = await modules()
    return { recover: () => M.recovery.recover({ files: Object.freeze(M.journal.createJournalStore({ directory: rig.directory, pointerFile: rig.pointerFile, now: () => rig.now() })), store: rig.store, durable: M.durable.createDurableFiles() }) }
  },
})

export function registerRecoveryCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, { timeout: 180000 }, fn)

  for (const [row, reach, change, cls] of ROWS) {
    for (const [entry, open] of Object.entries(ENTRY)) {
      t('HT-REC-DT-01', row + ' [' + entry + ']', 'recovery of ' + row + ' through ' + entry + ' → ' + cls, async () => {
        const rig = await rigOf()
        await reach(rig)
        await change?.(rig)
        const before = await stateOf(rig).catch(() => undefined)
        const { proc, recover } = await open(rig)
        if (FAIL_CLOSED[cls]) {
          const snapshot = { pointer: await fsp.readFile(rig.pointerFile, 'utf8').catch(() => undefined), ids: rig.store.ids(), journal: await fsp.readFile((await rig.files()).paths(1).journal, 'utf8').catch(() => undefined) }
          await rejectsHistory(recover(), FAIL_CLOSED[cls])
          assert.deepEqual({ pointer: await fsp.readFile(rig.pointerFile, 'utf8').catch(() => undefined), ids: rig.store.ids(), journal: await fsp.readFile((await rig.files()).paths(1).journal, 'utf8').catch(() => undefined) }, snapshot, 'fail closed changes nothing')
          return
        }
        await recover()
        await assertRecovered(rig, cls, before)
        if (proc && (cls === 'forward' || cls === 'published')) {
          await proc.manager.load()
          await proc.rotation.resume()
          await rig.until(SETTLED, 'forward', CONTINUE_MS)
          await assertFinal(rig, proc)
          await proc.rotation.close()
        }
      })
    }
  }

  // ================================================================= crash points (§2.7 Faults, §5.3)
  for (const point of POINTS) {
    for (const phase of REQ.fault.phases) {
      t('HT-CRASH-' + point + '-' + phase, undefined, 'a crash ' + phase + ' every "' + point + '" write: propagates unchanged, no failure policy, recover() per §2.7, then one cleaned generation and nothing left over', async () => {
        const rec = await recording()
        assert.equal(rec.state, 'cleaned', 'the recording run did not finish')
        const occurrences = rec.points.filter((p) => p.point === point && p.phase === phase).length
        assert.ok(occurrences > 0, 'the faults port is never called at ' + point + '/' + phase)
        for (let occurrence = 1; occurrence <= occurrences; occurrence++) {
          const at = point + '/' + phase + ' #' + occurrence + ': '
          const rig = await rigOf()
          const run = await rig.crashRun(point, phase, { occurrence, normalize: rec.normalize })
          assert.equal(run.crash.thrown, true, at + 'not reached')
          assert.equal(run.outcome, run.crash.error, at + 'resume() did not reject with the crash itself')
          const crashed = await stateOf(rig)
          const j = crashed.journal
          if (j) {
            assert.equal(j.failure, undefined, at + 'a failure policy ran')
            assert.ok(![REQ.rolledBack, REQ.paused].includes(j.state), at + 'journal ' + j.state)
            if (j.backup && between(j.state, 'backed-up', 'retired')) assert.equal(await rig.backupExists(j.generation), true, at + 'backup gone before complete')
            if (stateIndex(j.state) < stateIndex('complete')) assert.ok(rig.store.has(rig.source), at + 'old log gone before complete')
            if (stateIndex(j.state) < stateIndex('reopened')) assert.deepEqual(rig.participants.flatMap((p) => p.changes), [], at + 'participants moved before reopened')
          }
          assert.ok(rig.store.has(crashed.pointer.sessionId) && !rig.store.retired.has(crashed.pointer.sessionId), at + 'the pointer names no resumable session')
          // The crashed coordinator is closed: a later boundary starts nothing.
          const faultsSoFar = run.proc.faultLog.length
          run.proc.rotation.notice(LOG().trigger)
          await rig.quiet()
          assert.equal(run.proc.faultLog.length, faultsSoFar, at + 'the crashed coordinator ran again')
          assert.deepEqual(await rig.latest(), j, at + 'the crashed coordinator wrote')
          await run.proc.rotation.close()
          // A fresh process: recover() per the table, then activation, resume() and the next boundary.
          const cls = classOf(j, crashed.pointer)
          assert.notEqual(cls, 'failClosed', at + 'the crash left an impossible pairing')
          const proc = await rig.boot()
          await proc.rotation.recover()
          await assertRecovered(rig, cls, crashed)
          await proc.manager.load()
          await proc.rotation.resume()
          await rig.until(['cleaned', REQ.paused], at + 'cleaned after resume', CONTINUE_MS)
          proc.rotation.notice(LOG().trigger)
          await rig.quiet()
          await assertFinal(rig, proc)
          if (cls === 'keep' && j.state === 'archive-verified') assert.deepEqual((await rig.latest()).archives.map((a) => a.sessionId), j.archives.map((a) => a.sessionId), at + 'verified archives reused')
          await proc.rotation.close()
        }
      })
    }
  }
}