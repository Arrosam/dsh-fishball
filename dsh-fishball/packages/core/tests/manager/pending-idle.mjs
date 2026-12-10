/**
 * PEND-IDLE: when the undecided-request reminder goes (wake-unified, the owner's rule of 2026-12-09, and
 * the wake idle trigger, the owner's directive of 2026-12-10: "不应该是回合结束 30s 后这种固定的机制，重新设计，
 * 改成只要会话是 idle 状态就发出", relayed by the lead with design docs/design/wake-idle-trigger). Black box
 * from those requirements only (the module's body was not read); what the reminder lists and when a turn
 * is a work turn are the PEND / PEND-WN rows'. Level: unit, over ./pending-world.mjs under MockTimers
 * (`w.tick` moves the fake clock; `w.settle(n, {idle: false})` waits without moving it, so the zero-delay
 * timer has not run yet).
 *
 * Requirements used (only these):
 * - the reminder of a work turn end goes as soon as the manager agent is idle after it: the agent reads
 *   `status === 'idle'` on the next timer tick (no fixed wait, not synchronously at turn/end);
 * - when the agent still reads 'running' right after turn/end, it waits for the agentCtx event
 *   'agent/status' {agent, status: 'idle'} of that same agent; another agent's idle event does not send it;
 * - a turn that starts first postpones it until idle after that turn (nothing mid-turn); not lost;
 * - a newer work turn end replaces it (one reminder, the newer turn's);
 * - an owner Stop (aborted, cause user) or teardown (disposed) turn end withdraws a pending one (not undone);
 * - a turn starting while its connector reads are in flight: nothing is sent then; it goes when idle after
 *   that turn, unless that turn was stopped by the owner;
 * - the module registers its disposer through agentCtx.effect; disposed, nothing more is sent.
 *
 * - (static) the reminder routes through fishball-shared/idle-wake: its module imports createIdleWake and the
 *   shared agent-idle helpers (agentIdle, onAgentIdle) and defines no gap of its own.
 *
 * Techniques: UC (-UC-01 the shared trigger), BVA (-BVA-01 0 ms after the turn end, not synchronously; -BVA-02 a 50 s turn: none mid-turn),
 * DT (-DT-01 how an intervening turn ended; -DT-02 the agent's status at turn/end × the 'agent/status' event),
 * ST (-ST-01 postponed, -ST-02 replaced, -ST-03 a turn during the reads, -ST-04 an owner Stop during the
 * reads, -ST-05 teardown).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { A, R, onePlan, pendRow as row, watched } from './pending-world.mjs'

const HOUR = 3_600_000
const OTHER_NOTICE = Object.freeze({ kind: R.notice, pluginId: R.otherNoticePlugin })
const QUIET = Object.freeze({ idle: false })
/** DSH may still read the agent running right after turn/end. */
const STILL_RUNNING = Object.freeze({ status: R.status.running })
/** Another live agent (a managed session's), with the manager's id even: only the same agent object counts. */
const OTHER_AGENT = Object.freeze({ id: 'fbtest-other-agent', session: { id: R.otherSession }, status: R.status.idle })

/** Notify calls so far, after letting the async work run (the clock does not move, no timer runs). */
async function sent(w) {
  await w.settle(0, QUIET)
  return w.notified.length
}
/** Moves the clock `ms` (0: only the due timers run) and answers the notify count. */
async function after(w, ms) {
  await w.tick(ms)
  return sent(w)
}
const fresh = () => watched([A], onePlan())
const keyOf = (w, seq) => assert.ok(w.notified[0].dedupeKey.includes(String(seq)), 'dedupeKey ' + w.notified[0].dedupeKey)

/** The shared trigger every persistent wake uses, and what the reminder takes from it. */
const SHARED = Object.freeze({ module: 'fishball-shared/idle-wake', names: Object.freeze(['createIdleWake', 'agentIdle', 'onAgentIdle']) })
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
/** A wait of its own: a *gapMs / *GapMs name or the retired 30 s literal. */
const OWN_GAP = /\b\w*[gG]apMs\b|\b30_?000\b/

