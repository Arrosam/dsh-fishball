// CANCEL-IMPL: automatic task sessions are on by default (the owner, 2026-12-22); a stored taskSessions false keeps
// them off, and with it all of the old off behaviour. Written from the owner-approved requirements and the contract §2 "Automatic task sessions":
// an add while off commits cards only with a per-card disabled handoff, no reserve/ensure/create, no journal, no brief
// and no tasks folder; recovery is a no-op; prompts and tool copy tell the truth; Project sessions (PS1) stay intact;
// opt-in keeps the old split behavior, wording and recovery. Black box: real row/store/service and fake core boundaries.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { rowModule } from 'fishball-test-helpers/bind'
import { until } from 'fishball-test-helpers/wait'
import { TB2A, guideText, indexWorld, json, makeDoc, pid, projectRecord } from './tb2a/world.mjs'
import { FIXTURE, KIND, STATUS, TOOL } from './system/constants.mjs'
import { row } from './system/cases.mjs'
import { sharedWorld } from './system/world.mjs'
import { WORK_BRIEF } from './work-brief.mjs'
import { BRIEF, archiveRoute, createBody, entryOf, storedProject } from './ps1/system-helpers.mjs'

const T = TB2A.tool
const S = TB2A.status
const PS = TB2A.session.status
const OWN = pid(2)
const DISABLED = Object.freeze({ ok: false, code: 'task-sessions-disabled' })
const rowModuleUnderTest = await rowModule(path.join(import.meta.dirname, '..', 'index.js'))
const validTask = (title, extra = {}) => ({ ...WORK_BRIEF, title, status: S.inProgress, ...extra })

const configValueOf = (raw) => {
  const parsed = rowModuleUnderTest.Config(raw)
  const value = parsed.taskSessions
  return typeof value?.get === 'function' ? value.get() : value
}

test('CANCEL-CFG-1 (updated, 2026-12-22) row Config has a volatile boolean taskSessions field defaulting to true; unset and malformed values read true, a stored false reads false, true reads true', () => {
  const field = rowModuleUnderTest.Config.dict?.taskSessions
  assert.ok(field, 'taskSessions is a Config field')
  assert.equal(field.type, 'boolean', 'typed boolean')
  assert.equal(field.meta?.default, true, 'default true')
  assert.equal(field.meta?.volatile, true, 'volatile row setting')
  assert.equal(configValueOf({}), true, 'unset')
  assert.equal(configValueOf({ taskSessions: false }), false, 'explicit false')
  assert.equal(configValueOf({ taskSessions: true }), true, 'explicit true')
  for (const bad of ['yes', 1, 0, {}, null, []]) assert.equal(configValueOf({ taskSessions: bad }), true, 'malformed ' + json(bad) + ' reads as unset')
})

test('CANCEL-OFF-ADD setting-off taskboard_add via main and a Project session creates cards only: per-card disabled handoff, no taskSessionId, no reserve/ensure/create, no journal, no brief', async (t) => {
  const w = await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OWN, name: 'fbtest off own project' })] }), config: { taskSessions: false } })
  const mainAdd = await w.callMain(T.add, { tasks: [validTask('off main work')] }, { callId: 'call-off-main' })
  assert.equal(mainAdd?.ok, true, 'main add succeeds: ' + json(mainAdd))
  assert.equal(mainAdd.created.length, 1, 'the card is created')
  for (const entry of mainAdd.created) {
    assert.deepEqual(entry.handoff, DISABLED, 'explicit disabled handoff per created card: ' + json(entry))
    assert.equal(Object.hasOwn(entry, 'taskSessionId'), false, 'no taskSessionId on the result card')
  }
  const projectInfo = await w.projectInfo(OWN)
  const projectAdd = await w.callProject(projectInfo, T.add, { tasks: [validTask('off project work')] }, { callId: 'call-off-project' })
  assert.equal(projectAdd?.ok, true, 'own-Project add succeeds: ' + json(projectAdd))
  assert.equal(projectAdd.created.length, 1)
  assert.deepEqual(projectAdd.created[0].handoff, DISABLED, 'own-Project disabled handoff')
  assert.equal(Object.hasOwn(projectAdd.created[0], 'taskSessionId'), false, 'own-Project result card has no taskSessionId')
  const doc = w.doc()
  const tasks = doc.tasks.filter((task) => [mainAdd.created[0].id, projectAdd.created[0].id].includes(task.id))
  assert.equal(tasks.length, 2, 'all cards committed: ' + json(doc.tasks.map((task) => task.id)))
  for (const task of tasks) assert.equal(task.taskSessionId ?? null, null, 'stored card ' + task.id + ' has no taskSessionId binding')
  assert.equal(doc.tasks.find((task) => task.id === projectAdd.created[0].id).project_id, OWN, 'own-Project card belongs to the Project')
  assert.ok(doc.handoffs === undefined || doc.handoffs.length === 0, 'no handoff journal: ' + json(doc.handoffs))
  assert.deepEqual([w.taskCalls.reserve.length, w.taskCalls.ensure.length, w.taskCalls.create.length], [0, 0, 0], 'no taskSessions.reserve/ensure/create calls: ' + json({ reserve: w.taskCalls.reserve, ensure: w.taskCalls.ensure, create: w.taskCalls.create }))
  assert.equal(/fb_brief_/.test(json(doc) + json(w.taskCalls)), false, 'no fb_brief message/brief was sent')
})

