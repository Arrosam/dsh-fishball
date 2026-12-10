/**
 * A stalled shadow (a plugin tool registered under a built-in name) and the owner's timeout rules of 2026-12-10,
 * which replace ARCH §3.3's deferred timeout counting:
 * 1. a timed-out shadow call answers contributor-failed and is counted as a quarantine failure at that moment;
 * 2. its execute finishing later (success or failure) re-counts nothing, resets nothing, and a late success is
 *    not a success;
 * 3. a timed-out call keeps its contributor in-flight slot until its execute really finishes;
 * 4. with every slot held by calls already past their timeout, a new call is refused queue-full at once and
 *    counted as a failure;
 * 5. a quarantined package's shadow is withdrawn and the built-in served at once, while its executes still hang;
 * 6. the timed-out call itself never falls back to the built-in.
 * Each shadow declares a short `limits.timeoutMs` (the 30 s ceiling scaled down) and a "late" execute finishes
 * after it by a margin (the ~35 s against 30 s of the owner's example).
 * Techniques: State Transition (shadowed → quarantined → built-in; reload with hung executes), Boundary Value
 * Analysis (the 4th / 5th counted failure; the 16th / 17th call in flight; window successes at the most that keep
 * 5 failures in the last 10), Equivalence Partitioning (never finishes / late success / late failure).
 */
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, K1, K2, QUARANTINING_FAILURES, SHADOWING } from './constants.mjs'
import { assertAccepted, eventually, groupOf, ok, shadowCase, shadowWorld } from './world.mjs'

const ID = Object.freeze({ hung: 'OVR-STALL-ST', late: 'OVR-STALL-LATE', flight: 'OVR-STALL-FLIGHT', zombie: 'OVR-STALL-ZOMBIE' })
const { CALL_CODE, TOOL_LIMITS, QUARANTINE } = K2
const { named } = FIXTURE.tool
const ARGS = Object.freeze({ name: FIXTURE.name })
const BOUND = TOOL_LIMITS.contributorInFlightCalls
/** Harness timing: the shadow's declared timeout and how long after it a late execute finishes. */
const STALL = Object.freeze({ timeoutMs: 100, lateMarginMs: 300 })
const LATE_MS = STALL.timeoutMs + STALL.lateMarginMs
const throwing = () => { throw new Error(FIXTURE.marker) }
/** Lets settled promises run their callbacks. */
const drainQueue = () => new Promise((resolve) => setImmediate(resolve))
const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))

