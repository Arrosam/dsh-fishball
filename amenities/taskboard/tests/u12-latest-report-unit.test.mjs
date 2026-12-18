/**
 * U12 "Only the latest report" (split task U12; DESIGN §41; the lead's requirements of 2026-12-19).
 * Written from the requirements and the agreed interface contract alone, never from the new product source:
 * the v4 unit harness drives the real board service, store and scheduler over an in-memory store with an
 * injected clock, and executes the task table's own `taskboard_report_own` entry (src/task-entries.js) for a
 * task Session bound by identity. Techniques: EP, BVA, decision tables (DT) and state transitions (ST).
 *
 * Case matrix (measured input -> observation points -> expected result):
 * U12-U1 (BVA/EP/DT arguments, ST card state) text missing / empty / whitespace-only or non-string -> invalid-input
 *   on text; another task's taskId -> task-not-owned; any extra key -> invalid-input naming it; stale
 *   expectedVersion (v-1, v+1, 0, -1) -> stale on expectedVersion; matching expectedVersion accepted; done and
 *   dropped cards -> TASK_CLOSED; each refusal writes and commits nothing and wakes nobody. Nonblank text is
 *   stored exactly (padded, multiline, tabs, emoji, 4,097 code points); success answers {ok, task} equal to
 *   taskboard_read_own's card, version + 1, latestReport {text, at} persisted on the task record only; the
 *   previous report is replaced, other tasks' records are untouched, and no report list, history or transcript
 *   key exists.
 * U12-U2 (ST queue order) two concurrent publishes on one task both succeed in commit order: versions are
 *   base+1 and base+2, the higher version's text is the one stored and shown, and nothing else changes.
 * U12-U3 (ST ordinary updates, DT statuses) note, title, procedure, block, awaiting_review, close (dropped/done)
 *   and the owner's reopen preserve latestReport on open and closed views, never overwrite or create it; a
 *   task that never reported has no latestReport throughout.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { keysDeep } from './system/cases.mjs'
import { FAKE_CORE, unique } from './system/constants.mjs'
import { BLOCK, PROCEDURE, STATUS, answer, v4World } from './v4-support.mjs'

const { taskEntries } = await importBound(path.join(import.meta.dirname, '..', 'src', 'task-entries.js'))

const U12 = Object.freeze({
  tool: 'taskboard_report_own', read: 'taskboard_read_own',
  answerKeys: Object.freeze(['ok', 'task']), reportKeys: Object.freeze(['at', 'text']),
  code: Object.freeze({ invalidInput: 'invalid-input', stale: 'stale', closed: 'TASK_CLOSED', notOwned: 'task-not-owned' }),
  field: Object.freeze({ text: 'text', expectedVersion: 'expectedVersion' }),
  forbiddenKeys: Object.freeze(['reports', 'reportHistory', 'reportList', 'latestReports', 'transcript']),
})
const DATA = Object.freeze({
  sessionPrefix: 'session-fbtest-u12-', callId: 'fbtest-u12-call',
  marker: (label) => 'fbtest-u12-' + label + '-' + unique(),
})
const json = (value) => JSON.stringify(value)
const execOf = (agent) => ({ callId: DATA.callId, rootCallId: DATA.callId, agent, signal: new AbortController().signal })
/** One task entry's execute; a throw fails the case (the operation returns its refusals). */
async function execute(entry, args, agent) {
  try { return await entry.execute(args, execOf(agent)) } catch (error) { return assert.fail(entry.name + ' threw: ' + (error?.code ?? '') + ' ' + error?.message) }
}
/** The own entries of taskId from the default task table, for a task Session bound by identity to it. */
function ownPort(w, taskId) {
  const agent = Object.freeze({ id: DATA.sessionPrefix + taskId })
  const identity = Object.freeze({ role: FAKE_CORE.role.task, sessionId: agent.id, taskId })
  const entries = taskEntries({ service: w.service, agent, identity })
  const entry = (name) => {
    const found = entries.find((e) => e.name === name)
    assert.ok(found, name + ' in the task table: ' + json(entries.map((e) => e.name)))
    return found
  }
  return {
    id: taskId, agent,
    report: (args) => execute(entry(U12.tool), args, agent),
    async read() {
      const out = await execute(entry(U12.read), { taskId }, agent)
      assert.equal(out?.ok, true, json(out))
      return out.task
    },
  }
}
function assertRefusal(value, code, field) {
  assert.equal(value?.ok, false, 'refused: ' + json(value))
  assert.equal(value.code, code, 'code: ' + json(value))
  if (field !== undefined) assert.equal(value.field, field, 'field: ' + json(value))
  assert.ok(!Object.hasOwn(value, 'task'), 'no card in a refusal: ' + json(value))
}
function assertNoReportLists(value) {
  const keys = keysDeep(value)
  const bad = [...U12.forbiddenKeys].filter((key) => keys.has(key))
  assert.deepEqual(bad, [], 'no report list, history or transcript key: ' + json([...keys]))
}
const state = (w) => ({ doc: json(w.doc()), commits: w.commits.length, notices: w.notices.length })
async function fresh(w, label, extra) {
  const id = await w.addOne('fbtest u12 ' + label, extra)
  const port = ownPort(w, id)
  await w.stop()
  return port
}
/** report(args) is refused (code, field) with no commit, no notice and the stored document unchanged. */
async function refusedUnit(w, port, args, code, field) {
  await w.tick()
  const before = state(w)
  const out = await port.report(args)
  assertRefusal(out, code, field)
  await w.tick()
  assert.deepEqual(state(w), before, 'nothing written')
  return out
}
/** report succeeds: {ok, task}, one commit, own read equal to the answer, version + 1, exact text persisted. */
async function reportOk(w, port, text, expectedVersion) {
  await w.tick()
  const [beforeDoc, beforeCard, commits] = [JSON.parse(json(w.doc())), await port.read(), w.commits.length]
  const args = { taskId: port.id, text, ...(expectedVersion === undefined ? {} : { expectedVersion }) }
  const out = await port.report(args)
  assert.equal(out?.ok, true, 'accepted: ' + json(out))
  assert.deepEqual(Object.keys(out).sort(), [...U12.answerKeys].sort(), 'only ok and task: ' + json(Object.keys(out)))
  assert.equal(w.commits.length, commits + 1, 'one board write')
  const card = await port.read()
  assert.deepEqual(out.task, card, 'the answer is the card taskboard_read_own shows')
  assert.equal(card.version, beforeCard.version + 1, 'version + 1')
  assert.equal(card.latestReport?.text, text, 'text stored exactly')
  assert.deepEqual(Object.keys(card.latestReport ?? {}).sort(), [...U12.reportKeys].sort(), 'latestReport {text, at}: ' + json(card.latestReport))
  assert.ok(card.latestReport?.at !== undefined && card.latestReport?.at !== null && card.latestReport?.at !== '', 'at present: ' + json(card.latestReport))
  assert.deepEqual(w.task(port.id).latestReport, card.latestReport, 'persisted on the task record as latestReport')
  assertNoReportLists(card)
  assertNoReportLists(w.task(port.id))
  const afterDoc = JSON.parse(json(w.doc()))
  for (const task of afterDoc.tasks) {
    if (task.id === port.id) continue
    assert.deepEqual(task, beforeDoc.tasks.find((x) => x.id === task.id), 'another task record is untouched: ' + task.id)
  }
  return card
}

