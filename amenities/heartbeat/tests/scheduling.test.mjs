/**
 * Scheduling and delivery: the heartbeat row's timer and its sends, on the real row (index.js on a
 * Loader, fake core, fake clock; support/scenario.mjs). The timer arms at turn/end, clears at
 * turn/start, fires one interval after the last turn end (a late timer within 5000 ms is still sent,
 * later it is dropped with a warning), sends one notice per idle gap and stops at maxConsecutive
 * heartbeat turns in a row until a real turn. Only the manager session's turns count.
 *
 * Oracles: "a heartbeat" = one recorded manager.enqueueWake call; "no timer" = no notify over
 * TIME.silenceIntervals intervals of fake time.
 */
import assert from 'node:assert/strict'
import { HEARTBEAT, TIME, TURN } from './support/constants.mjs'
import { EDGE_MS, HALF_MS, HeartbeatScenarioHelper, INTERVAL_MS, ONE, ROOMY, assertNoticeShape, config, row, show } from './support/scenario.mjs'
import { NOTIFY_MODE } from './support/world.mjs'

const LIMIT = HEARTBEAT.limit

// HB-EP-01 / HB-BVA-05: both settings set; the firing edge; one notice per idle gap.
row('HB-EP-01', 4, 'both set: nothing before a first turn; a real turn arms one heartbeat at exactly the interval (none at interval - 1 ms), once per gap; no tools are declared', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  assert.ok(s.w.active(), 'the row is active')
  assert.ok(s.w.manager.setups.includes(HEARTBEAT.name), 'registered its X2 setup under fishball-heartbeat')
  await s.expectSilent('no turn end to measure from yet')
  assertNoticeShape(await s.expectEnabled('both set'))
  await s.expectSilent('one notify per idle gap: no retry while no turn follows')
  assert.deepEqual([...s.w.global.tools.keys()], [], 'never registered globally')
})

// HB-BVA-01 / HB-BVA-02: intervalSeconds min / max (max + 1 set live: binding.test.mjs HB-LC-BVA-01).
for (const p of [
  { part: 2, label: 'intervalSeconds 1 (min)', interval: LIMIT.intervalMin },
  { part: 3, label: 'intervalSeconds 2147483 (max)', interval: LIMIT.intervalMax },
]) {
  row('HB-BVA-01', p.part, `${p.label}: fires exactly interval after the turn end, not 1 ms before`, async (t) => {
    const s = await HeartbeatScenarioHelper.open(t, config(ROOMY, p.interval))
    await s.expectEnabled(p.label, p.interval * TIME.secondMs)
  })
}

// Below each minimum (maxConsecutive 1 and 2 are the limits of HB-ST-01 and the heartbeat walks).
for (const p of [
  { id: 'HB-BVA-01', part: 1, label: 'intervalSeconds 0', cfg: config(ROOMY, LIMIT.intervalMin - 1) },
  { id: 'HB-BVA-02', part: 1, label: 'maxConsecutive 0', cfg: config(LIMIT.maxMin - 1) },
]) {
  row(p.id, p.part, `${p.label} (below min) is refused: no tool, no heartbeat`, async (t) => {
    const s = await HeartbeatScenarioHelper.open(t, p.cfg)
    await s.expectInert(p.label)
  })
}

row('F07-4', 'cancel', 'new user turn at interval − 1 ms invalidates the gap; only its own end re-arms', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ONE))
  const start = s.lab.now()
  const old = await s.w.turn(TURN.real)
  await s.advance(INTERVAL_MS - EDGE_MS)
  const turn = await s.w.beginTurn(TURN.real)
  await s.advance(EDGE_MS)
  const oldDue = { elapsedMs: s.lab.now() - start, seq: old.seq, calls: s.w.notices.length }
  assert.deepEqual(s.w.notices, [])
  await s.advance(HALF_MS)
  const fresh = await turn.end()
  const notice = await s.expectFire()
  await s.expectSilent('no stale or duplicate submissions', INTERVAL_MS)
  t.diagnostic('F07-4 ' + show({ oldDue, newDueMs: notice.at - start, calls: s.w.notices.length, notice }))
  assert.equal(s.w.notices.length, ONE)
  assert.equal(notice.at - start, INTERVAL_MS + HALF_MS + INTERVAL_MS)
  assert.deepEqual(notice.payloadRef, { sessionId: s.w.session.id, turnEndSeq: fresh.seq })
})

