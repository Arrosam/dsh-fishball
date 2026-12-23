/**
 * How long core waits for the provider when it checks DSH's default model and its saved reasoning effort at a start, and what it
 * concludes. Black box, from the requirement (2026-12-24):
 * - one limit of 8 s covers main's whole check; when it runs out, main opens and the saved choice, effort included, is kept;
 * - an effort is dropped only on an answer that came in time;
 * - a timeout logs one line, and never the line that the model does not offer the effort, also not when the answer comes late.
 *
 * Decision table: first answer (never; after 10 s, beyond one limit and within two; at once) x effort (offered, not offered). One
 * start per row, observed at S07's scripted provider, which records what DSH really sent; it runs a turn also while its lookups
 * wait (./model-follow/effort-llm.mjs). A row collects all it sees, then compares once. Dropping an effort without a wait, live
 * and for Tasks: ./task-model-follow.test.mjs, S07 DT-01…06.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { sleep } from 'fishball-test-helpers/wait'
import { S07_LLM as L, S07_WORLD } from './model-follow/constants.mjs'
import { bootCore } from './support/core-world.mjs'

const { MODEL: M, EFFORT: E } = L
const NEVER = L.firstAnswer.never
const LATE = '10000'
const C = Object.freeze({
  /** The limit of 8 s with room for a start; and when a row stops waiting for a Session that does not open. */
  inTimeMs: 12_000, giveUpMs: 40_000,
  /** After the late answer: how long a wrong conclusion is given to show. */
  settleMs: 3_000,
  /** Core's log lines, by their fixed words (core's log rule: no model name). */
  line: Object.freeze({ timeout: 'did not answer its model lookup', unsupported: 'names an effort it does not support' }),
  completed: 'completed', refused: 'UNSUPPORTED_REASONING_EFFORT',
})
const here = (...parts) => path.join(import.meta.dirname, ...parts)
const SAVED = Object.freeze({ provider: L.provider, model: M.deep, reasoningEffort: E.depth3 })
const NOT_OFFERED = Object.freeze({ ...SAVED, reasoningEffort: E.quick })
/** A turn of one request with this effort. */
const ran = (effort) => ({ efforts: [effort], end: C.completed })
const REFUSED = Object.freeze({ efforts: [], end: C.refused })
/** What a row sees when every Session runs on `effort`. */
const all = (effort) => ({ first: ran(effort), later: ran(effort), Project: { inTime: true, efforts: [effort] }, Task: { inTime: true, efforts: [effort] } })

/** [id, DSH's default, the provider's first answer, the turns and new Sessions, core's log lines (never: until main opened)]. */
for (const [id, saved, answer, runs, lines] of [
  ['DT-01 no answer, the effort is saved -> it is kept', SAVED, NEVER, all(SAVED.reasoningEffort), { timeout: 1, unsupported: 0 }],
  ['DT-02 a late first answer, the effort is offered -> it is kept', SAVED, LATE, all(SAVED.reasoningEffort), { timeout: 1, unsupported: 0 }],
  ['DT-03 a late first answer, the effort is not offered -> it is kept, DSH refuses the turn', NOT_OFFERED, LATE, { first: REFUSED }, { timeout: 1, unsupported: 0 }],
  ['DT-04 an answer at once, the effort is not offered -> the model\'s own effort', NOT_OFFERED, '', all(L.catalog[M.deep].defaultEffort), { timeout: 0, unsupported: 1 }],
  ['DT-05 an answer at once, the effort is offered -> it is used', SAVED, '', all(SAVED.reasoningEffort), { timeout: 0, unsupported: 0 }],
]) test('MCL-' + id, { timeout: 300_000 }, async () => {
  const h = await bootCore(undefined, {
    extension: here('task-model-setting', 'world.mjs'), env: { [L.firstAnswer.env]: answer },
    overlay: [{ insert: [{ id: L.row, name: here('model-follow', 'effort-llm.mjs') }] }, { id: S07_WORLD.defaultModelRow, config: saved }],
  })
  const seen = {}
  /** Milliseconds until each Session opened, from DSH's start for main (null: not within C.giveUpMs), and the timeout lines in all. */
  const measured = {}
  const count = async (words) => (await h.call('logs')).filter(({ text }) => text.includes(words)).length
  /** One op that opens a Session: its answer (null when it does not come), its time under `who`. */
  async function open(who, op, args, from = Date.now()) {
    const made = await h.call(op, args, C.giveUpMs).catch(() => null)
    measured[who] = made && Date.now() - from
    return made
  }
  const inTime = (who) => measured[who] !== null && measured[who] <= C.inTimeMs
  async function turn(sessionId, text) {
    const { calls, ends } = await h.call('s07Turn', { sessionId, text })
    const end = ends.at(-1)
    return { efforts: calls.map((call) => call.effort), end: JSON.stringify(end ?? null).includes(C.refused) ? C.refused : end?.kind ?? null }
  }
  const others = () => Promise.all([['Project', 'tmProject', { projectId: 'p_mcl' }], ['Task', 'tmTask', { taskId: 't-mcl', text: 'brief' }]].map(async ([who, op, args]) => {
    const made = await open(who, op, args)
    if (made?.sessionId) await h.call('s04FirstTurn', { sessionId: made.sessionId })
    seen[who] = { inTime: inTime(who), efforts: made?.sessionId ? (await h.call('s07Calls', { sessionId: made.sessionId })).map((call) => call.effort) : null }
  }))
  try {
    await h.call('tmPort')
    let main = await open('main', 'ensure', {}, (await h.call('info')).readyAt)
    seen.mainInTime = inTime('main')
    seen.timeout = await count(C.line.timeout)
    seen.first = main && await turn(main.id, 'first')
    if (answer === NEVER) await others()
    if (answer) { await h.call('s07Answer', { now: answer === NEVER }); await sleep(C.settleMs) }
    main ??= await open('main after the answer', 'ensure', {})
    if (runs.later) seen.later = main && await turn(main.id, 'later')
    if (runs.Task && answer !== NEVER) await others()
    measured.timeoutLines = await count(C.line.timeout)
    if (answer !== NEVER) seen.timeout = measured.timeoutLines
    seen.unsupported = await count(C.line.unsupported)
  } finally { await h.stop() }
  console.log('MCL-' + id.split(' ')[0] + ' ' + JSON.stringify({ measured, seen }))
  assert.deepEqual(seen, { mainInTime: true, ...runs, ...lines }, JSON.stringify(measured))
})
