/**
 * Loop protection (design note "Loop protection"): code running inside a hook carries an async-context
 * mark, and a core tool reached in-process from inside a hook (a before, after, replacement or stage)
 * runs without overrides. The mark stays with that hook: a call made outside it, even while it runs,
 * and any later call are hooked as usual. (`next` at most once is isolation.test.mjs's.)
 * Techniques: Equivalence Partitioning (where the inner call starts; same tool / another tool),
 * State Transition (outside → inside a hook → outside).
 */
import assert from 'node:assert/strict'
import { forEachVersion } from 'dsh-connector-test-helpers/cases'
import { FIXTURE, OVERRIDE } from './constants.mjs'
import { afterName, beforeName, gate, overrideCase, overridesWorld, startArgs, tagAfter, tagBefore, wrapping } from './world.mjs'

const ID = Object.freeze({ ep: 'OVR-LOOP-EP', st: 'OVR-LOOP-ST' })
const { named, start, listed: listTool } = FIXTURE.tool
const ARGS = Object.freeze({ name: FIXTURE.name })
const INNER = Object.freeze({ name: FIXTURE.inner })

/**
 * alpha wraps set_name and adds `inside(world, innerCall)`, whose hook makes an inner set_name call
 * (its answers recorded in `inner`). With `sameTool`, alpha's own set_name before makes the inner
 * call once, then tags as usual. Answers the world, alpha and the inner answers.
 */
async function reentrant(t, sdk, inside, { sameTool = false } = {}) {
  const world = await overridesWorld(t, sdk)
  const inner = []
  const innerCall = async () => { inner.push(await world.answer(named, INNER)) }
  const alpha = await world.add(FIXTURE.pkg.alpha, (c) => {
    const wrap = wrapping(world, c.namespace)
    const before = sameTool ? async (args, call) => { if (inner.length === 0) await innerCall(); return wrap.before(args, call) } : wrap.before
    return [{ ...wrap, before }, ...inside(world, innerCall)]
  })
  return { world, alpha, inner }
}

/** EP: where the inner call is made: [label, tool of the outer call, outer args, definitions(world, innerCall)]. */
const PLACES = Object.freeze([
  ['a before hook of the same tool', named, ARGS, () => []],
  ['an after hook of another tool', listTool, {}, (world, innerCall) => [{ tool: listTool, async after() { await innerCall() } }]],
  ['a replacement of another tool, before next', listTool, {}, (world, innerCall) => [{ tool: listTool, async replace(args, call, next) { await innerCall(); return next() } }]],
  ['an afterManaged stage', start, startArgs(), (world, innerCall) => [{ tool: start, stages: { async [OVERRIDE.stage.afterManaged]() { await innerCall() } } }]],
])

forEachVersion((sdk) => {
  for (const [label, tool, args, inside] of PLACES) {
    overrideCase(sdk, ID.ep, label, `set_name called in-process from ${label} runs without overrides (the set_name wrap does not run for it)`, async (t) => {
      const { world, alpha, inner } = await reentrant(t, sdk, inside, { sameTool: tool === named })
      const outer = await world.answer(tool, args)
      assert.equal(outer.ok, true, JSON.stringify(outer))
      assert.deepEqual(inner, [{ ok: true, name: FIXTURE.inner }], 'the inner call was hooked')
      assert.ok(world.ports.setNames.some((s) => s.name === FIXTURE.inner), 'the inner call did not reach the built-in unchanged')
      if (tool === named) assert.deepEqual(outer, { ok: true, name: afterName(beforeName(FIXTURE.name, alpha.namespace), alpha.namespace) }, 'the outer call lost its own hooks')
    })
  }

  overrideCase(sdk, ID.st, 'after the hook', 'outside → inside a hook (inner call unhooked) → outside again: the next top-level call is hooked as usual', async (t) => {
    const { world, alpha, inner } = await reentrant(t, sdk, (w, innerCall) => [{ tool: listTool, async after() { await innerCall() } }])
    await world.answer(listTool, {})
    assert.deepEqual(inner, [{ ok: true, name: FIXTURE.inner }])
    assert.deepEqual(await world.answer(named, ARGS), { ok: true, name: afterName(beforeName(FIXTURE.name, alpha.namespace), alpha.namespace) })
  })

  overrideCase(sdk, ID.st, 'left behind', 'work a hook leaves behind (a timer that calls set_name after the hook settled) is not inside the hook: that call is hooked', async (t) => {
    const done = Promise.withResolvers()
    const { world, alpha, inner } = await reentrant(t, sdk, (w, innerCall) => [{ tool: listTool, after() { setTimeout(() => innerCall().then(done.resolve, done.reject), 0) } }])
    await world.answer(listTool, {})
    await done.promise
    assert.deepEqual(inner, [{ ok: true, name: afterName(beforeName(FIXTURE.inner, alpha.namespace), alpha.namespace) }])
  })

  overrideCase(sdk, ID.st, 'beside a running hook', 'a call made outside a hook while that hook is still running is hooked as usual', async (t) => {
    const world = await overridesWorld(t, sdk)
    const held = gate()
    let first = true
    const alpha = await world.add(FIXTURE.pkg.alpha, (c) => [{
      tool: named,
      async before(args, call) { if (first) { first = false; await held.hold() } return tagBefore(world, c.namespace)(args, call) },
      after: tagAfter(world, c.namespace),
    }])
    const outer = world.answer(named, ARGS)
    await held.reached
    const beside = await world.answer(named, INNER)
    held.release()
    const ns = alpha.namespace
    assert.deepEqual(beside, { ok: true, name: afterName(beforeName(FIXTURE.inner, ns), ns) }, 'a call beside a running hook ran without overrides')
    assert.deepEqual(await outer, { ok: true, name: afterName(beforeName(FIXTURE.name, ns), ns) })
  })
})
