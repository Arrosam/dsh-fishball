// TB2a main role surface, main Project create/start, Default-pinned own-Project entries, main
// procedures, main guide and the guarded Project coordinator message. Tests are derived from
// docs/design/project-session/README.md (§2.2, §3.2, §3.3, §5.3) and the TB2a requirements:
// equivalence partitioning and boundary values of every argument, decision tables for project
// message refusals and state transitions for create -> start-failed -> start retry and legacy
// migration. Expected outcomes come from the requirements, never from implementation source.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TB2A, clone, guideText, indexWorld, json, makeDoc, pid, procedureRecord,
  projectRecord, reservedId, taskRecord, tid,
} from './tb2a/world.mjs'

const C = TB2A.code
const T = TB2A.tool
const S = TB2A.status
const BRIEF = Object.freeze({ goal: 'fbtest goal ALPHA', criteria: 'fbtest criteria BETA', background: 'fbtest background GAMMA' })
const TASK_BRIEF = Object.freeze({ goal: 'fbtest task goal', criteria: 'fbtest task criteria', background: 'fbtest task background' })
const MAIN_TASK_NAMES = Object.freeze([
  T.add, T.append, T.attach, T.detach, T.memo, T.procedure, T.project, T.projectMessage, T.read, T.step, T.task, T.update,
  T.watch, T.setProjectIcon, T.projectExchange, T.projectSearch,
].sort())

