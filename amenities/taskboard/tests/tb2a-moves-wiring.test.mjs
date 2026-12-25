// TB2a task moves, index wiring, startup recovery and canonical refusal codes. Derived from design
// §2.3, §3.2, §5.3 and the TB2a requirements: decision table of destination states, the single-commit
// atomic rebind invariant with every untouched task/binding field, manager hand-over state changes,
// port/frame/turn-end wiring, startup recovery and the lowercase/legacy code table.
import assert from 'node:assert/strict'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { until } from 'fishball-test-helpers/wait'
import { CODE, LEGACY_PROJECT_CODES, canonicalProjectCode } from '../src/constants/transitions.js'
import {
  TB2A, bid, clone, frameProjectSessions, frameProjects, indexWorld, json, makeDoc, pid, projectRecord,
  reservedId, taskRecord, tid,
} from './tb2a/world.mjs'

const C = TB2A.code
const T = TB2A.tool
const S = TB2A.status
const refusal = (out, code, field) => {
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  if (code !== undefined) assert.equal(out.code, code, 'code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, 'field: ' + json(out))
  return out
}
const snapshot = (w) => ({ doc: json(w.doc()), revision: w.revision() })
const unchanged = (w, before, label) => {
  assert.equal(json(w.doc()), before.doc, label + ': board changed')
  assert.equal(w.revision(), before.revision, label + ': revision changed')
}

function moveFixture() {
  const source = pid(1)
  const dest = pid(2)
  const archived = pid(3)
  const legacy = pid(4)
  const starting = pid(5)
  const failed = pid(6)
  const deleting = pid(7)
  const tasks = Array.from({ length: 10 }, (_, i) => taskRecord({ id: tid(10 + i), projectId: source, title: 'fbtest move task ' + i }))
  return {
    ids: { source, dest, archived, legacy, starting, failed, deleting },
    doc: makeDoc({
      projects: [
        projectRecord({ id: source, name: 'fbtest Move Source' }),
        projectRecord({ id: dest, name: 'fbtest Move Dest' }),
        projectRecord({ id: archived, name: 'fbtest Move Archived' }),
        projectRecord({ id: legacy, name: 'fbtest Move Legacy', status: 'legacy' }),
        projectRecord({ id: starting, name: 'fbtest Move Starting', status: TB2A.session.status.starting }),
        projectRecord({ id: failed, name: 'fbtest Move Failed', status: TB2A.session.status.startFailed }),
        projectRecord({ id: deleting, name: 'fbtest Move Deleting' }),
      ],
      tasks,
    }),
  }
}

test('TB2A-MOVE-DT: only the source manager can move its own task; destination must exist, be an ID, active (bound non-archived session) and not deleting; archived -> project-not-found, legacy/starting/start-failed -> project-session-unavailable; active destination and Default moves succeed', async (t) => {
  const { ids, doc } = moveFixture()
  const w = await indexWorld(t, { doc })
  // Startup recovery continued the seeded interrupted start with the fake core's default success (a failed start is left
  // alone; owner, 2026-12-22); set both the starting and start-failed destination states before testing move guards.
  w.seed((d) => {
    const starting = d.projects.find((p) => p.id === ids.starting)
    const failed = d.projects.find((p) => p.id === ids.failed)
    starting.projectSessionStatus = TB2A.session.status.starting
    starting.projectHandoff = { requestId: starting.projectHandoff.requestId, state: TB2A.session.handoff.reserved }
    failed.projectSessionStatus = TB2A.session.status.startFailed
    failed.projectHandoff = { requestId: failed.projectHandoff.requestId, state: TB2A.session.handoff.failed, lastError: 'fbtest-start-failure' }
  })
  w.archiveProject(ids.archived)
  // Put the deleting destination under a deletion claim without tasks; the store fence/guard refuses moves into it.
  w.seed((d) => {
    d.deletion = {
      operation_id: 'pd_tb2a_move', token: 'tok-tb2a-move', caller: 'manager', id: ids.deleting,
      project_path: 'fbtest Move Deleting', project_ids: [ids.deleting], task_ids: [],
      project_session_ids: [d.projects.find((p) => p.id === ids.deleting).projectSessionId],
      at: 1, closed: [], sessions: [],
    }
  })
  const info = await w.projectInfo(ids.source)
  // With TB2b's Project routing, startup derives manager facts for the source Project's unattended tasks
  // (10 tasks = 10 enqueueForProject calls). Refused moves must add neither a destination fact nor a withdrawal.
  await new Promise((resolve) => setTimeout(resolve, 0))
  const factsBefore = w.queueCalls.enqueueForProject.length
  const withdrawalsBefore = w.queueCalls.withdrawProjectTask.length
  const rows = [
    ['missing id', tid(10), pid(999), C.projectNotFound],
    ['path not id', tid(11), 'fbtest Move Dest', undefined],
    ['archived destination', tid(12), ids.archived, C.projectNotFound],
    ['legacy destination', tid(13), ids.legacy, C.projectSessionUnavailable],
    ['starting destination', tid(14), ids.starting, C.projectSessionUnavailable],
    ['start-failed destination', tid(15), ids.failed, C.projectSessionUnavailable],
    ['deleting destination', tid(16), ids.deleting, undefined],
  ]
  for (const [label, taskId, projectId, code] of rows) {
    const before = snapshot(w)
    const out = await w.callProject(info, T.update, { id: taskId, project_id: projectId }, { callId: 'call-move-refuse-' + label })
    refusal(out, code)
    assert.equal(w.doc().tasks.find((task) => task.id === taskId).project_id, ids.source, label + ': task stays in source')
    unchanged(w, before, label)
    assert.equal(w.queueCalls.enqueueForProject.length, factsBefore, label + ': no destination fact')
    assert.equal(w.queueCalls.withdrawProjectTask.length, withdrawalsBefore, label + ': no old-fact withdrawal')
  }
  // Active destination.
  const ok = await w.callProject(info, T.update, { id: tid(17), project_id: ids.dest }, { callId: 'call-move-active' })
  assert.equal(ok?.ok, true, 'move to active destination: ' + json(ok))
  assert.equal(w.doc().tasks.find((task) => task.id === tid(17)).project_id, ids.dest)
  // Move into Default is allowed (never default-project).
  const toDefault = await w.callProject(info, T.update, { id: tid(18), project_id: TB2A.defaultProjectId }, { callId: 'call-move-to-default' })
  assert.equal(toDefault?.ok, true, 'move into Default allowed: ' + json(toDefault))
  assert.equal(w.doc().tasks.find((task) => task.id === tid(18)).project_id, TB2A.defaultProjectId)
  // The old manager loses write; the destination manager gains it.
  refusal(await w.callProject(info, T.update, { id: tid(17), title: 'fbtest old manager' }, { callId: 'call-move-old-write' }), C.taskNotInProject)
  const destInfo = await w.projectInfo(ids.dest)
  const newWrite = await w.callProject(destInfo, T.update, { id: tid(17), title: 'fbtest new manager' }, { callId: 'call-move-new-write' })
  assert.equal(newWrite?.ok, true, 'destination manager writes: ' + json(newWrite))
  assert.equal(w.doc().tasks.find((task) => task.id === tid(17)).title, 'fbtest new manager')
  // Main (root manager) cannot move a non-Default task, nor write it directly.
  refusal(await w.callMain(T.update, { id: tid(17), project_id: TB2A.defaultProjectId }, { callId: 'call-move-main-foreign' }), C.taskNotInProject)
  assert.equal(w.doc().tasks.find((task) => task.id === tid(17)).project_id, ids.dest)
})

test('TB2A-MOVE-ATOMIC-ST: a move is one commit changing only project_id (+version/updatedAt), leaving taskSessionId, generation, brief/ownerWords, additions, note, review and active work bindings unchanged; moving to/from Default rebinds management between main and the Project manager', async (t) => {
  const source = pid(2)
  const dest = pid(3)
  const taskId = tid(1)
  const defaultTaskId = tid(2)
  const workerBinding = {
    bindingId: bid(1), taskId, targetId: 'tgt-fbtest-move', endpointEpoch: 'epoch-fbtest-move', sessionId: 'session-fbtest-move-worker',
    title: 'fbtest move worker', stepId: null, attachedAt: 1, endedAt: null, endReason: null,
  }
  const original = taskRecord({
    id: taskId, projectId: source, title: 'fbtest atomic move task', status: S.awaitingReview,
    taskSessionId: 'session-fbtest-move-task', generation: 5,
    ownerWords: [{ type: 'text', text: 'fbtest owner words moved card' }],
    additions: [{ id: 'ad_fbtest_move_1', text: 'fbtest addition moved card', at: 1 }],
    note: 'fbtest note moved card',
    review: { id: 'review:fbtest-move-1', kind: 'final', createdAt: 1, whatToReview: 'fbtest move what to review', howToVerify: 'fbtest move how to verify' },
  })
  const doc = makeDoc({
    projects: [
      projectRecord({ id: source, name: 'fbtest Move Source' }),
      projectRecord({ id: dest, name: 'fbtest Move Dest' }),
    ],
    tasks: [
      original,
      taskRecord({ id: defaultTaskId, projectId: TB2A.defaultProjectId, title: 'fbtest default movable' }),
      taskRecord({ id: tid(3), projectId: dest, title: 'fbtest dest existing' }),
    ],
    bindings: [workerBinding],
  })
  const w = await indexWorld(t, { doc })
  const sourceInfo = await w.projectInfo(source)
  const destInfo = await w.projectInfo(dest)
  // Only the current owning manager (the source Project) may write/move the task; a foreign manager cannot.
  {
    const beforeHijack = snapshot(w)
    refusal(await w.callProject(destInfo, T.update, { id: taskId, title: 'fbtest destination hijack' }, { callId: 'call-move-foreign-manager' }), C.taskNotInProject)
    unchanged(w, beforeHijack, 'foreign manager cannot write or move source task')
  }
  const beforeTask = clone(w.doc().tasks.find((task) => task.id === taskId))
  const beforeBindings = clone(w.doc().bindings)
  const beforeProjects = clone(w.doc().projects)
  const beforeOtherTasks = clone(w.doc().tasks.filter((task) => task.id !== taskId))
  const beforeRevision = w.revision()
  const writesBefore = w.writes().length

  const moved = await w.callProject(sourceInfo, T.update, { id: taskId, project_id: dest }, { callId: 'call-move-atomic' })
  assert.equal(moved?.ok, true, 'atomic move succeeds: ' + json(moved))
  const afterTask = w.doc().tasks.find((task) => task.id === taskId)
  assert.equal(afterTask.project_id, dest)
  assert.equal(afterTask.version, beforeTask.version + 1, 'only version bumped')
  assert.ok(afterTask.updatedAt >= beforeTask.updatedAt, 'updatedAt set at move time')
  const { project_id: _a, version: _b, updatedAt: _c, ...afterRest } = afterTask
  const { project_id: _d, version: _e, updatedAt: _f, ...beforeRest } = beforeTask
  assert.deepEqual(afterRest, beforeRest, 'every other task field unchanged')
  assert.deepEqual([afterTask.taskSessionId, afterTask.generation], ['session-fbtest-move-task', 5], 'task session + generation unchanged')
  assert.deepEqual(afterTask.ownerWords, beforeTask.ownerWords, 'ownerWords unchanged')
  assert.deepEqual(afterTask.additions, beforeTask.additions, 'additions unchanged')
  assert.equal(afterTask.note, beforeTask.note)
  assert.deepEqual(afterTask.review, beforeTask.review, 'review unchanged')
  assert.deepEqual(w.doc().bindings, beforeBindings, 'work-session bindings unchanged')
  assert.deepEqual(w.doc().projects, beforeProjects, 'Projects unchanged')
  assert.deepEqual(w.doc().tasks.filter((task) => task.id !== taskId), beforeOtherTasks, 'other tasks unchanged')
  assert.equal(w.revision(), beforeRevision + 1, 'single content revision')
  // Exactly one commit moved the task; that commit changed only the allowed fields.
  let previousTask = beforeTask
  let moveCommit
  let transitions = 0
  for (const written of w.writes().slice(writesBefore)) {
    const next = written.tasks.find((task) => task.id === taskId)
    if (!next) continue
    if (next.project_id === dest && previousTask.project_id === source) { transitions += 1; moveCommit = next }
    previousTask = next
  }
  assert.equal(transitions, 1, 'move commits once')
  const { project_id: _g, version: _h, updatedAt: _i, ...writtenRest } = moveCommit
  assert.deepEqual(writtenRest, beforeRest, 'the commit changed only project_id/version/updatedAt')

  // Old manager loses write; destination manager gains write.
  refusal(await w.callProject(sourceInfo, T.append, { id: taskId, text: 'fbtest old manager append' }, { callId: 'call-move-old-append' }), C.taskNotInProject)
  const newAppend = await w.callProject(destInfo, T.append, { id: taskId, text: 'fbtest new manager append' }, { callId: 'call-move-new-append' })
  assert.equal(newAppend?.ok, true, 'destination manager append: ' + json(newAppend))

  // Move out of Default by main (as root Project session): allowed; main loses write, destination gains it.
  const out = await w.callMain(T.update, { id: defaultTaskId, project_id: dest }, { callId: 'call-main-move-out' })
  assert.equal(out?.ok, true, 'main moves Default task out: ' + json(out))
  assert.equal(w.doc().tasks.find((task) => task.id === defaultTaskId).project_id, dest)
  refusal(await w.callMain(T.update, { id: defaultTaskId, title: 'fbtest main after move out' }, { callId: 'call-main-after-move-out' }), C.taskNotInProject)
  const destWrite = await w.callProject(destInfo, T.update, { id: defaultTaskId, title: 'fbtest dest after main move' }, { callId: 'call-dest-after-main-move' })
  assert.equal(destWrite?.ok, true, 'destination manager takes over Default task: ' + json(destWrite))

  // Move into Default by the owning Project manager: allowed; rebinds to main root, source loses write, main gains it.
  const intoDefault = await w.callProject(destInfo, T.update, { id: defaultTaskId, project_id: TB2A.defaultProjectId }, { callId: 'call-dest-move-into-default' })
  assert.equal(intoDefault?.ok, true, 'Project manager moves its task into Default: ' + json(intoDefault))
  assert.equal(w.doc().tasks.find((task) => task.id === defaultTaskId).project_id, TB2A.defaultProjectId)
  refusal(await w.callProject(destInfo, T.update, { id: defaultTaskId, title: 'fbtest dest after move into default' }, { callId: 'call-dest-after-default' }), C.taskNotInProject)
  const mainWrite = await w.callMain(T.update, { id: defaultTaskId, title: 'fbtest main takes over' }, { callId: 'call-main-takes-over' })
  assert.equal(mainWrite?.ok, true, 'main gains write for Default task: ' + json(mainWrite))
  assert.equal(w.doc().tasks.find((task) => task.id === defaultTaskId).title, 'fbtest main takes over')
})

test('TB2A-WIRING-EP: index registers a combined task+Project board port with core, exposes page frame project metadata + projectSessions mapping, and wires the Project turn-end listener', async (t) => {
  const root = pid(1)
  const child = pid(2)
  const rootSession = reservedId(TB2A.projectSessionPrefix, 'seed-project-' + root)
  const childSession = reservedId(TB2A.projectSessionPrefix, 'seed-project-' + child)
  const doc = makeDoc({
    projects: [projectRecord({ id: root, name: 'fbtest Root' }), projectRecord({ id: child, name: 'fbtest Child', parent: root })],
    tasks: [taskRecord({ id: tid(1), projectId: root, title: 'fbtest frame task' })],
  })
  const w = await indexWorld(t, { doc })
  assert.equal(w.state.registeredPorts.length, 1, 'port registered once with core')
  const port = w.state.registeredPorts[0]
  for (const method of [
    'check', 'attach', 'bindTaskSession', 'briefAdmitted', 'taskStanding', 'taskSessionIdFor', 'taskIdForSession',
    'feedbackAnswered', 'workSession', 'workOwner', 'taskTitle',
  ]) assert.equal(typeof port[method], 'function', 'combined port task method ' + method)
  for (const method of [
    'projectHandoffState', 'bindProjectSession', 'projectBriefAdmitted', 'projectSessionIdFor', 'projectIdForSession', 'projectStanding',
  ]) assert.equal(typeof port[method], 'function', 'combined port Project method ' + method)
  assert.equal(port.projectHandoffState(root).sessionId, rootSession)
  assert.equal(port.projectSessionIdFor(root), rootSession)
  assert.equal(port.projectIdForSession(rootSession), root)
  assert.equal(port.projectStanding(root).projectSessionId, rootSession)
  assert.equal(port.projectSessionIdFor(TB2A.defaultProjectId), w.state.mainSessionId, 'Default resolves to main dynamically')
  assert.equal(typeof port.projectStanding(TB2A.defaultProjectId).projectSessionId, 'string')
  assert.deepEqual(await port.bindProjectSession({ projectId: root, projectSessionId: rootSession }), { ok: true, revision: w.revision() })
  const admitted = await port.projectBriefAdmitted({ projectId: child, sessionId: childSession, messageId: TB2A.briefPrefix + child })
  assert.equal(admitted?.ok, true, 'projectBriefAdmitted works through combined port: ' + json(admitted))

  const frame = w.state.page.spec.frame('http://localhost/?tz=UTC')
  assert.equal(w.state.page.topic, 'fishball-taskboard')
  assert.equal(frame.managerSessionId, w.state.mainSessionId)
  const projects = frameProjects(frame)
  const mapped = new Map(projects.map((project) => [project.id, project]))
  assert.ok(mapped.has(TB2A.defaultProjectId) && mapped.has(root) && mapped.has(child), 'frame projects metadata: ' + json(projects))
  assert.equal(mapped.get(child).parent_project_id, root)
  assert.equal(mapped.get(root).projectSessionId, rootSession)
  assert.equal(mapped.get(child).projectSessionId, childSession)
  assert.equal(frameProjectSessions(frame, rootSession), root, 'frame projectSessions maps root session -> Project id')
  assert.equal(frameProjectSessions(frame, childSession), child, 'frame projectSessions maps child session -> Project id')
  assert.equal(frameProjectSessions(frame, w.state.mainSessionId), null, 'main/Default is not a separate Project session mapping')

  assert.equal(w.state.listeners.projectTurnEnd.length, 1, 'boardQueue.onProjectTurnEnd subscribed')
  assert.equal(typeof w.state.listeners.projectTurnEnd[0], 'function')
  assert.equal(w.state.listeners.taskTurnEnd.length, 1, 'boardQueue.onTaskTurnEnd still subscribed')
  assert.equal(w.state.listeners.turnEnd.length, 1, 'manager.onTurnEnd still subscribed')
  assert.deepEqual(w.warnings, [], 'no wiring warnings')

  // Task role registration behavior stays unchanged.
  assert.equal(w.state.taskSetups.length, 1, 'manager.registerTaskSetup still registered')
  const taskAgent = { id: 'session-fbtest-task-role', session: { id: 'session-fbtest-task-role', inheritedEventCount: 0, snapshotEvents: () => [], readEvents: async () => [] } }
  const taskSetup = await w.runSetup(w.state.taskSetups[0], taskAgent, { role: 'task', sessionId: taskAgent.id, taskId: tid(1) })
  assert.equal(taskSetup.error, undefined, 'task setup completes: ' + taskSetup.error?.stack)
  assert.deepEqual([...taskSetup.tools.keys()].sort(), [
    'taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own',
    'taskboard_append_own', 'taskboard_report_own', 'taskboard_ask_project', 'taskboard_give_up_own', 'taskboard_step',
  ].sort(), 'task role still gets only its own-card operations')
})

test('TB2A-RECOVERY-ST: startup recovery resumes a committed Project handoff, retries an interrupted task handoff and finishes a claimed Project deletion (archiving its Project sessions)', async (t) => {
  const recoveringId = pid(10)
  const deletingId = pid(30)
  const recoveringProject = projectRecord({ id: recoveringId, name: 'fbtest recovering', status: TB2A.session.status.starting })
  const deletingProject = projectRecord({ id: deletingId, name: 'fbtest deleting recovery' })
  const recoveredTaskId = tid(20)
  const recoveredTaskSession = reservedId(TB2A.taskSessionPrefix, 'hr_recover_1', 0)
  const recoveredTask = taskRecord({ id: recoveredTaskId, projectId: TB2A.defaultProjectId, title: 'fbtest handoff recover' })
  const doc = makeDoc({
    projects: [recoveringProject, deletingProject],
    tasks: [recoveredTask],
    deletion: {
      operation_id: 'pd_tb2a_recover', token: 'tok-tb2a-recover', caller: 'manager', id: deletingId,
      project_path: 'fbtest deleting recovery', project_ids: [deletingId], task_ids: [],
      project_session_ids: [deletingProject.projectSessionId], at: 1, closed: [], sessions: [],
    },
    handoffs: [{
      requestId: 'hr_recover_1', at: 1, project: { id: TB2A.defaultProjectId, project_path: TB2A.defaultProjectName },
      created: [{ id: recoveredTaskId, title: recoveredTask.title, project_id: TB2A.defaultProjectId }],
      items: [{
        position: 0, taskId: recoveredTaskId, sessionId: recoveredTaskSession,
        messageId: 'fb_brief_' + recoveredTaskId, brief: [{ type: 'text', text: 'fbtest recovered brief' }],
        state: 'reserved', createdAt: 1,
      }],
    }],
  })
  const w = await indexWorld(t, { doc, mainSessionId: 'session-tb2a-recovery-main' })
  // Wait for the three asynchronous startup recoveries to make their observable core calls / commits.
  const waitFor = async (predicate, label) => {
    const start = Date.now()
    while (Date.now() - start < 3000) {
      if (predicate()) return
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.fail('startup recovery timed out: ' + label)
  }
  await waitFor(() => w.projectCalls.ensure.some((call) => call.request.projectId === recoveringId), 'Project handoff recovery ensure')
  await waitFor(() => w.taskCalls.ensure.some((call) => call.request.requestId === 'hr_recover_1'), 'task handoff recovery ensure')
  await waitFor(() => w.projectCalls.archive.some((call) => call.request.projectId === deletingId), 'Project deletion recovery archive')
  await waitFor(() => w.doc().deletion === null && !w.doc().projects.some((project) => project.id === deletingId), 'Project deletion finalize')
  const projectEnsure = w.projectCalls.ensure.find((call) => call.request.projectId === recoveringId)
  assert.equal(projectEnsure.request.sessionId, recoveringProject.projectSessionId, 'recovery resumes the same reserved Project session id')
  assert.equal(projectEnsure.request.requestId, recoveringProject.projectHandoff.requestId)
  const recoveredProject = w.doc().projects.find((project) => project.id === recoveringId)
  assert.equal(recoveredProject.projectSessionStatus, 'active', 'recovered Project becomes active')
  assert.equal(recoveredProject.projectSessionId, recoveringProject.projectSessionId)
  const taskEnsure = w.taskCalls.ensure.find((call) => call.request.requestId === 'hr_recover_1')
  assert.deepEqual([taskEnsure.request.taskId, taskEnsure.request.sessionId], [recoveredTaskId, recoveredTaskSession], 'task handoff recovery resumes the journaled pair')
  await waitFor(() => w.doc().tasks.find((task) => task.id === recoveredTaskId)?.taskSessionId === recoveredTaskSession, 'task handoff recovery binds the card')
  assert.ok(w.doc().handoffs[0].items[0].state === 'queued' || w.doc().handoffs[0].items[0].state === 'bound', 'handoff journal advanced')
  const archiveCall = w.projectCalls.archive.find((call) => call.request.projectId === deletingId)
  assert.deepEqual(archiveCall.request.projectSessionIds, [deletingProject.projectSessionId], 'deletion recovery archives the snapshotted Project session')
  assert.ok(w.doc().deletions.some((item) => item.token === 'tok-tb2a-recover'), 'deletion finalized with its receipt')
  assert.equal(w.doc().projects.some((project) => project.id === deletingId), false, 'removed Project gone')
  assert.deepEqual(w.warnings, [], 'recovery emitted no warnings')
})

/** Harness timing and how many target refreshes the row lives through. */
const REFRESH = Object.freeze({ times: 3, untilMs: 3_000, pollMs: 5 })
test('TB2A-RECOVERY-ST-02 (owner, 2026-12-22): the row\'s startup and repeated target refreshes never re-ensure a Project whose start is recorded failed (before or after binding), while an interrupted one is; the manager\'s taskboard_project start still starts both with their stored session id, request id and brief', async (t) => {
  const { status, handoff } = TB2A.session
  const beforeBind = projectRecord({ id: pid(11), name: 'fbtest failed before binding', status: status.startFailed })
  const failedOther = projectRecord({ id: pid(12), name: 'fbtest failed after binding', status: status.startFailed })
  const afterBind = { ...failedOther, projectHandoff: { ...failedOther.projectHandoff, state: handoff.bound } }
  // The control stays active+queued under the fake core's default answer, so every recovery pass ensures it again.
  const control = projectRecord({ id: pid(13), name: 'fbtest interrupted queued' })
  const w = await indexWorld(t, { doc: makeDoc({ projects: [beforeBind, afterBind, control] }) })
  const ensuresOf = (id) => w.projectCalls.ensure.filter((call) => call.request.projectId === id)
  const stored = (id) => w.doc().projects.find((project) => project.id === id)
  const passed = async (count, label) => assert.ok(await until(() => ensuresOf(control.id).length > count, REFRESH.untilMs, REFRESH.pollMs), label + ': a recovery pass reached the interrupted control Project')
  await passed(0, 'startup')
  for (let n = 1; n <= REFRESH.times; n += 1) {
    const count = ensuresOf(control.id).length
    assert.ok(w.refreshTargets() > 0, 'precondition: the row listens for target changes')
    await passed(count, 'refresh ' + n)
  }
  for (const record of [beforeBind, afterBind]) {
    assert.equal(ensuresOf(record.id).length, 0, record.name + ': never ensured by startup or refresh')
    assert.deepEqual(stored(record.id), record, record.name + ': record unchanged')
    const out = await w.callMain(T.project, { action: 'start', id: record.id }, { callId: 'call-recovery-start-' + record.id })
    assert.equal(out?.ok, true, record.name + ': start: ' + json(out))
    assert.deepEqual(ensuresOf(record.id).map(({ request }) => [request.sessionId, request.requestId]), [[record.projectSessionId, record.projectHandoff.requestId]], record.name + ': one ensure with the stored pair')
    assert.deepEqual(stored(record.id), { ...record, projectSessionStatus: status.active, projectHandoff: { requestId: record.projectHandoff.requestId, state: handoff.queued } }, record.name + ': active, lastError cleared, brief kept')
  }
})

const CUT_CODE = 'fbtest-core-gone'
const CUT_BRIEF = Object.freeze({ goal: 'fbtest cut goal', criteria: 'fbtest cut criteria', background: 'fbtest cut background' })
/** Hold the next Project ensure (after binding when `bound`); answers a function that makes it reject. */
function holdEnsure(w, bound) {
  let release
  const held = new Promise((resolve) => { release = resolve })
  w.planEnsure(() => (bound ? { waitAfterBind: held, afterBindReject: CUT_CODE } : { wait: held, reject: CUT_CODE }))
  return release
}
const eventually = async (predicate, label) => assert.ok(await until(predicate, REFRESH.untilMs, REFRESH.pollMs), label)
/** How core goes away while ensure runs, and what brings a core back for the next recovery. */
const GOES_AWAY = Object.freeze([
  { how: 'core\'s row unloads', go: (w) => w.removeCore(), back: async (t, w) => { w.reloadCore(); return w } },
  { how: 'Fishball stops', go: (w) => w.stopRow(), back: (t, w) => indexWorld(t, { doc: w.doc() }) },
])
/** Core goes away, then the held ensure rejects: the board is not written. */
async function cutOff(w, go, reject, pending) {
  const before = { doc: clone(w.doc()), writes: w.writes().length }
  go(w)
  reject()
  await Promise.allSettled([pending])
  assert.deepEqual({ doc: clone(w.doc()), writes: w.writes().length }, before, 'no board write after core went away')
}
/** A create through main's tool, held in ensure. */
async function heldCreate(t, bound) {
  const w = await indexWorld(t)
  const reject = holdEnsure(w, bound)
  const pending = w.callMain(T.project, { action: 'create', name: 'fbtest cut create', ...CUT_BRIEF }, { callId: 'call-cut-create' })
  const state = bound ? TB2A.session.handoff.bound : TB2A.session.handoff.reserved
  await eventually(() => w.projectCalls.ensure.length === 1 && w.doc().projects.at(-1).projectHandoff?.state === state, 'precondition: the first start is held at ' + state)
  w.planEnsure(null)
  return { w, reject, pending, state, record: clone(w.doc().projects.at(-1)), request: w.projectCalls.ensure[0].request }
}
/** The last Project settles as `record` made active+queued: same session, request and brief, no lastError. */
const settlesActive = (w, record, label) => eventually(() => isDeepStrictEqual(w.doc().projects.at(-1), activeRecord(record)), label)
const activeRecord = (record) => ({ ...record, projectSessionStatus: TB2A.session.status.active, projectHandoff: { requestId: record.projectHandoff.requestId, state: TB2A.session.handoff.queued } })
for (const bound of [false, true]) {
  const progress = bound ? 'bound' : 'reserved'
  for (const { how, go, back } of GOES_AWAY) {
    test('TB2A-RECOVERY-CUT-ST-01 a first start (starting+' + progress + ') whose ensure rejects after ' + how + ' is an interruption: no start-failed, no lastError, no write; the next attach recovers it with the same session id, request id and brief', async (t) => {
      const { w, reject, pending, state, record, request } = await heldCreate(t, bound)
      await cutOff(w, go, reject, pending)
      assert.deepEqual([record.projectSessionStatus, record.projectHandoff], [TB2A.session.status.starting, { requestId: 'call-cut-create', state }])
      const from = w.projectCalls.ensure.length
      const next = await back(t, w)
      const ensures = () => next.projectCalls.ensure.slice(next === w ? from : 0).map((call) => call.request)
      await settlesActive(next, record, 'the next attach settles the same record')
      assert.ok(ensures().length > 0 && ensures().every((made) => isDeepStrictEqual(made, request)), 'recovered by the original request: ' + json(ensures()))
    })
  }
  test('TB2A-RECOVERY-CUT-ST-02 core reloaded while a first start (starting+' + progress + ') is still in ensure: the new core recovers it, and the old core\'s late rejection records nothing', async (t) => {
    const { w, reject, pending, record, request } = await heldCreate(t, bound)
    w.removeCore()
    w.reloadCore()
    await settlesActive(w, record, 'the new core\'s attach settles the same record')
    assert.deepEqual(w.projectCalls.ensure.at(-1).request, request, 'with the original request')
    reject()
    await Promise.allSettled([pending])
    assert.deepEqual(w.doc().projects.at(-1), activeRecord(record), 'the late rejection does not mark it failed')
  })
}
// The owner's decision of 2026-12-22: a cut-off Retry stays start-failed and is not continued by itself (the recovery and
// the next explicit start after it are PS1-RECOVER-CUT-RETRY-01).
for (const { how, go } of GOES_AWAY) {
  test('TB2A-RECOVERY-CUT-RETRY a start-failed Project whose Retry is still in ensure when ' + how + ' keeps its record unchanged', async (t) => {
    const failed = projectRecord({ id: pid(14), name: 'fbtest cut retry', status: TB2A.session.status.startFailed })
    const w = await indexWorld(t, { doc: makeDoc({ projects: [failed] }) })
    const reject = holdEnsure(w, false)
    const pending = w.callMain(T.project, { action: 'start', id: failed.id }, { callId: 'call-cut-retry' })
    await eventually(() => w.projectCalls.ensure.length === 1, 'precondition: the Retry is held in ensure')
    await cutOff(w, go, reject, pending)
    assert.deepEqual(w.doc().projects.find((project) => project.id === failed.id), failed, 'the record is the one before Retry')
  })
}

test('TB2A-CODES-EP: refusal codes are lowercase canonical with the legacy uppercase alias map preserved', () => {
  const aliases = {
    DEFAULT_PROJECT: 'default-project', PROJECT_DELETING: 'project-deleting',
    PROJECT_NOT_FOUND: 'project-not-found', PROJECT_NAME_TAKEN: 'project-name-taken',
  }
  for (const [upper, lower] of Object.entries(aliases)) {
    assert.equal(LEGACY_PROJECT_CODES[upper], lower, 'alias map ' + upper)
    assert.equal(canonicalProjectCode(upper), lower, 'canonicalize ' + upper)
  }
  for (const code of ['project-not-owned', 'task-not-in-project', 'project-archived', 'project-session-unavailable', 'project-not-found', 'default-project', 'project-not-allowed', 'invalid-input']) {
    assert.equal(canonicalProjectCode(code), code, 'lowercase code passes through: ' + code)
    assert.equal(code, code.toLowerCase(), 'canonical code is lowercase: ' + code)
  }
  for (const [name, value] of [
    ['defaultProject', CODE.defaultProject], ['projectNotFound', CODE.projectNotFound],
    ['projectSessionUnavailable', CODE.projectSessionUnavailable], ['projectArchived', CODE.projectArchived],
    ['projectNotOwned', CODE.projectNotOwned], ['taskNotInProject', CODE.taskNotInProject],
    ['projectNotAllowed', CODE.projectNotAllowed], ['invalidInput', CODE.invalidInput],
  ]) assert.equal(value, value.toLowerCase(), name + ' is lowercase canonical')
  assert.deepEqual(
    [CODE.defaultProject, CODE.projectNotFound, CODE.projectSessionUnavailable, CODE.projectArchived, CODE.projectNotOwned, CODE.taskNotInProject, CODE.projectNotAllowed],
    ['default-project', 'project-not-found', 'project-session-unavailable', 'project-archived', 'project-not-owned', 'task-not-in-project', 'project-not-allowed'],
  )
})
