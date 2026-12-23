/**
 * U12 "Only the latest report" (split task U12; DESIGN §41; the lead's requirements of 2026-12-19).
 * Written from the requirements and the agreed interface contract alone, never from the new product source;
 * system world: a real DSH with this package and the fake core offering registerTaskSetup, taskTools with the
 * S02 guard and taskPort as core does. Techniques: EP, BVA, decision tables (DT) and state transitions (ST).
 *
 * Case matrix (measured input -> observation points -> expected result):
 * U12-TOOLS (declaration/registration) taskboard_report_own is declared for a task Session with properties
 *   {taskId, text, expectedVersion?} (taskId required, expectedVersion optional); a task sees exactly the own read,
*   block, submit, watch, append and report tools, main sees none of the own tools, and taskTools.register names
 *   exactly those seven own tools (with B07's own step).
 * U12-1 (acceptance U12-1; EP/ST) A publishes A1, B publishes B1, A publishes A2 through their own task Sessions.
 *   Success answers {ok, task} equal to taskboard_read_own's card, version + 1, with latestReport {text, at}; A's
 *   card and stored record hold A2 only and B's hold B1 only; taskboard_read, boardView and taskboard_read_own
 *   all project latestReport; the page stream notifies each board commit and its frame carries the report; no
 *   report list, history or transcript key is present.
 * U12-2 (acceptance U12-2; DT/EP) A has report R1; unique markers are then written only into notes, title,
 *   review, chat and process/activity (owner feedback): A's latestReport stays R1 without any marker; a task
 *   with no report receives the same note/review/chat/activity updates and still has no latestReport anywhere
 *   (own read, read, boardView, stored record); a fresh card has no latestReport.
 * U12-REFUSALS (DT/BVA/EP security) missing/blank/non-string taskId -> task-id-required; B's, unknown or
 *   near-miss taskId or B's Session asking for A -> task-not-owned; blank/non-string/missing text ->
 *   invalid-input field text; an unknown extra argument -> invalid-input naming the key; stale expectedVersion
 *   (v-1, v+1, 0, -1) -> stale on expectedVersion; each refusal changes nothing: version, revision, stored
 *   report, activity, wakes and queue; a matching expectedVersion is accepted.
 * U12-PRESERVE (ST/DT) ordinary taskboard_update changes of note, title, procedure and status preserve
 *   latestReport on taskboard_read, boardView, taskboard_read_own and the stored record, and never overwrite or
 *   create it; owner Approve, Reopen and close transitions are exercised in the unit row U12-U3.
 * U12-ORDER (ST queue) sequential publishes C1 then C2 keep C2; two concurrent publishes D1/D2 both commit and
 *   the later version's text is stored and shown; other tasks' reports are untouched.
 */
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { inputs, keysDeep, row } from './system/cases.mjs'
import { FAKE_CORE, FIXTURE, ROUTE, SEND_BACK, STATUS, TOOL, TOOLS, WAIT, unique } from './system/constants.mjs'
import { json, sharedWorld } from './system/world.mjs'

const U12 = Object.freeze({
  tool: 'taskboard_report_own', read: 'taskboard_read_own',
  ownTools: Object.freeze(['taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own', 'taskboard_append_own', 'taskboard_report_own', 'taskboard_ask_project', 'taskboard_give_up_own', 'taskboard_step']),
  parameters: Object.freeze(['expectedVersion', 'taskId', 'text']),
  answerKeys: Object.freeze(['ok', 'task']), reportKeys: Object.freeze(['at', 'text']),
  code: Object.freeze({ invalidInput: 'invalid-input', stale: 'stale', closed: 'TASK_CLOSED', required: 'task-id-required', notOwned: 'task-not-owned' }),
  field: Object.freeze({ text: 'text', expectedVersion: 'expectedVersion' }),
  forbiddenKeys: Object.freeze(['reports', 'reportHistory', 'reportList', 'latestReports', 'transcript']),
})
const DATA = Object.freeze({
  worldEnv: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' }),
  marker: (label) => 'fbtest-u12-' + label + '-' + unique(),
})
const world = sharedWorld('tb-u12-report', { env: DATA.worldEnv })

