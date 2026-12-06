// System rows of the auto-update (C §7; V3: notes only, no progress): off without an owner-picked model, the one
// tool-less request and its shape, whole-answer rejection (a progress row included, whatever its value), the
// noteAppend bounds, the reply's finish, the all-or-nothing commit against changes made meanwhile, the skipped
// returns, and no message or wake from the update itself. See USE-CASES.md (TBU-*). No implementation file was read.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, FIXTURE, MODEL, ROUTE, STATUS, TOOL, UPDATER, UPDATER_FIXTURE, WAIT } from './system/constants.mjs'
import { inputs, row, sortedKeys, statusChange } from './system/cases.mjs'
import { USER_ONLY, activityNames, bound, finish, patch, requestOf, setModel, settledCalls } from './system/updater.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { bodyOf, procedureTask, staff, stepIdOf, stepOf } from './system/procedures.mjs'

const world = sharedWorld('tb-update')
const facts = (t) => ({ note: t.note, status: t.status, version: t.version })
const note = () => UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars)
/** One bound in_progress task with the model on; answers {id, s, before}. */
async function ready(tb, label) {
  await setModel(tb, MODEL)
  const b = await bound(tb, label)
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
  assert.deepEqual([t.note, t.status], [before.note, before.status], 'nothing written: ' + json(t))
  assert.ok(activityNames(t, UPDATER.skip.invalidOutput), 'activity records invalid-output: ' + json(t.activity))
}

