// Empty-board next steps, the answer's frame (the lead's review requirement R1, 2026-12-22): a hostile answer never holds the
// process, an answer has at most 16384 UTF-16 units, and a valid one reads the same bare or in a code fence. Equivalence
// classes, boundary values; the hostile ones run in a thread the test can stop, and one in a real DSH.
import assert from 'node:assert/strict'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { caseTest } from 'fishball-test-helpers/cases'
import { inputs } from './system/cases.mjs'
import { sharedWorld } from './system/world.mjs'
import { SUG } from './suggestions/names.mjs'
import { pickOwn, unitFor } from './suggestions/unit.mjs'
import { SUG_WORLD, answerOf, heldRound, settled, shown, suggestRow } from './suggestions/world.mjs'

const { phase: PHASE, answerMax: MAX } = SUG
const FENCE = '```'
const HOSTILE_UNITS = 128 * 1024
/** R1 "well under a second"; `stopMs` (harness) ends a thread that never comes back. */
const BOUND = Object.freeze({ blockedMs: 500, stopMs: 20000 })
const fill = (text) => text.repeat(Math.ceil(HOSTILE_UNITS / text.length)).slice(0, HOSTILE_UNITS)
const BLANKS = Object.freeze([['spaces', ' '], ['newlines', '\n'], ['tabs', '\t'], ['mixed whitespace', ' \n\t\r\n ']])
/** [label, answer]. */
const HOSTILE = Object.freeze([
  ...BLANKS.flatMap(([label, blank]) => [
    ['an open fence and ' + label, FENCE + 'json' + fill(blank)], ['a closed fence of ' + label, FENCE + 'json' + fill(blank) + FENCE], ['only ' + label, fill(blank)],
  ]),
  ['an open fence, blanks and a letter', FENCE + 'json\n' + fill(' ') + 'x'],
  ['backticks', fill('`')], ['fences apart', fill(FENCE + ' ')], ['json fences', fill(FENCE + 'json\n')],
  ...['a', '{', '[', '"', '\\', '🐟'].map((c) => ['one character ' + c, fill(c)]),
])

/** The result of every answer, in order; rejects naming the answer that held the thread. */
function settleInThread(answers) {
  const results = []
  const worker = new Worker(path.join(import.meta.dirname, 'suggestions', 'answer-worker.mjs'), { workerData: answers.map(([, text]) => text) })
  return new Promise((resolve, reject) => {
    let timer
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => reject(new Error(answers[results.length]?.[0] + ' held the thread for ' + BOUND.stopMs + ' ms')), BOUND.stopMs) }
    arm()
    worker.on('message', (result) => { results.push(result); if (results.length < answers.length) arm(); else { clearTimeout(timer); resolve(results) } })
    worker.on('error', (error) => { clearTimeout(timer); reject(error) })
  }).finally(() => worker.terminate())
}
caseTest('TBNS-EP-07', 'hostile answers', 'R1: 128 KiB of ' + HOSTILE.map(([l]) => l).join(' / ') + ' each read failed and hold the thread for less than ' + BOUND.blockedMs + ' ms', async () => {
  const results = await settleInThread(HOSTILE)
  await inputs(HOSTILE.map(([label], i) => [label, results[i]]), (_label, { phase, titles, blockedMs }) => {
    assert.deepEqual([phase, titles], [PHASE.failed, []])
    assert.ok(blockedMs < BOUND.blockedMs, 'held for ' + blockedMs + ' ms')
  })
})