test('CANCEL-OFF-PROMPTS setting-off main guide, Project guide and own-Project tool copy say (PS1-WORKER, 2026-12-22) that a new task has no task session until its manager starts one, promise no automatic task session and call it no failed handoff', async (t) => {
  const w = await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OWN, name: 'fbtest off prompts' })] }), config: { taskSessions: false } })
  const main = await w.mainInfo()
  const mainGuide = guideText(main)
  const startsOnDemand = (text, where) => {
    assert.match(text, /taskSessions setting, now off/i, where + ' says the automatic start is off')
    assert.match(text, /board card with no task session yet/i, where + ' says a new task is a board card with no task session yet')
    assert.match(text, /taskboard_task \{action: "start", taskId\}/, where + ' names the start on demand')
  }
  startsOnDemand(mainGuide, 'main guide')
  for (const falsePromise of [/Every task gets its own Fishball task session/i, /every task it gets its own task session/i, /let its own task session start/i]) {
    assert.doesNotMatch(mainGuide, falsePromise, 'main guide must not falsely promise automatic task sessions: ' + falsePromise)
  }
  assert.doesNotMatch(mainGuide, /failed handoff/i, 'main guide calls the disabled mode no failed handoff')
  assert.match(mainGuide, /taskSessions/i, 'main guide names the taskSessions opt-in setting')
  assert.match(mainGuide, /already (?:has a )?bound (?:task )?Session|already bound task|already has a task session/i, 'main guide states the already-bound task-session exception')
  const mainWatchLine = mainGuide.split('\n').find((line) => /watching task/i.test(line) && /taskboard_watch_own/.test(line) && /arm/i.test(line) && /already (?:has a )?bound|already bound/i.test(line))
  assert.ok(mainWatchLine, 'main guide has a watching-task arming sentence with the already-bound exception: ' + mainGuide)
  assert.match(mainWatchLine, /taskboard_watch_own/, 'main guide watching sentence names taskboard_watch_own')
  assert.match(mainWatchLine, /has no task session|cannot be armed|cannot arm/i, 'main guide watching sentence states default-off new watching tasks cannot be armed')
  assert.match(mainWatchLine, /already (?:has a )?bound[^\n]{0,140}arm/i, 'main guide watching sentence keeps the already-bound task arming exception')
  for (const name of [T.add, T.append]) {
    const description = String(main.tools.get(name)?.description ?? '')
    assert.match(description, /board card without a task session; start one with taskboard_task|a task session receives them there at once, and one started later is briefed from the card/i, 'main ' + name + ' description describes the disabled mode truthfully: ' + description)
    assert.doesNotMatch(description, /Every task gets its own task session/i, 'main ' + name + ' description promises no automatic task session')
  }
  const project = await w.projectInfo(OWN)
  const projectGuide = guideText(project)
  startsOnDemand(projectGuide, 'Project guide')
  assert.match(projectGuide, /watching task gets no task session/i, 'Project guide says a watching task gets no task session')
  for (const falsePromise of [/Every task gets its own Fishball task session briefed/i, /like every task it gets its own task session/i]) {
    assert.doesNotMatch(projectGuide, falsePromise, 'Project guide must not falsely promise automatic task sessions: ' + falsePromise)
  }
  assert.doesNotMatch(projectGuide, /failed handoff/i, 'Project guide calls the disabled mode no failed handoff')
  assert.match(projectGuide, /taskSessions/i, 'Project guide names the taskSessions opt-in setting')
  assert.match(projectGuide, /a task with a task session receives its own follow-ups[^\n]{0,80} there/i, 'Project guide states a task with a task session keeps its own events')
  const projectWatchLine = projectGuide.split('\n').find((line) => /Watching tasks/i.test(line))
  assert.ok(projectWatchLine, 'Project guide has a Watching tasks sentence: ' + projectGuide)
  assert.match(projectWatchLine, /taskboard_watch_own/, 'Project guide watching sentence names taskboard_watch_own')
  assert.match(projectWatchLine, /already has a bound (?:task )?Session/i, 'Project guide watching sentence states the already-bound task exception')
  assert.match(projectWatchLine, /can still arm its watch|can still be armed/i, 'Project guide watching sentence says an already-bound task can still be armed by its Session')
  const addDesc = String(project.tools.get(T.add)?.description ?? '')
  assert.match(addDesc, /board card without a task session; start one with taskboard_task/i, 'Project add description names the start on demand')
  assert.doesNotMatch(addDesc, /Every task gets its own task session briefed/i, 'Project add description promises no automatic task session')
  const appendDesc = String(project.tools.get(T.append)?.description ?? '')
  assert.match(appendDesc, /one started later is briefed from the card/i, 'Project append description says what a later task session gets')
  const watchDesc = String(project.tools.get(T.writeWatchHook)?.description ?? '')
  assert.match(watchDesc, /project-not-allowed|not available|does not write watch hooks/i, 'Project write-watch-hook entry is refusal-only copy')
  assert.match(watchDesc, /already has a bound task session|already bound/i, 'Project watch copy states the already-bound task-session exception')
  assert.match(watchDesc, /taskboard_watch_own|arms its own watch/i, 'Project watch copy names the bound task Session arming its own watch')
})

