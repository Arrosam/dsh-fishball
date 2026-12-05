/**
 * The patrol (src/core.js over tests/world.mjs): one timer per supervised session, armed at brief
 * and re-armed after every tick; an empty read judges nothing; drift stops the turn and tells the
 * manager; a failed tick is logged and re-armed; a tick whose lease went stale (refine, close) acts
 * on nothing. Sources: docs/watchdog-project-notes.md §3; R3 review #1. Techniques: ST, DT.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DURING, TEXT, TOOL, VERDICT } from '../src/constants.js'
import { CONFIG, DRIFT, flush, MS, msgs, ROOT, UNREADABLE, watchdogWorld } from './world.mjs'

const say = (w, seq, text) => w.state.messages.push({ seq, role: 'assistant', text })

test('ST: patrol — armed at brief; nothing new → no judgement; new messages → judged once; drift → stop (TEXT.drift(patrol, reason)) + event; re-armed', async (t) => {
  const w = await watchdogWorld(t, { verdicts: [{ verdict: VERDICT.ok, reason: 'on track' }, { verdict: VERDICT.drifted, reason: 'off topic' }] })
  await w.brief()
  assert.deepEqual(w.timers.delays(), [CONFIG.minCheckIntervalSeconds * MS])
  await w.wd.patrol(ROOT)
  assert.equal(w.state.calls.length, 0, 'a patrol with no new messages judged')
  say(w, 1, 'step one')
  await w.wd.patrol(ROOT)
  assert.equal(w.state.calls.length, 1)
  await w.wd.patrol(ROOT)
  assert.equal(w.state.calls.length, 1, 'the watermark did not advance')
  say(w, 2, 'browsing news')
  await w.wd.patrol(ROOT)
  assert.ok(w.prompt(1).includes('browsing news') && !w.prompt(1).includes('step one'))
  assert.deepEqual(w.state.stops, [{ sessionId: ROOT, reason: TEXT.drift(DURING.patrol, 'off topic') }])
  assert.equal(w.state.stops[0].reason, 'Watchdog stopped the session (patrol): off topic')
  assert.equal(w.state.events[0].payload.during, DURING.patrol)
  assert.equal(w.timers.pending.size, 1, 'one timer per supervised session')
})

test('ST: a patrol whose judgement fails (a throw, an unreadable answer) is logged and re-armed; nothing is stopped', async (t) => {
  const w = await watchdogWorld(t, { verdicts: [new Error('judge down'), UNREADABLE] })
  await w.brief()
  for (const [seq, label] of [[1, 'throw'], [2, 'unreadable']]) {
    say(w, seq, 'step ' + seq)
    const logged = w.logs.length
    await w.wd.patrol(ROOT)
    assert.equal(w.state.calls.length, seq, label + ': not judged')
    assert.ok(w.logs.length > logged, label + ': the failed patrol was not logged')
    assert.equal(w.timers.pending.size, 1, label + ': the patrol was not re-armed')
  }
  assert.deepEqual([w.state.stops, w.state.events], [[], []])
})

// DT (stale lease): a policy change or closing the row while a patrol judgement is pending; the judge then answers drifted.
const STALE = Object.freeze([
  ['refine', (w) => w.call(TOOL.refine, { purpose: 'A refined purpose' })],
  ['close', (w) => w.wd.close()],
])
test('DT (stale lease): refine or close while a patrol is judged → its signal aborts; the late drift neither stops nor emits, and its watermark is not stored', async (t) => {
  for (const [label, change] of STALE) {
    const w = await watchdogWorld(t, { messages: msgs(1, 3) })
    await w.brief()
    const patrol = w.wd.patrol(ROOT)
    await flush()
    await change(w)
    await w.answer(0, DRIFT)
    await patrol
    await flush()
    assert.deepEqual([w.state.stops, w.state.events], [[], []], label + ': a stale drift acted')
    assert.equal(w.watermark(), -1, label)
    assert.equal(w.state.calls[0].signal?.aborted, true, label + ': the in-flight judgement is not aborted')
  }
})