/** A task Session as core makes one: a new DSH session bound to taskId through the board's port, its task setups run. */
async function taskSession(tb, taskId) {
  const sessionId = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId, taskId })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session: ' + json(bound))
  return sessionId
}
/** A quiet blocked task bound to its own task Session. */
async function boundTask(tb, label, extra = {}) {
  const id = await tb.addBlocked(FIXTURE.title(label), extra)
  return { id, session: await taskSession(tb, id) }
}
/** One own tool executed in the task Session's scope: {value} or {threw} (the S02 guard throws its refusal). */
async function ownTool(tb, sessionId, name, args) {
  const out = await tb.call('tool', { sessionId, name, args })
  assert.ok(!out.missing, name + ' is registered in the task Session')
  return out
}
/** A thrown S02 refusal or a returned one; a refusal carries no card record. */
function refusedOut(out, code, field) {
  if (out.threw) {
    assert.equal(out.threw.code, code, 'thrown refusal: ' + json(out.threw))
    return out.threw
  }
  const value = out.value
  assert.equal(value?.ok, false, 'refused: ' + json(value))
  assert.equal(value.code, code, 'code: ' + json(value))
  if (field !== undefined) assert.equal(value.field, field, 'field: ' + json(value))
  assert.ok(!Object.hasOwn(value, 'task'), 'no card in a refusal: ' + json(value))
  return value
}
function assertNoReportLists(value) {
  const keys = keysDeep(value)
  const bad = [...U12.forbiddenKeys].filter((key) => keys.has(key))
  assert.deepEqual(bad, [], 'no report list, history or transcript key: ' + json([...keys]))
}
/** The success answer {ok, task} only, task = own read card; returns the answer value. */
function successOut(out) {
  assert.ok(!out.threw, 'not thrown: ' + json(out.threw))
  const value = out.value
  assert.equal(value?.ok, true, 'accepted: ' + json(value))
  assert.deepEqual(Object.keys(value).sort(), [...U12.answerKeys].sort(), 'only ok and task: ' + json(Object.keys(value)))
  return value
}
/** Publish text through session for taskId: asserts the whole success contract and returns the task card. */
async function published(tb, sessionId, taskId, text, expectedVersion) {
  const before = await tb.task(taskId)
  const args = { taskId, text, ...(expectedVersion === undefined ? {} : { expectedVersion }) }
  const value = successOut(await ownTool(tb, sessionId, U12.tool, args))
  const task = value.task
  assert.equal(task.id, taskId, 'the answer is the caller\'s own card: ' + json(task))
  assert.equal(task.version, before.version + 1, 'version + 1')
  assert.equal(task.latestReport?.text, text, 'text stored exactly')
  assert.deepEqual(Object.keys(task.latestReport ?? {}).sort(), [...U12.reportKeys].sort(), 'latestReport {text, at}: ' + json(task.latestReport))
  assert.ok(task.latestReport?.at !== undefined && task.latestReport?.at !== null && task.latestReport?.at !== '', 'at present: ' + json(task.latestReport))
  const own = await ownTool(tb, sessionId, U12.read, { taskId })
  assert.ok(!own.threw, 'own read not thrown: ' + json(own.threw))
  assert.deepEqual(task, own.value.task, 'the answer is taskboard_read_own\'s card')
  assert.deepEqual(task, await tb.task(taskId), 'main\'s taskboard_read card agrees')
  const stored = (await tb.storedBoard()).tasks.find((t) => t.id === taskId)
  assert.deepEqual(stored.latestReport, task.latestReport, 'the task record persists latestReport')
  assertNoReportLists(task)
  assertNoReportLists(stored)
  return task
}
/** Every projection carries expected latestReport: taskboard_read, full read, boardView route, stored record. */
async function assertProjected(tb, taskId, expected) {
  const card = await tb.task(taskId)
  assert.deepEqual(card.latestReport, expected, 'taskboard_read card latestReport')
  const full = (await tb.read()).tasks.find((t) => t.id === taskId)
  assert.deepEqual(full.latestReport, expected, 'taskboard_read full list latestReport')
  const view = (await tb.board()).tasks.find((t) => t.id === taskId)
  assert.deepEqual(view.latestReport, expected, 'boardView latestReport')
  const stored = (await tb.storedBoard()).tasks.find((t) => t.id === taskId)
  assert.deepEqual(stored.latestReport, expected, 'stored task latestReport')
  assertNoReportLists(full)
  assertNoReportLists(view)
  return { card, full, view, stored }
}
/** What a refusal must not change: stored board (version, revision, report, activity), both cards, wakes and queue. */
async function snapshot(tb, ids) {
  return {
    stored: json(await tb.storedBoard()),
    cards: await Promise.all(ids.map((id) => tb.task(id).then((t) => json(t)))),
    notices: await tb.noticeMark(),
    queue: await tb.call('coreTaskQueueCount'),
  }
}