const refusal = (out, code, field) => {
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  if (code !== undefined) assert.equal(out.code, code, 'code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, 'field: ' + json(out))
  return out
}
const snapshot = (w) => ({ doc: json(w.doc()), revision: w.revision(), writes: w.writes().length })
const assertUnchanged = (w, before, label) => {
  assert.equal(json(w.doc()), before.doc, label + ': board changed')
  assert.equal(w.revision(), before.revision, label + ': revision changed')
}

test('TB2A-MAIN-SURFACE-EP: main registers the coordinator + Default-pinned own-Project tools, taskboard_project has no rename/list/delete (no confirm_token), and main reads every Project', async (t) => {
  const root = projectRecord({ id: pid(1), name: 'fbtest root' })
  const sib = projectRecord({ id: pid(2), name: 'fbtest sibling', parent: pid(1) })
  const doc = makeDoc({
    projects: [root, sib],
    tasks: [
      taskRecord({ id: tid(1), projectId: TB2A.defaultProjectId, title: 'fbtest default task READ_ALL' }),
      taskRecord({ id: tid(2), projectId: pid(1), title: 'fbtest root task READ_ALL' }),
      taskRecord({ id: tid(3), projectId: pid(2), title: 'fbtest sibling task READ_ALL' }),
    ],
  })
  const w = await indexWorld(t, { doc })
  const main = await w.mainInfo()
  assert.ok(main && main.tools.size > 0, 'main setup registered tools')
  const names = [...main.tools.keys()].sort()
  assert.deepEqual(names, MAIN_TASK_NAMES, 'main tool surface: ' + json(names))
  assert.equal(names.includes(T.projectMessage), true, 'main has taskboard_project_message')

  const projectTool = main.tools.get(T.project)
  assert.ok(projectTool, 'taskboard_project is registered')
  const properties = projectTool.parameters?.properties ?? {}
  assert.equal(Object.hasOwn(properties, 'confirm_token'), false, 'taskboard_project exposes no delete confirm_token')
  for (const action of ['rename', 'list', 'delete']) {
    const before = snapshot(w)
    const out = await w.callMain(T.project, action === 'list'
      ? { action }
      : action === 'rename'
        ? { action, id: pid(1), name: 'fbtest renamed by main' }
        : { action, id: pid(1) }, { callId: 'call-project-' + action })
    refusal(out, C.projectNotAllowed)
    assertUnchanged(w, before, 'taskboard_project ' + action + ' refusal')
  }
  // Even a delete-shaped call carrying a token is not an accepted action.
  const delBefore = snapshot(w)
  refusal(await w.callMain(T.project, { action: 'delete', id: pid(1), confirm_token: 'fbtest-token' }), C.projectNotAllowed)
  assertUnchanged(w, delBefore, 'delete with token refused')

  const readBefore = snapshot(w)
  const read = await w.callMain(T.read, {})
  assert.equal(read?.ok, true, 'main read: ' + json(read))
  assert.deepEqual(read.tasks.map((task) => task.id).sort(), [tid(1), tid(2), tid(3)].sort(), 'main index reads every Project')
  assert.deepEqual([...new Set(read.projects.map((project) => project.id))].sort(), [TB2A.defaultProjectId, pid(1), pid(2)].sort())
  assertUnchanged(w, readBefore, 'main read is read-only')
  assert.deepEqual(w.warnings, [], 'no setup warnings')
})

test('TB2A-MAIN-CREATE-ST: main Project create validates goal/criteria/background atomically naming the field, stores host ownerWords and call requestId, and replay is idempotent', async (t) => {
  const w = await indexWorld(t)
  const ownerWords = [{ type: 'text', text: 'fbtest owner words for main project' }]
  const baseArgs = { action: 'create', name: 'fbtest main create', icon: 'rocket', ...BRIEF }
  const blanks = [
    ['goal', { goal: '' }], ['goal-whitespace', { goal: '   \t' }], ['goal-missing', { goal: undefined }], ['goal-number', { goal: 42 }],
    ['criteria', { criteria: '' }], ['criteria-whitespace', { criteria: ' \n ' }], ['criteria-missing', { criteria: undefined }],
    ['background', { background: '' }], ['background-whitespace', { background: '\t' }], ['background-missing', { background: undefined }],
  ]
  const baseline = snapshot(w)
  for (const [label, patch] of blanks) {
    const field = label.split('-')[0]
    const args = { ...baseArgs, ...patch }
    if (Object.hasOwn(patch, field) && patch[field] === undefined) delete args[field]
    const out = await w.callMain(T.project, args, { callId: 'call-bad-' + label, turn: 1, ownerWords })
    refusal(out, C.invalidInput, field)
    assertUnchanged(w, baseline, label + ' writes nothing')
  }
  assert.equal(w.doc().projects.length, 1, 'no Project was created on invalid briefs')
  assert.equal(w.projectCalls.reserve.length, 0, 'no session id was reserved on invalid briefs')
  assert.equal(w.projectCalls.ensure.length, 0, 'no handoff started on invalid briefs')

  const before = snapshot(w)
  const out = await w.callMain(T.project, baseArgs, { callId: 'call-create-ok', turn: 1, ownerWords })
  assert.equal(out?.ok, true, 'create succeeds: ' + json(out))
  assert.equal(out.project.name, baseArgs.name)
  assert.equal(out.project.project_path, baseArgs.name)
  assert.equal(out.project.icon, 'rocket')
  assert.deepEqual(out.session, { sessionId: out.project.projectSessionId, status: 'active' })
  assert.deepEqual(out.handoff, { ok: true, sessionId: out.project.projectSessionId })
  assert.ok(w.revision() > before.revision)
  const stored = w.doc().projects.find((project) => project.id === out.project.id)
  assert.ok(stored, 'stored Project')
  assert.deepEqual(stored.brief.ownerWords, ownerWords, 'host ownerWords stored unchanged')
  assert.equal(stored.brief.goal, BRIEF.goal)
  assert.equal(stored.brief.criteria, BRIEF.criteria)
  assert.equal(stored.brief.background, BRIEF.background)
  const { requestId } = stored.projectHandoff
  assert.ok(requestId.includes('call-create-ok'), 'the handoff request id is the host call\'s identity: ' + requestId)
  assert.equal(out.project.projectSessionId, reservedId(TB2A.projectSessionPrefix, requestId, 0))
  assert.equal(w.projectCalls.ensure.length, 1, 'one ensure call')
  const ensure = w.projectCalls.ensure[0]
  assert.deepEqual(Object.keys(ensure.request).sort(), ['brief', 'position', 'projectId', 'requestId', 'sessionId'])
  assert.deepEqual([ensure.request.projectId, ensure.request.sessionId, ensure.request.requestId, ensure.request.position], [out.project.id, out.project.projectSessionId, requestId, 0])
  const briefJson = json(ensure.request.brief)
  assert.ok(briefJson.includes(BRIEF.goal) && briefJson.includes(BRIEF.criteria) && briefJson.includes(BRIEF.background), 'ensure brief carries the stored brief fields')
  assert.ok(briefJson.includes('fbtest owner words for main project'), 'ensure brief carries ownerWords')
  assert.equal(w.projectCalls.reserve.length, 1, 'one reserved session id')

  // Same host call id replays the committed Project and retries only its handoff; no second Project or session id.
  const replay = await w.callMain(T.project, baseArgs, { callId: 'call-create-ok', turn: 1, ownerWords })
  assert.equal(replay?.ok, true, json(replay))
  assert.equal(replay.project.id, out.project.id, 'same Project on replay')
  assert.equal(replay.project.projectSessionId, out.project.projectSessionId, 'same reserved session')
  assert.equal(w.doc().projects.length, 2, 'Default + one Project only')
  assert.equal(w.projectCalls.reserve.length, 1, 'no second reservation')
  assert.ok(w.projectCalls.ensure.length >= 1 && w.projectCalls.ensure.every((call) => call.request.projectId === out.project.id && call.request.sessionId === out.project.projectSessionId), 'all ensures use the same committed pair')
})

test('TB2A-MAIN-CREATE-START-ST: failed create leaves start-failed with the reserved id; start retries the same handoff/brief without minting; stored brief is immutable; legacy start needs a complete brief and never silently mints; Default start refuses default-project', async (t) => {
  const w = await indexWorld(t)
  const ownerWords = [{ type: 'text', text: 'fbtest owner words failed start' }]
  w.planEnsure(() => ({ reject: 'project-session-unavailable' }))
  const args = { action: 'create', name: 'fbtest failed project', ...BRIEF }
  const failed = await w.callMain(T.project, args, { callId: 'call-create-fail', turn: 1, ownerWords })
  assert.equal(failed?.ok, true, 'create answers with the committed Project and failed handoff: ' + json(failed))
  assert.equal(failed.project.projectSessionStatus, 'start-failed')
  assert.deepEqual(failed.handoff, { ok: false, code: 'project-session-unavailable' })
  const storedBefore = w.doc().projects.find((project) => project.id === failed.project.id)
  const { requestId } = storedBefore.projectHandoff
  const reserved = reservedId(TB2A.projectSessionPrefix, requestId, 0)
  assert.equal(failed.project.projectSessionId, reserved)
  assert.equal(storedBefore.projectSessionStatus, 'start-failed')
  assert.equal(storedBefore.projectHandoff.state, 'failed')
  assert.equal(storedBefore.projectHandoff.lastError, 'project-session-unavailable')
  const briefBefore = clone(storedBefore.brief)
  assert.equal(w.projectCalls.reserve.length, 1)

  w.planEnsure(null)
  const ensureBefore = w.projectCalls.ensure.length
  refusal(await w.callMain(T.project, { action: 'start', id: failed.project.id, goal: 'fbtest rewritten goal' }, { callId: 'call-start-rewrite' }), C.invalidInput, 'goal')
  assert.equal(w.projectCalls.ensure.length, ensureBefore, 'a start carrying brief fields on a reserved Project changes nothing')
  const retried = await w.callMain(T.project, { action: 'start', id: failed.project.id }, { callId: 'call-start-retry' })
  assert.equal(retried?.ok, true, 'start retry succeeds: ' + json(retried))
  assert.equal(retried.project.id, failed.project.id)
  assert.equal(retried.project.projectSessionId, reserved, 'same reserved session id')
  assert.equal(retried.project.projectSessionStatus, 'active')
  assert.deepEqual(retried.handoff, { ok: true, sessionId: reserved })
  const storedAfter = w.doc().projects.find((project) => project.id === failed.project.id)
  assert.equal(storedAfter.projectSessionStatus, 'active')
  assert.equal(storedAfter.projectSessionId, reserved)
  assert.deepEqual(storedAfter.brief, briefBefore, 'stored brief immutable across retry')
  assert.equal(w.projectCalls.reserve.length, 1, 'no second reservation on retry')
  const ensured = w.projectCalls.ensure.at(-1)
  assert.equal(ensured.request.projectId, failed.project.id)
  assert.equal(ensured.request.sessionId, reserved)
  assert.equal(ensured.request.requestId, requestId, 'retry uses the committed handoff request id')
  assert.deepEqual(ensured.request.brief, w.projectCalls.ensure[0].request.brief, 'retry sends the same brief blocks')

  // Default Project has no separate Project session and cannot be started.
  const defaultBefore = snapshot(w)
  refusal(await w.callMain(T.project, { action: 'start', id: TB2A.defaultProjectId }, { callId: 'call-start-default' }), C.defaultProject)
  assertUnchanged(w, defaultBefore, 'Default start refusal')
  const defaultStored = w.doc().projects.find((project) => project.id === TB2A.defaultProjectId)
  assert.equal(defaultStored.projectSessionId ?? null, null)

  // Legacy non-Default Project: start without a complete brief refuses and never silently mints.
  const legacyId = pid(9)
  w.seed((doc) => { doc.projects.push(projectRecord({ id: legacyId, name: 'fbtest legacy', status: 'legacy' })) })
  const legacyBefore = snapshot(w)
  const reserveBefore = w.projectCalls.reserve.length
  refusal(await w.callMain(T.project, { action: 'start', id: legacyId }, { callId: 'call-legacy-nobrief' }), C.invalidInput, 'goal')
  refusal(await w.callMain(T.project, { action: 'start', id: legacyId, goal: 'fbtest legacy goal', criteria: ' ', background: 'fbtest legacy background' }, { callId: 'call-legacy-blank' }), C.invalidInput, 'criteria')
  assertUnchanged(w, legacyBefore, 'legacy start without a brief writes nothing')
  assert.equal(w.projectCalls.reserve.length, reserveBefore, 'no reservation for legacy start without brief')
  const stillLegacy = w.doc().projects.find((project) => project.id === legacyId)
  assert.equal(stillLegacy.projectSessionId ?? null, null)
  assert.equal(stillLegacy.brief, undefined)

  const legacyWords = [{ type: 'text', text: 'fbtest legacy owner words' }]
  const migrated = await w.callMain(T.project, { action: 'start', id: legacyId, goal: 'fbtest legacy goal', criteria: 'fbtest legacy criteria', background: 'fbtest legacy background', icon: 'flag' }, { callId: 'call-legacy-migrate', turn: 1, ownerWords: legacyWords })
  assert.equal(migrated?.ok, true, 'legacy migration succeeds: ' + json(migrated))
  assert.equal(migrated.project.id, legacyId)
  assert.equal(migrated.project.icon, 'flag')
  assert.equal(migrated.project.projectSessionStatus, 'active')
  assert.deepEqual(migrated.handoff, { ok: true, sessionId: migrated.project.projectSessionId })
  const legacyStored = w.doc().projects.find((project) => project.id === legacyId)
  assert.deepEqual([legacyStored.brief.goal, legacyStored.brief.criteria, legacyStored.brief.background], ['fbtest legacy goal', 'fbtest legacy criteria', 'fbtest legacy background'])
  assert.deepEqual(legacyStored.brief.ownerWords, legacyWords, 'legacy migration stores the host ownerWords')
  const lastEnsure = w.projectCalls.ensure.at(-1)
  assert.equal(lastEnsure.request.projectId, legacyId)
  assert.equal(lastEnsure.request.sessionId, migrated.project.projectSessionId)
  assert.ok(lastEnsure.request.requestId.includes('call-legacy-migrate'), 'the host call\'s identity')
  assert.equal(migrated.project.projectSessionId, reservedId(TB2A.projectSessionPrefix, lastEnsure.request.requestId, 0))
  assert.ok(json(lastEnsure.request.brief).includes('fbtest legacy goal'))
})

test('TB2A-MAIN-DEFAULT-EP/DT: main own-Project entries are pinned to p_default: add pins omitted/Default and refuses foreign projects; update/append/attach/detach/step accept Default tasks and refuse foreign/missing tasks before side effects', async (t) => {
  const target = { targetId: 'tgt-tb2a', endpointEpoch: 'epoch-tb2a', name: 'fbtest target' }
  const foreignId = pid(1)
  const doc = makeDoc({
    projects: [projectRecord({ id: foreignId, name: 'fbtest foreign' })],
    tasks: [
      taskRecord({ id: tid(1), projectId: TB2A.defaultProjectId, title: 'fbtest default editable', note: 'fbtest original note' }),
      taskRecord({ id: tid(2), projectId: foreignId, title: 'fbtest foreign task' }),
    ],
  })
  const w = await indexWorld(t, { doc, targets: [target] })
  const worker = 'session-tb2a-worker-own-default'
  w.listSession(target.targetId, { sessionId: worker, title: 'fbtest worker', running: false, runningSubagents: 0, pendingInteraction: false })

  // add: omitted project pins Default; Default path is accepted.
  const ownerWords = [{ type: 'text', text: 'fbtest default add owner words' }]
  const added = await w.callMain(T.add, { tasks: [{ title: 'fbtest default added', ...TASK_BRIEF, status: S.inProgress }] }, { callId: 'call-main-add-default', turn: 1, ownerWords })
  assert.equal(added?.ok, true, 'main add Default: ' + json(added))
  assert.equal(added.created[0].project_id, TB2A.defaultProjectId)
  assert.deepEqual(added.project, { id: TB2A.defaultProjectId, project_path: TB2A.defaultProjectName })
  const storedAdded = w.doc().tasks.find((task) => task.id === added.created[0].id)
  assert.equal(storedAdded.project_id, TB2A.defaultProjectId)
  assert.deepEqual(storedAdded.ownerWords, ownerWords)
  const viaPath = await w.callMain(T.add, { project: TB2A.defaultProjectName, tasks: [{ title: 'fbtest default add via path', ...TASK_BRIEF, status: S.inProgress }] }, { callId: 'call-main-add-path', turn: 1, ownerWords })
  assert.equal(viaPath?.ok, true, 'main add Default path: ' + json(viaPath))
  assert.equal(viaPath.created[0].project_id, TB2A.defaultProjectId)

  // add foreign Project refuses project-not-owned before any reservation/write.
  for (const project of [foreignId, 'fbtest foreign']) {
    const before = snapshot(w)
    const reserveBefore = w.taskCalls.reserve.length
    const refused = await w.callMain(T.add, { project, tasks: [{ title: 'fbtest foreign add', ...TASK_BRIEF, status: S.inProgress }] }, { callId: 'call-main-add-foreign-' + project })
    refusal(refused, C.projectNotOwned)
    assertUnchanged(w, before, 'main add foreign ' + project)
    assert.equal(w.taskCalls.reserve.length, reserveBefore, 'no reservation on foreign add')
  }

  // update/append own Default task succeed and keep the task in Default.
  const updated = await w.callMain(T.update, { id: tid(1), title: 'fbtest default retitled', note: 'fbtest updated note' }, { callId: 'call-main-update-own' })
  assert.equal(updated?.ok, true, 'main update Default: ' + json(updated))
  assert.equal(w.doc().tasks.find((task) => task.id === tid(1)).project_id, TB2A.defaultProjectId)
  const appended = await w.callMain(T.append, { id: tid(1), text: 'fbtest default addition' }, { callId: 'call-main-append-own' })
  assert.equal(appended?.ok, true, 'main append Default: ' + json(appended))
  assert.equal(w.doc().tasks.find((task) => task.id === tid(1)).additions.length, 1)

  // attach/detach own Default task succeed.
  const attached = await w.callMain(T.attach, { taskId: tid(1), sessionId: worker, target: target.targetId }, { callId: 'call-main-attach-own' })
  assert.equal(attached?.ok, true, 'main attach Default: ' + json(attached))
  const detached = await w.callMain(T.detach, { taskId: tid(1), bindingId: attached.bindingId }, { callId: 'call-main-detach-own' })
  assert.equal(detached?.ok, true, 'main detach Default: ' + json(detached))

  // step revise is available on a Default task.
  const withProcedure = await w.callMain(T.add, { tasks: [{ title: 'fbtest default procedure task', ...TASK_BRIEF, status: S.inProgress, procedure: { name: 'fbtest inline', stages: [{ steps: [{ name: 'A' }] }, { steps: [{ name: 'B' }] }] } }] }, { callId: 'call-main-add-procedure', turn: 1, ownerWords })
  assert.equal(withProcedure?.ok, true, json(withProcedure))
  const procTaskId = withProcedure.created[0].id
  const revised = await w.callMain(T.step, { taskId: procTaskId, action: 'revise', expectedVersion: 1, stages: [{ steps: [{ name: 'C' }] }] }, { callId: 'call-main-step-revise-own' })
  assert.equal(revised?.ok, true, 'main step revise Default: ' + json(revised))
  assert.deepEqual(w.doc().tasks.find((task) => task.id === procTaskId).procedure.stages.at(-1).steps.map((step) => step.name), ['C'])

  // Foreign and missing tasks are refused task-not-in-project before side effects for every own-Project entry.
  const missing = tid(999)
  const cases = [
    ['update foreign', T.update, { id: tid(2), title: 'fbtest hijacked' }],
    ['update missing', T.update, { id: missing, title: 'fbtest missing' }],
    ['append foreign', T.append, { id: tid(2), text: 'fbtest hijack add' }],
    ['append missing', T.append, { id: missing, text: 'fbtest missing add' }],
    ['attach foreign', T.attach, { taskId: tid(2), sessionId: worker, target: target.targetId }],
    ['attach missing', T.attach, { taskId: missing, sessionId: worker, target: target.targetId }],
    ['detach foreign', T.detach, { taskId: tid(2), bindingId: attached.bindingId }],
    ['detach missing', T.detach, { taskId: missing, bindingId: attached.bindingId }],
    ['step foreign', T.step, { taskId: tid(2), action: 'revise', expectedVersion: 1, stages: [{ steps: [{ name: 'X' }] }] }],
    ['step missing', T.step, { taskId: missing, action: 'revise', expectedVersion: 1, stages: [{ steps: [{ name: 'X' }] }] }],
  ]
  for (const [label, name, args] of cases) {
    const before = snapshot(w)
    const bridgeBefore = w.bridgeCalls.length
    const out = await w.callMain(name, args, { callId: 'call-main-refuse-' + label })
    refusal(out, C.taskNotInProject)
    assertUnchanged(w, before, label)
    assert.equal(w.bridgeCalls.length, bridgeBefore, label + ': no connector/session call')
  }
  assert.equal(w.doc().tasks.find((task) => task.id === tid(2)).title, 'fbtest foreign task')
})

test('TB2A-MAIN-PROCEDURE-EP: main procedure list returns Default-scoped + global procedures; create/update/delete modify only Default-scoped procedures and refuse global/other Projects project-not-owned', async (t) => {
  const otherId = pid(1)
  const procedures = [
    procedureRecord({ id: 'pr_global_01', projectId: null, name: 'fbtest global proc' }),
    procedureRecord({ id: 'pr_default_01', projectId: TB2A.defaultProjectId, name: 'fbtest default proc' }),
    procedureRecord({ id: 'pr_other_01', projectId: otherId, name: 'fbtest other proc' }),
  ]
  const w = await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: otherId, name: 'fbtest other project' })], procedures }) })
  const listed = await w.callMain(T.procedure, { action: 'list' }, { callId: 'call-main-proc-list' })
  assert.equal(listed?.ok, true, 'main list procedures: ' + json(listed))
  assert.deepEqual(listed.procedures.map((item) => item.id).sort(), ['pr_default_01', 'pr_global_01'].sort())
  const listedDefault = await w.callMain(T.procedure, { action: 'list', project: TB2A.defaultProjectId }, { callId: 'call-main-proc-list-default' })
  assert.equal(listedDefault?.ok, true, json(listedDefault))
  assert.deepEqual(listedDefault.procedures.map((item) => item.id).sort(), ['pr_default_01', 'pr_global_01'].sort())

  // create: omitted pins Default; explicit global/other refused.
  const created = await w.callMain(T.procedure, { action: 'create', name: 'fbtest main created proc', stages: [{ steps: [{ name: 'A' }] }] }, { callId: 'call-main-proc-create' })
  assert.equal(created?.ok, true, 'main create Default procedure: ' + json(created))
  const storedCreated = w.doc().procedures.find((item) => item.name === 'fbtest main created proc')
  assert.equal(storedCreated.project_id, TB2A.defaultProjectId, 'main procedure create pins Default')
  for (const [label, project_id] of [['other', otherId], ['global', null]]) {
    const before = snapshot(w)
    const out = await w.callMain(T.procedure, { action: 'create', project_id, name: 'fbtest refused ' + label, stages: [{ steps: [{ name: 'A' }] }] }, { callId: 'call-main-proc-create-' + label })
    refusal(out, C.projectNotOwned)
    assertUnchanged(w, before, 'main create procedure in ' + label)
  }

  // update/delete: Default own allowed; global/other refused.
  for (const [label, id] of [['global', 'pr_global_01'], ['other', 'pr_other_01']]) {
    const before = snapshot(w)
    refusal(await w.callMain(T.procedure, { action: 'update', id, expectedVersion: 1, name: 'fbtest renaming ' + label }, { callId: 'call-main-proc-update-' + label }), C.projectNotOwned)
    refusal(await w.callMain(T.procedure, { action: 'delete', id }, { callId: 'call-main-proc-delete-' + label }), C.projectNotOwned)
    assertUnchanged(w, before, 'main modify procedure in ' + label)
  }
  const updated = await w.callMain(T.procedure, { action: 'update', id: 'pr_default_01', expectedVersion: 1, name: 'fbtest default proc renamed' }, { callId: 'call-main-proc-update-default' })
  assert.equal(updated?.ok, true, 'main update Default procedure: ' + json(updated))
  assert.equal(w.doc().procedures.find((item) => item.id === 'pr_default_01').name, 'fbtest default proc renamed')
  const deleted = await w.callMain(T.procedure, { action: 'delete', id: 'pr_default_01' }, { callId: 'call-main-proc-delete-default' })
  assert.equal(deleted?.ok, true, 'main delete Default procedure: ' + json(deleted))
  assert.equal(w.doc().procedures.some((item) => item.id === 'pr_default_01'), false)
  assert.ok(w.doc().procedures.some((item) => item.id === 'pr_global_01') && w.doc().procedures.some((item) => item.id === 'pr_other_01'), 'global/other procedures untouched')
})

