import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { bootCore, CORE_WORLD } from './support/core-world.mjs'

const F = Object.freeze({
  extension: join(import.meta.dirname, 'manager', 'native-world.mjs'),
  runtime: 'ptc-runtime', preset: 'fishball', program: 'run_code',
  name: 'fishball_test_read', description: 'Read one harmless Fishball fixture marker',
  guide: /\b(?:ptc|run_code)\b|programmatic tool call|await tools\./i,
  timeout: 120_000,
})

for (const runtime of [true, false]) {
  const scenario = runtime ? 'F03-1/2 native call then forced program' : 'F03-3 native call without a program runtime'
  test(scenario, { timeout: F.timeout }, async (t) => {
    const overlay = runtime ? [] : [{ id: F.runtime, disabled: true }]
    const h = await bootCore(undefined, { extension: F.extension, overlay })
    t.after(() => h.stop())
    const { id: sessionId } = await h.call('ensure')
    const { preset } = await h.call('presets', { sessionId })
    const { name, description } = F
    const marker = crypto.randomUUID() + ':'
    const state = await h.call('registerMarker', { sessionId, name, description, marker })
    assert.equal(preset, F.preset)
    assert.equal(state.runtime, runtime)
    for (const data of [state.value, state.schema]) {
      assert.ok(Object.keys(data).length)
      assert.doesNotMatch(JSON.stringify(data), F.guide)
    }
    const args = { sample: runtime ? 'with-runtime' : 'without-runtime' }
    const call = (tool, args) => h.call('turn', { sessionId, scripts: [[{ tool, args }]] })
    const resultOf = (request) => request.last.findLast(({ role }) => role === CORE_WORLD.toolRole)
    const [first, next] = await call(name, args)
    const declaration = await h.call('firstDeclaration', { sessionId, name })
    const result = resultOf(next)
    const calls = await h.call('markerCalls')
    t.diagnostic(JSON.stringify({ root: h.home, sessionId, preset, runtime, tools: first.tools, declaration, args, result, calls }))
    assert.ok(first.tools.includes(name))
    assert.ok(!first.tools.includes(F.program))
    assert.equal(declaration.parameters.properties.sample.type, 'string')
    assert.ok(declaration.parameters.required.includes('sample'))
    assert.ok(first.system.length)
    assert.doesNotMatch(first.system, F.guide)
    assert.equal(result.isError, false)
    assert.equal(result.text, marker + args.sample)
    assert.deepEqual(calls, [{ sample: args.sample, composedPreset: F.preset }])
    if (!runtime) return

    const program = { code: `await tools.${name}(${JSON.stringify(args)})`, description }
    const [, after] = await call(F.program, program)
    const denied = resultOf(after)
    const finalCalls = await h.call('markerCalls')
    t.diagnostic(JSON.stringify({ sessionId, program, denied, finalCalls }))
    assert.equal(denied.isError, true)
    assert.deepEqual(finalCalls, calls)
  })
}
