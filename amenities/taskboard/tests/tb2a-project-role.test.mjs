// TB2a Project role: setup identity/guard, scoped read/add/update/append/attach/detach/step,
// procedure availability and own-only modification, no memos, and the filtered Project prompt.
// Written from the requirements: decision tables over project/task ownership and procedure scope,
// state transition of a concurrent move/append race, and equivalence partitions of guard inputs.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TB2A, bid, evaluateContexts, guideText, indexWorld, json, makeDoc, mid, pid, procedureRecord,
  projectRecord, taskRecord, tid,
} from './tb2a/world.mjs'

const C = TB2A.code
const T = TB2A.tool
const S = TB2A.status
const OWN = pid(2)
const ROOT = pid(1)
const SIB = pid(3)
const CHILD = pid(4)
const GLOBAL_PROC = 'pr_global_proj'
const ROOT_PROC = 'pr_root_proj'
const OWN_PROC = 'pr_own_proj'
const CHILD_PROC = 'pr_child_proj'
const SIB_PROC = 'pr_sib_proj'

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
const BRIEF = Object.freeze({ goal: 'fbtest task goal', criteria: 'fbtest task criteria', background: 'fbtest task background' })

function fixtureDoc({ withTasks = true } = {}) {
  const tasks = withTasks ? [
    taskRecord({ id: tid(1), projectId: OWN, title: 'fbtest ALPHA_OWN_DIRECT', note: 'fbtest own note' }),
    taskRecord({
      id: tid(2), projectId: OWN, status: S.blocked, title: 'fbtest ALPHA_OWN_WAIT',
      block: { id: bid(9), reason: 'fbtest waiting reason ALPHA_WAIT', createdAt: 1, hook: { kind: 'userFeedback', requestId: 'req-tb2a', question: { question: 'fbtest waiting question ALPHA_WAIT' } } },
    }),
    taskRecord({
      id: tid(3), projectId: OWN, status: S.awaitingReview, title: 'fbtest ALPHA_OWN_REVIEW',
      review: { id: 'review:tb2a-1', kind: 'final', createdAt: 1, whatToReview: 'fbtest review ALPHA_REVIEW', howToVerify: 'fbtest verify ALPHA_REVIEW' },
    }),
    taskRecord({ id: tid(4), projectId: CHILD, title: 'fbtest ALPHA_CHILD_TASK' }),
    taskRecord({ id: tid(5), projectId: SIB, title: 'fbtest ALPHA_SIBLING_TASK' }),
    taskRecord({ id: tid(6), projectId: TB2A.defaultProjectId, title: 'fbtest ALPHA_DEFAULT_TASK' }),
  ] : []
  return makeDoc({
    projects: [
      projectRecord({ id: ROOT, name: 'fbtest Root' }),
      projectRecord({ id: OWN, name: 'fbtest Own', parent: ROOT }),
      projectRecord({ id: SIB, name: 'fbtest Sibling', parent: ROOT }),
      projectRecord({ id: CHILD, name: 'fbtest Child', parent: OWN }),
    ],
    tasks,
    procedures: [
      procedureRecord({ id: GLOBAL_PROC, projectId: null, name: 'fbtest global proc' }),
      procedureRecord({ id: ROOT_PROC, projectId: ROOT, name: 'fbtest root proc' }),
      procedureRecord({ id: OWN_PROC, projectId: OWN, name: 'fbtest own proc' }),
      procedureRecord({ id: CHILD_PROC, projectId: CHILD, name: 'fbtest child proc' }),
      procedureRecord({ id: SIB_PROC, projectId: SIB, name: 'fbtest sibling proc' }),
    ],
    memos: [{ id: mid(1), text: 'fbtest secret memo ALPHA_MEMO', createdAt: 1, updatedAt: 1 }],
  })
}

// taskboard_project is mounted for a Project to archive its direct child Projects (2026-12-24, project-reclaim.test.mjs); it
// refuses everything else (owner, 2026-12-23: only main creates Projects).
const REQUIRED_PROJECT_TOOLS = Object.freeze([
  T.read, T.add, T.update, T.append, T.attach, T.detach, T.procedure, T.step, T.watchPause, T.watchResume, T.watchConvert, T.setProjectIcon, T.project, T.task,
  T.projectExchange, T.projectSearch,
].sort())
const OPTIONAL_PROJECT_REFUSALS = Object.freeze([T.writeWatchHook])