forEachVersion((sdk) => {
  /**
   * Alpha with a shadow of set_name declaring STALL.timeoutMs (and, with `k2`, a K2 tool of the same package at the
   * ceiling timeout). `hang` is the "never" an execute waits on: it settles only in the case's cleanup, which is
   * registered before the world's so the world closes with no execute left waiting.
   */
  async function stalling(t, { k2 = false } = {}) {
    const hang = Promise.withResolvers()
    t.after(() => hang.resolve(ok()))
    const world = await shadowWorld(t, sdk)
    const c = await world.add(FIXTURE.pkg.alpha, {
      shadows: (x) => [x.definition(named, { limits: { timeoutMs: STALL.timeoutMs } })],
      tools: (x) => (k2 ? [x.definition(FIXTURE.local)] : []),
    })
    assertAccepted(c)
    return { world, c, hang: hang.promise }
  }

  /** set_name is still exposed as alpha's shadow (tools/list). */
  async function assertShadowed(world, c, label) {
    const entry = await world.entry(named)
    assert.equal(entry?._meta?.[K2.CONTRIBUTOR_META_KEY]?.plugin, c.pkg, label + ': set_name is no longer alpha\'s shadow: ' + JSON.stringify(entry))
  }

  /** set_name is the built-in again: listed as K1 defines it, a call runs the built-in only, alpha's row quarantined. */
  async function assertBuiltInServes(world, c, label) {
    assert.deepEqual(await world.entry(named), K1.toolDefinition(named), label + ': tools/list does not hold the built-in')
    const [calls, sets] = [c.calls.length, world.ports.setNames.length]
    const answer = await world.answer(named, ARGS)
    assert.equal(world.ports.setNames.length, sets + 1, label + ': the built-in did not run: ' + JSON.stringify(answer))
    assert.equal(c.calls.length, calls, label + ': alpha\'s execute ran')
    assert.deepEqual(answer, await world.builtInAnswer(named, ARGS), label + ': not the built-in\'s answer')
    assert.ok(groupOf(world, named)?.some(([plugin, state]) => plugin === c.pkg && state === SHADOWING.state.quarantined), label + ': alpha is not quarantined: ' + JSON.stringify(groupOf(world, named)))
  }

  /** One set_name call that reaches alpha's execute and times out: contributor-failed, the built-in not run. */
  async function assertTimesOut(world, c, label) {
    const [calls, sets] = [c.callsOf(named).length, world.ports.setNames.length]
    const answer = await world.answer(named, ARGS)
    assert.equal(c.callsOf(named).length, calls + 1, label + ': the call did not reach alpha\'s execute')
    assert.equal(answer?.code, CALL_CODE.contributorFailed, label + ': ' + JSON.stringify(answer))
    assert.equal(world.ports.setNames.length, sets, label + ': the timed-out call fell back to the built-in')
  }

  /** A late execute: finishes LATE_MS after it starts with `result()`; `finished` counts those that did. */
  function lateBehaviour(c, result) {
    const late = { finished: 0 }
    c.behaviour[named] = async () => {
      await delay(LATE_MS)
      late.finished++
      return result()
    }
    return late
  }
  const lateSuccess = (c) => lateBehaviour(c, () => ok({ [FIXTURE.served]: c.pkg }))
  async function waitFinished(late, n) {
    await eventually(() => late.finished === n, n + ' late executes finished')
    await drainQueue()
  }

  // ---- A: execute never finishes ----
  shadowCase(sdk, ID.hung, 'never finishes', `execute never finishes: calls 1–${QUARANTINING_FAILURES - 1} time out (contributor-failed, no built-in) and set_name stays shadowed; call ${QUARANTINING_FAILURES} still reaches alpha and times out; call ${QUARANTINING_FAILURES + 1} is served by the built-in while every execute still hangs`, async (t) => {
    const { world, c, hang } = await stalling(t)
    c.behaviour[named] = () => hang
    for (let i = 1; i < QUARANTINING_FAILURES; i++) {
      await assertTimesOut(world, c, 'call ' + i)
      await assertShadowed(world, c, 'after ' + i + ' timeouts')
    }
    await assertTimesOut(world, c, 'call ' + QUARANTINING_FAILURES)
    await assertBuiltInServes(world, c, 'call ' + (QUARANTINING_FAILURES + 1))
  })

  // ---- B: execute finishes late ----
  shadowCase(sdk, ID.late, 'late success, no waiting', `execute succeeds ${LATE_MS} ms after it starts (timeout ${STALL.timeoutMs} ms): each call answers contributor-failed before its own execute finishes; call ${QUARANTINING_FAILURES} quarantines at once (before its late success) and the late successes landing afterwards change nothing`, async (t) => {
    const { world, c } = await stalling(t)
    const late = lateSuccess(c)
    for (let i = 1; i <= QUARANTINING_FAILURES; i++) {
      await assertTimesOut(world, c, 'call ' + i)
      assert.ok(late.finished < i, 'call ' + i + ' waited for its execute to finish')
    }
    assert.ok(late.finished < QUARANTINING_FAILURES, 'harness: the last late execute already finished')
    await assertBuiltInServes(world, c, 'before the last late success')
    await waitFinished(late, QUARANTINING_FAILURES)
    await assertBuiltInServes(world, c, 'after every late success')
  })

  // Window boundary: were late successes counted, 4 × (failure, success) + S successes + 1 failure would hold only 4
  // failures in the last 10 once S ≥ 2; uncounted, all 5 failures stay in the last 10 up to S = windowOutcomes − 5.
  // S at that maximum separates the two.
  const S = QUARANTINE.windowOutcomes - QUARANTINING_FAILURES
  shadowCase(sdk, ID.late, 'late success is not a success', `${QUARANTINING_FAILURES - 1} timeouts whose executes then succeed (all landed), ${S} successful calls, then one more timeout → quarantined: the late successes were not counted`, async (t) => {
    const { world, c } = await stalling(t)
    const late = lateSuccess(c)
    for (let i = 1; i < QUARANTINING_FAILURES; i++) await assertTimesOut(world, c, 'timeout ' + i)
    await waitFinished(late, QUARANTINING_FAILURES - 1)
    await assertShadowed(world, c, 'after the late successes')
    delete c.behaviour[named]
    for (let i = 1; i <= S; i++) assert.equal((await world.answer(named, ARGS)).ok, true, 'success ' + i)
    await assertShadowed(world, c, 'after ' + S + ' successes')
    lateSuccess(c)
    await assertTimesOut(world, c, 'timeout ' + QUARANTINING_FAILURES)
    await assertBuiltInServes(world, c, 'after it')
  })

  shadowCase(sdk, ID.late, 'late failure not re-counted', `${QUARANTINING_FAILURES - 1} timeouts whose executes then fail (all landed) → still shadowed: call ${QUARANTINING_FAILURES} reaches alpha, times out and quarantines; call ${QUARANTINING_FAILURES + 1} is the built-in`, async (t) => {
    const { world, c } = await stalling(t)
    const late = lateBehaviour(c, throwing)
    for (let i = 1; i < QUARANTINING_FAILURES; i++) await assertTimesOut(world, c, 'call ' + i)
    await waitFinished(late, QUARANTINING_FAILURES - 1)
    await assertShadowed(world, c, 'after the late failures')
    await assertTimesOut(world, c, 'call ' + QUARANTINING_FAILURES)
    await assertBuiltInServes(world, c, 'call ' + (QUARANTINING_FAILURES + 1))
  })

  // ---- C: a timed-out call keeps its in-flight slot until its execute finishes ----
  // Z zombies leave room for one refused call before quarantine, should a refusal be counted.
  const Z = QUARANTINING_FAILURES - 2
  shadowCase(sdk, ID.flight, 'zombies hold slots', `${Z} timed-out shadow calls still hanging + ${BOUND - Z - 1} held K2 calls: one more call is accepted (the ${BOUND}th slot), the next is refused queue-full without reaching execute; once one hung execute finishes, a call is accepted again`, async (t) => {
    const { world, c, hang } = await stalling(t, { k2: true })
    const zombies = []
    c.behaviour[named] = () => {
      const z = Promise.withResolvers()
      zombies.push(z)
      return Promise.race([z.promise, hang])
    }
    const timedOut = await Promise.all(times(Z, () => world.answer(named, ARGS)))
    assert.deepEqual(timedOut.map((a) => a.code), times(Z, () => CALL_CODE.contributorFailed))
    assert.equal(zombies.length, Z)
    await assertShadowed(world, c, 'after ' + Z + ' timeouts')

    const k2 = c.publicName()
    const hold = Promise.withResolvers()
    c.behaviour[FIXTURE.local] = () => Promise.race([hold.promise, hang])
    const held = []
    /** Starts K2 calls until `n` have reached execute. */
    async function reach(n) {
      while (held.length < n) held.push(world.answer(k2, ARGS))
      await eventually(() => c.callsOf(FIXTURE.local).length === n, n + ' K2 calls reached execute')
    }
    try {
      await reach(BOUND - Z - 1)
      await reach(BOUND - Z)
      const refused = await world.answer(k2, ARGS)
      assert.equal(refused.code, CALL_CODE.queueFull, `call ${BOUND + 1} with ${Z} zombies in flight: ` + JSON.stringify(refused))
      assert.equal(c.callsOf(FIXTURE.local).length, BOUND - Z, 'the refused call reached execute')

      zombies[0].resolve(ok({ [FIXTURE.served]: c.pkg }))
      await drainQueue()
      await reach(BOUND - Z + 1)
    } finally {
      hold.resolve(ok())
    }
    for (const reply of held) assert.equal((await reply).ok, true)
  })

  // ---- D: quarantined with every slot a zombie ----
  shadowCase(sdk, ID.zombie, 'built-in while zombies hang', `${BOUND} concurrent calls whose executes never finish all time out (contributor-failed, no built-in) → quarantined; the built-in then serves at once, ${BOUND + 1} concurrent calls included, while the ${BOUND} executes still hang`, async (t) => {
    const { world, c, hang } = await stalling(t)
    c.behaviour[named] = () => hang
    const answers = await Promise.all(times(BOUND, () => world.answer(named, ARGS)))
    assert.deepEqual(answers.map((a) => a.code), times(BOUND, () => CALL_CODE.contributorFailed))
    assert.equal(c.callsOf(named).length, BOUND)
    assert.equal(world.ports.setNames.length, 0, 'a timed-out call fell back to the built-in')
    await assertBuiltInServes(world, c, 'after the timeouts')
    const started = performance.now()
    const more = await Promise.all(times(BOUND + 1, () => world.answer(named, ARGS)))
    assert.ok(performance.now() - started < STALL.timeoutMs, 'the built-in calls waited on the hung executes')
    assert.deepEqual(more.map((a) => a.ok), times(BOUND + 1, () => true), JSON.stringify(more.find((a) => !a.ok)))
    assert.equal(c.callsOf(named).length, BOUND, 'a built-in call reached alpha')
  })

  // ---- requirement 4: every slot held by a timed-out call, within one activation ----
  // In-flight slots are per activation (the K2 contract; the lead, 2026-12-10), so the slots are filled with overdue
  // calls without reaching quarantine by following each timeout with successes: F S S keeps at most 4 failures in any
  // 10 outcomes. The zombie that takes the last slot is followed by none: a success would find no free slot.
  const PATTERN = Object.freeze({ failure: 'F', success: 'S', successesPerTimeout: 2 })
  /** Counted failures among the last QUARANTINE.windowOutcomes of `outcomes`. */
  const windowFailures = (outcomes) => outcomes.slice(-QUARANTINE.windowOutcomes).filter((o) => o === PATTERN.failure).length
  /** The first counted refusal after `outcomes` that quarantines (failures > QUARANTINE.moreThanFailures). */
  function quarantiningRefusal(outcomes) {
    for (let q = 1; ; q++) if (windowFailures([...outcomes, ...times(q, () => PATTERN.failure)]) > QUARANTINE.moreThanFailures) return q
  }
  /**
   * `n` rounds of: one call that hangs forever, awaited until it times out, then (while a slot is free)
   * PATTERN.successesPerTimeout calls that succeed at once. Answers the counted outcomes, oldest first.
   */
  async function fillWithZombies(world, c, hang, n) {
    const outcomes = []
    for (let i = 1; i <= n; i++) {
      c.behaviour[named] = () => hang
      await assertTimesOut(world, c, 'zombie ' + i)
      outcomes.push(PATTERN.failure)
      delete c.behaviour[named]
      for (let s = 1; i < BOUND && s <= PATTERN.successesPerTimeout; s++) {
        assert.equal((await world.answer(named, ARGS)).ok, true, 'success ' + s + ' after zombie ' + i)
        outcomes.push(PATTERN.success)
      }
      assert.ok(windowFailures(outcomes) <= QUARANTINE.moreThanFailures, 'harness: the pattern would quarantine')
    }
    return outcomes
  }
  /** One call refused queue-full at once, without reaching execute. */
  async function assertRefusedAtOnce(world, c, label) {
    const [calls, started] = [c.calls.length, performance.now()]
    const answer = await world.answer(named, ARGS)
    assert.equal(answer.code, CALL_CODE.queueFull, label + ': ' + JSON.stringify(answer) + ' (' + (c.calls.length - calls) + ' new execute calls)')
    assert.ok(performance.now() - started < STALL.timeoutMs, label + ' was not refused at once')
    assert.equal(c.calls.length, calls, label + ' reached execute')
  }

  shadowCase(sdk, ID.zombie, 'queue-full counted', `${BOUND} rounds of (hung call timed out, ${PATTERN.successesPerTimeout} successes while a slot is free) → still shadowed with every slot a zombie; then each call is refused queue-full at once without reaching execute and counted: the refusal that puts the 5th failure in the last ${QUARANTINE.windowOutcomes} quarantines, and the next call is served by the built-in while the ${BOUND} executes still hang`, async (t) => {
    const { world, c, hang } = await stalling(t)
    const outcomes = await fillWithZombies(world, c, hang, BOUND)
    await assertShadowed(world, c, 'after ' + BOUND + ' zombies')
    const q = quarantiningRefusal(outcomes)
    for (let i = 1; i <= q; i++) {
      await assertRefusedAtOnce(world, c, 'refusal ' + i)
      if (i < q) await assertShadowed(world, c, 'after refusal ' + i)
    }
    await assertBuiltInServes(world, c, 'after refusal ' + q)
    assert.equal(c.callsOf(named).length, outcomes.length, 'a call after the zombies reached execute')
  })

  // Boundary: the slots are full, but one occupying call (a K2 call at the ceiling timeout) is not yet overdue, so a
  // refusal is not counted: a full window of refusals leaves the shadow exposed.
  shadowCase(sdk, ID.zombie, 'queue-full not counted', `${BOUND - 1} zombies (as above) + 1 K2 call held within its timeout → ${QUARANTINE.windowOutcomes} calls refused queue-full at once, none counted: set_name stays shadowed`, async (t) => {
    const { world, c, hang } = await stalling(t, { k2: true })
    await fillWithZombies(world, c, hang, BOUND - 1)
    const hold = Promise.withResolvers()
    c.behaviour[FIXTURE.local] = () => Promise.race([hold.promise, hang])
    const held = world.answer(c.publicName(), ARGS)
    try {
      await eventually(() => c.callsOf(FIXTURE.local).length === 1, 'the K2 call reached execute')
      for (let i = 1; i <= QUARANTINE.windowOutcomes; i++) await assertRefusedAtOnce(world, c, 'refusal ' + i)
      await assertShadowed(world, c, 'after ' + QUARANTINE.windowOutcomes + ' refusals')
    } finally {
      hold.resolve(ok())
    }
    assert.equal((await held).ok, true)
  })
})