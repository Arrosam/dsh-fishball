/**
 * HT-CORRUPT (ARCHITECTURE.md §5.3, §2.6, §2.7) on the T9 rig (t9-fixtures.mjs): the seeded manager rotates in a
 * real in-process DSH; a staged archive's stored file gets one changed byte between its stage and its verification
 * (faults-port barrier); a journal is truncated between two processes. HT-ENOSPC (a short free space, ENOSPC on the
 * backup copy) was dropped with the backup (owner decision after review 4: no backup copy, no space check).
 *
 * Techniques: ST (corrupt archive → rolled-back → same
 * boundary not retried → the next boundary rotates to done), EP (a corrupt journal fails closed at start).
 * Oracle (§2.10 v3): the source keeps every event it had before the job, stays the pointer and the live manager; the
 * generation's objects stay as unreferenced orphans (nothing deleted); the journal ends rolled-back with the
 * documented failure code.
 */
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import { caseTest } from 'fishball-test-helpers/cases'
import { rejectsHistory } from './b6-fixtures.mjs'
import { REQ, barrier, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
const ALL = REQ.terminal
const CORRUPT = Object.freeze({ textKey: '"text":"', letters: /[a-z]/, swapFrom: 'a', swapTo: 'b', other: 'q', journalStub: '{"version":1,"generation' })

const scope = t9Scope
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