test('TB2A-PROJ-SETUP-EP/DT (updated, PROJECT_WORK): manager.registerProjectSetup mounts the Project role tools (taskboard_project included) and prompt for the trusted identity; missing/wrong identity mounts nothing; wrong caller is refused before effects; an optional write_watch_hook refusal and taskboard_project start/rename/list/delete answer project-not-allowed, its create project-create-main-only; no memo/project_message tool', async (t) => {
  const w = await indexWorld(t, { doc: fixtureDoc() })
  assert.ok(w.state.projectSetups.length >= 1, 'index registers manager.registerProjectSetup')
  const info = await w.projectInfo(OWN)
  assert.equal(info.error, undefined, 'project setup completes: ' + info.error?.stack)
  const names = [...info.tools.keys()].sort()
  for (const required of REQUIRED_PROJECT_TOOLS) assert.ok(names.includes(required), 'project tool mounted: ' + required + ' in ' + json(names))
  assert.equal(names.includes(T.memo), false, 'Project has no taskboard_memo')
  assert.equal(names.includes(T.projectMessage), false, 'taskboard_project_message is main-only')
  const extras = names.filter((name) => !REQUIRED_PROJECT_TOOLS.includes(name))
  for (const extra of extras) assert.ok(OPTIONAL_PROJECT_REFUSALS.includes(extra), 'unexpected Project tool ' + extra)
  assert.ok(info.sections.length > 0, 'Project guide section registered')
  assert.ok(info.contexts.length > 0, 'Project dynamic context registered')

  // Fail closed on missing/wrong identity: no tools and no prompt.
  const badIdentities = [
    ['null', null], ['empty record', {}], ['main role', { role: 'main', sessionId: 'session-main-other' }],
    ['task role', { role: 'task', sessionId: 'session-task-other', taskId: tid(1) }],
    ['project missing projectId', { role: 'project', sessionId: 'session-project-missing' }],
    ['project blank projectId', { role: 'project', sessionId: 'session-project-blank', projectId: '   ' }],
    ['role Project capitalised', { role: 'Project', sessionId: 'session-project-case', projectId: OWN }],
  ]
  for (const [label, identity] of badIdentities) {
    const refusedSetup = await w.projectInfo(OWN, { identity })
    assert.deepEqual([...refusedSetup.tools.keys()], [], label + ': no tools')
    assert.deepEqual([refusedSetup.sections.length, refusedSetup.contexts.length], [0, 0], label + ': no prompt')
  }

  // Wrong caller: every tool refuses without touching the board.
  const other = { id: info.agent.id + '-other', session: { id: info.agent.id + '-other', inheritedEventCount: 0, snapshotEvents: () => [], readEvents: async () => [] } }
  for (const name of names) {
    const before = snapshot(w)
    const args = name === T.add ? { tasks: [{ title: 'fbtest hijack', ...BRIEF, status: S.inProgress }] } : {}
    const out = await w.callProject(info, name, args, { agent: other, callId: 'call-wrong-caller-' + name })
    assert.equal(out?.ok, false, 'wrong caller refused for ' + name + ': ' + json(out))
    assert.equal(out?.__missing, undefined, 'tool exists for ' + name)
    unchanged(w, before, 'wrong caller ' + name)
  }

  // If write_watch_hook is exposed as a refusal entry, it answers project-not-allowed.
  for (const name of OPTIONAL_PROJECT_REFUSALS) {
    if (!info.tools.has(name)) continue
    refusal(await w.callProject(info, name, { instruction: 'fbtest' }, { callId: 'call-project-refuse-' + name }), C.projectNotAllowed)
  }
  // taskboard_project refuses every action but archive (the forced creates are tb2a-project-create.test.mjs).
  for (const [action, code] of [...['start', 'rename', 'list', 'delete'].map((other) => [other, C.projectNotAllowed]), ['create', C.projectCreateMainOnly]]) {
    const before = snapshot(w)
    refusal(await w.callProject(info, T.project, { action }, { callId: 'call-project-refuse-' + action }), code)
    unchanged(w, before, 'taskboard_project ' + action)
  }
})