export function registerPendingIdleCases() {
  row('PEND-IDLE-UC-01', 'shared trigger', '(new, wake idle trigger) the reminder module imports createIdleWake, agentIdle and onAgentIdle from \'fishball-shared/idle-wake\' and names no gap of its own (no *gapMs, no 30 000 ms)', () => {
    const code = stripComments(readFileSync(R.entry, 'utf8'))
    for (const name of SHARED.names) {
      assert.ok(new RegExp('import\\s*\\{[^}]*\\b' + name + '\\b[^}]*\\}\\s*from\\s*[\'"]' + SHARED.module + '[\'"]').test(code), name + ' is not imported from ' + SHARED.module)
    }
    assert.equal(code.match(OWN_GAP)?.[0] ?? null, null, 'a gap of its own')
  })

  row('PEND-IDLE-BVA-01', 'idle at once', '(updated, wake idle trigger) a work turn ends and the agent reads idle: not inside turn/end, one reminder on the next tick (0 ms, no wait), dedupeKey of that turn end; one only', async () => {
    const w = await fresh()
    const seq = w.turn(['user'])
    assert.deepEqual([await sent(w), await after(w, 0)], [0, 1])
    keyOf(w, seq)
    assert.equal(await after(w, HOUR), 1, 'one reminder per work turn end')
  })

  row('PEND-IDLE-BVA-02', 'mid-turn', '(updated, wake idle trigger) a work turn lasting 50 s: nothing while it runs; at its end the reminder on the next tick', async () => {
    const w = await fresh()
    w.begin(['user'])
    assert.equal(await after(w, 50_000), 0, 'sent mid-turn')
    w.end()
    assert.deepEqual([await sent(w), await after(w, 0)], [0, 1])
  })

  for (const [label, reason, kinds, expected] of [
    ['a completed notice-only turn: postponed, sent when idle after it', R.reason.completed, [OTHER_NOTICE], 1],
    ['the owner\'s Stop: withdrawn', R.reason.stopped, [OTHER_NOTICE], 0],
    ['the owner\'s Stop of a work turn: withdrawn', R.reason.stopped, ['user'], 0],
    ['teardown (disposed): withdrawn', R.reason.disposed, [OTHER_NOTICE], 0],
  ]) {
    row('PEND-IDLE-DT-01', label, `(updated, wake idle trigger) a work turn ends with the agent still running; 10 s later another turn runs 5 s and ends (agent idle): ${label}`, async () => {
      const w = await fresh()
      w.turn(['user'], R.reason.completed, w.managerSession, STILL_RUNNING)
      assert.equal(await after(w, 10_000), 0, 'sent while the agent read running')
      w.begin(kinds)
      await w.tick(5_000)
      w.end(reason)
      assert.deepEqual([await after(w, 0), await after(w, HOUR)], [expected, expected])
    })
  }

  const STATUS_ROWS = [
    { label: 'the agent reads idle at turn/end → the next tick', still: false, steps: [], expected: [1, 1] },
    { label: 'running at turn/end, no event an hour → nothing; then its idle event → sent', still: true, steps: [['none', 0], ['idle', 1]], expected: [0, 0, 1] },
    { label: 'running at turn/end, it reads idle without an event → nothing; its idle event → sent', still: true, steps: [['silentIdle', 0], ['idle', 1]], expected: [0, 0, 1] },
    { label: 'running at turn/end, the manager reads idle but only ANOTHER agent\'s idle event comes → nothing; then its own → sent', still: true, steps: [['silentIdle', 0], ['otherIdle', 0], ['idle', 1]], expected: [0, 0, 0, 1] },
    { label: 'running at turn/end, its own \'running\' event → nothing', still: true, steps: [['running', 0]], expected: [0, 0] },
    { label: 'running at turn/end, a turn opens, its idle event mid-turn → nothing; that turn ends idle → sent', still: true, steps: [['begin', 0], ['idle', 0], ['end', 1]], expected: [0, 0, 0, 1] },
  ]
  const STEP = {
    none: () => {},
    idle: (w) => w.status(R.status.idle),
    silentIdle: (w) => w.status(R.status.idle, { emit: false }),
    otherIdle: (w) => w.statusOf(OTHER_AGENT, R.status.idle),
    running: (w) => w.status(R.status.running),
    begin: (w) => w.begin([OTHER_NOTICE]),
    end: (w) => w.end(),
  }
  for (const { label, still, steps, expected } of STATUS_ROWS) {
    row('PEND-IDLE-DT-02', label, `(new, wake idle trigger) the agent's status at turn/end × 'agent/status' events: ${label}`, async () => {
      const w = await fresh()
      assert.ok(w.statusListeners.size > 0, 'no agent/status listener')
      w.turn(['user'], R.reason.completed, w.managerSession, still ? STILL_RUNNING : {})
      const counts = [await after(w, 0)]
      for (const [name] of steps) { STEP[name](w); counts.push(await after(w, name === 'none' ? HOUR : 0)) }
      if (!steps.length) counts.push(await after(w, HOUR))
      assert.deepEqual(counts, expected)
    })
  }

  row('PEND-IDLE-ST-01', 'postponed', '(updated, wake idle trigger) a work turn ends and a notice-only turn starts before the next tick: nothing while it runs (an hour); it ends → the work turn\'s reminder on the next tick (not lost)', async () => {
    const w = await fresh()
    const seq = w.turn(['user'])
    w.begin([OTHER_NOTICE])
    assert.equal(await after(w, HOUR), 0, 'sent mid-turn')
    w.end()
    assert.deepEqual([await sent(w), await after(w, 0)], [0, 1])
    keyOf(w, seq)
  })

  row('PEND-IDLE-ST-02', 'replaced', '(updated, wake idle trigger) work turn A ends with the agent running; work turn B ends at 10 s, idle: ONE reminder on the next tick, B\'s (dedupeKey of B\'s end), none for A later', async () => {
    const w = await fresh()
    w.turn(['user'], R.reason.completed, w.managerSession, STILL_RUNNING)
    assert.equal(await after(w, 10_000), 0)
    const seqB = w.turn(['schedule'])
    assert.deepEqual([await after(w, 0), await after(w, HOUR)], [1, 1])
    keyOf(w, seqB)
  })

  row('PEND-IDLE-ST-03', 'a turn during the reads', '(updated, wake idle trigger) idle, the reads start; a notice-only turn starts while they are in flight: nothing sent then (nor while it runs); it ends idle → the reminder on the next tick, once', async () => {
    const w = await fresh()
    const release = w.holdReads()
    w.turn(['user'])
    assert.equal(await after(w, 0), 0)
    assert.ok(w.calls.length > 0, 'the reads did not start once idle')
    w.begin([OTHER_NOTICE])
    release()
    assert.deepEqual([await sent(w), await after(w, HOUR)], [0, 0], 'sent while a turn is open')
    w.end()
    assert.deepEqual([await after(w, 0), await after(w, HOUR)], [1, 1])
  })

  row('PEND-IDLE-ST-04', 'owner Stop during the reads', '(dd5a24e8) the reads in flight, a turn starts and the owner stops it: no reminder, even an hour later (the Stop is not undone)', async () => {
    const w = await fresh()
    const release = w.holdReads()
    w.turn(['user'])
    await w.tick(0)
    w.begin([OTHER_NOTICE])
    release()
    await w.tick(1_000)
    w.end(R.reason.stopped)
    assert.deepEqual([await sent(w), await after(w, 0), await after(w, HOUR)], [0, 0, 0])
  })

  row('PEND-IDLE-ST-05', 'teardown', 'the module registers a disposer through agentCtx.effect; disposed after a work turn end, nothing is sent (nor on a later idle event)', async () => {
    const w = await fresh()
    assert.ok(w.disposers.length > 0, 'no disposer registered through agentCtx.effect')
    w.turn(['user'])
    w.dispose()
    assert.equal(await after(w, HOUR), 0)
    w.status(R.status.idle)
    assert.equal(await after(w, 0), 0)
  })
}
