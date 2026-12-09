/**
 * HT-SIZE on the T9 rig (a real in-process DSH, core's manager session and history's real modules):
 * - HT-SIZE-T9: the size compared is DSH's physical stored log (the session's file, compression off here) read after
 *   the attempt flushed the log: the threshold one byte under the file's size at the moment it is read switches, equal
 *   to it does not.
 * - HT-SIZE-SW: the manager session's settledSessionId() (requirement 5): with no quiesce in flight it answers
 *   sessionId() at once; while a quiesce is in flight (the manager disposed, sessionId() undefined) it waits, and once
 *   the quiesce's reopen settled it answers the reopened manager: the successor when a rotation published it, the same
 *   id when the quiesce declined or failed.
 * Techniques: BVA (threshold = size - 1 / size), ST (idle -> quiescing -> reopened), DT (the quiesce's outcome ->
 * the id answered).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { caseTest } from 'fishball-test-helpers/cases'
import { HUNG, REQ, T9, barrier, bounded, gate, idOf, t9Scope } from './t9-fixtures.mjs'

const CASE = Object.freeze({ timeout: 240000 })
const t = (id, row, title, fn) => caseTest(id, row, title, CASE, fn)
/** Harness bounds (never oracles): how long a pending answer is watched; how long a settled one may take. */
const WAIT = Object.freeze({ pendingMs: 500, answerMs: 1000 })
/** A point inside the commit (the manager quiesced): the staging journal written. */
const INSIDE = Object.freeze({ point: 'journal:staging', phase: 'after' })
const BLOCKER = 'rebind-notice-pending'

/** The session file of a stored session (DSH's persistence location). */
const fileOf = async (p, id) => (await p.ctx.sessionPersistence.stat(id)).location.path

export function registerSwitchCases() {
  // ============================================================= HT-SIZE-T9: the physical stored log
  for (const [row, delta, switches] of [['threshold = file size - 1', -1, true], ['threshold = file size', 0, false]]) {
    t('HT-SIZE-T9-01', row, 'a real seeded manager log whose stored file is compared with ' + row + ' when read -> ' + (switches ? 'switched (done, chat.json on the successor)' : 'no generation, the same manager'), async (tc) => {
      const s = t9Scope(tc)
      let file
      const p = await s.open({ coordinator: 'rotation', seed: true, thresholdBytes: () => (file === undefined ? Number.MAX_SAFE_INTEGER : fs.statSync(file).size + delta) })
      const source = s.home.seeded.header.id
      file = await fileOf(p, source)
      await p.ready()
      if (switches) {
        const journal = await s.home.until(REQ.terminal)
        assert.equal(journal.state, REQ.done)
        assert.notEqual((await s.home.pointer()).sessionId, source)
      } else {
        await p.quiet()
        assert.deepEqual(await s.home.generations(), [])
        assert.equal((await s.home.pointer()).sessionId, source)
        assert.equal(p.manager.sessionId(), source)
      }
    })
  }

  // ============================================================= HT-SIZE-SW: settledSessionId()
  t('HT-SIZE-SW-01', 'no quiesce, active', 'an active manager with no quiesce in flight: settledSessionId() answers sessionId() at once', async (tc) => {
    const p = await t9Scope(tc).open({ coordinator: 'none' })
    const id = idOf(await p.manager.activate())
    const answer = await bounded(p.manager.settledSessionId(), WAIT.answerMs)
    assert.notEqual(answer, HUNG, 'settledSessionId() did not answer at once')
    assert.equal(answer.value, id)
    assert.equal(answer.value, p.manager.sessionId())
  })
  t('HT-SIZE-SW-01', 'no quiesce, never activated', 'a started manager never activated: settledSessionId() answers sessionId() (undefined) at once', async (tc) => {
    const p = await t9Scope(tc).open({ coordinator: 'none' })
    const answer = await bounded(p.manager.settledSessionId(), WAIT.answerMs)
    assert.notEqual(answer, HUNG, 'settledSessionId() did not answer at once')
    assert.equal(answer.value, p.manager.sessionId())
  })

  for (const [row, outcome] of [['fn resolves (nothing switched)', 'resolve'], ['fn rejects (the quiesce failed)', 'reject']]) {
    t('HT-SIZE-SW-02', row, 'a quiesce of the active manager held in fn: settledSessionId() does not answer while held (sessionId() undefined); once ' + row + ' and the reopen settled it answers the same id', async (tc) => {
      const p = await t9Scope(tc).open({ coordinator: 'none' })
      const id = idOf(await p.manager.activate())
      const hold = gate()
      const inside = Promise.withResolvers()
      const quiesce = p.port.quiesce(async () => {
        inside.resolve()
        await hold.wait()
        if (outcome === 'reject') throw new Error('fbtest ht-size: fn failed')
      }).then(() => undefined, (error) => error)
      await inside.promise
      assert.equal(p.manager.sessionId(), undefined, 'harness: the manager is not disposed inside the quiesce')
      const pending = p.manager.settledSessionId()
      assert.equal(await bounded(pending, WAIT.pendingMs), HUNG, 'settledSessionId() answered during the quiesce')
      hold.open()
      await quiesce
      const answer = await bounded(pending)
      assert.notEqual(answer, HUNG, 'settledSessionId() never answered after the quiesce')
      assert.ok(!('error' in answer), 'settledSessionId() rejected: ' + answer.error)
      assert.equal(answer.value, id)
      assert.equal(answer.value, p.manager.sessionId())
    })
  }

  for (const [row, declines] of [['the rotation publishes the successor', false], ['a blocker appears: the rotation declines', true]]) {
    t('HT-SIZE-SW-03', row, 'a rotation held inside its commit (manager quiesced): two settledSessionId() calls wait; released, ' + row + ' -> both answer ' + (declines ? 'the source again' : 'the successor chat.json names'), async (tc) => {
      const s = t9Scope(tc)
      let p
      const hold = barrier(INSIDE.point, INSIDE.phase, { onReach: () => { if (declines) p.participants[0].codes = [BLOCKER] } })
      p = await s.open({ coordinator: 'rotation', seed: true, faults: hold.faults })
      const source = s.home.seeded.header.id
      const ready = p.ready().then(() => undefined, (error) => error)
      await hold.reached
      assert.equal(p.manager.sessionId(), undefined, 'harness: the manager is not quiesced at ' + INSIDE.point)
      const pending = [p.manager.settledSessionId(), p.manager.settledSessionId()]
      assert.equal(await bounded(Promise.race(pending), WAIT.pendingMs), HUNG, 'settledSessionId() answered during the quiesce')
      hold.open()
      const answers = await Promise.all(pending.map((x) => bounded(x)))
      await ready
      const expected = declines ? source : (await s.home.pointer()).sessionId
      if (!declines) assert.notEqual(expected, source, 'harness: the rotation did not publish')
      for (const answer of answers) {
        assert.notEqual(answer, HUNG, 'settledSessionId() never answered')
        assert.equal(answer.value, expected)
      }
      assert.equal(p.manager.sessionId(), expected)
    })
  }
}
