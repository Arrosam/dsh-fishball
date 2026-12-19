/**
 * L13 (completed history stays private), the task board's half. Black box, written from the lead's L13
 * requirements only: a closed task's task record is readable by main with its verifiable details, the archived
 * process transcript is not part of that record, and repeated taskboard_read / prompt-context assembly (including a
 * fresh store over the persisted document) is read-only for done/dropped closed tasks.
 *
 * Level: system rows boot a real DSH with this package, the L13 fake core row (the L06 stand-in with a recording
 * proxy around fishballInstance) and task Tools/guards, with no fake taskSessions.create so a real DSH task Session
 * can be bound as the task's own committed session. The cold-store row reopens the real board store and service over
 * the persisted document in memory with a recording core boundary.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { FAKE_CORE, ROUTE, STATUS, SUBJECT, TOOL, WAIT, unique } from './system/constants.mjs'
import { Taskboard, json } from './system/world.mjs'
import { approve, approveBodyOf, drop, bodyOf } from './system/owner.mjs'
import { S04_CORE } from './s04/fake-core-sessions.mjs'
import { memoryDomain, openBoard } from './s04a/world.mjs'

const L13 = Object.freeze({
  ownReport: 'taskboard_report_own',
  ownSubmit: 'taskboard_submit_own',
  forbiddenKeys: Object.freeze(['transcript', 'transcripts', 'rawTranscript', 'sessionLog', 'sessionTranscript', 'sessionHistory']),
  writeOps: Object.freeze(['session_stop', 'session_release', 'session_message', 'session_read', 'session_search', 'session_start', 'session_redirect', 'session_event_read', 'session_event_search', 'session_trace']),
})
const DATA = Object.freeze({
  env: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1', [S04_CORE.env]: S04_CORE.member.noCreate }),
  review: (label) => ({ whatToReview: 'L13 what ' + label + ' ' + unique(), howToVerify: 'L13 how ' + label + ' ' + unique() }),
  marker: (label, kind) => 'fbtest-l13-' + kind + '-' + label + '-' + unique(),
})

function l13Options() {
  return {
    packages: [path.join(import.meta.dirname, '..')],
    extension: path.join(import.meta.dirname, 'l13', 'ext.mjs'),
    env: DATA.env,
    overlay: [
      { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'l13', 'fake-core.mjs') }] },
      { id: SUBJECT.name, config: { taskSessions: true } },
    ],
  }
}

let mainWorld
let mainHome
after(async () => { await mainWorld?.then((t) => t.w.stop()).catch(() => {}); removeHome(mainHome, 'tb-l13') })
const world = () => (mainWorld ??= (async () => {
  mainHome = newHome('tb-l13')
  const tb = new Taskboard(await bootWorld(mainHome, l13Options()))
  await tb.startManager()
  return tb
})())

const keysDeep = (value) => {
  const keys = new Set()
  const walk = (v) => {
    if (Array.isArray(v)) { for (const item of v) walk(item); return }
    if (v && typeof v === 'object') { for (const [k, item] of Object.entries(v)) { keys.add(k); walk(item) } }
  }
  walk(value)
  return keys
}
function assertNoProcessLeak(value, processMarkers, label) {
  const text = typeof value === 'string' ? value : json(value)
  for (const marker of processMarkers) assert.ok(!text.includes(marker), label + ': leaked archived-process marker ' + marker)
  const bad = L13.forbiddenKeys.filter((key) => keysDeep(value).has(key))
  assert.deepEqual(bad, [], label + ': no transcript key in the task record projection: ' + json([...keysDeep(value)]))
}

/** One own tool executed directly in the real task Session's scope. */
async function own(tb, sessionId, name, args) {
  const out = await tb.call('tool', { sessionId, name, args })
  assert.ok(!out.missing, name + ' is registered in the task Session')
  assert.ok(!out.threw, name + ' did not throw: ' + json(out.threw))
  assert.equal(out.value?.ok, true, name + ' succeeded: ' + json(out.value))
  return out.value
}

/** A blocked task with its own real DSH task Session bound through the board port. */
async function taskWithOwnSession(tb, label, title) {
  const id = await tb.addBlocked(title)
  const sessionId = await tb.session()
  const bound = await tb.call('l13TaskSession', { sessionId, taskId: id })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session: ' + json(bound))
  const stored = (await tb.storedBoard()).tasks.find((t) => t.id === id)
  assert.equal(stored?.taskSessionId, sessionId, 'precondition: the stored task commits the task Session: ' + json(stored))
  return { id, sessionId }
}

