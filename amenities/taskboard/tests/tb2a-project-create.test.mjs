// PROJECT_WORK, Project creation by a Project session (owner, 2026-12-21; requirements C, D, E-guide and F), written by
// the test subagent from the requirement only. A Project session's taskboard_project supports action "create" only
// {name, parent_project_id, icon?, goal, criteria, background}: parent_project_id is required and must be the caller's
// own Project or p_default (missing/null -> invalid-input field parent_project_id; any other existing or unknown parent
// -> project-not-owned field parent_project_id); an incomplete brief -> invalid-input naming the field; any other action
// -> project-not-allowed; an undeclared argument -> invalid-input naming it; another agent's call -> the role's caller
// refusal. Every refusal writes nothing (no Project, no reserved session id, no core reserve/ensure). Success follows
// main's create: one Project with a reserved session id (session-fishball-project-…), one stored brief with the host
// owner words, core projectSessions.reserve/ensure; replaying the same host call id returns the same Project and creates
// nothing more. Then the creator may move its own direct task into the child (D) but still nobody else's. Main's
// taskboard_project is unchanged; taskboard_write_watch_hook stays refusal-only; the Project guide no longer calls
// taskboard_project refusal-only.
// Level: the real board row over tb2a/world.mjs's fake core and host. Techniques: decision table (parent: own / Default /
// root ancestor / sibling / own child / unknown / missing / null), EP/BVA of the brief fields, state transitions (create ->
// replay; create -> move in -> the child's manager owns it), EP of callers and actions.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, guideText, indexWorld, json, makeDoc, pid, projectRecord, reservedId, taskRecord, tid } from './tb2a/world.mjs'

const C = TB2A.code
const T = TB2A.tool
const ROOT = pid(1)
const OWN = pid(2)
const SIB = pid(3)
const CHILD = pid(4)
const TASK = Object.freeze({ own: tid(1), own2: tid(2), child: tid(4), sib: tid(5), def: tid(6) })
const BRIEF = Object.freeze({ goal: 'fbtest PW goal', criteria: 'fbtest PW criteria', background: 'fbtest PW background' })
const OWNER_WORDS = Object.freeze([{ type: 'text', text: 'fbtest PW owner words for the child Project' }])
/** The declared create arguments (requirement C). */
const DECLARED = Object.freeze(['action', 'name', 'parent_project_id', 'icon', 'goal', 'criteria', 'background'])
const FIELD_PARENT = 'parent_project_id'

function fixtureDoc() {
  return makeDoc({
    projects: [
      projectRecord({ id: ROOT, name: 'fbtest PWC Root' }),
      projectRecord({ id: OWN, name: 'fbtest PWC Own', parent: ROOT }),
      projectRecord({ id: SIB, name: 'fbtest PWC Sibling', parent: ROOT }),
      projectRecord({ id: CHILD, name: 'fbtest PWC Child', parent: OWN }),
    ],
    tasks: [
      taskRecord({ id: TASK.own, projectId: OWN, taskSessionId: 'session-fishball-task-fbtest-pwc-own', generation: 3 }),
      taskRecord({ id: TASK.own2, projectId: OWN }),
      taskRecord({ id: TASK.child, projectId: CHILD }), taskRecord({ id: TASK.sib, projectId: SIB }),
      taskRecord({ id: TASK.def, projectId: TB2A.defaultProjectId }),
    ],
  })
}

