/**
 * src/judge.js over tests/world.mjs's fake row context: the side-turn waiter is removed on every
 * exit, the caller's signal bounds the wait (queued time included), the per-session queue never
 * overlaps two side turns (R3 review #2, #3); parseVerdict reads the answer. Techniques: ST, EP.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseVerdict } from '../src/verdict.js'
import { flush, JUDGE_MODEL, judgeWorld, observe } from './world.mjs'

const stuckLookup = () => Promise.withResolvers()
const abortSoon = async (controller, why) => { await flush(); const reason = new Error(why); controller.abort(reason); await flush(2); return reason }

test('ST: steer throws → judge rejects, its turn/end subscription is removed at once, a later abort cancels nothing', async () => {
  const w = await judgeWorld({ steer: () => { throw new Error('steer failed') } })
  const controller = new AbortController()
  await assert.rejects(w.judge('prompt', controller.signal))
  assert.deepEqual([w.state.handlers.size, w.state.offs], [0, 1], 'a session/event handler remains')
  await abortSoon(controller, 'caller stop')
  assert.equal(w.state.cancels, 0, 'the abort after the failure cancelled a side turn')
})

test('ST: the caller\'s abort rejects promptly with its reason while the model lookup hangs; nothing starts afterwards', async () => {
  const stuck = stuckLookup()
  const w = await judgeWorld({ lookup: () => stuck.promise })
  const controller = new AbortController()
  const run = observe(w.judge('prompt', controller.signal))
  const reason = await abortSoon(controller, 'caller stop')
  assert.equal(run.error, reason, 'not rejected with signal.reason within a flush')
  stuck.resolve([{ id: JUDGE_MODEL.model }])
  await flush()
  assert.deepEqual([w.state.resolves, w.state.creates, w.state.steers], [0, 0, 0])
})

test('ST: a call queued behind a stuck one for the same session rejects promptly when its own signal aborts', async () => {
  const w = await judgeWorld({ lookup: () => stuckLookup().promise })
  const first = observe(w.judge('first', new AbortController().signal))
  const controller = new AbortController()
  const second = observe(w.judge('second', controller.signal))
  const reason = await abortSoon(controller, 'second stop')
  assert.equal(second.error, reason)
  assert.equal(first.settled, false, 'the first call is no longer stuck')
})

test('ST: an aborted call keeps the queue until its work stops; the next call then steers exactly once', async () => {
  const stuck = stuckLookup()
  const w = await judgeWorld({ lookup: (i) => (i === 0 ? stuck.promise : undefined) })
  const controller = new AbortController()
  const first = observe(w.judge('first', controller.signal))
  await abortSoon(controller, 'first stop')
  assert.equal(first.settled, true, 'precondition: the aborted first call has already rejected')
  const second = observe(w.judge('second', new AbortController().signal))
  await flush()
  assert.equal(w.state.steers, 0, 'a side turn ran while the first call\'s lookup still runs')
  stuck.resolve([{ id: JUDGE_MODEL.model }])
  assert.deepEqual([await second.promise, w.state.steers], [{ verdict: 'ok', reason: 'fine' }, 1])
})

// EP: the first JSON object with a string verdict (a non-string reason reads as ""); parseVerdict only
// reads, so an unknown verdict word is the caller's to refuse.
const PARSED = Object.freeze([
  ['Here: {"verdict":"allow","reason":"ok"}', { verdict: 'allow', reason: 'ok' }],
  ['{"verdict":"pass","reason":"the manager decides"} and some trailing words', { verdict: 'pass', reason: 'the manager decides' }],
  ...['{"verdict":"reject"}', '{"verdict":"reject","reason":5}', '{"verdict":"reject","reason":null}'].map((text) => [text, { verdict: 'reject', reason: '' }]),
  ['{"verdict":"maybe","reason":"x"}', { verdict: 'maybe', reason: 'x' }],
  ...['', 'allow', 'I am not sure.', '{broken', '{"reason":"no verdict"}', '{"verdict":1,"reason":"x"}', '{"verdict":null}', '{"verdict":["allow"]}'].map((text) => [text, undefined]),
])
test('EP: parseVerdict → {verdict, reason}, or undefined for no object, invalid JSON, no or a non-string verdict', () => {
  for (const [text, expected] of PARSED) assert.deepEqual(parseVerdict(text), expected, JSON.stringify(text))
})
