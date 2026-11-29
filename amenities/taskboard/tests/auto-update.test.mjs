// System rows of the auto-update (C §7): off without an owner-picked model (zero requests), on with
// the scripted model: one tool-less request scoped to the bound todo/in_progress tasks, only progress /
// noteAppend applied, a status field (or an unknown task) rejects the whole answer, never a status
// change, and no request for a stopped or truncated turn. See system/USE-CASES.md (TBU-*).
import assert from 'node:assert/strict'
import { FAKE_CORE, FIXTURE, MODEL, ROUTE, STATUS, TARGET, TOOL } from './system/constants.mjs'
import { row, worker } from './system/cases.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-update')
let sequence = 0
/** One managed session's return (CORE turn-finished), test data. */
const finish = (tb, sessionId, { outcome = FAKE_CORE.outcome.completed, text = FIXTURE.reportText('return'), truncated = false } = {}) =>
  tb.call('coreTurnFinished', { target: TARGET.a, sessionId, outcome, text, truncated, eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: ++sequence })
const setModel = (tb, updaterModel) => tb.post(ROUTE.settings, { updaterModel })
const patch = (rows) => JSON.stringify({ patch: rows })
/** Sets up one bound in_progress task and its session; answers {id, s}. */
async function bound(tb, label) {
  const id = await tb.addOne(FIXTURE.title(label))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  return { id, s }
}
async function settledCalls(tb, from) { await tb.quiet(); return tb.call('updaterCalls', { from }) }

row(world, 'TBU-EP-01', 'off', 'with no owner-picked model a completed attached return makes zero LLM requests', async (tb) => {
  assert.equal((await setModel(tb, null)).status, ROUTE.status.ok)
  const { s } = await bound(tb, 'off')
  const from = await tb.call('updaterCallCount')
  await finish(tb, s)
  assert.deepEqual(await settledCalls(tb, from), [])
})
row(world, 'TBU-UC-01', 'on', 'with the scripted model: one tool-less request with the bound task, and its progress / noteAppend patch applied without a status change', async (tb) => {
  assert.equal((await setModel(tb, MODEL)).status, ROUTE.status.ok)
  const { id, s } = await bound(tb, 'on')
  const unbound = await tb.addOne(FIXTURE.title('unbound'))
  await tb.call('updaterAnswers', { answers: [patch([{ taskId: id, progress: FIXTURE.progress, noteAppend: FIXTURE.noteAppend }])] })
  const from = await tb.call('updaterCallCount')
  const report = FIXTURE.reportText('on')
  await finish(tb, s, { text: report })
  const calls = await settledCalls(tb, from)
  assert.equal(calls.length, 1, 'one request: ' + json(calls))
  assert.equal(calls[0].tools, 0, 'tool-less')
  assert.ok(calls[0].user.includes(id) && calls[0].user.includes(report), 'the bound task and the report: ' + calls[0].user)
  assert.ok(!calls[0].user.includes(unbound), 'no unbound task in scope')
  const t = await tb.taskWhen(id, (x) => x.progress === FIXTURE.progress, 'progress applied')
  assert.ok(t.note.includes(FIXTURE.noteAppend))
  assert.equal(t.status, STATUS.inProgress, 'never a status change')
})
row(world, 'TBU-UC-01', 'full progress', 'a patch of progress 100 changes no status', async (tb) => {
  await setModel(tb, MODEL)
  const { id, s } = await bound(tb, 'hundred')
  await tb.call('updaterAnswers', { answers: [patch([{ taskId: id, progress: FIXTURE.fullProgress }])] })
  await finish(tb, s)
  const t = await tb.taskWhen(id, (x) => x.progress === FIXTURE.fullProgress, 'progress 100 applied')
  assert.equal(t.status, STATUS.inProgress)
})
for (const [label, answer] of [
  ['a status field', (id) => patch([{ taskId: id, progress: FIXTURE.otherProgress, status: STATUS.done }])],
  ['an unknown task', (id) => patch([{ taskId: id, progress: FIXTURE.otherProgress }, { taskId: FIXTURE.oldId(999), progress: FIXTURE.otherProgress }])],
  ['another shape', () => JSON.stringify({ progress: FIXTURE.otherProgress })],
  ['prose', () => FIXTURE.prose],
]) {
  row(world, 'TBU-EP-02', label, 'an answer with ' + label + ' is rejected whole: nothing of it is applied', async (tb) => {
    await setModel(tb, MODEL)
    const { id, s } = await bound(tb, 'reject')
    await tb.call('updaterAnswers', { answers: [answer(id)] })
    const from = await tb.call('updaterCallCount')
    await finish(tb, s)
    assert.equal((await settledCalls(tb, from)).length, 1, 'the request was made')
    const t = await tb.task(id)
    assert.deepEqual([t.progress, t.status], [FIXTURE.startProgress, STATUS.inProgress], json(t))
  })
}
for (const [label, options] of [['a stopped turn', { outcome: FAKE_CORE.outcome.stopped }], ['a truncated final text', { truncated: true }], ['an empty final text', { text: FIXTURE.emptyText }]]) {
  row(world, 'TBU-EP-03', label, 'with a model, ' + label + ' makes zero requests', async (tb) => {
    await setModel(tb, MODEL)
    const { s } = await bound(tb, 'skip')
    const from = await tb.call('updaterCallCount')
    await finish(tb, s, options)
    assert.deepEqual(await settledCalls(tb, from), [])
  })
}
row(world, 'TBU-EP-03', 'not current work', 'with a model, a turn isCurrentWorkTurn refuses makes zero requests', async (tb) => {
  await setModel(tb, MODEL)
  const { s } = await bound(tb, 'not current')
  await tb.call('coreCurrentWork', { value: false })
  const from = await tb.call('updaterCallCount')
  await finish(tb, s)
  assert.deepEqual(await settledCalls(tb, from), [])
})
row(world, 'TBU-EP-04', 'only bound open', 'a session bound to an in_progress and an awaiting_review task: only the in_progress one is in scope', async (tb) => {
  await setModel(tb, MODEL)
  const { id, s } = await bound(tb, 'open')
  const review = await tb.addOne(FIXTURE.title('in review'))
  await tb.attach(review, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, { id: review, status: STATUS.awaitingReview })
  const from = await tb.call('updaterCallCount')
  await finish(tb, s)
  const calls = await settledCalls(tb, from)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].user.includes(id) && !calls[0].user.includes(review), calls[0].user)
})
