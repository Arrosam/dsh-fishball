/**
 * A shadow's call through the contributed-tool pipeline (ARCH §3.2, §3.3; host-services/overrides.d.ts v2): which
 * refusal codes it answers as they are, the built-in's argument advice, no argument-bytes cap, the drain on
 * withdrawal, the 30 s timeout counted as a failure at once (the owner, 2026-12-10: a late result re-counts nothing),
 * and the in-flight bound shared with the package's K2 tools. Each shadow-only rule is shown beside the K2 tool's unchanged rule.
 * Techniques: Decision Table (refusal code class × tool kind), Boundary Value Analysis (argument bytes at the 64 KiB
 * ceiling and one more; the 16th / 17th call in flight; the timeout at T − 1 and T; the timeout as the 4th / 5th
 * counted failure), State Transition (withdrawal and connector unload while a call runs; a timed-out call settling
 * later).
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, K1, K2, QUARANTINING_FAILURES, SHADOWING, WAIT } from './constants.mjs'
import { assertExposed, eventually, gate, ok, servedBy, shadowCase, shadowWorld, startArgs, withShadows } from './world.mjs'

const ID = Object.freeze({ code: 'OVR-CODE-DT', advice: 'OVR-ADVICE-EP', bytes: 'OVR-BYTES-BVA', drain: 'OVR-DRAIN-ST', time: 'OVR-TIME-BVA', flight: 'OVR-FLIGHT-BVA' })
const { CALL_CODE, TOOL_LIMITS, ABORT_REASON } = K2
const { named, start } = FIXTURE.tool
const ARGS = Object.freeze({ name: FIXTURE.name })
const throwing = () => { throw new Error(FIXTURE.marker) }
/** Lets settled promises run their callbacks (a real macrotask; the cases mock setTimeout only). */
const drainQueue = () => new Promise((resolve) => setImmediate(resolve))

/** Alpha with a shadow of set_name and a K2 tool; answers {world, c}. */
async function both(t, sdk) {
  const world = await shadowWorld(t, sdk)
  const c = await world.add(FIXTURE.pkg.alpha, { shadows: (x) => [x.definition(named)], tools: (x) => [x.definition(FIXTURE.local)] })
  return { world, c }
}
/** The two callable tools of `both`: the shadow under its bare name, the K2 tool under its public name. */
const KIND = Object.freeze({ shadow: { label: 'shadow', name: () => named, local: named }, k2: { label: 'K2 tool', name: (c) => c.publicName(), local: FIXTURE.local } })

/** Arguments whose JSON text is exactly `bytes` UTF-8 bytes. */
function argsOf(bytes) {
  const overhead = JSON.stringify({ [FIXTURE.padKey]: '' }).length
  return { [FIXTURE.padKey]: FIXTURE.padChar.repeat(bytes - overhead) }
}