row('HB-BVA-05', 3, 'no heartbeat while a turn is open: the timer is cleared at turn/start and re-armed at its turn/end', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  const turn = await s.w.beginTurn(TURN.real)
  await s.expectSilent('turn open')
  await turn.end()
  await s.expectFire(INTERVAL_MS, 're-armed at turn/end')
})

// HB-BVA-06: a late timer. Date jumps past the due time while no timer runs, then the timer runs.
for (const p of [
  { part: 1, lateMs: HEARTBEAT.lateToleranceMs, sent: true },
  { part: 2, lateMs: HEARTBEAT.lateToleranceMs + EDGE_MS, sent: false },
]) {
  row('HB-BVA-06', p.part, `a timer firing ${p.lateMs} ms after due: ${p.sent ? 'sent' : 'not sent, a warning logged, the next turn re-arms'}`, async (t) => {
    const s = await HeartbeatScenarioHelper.open(t, config(ROOMY))
    await s.w.turn(TURN.real)
    await s.advance(INTERVAL_MS - EDGE_MS)
    assert.deepEqual(s.w.notices, [], 'not due yet')
    const warnings = s.w.warnings().length
    await s.lab.jump(p.lateMs + EDGE_MS)
    if (p.sent) {
      assert.equal(s.w.notices.length, ONE, 'sent within the tolerance')
      return assertNoticeShape(s.w.notices[0])
    }
    assert.deepEqual(s.w.notices, [], 'dropped past the tolerance')
    assert.ok(s.w.warnings().length > warnings, 'a warning was logged: ' + show(s.w.logs.slice(-5)))
    await s.expectSilent('no retry for the dropped gap')
    await s.expectEnabled('the next turn end re-arms')
  })
}

// HB-EP-04: only the manager's session counts.
row('HB-EP-04', 1, 'another session\'s turns neither arm, clear, re-arm the timer nor reset the manager\'s count (max 1)', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ONE), { autoTurn: true })
  const other = s.w.otherLog()
  await s.w.turn(TURN.real, { log: other })
  await s.expectSilent('another session\'s turn arms nothing')
  await s.w.turn(TURN.real)
  await s.advance(HALF_MS)
  const turn = await s.w.beginTurn(TURN.real, other)
  await s.expectFire(HALF_MS, 'another session\'s open turn does not clear the timer (heartbeat 1 of 1)')
  await turn.end()
  await s.expectSilent('another session\'s real turn end neither re-arms nor resets the count')
})

// HB-ST-01: the walk to the limit, reset by a real turn.
row('HB-ST-01', 1, 'a real turn in the middle of the run resets the count (max 2: hb, real, hb, hb, then cool)', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(LIMIT.maxMin + 1), { autoTurn: true })
  await s.w.turn(TURN.real)
  await s.expectFire(INTERVAL_MS, 'hb 1')
  await s.advance(HALF_MS)
  await s.w.turn(TURN.real)
  await s.expectFire(INTERVAL_MS, 'hb 1 after the reset')
  await s.expectFire(INTERVAL_MS, 'hb 2 after the reset')
  await s.expectSilent('limit')
})

// HB-INT 2: a refused send (compaction on that cooling: cooling.test.mjs HB-CMP-DT 3/4, HB-CMP-ST 9/10).
row('HB-INT', 2, 'a rejected enqueue is logged as a warning, not retried, and the next turn end arms again', async (t) => {
  const s = await HeartbeatScenarioHelper.open(t, config(ROOMY), { notify: NOTIFY_MODE.reject })
  const before = s.w.warnings().length
  await s.expectEnabled('the attempt')
  assert.ok(s.w.warnings().length > before, 'a warning was logged: ' + show(s.w.logs.slice(-5)))
  assert.ok(s.w.active(), 'the row stays up')
  await s.expectSilent('no retry')
  await s.expectEnabled('armed again by the next turn end')
})
