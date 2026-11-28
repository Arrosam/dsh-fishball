// src/advisor.js: the consultant preset's plugin hides every inherited tool (tools.restrict allow []).
// It is also reached through the package's './advisor' export, as the preset row names it.
import assert from 'node:assert/strict'
import test from 'node:test'
import './support/sdk.mjs'

const advisor = await import('../src/advisor.js')
const ADVISOR = Object.freeze({ name: 'fishball-consultant-advisor', inject: ['tools'], restriction: { allow: [] } })
const EXPORT = 'fishball-consultant/advisor'

function fakeToolsCtx() {
  const restrictions = []
  return { restrictions, ctx: { tools: { restrict(rule) { restrictions.push(rule); return () => {} } } } }
}

test('EP: the advisor plugin is named fishball-consultant-advisor and injects only tools', () => {
  assert.equal(advisor.name, ADVISOR.name)
  assert.deepEqual(advisor.inject, ADVISOR.inject)
  assert.equal(typeof advisor.apply, 'function')
})

test('ST: apply restricts the inherited tools to none, exactly once', async () => {
  const { ctx, restrictions } = fakeToolsCtx()
  await advisor.apply(ctx)
  assert.deepEqual(restrictions, [ADVISOR.restriction])
})

test('EP: the package export ./advisor is the same module as src/advisor.js', async () => {
  const exported = await import(EXPORT)
  assert.equal(exported.apply, advisor.apply)
  assert.equal(exported.name, advisor.name)
})
