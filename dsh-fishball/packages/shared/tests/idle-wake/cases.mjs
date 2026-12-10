/**
 * fishball-shared's `./idle-wake`: the one timer of every persistent Fishball wake (IW-R, the owner's
 * rule of 2026-12-09): fishball-taskboard's stops, fishball-core's undecided-request reminder and
 * fishball-heartbeat. Black box: the module is imported by its published name; the clock and timers are
 * the world's fakes (world.mjs); every expected value is in constants.mjs with its source. Each business
 * rule is one labelled table assertion.
 *
 * - IW-UC-01: the pinned exports, IDLE_WAKE exactly and deeply frozen, a frozen controller of six
 *   methods; it imports nothing;
 * - IW-UC-02: the timer handle is unref'd; a handle without unref works; the defaults (real timers,
 *   Date.now, no gap) wake a just-ended turn on the next tick, not synchronously;
 * - IW-BVA-01: the default gap (0): the next timer tick after the latest turn end, never inside
 *   turnEnded / request, a long-idle and a set-back clock;
 * - IW-BVA-02: idleDueAt;
 * - IW-BVA-03: a caller's own gap (the heartbeat's interval) on and beside its edge, capped when the
 *   clock was set back;
 * - IW-EP-01: request / turn-end order, absence, the default end instant, replacement, one fire per request;
 * - IW-DT-01: at the gap's end: requested? ended? open? idle? cancelled? disposed?;
 * - IW-DT-02: poke's conditions;
 * - IW-ST-01: request → turnStarted → turnEnded → fire, cancel, dispose, a second request;
 * - IW-ST-02: still() through the states after a firing;
 * - IW-ST-03: again() of a firing: the same payload after the next turn, unless requested or cancelled since;
 * - IW-DT-03: quiet();
 * - IW-EP-02: agentIdle(agent);
 * - IW-DT-04: onAgentIdle(agentCtx, agent, listener): the event it listens on, which payloads call it.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import * as subject from 'fishball-shared/idle-wake'
import { AGAIN, AGENT_IDLE, AT_DUE, CALLER_GAP_EDGES, DUE_AT, EXPORTS, NEXT_TICK, IDLE_WAKE_VALUE, METHODS, ON_AGENT_IDLE, PARTITIONS, POKE, QUIET, STILL, TRANSITIONS } from './constants.mjs'
import { runScript } from './world.mjs'
import { PublishedModule, assertDeepFrozen } from '../support/module.mjs'
import { assertTable } from '../support/table.mjs'

/** The real-timer row's patience: far above a 0 ms timer. */
const REAL_WAIT_MS = 2_000
const observe = (row) => {
  const { fires, counts } = runScript(row)
  return { counts, fires }
}

