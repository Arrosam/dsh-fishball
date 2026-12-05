/**
 * The patrol over tests/world.mjs: one timer per supervised session, armed at brief and re-armed
 * after every tick; an empty read judges nothing; drift stops the turn and tells the manager; a
 * failed tick is logged; a stale tick (refine, close) acts on nothing. Sources: notes §3; R3 review #1.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TOOL, VERDICT } from '../src/constants.js'
import { CONFIG, DRIFT, flush, MS, msgs, ROOT, UNREADABLE, watchdogWorld } from './world.mjs'

const say = (w, seq, text) => w.state.messages.push({ seq, role: 'assistant', text })

test('ST: patrol — armed at brief; nothing new → no judgement; new messages → judged once; drift → stop naming the patrol + event; re-armed', async (t) => {
  const w = await watchdogWorld(t, { verdicts: [{ verdict: VERDICT.ok, reason: 'on track' }, { verdict: VERDICT.drifted, reason: 'off topic' }] })
  await w.brief()
  assert.deepEqual([...w.timers.pending.values()], [CONFIG.minCheckIntervalSeconds * MS])
  const judgedAfter = async (seq, text) => { if (seq) say(w, seq, text); await w.wd.patrol(ROOT); return w.state.calls.length }
  assert.equal(await judgedAfter(), 0, 'a patrol with no new messages judged')
  assert.equal(await judgedAfter(1, 'step one'), 1)
  assert.equal(await judgedAfter(), 1, 'the watermark did not advance')
  assert.equal(await judgedAfter(2, 'browsing news'), 2)
  assert.ok(w.state.calls[1].prompt.includes('browsing news') && !w.state.calls[1].prompt.includes('step one'))
  assert.deepEqual(w.state.stops, [{ sessionId: ROOT, reason: 'Watchdog stopped the session (patrol): off topic' }])
  assert.equal(w.state.events[0].payload.during, 'patrol')
  assert.equal(w.timers.pending.size, 1, 'one timer per supervised session')
})

test('ST: a patrol whose judgement fails (a throw, an unreadable answer) is logged and re-armed; nothing is stopped', async (t) => {
  const w = await watchdogWorld(t, { verdicts: [new Error('judge down'), UNREADABLE] })
  await w.brief()
  for (const seq of [1, 2]) {
    say(w, seq, 'step ' + seq)
    await w.wd.patrol(ROOT)
    assert.deepEqual([w.state.calls.length, w.logs.length, w.timers.pending.size], [seq, seq, 1], 'failure ' + seq)
  }
  assert.deepEqual([w.state.stops, w.state.events], [[], []])
})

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
    assert.deepEqual([w.state.stops, w.state.events, w.watermark(), w.state.calls[0].signal.aborted], [[], [], -1, true], label)
  }
})
