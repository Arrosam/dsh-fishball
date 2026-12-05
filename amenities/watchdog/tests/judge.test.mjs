/**
 * The judge (src/judge.js, bound to the installed DSH, over tests/world.mjs's fake row context):
 * its side-turn waiter is removed on every exit, the caller's signal bounds its wait (queued time
 * included), its per-session queue never overlaps two side turns; and parseVerdict reads the side
 * session's answer. Sources: R3 review #2 (waiter cleanup) and #3 (bounded waits). Techniques: ST, EP.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { VERDICT } from '../src/constants.js'
import { parseVerdict } from '../src/verdict.js'
import { deferred, flush, JUDGE_MODEL, judgeWorld, observe } from './world.mjs'

const stop = (why) => new Error(why)

test('ST: steer throws → judge rejects, its turn/end subscription is removed at once, a later abort cancels nothing', async () => {
  const w = await judgeWorld({ steer: () => { throw new Error('steer failed') } })
  const controller = new AbortController()
  await assert.rejects(w.judge('prompt', controller.signal))
  assert.deepEqual({ handlers: w.state.handlers.size, offs: w.state.offs }, { handlers: 0, offs: 1 }, 'a session/event handler remains')
  controller.abort(stop('caller stop'))
  await flush()
  assert.equal(w.state.cancels, 0, 'the abort after the failure cancelled a side turn')
})

test('ST: the caller\'s abort rejects promptly with its reason while the model lookup hangs; nothing starts afterwards', async () => {
  const stuck = deferred()
  const w = await judgeWorld({ lookup: () => stuck.promise })
  const controller = new AbortController()
  const run = observe(w.judge('prompt', controller.signal))
  await flush()
  const reason = stop('caller stop')
  controller.abort(reason)
  await flush(2)
  assert.equal(run.error, reason, 'not rejected with signal.reason within a flush')
  stuck.resolve([{ id: JUDGE_MODEL.model }])
  await flush()
  assert.deepEqual({ resolves: w.state.resolves, creates: w.state.creates, steers: w.state.steers }, { resolves: 0, creates: 0, steers: 0 })
})

test('ST: a call queued behind a stuck one for the same session rejects promptly when its own signal aborts', async () => {
  const stuck = deferred()
  const w = await judgeWorld({ lookup: () => stuck.promise })
  const first = observe(w.judge('first', new AbortController().signal))
  const controller = new AbortController()
  const second = observe(w.judge('second', controller.signal))
  await flush()
  const reason = stop('second stop')
  controller.abort(reason)
  await flush(2)
  assert.equal(second.error, reason)
  assert.equal(first.settled, false, 'the first call is no longer stuck')
})

test('ST: an aborted call keeps the queue until its work stops; the next call then steers exactly once', async () => {
  const stuck = deferred()
  const w = await judgeWorld({ lookup: (i) => (i === 0 ? stuck.promise : undefined) })
  const controller = new AbortController()
  const first = observe(w.judge('first', controller.signal))
  await flush()
  controller.abort(stop('first stop'))
  await flush(2)
  assert.equal(first.settled, true, 'precondition: the aborted first call has already rejected')
  const second = observe(w.judge('second', new AbortController().signal))
  await flush()
  assert.equal(w.state.steers, 0, 'a side turn ran while the first call\'s lookup still runs')
  stuck.resolve([{ id: JUDGE_MODEL.model }])
  assert.deepEqual(await second.promise, { verdict: VERDICT.ok, reason: 'fine' })
  assert.equal(w.state.steers, 1, 'the first stops without steering; the second steers once')
})

// EP over the side session's answer text → parseVerdict (it only reads; an unknown verdict word is
// the caller's to refuse as judge-unreadable).
const PARSED = Object.freeze([
  ['Here: {"verdict":"allow","reason":"ok"}', { verdict: 'allow', reason: 'ok' }],
  ['{"verdict":"pass","reason":"the manager decides"} and some trailing words', { verdict: 'pass', reason: 'the manager decides' }],
  ['{"verdict":"reject"}', { verdict: 'reject', reason: '' }],
  ['{"verdict":"allow","reason":5}', { verdict: 'allow', reason: '' }],
  ['{"verdict":"allow","reason":null}', { verdict: 'allow', reason: '' }],
  ['{"verdict":"maybe","reason":"x"}', { verdict: 'maybe', reason: 'x' }],
  ...['', 'allow', 'I am not sure.', '{broken', '{"reason":"no verdict"}', '{"verdict":1,"reason":"x"}', '{"verdict":null}', '{"verdict":["allow"]}'].map((text) => [text, undefined]),
])
test('EP: parseVerdict reads the first JSON object with a string verdict → {verdict, reason} (a non-string reason reads as ""); no object, invalid JSON, no or a non-string verdict → undefined', () => {
  for (const [text, expected] of PARSED) assert.deepEqual(parseVerdict(text), expected, JSON.stringify(text))
})
