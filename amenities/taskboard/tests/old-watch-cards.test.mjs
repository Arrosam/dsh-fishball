// Watching cards of earlier builds on a board of today (docs/design/simple-watch): how each reads, and that a stored board
// that still holds one, or the bookkeeping of the removed scheduled watches, is taken as it is and never rewritten by reading.
// Techniques: EP (the kinds of old watch), BVA (an empty and a filled leftover field).
import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyDoc } from '../src/store.js'
import { taskRecord, tid } from './tb2a/world.mjs'
import { START, json, v4World } from './v4-support.mjs'

const TITLE = 'fbtest old trigger'
const arm = (more) => ({ id: 'wa_fbtest', hookId: 'wh_fbtest', title: TITLE, kind: 'timer', state: 'armed', armedAt: 1, dueAt: START + 60_000, ...more })
const scheduled = (more) => ({
  schema: 2, id: 'w_fbtest', waitFor: 'fbtest a reply from Mia', schedule: { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '21:00' }, timeZone: 'Pacific/Auckland' },
  lookIn: { sources: ['slack:fixture'] }, replyCriteria: 'fbtest any reply', stop: { whenReplyReceived: true }, lifecycle: { state: 'active', reason: 'created', changedAt: 1 },
  runs: [], notified: [], pending: {}, hostSchedule: { scheduleId: 'schedule-1' }, ...more,
})
/** [what the card holds, its stored watch, its watch as the board shows it]. */
const OLD = Object.freeze([
  ['no trigger yet', undefined, { model: 'old', state: null, title: null, kind: null }],
  ['an armed timer', arm(), { model: 'old', state: 'armed', title: TITLE, kind: 'timer', dueAt: START + 60_000 }],
  ['an armed task-done trigger', arm({ kind: 'taskDone', dueAt: undefined, taskId: tid(1) }), { model: 'old', state: 'armed', title: TITLE, kind: 'taskDone' }],
  ['a fired time trigger', arm({ kind: 'time', state: 'fired', firedAt: 777, evidence: 'fbtest evidence' }), { model: 'old', state: 'fired', title: TITLE, kind: 'time', firedAt: 777 }],
  ['a retired script', { id: 'wa_fbtest', title: TITLE, kind: 'poll', state: 'retired', armedAt: 1, retiredAt: 2 }, { model: 'old', state: 'retired', title: TITLE, kind: 'poll' }],
  ['a scheduled watch', scheduled(), { model: 'old', state: 'ended', title: 'fbtest a reply from Mia', kind: 'scheduled' }],
  ['a scheduled watch that had its reply', scheduled({ firstReplyAt: 5, lifecycle: { state: 'stopped', reason: 'reply_received', changedAt: 5 } }), { model: 'old', state: 'ended', title: 'fbtest a reply from Mia', kind: 'scheduled' }],
])
const ID = tid(2)
const boardOf = (watch, more = {}) => ({
  ...emptyDoc(), ...more,
  tasks: [taskRecord({ id: tid(1) }), taskRecord({ id: ID, kind: 'watching', status: 'watching', note: 'fbtest keep my note', ...(watch === undefined ? {} : { watch: JSON.parse(json(watch)) }) })],
})
for (const [label, watch, shown] of OLD) {
  test('OLD-VIEW a stored card with ' + label + ' reads as an old watch, and reading it writes nothing', async (t) => {
    const w = await v4World(t, { doc: boardOf(watch) })
    const stored = json(w.doc().tasks)
    const { status, note, watch: read } = w.view(ID)
    assert.deepEqual([status, note, read], ['watching', 'fbtest keep my note', shown])
    assert.equal(json(w.doc().tasks), stored)
  })
}
for (const [label, watchConversions] of [['empty', {}], ['filled', { w_fbtest: { watchId: 'w_fbtest', taskId: ID, title: 'fbtest', note: '', definition: scheduled(), at: 1 } }]]) {
  test('OLD-STORE a stored board with the ' + label + ' conversion journal of the removed scheduled watches opens, and its tasks can be changed', async (t) => {
    const w = await v4World(t, { doc: boardOf(scheduled(), { watchConversions }) })
    const card = json(w.task(ID))
    await w.ok({ id: tid(1), title: 'fbtest renamed' })
    await w.stop()
    assert.equal(w.task(tid(1)).title, 'fbtest renamed')
    assert.equal(json(w.task(ID)), card, 'the old card is as it was')
  })
}
