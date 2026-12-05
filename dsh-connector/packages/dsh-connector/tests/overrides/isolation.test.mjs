/**
 * Isolation and fail-open / fail-closed (design note "Validation and isolation"): a hook fails when it
 * throws, rejects, outlives the hook timeout or returns a value that fails the checks, or when a
 * replacement calls `next` twice. `failure: 'open'` (the default) skips the failing step: `before` keeps
 * the previous arguments, `after` the previous answer, a failed replacement answers the built-in's
 * result (running it if `next` had not run); `'closed'` answers `operation-failed`. A stage failure
 * never blocks the start, whatever the policy. Failures are logged with codes only.
 * Techniques: Decision Table (hook × failure kind × policy; replacement × next state × policy; stage
 * × kind × policy), Boundary Value Analysis (a hook just inside / outside the hook timeout).
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, OVERRIDE, WAIT } from './constants.mjs'
import {
  FAILURE_KIND, P, afterName, tagBefore, assertOperationFailed, beforeName, failing, overrideCase, overridesWorld, sleep, staging, startArgs, wrapping,
} from './world.mjs'

const ID = Object.freeze({ wrap: 'OVR-ISO-DT-WRAP', replace: 'OVR-ISO-DT-REPLACE', stage: 'OVR-ISO-DT-STAGE', bva: 'OVR-ISO-BVA', log: 'OVR-ISO-LOG' })
const { named, start } = FIXTURE.tool
const NAME = FIXTURE.name
const ARGS = Object.freeze({ name: NAME })
const POLICIES = Object.freeze([undefined, OVERRIDE.failure.open, OVERRIDE.failure.closed])
const policyLabel = (policy) => policy ?? 'default (open)'
const failsClosed = (policy) => policy === OVERRIDE.failure.closed
const withPolicy = (policy) => (policy === undefined ? {} : { failure: policy })
/** What a failing hook of each kind returns when the kind is `invalid`: a value K1 refuses. */
const INVALID = Object.freeze({ before: Object.freeze({ name: 5 }), after: Object.freeze({ ok: true }), replace: Object.freeze({ ok: true, name: 5 }) })

/**
 * alpha (outer) has one failing hook of `hook`; beta (inner) wraps with working before and after
 * hooks, so a skipped step shows as a missing mark while beta's marks stay.
 */
async function failingWrap(t, sdk, hook, kind, policy) {
  const world = await overridesWorld(t, sdk)
  const alpha = await world.add(FIXTURE.pkg.alpha, (c) => [{ tool: named, [hook]: failing(world, hook, c.namespace, kind, INVALID[hook]), ...withPolicy(policy) }])
  const beta = await world.add(FIXTURE.pkg.beta, (c) => [wrapping(world, c.namespace)])
  return { world, alpha, beta, answer: await world.answer(named, ARGS) }
}

/** A replacement of set_name scripted by `script(next)`. */
async function replacedBy(t, sdk, policy, script) {
  const world = await overridesWorld(t, sdk)
  await world.add(FIXTURE.pkg.alpha, () => [{ tool: named, replace: (args, call, next) => script(next), ...withPolicy(policy) }])
  return { world, answer: await world.answer(named, ARGS) }
}

const secretError = () => new Error(FIXTURE.secret)
/** DT over a replacement: [label, script(next)]. Every row is a hook failure. */
const REPLACEMENTS = Object.freeze([
  ['throws before next', () => { throw secretError() }],
  ['rejects before next', async () => { throw secretError() }],
  ['throws after next ran', async (next) => { await next(); throw secretError() }],
  ['answers an invalid answer after next ran', async (next) => { await next(); return INVALID.replace }],
  ['answers an invalid answer without next', async () => INVALID.replace],
  ['hangs without next', () => new Promise(() => {})],
  ['hangs after next ran', async (next) => { await next(); return new Promise(() => {}) }],
  ['calls next twice', async (next) => { await next(); return next() }],
])