row(world, 'TBU-EP-01', 'off', 'with no owner-picked model a completed attached return makes zero LLM requests', async (tb) => {
  assert.equal((await setModel(tb, null)).status, ROUTE.status.ok)
  const { s } = await bound(tb, 'off')
  const from = await tb.call('updaterCallCount')
  await finish(tb, s)
  assert.deepEqual(await settledCalls(tb, from), [])
})
row(world, 'TBU-UC-01', 'request and patch', 'one request with no session, no tools, the fixed system text and one user message, the JSON {report, tasks:[{id, title, status, note}]} of the bound task only; its noteAppend is applied without a status change', async (tb) => {
  const { id, s } = await ready(tb, 'shape')
  const unbound = await tb.addOne(FIXTURE.title('unbound'))
  const report = FIXTURE.reportText('shape')
  const [call, ...more] = await returnWith(tb, s, [patch([{ taskId: id, noteAppend: FIXTURE.noteAppend }])], { text: report })
  assert.deepEqual(more, [], 'one request')
  assert.deepEqual([call.sessionId, call.tools, call.roles], [null, 0, USER_ONLY], json(call))
  assert.ok(call.system.length > 0, 'a system text')
  const body = requestOf(call)
  assert.ok(body, 'the user text is JSON: ' + call.user)
  assert.deepEqual(sortedKeys(body), UPDATER.requestKeys)
  assert.equal(body.report, report)
  assert.ok(!call.user.includes(unbound), 'no unbound task in scope')
  const t = await tb.taskWhen(id, (x) => x.note.includes(FIXTURE.noteAppend), 'the note appended')
  assert.deepEqual([body.tasks.length, body.tasks[0].id, body.tasks[0].title, body.tasks[0].status], [1, id, t.title, STATUS.inProgress], json(body.tasks))
  assert.deepEqual(sortedKeys(body.tasks[0]), UPDATER.taskKeys, 'a task row has no progress')
  assert.equal(t.status, STATUS.inProgress, 'never a status change')
  const [second] = await returnWith(tb, s, [patch([])])
  assert.equal(second.system, call.system, 'the fixed system text')
})
// R3-P2 (the independent review; the owner's decision of 2026-12-06, relayed by the lead): the request row names the
// procedure step the returning session is bound to, {id, name} and nothing else of the procedure (no sibling step, no
// instruction), as the settings' disclosure now says (view/cases.mjs R3-P2-updater); Off still sends nothing.
row(world, 'R3-P2-updater', 'procedure step', 'a session bound to one of two sibling steps returns: with the model off zero requests; with it on, the user JSON is exactly {report, tasks:[{id, title, status, note, step:{id, name}}]} with the bound step only, and neither the sibling\'s name nor any step instruction appears in the request', async (tb) => {
  const [boundName, siblingName] = [FIXTURE.name('r3 bound step'), FIXTURE.name('r3 sibling step')]
  const [boundInstruction, siblingInstruction] = [FIXTURE.name('r3 bound instruction'), FIXTURE.name('r3 sibling instruction')]
  const id = await procedureTask(tb, 'r3 updater', bodyOf('r3 updater', [[stepOf(boundName, { instruction: boundInstruction }), stepOf(siblingName, { instruction: siblingInstruction })]]))
  await setModel(tb, null)
  const { s } = await staff(tb, id, boundName)
  assert.deepEqual(await returnWith(tb, s, [patch([])]), [], 'off: no request')
  await setModel(tb, MODEL)
  const report = FIXTURE.reportText('r3 step')
  const [call, ...more] = await returnWith(tb, s, [patch([])], { text: report })
  assert.deepEqual(more, [], 'one request')
  const t = await tb.task(id)
  assert.deepEqual(requestOf(call), { report, tasks: [{ id, title: t.title, status: t.status, note: t.note, step: { id: stepIdOf(t, boundName), name: boundName } }] }, 'the disclosed projection: ' + call.user)
  for (const word of [siblingName, boundInstruction, siblingInstruction]) assert.ok(!call.user.includes(word), 'not sent: ' + word)
})
/** [label, answer(id, unbound)]: each rejected whole (C §7; V3: progress whatever its value; the noteAppend bounds). */
const REJECTED = Object.freeze([
  ['invalid JSON', (id) => patch([{ taskId: id, noteAppend: note() }]).slice(0, -1)],
  ['prose around the JSON', (id) => UPDATER_FIXTURE.around + patch([{ taskId: id, noteAppend: note() }])],
  ['a code fence', (id) => UPDATER_FIXTURE.fence + patch([{ taskId: id, noteAppend: note() }]) + UPDATER_FIXTURE.fenceEnd],
  ['an extra top-level key', (id) => JSON.stringify({ patch: [{ taskId: id, noteAppend: note() }], [UPDATER_FIXTURE.extraKey]: true })],
  ['patch not an array', (id) => JSON.stringify({ patch: { taskId: id, noteAppend: note() } })],
  ['a row with a title', (id) => patch([{ taskId: id, noteAppend: note(), title: FIXTURE.title('renamed') }])],
  ['a row with a status', (id) => patch([{ taskId: id, noteAppend: note(), status: STATUS.done }])],
  ['a row with another key', (id) => patch([{ taskId: id, noteAppend: note(), [UPDATER_FIXTURE.extraKey]: true }])],
  ...UPDATER_FIXTURE.progressValues.map(([l, progress]) => ['a row with progress ' + l, (id) => patch([{ taskId: id, noteAppend: note(), progress }])]),
  ['an unbound task', (id, other) => patch([{ taskId: id, noteAppend: note() }, { taskId: other, noteAppend: note() }])],
  ['a duplicate taskId', (id) => patch([{ taskId: id, noteAppend: note() }, { taskId: id, noteAppend: note() }])],
  ['a blank noteAppend', (id) => patch([{ taskId: id, noteAppend: UPDATER_FIXTURE.blank }])],
  ['a noteAppend of 401 characters', (id) => patch([{ taskId: id, noteAppend: UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars + 1) }])],
])
row(world, 'TBU-EP-02', 'rejected whole', 'an answer with ' + REJECTED.map(([l]) => l).join(' / ') + ' is rejected whole: one request, nothing written, invalid-output; the unbound task untouched', async (tb) => {
  await inputs(REJECTED, async (label, answer) => {
    const { id, s, before } = await ready(tb, 'reject')
    const other = await tb.addOne(FIXTURE.title('unbound'))
    const otherBefore = facts(await tb.task(other))
    await assertRejected(tb, id, before, await returnWith(tb, s, [answer(id, other)]))
    assert.deepEqual(facts(await tb.task(other)), otherBefore, 'the unbound task is untouched')
  })
})
row(world, 'TBU-BVA-01', 'noteAppend 400 / empty patch', 'a noteAppend of exactly 400 characters is appended; an empty patch changes nothing and is not invalid-output', async (tb) => {
  const { id, s, before } = await ready(tb, 'four hundred')
  await returnWith(tb, s, [patch([])])
  const untouched = await tb.task(id)
  assert.deepEqual(facts(untouched), before)
  assert.ok(!activityNames(untouched, UPDATER.skip.invalidOutput), json(untouched.activity))
  const text = note()
  assert.equal(text.length, UPDATER.noteMaxChars, 'precondition')
  await returnWith(tb, s, [patch([{ taskId: id, noteAppend: text }])])
  const t = await tb.task(id)
  assert.ok(t.note.includes(text), 'appended: ' + json(t.note))
  assert.equal(t.status, STATUS.inProgress)
})
row(world, 'TBU-EP-03', 'unfinished replies', 'a reply that finishes with an error, tool calls or max-tokens writes nothing and is not retried (one request)', async (tb) => {
  await inputs([
    ['an error finish', () => [{ fail: UPDATER_FIXTURE.failCode }]],
    ['tool calls', (id) => [{ text: patch([{ taskId: id, noteAppend: note() }]) }, { tool: UPDATER_FIXTURE.tool, args: { id, note: note() } }]],
    ['max-tokens', (id) => [{ text: patch([{ taskId: id, noteAppend: note() }]), finish: UPDATER_FIXTURE.maxTokens }]],
  ], async (label, script) => {
    const { id, s, before } = await ready(tb, label)
    const calls = await returnWith(tb, s, [{ script: script(id) }, patch([{ taskId: id, noteAppend: note() }])])
    assert.equal(calls.length, 1, 'no retry')
    assert.deepEqual(facts(await tb.task(id)), before)
  })
})
row(world, 'TBU-EP-04', 'skipped returns', 'with a model, a stopped turn, a truncated or empty final text and a return that is not current work make zero requests', async (tb) => {
  await inputs([['a stopped turn', { outcome: FAKE_CORE.outcome.stopped }], ['a truncated final text', { truncated: true }], ['an empty final text', { text: FIXTURE.emptyText }], ['not current work', null]], async (label, options) => {
    const { s } = await ready(tb, 'skip')
    if (options === null) await tb.call('coreCurrentWork', { value: false })
    const from = await tb.call('updaterCallCount')
    try {
      await finish(tb, s, options ?? {})
      assert.deepEqual(await settledCalls(tb, from), [])
    } finally { if (options === null) await tb.call('coreCurrentWork', { value: true }) }
  })
})
row(world, 'TBU-EP-05', 'only bound open', 'a return is scoped only to its own in-progress binding, not a review on a different worker', async (tb) => {
  const { id, s } = await ready(tb, 'open')
  const { id: review } = await bound(tb, 'in review')
  await tb.ok(TOOL.update, statusChange(review, STATUS.awaitingReview))
  const calls = await returnWith(tb, s, [patch([])])
  assert.equal(calls.length, 1)
  assert.ok(calls[0].user.includes(id) && !calls[0].user.includes(review), calls[0].user)
})