/** Puts the unique process marker only in the task Session's durable process transcript (and its reply). */
async function transcriptMarker(tb, sessionId, processMarker) {
  const reply = processMarker + '-reply'
  const requests = await tb.call('turn', { sessionId, text: 'process detail ' + processMarker, scripts: [[{ text: reply }]] })
  assert.ok(requests.length >= 1, 'precondition: the task Session turn ran')
  const texts = await tb.call('userTexts', { sessionId })
  assert.ok(texts.some((m) => String(m.text).includes(processMarker)), 'precondition: the process marker is in the task Session transcript')
  assert.ok(await tb.call('l13LogHas', { sessionId, mark: processMarker }), 'precondition: durable log holds the process marker')
}

/** A done task approved by the owner: its task Session is archived; record and process have distinct markers. */
async function approvedTask(tb, label) {
  const boardMarker = DATA.marker(label, 'board')
  const processMarker = DATA.marker(label, 'process')
  const title = 'L13 approved ' + boardMarker
  const note = 'L13 note ' + boardMarker
  const report = 'L13 report ' + boardMarker
  const review = DATA.review(label)
  const t = await taskWithOwnSession(tb, label, title)
  await tb.ok(TOOL.update, { id: t.id, note })
  await transcriptMarker(tb, t.sessionId, processMarker)
  await own(tb, t.sessionId, L13.ownReport, { taskId: t.id, text: report })
  const submitted = await own(tb, t.sessionId, L13.ownSubmit, { taskId: t.id, review })
  assert.equal(submitted.task.status, STATUS.awaitingReview, 'precondition: submitted for owner review')
  const r = await approve(tb, await approveBodyOf(tb, t.id))
  assert.equal(r.status, ROUTE.status.ok, 'precondition: owner Approve succeeded: ' + r.text)
  assert.equal(r.json?.archive?.outcome, 'archived', 'precondition: the approved task Session is archived: ' + r.text)
  return { ...t, title, note, report, review, boardMarker, processMarker }
}

/** A dropped task: closed by the owner, its record and process carry distinct markers. */
async function droppedTask(tb, label) {
  const boardMarker = DATA.marker(label, 'board')
  const processMarker = DATA.marker(label, 'process')
  const title = 'L13 dropped ' + boardMarker
  const note = 'L13 note ' + boardMarker
  const report = 'L13 report ' + boardMarker
  const t = await taskWithOwnSession(tb, label, title)
  await tb.ok(TOOL.update, { id: t.id, note })
  await transcriptMarker(tb, t.sessionId, processMarker)
  await own(tb, t.sessionId, L13.ownReport, { taskId: t.id, text: report })
  const r = await drop(tb, await bodyOf(tb, t.id))
  assert.equal(r.status, ROUTE.status.ok, 'precondition: owner Drop succeeded: ' + r.text)
  assert.equal(r.json?.task?.status, STATUS.dropped, 'precondition: task dropped: ' + r.text)
  return { ...t, title, note, report, boardMarker, processMarker }
}

/** Calls of the board boundary that could resume/unarchive/message a task or queue a wake/turn. */
function concerningCalls(calls) {
  return calls.filter((call) =>
    call.op.startsWith('taskSessions.') || call.op.startsWith('taskCards.')
    || call.op === 'manager.notify' || call.op === 'manager.enqueueWake'
    || (call.op === 'bridge.call' && L13.writeOps.includes(String(call.args?.[0]))))
}

async function taskSessionSnapshot(tb, tasks) {
  const out = {}
  for (const t of tasks) {
    out[t.id] = {
      log: await tb.call('l13LogCount', { sessionId: t.sessionId }),
      texts: json(await tb.call('userTexts', { sessionId: t.sessionId })),
      turns: json(await tb.call('turnEnds', { sessionId: t.sessionId })),
      requests: await tb.call('l13RequestCount', { sessionId: t.sessionId }),
    }
  }
  return out
}

async function withWorld(t, fn) {
  const tb = await world()
  await tb.call('l13ResetCalls')
  try { return await fn(tb, t) } finally { await tb.retire() }
}