forEachVersion((sdk) => {
  for (const hook of ['before', 'after']) {
    for (const kind of Object.values(FAILURE_KIND)) {
      for (const policy of POLICIES) {
        const outcome = failsClosed(policy) ? 'operation-failed' : `the ${hook === 'before' ? 'arguments' : 'answer'} of the step before it; the other override still applies`
        overrideCase(sdk, ID.wrap, `${hook} ${kind} ${policyLabel(policy)}`, `${hook} ${kind}, failure ${policyLabel(policy)} → ${outcome}`, async (t) => {
          const { world, beta, answer } = await failingWrap(t, sdk, hook, kind, policy)
          if (failsClosed(policy)) return assertOperationFailed(answer)
          const inner = beforeName(NAME, beta.namespace)
          assert.deepEqual(world.ports.setNames, [{ principalKey: P.principalKey, name: inner }])
          assert.deepEqual(answer, { ok: true, name: afterName(inner, beta.namespace) })
        })
      }
    }
  }

  for (const [label, script] of REPLACEMENTS) {
    for (const policy of POLICIES) {
      const outcome = failsClosed(policy) ? 'operation-failed' : 'the built-in\'s answer, the built-in run exactly once'
      overrideCase(sdk, ID.replace, `${label} ${policyLabel(policy)}`, `a replacement that ${label}, failure ${policyLabel(policy)} → ${outcome}`, async (t) => {
        const { world, answer } = await replacedBy(t, sdk, policy, script)
        if (failsClosed(policy)) return assertOperationFailed(answer)
        assert.deepEqual(answer, { ok: true, name: NAME })
        assert.equal(world.ports.setNames.length, 1, 'built-in runs: ' + JSON.stringify(world.ports.setNames))
      })
    }
  }

  for (const kind of [FAILURE_KIND.throws, FAILURE_KIND.rejects, FAILURE_KIND.hangs]) {
    for (const policy of POLICIES) {
      overrideCase(sdk, ID.stage, `${kind} ${policyLabel(policy)}`, `an afterManaged stage that ${kind}, failure ${policyLabel(policy)} → the start still answers ok, managed, its first message sent; the next override's stage still runs`, async (t) => {
        const world = await overridesWorld(t, sdk)
        const alpha = await world.add(FIXTURE.pkg.alpha, (c) => [{ tool: start, stages: { [OVERRIDE.stage.afterManaged]: failing(world, OVERRIDE.stage.afterManaged, c.namespace, kind) }, ...withPolicy(policy) }])
        const beta = await world.add(FIXTURE.pkg.beta, (c) => [staging(world, c.namespace)])
        const answer = await world.answer(start, startArgs())
        assert.deepEqual([answer.ok, answer.managed], [true, true], JSON.stringify(answer))
        assert.deepEqual(world.ports.firstMessages, [answer.sessionId])
        assert.deepEqual(world.trace(), [OVERRIDE.stage.afterManaged + ':' + alpha.namespace, OVERRIDE.stage.afterManaged + ':' + beta.namespace])
      })
    }
  }

  overrideCase(sdk, ID.bva, 'inside the timeout', 'before and after hooks that answer after a short delay, well inside the hook timeout, still apply', async (t) => {
    const world = await overridesWorld(t, sdk)
    const { namespace } = await world.add(FIXTURE.pkg.alpha, (c) => {
      const tagged = wrapping(world, c.namespace)
      return [{ ...tagged, before: async (...a) => { await sleep(WAIT.quickHookMs); return tagged.before(...a) }, after: async (...a) => { await sleep(WAIT.quickHookMs); return tagged.after(...a) } }]
    })
    assert.deepEqual(await world.answer(named, ARGS), { ok: true, name: afterName(beforeName(NAME, namespace), namespace) })
  })

  overrideCase(sdk, ID.bva, 'outside the timeout', 'a before hook that answers only after the hook timeout fails (open: skipped); the call is answered before the late answer, which changes nothing', async (t) => {
    const world = await overridesWorld(t, sdk)
    const late = WAIT.hookTimeoutMs * 3
    await world.add(FIXTURE.pkg.alpha, () => [{ tool: named, before: async (args) => { await sleep(late); return { ...args, name: FIXTURE.inner } } }])
    const began = Date.now()
    assert.deepEqual(await world.answer(named, ARGS), { ok: true, name: NAME })
    assert.ok(Date.now() - began < late, 'the call waited for the late hook')
    await sleep(late)
    assert.deepEqual(world.ports.setNames.map((s) => s.name), [NAME], 'the late answer reached the built-in')
  })

  overrideCase(sdk, ID.bva, 'one budget per call', 'the hook timeout is one budget from the call\'s start: two before hooks each taking 60 % of it → the first applies, the second runs out of the budget (open: skipped)', async (t) => {
    const world = await overridesWorld(t, sdk)
    const slow = (w, ns) => {
      const tagged = tagBefore(w, ns)
      return [{ tool: named, before: async (...a) => { await sleep(WAIT.hookTimeoutMs * 0.6); return tagged(...a) } }]
    }
    const alpha = await world.add(FIXTURE.pkg.alpha, (c) => slow(world, c.namespace))
    await world.add(FIXTURE.pkg.beta, (c) => slow(world, c.namespace))
    assert.deepEqual(await world.answer(named, ARGS), { ok: true, name: beforeName(NAME, alpha.namespace) })
  })

  overrideCase(sdk, ID.replace, 'late next', 'a replacement that outlives the budget and calls next afterwards (open): the built-in runs once, as the fallback; the late next never runs it again', async (t) => {
    const late = Promise.withResolvers()
    const { world, answer } = await replacedBy(t, sdk, undefined, async (next) => {
      await sleep(WAIT.hookTimeoutMs * 2)
      late.resolve(next().then(() => 'ran', () => 'refused'))
      return new Promise(() => {})
    })
    assert.deepEqual(answer, { ok: true, name: NAME })
    assert.equal(await (await late.promise), 'refused')
    assert.equal(world.ports.setNames.length, 1, 'the late next ran the built-in')
  })

  overrideCase(sdk, ID.replace, 'next after settling', 'a replacement that answers without next and keeps it: calling it after the replacement settled is refused and never runs the built-in', async (t) => {
    let kept
    const { world, answer } = await replacedBy(t, sdk, undefined, async (next) => { kept = next; return { ok: true, name: FIXTURE.inner } })
    assert.deepEqual(answer, { ok: true, name: FIXTURE.inner })
    await assert.rejects(Promise.resolve().then(() => kept()))
    assert.deepEqual(world.ports.setNames, [])
  })

  overrideCase(sdk, ID.log, 'codes only', 'a failing hook is logged naming its override; no log line carries the arguments, the answer or the thrown text', async (t) => {
    const world = await overridesWorld(t, sdk)
    const c = await world.add(FIXTURE.pkg.alpha, (contributor) => [{
      tool: named,
      before: failing(world, 'before', contributor.namespace, FAILURE_KIND.throws),
      after: failing(world, 'after', contributor.namespace, FAILURE_KIND.invalid, INVALID.after),
    }])
    const before = world.logs.length
    const marker = FIXTURE.secret + '-name'
    await world.answer(named, { name: marker })
    const lines = world.logs.slice(before)
    assert.ok(lines.some((l) => l.text.includes(c.idOf(named)) || l.text.includes(c.namespace)), 'no log line names the failing override: ' + JSON.stringify(lines))
    for (const l of world.logs) assert.ok(!l.text.includes(FIXTURE.secret), 'leaked into the log: ' + l.text)
  })
})