test('TB2A-PROJ-READ-EP/DT: Project read returns only own direct tasks plus read-only subtree summary, no memos and no other Projects\' tasks/procedures; foreign project selectors answer project-not-owned and non-own taskIds task-not-in-project', async (t) => {
  const w = await indexWorld(t, { doc: fixtureDoc() })
  const info = await w.projectInfo(OWN)
  const before = snapshot(w)
  const read = await w.callProject(info, T.read, {}, { callId: 'call-project-read' })
  assert.equal(read?.ok, true, 'project read: ' + json(read))
  assert.deepEqual(read.tasks.map((task) => task.id).sort(), [tid(1), tid(2), tid(3)].sort(), 'only own direct tasks')
  const summary = read.scope?.subtree ?? read.subtree ?? read.project?.subtree ?? read.projects?.find((project) => project.id === OWN)?.subtree
    ?? read.board?.scope?.subtree ?? read.board?.projects?.find((project) => project.id === OWN)?.subtree
  assert.ok(summary, 'read carries subtree summary: ' + json(read.scope ?? read.project ?? read.projects))
  assert.equal(summary.in_progress, 2, 'subtree summary includes own direct + child in_progress tasks')
  assert.equal(summary.blocked, 1)
  assert.equal(summary.awaiting_review, 1)
  const serialized = json(read)
  for (const excluded of [tid(4), tid(5), tid(6), 'ALPHA_CHILD_TASK', 'ALPHA_SIBLING_TASK', 'ALPHA_DEFAULT_TASK', 'ALPHA_MEMO', 'fbtest secret memo', SIB_PROC, CHILD_PROC, 'fbtest sibling proc', 'fbtest child proc']) {
    assert.equal(serialized.includes(excluded), false, 'Project read must not include ' + excluded + ': ' + serialized)
  }
  assert.equal((read.memos ?? []).length, 0, 'no memos in Project read')
  unchanged(w, before, 'project read')

  // Own selectors (id and exact path) are accepted; foreign selectors refuse project-not-owned.
  for (const project of [OWN, 'fbtest Root/fbtest Own']) {
    const own = await w.callProject(info, T.read, { project }, { callId: 'call-project-read-own' })
    assert.equal(own?.ok, true, 'own selector ' + project + ': ' + json(own))
    assert.deepEqual(own.tasks.map((task) => task.id).sort(), [tid(1), tid(2), tid(3)].sort())
  }
  for (const project of [SIB, 'fbtest Root/fbtest Sibling', TB2A.defaultProjectId, TB2A.defaultProjectName]) {
    const selBefore = snapshot(w)
    refusal(await w.callProject(info, T.read, { project }, { callId: 'call-project-read-foreign' }), C.projectNotOwned)
    unchanged(w, selBefore, 'foreign selector ' + project)
  }
  // taskIds: own direct accepted; descendant, sibling, Default and missing refused task-not-in-project.
  const ownTasks = await w.callProject(info, T.read, { taskIds: [tid(1)] }, { callId: 'call-project-read-taskids-own' })
  assert.equal(ownTasks?.ok, true, json(ownTasks))
  assert.deepEqual(ownTasks.tasks.map((task) => task.id), [tid(1)])
  for (const taskIds of [[tid(4)], [tid(5)], [tid(6)], [tid(999)], [tid(1), tid(5)]]) {
    const idBefore = snapshot(w)
    refusal(await w.callProject(info, T.read, { taskIds }, { callId: 'call-project-read-taskids-foreign' }), C.taskNotInProject)
    unchanged(w, idBefore, 'taskIds ' + json(taskIds))
  }
})