test('U12-U1 BVA/EP/DT report arguments and card states: blank or non-string text -> invalid-input text; extra keys -> invalid-input key; stale version -> stale expectedVersion; closed -> TASK_CLOSED; matching version and exact nonblank text accepted; nothing written on refusal', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'args A')
  const B = await fresh(w, 'args B')
  const valid = DATA.marker('valid')
  const badText = [
    ['text missing', { taskId: A.id }], ['text empty', { taskId: A.id, text: '' }], ['text spaces', { taskId: A.id, text: '   ' }],
    ['text tabs and newlines', { taskId: A.id, text: ' \t\r\n ' }], ['text null', { taskId: A.id, text: null }],
    ['text number', { taskId: A.id, text: 42 }], ['text boolean', { taskId: A.id, text: false }],
    ['text array', { taskId: A.id, text: ['x'] }], ['text object', { taskId: A.id, text: { text: 'x' } }],
  ]
  for (const [label, args] of badText) await refusedUnit(w, A, args, U12.code.invalidInput, U12.field.text).catch((e) => { e.message = label + ': ' + e.message; throw e })
  const extras = [
    ['status', STATUS.done], ['note', DATA.marker('note')], ['id', B.id], ['report', 'x'],
    ['latestReport', { text: 'x', at: 1 }], ['reports', ['x']], ['at', 123], ['taskIds', [A.id]],
    ['project', 'p_default'], ['role', FAKE_CORE.role.main], ['asManager', true], ['kind', 'work'], ['title', 'x'],
  ]
  for (const [key, value] of extras) {
    await refusedUnit(w, A, { taskId: A.id, text: valid, [key]: value }, U12.code.invalidInput, key).catch((e) => { e.message = 'extra key ' + key + ': ' + e.message; throw e })
  }
  await refusedUnit(w, A, { taskId: B.id, text: valid }, U12.code.notOwned)
  await refusedUnit(w, B, { taskId: A.id, text: valid }, U12.code.notOwned)
  const version = (await A.read()).version
  for (const at of [version - 1, version + 1, 0, -1]) {
    await refusedUnit(w, A, { taskId: A.id, text: valid, expectedVersion: at }, U12.code.stale, U12.field.expectedVersion).catch((e) => { e.message = 'expectedVersion ' + at + ': ' + e.message; throw e })
  }
  for (const [label, close] of [['dropped', STATUS.dropped], ['done', STATUS.done]]) {
    const id = await w.addOne('fbtest u12 closed ' + label)
    await w.ok({ id, status: close })
    const port = ownPort(w, id)
    await refusedUnit(w, port, { taskId: id, text: valid }, U12.code.closed).catch((e) => { e.message = label + ' card: ' + e.message; throw e })
  }

  const exacts = [
    ['one character', 'x'], ['padded', '  leading and trailing  '], ['multiline tabs', 'line1\nline2\tend'],
    ['emoji', '报告 🐟😀'], ['long', 'x'.repeat(4096) + '🐟'],
  ]
  let previous
  for (const [label, text] of exacts) {
    previous = label === 'padded' ? 'previous report ' + DATA.marker('old') : previous
    if (label === 'padded') await reportOk(w, A, previous)
    const card = await reportOk(w, A, text)
    assert.equal(card.latestReport.text, text, label + ': stored exactly')
    if (label === 'padded') assert.ok(!json(w.task(A.id)).includes(previous), 'the previous report is replaced on the record')
  }
  const current = (await A.read()).version
  const matched = await reportOk(w, A, 'matched expectedVersion', current)
  assert.equal(matched.version, current + 1)
  assert.equal(matched.latestReport.text, 'matched expectedVersion')
  for (const port of [A, B]) {
    const card = await port.read()
    if (port === B) {
      assert.ok(!Object.hasOwn(card, 'latestReport'), 'B never reported: no latestReport')
      assert.ok(!Object.hasOwn(w.task(B.id), 'latestReport'), 'B stored without latestReport')
    }
  }
})