// ================================================================ L13-TB-1: record projection holds record facts only
test('L13-TB-1 a done/approved and a dropped closed task: main\'s task record read and every projection carry the board markers and verifiable details (approvedReview whatToReview/howToVerify, latestReport, note, title), never the process marker, transcript key or transcript; the process marker stays only in the archived task Session log and main prompt assembly carries neither', { timeout: WAIT.testMs }, async (t) => withWorld(t, async (tb) => {
  const a = await approvedTask(tb, 'projection-a')
  const b = await droppedTask(tb, 'projection-b')
  const processMarkers = [a.processMarker, b.processMarker]
  // Only the process carries the process markers; the stored board never does.
  const stored = await tb.storedBoard()
  for (const marker of processMarkers) assert.ok(!json(stored).includes(marker), 'the stored task record carries no process marker ' + marker)
  for (const t of [a, b]) assert.ok(await tb.call('l13LogHas', { sessionId: t.sessionId, mark: t.processMarker }), 'the task Session log carries its process marker: ' + t.id)

  const cardA = await tb.task(a.id)
  assert.equal(cardA.status, STATUS.done, 'approved task status done')
  assert.deepEqual(cardA.approvedReview, a.review, 'approvedReview keeps whatToReview/howToVerify: ' + json(cardA.approvedReview))
  assert.equal(cardA.latestReport?.text, a.report, 'latestReport text kept')
  assert.equal(typeof cardA.latestReport?.at, 'number', 'latestReport timestamp kept: ' + json(cardA.latestReport))
  assert.equal(cardA.note, a.note, 'note kept')
  assert.equal(cardA.title, a.title, 'title board marker kept')
  assertNoProcessLeak(cardA, processMarkers, 'taskboard_read card A')

  const cardB = await tb.task(b.id)
  assert.equal(cardB.status, STATUS.dropped, 'dropped task status dropped')
  assert.equal(cardB.latestReport?.text, b.report, 'dropped task latestReport kept')
  assert.equal(cardB.note, b.note, 'dropped task note kept')
  assert.equal(cardB.title, b.title, 'dropped task title board marker kept')
  assertNoProcessLeak(cardB, processMarkers, 'taskboard_read card B')

  const filtered = await tb.read([a.id])
  assert.deepEqual(filtered.tasks.map((x) => x.id), [a.id], 'taskIds filter returns only A')
  assert.deepEqual(filtered.tasks[0], cardA, 'filtered read equals card A')
  assertNoProcessLeak(filtered, processMarkers, 'taskboard_read filtered')

  const whole = await tb.read()
  for (const [t, card] of [[a, cardA], [b, cardB]]) assert.deepEqual(whole.tasks.find((x) => x.id === t.id), card, 'whole taskboard_read card ' + t.id)
  assertNoProcessLeak(whole, processMarkers, 'taskboard_read whole')

  const view = await tb.board()
  for (const [t, card] of [[a, cardA], [b, cardB]]) assert.deepEqual(view.tasks.find((x) => x.id === t.id), card, 'boardView card ' + t.id)
  assertNoProcessLeak(view, processMarkers, 'boardView')

  const storedA = stored.tasks.find((x) => x.id === a.id)
  const storedB = stored.tasks.find((x) => x.id === b.id)
  assert.deepEqual(storedA.approvedReview, a.review, 'stored approvedReview')
  assert.equal(storedA.latestReport?.text, a.report, 'stored latestReport')
  assert.equal(storedA.note, a.note, 'stored note')
  assert.equal(storedA.taskSessionId, a.sessionId, 'stored approved task keeps its committed taskSessionId')
  assert.equal(storedB.status, STATUS.dropped, 'stored dropped status')
  assert.equal(storedB.taskSessionId, b.sessionId, 'stored dropped task keeps its committed taskSessionId')
  assert.equal(storedB.latestReport?.text, b.report, 'stored dropped latestReport')
  assert.equal(storedB.note, b.note, 'stored dropped note')
  assertNoProcessLeak(storedA, processMarkers, 'stored task A')
  assertNoProcessLeak(storedB, processMarkers, 'stored task B')
  assertNoProcessLeak(json(stored), processMarkers, 'stored board')

  // Main-side dynamic prompt assembly carries the record facts, never the archived process.
  const contexts = await tb.call('promptContexts', { sessionId: tb.manager })
  const sections = await tb.call('promptSections', { sessionId: tb.manager })
  assertNoProcessLeak(contexts, processMarkers, 'main dynamic prompt contexts')
  assertNoProcessLeak(sections, processMarkers, 'main prompt sections')
}))

