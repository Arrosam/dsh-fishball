/**
 * watchdog_brief, _refine, _pause, _resume over tests/world.mjs: transitions, the timer they arm,
 * refusals. Sources: notes §3 ("pause stops the session first"; a refine never moves the timer).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CODE, TEXT, TOOL } from '../src/constants.js'
import { CHILD, P, Q, ROOT, watchdogWorld } from './world.mjs'

test('ST: refine keeps the timer; pause stops the session with TEXT.paused, disarms and unclaims; resume re-arms and claims', async (t) => {
  const w = await watchdogWorld(t)
  await w.brief()
  const timers = () => [...w.timers.pending.keys()]
  const [timer] = timers()
  assert.equal((await w.call(TOOL.refine, { scope: 'read-only commands' })).data.scope, 'read-only commands')
  assert.deepEqual(timers(), [timer], 'a refine moved the patrol timer')
  assert.equal((await w.call(TOOL.pause)).data.paused, true)
  assert.ok(TEXT.paused.trim() !== '')
  assert.deepEqual([w.state.stops, timers(), w.claims()], [[{ sessionId: ROOT, reason: TEXT.paused }], [], false])
  assert.equal((await w.call(TOOL.resume)).data.paused, false)
  assert.deepEqual([timers().length, w.claims()], [1, true])
})

const briefed = (w) => w.brief()
// EP/DT over (world state, tool, arguments, caller) → the refusal code.
const REFUSALS = Object.freeze([
  ['brief by a non-manager', null, TOOL.brief, { purpose: 'x' }, Q, CODE.forbidden],
  ['brief with a whitespace purpose', null, TOOL.brief, { purpose: '   ' }, P, CODE.emptyPurpose],
  ['brief without the connector services', (w) => w.disconnect(), TOOL.brief, { purpose: 'x' }, P, CODE.forbidden],
  ...[TOOL.refine, TOOL.pause, TOOL.resume].map((tool) => [tool + ' unbriefed', null, tool, { purpose: 'x' }, P, CODE.notBriefed]),
  ['brief twice', briefed, TOOL.brief, { purpose: 'x' }, P, CODE.conflict],
  ['refine with nothing to change', briefed, TOOL.refine, {}, P, CODE.nothingToRefine],
  ['refine to an empty purpose', briefed, TOOL.refine, { purpose: '' }, P, CODE.emptyPurpose],
  ['pause an unknown session', briefed, TOOL.pause, { sessionId: 'unknown' }, P, CODE.forbidden],
  ['a new manager refines the former manager\'s brief', async (w) => { await w.brief(); w.state.manager = Q }, TOOL.refine, { purpose: 'q' }, Q, CODE.notBriefed],
])
test('EP/DT: tool refusals — not the manager, no services, unbriefed, empty purpose, nothing to refine, briefed twice, unknown session, a former manager\'s brief', async (t) => {
  for (const [label, given, tool, args, who, code] of REFUSALS) {
    const w = await watchdogWorld(t)
    await given?.(w)
    assert.deepEqual(await w.call(tool, args, who), { ok: false, code }, label)
  }
})

test('DT: a subagent id briefs its root; a new manager does not inherit the brief but may brief again', async (t) => {
  const w = await watchdogWorld(t)
  assert.equal((await w.call(TOOL.brief, { sessionId: CHILD, purpose: 'p' })).data.sessionId, ROOT)
  w.state.manager = Q
  assert.equal((await w.brief({ purpose: 'Q purpose' }, Q)).ok, true)
  assert.deepEqual([w.store.get(ROOT).principalKey, w.claims()], [Q, true])
})
