// src/advisor.js: the consultant preset's plugin hides every inherited tool (tools.restrict allow []).
// It is also reached through the package's './advisor' export, as the preset row names it.
import assert from 'node:assert/strict'
import test from 'node:test'
import './support/sdk.mjs'

const ADVISOR = Object.freeze({ name: 'fishball-consultant-advisor', inject: ['tools'], restriction: { allow: [] } })
const EXPORT = 'fishball-consultant/advisor'

function fakeToolsCtx() {
  const restrictions = []
  return { restrictions, ctx: { tools: { restrict(rule) { restrictions.push(rule); return () => {} } } } }
}

test('ST: the published advisor hides all inherited tools, exactly once', async () => {
  const advisor = await import(EXPORT)
  const { ctx, restrictions } = fakeToolsCtx()
  assert.equal(advisor.name, ADVISOR.name)
  assert.deepEqual(advisor.inject, ADVISOR.inject)
  await advisor.apply(ctx)
  assert.deepEqual(restrictions, [ADVISOR.restriction])
})