test('TB2A-PROJ-ADD-EP: Project add pins omitted/own selectors to its own Project, refuses foreign projects project-not-owned, validates brief atomically, stores host ownerWords, and uses only own/ancestor/global procedures', async (t) => {
  const w = await indexWorld(t, { doc: fixtureDoc(), ownerWordsByTurn: {} })
  const info = await w.projectInfo(OWN)
  const ownerWords = [{ type: 'text', text: 'fbtest project add owner words' }]
  for (const [label, args, expectedProject] of [
    ['omitted', { tasks: [{ title: 'fbtest own add omitted', ...BRIEF, status: S.inProgress }] }, OWN],
    ['own id', { project: OWN, tasks: [{ title: 'fbtest own add id', ...BRIEF, status: S.inProgress }] }, OWN],
    ['own path', { project: 'fbtest Root/fbtest Own', tasks: [{ title: 'fbtest own add path', ...BRIEF, status: S.inProgress }] }, OWN],
  ]) {
    const out = await w.callProject(info, T.add, args, { callId: 'call-project-add-' + label, turn: 1, ownerWords })
    assert.equal(out?.ok, true, label + ': ' + json(out))
    assert.equal(out.created[0].project_id, expectedProject)
    const stored = w.doc().tasks.find((task) => task.id === out.created[0].id)
    assert.equal(stored.project_id, expectedProject)
    assert.deepEqual(stored.ownerWords, ownerWords, 'host ownerWords stored')
  }
  for (const project of [SIB, 'fbtest Root/fbtest Sibling', TB2A.defaultProjectId]) {
    const before = snapshot(w)
    const reserveBefore = w.taskCalls.reserve.length
    refusal(await w.callProject(info, T.add, { project, tasks: [{ title: 'fbtest foreign add', ...BRIEF, status: S.inProgress }] }, { callId: 'call-project-add-foreign' }), C.projectNotOwned)
    unchanged(w, before, 'foreign add ' + project)
    assert.equal(w.taskCalls.reserve.length, reserveBefore, 'no reservation for foreign add')
  }
  // Brief validation atomicity: every invalid field refuses naming the nested field and writes nothing.
  for (const [field, tasks] of [
    ['goal', [{ title: 'fbtest bad brief', ...BRIEF, goal: '   ', status: S.inProgress }]],
    ['criteria', [{ title: 'fbtest bad brief', ...BRIEF, criteria: '', status: S.inProgress }]],
    ['background', [{ title: 'fbtest bad brief', ...BRIEF, background: ' ', status: S.inProgress }]],
    ['goal', [{ title: 'fbtest bad brief', ...BRIEF, status: S.inProgress }, { title: 'fbtest second', ...BRIEF, goal: '', status: S.inProgress }]],
  ]) {
    const before = snapshot(w)
    const out = await w.callProject(info, T.add, { tasks }, { callId: 'call-project-add-bad-' + field })
    assert.equal(out?.ok, false, json(out))
    assert.equal(out.code, C.invalidInput, json(out))
    assert.ok(String(out.field).endsWith(field), 'field names ' + field + ': ' + json(out))
    unchanged(w, before, 'invalid brief ' + field)
  }
  // Procedures available to own scope: ancestor/global/own allowed; other Project refused PROCEDURE_NOT_FOUND.
  for (const procId of [ROOT_PROC, GLOBAL_PROC, OWN_PROC]) {
    const out = await w.callProject(info, T.add, { tasks: [{ title: 'fbtest add proc ' + procId, ...BRIEF, status: S.inProgress, procedure: procId }] }, { callId: 'call-project-add-proc-' + procId })
    assert.equal(out?.ok, true, 'available procedure ' + procId + ': ' + json(out))
  }
  {
    const before = snapshot(w)
    const out = await w.callProject(info, T.add, { tasks: [{ title: 'fbtest add sibling proc', ...BRIEF, status: S.inProgress, procedure: SIB_PROC }] }, { callId: 'call-project-add-proc-sib' })
    refusal(out, 'PROCEDURE_NOT_FOUND')
    unchanged(w, before, 'sibling procedure unavailable')
  }
})