/** Hold a worker return's one-task updater request while another action changes the board. */
async function inFlight(tb, label) {
  const { id, s, before } = await ready(tb, label)
  await tb.call('updaterAnswers', { answers: [{ script: [{ text: patch([{ taskId: id, noteAppend: note() }]) }], hold: true }] })
  const returned = finish(tb, s)
  assert.ok(await until(async () => (await tb.call('updaterHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the request is in flight')
  return { id, s, before, returned }
}
async function release(tb, f) { await tb.call('updaterRelease'); await f.returned }
const detach = async (tb, { id, s }) => {
  const binding = (await tb.task(id)).sessions.find((x) => x.sessionId === s)
  await tb.ok(TOOL.detach, { taskId: id, bindingId: binding.bindingId })
}
row(world, 'TBU-DT-01', 'fences', 'during the return request the task becoming blocked or dropped, its binding detached or current work refused at commit fences the note write; an unrelated added task or another worker\'s task leaving in_progress does not', async (tb) => {
  await inputs([
    ['task becomes blocked', (tb, f) => tb.ok(TOOL.update, statusChange(f.id, STATUS.blocked)), true],
    ['task becomes dropped', (tb, f) => tb.ok(TOOL.update, { id: f.id, status: STATUS.dropped }), true],
    ['binding is detached', detach, true],
    ['current work is refused at commit', (tb) => tb.call('coreCurrentWork', { value: false }), true],
    ['an unrelated task is added', (tb) => tb.addOne(FIXTURE.title('unrelated')), false],
    ['a task bound to another worker leaves in_progress', async (tb) => { const { id } = await bound(tb, 'other worker'); await tb.ok(TOOL.update, statusChange(id, STATUS.blocked)) }, false],
  ], async (label, act, fenced) => {
    const f = await inFlight(tb, label)
    // The fake core's current-work answer is reset per case only, so each input restores it.
    try { await act(tb, f) } finally { await release(tb, f); await tb.call('coreCurrentWork', { value: true }) }
    if (fenced) {
      await tb.quiet()
      assert.equal((await tb.task(f.id)).note, f.before.note)
      return
    }
    const after = await tb.taskWhen(f.id, (task) => task.note.length > f.before.note.length, 'the note written')
    assert.equal(after.status, STATUS.inProgress)
  })
})
/** What reached Fishball for one task since `mark`: each notice's wake flag and receipt (its text is data). */
const delivered = async (tb, id, mark) => (await tb.noticesOf(id, mark)).map((n) => ({ wake: n.wake === true, receipt: n.receipt }))
row(world, 'TBU-ST-01', 'no message or wake', 'the update itself sends Fishball nothing: a return whose patch is applied delivers exactly what the same return delivers with the updater off, and no notice carries the patch', async (tb) => {
  await setModel(tb, null)
  const off = await bound(tb, 'silent off')
  let mark = await tb.noticeMark()
  await finish(tb, off.s)
  await tb.quiet()
  const withoutUpdate = await delivered(tb, off.id, mark)
  const on = await ready(tb, 'silent on')
  const text = note()
  mark = await tb.noticeMark()
  await returnWith(tb, on.s, [patch([{ taskId: on.id, noteAppend: text }])])
  await tb.taskWhen(on.id, (t) => t.note.includes(text), 'the patch applied')
  await tb.quiet()
  assert.deepEqual(await delivered(tb, on.id, mark), withoutUpdate, 'the same notices as without the update')
  assert.ok(!(await tb.notices(mark)).some((n) => String(n.text).includes(text)), 'no notice carries the patch')
})
