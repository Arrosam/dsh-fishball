/**
 * The manager's brief tools (watchdog_brief, _refine, _pause, _resume over src/core.js and
 * tests/world.mjs): their state transitions, the patrol timer they arm, and their refusals. Sources:
 * docs/watchdog-project-notes.md §3 ("pause stops the session first"; a refine never moves the
 * timer); the user's decisions of 2026-11-20. Techniques: ST, EP, DT.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CODE, TEXT, TOOL } from '../src/constants.js'
import { CHILD, P, Q, ROOT, watchdogWorld } from './world.mjs'

test('ST: refine keeps the timer; pause stops the session with TEXT.paused, disarms and unclaims; resume re-arms and claims', async (t) => {
  const w = await watchdogWorld(t)
  await w.brief()
  const [timer] = w.timers.pending.keys()
  assert.equal((await w.call(TOOL.refine, { scope: 'read-only commands' })).data.scope, 'read-only commands')
  assert.deepEqual([...w.timers.pending.keys()], [timer], 'a refine moved the patrol timer')
  assert.equal((await w.call(TOOL.pause)).data.paused, true)
  assert.ok(typeof TEXT.paused === 'string' && TEXT.paused.trim() !== '', 'TEXT.paused is no non-empty string')
  assert.deepEqual(w.state.stops, [{ sessionId: ROOT, reason: TEXT.paused }])
  assert.equal(w.timers.pending.size, 0)
  assert.equal(w.wd.delegate.claims(ROOT), false)
  assert.equal((await w.call(TOOL.resume)).data.paused, false)
  assert.equal(w.timers.pending.size, 1)
  assert.equal(w.wd.delegate.claims(ROOT), true)
})

// EP/DT over (world state, tool, arguments, caller) → the refusal code.
const unbriefed = async () => {}
const briefed = (w) => w.brief()
const REFUSALS = Object.freeze([
  ['brief by a principal that does not manage the session', unbriefed, TOOL.brief, { purpose: 'x' }, Q, CODE.forbidden],
  ['brief with a whitespace purpose', unbriefed, TOOL.brief, { purpose: '   ' }, P, CODE.emptyPurpose],
  ['brief without the connector services', (w) => w.disconnect(), TOOL.brief, { purpose: 'x' }, P, CODE.forbidden],
  ...[TOOL.refine, TOOL.pause, TOOL.resume].map((tool) => [tool + ' unbriefed', unbriefed, tool, { purpose: 'x' }, P, CODE.notBriefed]),
  ['brief twice', briefed, TOOL.brief, { purpose: 'x' }, P, CODE.conflict],
  ['refine with nothing to change', briefed, TOOL.refine, {}, P, CODE.nothingToRefine],
  ['refine to an empty purpose', briefed, TOOL.refine, { purpose: '' }, P, CODE.emptyPurpose],
  ['pause an unknown session', briefed, TOOL.pause, { sessionId: 'unknown' }, P, CODE.forbidden],
  ['a new manager refines the former manager\'s brief', async (w) => { await w.brief(); w.state.manager = Q }, TOOL.refine, { purpose: 'q' }, Q, CODE.notBriefed],
])
test('EP/DT: tool refusals — not the manager, no services, unbriefed, empty purpose, nothing to refine, briefed twice, unknown session, a former manager\'s brief', async (t) => {
  for (const [label, given, tool, args, who, code] of REFUSALS) {
    const w = await watchdogWorld(t)
    await given(w)
    assert.deepEqual(await w.call(tool, args, who), { ok: false, code }, label)
  }
})

test('DT: a subagent id briefs its root; a new manager does not inherit the brief but may brief again', async (t) => {
  const w = await watchdogWorld(t)
  assert.equal((await w.call(TOOL.brief, { sessionId: CHILD, purpose: 'p' })).data.sessionId, ROOT)
  w.state.manager = Q
  assert.equal((await w.brief({ purpose: 'Q purpose' }, Q)).ok, true)
  assert.equal(w.store.get(ROOT).principalKey, Q)
  assert.equal(w.wd.delegate.claims(ROOT), true)
})