test('U12-U2 ST queue order: two concurrent publishes on one task both commit; the later version holds the final text and no other task changes', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'queue A')
  const B = await fresh(w, 'queue B')
  const base = (await A.read()).version
  const [t1, t2] = [DATA.marker('concurrent one'), DATA.marker('concurrent two')]
  const [r1, r2] = await Promise.all([A.report({ taskId: A.id, text: t1 }), A.report({ taskId: A.id, text: t2 })])
  assert.equal(r1?.ok, true, 'first accepted: ' + json(r1))
  assert.equal(r2?.ok, true, 'second accepted: ' + json(r2))
  assert.deepEqual([r1.task.version, r2.task.version].sort((a, b) => a - b), [base + 1, base + 2], 'two commits in order')
  const last = r1.task.version > r2.task.version ? r1 : r2
  const card = await A.read()
  assert.equal(card.version, base + 2, 'both writes committed')
  assert.deepEqual(card.latestReport, last.task.latestReport, 'the later commit is the latest report')
  assert.equal(card.latestReport.text, last === r1 ? t1 : t2)
  assert.deepEqual(w.task(A.id).latestReport, card.latestReport, 'stored latest matches')
  assertNoReportLists(card)
  const b = await B.read()
  assert.ok(!Object.hasOwn(b, 'latestReport'), 'B never reported')
})

