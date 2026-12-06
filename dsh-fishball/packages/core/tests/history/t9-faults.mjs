/**
 * HT-ENOSPC and HT-CORRUPT (ARCHITECTURE.md §5.3, §2.6, §2.7) on the T9 rig (t9-fixtures.mjs): the seeded manager
 * rotates in a real in-process DSH while durable.js runs over b4-durable's spy fs port (spyFs), which reports a short
 * free space or answers ENOSPC for one target; a staged archive's stored file gets one changed byte between its
 * stage and its verification (faults-port barrier); a journal is truncated between two processes.
 *
 * Techniques: DT (where the disk fills: free-space report, backup copy), ST (corrupt archive → rolled-back → same
 * boundary not retried → the next boundary rotates to done), EP (a corrupt journal fails closed at start).
 * Oracle (§2.10 v3): the source keeps every event it had before the job, stays the pointer and the live manager; the
 * generation's objects stay as unreferenced orphans (nothing deleted); the journal ends rolled-back with the
 * documented failure code.
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { SPY, failOn, fsError } from './b4-durable.mjs'
import { rejectsHistory } from './b6-fixtures.mjs'
import { REQ, barrier, idOf, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
const ALL = REQ.terminal
const DISK = Object.freeze({ bsize: 4096, noBlocks: 0, backupSegment: path.sep + 'backup' + path.sep, errno: SPY.errno.ENOSPC })
/** Every port op a file's bytes can reach the disk through, including the temp file's rename onto it. */
const WRITE_OPS = Object.freeze([...SPY.writes, SPY.rename, SPY.open])
const CORRUPT = Object.freeze({ textKey: '"text":"', letters: /[a-z]/, swapFrom: 'a', swapTo: 'b', other: 'q', journalStub: '{"version":1,"generation' })

const scope = t9Scope
/** fail for spyFs that injects ENOSPC on writes whose target matches, counting the injections. */
function enospcOn(match) {
  const state = { injected: 0 }
  const inner = failOn(WRITE_OPS, match, fsError(DISK.errno))
  state.fail = (op, file, args) => {
    // open() only writes with a write flag ('w', 'a', 'wx' …); reads of the same file pass.
    if (op === SPY.open && !/[wa+]/.test(String(args?.[1] ?? ''))) return undefined
    const error = inner(op, file)
    if (error) state.injected++
    return error
  }
  return state
}
/**
 * A seeded rotation whose job is held at its first journal write (pending, before), so the test can record the
 * source as it was before the job; answers {p, source, before, ready}.
 */
async function heldJob(s, options) {
  const hold = barrier('journal:pending', 'before')
  const p = await s.open({ coordinator: 'rotation', seed: true, ...options, faults: async (arg) => { await hold.faults(arg); await options.faults?.(arg) } })
  const ready = p.ready()
  await hold.reached
  const source = s.home.seeded.header.id
  const before = await p.events(source)
  hold.open()
  await ready
  return { p, source, before }
}
/** The oracle of a rolled-back generation: source untouched, pointer and manager on it, its staged objects kept (§2.10 I1). */
async function assertRolledBack(s, p, source, before, failure) {
  const j = await s.home.until(ALL)
  assert.equal(j.state, REQ.rolledBack)
  assert.deepEqual(j.failure, failure)
  assert.deepEqual((await p.events(source)).slice(0, before.length), before, 'the source changed')
  assert.deepEqual(await s.home.pointer(), { sessionId: source })
  assert.equal(idOf(p.port.live() ?? await p.manager.activate()), source)
  for (const a of j.archives.filter((x) => x.staged)) assert.ok(await p.exists(a.sessionId), 'the staged archive ' + a.sessionId + ' was deleted')
  assert.deepEqual((await p.listed()).sort(), await s.home.keptSessions((id) => p.exists(id)), 'a session outside the generation')
  return j
}

/**
 * HT-CORRUPT-ST-01's scenario on scope s (t9Scope), shared with HT-STRESS (t9-flush.mjs): a seeded rotation whose
 * staged archive gets one changed byte → rolled-back (history-verify-failed at archived; §2.10 settle: a failure
 * before publication), the changed archive kept as an orphan (I1), the source still the manager; resume() does not
 * retry the same boundary; the next real boundary rotates to done.
 */