test('TB2A-MAIN-GUIDE: main guide explains the coordinator/root role and new surface (create/start, Default-pinned own tools, project message; no list/rename/delete)', async (t) => {
  const w = await indexWorld(t)
  const main = await w.mainInfo()
  const guide = guideText(main)
  assert.ok(guide.length > 0, 'main guide section registered')
  assert.ok(guide.includes(T.projectMessage), 'guide names taskboard_project_message')
  assert.ok(guide.includes(T.project) && /create/i.test(guide) && /start/i.test(guide), 'guide names taskboard_project create/start')
  assert.ok(guide.toLowerCase().includes('default'), 'guide explains Default Project root/own scope')
  assert.ok(guide.includes(T.add) && guide.includes(T.update), 'guide names the own-Project Default tools')
  assert.equal(guide.includes('confirm_token'), false, 'guide no longer advertises delete confirmation tokens')
})

test('TB2A-MESSAGE-EP/BVA/DT: taskboard_project_message validates args (exact text), refuses Default/unknown/unavailable/archived before core, delegates deterministic messageId, keeps board unchanged, propagates core refusals and maps missing capability', async (t) => {
  const rootId = pid(1)
  const childId = pid(2)
  const legacyId = pid(3)
  const startingId = pid(4)
  const failedId = pid(5)
  const archivedId = pid(6)
  const projects = [
    projectRecord({ id: rootId, name: 'fbtest Root' }),
    projectRecord({ id: childId, name: 'fbtest Child', parent: rootId }),
    projectRecord({ id: legacyId, name: 'fbtest Legacy', status: 'legacy' }),
    projectRecord({ id: startingId, name: 'fbtest Starting', status: TB2A.session.status.starting }),
    projectRecord({ id: failedId, name: 'fbtest Failed', status: TB2A.session.status.startFailed }),
    projectRecord({ id: archivedId, name: 'fbtest Archived' }),
  ]
  const w = await indexWorld(t, { doc: makeDoc({ projects }) })
  // Startup recovery continued the seeded interrupted start with the fake core's default success (a failed start is left
  // alone; owner, 2026-12-22); set both the starting and start-failed fixture states before testing the message guard.
  w.seed((d) => {
    const starting = d.projects.find((p) => p.id === startingId)
    const failed = d.projects.find((p) => p.id === failedId)
    starting.projectSessionStatus = TB2A.session.status.starting
    starting.projectHandoff = { requestId: starting.projectHandoff.requestId, state: TB2A.session.handoff.reserved }
    failed.projectSessionStatus = TB2A.session.status.startFailed
    failed.projectHandoff = { requestId: failed.projectHandoff.requestId, state: TB2A.session.handoff.failed, lastError: 'fbtest-start-failure' }
  })
  const rootSession = w.doc().projects.find((p) => p.id === rootId).projectSessionId
  const childSession = w.doc().projects.find((p) => p.id === childId).projectSessionId

  // Invalid input: text must be a nonblank string (field text); project is required.
  for (const text of [undefined, '', '   ', '\t\n ', 42, null, {}]) {
    const before = snapshot(w)
    const args = { project: rootId, ...(text === undefined ? {} : { text }) }
    refusal(await w.callMain(T.projectMessage, args, { callId: 'call-msg-bad-text' }), C.invalidInput, 'text')
    assertUnchanged(w, before, 'invalid message text ' + json(text))
  }
  for (const project of [undefined, '', '   ', 42, null]) {
    const before = snapshot(w)
    const args = { ...(project === undefined ? {} : { project }), text: 'fbtest text' }
    refusal(await w.callMain(T.projectMessage, args, { callId: 'call-msg-bad-project' }), C.invalidInput, 'project')
    assertUnchanged(w, before, 'invalid message project ' + json(project))
  }
  assert.equal(w.projectCalls.message.length, 0, 'no core message call on invalid input')

  // Decision table of board refusals before delegation.
  const rows = [
    ['Default id', TB2A.defaultProjectId, C.defaultProject],
    ['Default path', TB2A.defaultProjectName, C.defaultProject],
    ['unknown id', pid(999), C.projectNotFound],
    ['unknown path', 'fbtest Nope/Nope', C.projectNotFound],
    ['legacy no session', legacyId, C.projectSessionUnavailable],
    ['starting', startingId, C.projectSessionUnavailable],
    ['start-failed', failedId, C.projectSessionUnavailable],
  ]
  for (const [label, project, code] of rows) {
    const before = snapshot(w)
    const messageBefore = w.projectCalls.message.length
    const out = await w.callMain(T.projectMessage, { project, text: 'fbtest refused text' }, { callId: 'call-msg-refuse-' + label })
    refusal(out, code)
    assertUnchanged(w, before, label)
    assert.equal(w.projectCalls.message.length, messageBefore, label + ': core message not called')
  }
  // An archived Project is not there for main (2026-12-25): project-not-found before delegation (by ID and by exact path).
  w.archiveProject(archivedId)
  for (const project of [archivedId, 'fbtest Archived']) {
    const before = snapshot(w)
    const messageBefore = w.projectCalls.message.length
    refusal(await w.callMain(T.projectMessage, { project, text: 'fbtest archived text' }, { callId: 'call-msg-archived' }), C.projectNotFound)
    assertUnchanged(w, before, 'archived Project')
    assert.equal(w.projectCalls.message.length, messageBefore, 'archived: core message not called')
  }

  // Success by ID: exact text kept, deterministic messageId from the host call id, board unchanged.
  const exactText = '  fbtest coordinator exact text  \nsecond line\t'
  const before = snapshot(w)
  const first = await w.callMain(T.projectMessage, { project: childId, text: exactText }, { callId: 'call-msg-1' })
  assert.deepEqual(first, { ok: true, project: { id: childId, project_path: 'fbtest Root/fbtest Child' }, sessionId: childSession, state: 'queued' })
  assertUnchanged(w, before, 'project message')
  assert.equal(w.writes().length, before.writes, 'project message commits no board change')
  assert.equal(w.projectCalls.message.length, 1)
  const req1 = w.projectCalls.message[0].request
  assert.equal(req1.projectId, childId)
  assert.equal(req1.text, exactText, 'exact text passed through untrimmed')
  assert.deepEqual(w.ownerInputCalls, [], 'coordinator message is never owner input/owner words extraction')
  assert.equal(typeof req1.messageId, 'string')
  assert.ok(req1.messageId.trim() !== '', 'messageId nonblank')

  // Success by exact path.
  const byPath = await w.callMain(T.projectMessage, { project: 'fbtest Root', text: 'fbtest root path text' }, { callId: 'call-msg-path' })
  assert.deepEqual(byPath, { ok: true, project: { id: rootId, project_path: 'fbtest Root' }, sessionId: rootSession, state: 'queued' })
  const reqPath = w.projectCalls.message.at(-1).request
  assert.deepEqual([reqPath.projectId, reqPath.text], [rootId, 'fbtest root path text'])

  // Deterministic idempotent messageId: same host call id repeats; another call id differs; rootCallId works when callId is absent.
  assert.equal((await w.callMain(T.projectMessage, { project: childId, text: 'fbtest deterministic' }, { callId: 'call-msg-det' }))?.ok, true)
  const detA = w.projectCalls.message.at(-1).request.messageId
  assert.equal((await w.callMain(T.projectMessage, { project: childId, text: 'fbtest deterministic' }, { callId: 'call-msg-det' }))?.ok, true)
  const detB = w.projectCalls.message.at(-1).request.messageId
  assert.equal(detA, detB, 'same host call id gives same messageId')
  assert.equal((await w.callMain(T.projectMessage, { project: childId, text: 'fbtest deterministic' }, { callId: 'call-msg-det-2' }))?.ok, true)
  const detC = w.projectCalls.message.at(-1).request.messageId
  assert.notEqual(detA, detC, 'different host call ids give different messageIds')
  assert.equal((await w.callMain(T.projectMessage, { project: childId, text: 'fbtest root id' }, { callId: null, rootCallId: 'root-msg-1' }))?.ok, true)
  const rootA = w.projectCalls.message.at(-1).request.messageId
  assert.equal((await w.callMain(T.projectMessage, { project: childId, text: 'fbtest root id' }, { callId: null, rootCallId: 'root-msg-1' }))?.ok, true)
  const rootB = w.projectCalls.message.at(-1).request.messageId
  assert.equal(rootA, rootB, 'same rootCallId gives same messageId')
  assert.ok(typeof rootA === 'string' && rootA.trim() !== '')
  assert.notEqual(rootA, detA, 'rootCallId message id differs from a call id')

  // Core typed refusals propagate; legacy uppercase aliases canonicalize to lowercase.
  const messageCallsBefore = w.projectCalls.message.length
  w.planMessage(() => ({ ok: false, code: 'project-archived' }))
  refusal(await w.callMain(T.projectMessage, { project: childId, text: 'fbtest core refusal' }, { callId: 'call-msg-core-refuse' }), C.projectArchived)
  w.planMessage(() => ({ ok: false, code: 'PROJECT_NOT_FOUND' }))
  refusal(await w.callMain(T.projectMessage, { project: childId, text: 'fbtest core legacy refusal' }, { callId: 'call-msg-core-legacy' }), C.projectNotFound)
  w.planMessage(() => { throw Object.assign(new Error('fbtest core throw'), { code: 'project-session-unavailable' }) })
  refusal(await w.callMain(T.projectMessage, { project: childId, text: 'fbtest core throw' }, { callId: 'call-msg-core-throw' }), C.projectSessionUnavailable)
  assert.equal(w.projectCalls.message.length, messageCallsBefore + 3, 'core called once per delegated attempt')
  w.planMessage(null)

  // Missing core capability: project-session-unavailable, no board mutation.
  const capability = w.instance.projectSessions
  try {
    w.instance.projectSessions = undefined
    const missingBefore = snapshot(w)
    refusal(await w.callMain(T.projectMessage, { project: childId, text: 'fbtest no capability' }, { callId: 'call-msg-no-cap' }), C.projectSessionUnavailable)
    assertUnchanged(w, missingBefore, 'missing core capability')
  } finally { w.instance.projectSessions = capability }
})