test('U12-U3 ST ordinary updates: note, title, procedure, block, review, close and reopen preserve latestReport on open and closed views; a task without a report never acquires one', async (t) => {
  const w = await v4World(t)
  const A = await fresh(w, 'state A')
  const B = await fresh(w, 'state B')
  await w.bindTask(A.id, A.agent.id)
  await w.bindTask(B.id, B.agent.id)
  const marker = DATA.marker('process')
  const text = DATA.marker('report')
  await reportOk(w, A, text)
  const saved = (await A.read()).latestReport
  // A procedure task's status follows its steps, so the procedure update is exercised on its own task.
  const procedureTask = await fresh(w, 'procedure report')
  const procedureReport = await reportOk(w, procedureTask, DATA.marker('procedure report'))
  const procedureOut = await w.update({ id: procedureTask.id, procedure: PROCEDURE([['check']]) })
  assert.equal(procedureOut?.ok, true, 'procedure update accepted: ' + json(procedureOut))
  assert.deepEqual((await procedureTask.read()).latestReport, procedureReport.latestReport, 'procedure update preserves latestReport')
  assert.deepEqual(w.task(procedureTask.id).latestReport, procedureReport.latestReport, 'stored procedure task keeps latestReport')
  const updates = [
    ['note', { id: A.id, note: marker }],
    ['title', { id: A.id, title: 'fbtest u12 renamed ' + DATA.marker('title') }],
    ['block', { id: A.id, status: STATUS.blocked, block: BLOCK.time() }],
    ['awaiting_review', { id: A.id, status: STATUS.awaitingReview, review: { whatToReview: marker, howToVerify: marker } }],
  ]
  for (const [label, args] of updates) {
    const out = await w.update(args)
    assert.equal(out?.ok, true, label + ' accepted: ' + json(out))
    const card = await A.read()
    assert.deepEqual(card.latestReport, saved, label + ' preserves latestReport')
    assert.ok(!json(card.latestReport).includes(marker), label + ' does not write the marker into the report')
    assert.equal(w.view(A.id)?.latestReport?.text, text, label + ': the view keeps latestReport')
    if ([STATUS.dropped].includes(card.status)) assert.deepEqual(w.view(A.id)?.latestReport, saved, label + ': closed view includes latestReport')
  }
  const awaiting = await A.read()
  assert.equal(awaiting.status, STATUS.awaitingReview)
  const approved = await answer(() => w.service.approve({ taskId: A.id, expectedVersion: awaiting.version, reviewId: awaiting.review.id }))
  assert.equal(approved?.ok, true, 'owner Approve accepted: ' + json(approved))
  const closedDone = await A.read()
  assert.equal(closedDone.status, STATUS.done, 'Approve closes the card')
  assert.deepEqual(closedDone.latestReport, saved, 'Approve preserves latestReport on the closed card')
  assert.deepEqual(w.view(A.id)?.latestReport, saved, 'board view of the approved closed card keeps latestReport')
  assert.deepEqual(w.task(A.id).latestReport, saved, 'stored approved task keeps latestReport')
  assertNoReportLists(closedDone)
  const reopened = await w.reopen(A.id, 'fbtest continue ' + DATA.marker('instruction'))
  assert.equal(reopened?.ok, true, 'owner reopen accepted: ' + json(reopened))
  const afterReopen = await A.read()
  assert.equal(afterReopen.status, STATUS.inProgress)
  assert.deepEqual(afterReopen.latestReport, saved, 'reopen preserves latestReport')
  const dropped = await w.update({ id: A.id, status: STATUS.dropped })
  assert.equal(dropped?.ok, true, 'dropped accepted: ' + json(dropped))
  const closedDrop = await A.read()
  assert.equal(closedDrop.status, STATUS.dropped)
  assert.deepEqual(closedDrop.latestReport, saved, 'closed dropped view keeps latestReport')
  assert.deepEqual(w.view(A.id)?.latestReport, saved, 'board view of the closed dropped card keeps latestReport')
  assertNoReportLists(closedDrop)

  // B never reports: ordinary updates on open, closed and reopened cards never create latestReport.
  const bUpdates = [
    ['note', { id: B.id, note: marker }], ['title', { id: B.id, title: 'fbtest u12 B ' + DATA.marker('title') }],
    ['block', { id: B.id, status: STATUS.blocked, block: BLOCK.time() }],
    ['awaiting_review', { id: B.id, status: STATUS.awaitingReview, review: { whatToReview: marker, howToVerify: marker } }],
    ['dropped', { id: B.id, status: STATUS.dropped }],
  ]
  for (const [label, args] of bUpdates) {
    const out = await w.update(args)
    assert.equal(out?.ok, true, label + ' B accepted: ' + json(out))
    for (const [name, card] of [['own read', await B.read()], ['view', w.view(B.id)], ['stored', w.task(B.id)]]) {
      assert.ok(!Object.hasOwn(card, 'latestReport'), label + ' B ' + name + ' has no latestReport')
    }
  }
  const bReopen = await w.reopen(B.id, 'fbtest continue B ' + DATA.marker('instruction'))
  assert.equal(bReopen?.ok, true, 'B reopen accepted: ' + json(bReopen))
  assert.ok(!Object.hasOwn((await B.read()), 'latestReport'), 'reopened B still has no latestReport')
  const bDone = await w.update({ id: B.id, status: STATUS.done })
  assert.equal(bDone?.ok, true, 'B done accepted: ' + json(bDone))
  assert.ok(!Object.hasOwn((await B.read()), 'latestReport'), 'closed B still has no latestReport')
  assert.ok(!Object.hasOwn(w.task(B.id), 'latestReport'), 'stored B still has no latestReport')
  const procedureB = await fresh(w, 'procedure no report')
  const bProcedure = await w.update({ id: procedureB.id, procedure: PROCEDURE([['check']]) })
  assert.equal(bProcedure?.ok, true, 'B procedure update accepted: ' + json(bProcedure))
  assert.ok(!Object.hasOwn((await procedureB.read()), 'latestReport'), 'procedure update creates no latestReport')
  assert.ok(!Object.hasOwn(w.task(procedureB.id), 'latestReport'), 'stored procedure-only B has no latestReport')
})