test('CANCEL-OPTIN old split behavior returns on taskSessions true: add reserves/ensures, journals the handoff, binds the card and answers ok with taskSessionId; prompts describe task sessions', async (t) => {
  const w = await indexWorld(t, { doc: makeDoc({ projects: [projectRecord({ id: OWN, name: 'fbtest opt in' })] }), config: { taskSessions: true } })
  const out = await w.callMain(T.add, { tasks: [validTask('opt in task')] }, { callId: 'call-opt-in' })
  assert.equal(out?.ok, true, 'opt-in add succeeds: ' + json(out))
  const entry = out.created[0]
  assert.equal(entry.handoff?.ok, true, 'handoff ok: ' + json(entry.handoff))
  assert.equal(typeof entry.handoff.taskSessionId, 'string', 'handoff names the task session')
  assert.equal(entry.taskSessionId ?? null, null, 'created result card carries no separate top-level taskSessionId')
  assert.deepEqual([w.taskCalls.reserve.length, w.taskCalls.ensure.length, w.taskCalls.create.length], [1, 1, 0], 'reserve + ensure, not create')
  const ensureCall = w.taskCalls.ensure[0].request
  assert.deepEqual([ensureCall.taskId, ensureCall.sessionId], [entry.id, entry.handoff.taskSessionId], 'ensure called for the reserved card/session')
  assert.equal(w.taskCalls.reserve[0].request.requestId, 'call-opt-in', 'reservation keyed by the host call id')
  const doc = w.doc()
  assert.equal(doc.handoffs.length, 1, 'one handoff journal record')
  assert.equal(doc.handoffs[0].requestId, 'call-opt-in')
  assert.equal(doc.handoffs[0].items[0].sessionId, entry.handoff.taskSessionId, 'journal names the reserved session')
  assert.equal(doc.tasks.find((task) => task.id === entry.id).taskSessionId, entry.handoff.taskSessionId, 'stored card bound to its task session')
  assert.equal(JSON.stringify(out).includes('task-sessions-disabled'), false, 'the disabled handoff code is not used on opt-in')
  const main = await w.mainInfo()
  const mainGuideOptin = guideText(main)
  assert.match(mainGuideOptin, /Every task gets its own Fishball task session/i, 'opt-in main guide describes automatic task sessions')
  assert.match(mainGuideOptin, /taskboard_watch_own/, 'opt-in main guide names the task Session watch arming operation')
  const project = await w.projectInfo(OWN)
  const projectGuideOptin = guideText(project)
  assert.match(projectGuideOptin, /Every task gets its own Fishball task session briefed/i, 'opt-in Project guide describes automatic task sessions')
  assert.match(projectGuideOptin, /arms its watch only through its own task session|its own task session[^\n]{0,80}arm/i, 'opt-in Project guide says a watching task arms through its own task session')
  assert.match(String(main.tools.get(T.add)?.description ?? ''), /(?:Every|Each new) task gets its own task session briefed/i, 'opt-in main add copy describes task sessions')
  assert.match(String(project.tools.get(T.add)?.description ?? ''), /(?:Every|Each new) task gets its own task session briefed/i, 'opt-in Project add copy describes task sessions')
  assert.equal(/taskSessions setting, now off/i.test(mainGuideOptin + projectGuideOptin), false, 'opt-in prompts do not describe the off mode')
})