export function registerIdleWakeCases() {
  caseTest('IW-UC-01', 'module', `idle-wake exports ${EXPORTS.join(', ')}; IDLE_WAKE is {gapMs: 0, statusEvent: 'agent/status', idle: 'idle'}, deeply frozen; createIdleWake returns a frozen controller with ${METHODS.join(', ')}; it imports nothing`, () => {
    assert.deepEqual(EXPORTS.filter((name) => !(name in subject)), [])
    assert.deepEqual(subject.IDLE_WAKE, IDLE_WAKE_VALUE)
    assertDeepFrozen(subject.IDLE_WAKE, 'IDLE_WAKE')
    const wake = subject.createIdleWake({ onDue: () => {} })
    assert.equal(Object.isFrozen(wake), true)
    assert.deepEqual(METHODS.filter((name) => typeof wake[name] !== 'function'), [])
    wake.dispose()
    new PublishedModule('idle-wake').assertImportsNothing()
  })

  caseTest('IW-UC-02', 'timer handle and defaults', 'the timer handle is unref\'d; a plain handle (no unref) still fires; with the defaults a turn that just ended wakes on real timers on the next tick, not inside request()', async () => {
    const steps = [['end', 0], ['request', 'a'], ['advance', 0]]
    const unrefd = runScript({ steps })
    assert.deepEqual([unrefd.fires.length, unrefd.unrefs > 0], [1, true], 'unref\'d handle')
    assert.equal(runScript({ steps, plainHandles: true }).fires.length, 1, 'plain handle')
    let guard
    let synchronous = null
    const fired = await new Promise((resolve) => {
      let called = false
      const wake = subject.createIdleWake({ onDue: ({ payload }) => { called = true; wake.dispose(); resolve(payload) } })
      wake.turnEnded()
      wake.request('real')
      synchronous = called
      guard = setTimeout(() => { wake.dispose(); resolve(null) }, REAL_WAIT_MS)
    })
    clearTimeout(guard)
    assert.deepEqual([synchronous, fired], [false, 'real'])
  })

  caseTest('IW-BVA-01', 'next tick', 'with the default gap (0) a request and a turn end fire on the next timer tick (never synchronously), however long ago the turn ended or when the clock was set back; once', () =>
    assertTable(NEXT_TICK, observe))
  caseTest('IW-BVA-02', 'idleDueAt', 'idleDueAt(endedAt, gapMs) is endedAt + gapMs', () =>
    assertTable(DUE_AT, (row) => subject.idleDueAt(row.endedAt, row.gapMs)))
  caseTest('IW-BVA-03', 'caller gap', 'a caller-supplied gapMs (the heartbeat\'s interval) fires at endedAt + gapMs, not before (none at gap − 1 ms); a set-back clock waits at most the gap; a turn inside it restarts it', () =>
    assertTable(CALLER_GAP_EDGES, observe))

  caseTest('IW-EP-01', 'request and turn end', 'the order of request and turn end does not matter; no turn end → nothing; turnEnded() ends now; a newer request replaces the older; a request fires once', () =>
    assertTable(PARTITIONS, observe))

  caseTest('IW-DT-01', 'at due', 'on the next tick it fires only when requested, a turn ended, none open since, idle at that tick, not cancelled or disposed', () =>
    assertTable(AT_DUE, observe))
  caseTest('IW-DT-02', 'poke', 'poke fires a waiting request only with no timer pending, a request, a turn ended, no turn open and idle; no clock comparison (a set-back clock does not block it)', () =>
    assertTable(POKE, observe))

  caseTest('IW-ST-01', 'transitions', 'turnStarted withdraws a pending firing (nothing mid-turn) and keeps the request; the next turnEnded re-arms it; cancel and dispose withdraw', () =>
    assertTable(TRANSITIONS, observe))
  caseTest('IW-ST-02', 'still', 'still() is true only while not disposed, no turn started since the firing and idle', () =>
    assertTable(STILL, (row) => runScript(row).stills))
  caseTest('IW-ST-03', 'again', 'again() re-requests the fired payload (fires when next idle), unless request() or cancel() was called since that firing, or disposed', () =>
    assertTable(AGAIN, observe))
  caseTest('IW-DT-03', 'quiet', 'quiet() is true iff no turn is open, a turn has ended (at once with no gap; a caller gap since it passed) and the caller is idle', () =>
    assertTable(QUIET, (row) => runScript(row).quiets))
  caseTest('IW-EP-02', 'agentIdle', "agentIdle(agent) is true only for status 'idle' (not running, another case, missing status, no agent)", () =>
    assertTable(AGENT_IDLE, (row) => subject.agentIdle(row.agent)))
  caseTest('IW-DT-04', 'onAgentIdle', "onAgentIdle listens on 'agent/status' and calls the listener only for that same agent with status 'idle'", () =>
    assertTable(ON_AGENT_IDLE, (row) => {
      const listeners = []
      const names = []
      const agentCtx = { on: (name, fn) => { names.push(name); listeners.push(fn); return () => {} } }
      const agent = { id: 'fbtest-agent', status: 'idle' }
      const other = { id: 'fbtest-agent', status: 'idle' }
      let calls = 0
      subject.onAgentIdle(agentCtx, agent, () => { calls += 1 })
      assert.deepEqual(names, [IDLE_WAKE_VALUE.statusEvent], 'subscribed events')
      for (const [who, status] of row.events) for (const fn of listeners) fn({ agent: who === 'same' ? agent : other, status })
      return calls
    }))
}