const refusal = (out, code, field) => {
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  if (code !== undefined) assert.equal(out.code, code, 'code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, 'field: ' + json(out))
  return out
}
const snapshot = (w) => ({ doc: json(w.doc()), reserve: w.projectCalls.reserve.length, ensure: w.projectCalls.ensure.length })
/** A refusal wrote nothing: same board, no reserved session id, no core reserve or ensure. */
function nothingWritten(w, before, label) {
  assert.equal(json(w.doc()), before.doc, label + ': board changed')
  assert.equal(w.projectCalls.reserve.length, before.reserve, label + ': a session id was reserved')
  assert.equal(w.projectCalls.ensure.length, before.ensure, label + ': core ensure was called')
}
const createArgs = (more = {}) => ({ action: 'create', name: 'fbtest PWC new child', parent_project_id: OWN, ...BRIEF, ...more })
let calls = 0
const callId = (label) => 'call-pwc-' + label + '-' + ++calls

async function world(t) {
  const w = await indexWorld(t, { doc: fixtureDoc() })
  return { w, info: await w.projectInfo(OWN) }
}

test('TB2A-PROJ-CREATE-EP-01 declared: a Project session\'s taskboard_project declares exactly the create arguments; main\'s taskboard_project is unchanged', async (t) => {
  const { w, info } = await world(t)
  const tool = info.tools.get(T.project)
  assert.ok(tool, 'taskboard_project is a Project tool')
  assert.deepEqual(Object.keys(tool.parameters?.properties ?? {}).sort(), [...DECLARED].sort(), 'declared create arguments')
  const main = (await w.mainInfo()).tools.get(T.project)
  assert.ok(main, 'main keeps taskboard_project')
  assert.equal(Object.hasOwn(main.parameters?.properties ?? {}, 'confirm_token'), false, 'main\'s schema unchanged (no confirm_token)')
})

for (const [label, parent] of [['own Project', OWN], ['root p_default', TB2A.defaultProjectId]]) {
  test('TB2A-PROJ-CREATE-ST-01 create under ' + label + ': one Project with a reserved session id, one stored brief with the host owner words, core reserve and ensure once; replaying the host call id returns the same Project and creates nothing more', async (t) => {
    const { w, info } = await world(t)
    const id = callId('ok')
    const projects = w.doc().projects.length
    const out = await w.callProject(info, T.project, createArgs({ parent_project_id: parent, icon: 'rocket' }), { callId: id, turn: 7, ownerWords: OWNER_WORDS })
    assert.equal(out?.ok, true, 'create: ' + json(out))
    const created = w.doc().projects.filter((p) => p.name === 'fbtest PWC new child')
    assert.equal(created.length, 1, 'one Project record')
    const [stored] = created
    assert.equal(out.project?.id, stored.id, 'the answer names the stored Project')
    assert.equal(stored.parent_project_id === null ? TB2A.defaultProjectId : stored.parent_project_id, parent, 'hung under ' + label)
    assert.equal(stored.projectSessionId, reservedId(TB2A.projectSessionPrefix, id, 0), 'the reserved session id (prefix ' + TB2A.projectSessionPrefix + ')')
    assert.ok(stored.projectSessionId.startsWith(TB2A.projectSessionPrefix))
    assert.deepEqual([stored.brief.goal, stored.brief.criteria, stored.brief.background], [BRIEF.goal, BRIEF.criteria, BRIEF.background], 'one stored brief')
    assert.deepEqual(stored.brief.ownerWords, OWNER_WORDS, 'host owner words stored')
    // Startup recovery re-ensures the seeded Projects' queued handoffs; only this Project's calls are the create's.
    const ensuresOf = () => w.projectCalls.ensure.filter((c) => c.request.projectId === stored.id)
    assert.equal(w.projectCalls.reserve.length, 1, 'core reserve once')
    assert.equal(ensuresOf().length, 1, 'core ensure once')
    assert.equal(ensuresOf()[0].request.sessionId, stored.projectSessionId)
    assert.equal(w.doc().projects.length, projects + 1)
    const replay = await w.callProject(info, T.project, createArgs({ parent_project_id: parent, icon: 'rocket' }), { callId: id, turn: 7, ownerWords: OWNER_WORDS })
    assert.equal(replay?.ok, true, 'replay: ' + json(replay))
    assert.equal(replay.project?.id, stored.id, 'the same Project')
    assert.equal(w.doc().projects.length, projects + 1, 'no second Project')
    assert.equal(w.projectCalls.reserve.length, 1, 'no second reserved session')
    assert.ok(ensuresOf().every((c) => c.request.sessionId === stored.projectSessionId), 'every ensure names the one pair')
    assert.deepEqual(w.doc().projects.find((p) => p.id === stored.id).brief, stored.brief, 'the brief is not rewritten')
  })
}

test('TB2A-PROJ-CREATE-DT-01 parent: missing or null -> invalid-input (parent_project_id); root ancestor, sibling, own child, an unknown id -> project-not-owned (parent_project_id); nothing written', async (t) => {
  const { w, info } = await world(t)
  const rows = [
    ['missing', undefined, C.invalidInput], ['null', null, C.invalidInput],
    ['root ancestor', ROOT, C.projectNotOwned], ['sibling', SIB, C.projectNotOwned], ['own child', CHILD, C.projectNotOwned],
    ['unknown', pid(997), C.projectNotOwned],
  ]
  for (const [label, parent, code] of rows) {
    const before = snapshot(w)
    const args = createArgs({ parent_project_id: parent })
    if (parent === undefined) delete args.parent_project_id
    refusal(await w.callProject(info, T.project, args, { callId: callId('parent-' + label), turn: 1, ownerWords: OWNER_WORDS }), code, FIELD_PARENT)
    nothingWritten(w, before, 'parent ' + label)
  }
})

test('TB2A-PROJ-CREATE-EP-02 brief: a missing, empty, whitespace or non-string goal, criteria or background is invalid-input naming that field; nothing written', async (t) => {
  const { w, info } = await world(t)
  for (const field of ['goal', 'criteria', 'background']) {
    for (const [label, value] of [['missing', undefined], ['empty', ''], ['whitespace', ' \t\n'], ['number', 42]]) {
      const before = snapshot(w)
      const args = createArgs({ [field]: value })
      if (value === undefined) delete args[field]
      refusal(await w.callProject(info, T.project, args, { callId: callId(field + '-' + label) }), C.invalidInput, field)
      nothingWritten(w, before, field + ' ' + label)
    }
  }
})

test('TB2A-PROJ-CREATE-EP-03 actions and arguments: start, rename, list and delete are project-not-allowed; an undeclared argument is invalid-input naming it; nothing written', async (t) => {
  const { w, info } = await world(t)
  for (const args of [{ action: 'start', id: CHILD }, { action: 'rename', id: CHILD, name: 'fbtest renamed' }, { action: 'list' }, { action: 'delete', id: CHILD }, { ...createArgs(), action: 'delete' }]) {
    const before = snapshot(w)
    refusal(await w.callProject(info, T.project, args, { callId: callId('action-' + args.action) }), C.projectNotAllowed)
    nothingWritten(w, before, 'action ' + args.action)
  }
  for (const extra of ['fbtest_extra', 'confirm_token', 'project_id']) {
    const before = snapshot(w)
    refusal(await w.callProject(info, T.project, createArgs({ [extra]: 'x' }), { callId: callId('extra-' + extra) }), C.invalidInput, extra)
    nothingWritten(w, before, 'undeclared ' + extra)
  }
})

test('TB2A-PROJ-CREATE-EP-04 caller: the Project\'s create run by another agent (main\'s, another Project\'s) is refused and writes nothing', async (t) => {
  const { w, info } = await world(t)
  const sib = await w.projectInfo(SIB)
  for (const [label, agent] of [['main', w.mainAgent], ['sibling Project', sib.agent], ['stranger', { id: 'fbtest-stranger', session: { id: 'fbtest-stranger', inheritedEventCount: 0, snapshotEvents: () => [], readEvents: async () => [] } }]]) {
    const before = snapshot(w)
    const out = await w.callProject(info, T.project, createArgs(), { agent, callId: callId('caller-' + label) })
    assert.equal(out?.ok, false, label + ': ' + json(out))
    assert.equal(out.__missing, undefined)
    nothingWritten(w, before, label)
  }
})

test('TB2A-PROJ-CREATE-ST-02 nested: the new child\'s own session can create a grandchild under itself, not under its parent; write_watch_hook stays project-not-allowed; main still creates under any Project or none', async (t) => {
  const { w, info } = await world(t)
  const made = await w.callProject(info, T.project, createArgs(), { callId: callId('nested-child') })
  assert.equal(made?.ok, true, json(made))
  const childId = made.project.id
  const child = await w.projectInfo(childId)
  const grand = await w.callProject(child, T.project, createArgs({ name: 'fbtest PWC grandchild', parent_project_id: childId }), { callId: callId('nested-grand') })
  assert.equal(grand?.ok, true, 'a nested Project creates under itself: ' + json(grand))
  assert.equal(w.doc().projects.find((p) => p.id === grand.project.id).parent_project_id, childId)
  const before = snapshot(w)
  refusal(await w.callProject(child, T.project, createArgs({ name: 'fbtest PWC up', parent_project_id: OWN }), { callId: callId('nested-up') }), C.projectNotOwned, FIELD_PARENT)
  nothingWritten(w, before, 'create under the parent')
  if (child.tools.has(T.writeWatchHook)) refusal(await w.callProject(child, T.writeWatchHook, { instruction: 'fbtest' }, { callId: callId('hook') }), C.projectNotAllowed)
  for (const [label, extra] of [['under a sibling', { parent_project_id: SIB }], ['no parent', {}]]) {
    const args = { action: 'create', name: 'fbtest PWC main ' + label, ...BRIEF, ...extra }
    const out = await w.callMain(T.project, args, { callId: callId('main-' + label) })
    assert.equal(out?.ok, true, 'main creates ' + label + ': ' + json(out))
  }
})

test('TB2A-PROJ-CREATE-ST-03 move in (D): after creating a child, the creator moves its own direct task there (session binding, brief and generation unchanged; the destination manager notified); the child\'s manager then owns it; Default\'s and another Project\'s tasks stay out of reach', async (t) => {
  const { w, info } = await world(t)
  const made = await w.callProject(info, T.project, createArgs(), { callId: callId('move-child') })
  assert.equal(made?.ok, true, json(made))
  const childId = made.project.id
  const before = w.doc().tasks.find((x) => x.id === TASK.own)
  const factsBefore = w.queueCalls.enqueueForProject.length
  const moved = await w.callProject(info, T.update, { id: TASK.own, project_id: childId }, { callId: callId('move') })
  assert.equal(moved?.ok, true, 'move into the new child: ' + json(moved))
  const after = w.doc().tasks.find((x) => x.id === TASK.own)
  assert.equal(after.project_id, childId)
  for (const key of ['taskSessionId', 'generation', 'goal', 'criteria', 'background', 'ownerWords', 'title']) assert.deepEqual(after[key], before[key], key + ' unchanged by the move')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(w.queueCalls.enqueueForProject.slice(factsBefore).some((c) => c.projectId === childId), 'the destination manager is notified: ' + json(w.queueCalls.enqueueForProject.slice(factsBefore)))
  refusal(await w.callProject(info, T.update, { id: TASK.own, title: 'fbtest PWC old manager' }, { callId: callId('old') }), C.taskNotInProject)
  const child = await w.projectInfo(childId)
  assert.equal((await w.callProject(child, T.update, { id: TASK.own, title: 'fbtest PWC new manager' }, { callId: callId('new') }))?.ok, true, 'the child manager writes it')
  for (const id of [TASK.def, TASK.sib, TASK.child]) {
    const snap = json(w.doc())
    refusal(await w.callProject(info, T.update, { id, project_id: childId }, { callId: callId('foreign-' + id) }), C.taskNotInProject)
    assert.equal(json(w.doc()), snap, id + ': nothing moved')
  }
})

test('TB2A-PROJ-CREATE-GUIDE (E): the Project guide says taskboard_project only creates a child Project and no longer calls it refusal-only; taskboard_write_watch_hook stays refusal-only', async (t) => {
  const { info } = await world(t)
  const guide = guideText(info)
  const lines = guide.split('\n').filter((line) => /taskboard_project\b/.test(line))
  assert.ok(lines.length > 0, 'the guide names taskboard_project')
  for (const line of lines) {
    const clause = line.slice(line.search(/taskboard_project\b/)).split(/taskboard_write_watch_hook|;|\.\s/)[0]
    assert.doesNotMatch(clause, /refusal-only/i, 'taskboard_project is not refusal-only: ' + line)
  }
  assert.ok(lines.some((line) => /creat[^.]*child Project/i.test(line)), 'it creates a child Project: ' + lines.join('\n'))
  const hook = guide.split('\n').find((line) => line.includes('taskboard_write_watch_hook'))
  assert.ok(hook, 'the guide names taskboard_write_watch_hook')
  assert.match(hook.slice(hook.indexOf('taskboard_write_watch_hook')), /refusal-only[^.]*project-not-allowed|project-not-allowed/i)
  assert.doesNotMatch(guide, /session-control/i, 'no blanket denial of session-control tools')
})