// ================================================================ L13-TB-2: repeated reads and prompt assembly are read-only
test('L13-TB-2 L13-3 repeated taskboard_read (task, subset, whole board, boardView) and repeated main prompt-context assembly over a closed/archived done task and a closed/archived dropped task are read-only: no taskSession/taskCard/manager/bridge resume/unarchive/reopen/message call, no wake/turn/request/log added, stored board unchanged, taskSessionId/status/approvedReview/latestReport still reported', { timeout: WAIT.testMs }, async (t) => withWorld(t, async (tb) => {
  const a = await approvedTask(tb, 'readonly-a')
  const b = await droppedTask(tb, 'readonly-b')
  await tb.quiet()
  await tb.call('l13ResetCalls')
  const storedBefore = json(await tb.storedBoard())
  const cardsBefore = json({ a: await tb.task(a.id), b: await tb.task(b.id) })
  const storedA = await tb.task(a.id)
  const storedB = await tb.task(b.id)
  const calls0 = await tb.call('l13CallCount')
  const notice0 = await tb.noticeMark()
  const queue0 = await tb.call('coreTaskQueueCount')
  const bridge0 = await tb.call('coreBridgeCount')
  const sessions0 = await taskSessionSnapshot(tb, [a, b])

  for (let round = 0; round < 3; round += 1) {
    const card = await tb.task(a.id)
    assert.deepEqual([card.status, card.approvedReview, card.latestReport, card.note], [STATUS.done, a.review, storedA.latestReport, a.note], 'round ' + round + ': done task still explains completion')
    assert.deepEqual(await tb.task(b.id), storedB, 'round ' + round + ': dropped task unchanged')
    await tb.read([a.id, b.id])
    await tb.read()
    await tb.board()
    const contexts = await tb.call('promptContexts', { sessionId: tb.manager })
    const sections = await tb.call('promptSections', { sessionId: tb.manager })
    assert.ok(Array.isArray(contexts) && Array.isArray(sections), 'prompt assembly answers arrays')
    assertNoProcessLeak([contexts, sections], [a.processMarker, b.processMarker], 'round ' + round + ': main prompt assembly')
  }

  const calls = (await tb.call('l13Calls', { from: calls0 }))
  assert.deepEqual(concerningCalls(calls), [], 'no read resumed/unarchived/messaged a task or queued a wake/turn: ' + json(concerningCalls(calls)))
  assert.equal(await tb.noticeMark(), notice0, 'no new notice/wake')
  assert.equal(await tb.call('coreTaskQueueCount'), queue0, 'no task-lane wake queued')
  assert.equal(await tb.call('coreBridgeCount'), bridge0, 'no bridge session operation')
  const bridgeCalls = await tb.call('coreBridgeCalls', { from: 0 })
  assert.deepEqual(bridgeCalls.filter((c) => FAKE_CORE.sessionOps.includes(c.op) || L13.writeOps.includes(c.op)), [], 'no session_stop/release/message/read/search/start')
  assert.equal(json(await tb.storedBoard()), storedBefore, 'the stored board is byte-for-byte unchanged by reads and prompt assembly')
  assert.deepEqual(json({ a: await tb.task(a.id), b: await tb.task(b.id) }), cardsBefore, 'closed cards still show their completion details')
  assert.equal((await tb.task(a.id)).approvedReview.whatToReview, a.review.whatToReview, 'approvedReview still readable after repeated reads')
  assert.deepEqual(await taskSessionSnapshot(tb, [a, b]), sessions0, 'closed task Sessions got no new log, message, turn or model request')
  const finalStored = await tb.storedBoard()
  assert.equal(finalStored.tasks.find((x) => x.id === a.id).taskSessionId, a.sessionId, 'approved task committed taskSessionId unchanged')
  assert.equal(finalStored.tasks.find((x) => x.id === b.id).taskSessionId, b.sessionId, 'dropped task committed taskSessionId unchanged')
}))