test('CANCEL-OFF-RECOVERY setting-off recoverHandoffs is a no-op even for an incomplete journal left by an earlier enabled run: no core ensure calls, journal unchanged', async (t) => {
  const enabled = await indexWorld(t, { config: { taskSessions: true } })
  enabled.planTaskEnsure(() => ({ reject: 'fbtest-off-recovery-incomplete' }))
  const added = await enabled.callMain(T.add, { tasks: [validTask('incomplete earlier run')] }, { callId: 'call-earlier-enabled' })
  assert.equal(added?.ok, true, 'precondition: enabled add committed cards: ' + json(added))
  assert.deepEqual(added.created[0].handoff, { ok: false, code: 'fbtest-off-recovery-incomplete' }, 'precondition: handoff failed leaving the journal incomplete')
  const earlier = enabled.doc()
  assert.equal(earlier.handoffs.length, 1, 'precondition: one handoff journal record')
  assert.equal(earlier.handoffs[0].items[0].state, 'reserved', 'precondition: incomplete journal item')
  assert.equal(earlier.tasks[0].taskSessionId ?? null, null, 'precondition: card not bound')
  const saved = json(earlier)
  const w = await indexWorld(t, { doc: earlier, config: { taskSessions: false } })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.deepEqual([w.taskCalls.reserve.length, w.taskCalls.ensure.length, w.taskCalls.create.length], [0, 0, 0], 'default-off recovery makes no core task-session call: ' + json(w.taskCalls))
  assert.equal(json(w.doc()), saved, 'default-off recovery leaves the stored board and journal unchanged')
})

test('CANCEL-OPTIN-RECOVERY opt-in recovery retries the incomplete journal item through ensure with its original reserved session and binds the card', async (t) => {
  const enabled = await indexWorld(t, { config: { taskSessions: true } })
  // The first boot stopped before core answered: an interruption, not a recorded failure (which waits for its manager).
  enabled.core.instance.taskSessions.ensure = () => new Promise(() => {})
  enabled.callMain(T.add, { tasks: [validTask('incomplete opt in')] }, { callId: 'call-opt-earlier' })
  await until(() => enabled.doc().handoffs?.length === 1, 3_000, 10)
  const earlier = enabled.doc()
  const item = earlier.handoffs[0].items[0]
  assert.equal(item.state, 'reserved', 'precondition: incomplete journal item')
  const w = await indexWorld(t, { doc: earlier, config: { taskSessions: true } })
  await until(() => {
    const doc = w.doc()
    const task = doc.tasks.find((x) => x.id === item.taskId)
    return task?.taskSessionId === item.sessionId && doc.handoffs[0].items[0].state !== 'reserved'
  }, 3_000, 10)
  assert.equal(w.taskCalls.ensure.length, 1, 'one recovery ensure retry')
  const call = w.taskCalls.ensure[0].request
  assert.deepEqual([call.taskId, call.sessionId, call.requestId, call.position], [item.taskId, item.sessionId, earlier.handoffs[0].requestId, item.position], 'retry uses the original journal identity and reserved session')
  assert.deepEqual(call.brief, item.brief, 'retry uses the stored brief')
  const doc = w.doc()
  assert.equal(doc.tasks.find((task) => task.id === item.taskId).taskSessionId, item.sessionId, 'recovered card bound to the original reserved session')
  assert.equal(doc.handoffs.length, 1, 'same journal record, no second record')
  assert.notEqual(doc.handoffs[0].items[0].state, 'reserved', 'journal advanced by recovery')
})