row(world, 'U12-TOOLS', 'declaration', 'U12 report tool: a task Session declares taskboard_report_own {taskId, text, expectedVersion?} with taskId required and expectedVersion optional; a task sees exactly the own read, block, submit, watch, append, report and step tools, main none of the own-only tools, and taskTools.register names exactly those eight own tools (PS1-WORKER adds the request to its Project)', async (tb) => {
  const a = await boundTask(tb, 'u12 tools A')
  const params = await tb.call('toolParameters', { sessionId: a.session, name: U12.tool })
  assert.deepEqual(Object.keys(params?.properties ?? {}).sort(), [...U12.parameters], json(params))
  assert.equal(params.properties.taskId.type, 'string', 'taskId is a string')
  const required = params.required ?? []
  assert.ok(required.includes('taskId') && !required.includes('expectedVersion'), 'taskId required, expectedVersion optional: ' + json(required))
  const names = [...new Set([...TOOLS, ...U12.ownTools])]
  assert.deepEqual(await tb.call('visibleTools', { sessionId: a.session, names }), Object.fromEntries(names.map((n) => [n, U12.ownTools.includes(n)])), 'task Session sees only the eight own tools')
  assert.deepEqual(await tb.call('visibleTools', { sessionId: tb.manager, names }), Object.fromEntries(names.map((n) => [n, TOOLS.includes(n)])), 'main sees its management tools and none of the own tools')
  assert.deepEqual([...new Set((await tb.call('coreTaskRoles')).taskTools)].sort(), [...U12.ownTools].sort(), 'every registered task tool is an own tool')
})

row(world, 'U12-1', 'publish order', 'EP/ST acceptance U12-1: A publishes A1, B publishes B1, A publishes A2 -> A card shows only A2 and B only B1 in own read, taskboard_read, boardView and stored task; each publish answers {ok, task} with version + 1, latestReport {text, at}, refreshes the page stream frame and leaves no report list, history or transcript', async (tb) => {
  const a = await boundTask(tb, 'u12 A')
  const b = await boundTask(tb, 'u12 B')
  const [a1, b1, a2] = [DATA.marker('A first'), DATA.marker('B first'), DATA.marker('A second')]
  const baseA = (await tb.task(a.id)).version
  const baseB = (await tb.task(b.id)).version
  const firstA = await published(tb, a.session, a.id, a1)
  assert.equal(firstA.latestReport.text, a1)
  assert.ok(!Object.hasOwn((await tb.task(b.id)), 'latestReport'), 'B has no report before publishing')
  const firstB = await published(tb, b.session, b.id, b1)
  assert.equal(firstB.latestReport.text, b1)
  assert.equal((await tb.task(a.id)).version, baseA + 1, 'B\'s publish does not touch A')
  const watch = { kind: FAKE_CORE.watch.topic, name: FAKE_CORE.topic, taskId: a.id }
  assert.ok(await tb.call('coreWatch', watch), 'the board page topic offers onChange')
  const beforeWatch = await tb.call('coreWatchCount', watch)
  const secondA = await published(tb, a.session, a.id, a2)
  assert.equal(secondA.version, baseA + 2, 'A version + 1 per publish')
  assert.equal(secondA.latestReport.text, a2)
  assert.equal((await tb.task(b.id)).version, baseB + 1, 'A\'s second publish does not touch B')
  assert.ok(await until(async () => (await tb.call('coreWatchCount', watch)) > beforeWatch, WAIT.untilMs, WAIT.pollMs), 'the board commit notifies the page stream')
  const frames = await tb.call('coreWatchFrames', watch)
  assert.equal(frames.at(-1)?.latestReport?.text, a2, 'the page-stream frame carries the latest report: ' + json(frames.at(-1)))
  const frame = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
  const frameA = frame?.board?.tasks?.find((t) => t.id === a.id)
  const frameB = frame?.board?.tasks?.find((t) => t.id === b.id)
  assert.deepEqual([frameA?.latestReport?.text, frameB?.latestReport?.text], [a2, b1], 'current board frame carries both reports')
  const projA = await assertProjected(tb, a.id, secondA.latestReport)
  const projB = await assertProjected(tb, b.id, firstB.latestReport)
  assert.equal(projA.card.latestReport.text, a2, 'A card shows A2')
  assert.equal(projB.card.latestReport.text, b1, 'B card shows B1')
  assert.ok(!json(projA.stored).includes(a1), 'A\'s previous report is not kept on the task record')
  const ownA = await ownTool(tb, a.session, U12.read, { taskId: a.id })
  const ownB = await ownTool(tb, b.session, U12.read, { taskId: b.id })
  assert.deepEqual([ownA.value.task.latestReport, ownB.value.task.latestReport], [secondA.latestReport, firstB.latestReport], 'taskboard_read_own projects each report')
  assertNoReportLists(await tb.read())
  assertNoReportLists(await tb.board())
  assertNoReportLists(await tb.storedBoard())
})

