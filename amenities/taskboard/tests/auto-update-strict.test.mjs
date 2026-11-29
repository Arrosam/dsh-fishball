// System rows of the strict auto-update (C §7 as rewritten 2026-11-29, lines 234-250; the user: "a simple
// single-turn request that only updates the task board; it must return structured output and is not
// allowed to do any other operation"): the one request's shape, whole-answer rejection of every invalid
// shape and its boundaries, the reply's finish, the all-or-nothing commit, and no message or wake from
// the update. The rows auto-update.test.mjs already has (TBU-EP-01..04, TBU-UC-01) are not repeated.
// See USE-CASES.md (TBU-UC-02, TBU-EP-05, TBU-BVA-01, TBU-EP-06, TBU-DT-01, TBU-ST-01).
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { FIXTURE, MODEL, STATUS, TOOL, UPDATER, UPDATER_FIXTURE, WAIT } from './system/constants.mjs'
import { row } from './system/cases.mjs'
import { USER_ONLY, activityNames, bound, finish, patch, requestOf, setModel, settledCalls, sortedKeys } from './system/updater.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-update-strict')
const facts = (t) => ({ progress: t.progress, note: t.note, status: t.status })
/** One bound in_progress task at a known progress (FIXTURE.progress) and note, with the model on. */
async function ready(tb, label) {
  await setModel(tb, MODEL)
  const b = await bound(tb, label)
  await tb.ok(TOOL.update, { id: b.id, progress: FIXTURE.progress })
  return { ...b, before: facts(await tb.task(b.id)) }
}
/** Scripts `answers`, returns the session once, and answers the requests made for it. */
async function returnWith(tb, s, answers, options) {
  await tb.call('updaterAnswers', { answers })
  const from = await tb.call('updaterCallCount')
  await finish(tb, s, options)
  return settledCalls(tb, from)
}
/** C §7: rejected whole: the one request was made, nothing of the answer written, invalid-output recorded. */
async function assertRejected(tb, id, before, calls) {
  assert.equal(calls.length, 1, 'exactly one request, no retry: ' + json(calls.map((c) => c.user)))
  const t = await tb.task(id)
  assert.deepEqual(facts(t), before, 'nothing written: ' + json(t))
  assert.ok(activityNames(t, UPDATER.skip.invalidOutput), 'activity records invalid-output: ' + json(t.activity))
}

// ---------------------------------------------------------------- B1: the one request

row(world, 'TBU-UC-02', 'request shape', 'one request with no session, no tools, the fixed system text (the same at every return) and exactly one user message: the JSON {tasks:[{id, title, status, progress, note}], report}', async (tb) => {
  const { id, s } = await ready(tb, 'shape')
  const report = FIXTURE.reportText('shape')
  const [call, ...more] = await returnWith(tb, s, [patch([])], { text: report })
  assert.deepEqual(more, [], 'one request')
  assert.equal(call.sessionId, null, 'no session')
  assert.equal(call.tools, 0, 'no tool declarations')
  assert.deepEqual(call.roles, USER_ONLY, 'exactly one message, the user one: ' + json(call.roles))
  assert.ok(call.system.length > 0, 'a system text')
  const body = requestOf(call)
  assert.ok(body, 'the user text is JSON: ' + call.user)
  assert.deepEqual(sortedKeys(body), UPDATER.requestKeys, 'its keys: ' + json(body))
  assert.equal(body.report, report)
  assert.equal(body.tasks.length, 1, 'the one bound task: ' + json(body.tasks))
  assert.deepEqual(sortedKeys(body.tasks[0]), UPDATER.taskKeys, 'a task row\'s keys')
  const t = await tb.task(id)
  assert.deepEqual(body.tasks[0], { id, title: t.title, status: t.status, progress: t.progress, note: t.note })
  // The fixed instructions: a second return's request carries the same system text.
  const [second] = await returnWith(tb, s, [patch([])])
  assert.equal(second.system, call.system, 'the fixed system text')
})
row(world, 'TBU-UC-02', 'failing request', 'a request whose reply is an error finish is not retried (one request) and writes nothing', async (tb) => {
  const { id, s, before } = await ready(tb, 'failing')
  const calls = await returnWith(tb, s, [{ script: [{ fail: UPDATER_FIXTURE.failCode }] }, patch([{ taskId: id, progress: FIXTURE.otherProgress }])])
  assert.equal(calls.length, 1, 'no retry')
  assert.deepEqual(facts(await tb.task(id)), before)
})