test('TB2A-PROJ-WRITES-DT/ST: Project update/append/attach/detach/step succeed on own tasks and refuse foreign/missing tasks task-not-in-project before connector or board side effects; concurrent move-out makes a queued write fail task-not-in-project; foreign task cannot be pulled into own scope', async (t) => {
  const target = { targetId: 'tgt-tb2a-proj', endpointEpoch: 'epoch-tb2a-proj', name: 'fbtest target' }
  const w = await indexWorld(t, { doc: fixtureDoc(), targets: [target] })
  w.listSession(target.targetId, { sessionId: 'session-tb2a-proj-worker', title: 'worker', running: false, runningSubagents: 0, pendingInteraction: false })
  const info = await w.projectInfo(OWN)

  // Own update/append succeed.
  const up = await w.callProject(info, T.update, { id: tid(1), title: 'fbtest own retitled' }, { callId: 'call-own-update' })
  assert.equal(up?.ok, true, 'own update: ' + json(up))
  assert.equal(w.doc().tasks.find((task) => task.id === tid(1)).title, 'fbtest own retitled')
  const app = await w.callProject(info, T.append, { id: tid(1), text: 'fbtest own addition' }, { callId: 'call-own-append' })
  assert.equal(app?.ok, true, 'own append: ' + json(app))
  assert.deepEqual(w.doc().tasks.find((task) => task.id === tid(1)).additions.map((a) => a.text), ['fbtest own addition'])
  // Own attach/detach succeed.
  const attached = await w.callProject(info, T.attach, { taskId: tid(1), sessionId: 'session-tb2a-proj-worker', target: target.targetId }, { callId: 'call-own-attach' })
  assert.equal(attached?.ok, true, 'own attach: ' + json(attached))
  const det = await w.callProject(info, T.detach, { taskId: tid(1), bindingId: attached.bindingId }, { callId: 'call-own-detach' })
  assert.equal(det?.ok, true, 'own detach: ' + json(det))
  // Own step revise succeeds (full actions, including revise).
  const procTask = await w.callProject(info, T.add, { tasks: [{ title: 'fbtest own procedure task', ...BRIEF, status: S.inProgress, procedure: { name: 'fbtest own inline', stages: [{ steps: [{ name: 'A' }] }, { steps: [{ name: 'B' }] }] } }] }, { callId: 'call-own-add-proc' })
  assert.equal(procTask?.ok, true, json(procTask))
  const ownProcTaskId = procTask.created[0].id
  const stepOut = await w.callProject(info, T.step, { taskId: ownProcTaskId, action: 'revise', expectedVersion: 1, stages: [{ steps: [{ name: 'C' }] }] }, { callId: 'call-own-step-revise' })
  assert.equal(stepOut?.ok, true, 'own step revise: ' + json(stepOut))
  assert.deepEqual(w.doc().tasks.find((task) => task.id === ownProcTaskId).procedure.stages.at(-1).steps.map((step) => step.name), ['C'])

  // Foreign and missing tasks refuse task-not-in-project with no board/connector side effects.
  const foreign = tid(5)
  const missing = tid(999)
  const cases = [
    ['update foreign', T.update, { id: foreign, title: 'fbtest hijack' }],
    ['update missing', T.update, { id: missing, title: 'fbtest hijack' }],
    ['append foreign', T.append, { id: foreign, text: 'fbtest hijack add' }],
    ['append missing', T.append, { id: missing, text: 'fbtest hijack add' }],
    ['attach foreign', T.attach, { taskId: foreign, sessionId: 'session-tb2a-proj-worker', target: target.targetId }],
    ['attach missing', T.attach, { taskId: missing, sessionId: 'session-tb2a-proj-worker', target: target.targetId }],
    ['detach foreign', T.detach, { taskId: foreign, bindingId: bid(1) }],
    ['detach missing', T.detach, { taskId: missing, bindingId: bid(1) }],
    ['step foreign', T.step, { taskId: foreign, action: 'revise', expectedVersion: 1, stages: [{ steps: [{ name: 'X' }] }] }],
    ['step missing', T.step, { taskId: missing, action: 'revise', expectedVersion: 1, stages: [{ steps: [{ name: 'X' }] }] }],
    // A foreign task cannot be pulled into the caller's own Project by naming it as the move destination.
    ['pull foreign into own', T.update, { id: foreign, project_id: OWN }],
    ['pull missing into own', T.update, { id: missing, project_id: OWN }],
  ]
  for (const [label, name, args] of cases) {
    const before = snapshot(w)
    const bridgeBefore = w.bridgeCalls.length
    const queueBefore = w.queueCalls.enqueueForProject.length + w.queueCalls.withdrawProjectTask.length
    const out = await w.callProject(info, name, args, { callId: 'call-proj-refuse-' + label })
    refusal(out, C.taskNotInProject)
    unchanged(w, before, label)
    assert.equal(w.bridgeCalls.length, bridgeBefore, label + ': no connector/session refresh')
    assert.equal(w.queueCalls.enqueueForProject.length + w.queueCalls.withdrawProjectTask.length, queueBefore, label + ': no move fact')
  }

  // A task item cannot carry project_id; scope is never widened by an argument.
  {
    const before = snapshot(w)
    refusal(await w.callProject(info, T.add, { tasks: [{ title: 'fbtest forged project', ...BRIEF, status: S.inProgress, project_id: SIB }] }, { callId: 'call-proj-forge' }), C.invalidInput)
    unchanged(w, before, 'forged item project_id')
  }

  // Race: move tid2 out and update it concurrently; the losing update must re-check membership in its write.
  {
    const titleBefore = w.doc().tasks.find((task) => task.id === tid(2)).title
    const move2 = w.callProject(info, T.update, { id: tid(2), project_id: SIB }, { callId: 'call-race2-move' })
    const update2 = w.callProject(info, T.update, { id: tid(2), title: 'fbtest race title MUST_NOT_LAND' }, { callId: 'call-race2-update' })
    const [moved2, updated2] = await Promise.all([move2, update2])
    assert.equal(moved2?.ok, true, 'second race move succeeds: ' + json(moved2))
    refusal(updated2, C.taskNotInProject)
    const task2 = w.doc().tasks.find((task) => task.id === tid(2))
    assert.deepEqual([task2.project_id, task2.title], [SIB, titleBefore], 'losing update changed nothing')
  }
  // Race: move a procedure task out and revise its steps concurrently; membership is checked inside the write.
  {
    const procedureBefore = json(w.doc().tasks.find((task) => task.id === ownProcTaskId).procedure)
    const move3 = w.callProject(info, T.update, { id: ownProcTaskId, project_id: SIB }, { callId: 'call-race3-move' })
    const step3 = w.callProject(info, T.step, { taskId: ownProcTaskId, action: 'revise', stages: [{ steps: [{ name: 'MUST_NOT_LAND' }] }] }, { callId: 'call-race3-step' })
    const [moved3, stepped3] = await Promise.all([move3, step3])
    assert.equal(moved3?.ok, true, 'procedure race move succeeds: ' + json(moved3))
    refusal(stepped3, C.taskNotInProject)
    const task3 = w.doc().tasks.find((task) => task.id === ownProcTaskId)
    assert.equal(task3.project_id, SIB)
    assert.equal(json(task3.procedure), procedureBefore, 'losing step write changed no procedure')
  }

  // Race: move tid1 out of own Project and append to it without awaiting the move. The append's
  // pre-check may see the old membership; its write must re-check and refuse task-not-in-project.
  const additionsBefore = (w.doc().tasks.find((task) => task.id === tid(1)).additions ?? []).length
  const movePromise = w.callProject(info, T.update, { id: tid(1), project_id: SIB }, { callId: 'call-race-move' })
  const appendPromise = w.callProject(info, T.append, { id: tid(1), text: 'fbtest race addition MUST_NOT_LAND' }, { callId: 'call-race-append' })
  const [moveResult, appendResult] = await Promise.all([movePromise, appendPromise])
  assert.equal(moveResult?.ok, true, 'race move succeeds: ' + json(moveResult))
  refusal(appendResult, C.taskNotInProject)
  const movedTask = w.doc().tasks.find((task) => task.id === tid(1))
  assert.equal(movedTask.project_id, SIB)
  assert.equal((movedTask.additions ?? []).length, additionsBefore, 'losing write added no requirement')
  // The old manager has lost write immediately; the new manager gains it.
  refusal(await w.callProject(info, T.update, { id: tid(1), title: 'fbtest after move old' }, { callId: 'call-old-manager-after-move' }), C.taskNotInProject)
  const newInfo = await w.projectInfo(SIB)
  const newWrite = await w.callProject(newInfo, T.update, { id: tid(1), title: 'fbtest after move new' }, { callId: 'call-new-manager-after-move' })
  assert.equal(newWrite?.ok, true, 'new manager writes: ' + json(newWrite))
})