row(world, 'U12-2', 'no fabrication', 'DT/EP acceptance U12-2: markers written only into process/activity (chat turn, owner feedback) and ordinary note/title/review updates never enter A\'s report, which stays R1; B with the same process and note/review/chat activity but never reporting has no latestReport in own read, read, boardView or stored task; a fresh card has none', async (tb) => {
  const a = await boundTask(tb, 'u12 no-fab A')
  const r1 = DATA.marker('old report R1')
  const feedbackMarker = DATA.marker('feedback process')
  const chatMarker = DATA.marker('chat process')
  const noteMarker = DATA.marker('note process')
  const reviewMarker = DATA.marker('review process')
  const saved = await published(tb, a.session, a.id, r1)
  await tb.ok(TOOL.update, { id: a.id, note: noteMarker })
  assert.equal((await tb.task(a.id)).latestReport.text, r1, 'note update preserves R1')
  await tb.ok(TOOL.update, { id: a.id, title: FIXTURE.title('u12 process title ' + noteMarker) })
  assert.equal((await tb.task(a.id)).latestReport.text, r1, 'title update preserves R1')
  await tb.ok(TOOL.update, { id: a.id, status: STATUS.awaitingReview, review: { whatToReview: reviewMarker, howToVerify: reviewMarker } })
  assert.equal((await tb.task(a.id)).latestReport.text, r1, 'review update preserves R1')
  const turn = await tb.call('turn', { sessionId: a.session, text: chatMarker })
  assert.ok(Array.isArray(turn) && turn.length > 0, 'precondition: chat turn ran')
  const reviewId = (await tb.task(a.id)).review?.id
  assert.ok(reviewId, 'precondition: A awaits review with a review id')
  const sent = await tb.post(SEND_BACK.route, { taskId: a.id, reviewId, feedback: feedbackMarker })
  assert.deepEqual([sent.status, sent.json?.ok], [ROUTE.status.ok, true], 'precondition: owner feedback accepted: ' + sent.text)
  const after = await tb.task(a.id)
  assert.ok((after.activity ?? []).some((line) => json(line).includes(feedbackMarker)), 'precondition: the marker is in A\'s activity/process: ' + json(after.activity))
  assert.deepEqual(after.latestReport, saved.latestReport, 'the old report is retained unchanged')
  assert.equal(after.latestReport.text, r1)
  for (const marker of [feedbackMarker, chatMarker, noteMarker, reviewMarker]) assert.ok(!json(after.latestReport).includes(marker), 'no marker in latestReport: ' + marker)
  await assertProjected(tb, a.id, saved.latestReport)
  const ownA = await ownTool(tb, a.session, U12.read, { taskId: a.id })
  assert.deepEqual(ownA.value.task.latestReport, saved.latestReport, 'own read keeps R1 without any marker')

  const b = await boundTask(tb, 'u12 no-fab B', { note: noteMarker })
  await tb.ok(TOOL.update, { id: b.id, note: noteMarker, title: FIXTURE.title('u12 no-fab B ' + noteMarker) })
  await tb.ok(TOOL.update, { id: b.id, status: STATUS.awaitingReview, review: { whatToReview: reviewMarker, howToVerify: reviewMarker } })
  const bChat = await tb.call('turn', { sessionId: b.session, text: chatMarker })
  assert.ok(Array.isArray(bChat) && bChat.length > 0, 'precondition: B\'s chat turn ran')
  const bReviewId = (await tb.task(b.id)).review?.id
  const bSent = await tb.post(SEND_BACK.route, { taskId: b.id, reviewId: bReviewId, feedback: feedbackMarker })
  assert.deepEqual([bSent.status, bSent.json?.ok], [ROUTE.status.ok, true], 'precondition: B\'s owner feedback accepted: ' + bSent.text)
  const bCard = await tb.task(b.id)
  assert.ok((bCard.activity ?? []).some((line) => json(line).includes(feedbackMarker)), 'precondition: the marker is in B\'s activity/process')
  for (const [name, value] of [['taskboard_read', bCard], ['own read', (await ownTool(tb, b.session, U12.read, { taskId: b.id })).value.task], ['boardView', (await tb.board()).tasks.find((t) => t.id === b.id)], ['stored task', (await tb.storedBoard()).tasks.find((t) => t.id === b.id)]]) {
    assert.ok(!Object.hasOwn(value, 'latestReport'), name + ' of never-reporting B has no latestReport: ' + json(value))
  }
  const fresh = await tb.addBlocked(FIXTURE.title('u12 fresh no report'))
  assert.ok(!Object.hasOwn(await tb.task(fresh), 'latestReport'), 'a fresh card has no latestReport')
})