// Final review of 1.4.0, Medium 5: a model server may give every call the same id, and DSH passes it on. The model's next call
// is a new request; the same logged call run again is not (state transitions of one id: called -> run again -> asked again).
const REPEATED = 'call_0'
test('TB2A-REPEATED-CALL-ID: under one repeated call id, Project messages (even with the same text), Project creates and two Projects\' own adds are each a request of their own; the same logged call run again changes nothing', async (t) => {
  const w = await indexWorld(t, { doc: makeDoc({ projects: [1, 2].map((n) => projectRecord({ id: pid(n), name: 'fbtest repeated ' + n })) }) })
  const call = (askedAgain) => ({ callId: REPEATED, turn: 1, askedAgain })

  const message = (askedAgain) => w.callMain(T.projectMessage, { project: pid(1), text: 'fbtest same words' }, call(askedAgain))
  for (const askedAgain of [true, false, true]) assert.equal((await message(askedAgain))?.ok, true)
  const [first, again, next] = w.projectCalls.message.map(({ request }) => request.messageId)
  assert.equal(again, first, 'the same logged call keeps its message id')
  assert.notEqual(next, first, 'the next call is another message')

  const create = (name, askedAgain) => w.callMain(T.project, { action: 'create', name, ...BRIEF }, call(askedAgain))
  const one = await create('fbtest repeated one', true)
  const oneAgain = await create('fbtest repeated one', false)
  const two = await create('fbtest repeated two', true)
  assert.deepEqual([one.ok, oneAgain.ok, two.ok], [true, true, true], json([one, oneAgain, two]))
  assert.equal(oneAgain.project.id, one.project.id, 'the same logged call answers its Project')
  assert.deepEqual([two.project.name, two.project.id === one.project.id], ['fbtest repeated two', false])

  // The first call of each Project session: the same id at the same place of two logs.
  for (const n of [1, 2]) {
    const title = 'fbtest repeated add ' + n
    const added = await w.callProject(await w.projectInfo(pid(n)), T.add, { tasks: [{ title, ...TASK_BRIEF, status: S.inProgress }] }, call(true))
    assert.equal(added?.ok, true, json(added))
    assert.deepEqual(added.created.map((card) => [card.title, card.project_id]), [[title, pid(n)]])
  }
})