forEachVersion((sdk) => {
  // ---- refusal codes: class × tool kind ----
  const PASSED = 'passed as it is'
  const FAILED = K1.REFUSAL.operationFailed
  for (const [cls, code, shadow, k2] of [
    ['declared', FIXTURE.declaredCode, PASSED, PASSED],
    ['K2 shared', FIXTURE.sharedCode, PASSED, PASSED],
    ...FIXTURE.k1Codes.map((code) => ['K1', code, PASSED, K2.SHARED_CODES.includes(code) ? PASSED : FAILED]),
    ...SHADOWING.connectorOnly.map((code) => ['connector-only', code, FAILED, FAILED]),
    ['undeclared, unknown', FIXTURE.undeclaredCode, FAILED, FAILED],
  ]) {
    for (const [kind, expected] of [[KIND.shadow, shadow], [KIND.k2, k2]]) {
      shadowCase(sdk, ID.code, `${cls} ${code} × ${kind.label}`, `a ${kind.label} answering {ok: false, code: ${code}, message} → ${expected === PASSED ? code + ' with its message' : expected}`, async (t) => {
        const { world, c } = await both(t, sdk)
        c.behaviour[kind.local] = () => ({ ok: false, code, message: FIXTURE.message })
        const answer = await world.answer(kind.name(c), ARGS)
        if (expected === PASSED) assert.deepEqual([answer.ok, answer.code, answer.message], [false, code, FIXTURE.message], JSON.stringify(answer))
        else assert.deepEqual([answer.ok, answer.code], [false, expected], JSON.stringify(answer))
      })
    }
  }

  // ---- the built-in's argument advice ----
  for (const [tool, part, args] of [
    [start, 'folder missing', (() => { const { folder, ...rest } = startArgs(); return rest })()],
    [start, 'folder not a string', startArgs({ folder: 1 })],
    [named, 'name missing', {}],
  ]) {
    shadowCase(sdk, ID.advice, `${tool}: ${part}`, `a shadow of ${tool} with the built-in's inputSchema refuses ${part} exactly as the built-in does (code and message, ${tool === start ? 'with the folder advice' : 'no advice'}); its execute does not run`, async (t) => {
      const world = await shadowWorld(t, sdk)
      const c = await world.add(FIXTURE.pkg.alpha, { shadows: (x) => [x.definition(tool, { inputSchema: K1.toolDefinition(tool).inputSchema })] })
      assert.equal(typeof c.shadows[0].dispose, 'function', 'the built-in\'s inputSchema was refused: ' + JSON.stringify(c.shadows[0]))
      const builtIn = await world.builtInAnswer(tool, args)
      assert.equal(builtIn.code, K1.REFUSAL.invalidArguments, 'harness: the built-in accepts ' + JSON.stringify(args))
      assert.deepEqual(await world.answer(tool, args), builtIn)
      assert.deepEqual(c.calls, [])
    })
  }

  // ---- argument bytes ----
  const ceiling = TOOL_LIMITS.ceiling.argumentBytes
  for (const [kind, bytes, refused] of [[KIND.shadow, ceiling, false], [KIND.shadow, ceiling + 1, false], [KIND.k2, ceiling, false], [KIND.k2, ceiling + 1, true]]) {
    shadowCase(sdk, ID.bytes, `${kind.label} ${bytes}`, `a ${kind.label} called with arguments of ${bytes} bytes (the 64 KiB ceiling${bytes > ceiling ? ' + 1' : ''}) → ${refused ? 'limit-exceeded, execute not called' : 'runs'}`, async (t) => {
      const { world, c } = await both(t, sdk)
      const answer = await world.answer(kind.name(c), argsOf(bytes))
      if (refused) assert.deepEqual([answer.code, c.calls.length], [CALL_CODE.limitExceeded, 0])
      else assert.deepEqual([answer, c.callsOf(kind.local).length], [servedBy(c), 1])
    })
  }

  // ---- withdrawal while a call runs ----
  /** A shadow call held in execute (`options`: gate's): {held, call, reply}. */
  async function heldCall(world, c, options) {
    const held = gate(options)
    c.behaviour[named] = held.behaviour
    const reply = world.answer(named, ARGS)
    const call = await held.reached
    delete c.behaviour[named]
    return { held, call, reply }
  }
  for (const [part, withdraw, after] of [
    ['disposed', (world, c) => c.shadows[0].dispose(), null],
    ['plugin reloaded', (world, c) => world.restart(c), 'self'],
  ]) {
    shadowCase(sdk, ID.drain, part, `a shadow ${part} while its call runs → the call is not aborted and answers its real result (not tool-withdrawn); new calls go to ${after === null ? 'the built-in' : 'the new registration'} at once`, async (t) => {
      const { world, cs: [c] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
      const { held, call, reply } = await heldCall(world, c)
      await withdraw(world, c)
      await assertExposed(world, named, after === null ? null : c)
      assert.equal(call.signal.aborted, false, 'the running call was aborted: ' + call.signal.reason)
      held.release(ok({ [FIXTURE.served]: FIXTURE.marker }))
      assert.deepEqual(await reply, { [FIXTURE.served]: FIXTURE.marker, ok: true })
    })
  }

  shadowCase(sdk, ID.drain, 'connector unloaded', 'the connector unloads while a shadow\'s call runs → the call is aborted (reason tool-withdrawn) and answers tool-withdrawn', async (t) => {
    const { world, cs: [c] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
    const { call, reply } = await heldCall(world, c)
    await world.disableConnector()
    assert.equal(call.signal.reason, ABORT_REASON.withdrawn)
    assert.equal((await reply).code, CALL_CODE.toolWithdrawn)
  })

  // ---- the 30 s timeout, counted as a failure at once (the owner, 2026-12-10) ----
  const timeoutMs = TOOL_LIMITS.ceiling.timeoutMs
  /**
   * `failures` counted failures, then one call held past the timeout; `settle` is what it resolves with
   * afterwards. Answers once the late result was taken in.
   */
  async function timedOut(t, world, c, failures, settle) {
    c.behaviour[named] = throwing
    for (let i = 1; i <= failures; i++) assert.equal((await world.answer(named, ARGS)).code, CALL_CODE.contributorFailed)
    t.mock.timers.enable({ apis: ['setTimeout'] })
    try {
      // The held execute keeps running past its abort, so it settles only with `settle`.
      const { held, call, reply } = await heldCall(world, c, { settleOnAbort: false })
      t.mock.timers.tick(timeoutMs - WAIT.tickMs)
      assert.equal(call.signal.aborted, false, 'aborted before the timeout')
      t.mock.timers.tick(WAIT.tickMs)
      assert.equal((await reply).code, CALL_CODE.contributorFailed, 'not answered contributor-failed at the timeout')
      held.release(settle)
      await drainQueue()
    } finally {
      t.mock.timers.reset()
    }
  }
  // Decision table: the late result (success / failure) × the timeout as the 4th or 5th counted failure. The timeout
  // is counted at once and the late result never, so only the failure count decides.
  for (const [result, settle] of [['succeeds', (c) => ok({ [FIXTURE.served]: c.pkg })], ['fails', () => FIXTURE.badResult]]) {
    for (const failures of [QUARANTINING_FAILURES - 2, QUARANTINING_FAILURES - 1]) {
      const quarantined = failures + 1 === QUARANTINING_FAILURES
      shadowCase(sdk, ID.time, `late ${result === 'succeeds' ? 'success' : 'failure'} after ${failures}`, `${failures} failures, then a call still running at ${timeoutMs} ms (answered contributor-failed, counted as failure ${failures + 1}) that later ${result} → the late result is not counted: ${quarantined ? 'the package is quarantined and the built-in exposed' : 'the shadow stays exposed'}`, async (t) => {
        const { world, cs: [c] } = await withShadows(t, sdk, [FIXTURE.pkg.alpha, [named]])
        await timedOut(t, world, c, failures, settle(c))
        delete c.behaviour[named]
        if (!quarantined) return assertExposed(world, named, c)
        await assertExposed(world, named, null)
        assert.equal(world.rows()[0].rows[0].state, SHADOWING.state.quarantined)
      }, { timeout: WAIT.ceilingTestMs })
    }
  }

  // ---- the in-flight bound ----
  const bound = TOOL_LIMITS.contributorInFlightCalls
  for (const kind of [KIND.shadow, KIND.k2]) {
    shadowCase(sdk, ID.flight, kind.label, `${bound} shadow calls of one package in flight → one more ${kind.label} call of that package gets queue-full; the ${bound} then finish`, async (t) => {
      const { world, c } = await both(t, sdk)
      const hold = Promise.withResolvers()
      c.behaviour[named] = () => hold.promise
      const replies = Array.from({ length: bound }, () => world.answer(named, ARGS))
      try {
        await eventually(() => c.callsOf(named).length === bound, 'every call reached execute')
        assert.equal((await world.answer(kind.name(c), ARGS)).code, CALL_CODE.queueFull)
        assert.equal(c.calls.length, bound, 'the refused call reached execute')
      } finally {
        hold.resolve(ok())
      }
      for (const reply of replies) assert.equal((await reply).ok, true)
    })
  }
})