test('TB2A-PROJ-PROCEDURE-EP/DT: Project procedure list returns available own/ancestor/global procedures only; create/update/delete own Project procedures only; global/ancestor/other Project refused project-not-owned before side effects', async (t) => {
  const w = await indexWorld(t, { doc: fixtureDoc() })
  const info = await w.projectInfo(OWN)
  for (const args of [{ action: 'list' }, { action: 'list', project: OWN }, { action: 'list', project: 'fbtest Root/fbtest Own' }]) {
    const out = await w.callProject(info, T.procedure, args, { callId: 'call-proj-proc-list' })
    assert.equal(out?.ok, true, 'project procedure list ' + json(args) + ': ' + json(out))
    assert.deepEqual(out.procedures.map((item) => item.id).sort(), [GLOBAL_PROC, ROOT_PROC, OWN_PROC].sort(), 'own + ancestor + global only')
  }
  // create pins omitted/own to own Project; global/ancestor/other refused project-not-owned.
  for (const [label, extra] of [['omitted', {}], ['own id', { project_id: OWN }]]) {
    const out = await w.callProject(info, T.procedure, { action: 'create', name: 'fbtest project proc ' + label, stages: [{ steps: [{ name: 'A' }] }], ...extra }, { callId: 'call-proj-proc-create-' + label })
    assert.equal(out?.ok, true, 'create own procedure ' + label + ': ' + json(out))
    const stored = w.doc().procedures.find((item) => item.name === 'fbtest project proc ' + label)
    assert.equal(stored.project_id, OWN)
  }
  for (const [label, project_id] of [['global', null], ['ancestor', ROOT], ['sibling', SIB], ['child', CHILD]]) {
    const before = snapshot(w)
    refusal(await w.callProject(info, T.procedure, { action: 'create', project_id, name: 'fbtest refused proc ' + label, stages: [{ steps: [{ name: 'A' }] }] }, { callId: 'call-proj-proc-create-' + label }), C.projectNotOwned)
    unchanged(w, before, 'create procedure ' + label)
  }
  // update/delete only own Project procedures.
  for (const [label, id] of [['global', GLOBAL_PROC], ['ancestor', ROOT_PROC], ['sibling', SIB_PROC], ['child', CHILD_PROC]]) {
    const before = snapshot(w)
    refusal(await w.callProject(info, T.procedure, { action: 'update', id, expectedVersion: 1, name: 'fbtest rename ' + label }, { callId: 'call-proj-proc-update-' + label }), C.projectNotOwned)
    refusal(await w.callProject(info, T.procedure, { action: 'delete', id }, { callId: 'call-proj-proc-delete-' + label }), C.projectNotOwned)
    unchanged(w, before, 'modify procedure ' + label)
  }
  const updated = await w.callProject(info, T.procedure, { action: 'update', id: OWN_PROC, expectedVersion: 1, name: 'fbtest own proc renamed' }, { callId: 'call-proj-proc-update-own' })
  assert.equal(updated?.ok, true, 'update own procedure: ' + json(updated))
  assert.equal(w.doc().procedures.find((item) => item.id === OWN_PROC).name, 'fbtest own proc renamed')
  const deleted = await w.callProject(info, T.procedure, { action: 'delete', id: OWN_PROC }, { callId: 'call-proj-proc-delete-own' })
  assert.equal(deleted?.ok, true, 'delete own procedure: ' + json(deleted))
  assert.equal(w.doc().procedures.some((item) => item.id === OWN_PROC), false)
  assert.ok(w.doc().procedures.some((item) => item.id === GLOBAL_PROC) && w.doc().procedures.some((item) => item.id === ROOT_PROC) && w.doc().procedures.some((item) => item.id === SIB_PROC), 'other/global procedures untouched')
})

