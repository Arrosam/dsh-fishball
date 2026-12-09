/**
 * PEND-IDLE: when the undecided-request reminder goes (wake-unified, the owner's rule of 2026-12-09,
 * relayed by the lead with design docs/design/wake-unified and the review update dd5a24e8). Black box
 * from those requirements only (the module's body was not read); what the reminder lists and when a
 * turn is a work turn are the PEND / PEND-WN rows'. Level: unit, over ./pending-world.mjs under
 * MockTimers (`w.tick` moves the fake clock; `w.settle(n, {idle: false})` waits without moving it).
 *
 * Requirements used (only these):
 * - the reminder of a work turn end is not sent at that turn end: it is sent once Fishball has been
 *   idle 30 s (IDLE_WAKE.gapMs) since its LATEST turn end (any turn);
 * - a turn starting before then postpones it to that turn's end + 30 s (it is not lost);
 * - a newer work turn end replaces it (one reminder, the newer turn's);
 * - an owner Stop (aborted, cause user) or teardown (disposed) turn end withdraws a pending one;
 * - a turn starting while its connector reads are in flight: nothing is sent then; it re-arms after that
 *   turn (its end + 30 s), unless that turn was stopped by the owner (an owner Stop is never undone);
 * - the module registers its disposer through agentCtx.effect; disposed, nothing more is sent.
 *
 * Techniques: BVA (PEND-IDLE-BVA-01 29 999 / 30 000 ms after the end; -BVA-02 a turn longer than the
 * gap), DT (-DT-01 how an intervening turn ended), ST (-ST-01 postponed, -ST-02 replaced, -ST-03 a turn
 * during the reads, -ST-04 an owner Stop during the reads, -ST-05 teardown).
 */
import assert from 'node:assert/strict'
import { A, R, onePlan, pendRow as row, watched } from './pending-world.mjs'

const GAP = R.idleGapMs
const HOUR = 3_600_000
const OTHER_NOTICE = Object.freeze({ kind: R.notice, pluginId: R.otherNoticePlugin })
const QUIET = Object.freeze({ idle: false })

/** Notify calls so far, after letting the async work run (the clock does not move). */
async function sent(w) {
  await w.settle(0, QUIET)
  return w.notified.length
}
/** Moves the clock `ms` and answers the notify count. */
async function after(w, ms) {
  await w.tick(ms)
  return sent(w)
}
const fresh = () => watched([A], onePlan())

