/**
 * HT-REC and HT-CRASH: startup recovery (recovery.js recover(deps) and the coordinator's recover(), then
 * resume()) and the test-only faults port (block B6; ARCHITECTURE.md §2.5, §2.7 "Faults", §5.3, superseded by
 * §2.10 v3: the settle table, nothing is ever deleted). Black box over the rig of b6-fixtures.mjs.
 *
 * - HT-REC-DT-01: every row of §2.10's settle table without a failure, through both entry points (rows that may go
 *   back after publication, done + successor's late-write check included, need the coordinator's flip / rebind back,
 *   so only through the coordinator). Each state
 *   is reached by a real run cut at the fault point after that state's journal write (or a completed / failed
 *   run), then the pointer is changed where the row says so.
 * - HT-CRASH-<point>-<phase>: for every durable write of a successful rotation (§2.10's fault points), every
 *   occurrence is cut before and after: the crash propagates out of resume() unchanged, no failure policy runs,
 *   the coordinator closes; a fresh process then recovers per the table, and resume() plus the next boundary
 *   end with a done generation (the same one, or after a cut before the pointer switch from fenced on, the
 *   next one: rolled-back without failure, the boundary retried at once), one resumable pointer, and nothing
 *   deleted: every session and backup that existed at the crash is still there, the source byte-identical.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import fsp from 'node:fs/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { B6, LOG, REQ, Rig, assertNothingDeleted, hostError, modules, nth, rejectsHistory, stateIndex } from './b6-fixtures.mjs'

const rigs = []
after(() => { for (const rig of rigs) rig.dispose() })
const rigOf = async (options) => { const rig = await Rig.create(options); rigs.push(rig); return rig }
const SETTLED = Object.freeze([REQ.done, REQ.rolledBack, REQ.paused])
const CONTINUE_MS = 20000

/** The durable writes of §2.10's fault points, in step order; ids are placeholders resolved per run. */
const POINTS = Object.freeze([
  'journal:pending', 'journal:planned', 'stage:<archive>', 'journal:archived', 'journal:archive-verified', 'journal:fenced', 'backup',
  'journal:backed-up', 'stage:<successor>', 'seqmap', 'manifest', 'journal:successor-staged', 'pointer', 'journal:published',
  'rebind', 'journal:done',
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

/** §2.10 settle table without a failure: the class of (latest journal state, which id the disk pointer names). */
function classOf(journal, pointer) {
  if (journal === undefined) return 'nothing'
  const owner = pointer === undefined ? 'none' : pointer.sessionId === journal.sourceSessionId ? 'source' : pointer.sessionId === journal.successor?.sessionId ? 'successor' : 'other'
  const s = journal.state
  if (s === REQ.done) return owner === 'source' ? 'movedBack' : 'nothing'
  if (REQ.recovery.terminal.includes(s)) return 'nothing'
  if (owner === 'source' && REQ.recovery.keep.includes(s)) return 'keep'
  if (owner === 'source' && REQ.recovery.fenced.includes(s)) return 'rollBack'
  if (owner === 'successor' && s === 'successor-staged') return 'published'
  if (owner === 'successor' && s === 'published') return 'forward'
  if (owner === 'source' && s === 'published') return 'movedBack'
  return 'failClosed'
}

/** What a process start sees, to compare after recovery. */
async function stateOf(rig) {
  return { journal: await rig.latest(), pointer: await rig.pointer(), ids: rig.store.ids(), digest: await rig.sourceDigest().catch(() => undefined), kept: await rig.kept() }
}

/** The per-class assertions right after recovery (§2.10 settle table); nothing is ever deleted in any class. */
async function assertRecovered(rig, cls, before, { participants = true } = {}) {
  const now = await stateOf(rig)
  const j = now.journal
  const stored = (id) => rig.store.has(id)
  await assertNothingDeleted(rig, before.kept)
  switch (cls) {
    case 'nothing': case 'keep':
      assert.deepEqual(now, before, 'recovery changed something')
      break
    case 'rollBack':
      // fenced … successor-staged + source after a crash: rolled-back without failure; nothing is undone, orphans stay.
      assert.equal(j.state, REQ.rolledBack)
      assert.equal(j.failure, undefined, 'a crash rollback records no failure')
      assert.deepEqual(now.pointer, { sessionId: rig.source })
      assert.ok(stored(rig.source) && stored(B6.unrelated))
      break
    case 'published':
      // successor-staged + successor: the swap happened, journal published, then finish.
      assert.ok(stateIndex(j.state) >= stateIndex('published'), 'journal ' + j.state)
      assert.equal(j.failure, undefined)
      break
    case 'forward':
      assert.ok(stateIndex(j.state) >= stateIndex(before.journal.state), 'journal went back to ' + j.state)
      assert.ok(stored(j.successor.sessionId))
      break
    case 'movedBack':
      // published / done + source (I5): rebind back, rolled-back with history-pointer-moved; the pointer stays the owner's.
      assert.equal(j.state, REQ.rolledBack)
      assert.equal(j.failure?.code, REQ.code.pointerMoved)
      assert.deepEqual(now.pointer, before.pointer)
      if (participants) for (const p of rig.participants) if (p.changes.length > 0) assert.equal(p.changes.at(-1).to, rig.source, p.id + ' not rebound back')
      break
    default:
      assert.fail('unexpected class ' + cls)
  }
}

/**
 * After resume() (and one more boundary): the latest generation (expected) is done, the pointer names its successor,
 * every session and backup of the crash snapshot is still there and the only new sessions are its archives and successor.
 */
async function assertFinal(rig, proc, crashed, generation, original) {
  const j = await rig.latest()
  assert.equal(j.state, REQ.done, 'latest generation ' + j.generation + ' is ' + j.state)
  assert.equal(j.generation, generation, 'generation')
  assert.deepEqual(await rig.pointer(), { sessionId: j.successor.sessionId, generation: j.generation, manifest: REQ.manifestRef(j.generation) })
  await assertNothingDeleted(rig, crashed.kept)
  assert.deepEqual(rig.store.ids(), [...new Set([...crashed.ids, ...j.archives.map((a) => a.sessionId), j.successor.sessionId])].sort(), 'a session deleted or an extra one created')
  assert.deepEqual(await rig.sourceDigest(), original, 'the source log changed')
  assert.equal(await rig.backupExists(j.generation), true, 'the done generation has no backup')
  for (const p of rig.participants) assert.equal(p.changes.at(-1)?.to, j.successor.sessionId, p.id + ' names the manager')
  assert.equal(proc.manager.live()?.id, j.successor.sessionId)
  for (const w of rig.journalWrites) if (stateIndex(w.state) >= stateIndex('backed-up')) assert.equal(w.backup, true, 'no backup at a ' + w.state + ' write')
}

// ================================================================= recovery table rows (DT)
/** How a row reaches its state: a cut run, a full run or a failing run, then an optional change. */
const cut = (point, phase = 'after', occurrence = 1) => async (rig) => { const r = await rig.crashRun(point, phase, { occurrence, normalize: (await recording()).normalize }); await r.proc.rotation.close() }
const full = (setup) => async (rig) => { const proc = await rig.start({}, setup); await rig.until(SETTLED); await rig.quiet(); await proc.rotation.close() }
const other = (rig) => rig.writePointer({ sessionId: B6.other })
const toSource = (rig) => rig.writePointer({ sessionId: rig.source })
const toSuccessor = async (rig) => rig.writePointer({ sessionId: (await rig.latest()).successor.sessionId })
const ROWS = [
  // [row, reach, change, class, coordinator only]
  ['none, pointer names the source', async () => {}, undefined, 'nothing'],
  ['none, no pointer (fresh profile)', async () => {}, (rig) => rig.removePointer(), 'nothing'],
  // done + successor runs the I6 late-write check, which may flip back: the coordinator's (a bare recover has no flip).
  ['done, successor', full(), undefined, 'nothing', true],
  ['done, a pointer naming another session (the owner\'s pointer is followed)', full(), other, 'nothing'],
  ['done, the pointer moved back to the source', full(), toSource, 'movedBack', true],
  ['rolled-back (with failure), source', full((rig) => { rig.store.fail.stage = nth(1, hostError()) }), undefined, 'nothing'],
  ['paused, successor', full((rig, proc) => {
    rig.participants[1].fail = nth(1, hostError())
    proc.manager.hooks.reopen = async () => rig.store.append(proc.manager.pointer.sessionId, [LOG().events.find((e) => e.type === REQ.event.user)])
  }), undefined, 'nothing'],
  ['pending, source', cut('journal:pending'), undefined, 'keep'],
  ['planned (archive staged, its flag not yet journaled), source', cut('stage:<archive>'), undefined, 'keep'],
  ['archived, source', cut('journal:archived'), undefined, 'keep'],
  ['archive-verified, source', cut('journal:archive-verified'), undefined, 'keep'],
  ['fenced, source', cut('journal:fenced'), undefined, 'rollBack'],
  ['backed-up, source', cut('journal:backed-up'), undefined, 'rollBack'],
  ['successor-staged, source', cut('journal:successor-staged'), undefined, 'rollBack'],
  ['successor-staged, successor (the swap was durable)', cut('pointer'), undefined, 'published'],
  ['published, successor', cut('journal:published'), undefined, 'forward'],
  ['published, source (the pointer was moved back)', cut('journal:published'), toSource, 'movedBack', true],
  ['pending, a pointer naming another session', cut('journal:pending'), other, 'failClosed'],
  ['archive-verified, no pointer', cut('journal:archive-verified'), (rig) => rig.removePointer(), 'failClosed'],
  ['fenced, a pointer naming another session', cut('journal:fenced'), other, 'failClosed'],
  ['backed-up (successor id journaled), the successor', cut('stage:<successor>', 'before'), toSuccessor, 'failClosed'],
  ['successor-staged, a pointer naming another session', cut('journal:successor-staged'), other, 'failClosed'],
  ['published, a pointer naming another session', cut('journal:published'), other, 'failClosed'],
  ['a corrupt journal', cut('journal:archived'), async (rig) => fsp.writeFile((await rig.files()).paths(1).journal, '{"version":1,"generation'), 'corrupt'],
]
/** The fail-closed classes and their codes (nothing changes; §2.10 "running | neither"). */
const FAIL_CLOSED = Object.freeze({ failClosed: REQ.code.pointerUnknown, corrupt: REQ.code.corrupt })
const ENTRY = Object.freeze({
  coordinator: async (rig) => { const proc = await rig.boot(); return { proc, recover: () => proc.rotation.recover() } },
  'recovery.js': async (rig) => {
    const M = await modules()
    return { recover: () => M.recovery.recover({ files: Object.freeze(M.journal.createJournalStore({ directory: rig.directory, pointerFile: rig.pointerFile, now: () => rig.now() })), store: rig.store, durable: M.durable.createDurableFiles() }) }
  },
})

export function registerRecoveryCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, { timeout: 180000 }, fn)

  for (const [row, reach, change, cls, coordinatorOnly] of ROWS) {
    for (const [entry, open] of Object.entries(ENTRY)) {
      if (coordinatorOnly && entry !== 'coordinator') continue
      t('HT-REC-DT-01', row + ' [' + entry + ']', 'recovery of ' + row + ' through ' + entry + ' → ' + cls + ', nothing deleted', async () => {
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
        await assertRecovered(rig, cls, before, { participants: entry === 'coordinator' })
        if (proc && (cls === 'forward' || cls === 'published')) {
          await proc.manager.load()
          await proc.rotation.resume()
          await rig.until(SETTLED, 'forward', CONTINUE_MS)
          await assertFinal(rig, proc, before, before.journal.generation, before.digest)
          await proc.rotation.close()
        }
      })
    }
  }

  // ================================================================= crash points (§2.10 fault points, §5.3)
  for (const point of POINTS) {
    for (const phase of REQ.fault.phases) {
      t('HT-CRASH-' + point + '-' + phase, undefined, 'a crash ' + phase + ' every "' + point + '" write: propagates unchanged, no failure policy, recover() per §2.10, then a done generation and nothing deleted', async () => {
        const rec = await recording()
        assert.equal(rec.state, REQ.done, 'the recording run did not finish')
        const occurrences = rec.points.filter((p) => p.point === point && p.phase === phase).length
        assert.ok(occurrences > 0, 'the faults port is never called at ' + point + '/' + phase)
        for (let occurrence = 1; occurrence <= occurrences; occurrence++) {
          const at = point + '/' + phase + ' #' + occurrence + ': '
          const rig = await rigOf()
          const original = await rig.sourceDigest()
          const run = await rig.crashRun(point, phase, { occurrence, normalize: rec.normalize })
          assert.equal(run.crash.thrown, true, at + 'not reached')
          assert.equal(run.outcome, run.crash.error, at + 'resume() did not reject with the crash itself')
          const crashed = await stateOf(rig)
          const j = crashed.journal
          if (j) {
            assert.equal(j.failure, undefined, at + 'a failure policy ran')
            assert.ok(![REQ.rolledBack, REQ.paused].includes(j.state), at + 'journal ' + j.state)
            if (j.backup) assert.equal(await rig.backupExists(j.generation), true, at + 'backup gone')
            if (stateIndex(j.state) < stateIndex('published')) assert.deepEqual(rig.participants.flatMap((p) => p.changes), [], at + 'participants moved before published')
          }
          assert.ok(rig.store.has(rig.source), at + 'old log gone')
          assert.ok(rig.store.has(crashed.pointer.sessionId), at + 'the pointer names no stored session')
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
          await rig.until([REQ.done, REQ.paused], at + 'done after resume', CONTINUE_MS)
          proc.rotation.notice(LOG().trigger)
          await rig.quiet()
          // A cut before the switch from fenced on rolls back without failure and the boundary retries at once as g + 1.
          const generation = (j?.generation ?? 1) + (cls === 'rollBack' ? 1 : 0)
          await assertFinal(rig, proc, crashed, generation, original)
          if (cls === 'keep' && j.state === 'archive-verified') assert.deepEqual((await rig.latest()).archives.map((a) => a.sessionId), j.archives.map((a) => a.sessionId), at + 'verified archives reused')
          await proc.rotation.close()
        }
      })
    }
  }
}