const body = JSON.stringify({ suggestions: [pickOwn('fbtest one'), pickOwn('fbtest two')] })
const TITLES = ['fbtest one', 'fbtest two']
/** `body` with one more item, dropped for its unknown source, whose title of `unit`s makes the whole `length` units long. */
function padded(length, unit) {
  const of = (title) => JSON.stringify({ suggestions: [{ title, sourceId: 'fbtest-unknown' }, pickOwn('fbtest one'), pickOwn('fbtest two')] })
  return of(unit.repeat(length - of('').length))
}
/** [label, answer(units)]. */
const LONG = Object.freeze([
  ['blanks after the JSON', (n) => body.padEnd(n)], ['blanks before the JSON', (n) => body.padStart(n)],
  ['blanks in a fence', (n) => FENCE + 'json\n' + body.padEnd(n - 12) + '\n' + FENCE],
  ['a dropped item', (n) => padded(n, 'x')], ['a dropped item of three-byte characters', (n) => padded(n, '记')],
])
caseTest('TBNS-BVA-04', 'answer length', 'R1: a valid answer of exactly ' + MAX + ' UTF-16 units is used and one of ' + (MAX + 1) + ' reads failed, whatever fills it: ' + LONG.map(([l]) => l).join(', '), async (t) => {
  const u = await unitFor(t)
  await inputs(LONG, async (_label, answer) => {
    assert.deepEqual([answer(MAX).length, answer(MAX + 1).length], [MAX, MAX + 1], 'precondition')
    assert.deepEqual(await u.answered(answer(MAX)), [PHASE.ready, TITLES])
    assert.deepEqual(await u.answered(answer(MAX + 1)), [PHASE.failed, []])
  })
})

const GAPS = Object.freeze(['', '\n', '\r\n', ' \n\t '])
const pretty = JSON.stringify(JSON.parse(body), null, 2)
caseTest('TBNS-EP-08', 'frames', 'R1: the same valid JSON, compact or indented, gives the same picks bare and in ```, ```json and ```JSON fences, with or without newlines and blanks around the fence and the body; a title holding backticks is kept', async (t) => {
  const u = await unitFor(t)
  for (const json of [body, pretty]) for (const outer of GAPS) {
    assert.deepEqual(await u.answered(outer + json + outer), [PHASE.ready, TITLES], 'bare ' + JSON.stringify(outer))
    for (const open of [FENCE, FENCE + 'json', FENCE + 'JSON']) for (const inner of GAPS) {
      assert.deepEqual(await u.answered(outer + open + inner + json + inner + FENCE + outer), [PHASE.ready, TITLES], JSON.stringify([open, outer, inner]))
    }
  }
  const ticks = JSON.stringify({ suggestions: [pickOwn('fbtest run ```x``` once')] })
  for (const answer of [ticks, FENCE + 'json\n' + ticks + '\n' + FENCE]) assert.deepEqual(await u.answered(answer), [PHASE.ready, ['fbtest run ```x``` once']], answer)
})
caseTest('TBNS-EP-09', 'broken frames', 'SUG 8, R1: valid JSON with only one end of a fence, text outside the fence, another language tag or a second fenced block reads failed', async (t) => {
  const u = await unitFor(t)
  const fenced = FENCE + 'json\n' + body + '\n' + FENCE
  await inputs([
    ['only opened', FENCE + 'json\n' + body], ['only closed', body + '\n' + FENCE], ['text before', 'Here: ' + fenced], ['text after', fenced + ' done'], ['another language', FENCE + 'python\n' + body + FENCE],
    ['two blocks', fenced + '\n' + fenced], ['a fence alone', FENCE], ['an empty fence', FENCE + FENCE],
  ], async (_label, answer) => assert.deepEqual(await u.answered(answer), [PHASE.failed, []]))
})

const world = sharedWorld('tb-suggest-answer', SUG_WORLD)
suggestRow(world, 'TBNS-EP-10', 'hostile answer in DSH', 'R1: in a real DSH an open fence, 128 KiB of spaces and a letter read failed while the host keeps answering, and the next round works', async (tb) => {
  const { epoch } = await heldRound(tb, FENCE + 'json\n' + fill(' ') + 'x')
  const start = Date.now()
  await tb.call('judgeRelease')
  // The host answers its next message only once it has let the answer go.
  await tb.call('now')
  assert.equal((await settled(tb, epoch)).phase, PHASE.failed)
  assert.ok(Date.now() - start < BOUND.stopMs, 'settled after ' + (Date.now() - start) + ' ms')
  assert.equal((await shown(tb)).phase, PHASE.failed)
  const next = await heldRound(tb, answerOf())
  await tb.call('judgeRelease')
  assert.equal((await settled(tb, next.epoch)).phase, PHASE.none)
})