export function registerPendingIdleCases() {
  row('PEND-IDLE-BVA-01', 'gap edge', 'a work turn ends: no reminder at its end, none 29 999 ms later, one at 30 000 ms (dedupeKey of that turn end)', async () => {
    const w = await fresh()
    const seq = w.turn(['user'])
    assert.deepEqual([await sent(w), await after(w, GAP - 1), await after(w, 1)], [0, 0, 1])
    assert.ok(w.notified[0].dedupeKey.includes(String(seq)), 'dedupeKey ' + w.notified[0].dedupeKey)
    assert.equal(await after(w, HOUR), 1, 'one reminder per work turn end')
  })

  row('PEND-IDLE-BVA-02', 'a turn longer than the gap', 'a work turn lasting 50 s: none at its end, none 29 999 ms after its end (79 999 ms after its start), one at 30 000 ms', async () => {
    const w = await fresh()
    w.begin(['user'])
    await w.tick(50_000)
    w.end()
    assert.deepEqual([await sent(w), await after(w, GAP - 1), await after(w, 1)], [0, 0, 1])
  })

  for (const [label, reason, kinds, expected] of [
    ['a completed notice-only turn: postponed, sent a gap after it', R.reason.completed, [OTHER_NOTICE], [0, 1]],
    ['the owner\'s Stop: withdrawn', R.reason.stopped, [OTHER_NOTICE], [0, 0]],
    ['the owner\'s Stop of a work turn: withdrawn', R.reason.stopped, ['user'], [0, 0]],
    ['teardown (disposed): withdrawn', R.reason.disposed, [OTHER_NOTICE], [0, 0]],
  ]) {
    row('PEND-IDLE-DT-01', label, `a work turn ends; 10 s later another turn runs 5 s and ends: ${label}`, async () => {
      const w = await fresh()
      w.turn(['user'])
      await w.tick(10_000)
      w.begin(kinds)
      await w.tick(5_000)
      w.end(reason)
      // At the old due (30 s after the work turn) and at the new one (30 s after this turn), then much later.
      assert.equal(await after(w, GAP - 15_000), 0, 'sent at the work turn\'s own due')
      assert.deepEqual([await after(w, 15_000 - 1), await after(w, 1 + HOUR)], expected)
    })
  }

  row('PEND-IDLE-ST-01', 'postponed', 'work turn ends at 0; a notice-only turn 10..15 s: none at 44 999 ms, the work turn\'s reminder at 45 000 ms (not lost)', async () => {
    const w = await fresh()
    const seq = w.turn(['user'])
    await w.tick(10_000)
    w.begin([OTHER_NOTICE])
    await w.tick(5_000)
    w.end()
    assert.deepEqual([await after(w, GAP - 1), await after(w, 1)], [0, 1])
    assert.ok(w.notified[0].dedupeKey.includes(String(seq)), 'dedupeKey ' + w.notified[0].dedupeKey)
  })

  row('PEND-IDLE-ST-02', 'replaced', 'work turn A ends at 0, work turn B ends at 10 s: none at 39 999 ms, ONE reminder at 40 000 ms, B\'s (dedupeKey of B\'s end), none for A later', async () => {
    const w = await fresh()
    w.turn(['user'])
    await w.tick(10_000)
    const seqB = w.turn(['schedule'])
    assert.deepEqual([await after(w, GAP - 1), await after(w, 1), await after(w, HOUR)], [0, 1, 1])
    assert.ok(w.notified[0].dedupeKey.includes(String(seqB)), 'B\'s dedupeKey: ' + w.notified[0].dedupeKey)
  })

  row('PEND-IDLE-ST-03', 'a turn during the reads', 'the gap passes and the reads start; a notice-only turn starts while they are in flight: nothing sent then (nor while it runs); it ends: none 29 999 ms later, the reminder at 30 000 ms', async () => {
    const w = await fresh()
    const release = w.holdReads()
    w.turn(['user'])
    assert.equal(await after(w, GAP), 0)
    assert.ok(w.calls.length > 0, 'the reads did not start after the gap')
    w.begin([OTHER_NOTICE])
    release()
    assert.deepEqual([await sent(w), await after(w, HOUR)], [0, 0], 'sent while a turn is open')
    w.end()
    assert.deepEqual([await after(w, GAP - 1), await after(w, 1), await after(w, HOUR)], [0, 1, 1])
  })

  row('PEND-IDLE-ST-04', 'owner Stop during the reads', '(dd5a24e8) the reads in flight, a turn starts and the owner stops it: no reminder, even an hour later (the Stop is not undone)', async () => {
    const w = await fresh()
    const release = w.holdReads()
    w.turn(['user'])
    await w.tick(GAP)
    w.begin([OTHER_NOTICE])
    release()
    await w.tick(1_000)
    w.end(R.reason.stopped)
    assert.deepEqual([await sent(w), await after(w, GAP), await after(w, HOUR)], [0, 0, 0])
  })

  row('PEND-IDLE-ST-05', 'teardown', 'the module registers a disposer through agentCtx.effect; disposed after a work turn end, nothing is sent after the gap', async () => {
    const w = await fresh()
    assert.ok(w.disposers.length > 0, 'no disposer registered through agentCtx.effect')
    w.turn(['user'])
    w.dispose()
    assert.equal(await after(w, HOUR), 0)
  })
}