test('TB2A-PROJ-PROMPT-ST: Project prompt registers a Project guide and own-Project live snapshot (direct tasks, subtree summary, pending review, waiting card, bound session state) with no other Projects\' tasks, no memos and no memo compaction reminder', async (t) => {
  const w = await indexWorld(t, { doc: fixtureDoc() })
  w.runningProject(OWN, true)
  const info = await w.projectInfo(OWN)
  const guide = guideText(info)
  assert.ok(guide.length > 0, 'Project guide registered')
  assert.ok(/project/i.test(guide), 'guide describes the Project role')
  assert.ok(guide.includes(T.add) || guide.includes(T.update), 'guide names the Project manager board tools')

  const before = snapshot(w)
  const first = evaluateContexts(info).map((item) => item.text).join('\n')
  assert.ok(first.length > 0, 'Project dynamic context produces a snapshot')
  for (const required of [tid(1), tid(2), tid(3), 'ALPHA_OWN_DIRECT', 'ALPHA_REVIEW', 'ALPHA_WAIT']) {
    assert.ok(first.includes(required), 'snapshot contains ' + required + ': ' + first)
  }
  assert.ok(first.includes(OWN) || first.includes('fbtest Own'), 'snapshot names the own Project: ' + first)
  assert.ok(/subtree/i.test(first), 'snapshot carries subtree summary: ' + first)
  assert.ok(first.includes('running') || first.includes('active') || first.includes('session'), 'snapshot carries bound session state: ' + first)
  for (const excluded of [tid(4), tid(5), tid(6), 'ALPHA_CHILD_TASK', 'ALPHA_SIBLING_TASK', 'ALPHA_DEFAULT_TASK', 'ALPHA_MEMO', 'fbtest secret memo']) {
    assert.equal(first.includes(excluded), false, 'Project snapshot must not include ' + excluded + ': ' + first)
  }
  assert.equal(json(first).includes('Task board memos'), false, 'no memo reminder in Project prompt')
  for (const context of info.contexts) assert.equal(String(context.name).includes('memos'), false, 'no memo context registered for Project: ' + context.name)
  assert.equal([...info.tools.keys()].includes(T.memo), false, 'no memo tool for Project')

  // Simulate a successful compaction; the Project prompt must still show no memo reminder.
  for (const handler of info.handlers) {
    if (handler.name === 'session/event') handler.fn(info.agent.session, { type: 'compaction/end', seq: 5, data: {} })
    if (handler.name === 'assistant/stream') handler.fn({ agent: info.agent, frame: { type: 'start' } })
  }
  const afterCompaction = evaluateContexts(info).map((item) => item.text).join('\n')
  assert.ok(afterCompaction.length > 0)
  for (const marker of ['ALPHA_MEMO', 'Task board memos', 'Restored after compaction', 'Memo (']) {
    assert.equal(afterCompaction.includes(marker), false, 'no memo compaction reminder: ' + marker)
  }
  unchanged(w, before, 'prompt evaluation is read-only')

  // The snapshot is live: a task added after setup appears on the next context evaluation without re-running setup.
  const liveAdded = await w.callProject(info, T.add, { tasks: [{ title: 'fbtest LIVE_SNAPSHOT_ADDED', ...BRIEF, status: S.inProgress }] }, { callId: 'call-proj-live-add' })
  assert.equal(liveAdded?.ok, true, 'live snapshot add: ' + json(liveAdded))
  const live = evaluateContexts(info).map((item) => item.text).join('\n')
  assert.ok(live.includes('LIVE_SNAPSHOT_ADDED'), 'live snapshot reflects the current board: ' + live)
  assert.equal(live.includes('ALPHA_SIBLING_TASK') || live.includes('ALPHA_MEMO'), false, 'live snapshot still excludes other Projects and memos')

  // Main memo remains main-only: main can write it; the Project read still exposes none.
  const main = await w.mainInfo()
  const memoOut = await w.callMain(T.memo, { text: 'fbtest main memo NEW_MEMO' }, { callId: 'call-main-memo' })
  assert.equal(memoOut?.ok, true, 'main memo: ' + json(memoOut))
  const read = await w.callProject(info, T.read, {}, { callId: 'call-proj-read-after-memo' })
  assert.equal(read?.ok, true, json(read))
  assert.equal(json(read).includes('ALPHA_MEMO') || json(read).includes('NEW_MEMO'), false, 'Project read still has no memos')
})