// ---------------------------------------------------------------- B2: answers rejected whole

const note = () => UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars)
for (const [label, answer] of [
  ['invalid JSON', (id) => patch([{ taskId: id, progress: FIXTURE.otherProgress }]).slice(0, -1)],
  ['prose around the JSON', (id) => UPDATER_FIXTURE.around + patch([{ taskId: id, progress: FIXTURE.otherProgress }])],
  ['a code fence', (id) => UPDATER_FIXTURE.fence + patch([{ taskId: id, progress: FIXTURE.otherProgress }]) + UPDATER_FIXTURE.fenceEnd],
  ['an extra top-level key', (id) => JSON.stringify({ patch: [{ taskId: id, progress: FIXTURE.otherProgress }], [UPDATER_FIXTURE.extraKey]: true })],
  ['patch not an array', (id) => JSON.stringify({ patch: { taskId: id, progress: FIXTURE.otherProgress } })],
  ['a row with a title', (id) => patch([{ taskId: id, progress: FIXTURE.otherProgress, title: FIXTURE.title('renamed') }])],
  ['a row with another key', (id) => patch([{ taskId: id, progress: FIXTURE.otherProgress, [UPDATER_FIXTURE.extraKey]: true }])],
  ['an unbound task', (id, other) => patch([{ taskId: id, progress: FIXTURE.otherProgress }, { taskId: other, progress: FIXTURE.otherProgress }])],
  ['a duplicate taskId', (id) => patch([{ taskId: id, progress: FIXTURE.otherProgress }, { taskId: id, noteAppend: note() }])],
]) {
  row(world, 'TBU-EP-05', label, 'an answer with ' + label + ' is rejected whole: one request, nothing written, invalid-output', async (tb) => {
    const { id, s, before } = await ready(tb, 'reject')
    const other = await tb.addOne(FIXTURE.title('unbound'))
    const calls = await returnWith(tb, s, [answer(id, other)])
    await assertRejected(tb, id, before, calls)
    assert.equal((await tb.task(other)).progress, FIXTURE.startProgress, 'the unbound task is untouched')
  })
}

// ---------------------------------------------------------------- B2: boundaries

for (const [label, value] of [['-1', UPDATER.progressMin - 1], ['101', UPDATER.progressMax + 1], ['50.5', UPDATER_FIXTURE.halfProgress], ['"50"', UPDATER_FIXTURE.stringProgress]]) {
  row(world, 'TBU-BVA-01', 'progress ' + label, 'progress ' + label + ' (beside a valid noteAppend) rejects the whole answer', async (tb) => {
    const { id, s, before } = await ready(tb, 'progress ' + label)
    await assertRejected(tb, id, before, await returnWith(tb, s, [patch([{ taskId: id, progress: value, noteAppend: note() }])]))
  })
}
for (const [label, text] of [['blank', () => UPDATER_FIXTURE.blank], ['401 characters', () => UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars + 1)]]) {
  row(world, 'TBU-BVA-01', 'noteAppend ' + label, 'a noteAppend that is ' + label + ' (beside a valid progress) rejects the whole answer', async (tb) => {
    const { id, s, before } = await ready(tb, 'note ' + label)
    await assertRejected(tb, id, before, await returnWith(tb, s, [patch([{ taskId: id, progress: FIXTURE.otherProgress, noteAppend: text() }])]))
  })
}
row(world, 'TBU-BVA-01', 'progress 0', 'progress 0 is accepted and written; no status change', async (tb) => {
  const { id, s } = await ready(tb, 'zero')
  await returnWith(tb, s, [patch([{ taskId: id, progress: UPDATER.progressMin }])])
  assert.deepEqual([(await tb.task(id)).progress, (await tb.task(id)).status], [UPDATER.progressMin, STATUS.inProgress])
})
row(world, 'TBU-BVA-01', 'noteAppend 400', 'a noteAppend of exactly 400 characters is accepted and appended', async (tb) => {
  const { id, s } = await ready(tb, 'four hundred')
  const text = note()
  assert.equal(text.length, UPDATER.noteMaxChars, 'precondition')
  await returnWith(tb, s, [patch([{ taskId: id, noteAppend: text }])])
  const t = await tb.task(id)
  assert.ok(t.note.includes(text), 'appended: ' + json(t.note))
  assert.equal(t.status, STATUS.inProgress)
})
row(world, 'TBU-BVA-01', 'empty patch', 'an empty patch is accepted: nothing changes, no invalid-output', async (tb) => {
  const { id, s, before } = await ready(tb, 'empty')
  const calls = await returnWith(tb, s, [patch([])])
  assert.equal(calls.length, 1)
  const t = await tb.task(id)
  assert.deepEqual(facts(t), before)
  assert.ok(!activityNames(t, UPDATER.skip.invalidOutput), 'accepted, not invalid-output: ' + json(t.activity))
})