test('CANCEL-PS1-OFF Project sessions stay intact with taskSessions off: create, start retry, stored brief and coordinator message work', async (t) => {
  const w = await indexWorld(t, { config: { taskSessions: false } })
  const brief = { goal: 'fbtest off project goal', criteria: 'fbtest off project criteria', background: 'fbtest off project background' }
  const created = await w.callMain(T.project, { action: 'create', name: 'fbtest off project', ...brief }, { callId: 'call-off-project-create' })
  assert.equal(created?.ok, true, 'create succeeds with task sessions off: ' + json(created))
  const project = created.project
  assert.ok(project.projectSessionId.startsWith(TB2A.projectSessionPrefix), 'Project session id reserved')
  assert.equal(project.projectSessionStatus, PS.active, 'Project session active')
  assert.deepEqual(created.handoff, { ok: true, sessionId: project.projectSessionId }, 'Project handoff succeeded')
  assert.deepEqual([w.projectCalls.reserve.length, w.projectCalls.ensure.length], [1, 1], 'projectSessions reserve/ensure called')
  assert.equal(w.taskCalls.reserve.length + w.taskCalls.ensure.length + w.taskCalls.create.length, 0, 'task session split not started')
  const stored = w.doc().projects.find((entry) => entry.id === project.id)
  assert.deepEqual([stored.brief.goal, stored.brief.criteria, stored.brief.background], [brief.goal, brief.criteria, brief.background], 'Project brief stored')
  const message = await w.callMain(T.projectMessage, { project: project.id, text: 'fbtest off coordinator message' }, { callId: 'call-off-project-message' })
  assert.equal(message?.ok, true, 'coordinator message succeeds: ' + json(message))
  assert.equal(message.sessionId, project.projectSessionId, 'message targets the Project session')
  assert.equal(w.projectCalls.message.length, 1, 'one projectSessions.message call')
  assert.equal(w.projectCalls.message[0].request.text, 'fbtest off coordinator message', 'exact coordinator text')
  w.planEnsure(() => ({ reject: 'fbtest-off-project-start' }))
  const failed = await w.callMain(T.project, { action: 'create', name: 'fbtest off project start failed', ...brief }, { callId: 'call-off-project-fail' })
  assert.equal(failed?.ok, true, 'failed ensure still commits the Project: ' + json(failed))
  assert.equal(failed.project.projectSessionStatus, PS.startFailed, 'Project starts failed')
  assert.deepEqual(failed.handoff, { ok: false, code: 'fbtest-off-project-start' }, 'Project handoff failure reported')
  const failedSession = failed.project.projectSessionId
  w.planEnsure(() => ({}))
  const started = await w.callMain(T.project, { action: 'start', id: failed.project.id }, { callId: 'call-off-project-start' })
  assert.equal(started?.ok, true, 'start retry succeeds: ' + json(started))
  assert.equal(started.project.projectSessionStatus, PS.active, 'Project active after start')
  assert.equal(started.project.projectSessionId, failedSession, 'same reserved Project session')
  assert.deepEqual(started.handoff, { ok: true, sessionId: failedSession }, 'start handoff ok')
})

const systemWorld = sharedWorld('tb-task-sessions-off', { taskSessions: false })