// ================================================================ L13-TB-3: cold-style fresh store read is read-only
function recordingCore() {
  const calls = []
  const taskSessions = {
    archive(request) { calls.push({ op: 'taskSessions.archive', args: [request] }); throw new Error('cold read must not archive') },
    archiveTask(taskId) { calls.push({ op: 'taskSessions.archiveTask', args: [taskId] }); throw new Error('cold read must not archiveTask') },
    stopActivity(taskId) { calls.push({ op: 'taskSessions.stopActivity', args: [taskId] }); throw new Error('cold read must not stopActivity') },
    create(request) { calls.push({ op: 'taskSessions.create', args: [request] }); throw new Error('cold read must not create') },
    ensure(request) { calls.push({ op: 'taskSessions.ensure', args: [request] }); throw new Error('cold read must not ensure') },
    withdrawInput(taskId) { calls.push({ op: 'taskSessions.withdrawInput', args: [taskId] }); return 0 },
    restoreInput(taskId, restore) { calls.push({ op: 'taskSessions.restoreInput', args: [taskId, restore] }); return 0 },
    unarchive(request) { calls.push({ op: 'taskSessions.unarchive', args: [request] }); throw new Error('cold read must not unarchive') },
    resume(request) { calls.push({ op: 'taskSessions.resume', args: [request] }); throw new Error('cold read must not resume') },
  }
  const manager = {
    sessionId: () => 'fbtest-l13-manager',
    notify(input) { calls.push({ op: 'manager.notify', args: [input] }); throw new Error('cold read must not notify') },
    enqueueWake(input) { calls.push({ op: 'manager.enqueueWake', args: [input] }); throw new Error('cold read must not enqueueWake') },
    registerTaskSetup() { return () => {} },
    registerSetup() { return () => {} },
    onTurnEnd() { return () => {} },
  }
  const instance = {
    taskSessions,
    taskCards: { withdrawTask(taskId) { calls.push({ op: 'taskCards.withdrawTask', args: [taskId] }); return { ok: true, taskId, cards: [] } } },
    manager,
    bridge(...args) {
      calls.push({ op: 'bridge', args })
      return { supports: () => false, call: async () => ({ ok: false }) }
    },
  }
  return { calls, core: { state: { port: null }, instance } }
}

test('L13-TB-3 L13-3 cold-style fresh store read over the persisted board document: repeated service.view of a done/approved and a dropped closed task still reports completion and approvedReview/latestReport/note, writes nothing, and makes no taskSessions/manager/bridge call; a second fresh store agrees', { timeout: WAIT.testMs }, async (t) => withWorld(t, async (tb, testContext) => {
  const a = await approvedTask(tb, 'cold-a')
  const b = await droppedTask(tb, 'cold-b')
  await tb.quiet()
  const doc = JSON.parse(json(await tb.storedBoard()))
  const before = json(doc)
  const processMarkers = [a.processMarker, b.processMarker]
  const views = []
  for (let round = 0; round < 2; round += 1) {
    const recorder = recordingCore()
    const domain = memoryDomain(JSON.parse(before))
    const cold = await openBoard(t, domain, recorder.core)
    const cardA = cold.service.view({ taskIds: [a.id] }).tasks[0]
    const cardB = cold.service.view({ taskIds: [b.id] }).tasks[0]
    const whole = cold.service.view()
    assert.equal(cardA.status, STATUS.done, 'round ' + round + ': fresh store reports A done')
    assert.deepEqual(cardA.approvedReview, a.review, 'round ' + round + ': fresh store reports approvedReview')
    assert.equal(cardA.latestReport?.text, a.report, 'round ' + round + ': fresh store reports latestReport')
    assert.equal(cardA.note, a.note, 'round ' + round + ': fresh store reports note')
    assert.equal(cardB.status, STATUS.dropped, 'round ' + round + ': fresh store reports B dropped')
    assert.equal(cardB.note, b.note, 'round ' + round + ': fresh store reports dropped note')
    assert.equal(cardB.latestReport?.text, b.report, 'round ' + round + ': fresh store reports dropped latestReport')
    assertNoProcessLeak([cardA, cardB, whole], processMarkers, 'round ' + round + ': fresh store view')
    assert.deepEqual(recorder.calls, [], 'round ' + round + ': a cold read made no taskSessions/manager/bridge call')
    assert.equal(json(domain.doc()), before, 'round ' + round + ': a cold read wrote nothing')
    assert.deepEqual([domain.doc().tasks.find((x) => x.id === a.id).taskSessionId, domain.doc().tasks.find((x) => x.id === b.id).taskSessionId], [a.sessionId, b.sessionId], 'round ' + round + ': committed taskSessionIds unchanged')
    views.push(cardA)
  }
  assert.deepEqual(views[0], views[1], 'two cold stores report the same completed card')
}))