row(world, 'U12-REFUSALS', 'refusals', 'DT/BVA/EP: missing or blank or non-string taskId -> task-id-required; B\'s, unknown or near-miss taskId or B\'s Session asking for A -> task-not-owned; missing, blank or non-string text -> invalid-input field text; any extra key -> invalid-input naming it; stale expectedVersion (v-1, v+1, 0, -1) -> stale on expectedVersion; no refusal changes version, revision, stored report, activity, wakes or queue; the matching expectedVersion is accepted', async (tb) => {
  const a = await boundTask(tb, 'u12 refusal A')
  const b = await boundTask(tb, 'u12 refusal B')
  const baseText = DATA.marker('refusal baseline')
  const baseline = await published(tb, a.session, a.id, baseText)
  await tb.quiet()
  const valid = DATA.marker('refusal valid')
  const current = (await tb.task(a.id)).version
  const required = [
    ['no taskId', { text: valid }], ['empty taskId', { taskId: '', text: valid }], ['blank taskId', { taskId: '   ', text: valid }],
    ['tab taskId', { taskId: '\t', text: valid }], ['null taskId', { taskId: null, text: valid }], ['number taskId', { taskId: 42, text: valid }],
    ['array taskId', { taskId: [a.id], text: valid }], ['whole-board shape', { taskIds: [a.id, b.id], text: valid }],
  ].map(([label, args]) => [label, a.session, args, U12.code.required])
  const notOwned = [
    ['B\'s taskId', a.session, { taskId: b.id, text: valid }], ['B\'s taskId with taskIds', a.session, { taskId: b.id, taskIds: [a.id, b.id], text: valid }],
    ['unknown taskId', a.session, { taskId: FIXTURE.oldId(12), text: valid }], ['trailing space taskId', a.session, { taskId: a.id + ' ', text: valid }],
    ['leading space taskId', a.session, { taskId: ' ' + a.id, text: valid }], ['one short taskId', a.session, { taskId: a.id.slice(0, -1), text: valid }],
    ['B\'s Session asking for A', b.session, { taskId: a.id, text: valid }],
  ].map(([label, session, args]) => [label, session, args, U12.code.notOwned])
  const invalidText = [
    ['text missing', { taskId: a.id }], ['text empty', { taskId: a.id, text: '' }], ['text spaces', { taskId: a.id, text: '   ' }],
    ['text tabs and newlines', { taskId: a.id, text: ' \t\r\n ' }], ['text null', { taskId: a.id, text: null }],
    ['text number', { taskId: a.id, text: 42 }], ['text boolean', { taskId: a.id, text: true }],
    ['text array', { taskId: a.id, text: ['x'] }], ['text object', { taskId: a.id, text: { text: 'x' } }],
  ].map(([label, args]) => [label, a.session, args, U12.code.invalidInput, U12.field.text])
  const extraKeys = [
    ['status', STATUS.done], ['note', DATA.marker('forged note')], ['id', b.id], ['report', 'x'],
    ['latestReport', { text: 'x', at: 1 }], ['reports', ['x']], ['at', 123], ['taskIds', [a.id]],
    ['project', 'p_default'], ['role', FAKE_CORE.role.main], ['asManager', true], ['kind', 'work'], ['title', 'x'],
  ].map(([key, value]) => ['extra key ' + key, a.session, { taskId: a.id, text: valid, [key]: value }, U12.code.invalidInput, key])
  const stale = [current - 1, current + 1, 0, -1].map((at) => ['expectedVersion ' + at, a.session, { taskId: a.id, text: valid, expectedVersion: at }, U12.code.stale, U12.field.expectedVersion])
  const initial = await snapshot(tb, [a.id, b.id])
  await inputs([...required, ...notOwned, ...invalidText, ...extraKeys, ...stale], async (label, sessionId, args, code, field) => {
    const before = await snapshot(tb, [a.id, b.id])
    refusedOut(await ownTool(tb, sessionId, U12.tool, args), code, field)
    assert.deepEqual(await snapshot(tb, [a.id, b.id]), before, label + ': nothing changed')
  })
  await tb.quiet()
  assert.deepEqual(await snapshot(tb, [a.id, b.id]), initial, 'all refusals changed nothing')
  assert.deepEqual((await tb.task(a.id)).latestReport, baseline.latestReport, 'A\'s stored report stays the baseline')
  assert.ok(!Object.hasOwn(await tb.task(b.id), 'latestReport'), 'B still has no report')
  const matched = await published(tb, a.session, a.id, valid, current)
  assert.equal(matched.version, current + 1, 'matching expectedVersion accepted')
})

