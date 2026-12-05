/**
 * src/judge.js over tests/world.mjs's fake row context: the side-turn waiter is removed on every
 * exit, the caller's signal bounds the wait (queued and idle-wait time included), the per-session
 * queue and the idle wait never overlap two side turns (R3 review #2, #3); parseVerdict reads the
 * answer. Techniques: ST, EP.
 */
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import { JUDGE_FAILURE } from '../src/constants.js'
import { parseVerdict } from '../src/verdict.js'
import { flush, JUDGE_MODEL, judgeWorld, observe, SIDE_ID } from './world.mjs'

const stuckLookup = () => Promise.withResolvers()
const abortSoon = async (controller, why) => { await flush(); const reason = new Error(why); controller.abort(reason); await flush(2); return reason }

// ST: how a side turn ends → judge's outcome; every exit removes the turn/end subscription and the
// abort listener, and only an abort during the turn cancels it (once, by the side session's id).
const TURN_EXITS = Object.freeze([
  ['steer throws', () => { throw new Error('steer failed') }, (run) => run.error.message, 'steer failed', []],
  ['abort during the side turn', () => {}, (run, reason) => run.error === reason, true, [{ sessionId: SIDE_ID }]],
  ['a normal finish', undefined, (run) => run.value, { verdict: 'ok', reason: 'fine' }, []],
])
test('ST: steer throws / abort during the turn / normal finish → rejected / signal.reason (side turn cancelled) / the verdict; the subscription and abort listener are gone', async () => {
  for (const [label, steer, outcome, expected, cancels] of TURN_EXITS) {
    const w = await judgeWorld({ steer })
    const controller = new AbortController()
    const run = observe(w.judge('prompt', controller.signal))
    const reason = await abortSoon(controller, 'caller stop')
    assert.deepEqual(outcome(run, reason), expected, label)
    assert.deepEqual([w.state.cancels, w.state.handlers.size, w.state.offs, getEventListeners(controller.signal, 'abort').length], [cancels, 0, 1, 0], label)
  }
})

test('ST: a cancelled earlier turn still running → the next judgement waits for whenIdle (its own abort ends that wait) and reads its answer only from events after it', async () => {
  // This turn answers no text: the earlier turn's message, if it were read, would be taken as the verdict.
  const w = await judgeWorld({ answer: '' })
  const busy = Promise.withResolvers()
  w.state.idle = busy.promise
  const controller = new AbortController()
  const aborted = observe(w.judge('first', controller.signal))
  const reason = await abortSoon(controller, 'caller stop')
  assert.deepEqual([aborted.error, w.state.steers], [reason, 0], 'the idle wait did not end with the abort')
  const next = observe(w.judge('second'))
  await flush()
  w.say('{"verdict":"drifted","reason":"the earlier turn"}')
  assert.equal(w.state.steers, 0, 'steered before the side agent was idle')
  busy.resolve()
  await assert.rejects(next.promise, { code: JUDGE_FAILURE.noAnswer })
  assert.equal(w.state.steers, 1)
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