// ---------------------------------------------------------------- B6: the reply's finish

for (const [label, script] of [
  ['tool calls', (id) => [{ text: patch([{ taskId: id, progress: FIXTURE.otherProgress }]) }, { tool: UPDATER_FIXTURE.tool, args: { id, progress: FIXTURE.otherProgress } }]],
  ['max-tokens', (id) => [{ text: patch([{ taskId: id, progress: FIXTURE.otherProgress }]), finish: UPDATER_FIXTURE.maxTokens }]],
]) {
  row(world, 'TBU-EP-06', label, 'a reply with a valid patch that finishes with ' + label + ' is invalid-output: one request, nothing written', async (tb) => {
    const { id, s, before } = await ready(tb, label)
    await assertRejected(tb, id, before, await returnWith(tb, s, [{ script: script(id) }]))
  })
}

// ---------------------------------------------------------------- B4: all or nothing at commit

/**
 * Two tasks A, B bound to one session, each at a known progress; the return's request held in flight.
 * `returned` is the pending return (its observers wait for the request), so a case acts and calls
 * `release(f)` while it is still in flight, then awaits it (harness: the request is released at once).
 */
async function inFlight(tb, label, rows) {
  const a = await ready(tb, label + ' a')
  const b = await bound(tb, label + ' b', a.s)
  await tb.ok(TOOL.update, { id: b.id, progress: FIXTURE.progress })
  const ids = { a: a.id, b: b.id }
  await tb.call('updaterAnswers', { answers: [{ script: [{ text: patch(rows(ids)) }], hold: true }] })
  const from = await tb.call('updaterCallCount')
  const before = { a: facts(await tb.task(a.id)), b: facts(await tb.task(b.id)) }
  const returned = finish(tb, a.s)
  assert.ok(await until(async () => (await tb.call('updaterHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the request is in flight')
  return { ...ids, s: a.s, from, before, returned }
}
/** Lets the held request answer and waits for the return to be handled. */
async function release(tb, f) { await tb.call('updaterRelease'); await f.returned }
const both = (ids) => [{ taskId: ids.a, progress: FIXTURE.otherProgress, noteAppend: UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars) }, { taskId: ids.b, progress: FIXTURE.otherProgress, noteAppend: UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars) }]
const onlyB = (ids) => [both(ids)[1]]
const detachA = async (tb, f) => { const binding = (await tb.task(f.a)).sessions.find((x) => x.sessionId === f.s); await tb.ok(TOOL.detach, { taskId: f.a, bindingId: binding.bindingId }) }
for (const [label, rows, act] of [
  ['A leaves in_progress (blocked)', both, (tb, f) => tb.ok(TOOL.update, { id: f.a, status: STATUS.blocked })],
  ['A leaves in_progress (dropped)', both, (tb, f) => tb.ok(TOOL.update, { id: f.a, status: STATUS.dropped })],
  ['A\'s binding is detached', both, detachA],
]) {
  row(world, 'TBU-DT-01', label, 'a patch of A and B while ' + label + ' during the request: nothing is written to A or B, and the skip is stale', async (tb) => {
    const f = await inFlight(tb, 'stale', rows)
    await act(tb, f)
    await release(tb, f)
    await settledCalls(tb, f.from)
    const [a, b] = [await tb.task(f.a), await tb.task(f.b)]
    assert.deepEqual(facts(b), f.before.b, 'nothing of B (still valid) is written: ' + json(b))
    assert.deepEqual([a.progress, a.note], [f.before.a.progress, f.before.a.note], 'nothing of A is written: ' + json(a))
    assert.ok(activityNames(a, UPDATER.skip.stale) || activityNames(b, UPDATER.skip.stale), 'activity records stale: ' + json([a.activity, b.activity]))
  })
}
row(world, 'TBU-DT-01', 'current work refused at commit', 'isCurrentWorkTurn false while the request is in flight: nothing of the patch is written', async (tb) => {
  const f = await inFlight(tb, 'not current', both)
  await tb.call('coreCurrentWork', { value: false })
  await release(tb, f)
  await settledCalls(tb, f.from)
  assert.deepEqual([facts(await tb.task(f.a)), facts(await tb.task(f.b))], [f.before.a, f.before.b])
})
for (const [label, act] of [
  ['an unrelated task is added', (tb) => tb.addOne(FIXTURE.title('unrelated'))],
  ['an unpatched task in scope leaves in_progress', (tb, f) => tb.ok(TOOL.update, { id: f.a, status: STATUS.blocked })],
]) {
  row(world, 'TBU-DT-01', label, 'contrast: a patch of B only while ' + label + ' during the request is written (progress and note), no status change', async (tb) => {
    const f = await inFlight(tb, 'contrast', onlyB)
    await act(tb, f)
    await release(tb, f)
    const b = await tb.taskWhen(f.b, (t) => t.progress === FIXTURE.otherProgress, 'B written')
    assert.ok(b.note.length > f.before.b.note.length, 'the note appended: ' + json(b.note))
    assert.equal(b.status, STATUS.inProgress)
  })
}

// ---------------------------------------------------------------- B5: no message, no wake

/** What reached Fishball for one task since `mark`: each notice's wake flag and receipt (its text is data). */
const delivered = async (tb, id, mark) => (await tb.noticesOf(id, mark)).map((n) => ({ wake: n.wake === true, receipt: n.receipt }))
row(world, 'TBU-ST-01', 'no message or wake', 'the update itself sends Fishball nothing: a return whose patch is applied delivers exactly what the same return delivers with the updater off, and no notice carries the patch', async (tb) => {
  await setModel(tb, null)
  const off = await bound(tb, 'silent off')
  let mark = await tb.noticeMark()
  await finish(tb, off.s)
  await tb.quiet()
  const withoutUpdate = await delivered(tb, off.id, mark)
  await setModel(tb, MODEL)
  const on = await bound(tb, 'silent on')
  const text = UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars)
  await tb.call('updaterAnswers', { answers: [patch([{ taskId: on.id, progress: FIXTURE.otherProgress, noteAppend: text }])] })
  const from = await tb.call('updaterCallCount')
  mark = await tb.noticeMark()
  await finish(tb, on.s)
  await tb.taskWhen(on.id, (t) => t.progress === FIXTURE.otherProgress, 'the patch applied')
  await tb.quiet()
  assert.equal((await tb.call('updaterCalls', { from })).length, 1, 'one request')
  assert.deepEqual(await delivered(tb, on.id, mark), withoutUpdate, 'the same notices as without the update')
  assert.ok(!(await tb.notices(mark)).some((n) => String(n.text).includes(text)), 'no notice carries the patch')
})