row(world, 'U12-PRESERVE', 'ordinary updates', 'ST/DT: ordinary note, title and status updates on a reporting task preserve its latestReport on taskboard_read, boardView, taskboard_read_own and the stored record, never overwrite or create one; a task that never reported receives the same updates and still has no latestReport; owner Approve, Reopen, close and procedure preservation are exercised in the state-transition unit row (U12-U3)', async (tb) => {
  const aId = await tb.addOne(FIXTURE.title('u12 preserve A'))
  const a = { id: aId, session: await taskSession(tb, aId) }
  await tb.quiet()
  const r1 = DATA.marker('preserve report')
  const marker = DATA.marker('preserve marker')
  const saved = (await published(tb, a.session, a.id, r1)).latestReport
  for (const [label, args] of [
    ['note', { id: a.id, note: marker }], ['title', { id: a.id, title: FIXTURE.title('u12 preserve renamed') }],
    ['awaiting review', { id: a.id, status: STATUS.awaitingReview, review: { whatToReview: marker, howToVerify: marker } }],
  ]) {
    const out = await tb.ok(TOOL.update, args)
    assert.deepEqual(out.task?.latestReport ?? (await tb.task(a.id)).latestReport, saved, label + ': preserved')
    assert.deepEqual((await ownTool(tb, a.session, U12.read, { taskId: a.id })).value.task.latestReport, saved, label + ': own read preserves latestReport')
    await assertProjected(tb, a.id, saved)
  }
  assert.ok(!json((await tb.task(a.id)).latestReport).includes(marker), 'the process marker never enters the report')

  // A procedure task's status follows its steps, so the procedure update is exercised on its own card.
  const procedureId = await tb.addOne(FIXTURE.title('u12 preserve procedure'))
  const procedureSession = await taskSession(tb, procedureId)
  const procedureReport = DATA.marker('procedure report')
  const savedProcedure = (await published(tb, procedureSession, procedureId, procedureReport)).latestReport
  await tb.ok(TOOL.update, { id: procedureId, procedure: { name: 'fbtest u12 procedure', stages: [{ steps: [{ name: 'check' }] }] } })
  assert.deepEqual((await tb.task(procedureId)).latestReport, savedProcedure, 'procedure update preserves latestReport')
  await assertProjected(tb, procedureId, savedProcedure)

  const b = await boundTask(tb, 'u12 preserve no report')
  await tb.ok(TOOL.update, { id: b.id, note: marker, title: FIXTURE.title('u12 preserve B renamed') })
  const bReview = await tb.ok(TOOL.update, { id: b.id, status: STATUS.awaitingReview, review: { whatToReview: marker, howToVerify: marker } })
  assert.ok(bReview.task && !Object.hasOwn(bReview.task, 'latestReport'), 'ordinary update creates no latestReport')
  for (const value of [await tb.task(b.id), await ownTool(tb, b.session, U12.read, { taskId: b.id }).then((out) => out.value.task), (await tb.storedBoard()).tasks.find((t) => t.id === b.id), (await tb.board()).tasks.find((t) => t.id === b.id)]) {
    assert.ok(!Object.hasOwn(value, 'latestReport'), 'a task that never reported has no latestReport: ' + json(value))
  }
  const bProcedureId = await tb.addOne(FIXTURE.title('u12 preserve B procedure'))
  await tb.ok(TOOL.update, { id: bProcedureId, procedure: { name: 'fbtest u12 procedure B', stages: [{ steps: [{ name: 'check' }] }] } })
  assert.ok(!Object.hasOwn(await tb.task(bProcedureId), 'latestReport'), 'procedure update never creates a report')
})
row(world, 'U12-ORDER', 'queue order', 'ST: sequential C1 then C2 keeps C2 at version + 2; two concurrent publishes D1/D2 both succeed, commit versions base+1 and base+2, the later version\'s text is the stored and shown latestReport, and other tasks\' reports are untouched', async (tb) => {
  const c = await boundTask(tb, 'u12 order C')
  const d = await boundTask(tb, 'u12 order D')
  const [c1, c2] = [DATA.marker('C first'), DATA.marker('C second')]
  const baseC = (await tb.task(c.id)).version
  await published(tb, c.session, c.id, c1)
  const finalC = await published(tb, c.session, c.id, c2)
  assert.equal(finalC.version, baseC + 2)
  assert.equal(finalC.latestReport.text, c2, 'sequential last commit wins')
  await assertProjected(tb, c.id, finalC.latestReport)
  assert.ok(!json((await tb.storedBoard()).tasks.find((t) => t.id === c.id)).includes(c1), 'C1 replaced on the task record')
  const baseD = (await tb.task(d.id)).version
  const [d1, d2] = [DATA.marker('D first'), DATA.marker('D second')]
  const outs = await Promise.all([
    ownTool(tb, d.session, U12.tool, { taskId: d.id, text: d1 }),
    ownTool(tb, d.session, U12.tool, { taskId: d.id, text: d2 }),
  ])
  const values = outs.map((out) => successOut(out))
  const versions = values.map((v) => v.task.version).sort((x, y) => x - y)
  assert.deepEqual(versions, [baseD + 1, baseD + 2], 'both concurrent publishes committed in queue order')
  const last = values.find((v) => v.task.version === baseD + 2)
  const finalD = await tb.task(d.id)
  assert.equal(finalD.version, baseD + 2, 'final version')
  assert.equal(finalD.latestReport.text, last.task.latestReport.text, 'the later commit decides the last report')
  assert.ok([d1, d2].includes(finalD.latestReport.text), 'one of the concurrent texts')
  await assertProjected(tb, d.id, finalD.latestReport)
  assert.equal((await tb.task(c.id)).latestReport.text, c2, 'C\'s report is untouched by D\'s publishes')
})
