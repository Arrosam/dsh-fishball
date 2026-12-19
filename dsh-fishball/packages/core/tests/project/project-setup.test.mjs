/**
 * PS1 independent tests: manager/service.js third setup ledger (registerProjectSetup / setupProject /
 * releaseProject, coreSetup.registerProjectSetup) over the in-process Cordis role world with fake queue/turns.
 * No DSH home, no network. Covers identity isolation, re-entry, refusals, disposal and late registration.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { coreModule } from '../manager/inproc.mjs'
import { ROLE_SERVICE, outcome, roleServiceWorld } from '../manager/role-setup-service.mjs'
import { rejectedCalls } from '../manager/traced-receiver.mjs'

const EXT = 'fbtest-ps1-ext'
const OTHER = 'fbtest-ps1-other'
const BOARD = 'fishball-taskboard'
const projectIdentity = (sessionId, projectId) => ({ role: 'project', sessionId, projectId })
const json = (value) => JSON.stringify(value)

async function projectWorld(t, { gate } = {}) {
  const w = await roleServiceWorld(t)
  const ext = await w.producer(EXT)
  ext.registerSetup(EXT, w.fixture('M', { gate }))
  ext.registerTaskSetup(EXT, w.fixture('T', { gate }))
  ext.registerProjectSetup(EXT, w.fixture('P', { gate }))
  const main = await w.instance(ROLE_SERVICE.mainId)
  const task = await w.instance('session-fishball-task-a')
  const pa = await w.instance('session-fishball-project-a')
  const pb = await w.instance('session-fishball-project-b')
  return { w, ext, main, task, pa, pb }
}

test('PS1 roles re-export: sessionIdentity project form and main without root id via roles.js', async () => {
  const roles = await coreModule(ROLE_SERVICE.roles)
  assert.deepEqual({ ...roles.SESSION_ROLE }, { main: 'main', task: 'task', project: 'project' })
  const live = { id: 'session-ps1-role' }
  assert.deepEqual({ ...roles.sessionIdentity(live) }, { role: 'main', sessionId: live.id })
  assert.deepEqual({ ...roles.sessionIdentity(live, { projectId: 'proj-a' }) }, projectIdentity(live.id, 'proj-a'))
  assert.throws(() => roles.sessionIdentity(live, { projectId: 'p_default' }), TypeError)
})

test('PS1 service project ledger: main, task and Project setups run once for their own role only; project identity frozen {role, sessionId, projectId}', async (t) => {
  const hold = Promise.withResolvers()
  const { w, main, task, pa, pb } = await projectWorld(t, { gate: hold.promise })
  const settled = []
  const runs = [
    w.service.setup(main.ctx, main.live),
    w.service.setupTask(task.ctx, task.live, { taskId: 'task-A' }),
    w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-A' }),
    w.service.setupProject(pb.ctx, pb.live, { projectId: 'proj-B' }),
  ].map((promise, index) => Promise.resolve(promise).then(() => settled.push(index)))
  await until(() => w.record.calls.length >= 4, 5000, 10)
  assert.deepEqual(settled, [], 'all four initialisations are held by their callbacks')
  hold.resolve()
  await Promise.all(runs)
  assert.deepEqual(w.callsOf('M').map((call) => call.liveId), [main.id], 'main setup ran once for main only')
  assert.deepEqual(w.callsOf('M')[0].identity, { role: 'main', sessionId: main.id })
  assert.deepEqual(w.callsOf('T').map((call) => call.liveId), [task.id], 'task setup ran once for the task only')
  assert.deepEqual(w.callsOf('T')[0].identity, { role: 'task', sessionId: task.id, taskId: 'task-A' })
  assert.deepEqual(w.callsOf('P').map((call) => call.liveId).sort(), [pa.id, pb.id].sort(), 'project setup ran once per project Agent, never for main or task')
  for (const [inst, projectId] of [[pa, 'proj-A'], [pb, 'proj-B']]) {
    const calls = w.callsOf('P', inst.id)
    assert.equal(calls.length, 1, inst.id + ': once')
    const call = calls[0]
    assert.deepEqual(call.identity, projectIdentity(inst.id, projectId))
    assert.deepEqual(call.keys, ['projectId', 'role', 'sessionId'])
    assert.equal(call.frozen, true)
    assert.equal(call.argCount, 3)
    assert.equal(call.live, inst.live)
  }
  assert.deepEqual(w.probe().map((hit) => hit.label + '@' + hit.liveId).sort(),
    ['M@' + main.id, 'T@' + task.id, 'P@' + pa.id, 'P@' + pb.id].sort(), 'one listener per instance, no cross-role leak')
})

test('PS1 service project ledger re-entry: concurrent and later setupProject on the same live joins one initialisation; changed projectId is TypeError; releaseProject releases only that project', async (t) => {
  const hold = Promise.withResolvers()
  const w = await roleServiceWorld(t)
  const ext = await w.producer(EXT)
  ext.registerSetup(EXT, w.fixture('M'))
  ext.registerTaskSetup(EXT, w.fixture('T'))
  ext.registerProjectSetup(EXT, w.fixture('P', { gate: hold.promise }))
  const main = await w.instance(ROLE_SERVICE.mainId)
  const task = await w.instance('session-fishball-task-a')
  const pa = await w.instance('session-fishball-project-a')
  const pb = await w.instance('session-fishball-project-b')
  await w.service.setup(main.ctx, main.live)
  await w.service.setupTask(task.ctx, task.live, { taskId: 'task-A' })
  const first = outcome(() => w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-A' }))
  const again = outcome(() => w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-A' }))
  const flags = { first: false, again: false }
  first.then(() => { flags.first = true }); again.then(() => { flags.again = true })
  await until(() => w.callsOf('P', pa.id).length > 0, 5000, 10)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(flags.again, false, 're-entry joins the one initialisation in progress')
  const changed = await outcome(() => w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-Z' }))
  assert.equal(changed.ok, false, json(changed))
  assert.equal(changed.isTypeError, true, 'changed projectId is TypeError: ' + json(changed))
  hold.resolve()
  const [one, two] = await Promise.all([first, again])
  assert.equal(one.ok, true, json(one)); assert.equal(two.ok, true, json(two))
  const later = await outcome(() => w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-A' }))
  assert.equal(later.ok, true, json(later))
  assert.equal(w.callsOf('P', pa.id).length, 1, 'one project initialisation over four entries')
  assert.equal(w.callsOf('P', pa.id)[0].identity.projectId, 'proj-A')
  await w.service.setupProject(pb.ctx, pb.live, { projectId: 'proj-B' })
  assert.equal(w.callsOf('P', pb.id).length, 1)
  assert.equal(w.callsOf('M').length, 1); assert.equal(w.callsOf('T').length, 1)
  // Release A alone: its cleanups run, nothing else is touched.
  await w.service.releaseProject(pa.live)
  const kinds = (liveId) => w.cleanupsOf('P', liveId).map((cleanup) => cleanup.kind).sort()
  assert.deepEqual(kinds(pa.id), ['effect', 'returned'], 'released project cleanups ran once')
  assert.deepEqual(kinds(pb.id), [], 'other project untouched')
  assert.deepEqual(w.cleanupsOf('M'), [], 'main untouched')
  assert.deepEqual(w.cleanupsOf('T'), [], 'task untouched')
  assert.deepEqual(w.probe().map((hit) => hit.label + '@' + hit.liveId).sort(),
    ['M@' + main.id, 'T@' + task.id, 'P@' + pb.id].sort(), 'only main, task and the surviving project listen')
  await w.service.releaseProject(pa.live)
  assert.deepEqual(kinds(pa.id), ['effect', 'returned'], 'second release runs nothing again')
  assert.equal(w.callsOf('P', pb.id).length, 1)
  // A main reset and a new task setup never retire the project ledger.
  const main2 = await w.instance(ROLE_SERVICE.mainId)
  await w.service.setup(main2.ctx, main2.live)
  assert.deepEqual(kinds(pb.id), [], 'main reset leaves the project scope')
  const task2 = await w.instance('session-fishball-task-b')
  await w.service.setupTask(task2.ctx, task2.live, { taskId: 'task-B' })
  assert.deepEqual(w.cleanupsOf('P'), w.cleanupsOf('P', pa.id), 'no project cleanup ran from main/task setup')
  assert.deepEqual(w.callsOf('P').map((call) => call.liveId).sort(), [pa.id, pb.id].sort(), 'project setups never re-ran for main/task')
})

test('PS1 service setupProject EP/BVA/DT: missing/blank/non-string projectId TypeError; p_default refused; main session wake-invalid; closed wake-closed; zero project callbacks', async (t) => {
  const w = await roleServiceWorld(t)
  const ext = await w.producer(EXT)
  ext.registerProjectSetup(EXT, w.fixture('P'))
  const rows = [
    ['no request', undefined], ['empty request', {}], ['empty projectId', { projectId: '' }], ['one space', { projectId: ' ' }],
    ['whitespace', { projectId: ' \t\n ' }], ['number', { projectId: 42 }], ['null', { projectId: null }],
    ['boolean', { projectId: true }], ['object', { projectId: {} }], ['array', { projectId: ['proj-a'] }],
  ]
  for (const [index, [label, request]] of rows.entries()) {
    const inst = await w.instance('session-ps1-invalid-' + index)
    const out = await outcome(() => w.service.setupProject(inst.ctx, inst.live, request))
    assert.equal(out.ok, false, label + ': ' + json(out))
    assert.equal(out.isTypeError, true, label + ': TypeError')
    assert.equal(w.callsOf('P', inst.id).length, 0, label + ': no project callback')
  }
  const defaultInst = await w.instance('session-ps1-default-project')
  const defaultOut = await outcome(() => w.service.setupProject(defaultInst.ctx, defaultInst.live, { projectId: 'p_default' }))
  assert.equal(defaultOut.ok, false, 'p_default refused: ' + json(defaultOut))
  assert.equal(w.callsOf('P', defaultInst.id).length, 0, 'p_default never runs a project setup')
  // Main's own session is refused wake-invalid and gets no project callback.
  const main = await w.instance(ROLE_SERVICE.mainId)
  await w.service.setup(main.ctx, main.live)
  const mainOut = await outcome(() => w.service.setupProject(main.ctx, main.live, { projectId: 'proj-main' }))
  assert.equal(mainOut.ok, false, json(mainOut))
  assert.equal(mainOut.code, ROLE_SERVICE.refusal.invalid, 'main session refusal code')
  assert.equal(w.callsOf('P', main.id).length, 0, 'no project callback on main')
  // Closed service refuses both registration and setupProject.
  const closed = await roleServiceWorld(t)
  const closedExt = await closed.producer(EXT)
  const closedInst = await closed.instance('session-ps1-closed-project')
  await closed.service.close()
  assert.throws(() => closedExt.registerProjectSetup(EXT, closed.fixture('Z')), { code: ROLE_SERVICE.refusal.closed }, 'closed registerProjectSetup')
  const closedOut = await outcome(() => closed.service.setupProject(closedInst.ctx, closedInst.live, { projectId: 'proj-closed' }))
  assert.equal(closedOut.ok, false, json(closedOut))
  assert.equal(closedOut.code, ROLE_SERVICE.refusal.closed, 'closed setupProject')
  assert.equal(closed.callsOf('Z').length, 0, 'no callback on a closed service')
})

test('PS1 service coreSetup.registerProjectSetup and late registration: project-only late mount with identity, disposer withdraws from all live projects, future projects excluded', async (t) => {
  const w = await roleServiceWorld(t)
  w.service.coreSetup.registerSetup('fbtest-ps1-core-main', w.fixture('CM'))
  w.service.coreSetup.registerTaskSetup('fbtest-ps1-core-task', w.fixture('CT'))
  w.service.coreSetup.registerProjectSetup('fbtest-ps1-core-project', w.fixture('CP'))
  const ext = await w.producer(EXT)
  const main = await w.instance(ROLE_SERVICE.mainId)
  const task = await w.instance('session-fishball-task-a')
  const pa = await w.instance('session-fishball-project-a')
  const pb = await w.instance('session-fishball-project-b')
  await w.service.setup(main.ctx, main.live)
  await w.service.setupTask(task.ctx, task.live, { taskId: 'task-A' })
  await w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-A' })
  await w.service.setupProject(pb.ctx, pb.live, { projectId: 'proj-B' })
  assert.deepEqual(w.callsOf('CM').map((call) => [call.liveId, call.identity]), [[main.id, { role: 'main', sessionId: main.id }]])
  assert.deepEqual(w.callsOf('CT').map((call) => [call.liveId, call.identity]), [[task.id, { role: 'task', sessionId: task.id, taskId: 'task-A' }]])
  assert.deepEqual(w.callsOf('CP').map((call) => [call.liveId, call.identity]).sort(),
    [[pa.id, projectIdentity(pa.id, 'proj-A')], [pb.id, projectIdentity(pb.id, 'proj-B')]].sort())
  // Late registration through the authenticated manager API mounts on every live project, not on main/task.
  let off
  off = ext.registerProjectSetup(EXT, w.fixture('L'))
  assert.equal(typeof off, 'function', 'registration answers a disposer')
  await until(() => w.callsOf('L').length >= 2, 5000, 10)
  assert.deepEqual(w.callsOf('L').map((call) => [call.liveId, call.identity]).sort(),
    [[pa.id, projectIdentity(pa.id, 'proj-A')], [pb.id, projectIdentity(pb.id, 'proj-B')]].sort())
  assert.equal(w.callsOf('L', main.id).length, 0, 'late project setup never mounts on main')
  assert.equal(w.callsOf('L', task.id).length, 0, 'late project setup never mounts on a task')
  await off()
  await until(() => w.cleanupsOf('L').length >= 4, 5000, 10)
  for (const id of [pa.id, pb.id]) assert.deepEqual(w.cleanupsOf('L', id).map((cleanup) => cleanup.kind).sort(), ['effect', 'returned'])
  const pc = await w.instance('session-fishball-project-c')
  await w.service.setupProject(pc.ctx, pc.live, { projectId: 'proj-C' })
  assert.equal(w.callsOf('L', pc.id).length, 0, 'withdrawn registration never runs on a later project')
  assert.equal(w.callsOf('CP', pc.id).length, 1, 'coreSetup project registration mounts on the new project')
  // coreSetup late registration also applies at once to live projects only.
  w.service.coreSetup.registerProjectSetup('fbtest-ps1-core-late', w.fixture('CL'))
  await until(() => w.callsOf('CL').length >= 3, 5000, 10)
  assert.deepEqual(w.callsOf('CL').map((call) => call.liveId).sort(), [pa.id, pb.id, pc.id].sort())
  assert.equal(w.callsOf('CL').some((call) => call.liveId === main.id || call.liveId === task.id), false)
})

test('PS1 service project Agent disposal: disposing one project Agent releases only its project setup scopes once; main, task and other project survive', async (t) => {
  const { w, main, task, pa, pb } = await projectWorld(t)
  await w.service.setup(main.ctx, main.live)
  await w.service.setupTask(task.ctx, task.live, { taskId: 'task-A' })
  await w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-A' })
  await w.service.setupProject(pb.ctx, pb.live, { projectId: 'proj-B' })
  await pa.dispose()
  await until(() => w.cleanupsOf('P', pa.id).length >= 2, 5000, 10)
  assert.deepEqual(w.cleanupsOf('P', pa.id).map((cleanup) => cleanup.kind).sort(), ['effect', 'returned'])
  await w.service.releaseProject(pa.live)
  assert.equal(w.cleanupsOf('P', pa.id).length, 2, 'releasing an already disposed project runs nothing again')
  assert.deepEqual([w.cleanupsOf('P', pb.id), w.cleanupsOf('T'), w.cleanupsOf('M')], [[], [], []], 'other ledgers untouched')
  assert.deepEqual(w.probe().map((hit) => hit.label + '@' + hit.liveId).sort(),
    ['M@' + main.id, 'T@' + task.id, 'P@' + pb.id].sort(), 'surviving listeners')
})

test('PS1 service DT registerProjectSetup: untraced/foreign/disposed/impersonating receivers, another id or a non-function are refused wake-invalid; traced own id registers', async (t) => {
  const w = await roleServiceWorld(t)
  const setup = w.fixture('X')
  const calls = await rejectedCalls(t, w.host, OTHER, 'manager', w.manager, 'registerProjectSetup', OTHER, setup)
  for (const [label, call] of Object.entries(calls)) assert.throws(call, { code: ROLE_SERVICE.refusal.invalid }, label)
  const own = await w.producer(OTHER)
  for (const id of [EXT, BOARD, 'fishball-heartbeat']) assert.throws(() => own.registerProjectSetup(id, setup), { code: ROLE_SERVICE.refusal.invalid }, 'named ' + id)
  for (const fn of [undefined, null, 'fn', {}, 42]) assert.throws(() => own.registerProjectSetup(OTHER, fn), { code: ROLE_SERVICE.refusal.invalid }, 'callback ' + json(fn))
  const pa = await w.instance('session-fishball-project-a')
  await w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-A' })
  assert.equal(w.callsOf('X', pa.id).length, 0, 'no refused registration ever ran')
  assert.equal(typeof own.registerProjectSetup(OTHER, setup), 'function', 'control: traced own id registers')
})

test('PS1 service project callback order/throw containment: a throwing project callback is disposed while later registrations still mount and other projects keep theirs', async (t) => {
  const w = await roleServiceWorld(t)
  const ext = await w.producer(EXT)
  const other = await w.producer(OTHER)
  ext.registerProjectSetup(EXT, w.fixture('R1'))
  other.registerProjectSetup(OTHER, w.fixture('R2', { throws: 'ps1-project-thrower' }))
  ext.registerProjectSetup(EXT, w.fixture('R3'))
  const pa = await w.instance('session-fishball-project-a')
  const pb = await w.instance('session-fishball-project-b')
  const out = await outcome(() => w.service.setupProject(pa.ctx, pa.live, { projectId: 'proj-A' }))
  assert.equal(out.ok, true, 'one throwing callback does not fail project initialisation: ' + json(out))
  assert.deepEqual(w.record.calls.filter((call) => call.liveId === pa.id).map((call) => call.label), ['R1', 'R2', 'R3'], 'registration order')
  assert.deepEqual(w.cleanupsOf('R2', pa.id).map((cleanup) => cleanup.kind), ['effect'], 'thrower disposed')
  assert.deepEqual([w.cleanupsOf('R1'), w.cleanupsOf('R3')], [[], []], 'others still apply')
  const pbOut = await outcome(() => w.service.setupProject(pb.ctx, pb.live, { projectId: 'proj-B' }))
  assert.equal(pbOut.ok, true, json(pbOut))
  assert.deepEqual(w.record.calls.filter((call) => call.liveId === pb.id).map((call) => call.label), ['R1', 'R2', 'R3'])
  assert.ok(w.probe().some((hit) => hit.label === 'R1' && hit.liveId === pb.id))
})