export async function corruptArchiveRun(s) {
  let changed
  const hold = barrier('journal:archived', 'after', {
    onReach: async () => {
      const id = (await s.home.latest()).archives[0].sessionId
      const file = (await p.ctx.sessionPersistence.stat(id)).location.path
      const text = await fsp.readFile(file, 'utf8')
      const at = text.lastIndexOf(CORRUPT.textKey) + CORRUPT.textKey.length
      const i = text.slice(at).search(CORRUPT.letters) + at
      const swapped = text[i] === CORRUPT.swapFrom ? CORRUPT.swapTo : CORRUPT.swapFrom
      await fsp.writeFile(file, text.slice(0, i) + swapped + text.slice(i + 1))
      changed = id
    },
  })
  const p = await s.open({ coordinator: 'rotation', seed: true, faults: hold.faults })
  const source = s.home.seeded.header.id
  const ready = p.ready()
  await hold.reached
  hold.open()
  await ready.catch(() => {})
  assert.ok(changed, 'harness: the archive was not changed')
  const j = await s.home.until(ALL)
  assert.equal(j.state, REQ.rolledBack, 'the generation ended ' + j.state + ' ' + JSON.stringify(j.failure ?? null))
  assert.deepEqual(j.failure, { code: REQ.code.verifyFailed, at: 'archived' })
  assert.equal(await p.exists(changed), true, 'the changed archive was deleted')
  assert.deepEqual(await s.home.pointer(), { sessionId: source })
  assert.ok(await p.exists(source), 'the source was deleted')
  const generations = await s.home.generations()
  await p.coordinator.resume().catch(() => {})
  await p.quiet()
  assert.deepEqual(await s.home.generations(), generations, 'the failed boundary was retried')
  await p.boundary(p.port.live() ?? await p.manager.activate())
  const next = await s.home.untilAfter(j.generation, ALL)
  assert.equal(next.state, REQ.done, 'the next boundary ended ' + next.state + ' ' + JSON.stringify(next.failure ?? null))
  assert.equal(await p.exists(changed), true, 'the changed archive was deleted later')
  assert.ok(await p.exists(source), 'the source was deleted later')
}

export function registerT9FaultCases() {
  const t = (id, row, title, fn) => caseTest(id, row, title, CASE, fn)

  // ============================================================== HT-ENOSPC (DT)
  /** [row, the state whose step fails, () => {port: spyFs options, injected?: the ENOSPC counter}]. */
  const DISKS = [
    ['the free-space port reports no room', 'fenced', () => ({ port: { statfs: { bavail: DISK.noBlocks, bsize: DISK.bsize } } })],
    ['ENOSPC on the backup copy', 'fenced', () => { const injected = enospcOn((file) => file.includes(DISK.backupSegment)); return { injected, port: { fail: injected.fail } } }],
  ]
  // Not covered: ENOSPC on the successor's own writes. seqmap.json and manifest.json go through the journal store
  // the session port owns (port.files), not the coordinator's durable dependency, so this rig cannot reach them;
  // the successor session itself is written by DSH's persistence.
  for (const [row, at, portOf] of DISKS) {
    t('HT-ENOSPC-DT-01', row, row + ' → rolled back with history-no-space at ' + at + '; the source untouched, still the manager; the staged archive kept, no successor', async (tc) => {
      const s = scope(tc)
      const { port, injected } = portOf()
      const { p, source, before } = await heldJob(s, { durablePort: port })
      if (injected) assert.ok(injected.injected > 0, 'harness: no ENOSPC was injected')
      const j = await assertRolledBack(s, p, source, before, { code: REQ.code.noSpace, at })
      assert.equal(j.successor, undefined, 'a successor was made')
    })
  }

  // ============================================================== HT-CORRUPT (ST, EP)
  t('HT-CORRUPT-ST-01', 'flipped byte in a staged archive', 'one changed byte in the staged archive\'s stored frame fails verification: rolled-back (history-verify-failed at archived) with the changed archive kept, source still the manager; resume() does not retry the boundary, the next boundary rotates to done (§2.10)', async (tc) => corruptArchiveRun(scope(tc)))

  t('HT-CORRUPT-EP-01', 'corrupt journal', 'a truncated journal fails closed at start: recover() rejects history-corrupt, session.start logs the refusal with its code, no manager is activated, the pointer is unchanged', async (tc) => {
    const s = scope(tc)
    const first = await s.open({ coordinator: 'rotation', seed: true })
    await first.ready()
    const j = await s.home.until(ALL)
    await first.close()
    await fsp.writeFile(await s.home.journalPath(j.generation), CORRUPT.journalStub)
    const bytes = await s.home.pointerBytes()
    const p = await s.open({ coordinator: 'rotation' })
    await rejectsHistory(p.coordinator.recover(), REQ.code.corrupt)
    assert.ok(p.logText(REQ.startRefusal).some((l) => l.text.includes(REQ.code.corrupt)), 'session.start() did not log the refusal with its code')
    await assert.rejects(p.manager.activate(), 'the manager was activated')
    assert.equal(await s.home.pointerBytes(), bytes)
  })
}
