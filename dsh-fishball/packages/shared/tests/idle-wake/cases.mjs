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
 *   Date.now, the 30 s gap) wake a turn that ended a gap ago;
 * - IW-BVA-01: the gap from the latest turn end on and beside its edge (29 999 / 30 000 ms), a set-back
 *   clock capped at the gap, a custom gap;
 * - IW-BVA-02: idleDueAt;
 * - IW-EP-01: request / turn-end order, absence, the default end instant, replacement, one fire per request;
 * - IW-DT-01: at the gap's end: requested? ended? open? idle? cancelled? disposed?;
 * - IW-DT-02: poke's conditions;
 * - IW-ST-01: request → turnStarted → turnEnded → fire, cancel, dispose, a second request;
 * - IW-ST-02: still() through the states after a firing;
 * - IW-ST-03: again() of a firing: the same payload after the next turn, unless requested or cancelled since;
 * - IW-DT-03: quiet().
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import * as subject from 'fishball-shared/idle-wake'
import { AGAIN, AT_DUE, DUE_AT, EXPORTS, GAP_EDGES, IDLE_WAKE_VALUE, METHODS, PARTITIONS, POKE, QUIET, STILL, TRANSITIONS } from './constants.mjs'
import { runScript } from './world.mjs'
import { PublishedModule, assertDeepFrozen } from '../support/module.mjs'
import { assertTable } from '../support/table.mjs'

/** The real-timer row's patience: far below the gap, far above a 0 ms timer. */
const REAL_WAIT_MS = 2_000
const observe = (row) => {
  const { fires, counts } = runScript(row)
  return { counts, fires }
}

export function registerIdleWakeCases() {
  caseTest('IW-UC-01', 'module', `idle-wake exports ${EXPORTS.join(', ')}; IDLE_WAKE is {gapMs: 30000}, deeply frozen; createIdleWake returns a frozen controller with ${METHODS.join(', ')}; it imports nothing`, () => {
    assert.deepEqual(EXPORTS.filter((name) => !(name in subject)), [])
    assert.deepEqual(subject.IDLE_WAKE, IDLE_WAKE_VALUE)
    assertDeepFrozen(subject.IDLE_WAKE, 'IDLE_WAKE')
    const wake = subject.createIdleWake({ onDue: () => {} })
    assert.equal(Object.isFrozen(wake), true)
    assert.deepEqual(METHODS.filter((name) => typeof wake[name] !== 'function'), [])
    wake.dispose()
    new PublishedModule('idle-wake').assertImportsNothing()
  })

  caseTest('IW-UC-02', 'timer handle and defaults', 'the timer handle is unref\'d; a plain handle (no unref) still fires; with the defaults a turn that ended 30 s ago wakes at once on real timers', async () => {
    const steps = [['end', 0], ['request', 'a'], ['advance', IDLE_WAKE_VALUE.gapMs]]
    const unrefd = runScript({ steps })
    assert.deepEqual([unrefd.fires.length, unrefd.unrefs > 0], [1, true], 'unref\'d handle')
    assert.equal(runScript({ steps, plainHandles: true }).fires.length, 1, 'plain handle')
    let guard
    const fired = await new Promise((resolve) => {
      const wake = subject.createIdleWake({ onDue: ({ payload }) => { wake.dispose(); resolve(payload) } })
      wake.turnEnded(Date.now() - IDLE_WAKE_VALUE.gapMs)
      wake.request('real')
      guard = setTimeout(() => { wake.dispose(); resolve(null) }, REAL_WAIT_MS)
    })
    clearTimeout(guard)
    assert.equal(fired, 'real')
  })

  caseTest('IW-BVA-01', 'gap edges', 'a request fires when the gap since the latest turn end has passed: none at 29 999 ms, the wake at 30 000 ms; a set-back clock waits at most the gap', () =>
    assertTable(GAP_EDGES, observe))
  caseTest('IW-BVA-02', 'idleDueAt', 'idleDueAt(endedAt, gapMs) is endedAt + gapMs', () =>
    assertTable(DUE_AT, (row) => subject.idleDueAt(row.endedAt, row.gapMs)))

  caseTest('IW-EP-01', 'request and turn end', 'the order of request and turn end does not matter; no turn end → nothing; turnEnded() ends now; a newer request replaces the older; a request fires once', () =>
    assertTable(PARTITIONS, observe))

  caseTest('IW-DT-01', 'at due', 'at the gap\'s end it fires only when requested, a turn ended, none open since, idle, not cancelled or disposed', () =>
    assertTable(AT_DUE, observe))
  caseTest('IW-DT-02', 'poke', 'poke fires a waiting request only with no timer pending, a request, no turn open, the gap passed and idle', () =>
    assertTable(POKE, observe))

  caseTest('IW-ST-01', 'transitions', 'turnStarted stops the countdown and keeps the request; turnEnded restarts it from that end; cancel and dispose withdraw', () =>
    assertTable(TRANSITIONS, observe))
  caseTest('IW-ST-02', 'still', 'still() is true only while not disposed, no turn started since the firing and idle', () =>
    assertTable(STILL, (row) => runScript(row).stills))
  caseTest('IW-ST-03', 'again', 'again() re-requests the fired payload for after the next turn end + gap, unless request() or cancel() was called since that firing', () =>
    assertTable(AGAIN, observe))
  caseTest('IW-DT-03', 'quiet', 'quiet() is true iff no turn is open, a turn has ended, the gap since it has passed and the caller is idle', () =>
    assertTable(QUIET, (row) => runScript(row).quiets))
}