row(systemWorld, 'CANCEL-SYS-OFF-ADD', 'system setting-off add', 'in a real DSH booted with a stored taskSessions false, main and own-Project taskboard_add commit cards with the disabled handoff per card, no taskSessionId, no journal and no fishball/tasks folder', async (tb) => {
  const work = { ...WORK_BRIEF, title: FIXTURE.title('system off work'), status: STATUS.inProgress }
  const main = await tb.ok(TOOL.add, { tasks: [work] })
  assert.equal(main.created.length, 1, 'the card is created')
  for (const entry of main.created) {
    assert.deepEqual(entry.handoff, DISABLED, 'disabled handoff per created card: ' + json(entry))
    assert.equal(Object.hasOwn(entry, 'taskSessionId'), false, 'result card has no taskSessionId')
  }
  const project = await tb.createProject(FIXTURE.name('system off project'))
  const own = await tb.projectOk(project.id, TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title('system off project task'), status: STATUS.inProgress }] })
  assert.equal(own.created.length, 1)
  assert.deepEqual(own.created[0].handoff, DISABLED, 'own-Project disabled handoff')
  assert.equal(Object.hasOwn(own.created[0], 'taskSessionId'), false, 'own-Project result card has no taskSessionId')
  const stored = await tb.storedBoard()
  const createdIds = [main.created[0].id, own.created[0].id]
  const cards = stored.tasks.filter((task) => createdIds.includes(task.id))
  assert.equal(cards.length, 2, 'all cards committed')
  for (const card of cards) assert.equal(card.taskSessionId ?? null, null, 'stored card ' + card.id + ' has no taskSessionId binding')
  assert.ok(stored.handoffs === undefined || stored.handoffs.length === 0, 'no handoff journal: ' + json(stored.handoffs))
  assert.equal(fs.existsSync(path.join(tb.w.home, 'fishball', 'tasks')), false, 'no tasks folder under the fishball home')
})

/** N1: what a real DSH profile stores for the row, and whether a new work card gets its handoff (this fake core offers no task session, so on reads task-session-unavailable). */
for (const [id, label, config, on] of [
  ['CANCEL-SYS-ON-UNSET', 'nothing stored', null, true],
  ['CANCEL-SYS-ON-OTHER', 'other fields only', { maxClosedTasks: 300 }, true],
  ['CANCEL-SYS-ON-MALFORMED', 'a malformed value', { taskSessions: 'no' }, true],
  ['CANCEL-SYS-OFF-OTHER', 'false beside another field', { maxClosedTasks: 300, taskSessions: false }, false],
]) {
  row(sharedWorld('tb-' + id.toLowerCase(), { config }), id, label, 'a real DSH profile storing ' + json(config) + ' for the row starts the board with automatic task sessions ' + (on ? 'on' : 'off'), async (tb) => {
    const out = await tb.ok(TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title(id), status: STATUS.inProgress }] })
    assert.deepEqual(out.created[0].handoff, on ? { ok: false, code: 'task-session-unavailable' } : DISABLED)
  })
}

row(systemWorld, 'CANCEL-SYS-PS1-OFF', 'system PS1 setting-off', 'with a stored taskSessions false, Project create/brief and owner archive still work: reserved active Project session, stored brief and archived state', async (tb) => {
  const name = FIXTURE.name('system off ps1')
  const created = await tb.ok(TOOL.project, createBody(name))
  assert.equal(created?.ok, true, 'Project create succeeds with task sessions off: ' + json(created))
  const project = created.project
  assert.ok(project.projectSessionId.startsWith('session-fishball-project-'), 'Project session reserved: ' + project.projectSessionId)
  assert.deepEqual([project.projectSessionStatus, project.archived], ['active', false], 'Project session active')
  assert.deepEqual(created.handoff, { ok: true, sessionId: project.projectSessionId }, 'Project handoff succeeded')
  const stored = await storedProject(tb, project.id)
  assert.deepEqual([stored.brief.goal, stored.brief.criteria, stored.brief.background], [BRIEF.goal, BRIEF.criteria, BRIEF.background], 'Project brief stored')
  const archived = await archiveRoute(tb, { projectId: project.id })
  assert.equal(archived.status, 200, 'archive succeeds: ' + archived.text)
  assert.equal(archived.json?.ok, true, 'archive body ok: ' + archived.text)
  assert.equal((await entryOf(tb, project.id)).archived, true, 'Project archived in the board view')
})
