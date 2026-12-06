// The auto-update (C §7; V3: notes only): one tool-less request per return, whole-answer rejection, the noteAppend bound,
// the reply's finish, the commit fenced by changes made meanwhile, skipped returns, no message of its own (TBU-*).
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, FIXTURE, MODEL, STATUS, TOOL, UPDATER, UPDATER_FIXTURE, WAIT } from './system/constants.mjs'
import { inputs, row, sortedKeys, statusChange } from './system/cases.mjs'
import { USER_ONLY, activityNames, bound, finish, patch, requestOf, setModel, settledCalls } from './system/updater.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { bodyOf, procedureTask, staff, stepIdOf, stepOf } from './system/procedures.mjs'

const world = sharedWorld('tb-update')
const facts = (t) => ({ note: t.note, status: t.status, version: t.version })
const note = () => UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars)
const append = (id, extra = {}) => ({ taskId: id, noteAppend: note(), ...extra })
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

row(world, 'TBU-UC-01', 'request and patch', 'one request with no session, no tools, the fixed system text and one user message {report, tasks:[{id, title, status, note}]} of the returning binding\'s task only (not another worker\'s task in review); its noteAppend of exactly 400 characters is applied without a status change; an empty patch then changes nothing and is not invalid-output', async (tb) => {
  const { id, s } = await ready(tb, 'shape')
  const { id: review } = await bound(tb, 'in review')
  await tb.ok(TOOL.update, statusChange(review, STATUS.awaitingReview))
  const [report, text] = [FIXTURE.reportText('shape'), note()]
  const [call, ...more] = await returnWith(tb, s, [patch([{ taskId: id, noteAppend: text }])], { text: report })
  assert.deepEqual([more, call.sessionId, call.tools, call.roles, call.system.length > 0], [[], null, 0, USER_ONLY, true], json(call))
  const body = requestOf(call)
  assert.deepEqual([sortedKeys(body), body.report, body.tasks.length, sortedKeys(body.tasks[0])], [UPDATER.requestKeys, report, 1, UPDATER.taskKeys], call.user)
  assert.ok(!call.user.includes(review), 'only the returning binding\'s task')
  const t = await tb.taskWhen(id, (x) => x.note.includes(text), 'the note appended')
  assert.deepEqual([body.tasks[0].id, body.tasks[0].title, t.status], [id, t.title, STATUS.inProgress])
  assert.equal((await returnWith(tb, s, [patch([])]))[0].system, call.system, 'the fixed system text')
  const untouched = await tb.task(id)
  assert.ok(json(facts(untouched)) === json(facts(t)) && !activityNames(untouched, UPDATER.skip.invalidOutput), json(untouched))
})
// R3-P2 (the owner, 2026-12-06): the request names only the bound step {id, name}; with the model off nothing is sent.
row(world, 'R3-P2-updater', 'procedure step', 'a session bound to one of two sibling steps returns: model off, zero requests; on, the user JSON is exactly {report, tasks:[{id, title, status, note, step:{id, name}}]} of the bound step, with no sibling name and no instruction', async (tb) => {
  const [boundName, siblingName, boundInstruction, siblingInstruction] = ['bound step', 'sibling step', 'bound instruction', 'sibling instruction'].map((n) => FIXTURE.name('r3 ' + n))
  const id = await procedureTask(tb, 'r3 updater', bodyOf('r3 updater', [[stepOf(boundName, { instruction: boundInstruction }), stepOf(siblingName, { instruction: siblingInstruction })]]))
  await setModel(tb, null)
  const { s } = await staff(tb, id, boundName)
  assert.deepEqual(await returnWith(tb, s, [patch([])]), [], 'off: no request')
  await setModel(tb, MODEL)
  const report = FIXTURE.reportText('r3 step')
  const [call, ...more] = await returnWith(tb, s, [patch([])], { text: report })
  const t = await tb.task(id)
  assert.deepEqual([more, requestOf(call)], [[], { report, tasks: [{ id, title: t.title, status: t.status, note: t.note, step: { id: stepIdOf(t, boundName), name: boundName } }] }], call.user)
  for (const word of [siblingName, boundInstruction, siblingInstruction]) assert.ok(!call.user.includes(word), 'not sent: ' + word)
})
const REJECTED = Object.freeze([
  ['invalid JSON', (id) => patch([append(id)]).slice(0, -1)],
  ['prose around the JSON', (id) => UPDATER_FIXTURE.around + patch([append(id)])],
  ['an extra top-level key', (id) => JSON.stringify({ patch: [append(id)], [UPDATER_FIXTURE.extraKey]: true })],
  ['a row with a status', (id) => patch([append(id, { status: STATUS.done })])],
  ['a row with progress', (id) => patch([append(id, { progress: 0 })])],
  ['an unbound task', (id, other) => patch([append(id), append(other)])],
  ['a duplicate taskId', (id) => patch([append(id), append(id)])],
  ['a blank noteAppend', (id) => patch([{ taskId: id, noteAppend: UPDATER_FIXTURE.blank }])],
  ['a noteAppend of 401 characters', (id) => patch([{ taskId: id, noteAppend: UPDATER_FIXTURE.noteOf(UPDATER.noteMaxChars + 1) }])],
])
row(world, 'TBU-EP-02', 'rejected whole', 'an answer with ' + REJECTED.map(([l]) => l).join(' / ') + ' is rejected whole: one request, nothing written (the unbound task untouched), invalid-output in the activity', async (tb) => {
  await inputs(REJECTED, async (label, answer) => {
    const { id, s, before } = await ready(tb, 'reject')
    const other = await tb.addOne(FIXTURE.title('unbound'))
    const otherBefore = facts(await tb.task(other))
    assert.equal((await returnWith(tb, s, [answer(id, other)])).length, 1, 'one request, no retry')
    const t = await tb.task(id)
    assert.deepEqual([t.note, t.status, facts(await tb.task(other))], [before.note, before.status, otherBefore])
    assert.ok(activityNames(t, UPDATER.skip.invalidOutput), json(t.activity))
  })
})
row(world, 'TBU-EP-03', 'unfinished replies', 'a reply that finishes with an error, tool calls or max-tokens writes nothing and is not retried', async (tb) => {
  await inputs([
    ['an error finish', () => [{ fail: UPDATER_FIXTURE.failCode }]],
    ['tool calls', (id) => [{ text: patch([append(id)]) }, { tool: UPDATER_FIXTURE.tool, args: { id, note: note() } }]],
    ['max-tokens', (id) => [{ text: patch([append(id)]), finish: UPDATER_FIXTURE.maxTokens }]],
  ], async (label, script) => {
    const { id, s, before } = await ready(tb, label)
    assert.equal((await returnWith(tb, s, [{ script: script(id) }, patch([append(id)])])).length, 1, 'no retry')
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
    } finally { await tb.call('coreCurrentWork', { value: true }) }
  })
})
row(world, 'TBU-DT-01', 'fences', 'during the return request the task becoming blocked, its binding detached or current work refused at commit fences the note write; an unrelated added task does not', async (tb) => {
  await inputs([
    ['task becomes blocked', (tb, f) => tb.ok(TOOL.update, statusChange(f.id, STATUS.blocked)), true],
    ['binding is detached', async (tb, f) => tb.ok(TOOL.detach, { taskId: f.id, bindingId: (await tb.task(f.id)).sessions[0].bindingId }), true],
    ['current work is refused at commit', (tb) => tb.call('coreCurrentWork', { value: false }), true],
    ['an unrelated task is added', (tb) => tb.addOne(FIXTURE.title('unrelated')), false],
  ], async (label, act, fenced) => {
    const f = await ready(tb, label)
    await tb.call('updaterAnswers', { answers: [{ script: [{ text: patch([append(f.id)]) }], hold: true }] })
    const returned = finish(tb, f.s)
    assert.ok(await until(async () => (await tb.call('updaterHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the request is in flight')
    // The fake core's current-work answer is reset per case only, so each input restores it.
    try { await act(tb, f) } finally { await tb.call('updaterRelease'); await returned; await tb.call('coreCurrentWork', { value: true }) }
    if (fenced) { await tb.quiet(); assert.equal((await tb.task(f.id)).note, f.before.note); return }
    assert.equal((await tb.taskWhen(f.id, (task) => task.note.length > f.before.note.length, 'the note written')).status, STATUS.inProgress)
  })
})
/** What reached Fishball for one task since `mark`: each notice's wake flag and receipt (its text is data). */
const delivered = async (tb, id, mark) => (await tb.noticesOf(id, mark)).map((n) => ({ wake: n.wake === true, receipt: n.receipt }))
row(world, 'TBU-ST-01', 'no message or wake', 'the update sends Fishball nothing: an applied patch delivers exactly what the same return delivers with the updater off, and no notice carries the patch', async (tb) => {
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
  assert.deepEqual(await delivered(tb, on.id, mark), withoutUpdate)
  assert.ok(!(await tb.notices(mark)).some((n) => String(n.text).includes(text)), 'no notice carries the patch')
})
