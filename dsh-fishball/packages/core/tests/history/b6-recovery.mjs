/**
 * HT-REC and HT-CRASH (ARCHITECTURE.md §2.4 settle table, §5.3) over the B6 rig. REC-DT-01: the settle table without a
 * failure, one row per class boundary (a real run cut after the state's journal write, then the pointer changed).
 * CRASH-ST-01: one fault point per settle class (every point is a fuzz crash fault): the crash propagates unchanged, a
 * fresh process recovers per the table (a crash in the fenced span fences again in the same generation, review round 7
 * P1), then a done generation, one resumable pointer, one copy of the first owner message, nothing deleted. REC-ST-02:
 * a published generation changed by hand (chat.json deleted, the source removed or rewritten).
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { B6, LOG, REQ, assertNothingDeleted, hostError, nth, planOracle, rejectsHistory, rigOf, stateIndex } from './b6-fixtures.mjs'

const SETTLED = Object.freeze([REQ.done, REQ.rolledBack])
const CONTINUE_MS = 20000

/** [point, phase] per settle class after the crash: keep, keep with verified archives reused, re-fence (in the fenced span: after the fence, the successor staged, before the manifest, right before the switch), published, forward; ids are placeholders resolved per run. */
const POINTS = Object.freeze([
  ['journal:pending', 'after'], ['journal:archive-verified', 'after'], ['journal:fenced', 'after'], ['stage:<successor>', 'after'], ['manifest', 'before'],
  ['pointer', 'before'], ['pointer', 'after'], ['journal:published', 'after'], ['rebind', 'before'],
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

/** §2.4 settle table without a failure: the class of (latest journal state, which id the disk pointer names). */
function classOf(journal, pointer) {
  if (journal === undefined) return 'nothing'
  const owner = pointer === undefined ? 'none' : pointer.sessionId === journal.sourceSessionId ? 'source' : pointer.sessionId === journal.successor?.sessionId ? 'successor' : 'other'
  const s = journal.state
  // done + any pointer is left alone; published + source fails closed (a crash never leaves the latter).
  if (REQ.recovery.terminal.includes(s)) return 'nothing'
  if (owner === 'source' && REQ.recovery.keep.includes(s)) return 'keep'
  if (owner === 'source' && REQ.recovery.fenced.includes(s)) return 'refence'
  if (owner === 'successor' && s === 'successor-staged') return 'published'
  if (owner === 'successor' && s === 'published') return 'forward'
  return 'failClosed'
}

/** What a process start sees, to compare after recovery. */
async function stateOf(rig) {
  return { journal: await rig.latest(), pointer: await rig.pointer(), ids: rig.store.ids(), digest: await rig.sourceDigest().catch(() => undefined), kept: await rig.kept() }
}

/** The per-class assertions right after recovery (§2.4 settle table); nothing is ever deleted in any class. */
async function assertRecovered(rig, cls, before) {
  const now = await stateOf(rig)
  const j = now.journal
  const stored = (id) => rig.store.has(id)
  await assertNothingDeleted(rig, before.kept)
  switch (cls) {
    case 'nothing': case 'keep':
      assert.deepEqual(now, before, 'recovery changed something')
      break
    case 'refence':
      // fenced … successor-staged + source after a crash: back to archive-verified in the same generation, its verified
      // archives and staged successor kept (no new archive id per crash, review round 7 P1); nothing is undone.
      assert.deepEqual({ ...j, state: undefined, updatedAt: undefined }, { ...before.journal, state: undefined, updatedAt: undefined })
      assert.equal(j.state, 'archive-verified')
      assert.deepEqual(now.pointer, { sessionId: rig.source })
      assert.deepEqual(now.ids, before.ids)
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
    default:
      assert.fail('unexpected class ' + cls)
  }
}

/** After resume() and one more boundary: generation done on its successor, every crashed session kept, no other new session. */
async function assertFinal(rig, proc, crashed, generation, original) {
  const j = await rig.latest()
  assert.equal(j.state, REQ.done, 'latest generation ' + j.generation + ' is ' + j.state)
  assert.equal(j.generation, generation, 'generation')
  assert.deepEqual(await rig.pointer(), { sessionId: j.successor.sessionId, generation: j.generation, manifest: REQ.manifestRef(j.generation) })
  await assertNothingDeleted(rig, crashed.kept)
  assert.deepEqual(rig.store.ids(), [...new Set([...crashed.ids, ...j.archives.map((a) => a.sessionId), j.successor.sessionId])].sort(), 'a session deleted or an extra one created')
  assert.deepEqual(await rig.sourceDigest(), original, 'the source log changed')
  for (const p of rig.participants) assert.equal(p.changes.at(-1)?.to, j.successor.sessionId, p.id + ' names the manager')
  // Exactly one stored copy of the first archived owner message (review round 7 P1): a crash never re-archives it.
  const first = JSON.stringify((await planOracle(LOG().events, rig.source)).turns.find((turn) => turn.user).user.blocks[0].text)
  const copies = rig.store.ids().filter((id) => id !== rig.source && id !== B6.unrelated && JSON.stringify(rig.store.archives.get(id).events).includes(first))
  assert.deepEqual(copies, j.archives.map((a) => a.sessionId), 'copies of the first owner message')
  assert.equal(proc.manager.live()?.id, j.successor.sessionId)
}

// ================================================================= recovery table rows (DT)
/** How a row reaches its state: a cut run, a full run or a failing run, then an optional change. */
const cut = (point, phase = 'after', occurrence = 1) => async (rig) => { const r = await rig.crashRun(point, phase, { occurrence, normalize: (await recording()).normalize }); await r.proc.rotation.close() }
const full = (setup) => async (rig) => { const proc = await rig.start({}, setup); await rig.until(SETTLED); await rig.quiet(); await proc.rotation.close() }
const other = (rig) => rig.writePointer({ sessionId: B6.other })
const toSuccessor = async (rig) => rig.writePointer({ sessionId: (await rig.latest()).successor.sessionId })
const ROWS = [
  // [row, reach, change, class]
  ['none, pointer names the source', async () => {}, undefined, 'nothing'],
  ['none, no pointer (fresh profile)', async () => {}, (rig) => rig.removePointer(), 'nothing'],
  ['done, successor', full(), undefined, 'nothing'],
  ['done, the source (moved back by hand)', full(), (rig) => rig.writePointer({ sessionId: rig.source }), 'nothing'],
  ['done, no pointer (deleted by hand)', full(), (rig) => rig.removePointer(), 'nothing'],
  ['rolled-back (with failure), source', full((rig) => { rig.store.fail.stage = nth(1, hostError()) }), undefined, 'nothing'],
  ['pending, source', cut('journal:pending'), undefined, 'keep'],
  ['archive-verified, source', cut('journal:archive-verified'), undefined, 'keep'],
  ['fenced, source', cut('journal:fenced'), undefined, 'refence'],
  ['successor-staged, source', cut('journal:successor-staged'), undefined, 'refence'],
  ['successor-staged, successor (the swap was durable)', cut('pointer'), undefined, 'published'],
  ['published, successor', cut('journal:published'), undefined, 'forward'],
  ['pending, a pointer naming another session', cut('journal:pending'), other, 'failClosed'],
  ['archive-verified, no pointer', cut('journal:archive-verified'), (rig) => rig.removePointer(), 'failClosed'],
  ['fenced (successor id journaled), the successor', cut('stage:<successor>', 'before'), toSuccessor, 'failClosed'],
  ['published, a pointer naming another session', cut('journal:published'), other, 'failClosed'],
  ['published, the source (moved back by hand)', cut('journal:published'), (rig) => rig.writePointer({ sessionId: rig.source }), 'failClosed'],
  ['a corrupt journal', cut('journal:archived'), async (rig) => fsp.writeFile((await rig.files()).paths(1).journal, '{"version":1,"generation'), 'corrupt'],
]
/** The fail-closed classes and their codes (nothing changes; §2.4 "any running state | anything else"). */
const FAIL_CLOSED = Object.freeze({ failClosed: REQ.code.pointerUnknown, corrupt: REQ.code.corrupt })

export function registerRecoveryCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, { timeout: 180000 }, fn)

  for (const [row, reach, change, cls] of ROWS) {
    t('HT-REC-DT-01', row, 'recovery of ' + row + ' → ' + cls + ', nothing deleted', async () => {
      const rig = await rigOf()
      await reach(rig)
      await change?.(rig)
      const before = await stateOf(rig).catch(() => undefined)
      const proc = await rig.boot()
      const recover = () => proc.rotation.recover()
      if (FAIL_CLOSED[cls]) {
        const snapshot = { pointer: await fsp.readFile(rig.pointerFile, 'utf8').catch(() => undefined), ids: rig.store.ids(), journal: await fsp.readFile((await rig.files()).paths(1).journal, 'utf8').catch(() => undefined) }
        await rejectsHistory(recover(), FAIL_CLOSED[cls])
        assert.deepEqual({ pointer: await fsp.readFile(rig.pointerFile, 'utf8').catch(() => undefined), ids: rig.store.ids(), journal: await fsp.readFile((await rig.files()).paths(1).journal, 'utf8').catch(() => undefined) }, snapshot, 'fail closed changes nothing')
        return
      }
      await recover()
      await assertRecovered(rig, cls, before)
      // A done generation, whatever the pointer names now (the source moved back by hand too: every published manifest's
      // coverage counts, review round 7 P3): the next job archives nothing again.
      if (before.journal?.state === REQ.done) {
        await proc.manager.load()
        await proc.rotation.resume()
        assert.deepEqual([await rig.generations(), rig.store.ids()], [[before.journal.generation], before.ids], 'a new generation or session')
      }
      if (cls === 'forward' || cls === 'published') {
        await proc.manager.load()
        await proc.rotation.resume()
        await rig.until(SETTLED, 'forward', CONTINUE_MS)
        await assertFinal(rig, proc, before, before.journal.generation, before.digest)
      }
      await proc.rotation.close()
    })
  }

  // ================================================================= published, then changed by hand (review round 7 P3)
  /** [row, the change after a cut at journal:published, what the next start does]. */
  const BY_HAND = [
    ['chat.json deleted', (rig) => rig.removePointer(), 'done as after done: nothing rebound, no refusal (the next activation creates a new manager)'],
    ['the source removed', async (rig) => { rig.store.archives.delete(rig.source); await fsp.rm(rig.store.fileOf(rig.source)) }, 'finished forward: done, every participant on the successor (a missing source contradicts no ownership)'],
    ['the source rewritten', (rig) => fsp.writeFile(rig.store.fileOf(rig.source), '{"rewritten":true}\n'), 'fails closed (documented): history-corrupt before any participant moves, still published'],
  ]
  for (const [row, change, outcome] of BY_HAND) {
    t('HT-REC-ST-02', 'published, ' + row + ' by hand', 'published with ' + row + ' by hand: ' + outcome, async () => {
      const rig = await rigOf()
      await cut('journal:published')(rig)
      await change(rig)
      const proc = await rig.boot()
      await proc.rotation.recover()
      await proc.manager.load()
      const resumed = proc.rotation.resume()
      const changes = () => rig.participants.flatMap((p) => p.changes)
      if (row === BY_HAND[2][0]) {
        await rejectsHistory(resumed, REQ.code.corrupt)
        assert.equal((await rig.latest()).state, 'published')
        assert.deepEqual(changes(), [])
      } else {
        await resumed
        await rig.until([REQ.done], 'done', CONTINUE_MS)
        const j = await rig.latest()
        if (row === BY_HAND[0][0]) assert.deepEqual([await rig.pointer(), changes()], [undefined, []])
        else for (const p of rig.participants) assert.equal(p.changes.at(-1)?.to, j.successor.sessionId, p.id)
      }
      await proc.rotation.close()
    })
  }


  // ================================================================= crash points (§5.3)
  for (const [point, phase] of POINTS) {
    t('HT-CRASH-ST-01', point + ' ' + phase, 'a crash ' + phase + ' every "' + point + '" write: propagates unchanged, no failure policy, recover() per the settle table, then a done generation and nothing deleted', async () => {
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
          assert.notEqual(j.state, REQ.rolledBack, at + 'journal ' + j.state)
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
        await rig.until([REQ.done], at + 'done after resume', CONTINUE_MS)
        proc.rotation.notice(LOG().trigger)
        await rig.quiet()
        // Every crash finishes its own generation; one before the switch reuses its verified archives.
        await assertFinal(rig, proc, crashed, j?.generation ?? 1, original)
        if (cls === 'refence' || (cls === 'keep' && j.state === 'archive-verified')) assert.deepEqual((await rig.latest()).archives.map((a) => a.sessionId), j.archives.map((a) => a.sessionId), at + 'verified archives reused')
        await proc.rotation.close()
      }
    })
  }
}
