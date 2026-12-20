/**
 * TB2b projection role and derived follow-up lane tests (requirements 4 and 5).
 * - wakeEntry/boardHead/boardTail project role render manager options/clears and the project closing hint,
 *   never task-own-only options; main/project option sets match.
 * - projection derives role from record.target.kind (main/project/task), falling back by sessionId for old records.
 * - derived follow-ups for tasks without a task Session are addressed to and published on their owning
 *   Project manager lane: main's turn end follows only p_default (Default) work, Project P's turn end only
 *   P's tasks; task-session units follow only that task Session's own turn end. Stamps and wake
 *   pending/latest/admission state are preserved.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { HOST, TOOL } from '../src/constants/host.js'
import { WAKE_TEXT, boardHead, boardTail, wakeEntry } from '../src/wake.js'
import { TB2B, STATUS, START, json, openTb2b } from './tb2b/world.mjs'
import { ids } from './unit/scheduler.mjs'

const A = TB2B.project.a.id
const B = TB2B.project.b.id
const P_DEFAULT = TB2B.defaultProject
const sessionA = TB2B.project.a.sessionId
const sessionB = TB2B.project.b.sessionId

const taskFixture = (label, extra = {}) => ({
  id: 't_fbtest_' + label, taskSessionId: null, version: 1, kind: 'work', project_id: A,
  title: 'fbtest tb2b ' + label, note: '', goal: 'g', criteria: 'c', background: 'b', ownerWords: [],
  status: STATUS.inProgress, createdAt: START, updatedAt: START, statusAt: START, ...extra,
})
const hasOwnOptions = (text) => [TOOL.submitOwn, TOOL.blockOwn, TOOL.watchOwn, TOOL.appendOwn, TOOL.reportOwn].some((tool) => text.includes(tool))

test('TB2b-ROLE-UNIT-01 project role renders the same manager options as main and never task-own options; task role unchanged', () => {
  const worker = [{ sessionId: 'session-fbtest-worker', targetId: TB2B.target.targetId, endpointEpoch: 'e1', title: 'w', state: 'idle' }]
  const cases = [
    ['unattended in_progress', taskFixture('unattended'), [], TOOL.update],
    ['attended in_progress', taskFixture('attended'), worker, TOOL.update],
    ['blocked unlocked', taskFixture('unlocked', { status: STATUS.blocked, block: { id: 'b1', reason: 'wait', hook: { kind: 'time', at: START }, unlockedAt: START } }), [], TOOL.update],
    ['watching unarmed', taskFixture('watch', { kind: 'watching', status: STATUS.watching }), [], TOOL.attach],
    ['procedure complete', taskFixture('proc', { status: STATUS.awaitingReview, procedure: { id: 'pr1', name: 'p', stage: 1, stages: [{ steps: [{ id: 's1', name: 'S', status: STATUS.done }] }] } }), [], TOOL.update],
  ]
  for (const [label, task, sessions, managerMarker] of cases) {
    const main = wakeEntry({ task, sessions, now: START + 60_000, role: HOST.role.main })
    const project = wakeEntry({ task, sessions, now: START + 60_000, role: HOST.role.project })
    const own = wakeEntry({ task, sessions, now: START + 60_000, role: HOST.role.task })
    assert.equal(project, main, label + ': project role entry/options equal main manager entry')
    assert.equal(hasOwnOptions(project), false, label + ': project role never offers task-own tools: ' + project)
    assert.ok(project.includes(managerMarker), label + ': project role still offers manager tools (' + managerMarker + '): ' + project)
    assert.equal(hasOwnOptions(own), true, label + ': task role keeps own-card tools: ' + own)
    assert.notEqual(own, project, label + ': task and project entries differ')
  }
})

test('TB2b-ROLE-UNIT-02 boardHead/boardTail project role use manager clears/quiet and the project closing hint; main/task roles unchanged', () => {
  assert.equal(typeof WAKE_TEXT.closingProject, 'string', 'WAKE_TEXT.closingProject exists')
  const headProject = boardHead(2, HOST.role.project)
  const tailProject = boardTail(HOST.role.project)
  assert.ok(tailProject.includes(WAKE_TEXT.closingProject), 'project tail carries the project-aware closing hint: ' + tailProject)
  assert.ok(!tailProject.includes(WAKE_TEXT.closingOwn), 'project tail never uses task closingOwn: ' + tailProject)
  assert.ok(tailProject.includes(WAKE_TEXT.quiet), 'project tail uses manager quiet: ' + tailProject)
  assert.ok(!tailProject.includes(WAKE_TEXT.quietOwn), 'project tail never uses task quietOwn: ' + tailProject)
  assert.ok(!headProject.includes(WAKE_TEXT.clearsOwn), 'project head never uses task clearsOwn: ' + headProject)
  assert.ok(headProject.includes(WAKE_TEXT.clears), 'project head uses manager clears: ' + headProject)
  // Main and task are unchanged: main has the ordinary closing, task has own closing/quiet.
  const tailMain = boardTail(HOST.role.main)
  assert.ok(tailMain.includes(WAKE_TEXT.closing) && !tailMain.includes(WAKE_TEXT.closingProject), 'main tail keeps ordinary closing: ' + tailMain)
  const tailTask = boardTail(HOST.role.task)
  assert.ok(tailTask.includes(WAKE_TEXT.closingOwn) && tailTask.includes(WAKE_TEXT.quietOwn), 'task tail keeps own closing/quiet')
})

test('TB2b-ROLE-PROJ-01 projection derives role from record.target.kind: project renders manager + project closing, p_default main renders main, task renders own; old records fall back by sessionId', async (t) => {
  const w = await openTb2b(t)
  const taskA = await w.add(A, TB2B.title('role project A'))
  const taskDefault = await w.add(P_DEFAULT, TB2B.title('role default'))
  const taskBound = await w.add(A, TB2B.title('role task'))
  const boundSession = await w.bindTask(taskBound, TB2B.taskSession('role'))
  await w.tick()
  await w.flush()
  const records = [...w.projectRecords.values()]
  const recordA = records.find((record) => record.delivery.projectId === A && record.delivery.taskId === taskA)
  const recordDefault = records.find((record) => record.delivery.projectId === P_DEFAULT && record.delivery.taskId === taskDefault)
  assert.ok(recordA && recordDefault, 'precondition: projected project records exist: ' + json(records.map((r) => r.delivery)))
  assert.deepEqual(recordA.target, { kind: 'project', sessionId: sessionA }, 'Project A record target is kind project')
  assert.deepEqual(recordDefault.target, { kind: 'main', sessionId: TB2B.main }, 'p_default record target is core main')
  const view = w.viewOf()
  assert.ok(view, 'precondition: wake source view registered')
  const textOf = (record) => view.present(record, [record]).map((part) => part.text).join('\n')

  const projectText = textOf(recordA)
  assert.ok(projectText.includes(TOOL.update), 'project lane renders manager options: ' + projectText)
  assert.equal(hasOwnOptions(projectText), false, 'project lane never renders task-own options: ' + projectText)
  assert.ok(projectText.includes(WAKE_TEXT.closingProject), 'project lane uses project-aware closing: ' + projectText)

  const mainText = textOf(recordDefault)
  assert.ok(mainText.includes(TOOL.update), 'p_default main lane renders manager options: ' + mainText)
  assert.equal(hasOwnOptions(mainText), false, 'main lane never renders task-own options: ' + mainText)
  assert.ok(mainText.includes(WAKE_TEXT.closing) && !mainText.includes(WAKE_TEXT.closingProject), 'p_default facts land on core main and render main role: ' + mainText)

  // Task-lane record (target kind task) renders own options/closing.
  const laneRecords = w.since({ main: 0, notices: 0, project: 0, withdraw: 0, handed: 0, lane: 0, laneRecords: 0 }).laneRecords
  const taskRecord = laneRecords.find((record) => record.delivery?.taskId === taskBound || record.target?.sessionId === boundSession)
  assert.ok(taskRecord, 'precondition: task-lane record exists: ' + json(laneRecords))
  const taskText = textOf(taskRecord)
  assert.ok(hasOwnOptions(taskText), 'task lane renders own-card options: ' + taskText)
  assert.ok(taskText.includes(WAKE_TEXT.closingOwn), 'task lane uses own closing: ' + taskText)
  assert.equal(taskText.includes(WAKE_TEXT.closingProject), false, 'task lane never uses project closing: ' + taskText)

  // Old records without target.kind fall back by sessionId presence: absent sessionId -> main; sessionId -> task.
  const legacyMain = { ...recordA, target: { sessionId: undefined } }
  delete legacyMain.target
  const legacyMainText = textOf(legacyMain)
  assert.ok(legacyMainText.includes(WAKE_TEXT.closing) && !legacyMainText.includes(WAKE_TEXT.closingProject), 'absent target falls back to main role: ' + legacyMainText)
  const legacyTask = { ...taskRecord, target: { sessionId: boundSession } }
  const legacyTaskText = textOf(legacyTask)
  assert.ok(hasOwnOptions(legacyTaskText) && legacyTaskText.includes(WAKE_TEXT.closingOwn), 'target with only sessionId falls back to task role: ' + legacyTaskText)
})

test('TB2b-FOLLOWUP-ST-01 derived follow-ups follow only the owning manager lane: main turn end only p_default, Project A turn end only A tasks (never bound task-session units), B only B; task-session units follow only their own task turn; stamps/wake latest preserved', async (t) => {
  const w = await openTb2b(t)
  const defTask = await w.add(P_DEFAULT, TB2B.title('follow default'))
  const taskA = await w.add(A, TB2B.title('follow A'))
  const taskB = await w.add(B, TB2B.title('follow B'))
  const boundA = await w.add(A, TB2B.title('follow bound A'))
  const boundSession = await w.bindTask(boundA, TB2B.taskSession('follow'))
  await w.tick()
  await w.flush()
  // Admit the bound task's task-lane wake so its next own turn end can derive a follow-up.
  const laneRecords = w.since({ main: 0, notices: 0, project: 0, withdraw: 0, handed: 0, lane: 0, laneRecords: 0 }).laneRecords
  const boundRecords = laneRecords.filter((record) => record.delivery?.taskId === boundA && record.wake === true)
  assert.ok(boundRecords.length >= 1, 'precondition: bound task has a task-lane wake: ' + json(laneRecords.map((r) => r.delivery)))
  for (const record of boundRecords) await w.settle(record, 'admitted')
  await w.tick()
  await w.flush()
  const beforeMain = w.doc().wakes
  assert.equal(beforeMain[taskA].projectId, A, 'precondition: A task manager-addressed wake is stamped A: ' + json(beforeMain[taskA]))
  assert.equal(beforeMain[defTask].projectId, P_DEFAULT, 'precondition: Default task wake stamped p_default: ' + json(beforeMain[defTask]))
  assert.equal(beforeMain[boundA].owner, undefined, 'precondition: bound task has no owner instruction')
  assert.notEqual(beforeMain[boundA].recipient, 'project', 'precondition: bound task wake stays task-addressed: ' + json(beforeMain[boundA]))

  // (updated, FIX-WAKELOOP) each manager turn below handled its own lane's task (a note edit): a manager-lane wake
  // answered by a turn that changes nothing backs off instead (docs/design/wake-loop-guard). A wrong-lane judgement would
  // only make another lane's task quiet, which the checks below cannot see; wake-loop-guard's DT-06 rows cover it.
  const handled = (taskId) => w.update({ id: taskId, note: 'fbtest handled ' + taskId })
  // 1) Main's completed turn end: only p_default manager work (defTask) gets a follow-up.
  await handled(defTask)
  let mark = w.mark()
  await w.stop()
  let since = w.since(mark)
  let pdefaultEvents = since.projectCalls.filter((call) => call.projectId === P_DEFAULT).flatMap((call) => call.events.filter((event) => event.payloadRef?.taskIds?.includes(defTask)).map((event) => ({ call, event })))
  assert.equal(pdefaultEvents.length, 1, 'main turn end follows up Default task on p_default: ' + json(since.projectCalls))
  assert.equal(pdefaultEvents[0].call.taskId, defTask)
  assert.equal(pdefaultEvents[0].event.payloadRef.projectId, P_DEFAULT)
  assert.equal(pdefaultEvents[0].event.wake, true)
  const allMainTurnEvents = since.projectCalls.flatMap((call) => call.events)
  assert.deepEqual(allMainTurnEvents.filter((event) => event.payloadRef?.taskIds?.includes(taskA) || event.payloadRef?.taskIds?.includes(taskB) || event.payloadRef?.taskIds?.includes(boundA)), [], 'main turn end never follows non-Default or task-session tasks: ' + json(since.projectCalls))
  assert.deepEqual(since.laneCalls.filter((call) => call.taskId === boundA), [], 'main turn end never follows a task-session unit')
  assert.deepEqual(since.mainCalls, [], 'manager-level project follow-up never wakes main')

  // 2) Project A's completed turn end: only taskA (no task session) gets an A-stamped follow-up; boundA and others get none.
  await handled(taskA)
  mark = w.mark()
  await w.projectTurn(A)
  since = w.since(mark)
  const aEvents = since.projectCalls.filter((call) => call.projectId === A).flatMap((call) => call.events.filter((event) => event.payloadRef?.taskIds?.includes(taskA)).map((event) => ({ call, event })))
  assert.equal(aEvents.length, 1, 'Project A turn end follows taskA with project stamp: ' + json(since.projectCalls))
  assert.deepEqual([aEvents[0].call.projectId, aEvents[0].call.taskId], [A, taskA])
  assert.equal(aEvents[0].event.payloadRef.projectId, A)
  assert.equal(aEvents[0].event.wake, true)
  assert.deepEqual(since.projectCalls.flatMap((call) => call.events).filter((event) => event.payloadRef?.taskIds?.some((id) => [taskB, boundA, defTask].includes(id))), [], 'Project A turn end does not follow B, bound task or Default tasks: ' + json(since.projectCalls))
  assert.deepEqual(since.laneCalls.filter((call) => call.taskId === boundA), [], 'Project A turn end does not follow task-session-owned unit boundA')
  assert.deepEqual(since.mainCalls, [], 'Project A turn end never wakes main')
  // Wake latest/edge/pending/admission semantics after admission: latest names the follow-up, pending cleared, admission recorded.
  const wakeA = w.doc().wakes[taskA]
  assert.equal(wakeA.recipient, 'project', 'taskA wake still project-addressed: ' + json(wakeA))
  assert.equal(wakeA.projectId, A, 'taskA wake stamped A: ' + json(wakeA))
  assert.equal(wakeA.latest, aEvents[0].event.key, 'latest names the admitted follow-up: ' + json(wakeA))
  assert.equal(wakeA.pendingKey, undefined, 'pending cleared after admission: ' + json(wakeA))
  assert.equal(typeof wakeA.admission, 'number', 'admission recorded on settle: ' + json(wakeA))
  assert.ok(wakeA.edge, 'edge preserved: ' + json(wakeA))

  // 3) Project B's completed turn end: only taskB gets a B-stamped follow-up.
  await handled(taskB)
  mark = w.mark()
  await w.projectTurn(B)
  since = w.since(mark)
  const bEvents = since.projectCalls.filter((call) => call.projectId === B).flatMap((call) => call.events.filter((event) => event.payloadRef?.taskIds?.includes(taskB)).map((event) => ({ call, event })))
  assert.equal(bEvents.length, 1, 'Project B turn end follows taskB: ' + json(since.projectCalls))
  assert.deepEqual([bEvents[0].call.projectId, bEvents[0].call.taskId], [B, taskB])
  assert.equal(since.projectCalls.some((call) => call.events.some((event) => event.payloadRef?.taskIds?.includes(taskA))), false, 'B turn end does not follow A task')
  assert.deepEqual(since.mainCalls, [], 'Project B turn end never wakes main')

  // 4) Bound task's own task Session turn end: follow-up on its task lane only.
  mark = w.mark()
  await w.taskTurn(boundA, boundSession)
  since = w.since(mark)
  const boundLane = since.laneCalls.filter((call) => call.taskId === boundA).flatMap((call) => call.events)
  assert.equal(boundLane.length, 1, 'bound task turn end follows on its own task lane: ' + json(since.laneCalls))
  assert.equal(boundLane[0].wake, true)
  assert.deepEqual(boundLane[0].payloadRef.taskIds, [boundA])
  assert.deepEqual(since.projectCalls.filter((call) => call.events.some((event) => event.payloadRef?.taskIds?.includes(boundA))), [], 'bound task follow-up never goes to Project lane')
  assert.deepEqual(since.mainCalls, [], 'bound task follow-up never wakes main')
  const wakeBound = w.doc().wakes[boundA]
  assert.equal(wakeBound.latest, boundLane[0].key, 'bound task latest names its task-lane follow-up: ' + json(wakeBound))
  assert.notEqual(wakeBound.recipient, 'project', 'bound task remains task-addressed: ' + json(wakeBound))
})

test('TB2b-FOLLOWUP-ST-02 restart recovery for a task without a task Session queues its recovery follow-up on the owning Project lane with project stamp, never main', async (t) => {
  // Production ids are never reissued across a restart; share one generator across both worlds.
  const newId = ids()
  const first = await openTb2b(t, { taskRecovery: () => true, newId })
  const taskA = await first.add(A, TB2B.title('restart recovery A'))
  const taskB = await first.add(B, TB2B.title('restart recovery B'))
  await first.tick()
  await first.flush()
  // Initial project facts were admitted, leaving inherited admission records on both Project managers' lanes.
  for (const [taskId, projectId] of [[taskA, A], [taskB, B]]) {
    const wake = first.doc().wakes[taskId]
    assert.equal(wake.recipient, 'project', 'precondition: initial wake project-addressed ' + taskId + ': ' + json(wake))
    assert.equal(wake.projectId, projectId, 'precondition: initial wake stamped ' + projectId)
    assert.equal(typeof wake.admission, 'number', 'precondition: inherited admission stored for ' + taskId + ': ' + json(wake))
    assert.equal(wake.pendingKey, undefined, 'precondition: no pending key: ' + json(wake))
  }
  const snap = first.snapshot()
  first.dispose()

  const second = await openTb2b(t, { doc: snap, taskRecovery: () => true, newId })
  const mark = second.mark()
  await second.tick()
  await second.flush()
  const since = second.since(mark)
  const recoveryEvents = since.projectCalls.flatMap((call) => call.events.filter((event) => event.payloadRef?.taskIds?.some((id) => [taskA, taskB].includes(id)) && event.wake === true).map((event) => ({ call, event })))
  assert.equal(recoveryEvents.length, 2, 'one recovery follow-up per Project task on its owning Project lane: ' + json(since.projectCalls))
  const byTask = new Map(recoveryEvents.map(({ call, event }) => [event.payloadRef.taskIds[0], { call, event }]))
  assert.ok(byTask.has(taskA) && byTask.has(taskB), 'both tasks recovered')
  assert.deepEqual([byTask.get(taskA).call.projectId, byTask.get(taskA).call.taskId], [A, taskA], 'taskA recovery on Project A with task stamp')
  assert.deepEqual([byTask.get(taskB).call.projectId, byTask.get(taskB).call.taskId], [B, taskB], 'taskB recovery on Project B with task stamp')
  assert.equal(byTask.get(taskA).event.payloadRef.projectId, A, 'taskA recovery payloadRef projectId A')
  assert.equal(byTask.get(taskB).event.payloadRef.projectId, B, 'taskB recovery payloadRef projectId B')
  assert.deepEqual(since.mainCalls, [], 'restart recovery of non-Default tasks never wakes main')
  assert.deepEqual(since.laneCalls, [], 'no task-lane recovery for tasks without own Session')
  // One recovery only: repeated observations add none.
  const mark2 = second.mark()
  await second.tick()
  await second.tick()
  const extra = second.since(mark2).projectCalls.flatMap((call) => call.events).filter((event) => event.payloadRef?.taskIds?.some((id) => [taskA, taskB].includes(id)))
  assert.deepEqual(extra, [], 'recovery is not repeated on later observations')
})
