/**
 * S03 (按角色初始化, role-separated session initialisation; DESIGN §41.1, task book S03). Written from the
 * contract only; core's src/ is a black box (bound imports and the published fishballInstance).
 *
 * Requirement facts restated (never read from the implementation):
 * - roles.js: SESSION_ROLE frozen {main:'main', task:'task'}; isTaskId(v) true only for a non-blank string;
 *   sessionIdentity(live, taskId?) frozen {role:'main', sessionId: live.id} or {role:'task', sessionId, taskId}.
 * - manager.registerSetup(pluginId, fn): main only; fn(agentCtx, live, {role:'main', sessionId}) (frozen).
 * - manager.registerTaskSetup(pluginId, fn): traced caller's own id and a function, else refusal
 *   'wake-invalid'; after close 'wake-closed'. Answers a disposer; unloading the caller withdraws it.
 *   fn(agentCtx, live, {role:'task', sessionId, taskId}) runs once per task Agent instance, in registration
 *   order, in its own child scope (removed with it); a registration made while tasks are live applies to
 *   each at once; a returned cleanup runs when that task's scope is released; a throwing callback is logged
 *   and disposed and the others still apply. Main and task registrations never cross.
 * - fishballInstance.taskSessions.create({taskId, brief}) (S04 since 2026-12-18; a cwd is ignored): only the
 *   fishball-taskboard caller; others are refused (rejection, 'wake-invalid') with no Session. One fishball-task
 *   Session, task setups run once with that taskId; answers {sessionId, handle}. taskId a non-blank single path
 *   segment and brief a non-empty array, else a TypeError rejection before any Session exists. handle.dispose()
 *   releases only that task's scopes. (S04: core binds the Session through the board's port and hands it the brief
 *   as its first message; the world registers a binding stand-in port and waits for that first turn, see
 *   manager/role-setup-world.mjs.)
 * - service.setupTask(agentCtx, live, {taskId}): one initialisation per live instance (re-entry, concurrent
 *   or later, reuses it); another taskId for the same live or a blank one → TypeError; main's own session →
 *   'wake-invalid'; after close → 'wake-closed'. releaseTask(live) disposes only that instance; the
 *   Agent's own disposal also releases it. Main's setup never retires tasks, setupTask never retires main.
 * - Main-only, never on a task: message_user, direct-reply handling, heartbeat view/timer and heartbeat
 *   wakes, the manager persona, ask_user registered through main's setup.
 *
 * Techniques: EP/BVA (taskId, cwd, isTaskId, callback kinds), decision tables (caller × receiver,
 * role of registration × role of session), state transitions (late registration, withdraw, unload,
 * release, Agent disposal, main re-setup, close) and concurrency (main, A and B together; re-entry).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { coreModule } from './manager/inproc.mjs'
import { rejectedCalls } from './manager/traced-receiver.mjs'
import { ROLE_SERVICE, outcome, roleServiceWorld } from './manager/role-setup-service.mjs'

const S03 = Object.freeze({
  extension: path.join(import.meta.dirname, 'manager', 'role-setup-world.mjs'),
  role: Object.freeze({ main: 'main', task: 'task' }),
  refusal: ROLE_SERVICE.refusal,
  board: 'fishball-taskboard',
  /** A fixture extension plugin (any non-board package) and other real producer names. */
  ext: 'fbtest-s03-ext', other: 'fbtest-s03-other', nonBoard: Object.freeze(['fbtest-s03-other', 'fishball-heartbeat', 'fishball-consultant']),
  prefix: 'session-fishball-task-',
  tools: Object.freeze({ main: 'fbtest_s03_main_probe', task: 'fbtest_s03_task_probe', late: 'fbtest_s03_late_probe', message: 'message_user', card: 'ask_user', cardWithdraw: 'ask_user_withdraw' }),
  persona: 'You are Fishball',
  directReply: 'plugin:fishball/direct-reply',
  heartbeat: Object.freeze({ id: 'fishball-heartbeat', idle: Object.freeze({ intervalSeconds: 3600, maxConsecutive: 1 }), fast: Object.freeze({ intervalSeconds: 1, maxConsecutive: 1 }) }),
  /** How core delivers a queued heartbeat: a fishball-wake message whose items name the heartbeat source; its queue key. */
  wake: Object.freeze({ kind: 'fishball-wake', heartbeatKey: (sessionId) => `fishball-heartbeat:${sessionId}:` }),
  userMessage: 'user/message',
  /** How long the heartbeat window is watched: several 1 s intervals past every turn end. */
  heartbeatWatchMs: 5_000,
  root: 'fbtest-s03',
  omit: Object.freeze({ request: 'request', taskId: 'taskId', brief: 'brief' }),
  fnKind: Object.freeze({ undefined: 'undefined', null: 'null', string: 'string', object: 'object' }),
  receiver: Object.freeze({ detached: 'detached', disposed: 'disposed', root: 'root' }),
  kind: Object.freeze({ effect: 'effect', returned: 'returned' }),
})
const OPTIONS = Object.freeze({ timeout: 240_000 })
/** In-process cases settle in milliseconds; a bound keeps a hang from holding the file. */
const SERVICE = Object.freeze({ timeout: 30_000 })
const json = (v) => JSON.stringify(v)
const marker = (label) => `s03:${label}:${crypto.randomUUID()}`
const taskIdentity = (sessionId, taskId) => ({ role: S03.role.task, sessionId, taskId })
const mainIdentity = (sessionId) => ({ role: S03.role.main, sessionId })

// EP/BVA of a task id: every class but a non-blank string is invalid.
const INVALID_TASK_IDS = Object.freeze([
  { label: 'empty', value: '' }, { label: 'one space', value: ' ' }, { label: 'blank whitespace', value: ' \t\n ' },
  { label: 'number', value: 42 }, { label: 'zero', value: 0 }, { label: 'null', value: null }, { label: 'boolean', value: true },
  { label: 'object', value: {} }, { label: 'array of an id', value: ['task-a'] },
])
const VALID_TASK_IDS = Object.freeze([{ label: 'one character', value: 'x' }, { label: 'padded non-blank', value: ' x ' }, { label: 'ordinary', value: 'task-42' }])

// ---------------------------------------------------------------------------------------------
// roles.js

const roles = () => coreModule(ROLE_SERVICE.roles)

test('S03 roles: SESSION_ROLE is frozen {main, task}', SERVICE, async () => {
  const { SESSION_ROLE } = await roles()
  assert.equal(Object.isFrozen(SESSION_ROLE), true)
  assert.deepEqual({ ...SESSION_ROLE }, { main: 'main', task: 'task', project: 'project' })
})

test('S03 roles EP/BVA isTaskId: true only for a non-blank string', SERVICE, async () => {
  const { isTaskId } = await roles()
  for (const { label, value } of [...INVALID_TASK_IDS, { label: 'undefined', value: undefined }]) assert.equal(isTaskId(value), false, label)
  for (const { label, value } of VALID_TASK_IDS) assert.equal(isTaskId(value), true, label)
})

test('S03 roles DT sessionIdentity: without a taskId the frozen main identity, with one the frozen task identity, sessionId from live.id', SERVICE, async () => {
  const { sessionIdentity } = await roles()
  const live = { id: 'session-x', session: { id: 'session-x' } }
  for (const [label, identity, expected] of [
    ['no taskId argument', sessionIdentity(live), mainIdentity(live.id)],
    ['undefined taskId', sessionIdentity(live, undefined), mainIdentity(live.id)],
    ['taskId', sessionIdentity(live, 'task-1'), taskIdentity(live.id, 'task-1')],
  ]) {
    assert.deepEqual({ ...identity }, expected, label)
    assert.deepEqual(Object.keys(identity).sort(), Object.keys(expected).sort(), `${label}: exact keys`)
    assert.equal(Object.isFrozen(identity), true, `${label}: frozen`)
  }
})

// ---------------------------------------------------------------------------------------------
// The manager service (in process, real Cordis scopes and loader rows)

/** main, A and B instances plus a main and a task fixture registered by a producer row. */
async function threeInstances(t, { gate } = {}) {
  const w = await roleServiceWorld(t)
  const ext = await w.producer(S03.ext)
  ext.registerSetup(S03.ext, w.fixture('M', { gate }))
  ext.registerTaskSetup(S03.ext, w.fixture('T', { gate }))
  const main = await w.instance(ROLE_SERVICE.mainId)
  const a = await w.instance('session-fishball-task-a')
  const b = await w.instance('session-fishball-task-b')
  return { w, ext, main, a, b }
}

test('S03-1 service: main, A and B initialised together: each callback once, main sees only the main identity, A and B their own task identities', SERVICE, async (t) => {
  const hold = Promise.withResolvers()
  const { w, main, a, b } = await threeInstances(t, { gate: hold.promise })
  const settled = []
  const runs = [
    w.service.setup(main.ctx, main.live), w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' }), w.service.setupTask(b.ctx, b.live, { taskId: 'task-B' }),
  ].map((p, i) => Promise.resolve(p).then(() => settled.push(i)))
  await until(() => w.record.calls.length >= 3, 5_000, 10)
  assert.deepEqual(settled, [], 'all three are still initialising while their callbacks are held')
  hold.resolve()
  await Promise.all(runs)
  assert.deepEqual(w.callsOf('M').map((c) => c.liveId), [main.id], 'the main registration ran once, for main only')
  assert.deepEqual(w.callsOf('T').map((c) => c.liveId).sort(), [a.id, b.id].sort(), 'the task registration ran once for A and once for B, never for main')
  const [m] = w.callsOf('M')
  assert.deepEqual(m.identity, mainIdentity(main.id))
  assert.deepEqual(m.keys, ['role', 'sessionId'])
  assert.equal(m.frozen, true)
  assert.equal(m.argCount, 3, 'main setups get (agentCtx, live, identity)')
  assert.equal(m.live, main.live)
  for (const [inst, taskId] of [[a, 'task-A'], [b, 'task-B']]) {
    const [c] = w.callsOf('T', inst.id)
    assert.deepEqual(c.identity, taskIdentity(inst.id, taskId), inst.id)
    assert.deepEqual(c.keys, ['role', 'sessionId', 'taskId'])
    assert.equal(c.frozen, true)
    assert.equal(c.argCount, 3)
    assert.equal(c.live, inst.live, 'the callback gets the very live instance')
  }
  assert.deepEqual(w.probe().map((h) => h.label + '@' + h.liveId).sort(), ['M@' + main.id, 'T@' + a.id, 'T@' + b.id].sort(), 'one listener per instance')
})

test('S03-1 service: core-private coreSetup.registerTaskSetup runs for tasks only, coreSetup.registerSetup for main only', SERVICE, async (t) => {
  const w = await roleServiceWorld(t)
  w.service.coreSetup.registerSetup('fbtest-s03-core-main', w.fixture('CM'))
  w.service.coreSetup.registerTaskSetup('fbtest-s03-core-task', w.fixture('CT'))
  const main = await w.instance(ROLE_SERVICE.mainId)
  const a = await w.instance('session-fishball-task-a')
  await Promise.all([w.service.setup(main.ctx, main.live), w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' })])
  assert.deepEqual(w.callsOf('CM').map((c) => [c.liveId, c.identity]), [[main.id, mainIdentity(main.id)]])
  assert.deepEqual(w.callsOf('CT').map((c) => [c.liveId, c.identity]), [[a.id, taskIdentity(a.id, 'task-A')]])
})

test('S03-3 service: re-entering setupTask on the same live (concurrently and later) runs nothing twice; releasing A leaves main and B intact', SERVICE, async (t) => {
  const hold = Promise.withResolvers()
  const { w, main, a, b } = await threeInstances(t, { gate: hold.promise })
  const mainRun = w.service.setup(main.ctx, main.live)
  const first = outcome(() => w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' }))
  const again = outcome(() => w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' }))
  const done = { first: false, again: false }
  first.then(() => { done.first = true }); again.then(() => { done.again = true })
  await until(() => w.callsOf('T', a.id).length > 0, 5_000, 10)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(done.again, false, 'the re-entry waits for the one initialisation in progress')
  hold.resolve()
  const [one, two] = await Promise.all([first, again, mainRun])
  assert.equal(one.ok, true, json(one))
  assert.equal(two.ok, true, json(two))
  const later = await outcome(() => w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' }))
  assert.equal(later.ok, true, json(later))
  await w.service.setupTask(b.ctx, b.live, { taskId: 'task-B' })
  assert.equal(w.callsOf('T', a.id).length, 1, 'A initialised once over three entries')
  assert.equal(w.callsOf('M').length, 1)
  assert.deepEqual(w.probe().filter((h) => h.liveId === a.id).length, 1, 'no duplicate listener on A')
  // Another task id for the same live, pending or done, is a TypeError and changes nothing.
  const changed = await outcome(() => w.service.setupTask(a.ctx, a.live, { taskId: 'task-Z' }))
  assert.equal(changed.ok, false, json(changed))
  assert.equal(changed.isTypeError, true, json(changed))
  assert.equal(w.callsOf('T', a.id).length, 1)
  // Release A alone.
  await w.service.releaseTask(a.live)
  const kinds = (label, id) => w.cleanupsOf(label, id).map((c) => c.kind).sort()
  assert.deepEqual(kinds('T', a.id), [S03.kind.effect, S03.kind.returned], "A's scope disposed: its effect and returned cleanup ran once each")
  assert.deepEqual(kinds('T', b.id), [], "B's scope untouched")
  assert.deepEqual(kinds('M', main.id), [], "main's scope untouched")
  assert.deepEqual(w.probe().map((h) => h.label + '@' + h.liveId).sort(), ['M@' + main.id, 'T@' + b.id].sort(), 'only main and B still listen')
  await w.service.releaseTask(a.live)
  assert.deepEqual(kinds('T', a.id), [S03.kind.effect, S03.kind.returned], 'a second release runs nothing again')
  assert.equal(w.callsOf('T', b.id).length, 1)
  assert.equal(w.callsOf('M').length, 1)
})

test('S03 service EP/BVA setupTask taskId: missing request, missing or blank or non-string taskId → TypeError and no callback; non-blank strings initialise with that id', SERVICE, async (t) => {
  const w = await roleServiceWorld(t)
  ;(await w.producer(S03.ext)).registerTaskSetup(S03.ext, w.fixture('T'))
  const rows = [{ label: 'no request', request: undefined }, { label: 'no taskId', request: {} }, ...INVALID_TASK_IDS.map(({ label, value }) => ({ label, request: { taskId: value } }))]
  for (const [index, { label, request }] of rows.entries()) {
    const inst = await w.instance('session-fishball-task-invalid-' + index)
    const out = await outcome(() => w.service.setupTask(inst.ctx, inst.live, request))
    assert.equal(out.ok, false, `${label}: ${json(out)}`)
    assert.equal(out.isTypeError, true, `${label}: ${json(out)}`)
    assert.equal(w.callsOf('T', inst.id).length, 0, `${label}: no callback ran`)
  }
  for (const [index, { label, value }] of VALID_TASK_IDS.entries()) {
    const inst = await w.instance('session-fishball-task-valid-' + index)
    const out = await outcome(() => w.service.setupTask(inst.ctx, inst.live, { taskId: value }))
    assert.equal(out.ok, true, `${label}: ${json(out)}`)
    assert.deepEqual(w.callsOf('T', inst.id).map((c) => c.identity), [taskIdentity(inst.id, value)], label)
  }
})

test("S03 service: setupTask on main's own session is refused wake-invalid and runs no task callback", SERVICE, async (t) => {
  const { w, main } = await threeInstances(t)
  const out = await outcome(() => w.service.setupTask(main.ctx, main.live, { taskId: 'task-main' }))
  assert.equal(out.ok, false, json(out))
  assert.equal(out.code, S03.refusal.invalid, json(out))
  assert.equal(w.callsOf('T').length, 0)
})

test('S03 service ST: main setup never retires task instances; a later setupTask never retires main', SERVICE, async (t) => {
  const { w, main, a, b } = await threeInstances(t)
  await w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' })
  await w.service.setup(main.ctx, main.live)
  assert.deepEqual(w.cleanupsOf('T'), [], "main's setup retired no task scope")
  await w.service.setupTask(b.ctx, b.live, { taskId: 'task-B' })
  assert.deepEqual(w.cleanupsOf('M'), [], "B's setup retired nothing of main")
  assert.deepEqual(w.probe().map((h) => h.label + '@' + h.liveId).sort(), ['M@' + main.id, 'T@' + a.id, 'T@' + b.id].sort())
  // main's setup again on a new main Agent instance: whatever it does to main's old instance, tasks keep theirs.
  const main2 = await w.instance(ROLE_SERVICE.mainId)
  await w.service.setup(main2.ctx, main2.live)
  assert.deepEqual(w.cleanupsOf('T'), [], "main's re-setup retired no task scope")
  assert.deepEqual(w.probe().filter((h) => h.label === 'T').map((h) => h.liveId).sort(), [a.id, b.id].sort(), 'A and B still listen')
  assert.equal(w.callsOf('T').length, 2)
})

test("S03 service ST: the Agent's own disposal releases its task scopes once; B and main stay", SERVICE, async (t) => {
  const { w, main, a, b } = await threeInstances(t)
  await w.service.setup(main.ctx, main.live)
  await w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' })
  await w.service.setupTask(b.ctx, b.live, { taskId: 'task-B' })
  await a.dispose()
  await until(() => w.cleanupsOf('T', a.id).length >= 2, 5_000, 10)
  assert.deepEqual(w.cleanupsOf('T', a.id).map((c) => c.kind).sort(), [S03.kind.effect, S03.kind.returned])
  await w.service.releaseTask(a.live)
  assert.equal(w.cleanupsOf('T', a.id).length, 2, 'releasing an already disposed instance runs nothing')
  assert.deepEqual([w.cleanupsOf('T', b.id), w.cleanupsOf('M')], [[], []])
})

test('S03 service ST: a registration made while tasks are live applies to each at once (not main); its disposer withdraws it from all, and new tasks never get it', SERVICE, async (t) => {
  const { w, ext, main, a, b } = await threeInstances(t)
  await w.service.setup(main.ctx, main.live)
  await w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' })
  await w.service.setupTask(b.ctx, b.live, { taskId: 'task-B' })
  const off = ext.registerTaskSetup(S03.ext, w.fixture('L'))
  assert.equal(typeof off, 'function', 'a disposer')
  await until(() => w.callsOf('L').length >= 2, 5_000, 10)
  assert.deepEqual(w.callsOf('L').map((c) => [c.liveId, c.identity]).sort(), [[a.id, taskIdentity(a.id, 'task-A')], [b.id, taskIdentity(b.id, 'task-B')]].sort())
  await off()
  await until(() => w.cleanupsOf('L').length >= 4, 5_000, 10)
  for (const id of [a.id, b.id]) assert.deepEqual(w.cleanupsOf('L', id).map((c) => c.kind).sort(), [S03.kind.effect, S03.kind.returned], id)
  const c = await w.instance('session-fishball-task-c')
  await w.service.setupTask(c.ctx, c.live, { taskId: 'task-C' })
  assert.equal(w.callsOf('L', c.id).length, 0, 'a withdrawn registration never runs again')
  assert.equal(w.callsOf('T', c.id).length, 1)
  assert.deepEqual([w.cleanupsOf('T'), w.cleanupsOf('M')], [[], []], 'withdrawing L touched nothing else')
})

test('S03 service ST: unloading the calling plugin withdraws its task registration from live tasks and future ones', SERVICE, async (t) => {
  const w = await roleServiceWorld(t)
  const row = await w.host.load(S03.other)
  row.instance.manager.registerTaskSetup(S03.other, w.fixture('U'))
  const a = await w.instance('session-fishball-task-a')
  await w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' })
  assert.equal(w.callsOf('U', a.id).length, 1)
  await row.unload()
  await until(() => w.cleanupsOf('U', a.id).length >= 2, 5_000, 10)
  const b = await w.instance('session-fishball-task-b')
  await w.service.setupTask(b.ctx, b.live, { taskId: 'task-B' })
  assert.equal(w.callsOf('U', b.id).length, 0)
})

test('S03 service: task callbacks run in registration order; a throwing one is disposed and the others still apply', SERVICE, async (t) => {
  const w = await roleServiceWorld(t)
  const ext = await w.producer(S03.ext)
  const other = await w.producer(S03.other)
  ext.registerTaskSetup(S03.ext, w.fixture('R1'))
  other.registerTaskSetup(S03.other, w.fixture('R2', { throws: marker('thrower') }))
  ext.registerTaskSetup(S03.ext, w.fixture('R3'))
  const a = await w.instance('session-fishball-task-a')
  const out = await outcome(() => w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' }))
  assert.equal(out.ok, true, `one throwing callback does not fail the task's initialisation: ${json(out)}`)
  assert.deepEqual(w.record.calls.filter((c) => c.liveId === a.id).map((c) => c.label), ['R1', 'R2', 'R3'], 'registration order')
  assert.deepEqual(w.cleanupsOf('R2', a.id).map((c) => c.kind), [S03.kind.effect], 'the thrower was disposed')
  assert.deepEqual([w.cleanupsOf('R1'), w.cleanupsOf('R3')], [[], []], 'the others still apply')
  assert.deepEqual(w.probe().map((h) => h.label).sort(), ['R1', 'R3'])
})

test("S03 service ST: a task's rejected cleanup is contained to that task: the plugin keeps its scopes on other live tasks and still mounts on new ones", SERVICE, async (t) => {
  const w = await roleServiceWorld(t)
  const a = await w.instance('session-fishball-task-a')
  const b = await w.instance('session-fishball-task-b')
  ;(await w.producer(S03.ext)).registerTaskSetup(S03.ext, w.fixture('J', { rejectCleanupFor: a.id }))
  await w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' })
  await w.service.setupTask(b.ctx, b.live, { taskId: 'task-B' })
  const released = await outcome(() => w.service.releaseTask(a.live))
  await until(() => w.cleanupsOf('J', a.id).length >= 2, 5_000, 10)
  assert.deepEqual(w.cleanupsOf('J', a.id).map((c) => c.kind).sort(), [S03.kind.effect, S03.kind.returned], `A's cleanups ran once (release: ${json(released)})`)
  assert.deepEqual(w.cleanupsOf('J', b.id), [], "B's scope of that plugin is kept")
  assert.deepEqual(w.probe().map((h) => h.liveId), [b.id], 'B still listens, A does not')
  const c = await w.instance('session-fishball-task-c')
  await w.service.setupTask(c.ctx, c.live, { taskId: 'task-C' })
  assert.equal(w.callsOf('J', c.id).length, 1, 'the registration still mounts on a new task')
})

// Decision table registerTaskSetup: caller identity × named id × callback kind; only (traced row, own id, function) registers.
test('S03 service DT registerTaskSetup: untraced, detached, foreign, disposed or impersonating receivers, another id or a non-function are refused wake-invalid', SERVICE, async (t) => {
  const w = await roleServiceWorld(t)
  const setup = w.fixture('X')
  const calls = await rejectedCalls(t, w.host, S03.other, 'manager', w.manager, 'registerTaskSetup', S03.other, setup)
  for (const [label, call] of Object.entries(calls)) assert.throws(call, { code: S03.refusal.invalid }, label)
  const own = await w.producer(S03.other)
  for (const id of [S03.ext, S03.board, S03.heartbeat.id]) assert.throws(() => own.registerTaskSetup(id, setup), { code: S03.refusal.invalid }, `named ${id}`)
  for (const fn of [undefined, null, 'fn', {}, 42]) assert.throws(() => own.registerTaskSetup(S03.other, fn), { code: S03.refusal.invalid }, `callback ${json(fn)}`)
  const a = await w.instance('session-fishball-task-a')
  await w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' })
  assert.equal(w.callsOf('X').length, 0, 'no refused registration ever runs')
  assert.equal(typeof own.registerTaskSetup(S03.other, setup), 'function', 'control: the traced row under its own id registers')
})

test('S03 service ST close: after close registerTaskSetup is refused wake-closed and setupTask is refused wake-closed', SERVICE, async (t) => {
  const w = await roleServiceWorld(t)
  const ext = await w.producer(S03.ext)
  const a = await w.instance('session-fishball-task-a')
  await w.service.close()
  assert.throws(() => ext.registerTaskSetup(S03.ext, w.fixture('Z')), { code: S03.refusal.closed })
  const out = await outcome(() => w.service.setupTask(a.ctx, a.live, { taskId: 'task-A' }))
  assert.equal(out.ok, false, json(out))
  assert.equal(out.code, S03.refusal.closed, json(out))
})

// ---------------------------------------------------------------------------------------------
// The booted DSH with core: real main and task Agents, the real heartbeat member

const H = {}
before(async () => {
  H.h = await bootCore(undefined, { extension: S03.extension, homePatch: [{ id: S03.heartbeat.id, config: S03.heartbeat.idle }] })
  for (const [role, label, tool] of [[S03.role.main, 'main-reg', S03.tools.main], [S03.role.task, 'task-reg', S03.tools.task]]) {
    const out = await H.h.call('register', { caller: S03.ext, role, label, tool })
    assert.deepEqual(out, { ok: true, disposer: 'function' }, `harness: ${label} registers: ${json(out)}`)
  }
  // S03-1's action: main, A and B initialised together.
  H.init = await H.h.call('initialiseTogether', { taskIds: ['task-A', 'task-B'] })
  H.mainId = H.init.mainId
  ;[H.a, H.b] = H.init.results.map((r) => r.sessionId)
})
after(() => H.h?.stop())

const calls = (label) => H.h.call('calls', { label })
const cleanups = (label) => H.h.call('cleanups', { label })
const byLive = (list, id) => list.filter((c) => c.liveId === id)
const once = (names, name) => names.filter((n) => n === name).length

function assertCreated(result, where) {
  assert.equal(result.status, 'fulfilled', `${where}: ${json(result)}`)
  assert.ok(result.sessionId.startsWith(S03.prefix), `${where}: ${result.sessionId}`)
  assert.equal(result.agentId, result.sessionId, `${where}: handle.agent.id`)
  assert.equal(result.registered, true, where)
  assert.equal(result.disposable, true, where)
}

test('S03-1 system: heartbeat on, main, A and B initialised together → each once; task callbacks see A and B with their session ids; the main registration sees only main', OPTIONS, async () => {
  H.init.results.forEach((r, i) => assertCreated(r, `task #${i}`))
  assert.ok(H.mainId, 'main activated')
  assert.notEqual(H.a, H.b, 'A and B are distinct sessions')
  assert.ok(![H.a, H.b].includes(H.mainId))
  const main = await calls('main-reg')
  assert.deepEqual(main.map((c) => c.liveId), [H.mainId], `the main registration ran once, for main only: ${json(main)}`)
  assert.deepEqual(main[0].identity, mainIdentity(H.mainId))
  assert.equal(main[0].frozen, true)
  assert.equal(main[0].argCount, 3)
  const task = await calls('task-reg')
  assert.deepEqual(task.map((c) => c.liveId).sort(), [H.a, H.b].sort(), `the task registration ran once each for A and B, never for main: ${json(task)}`)
  assert.deepEqual(byLive(task, H.a)[0].identity, taskIdentity(H.a, 'task-A'))
  assert.deepEqual(byLive(task, H.b)[0].identity, taskIdentity(H.b, 'task-B'))
  for (const c of task) assert.deepEqual([c.frozen, c.argCount], [true, 3], json(c))
  assert.deepEqual(await H.h.call('heartbeatView', {}), { present: true, isCurrent: 'function' }, "control: heartbeat is on for main")
})

test('S03-2 system: after each session finishes a turn only main declares message_user, has direct-reply handling and the heartbeat; no heartbeat wake is queued for A or B', OPTIONS, async () => {
  const turns = {}
  for (const [key, sessionId] of [['main', undefined], ['a', H.a], ['b', H.b]]) {
    turns[key] = await H.h.call('turnOn', { sessionId, text: marker('idle-' + key) })
    assert.equal(turns[key].idle, true, `${key} reached idle`)
    assert.ok(turns[key].requests.length > 0, `${key} reached the model: ${json(turns[key].ends)}`)
  }
  const [mainFirst] = turns.main.requests
  assert.equal(once(mainFirst.tools, S03.tools.message), 1, `main declares message_user once: ${mainFirst.tools}`)
  assert.equal(once(mainFirst.tools, S03.tools.main), 1, 'main declares its main-registration tool once')
  assert.equal(once(mainFirst.tools, S03.tools.task), 0, 'main never gets a task-registration tool')
  assert.ok(mainFirst.system.includes(S03.persona), 'control: main runs with the persona')
  for (const key of ['a', 'b']) {
    for (const request of turns[key].requests) {
      for (const name of [S03.tools.message, S03.tools.main]) assert.equal(once(request.tools, name), 0, `${key} declares ${name}: ${request.tools}`)
      // C01 (DESIGN §41.1 S03: task card access is C01's): a task Session has Fishball's own card tools.
      for (const name of [S03.tools.card, S03.tools.cardWithdraw]) assert.equal(once(request.tools, name), 1, `${key} declares ${name} once: ${request.tools}`)
      assert.equal(once(request.tools, S03.tools.task), 1, `${key} declares its task-registration tool once: ${request.tools}`)
      assert.ok(!request.system.includes(S03.persona), `${key} carries the manager persona`)
    }
  }
  const directReply = async (sessionId) => (await H.h.call('logEvents', { sessionId })).filter((e) => e.type.startsWith(S03.directReply)).map((e) => e.type)
  assert.ok((await directReply(H.mainId)).length > 0, "control: main's log carries Fishball's direct-reply handling")
  for (const id of [H.a, H.b]) assert.deepEqual(await directReply(id), [], `${id} has direct-reply records`)
  for (const id of [H.a, H.b]) assert.deepEqual(await H.h.call('heartbeatView', { sessionId: id }), { present: false, isCurrent: 'undefined' }, `${id} has a heartbeat view`)
  // The keep-warm timer itself: a 1 s heartbeat, then every session ends another turn.
  try {
    assert.equal(await H.h.call('setHeartbeat', { config: S03.heartbeat.fast }), true, 'harness: heartbeat interval now 1 s')
    const heartbeatMessages = async (sessionId) => (await H.h.call('logEvents', { sessionId })).filter((e) => e.type === S03.userMessage && e.data?.source?.kind === S03.wake.kind && (e.data.source.items ?? []).some((item) => item.source === S03.heartbeat.id))
    const mainBefore = (await heartbeatMessages(H.mainId)).length
    for (const sessionId of [undefined, H.a, H.b]) assert.equal((await H.h.call('turnOn', { sessionId, text: marker('heartbeat') })).idle, true)
    const keys = [H.mainId, H.a, H.b].map(S03.wake.heartbeatKey)
    const watched = await H.h.call('watchQueue', { ids: keys, ms: S03.heartbeatWatchMs })
    assert.ok(await until(async () => (await heartbeatMessages(H.mainId)).length > mainBefore, 30_000, 100), "control: main's keep-warm heartbeat fired and reached main")
    assert.ok(watched.seen.includes(S03.wake.heartbeatKey(H.mainId)), `control: the watch sees main's heartbeat in the wake queue: ${json(watched)}`)
    assert.deepEqual(watched.seen.filter((key) => key !== S03.wake.heartbeatKey(H.mainId)), [], 'a heartbeat was queued for a task')
    const items = (await heartbeatMessages(H.mainId)).flatMap((e) => e.data.source.items.filter((item) => item.source === S03.heartbeat.id))
    assert.deepEqual([...new Set(items.map((item) => item.ref?.sessionId))], [H.mainId], `every delivered heartbeat names main: ${json(items)}`)
    for (const id of [H.a, H.b]) {
      assert.deepEqual(await heartbeatMessages(id), [], `${id} received a heartbeat`)
      assert.deepEqual(await H.h.call('heartbeatView', { sessionId: id }), { present: false, isCurrent: 'undefined' }, `${id} got a heartbeat after the setting changed`)
    }
    assert.equal((await calls('main-reg')).length, 1, "the heartbeat's re-registration did not re-run other main registrations")
  } finally {
    await H.h.call('setHeartbeat', { config: S03.heartbeat.idle })
  }
})

test('S03-3 system: releasing A (handle.dispose, twice) runs its task cleanups once; B and main keep their scopes, tools and single registrations', OPTIONS, async () => {
  const released = await H.h.call('releaseTask', { sessionId: H.a, times: 2 })
  assert.equal(released.results[0], null, `the first dispose: ${json(released)}`)
  const taskCleanups = await cleanups('task-reg')
  assert.deepEqual(byLive(taskCleanups, H.a).map((c) => c.kind).sort(), [S03.kind.effect, S03.kind.returned], `A's cleanups ran once: ${json(taskCleanups)}`)
  assert.deepEqual(byLive(taskCleanups, H.b), [], "B's cleanups ran")
  assert.deepEqual(await cleanups('main-reg'), [], "main's cleanups ran")
  const b = await H.h.call('turnOn', { sessionId: H.b, text: marker('after-release-b') })
  assert.equal(once(b.requests[0].tools, S03.tools.task), 1, `B keeps its task tool: ${b.requests[0].tools}`)
  const main = await H.h.call('turnOn', { text: marker('after-release-main') })
  assert.equal(once(main.requests[0].tools, S03.tools.main), 1, 'main keeps its tool')
  assert.equal(once(main.requests[0].tools, S03.tools.message), 1, 'main keeps message_user')
  assert.deepEqual((await calls('task-reg')).map((c) => c.liveId).sort(), [H.a, H.b].sort(), 'no registration ran again')
  assert.equal((await calls('main-reg')).length, 1)
})

test('S03 system ST: a task registration made while B is live applies to B at once (not main); its disposer withdraws it; a later task never gets it', OPTIONS, async () => {
  assert.deepEqual(await H.h.call('register', { caller: S03.ext, role: S03.role.task, label: 'late', tool: S03.tools.late }), { ok: true, disposer: 'function' })
  assert.ok(await until(async () => byLive(await calls('late'), H.b).length === 1, 15_000, 50), 'B got the late registration')
  const late = await calls('late')
  assert.deepEqual(late.map((c) => c.liveId), [H.b], `only B: ${json(late)}`)
  assert.deepEqual(late[0].identity, taskIdentity(H.b, 'task-B'))
  assert.equal(once((await H.h.call('turnOn', { sessionId: H.b, text: marker('late-on') })).requests[0].tools, S03.tools.late), 1)
  assert.equal(once((await H.h.call('turnOn', { text: marker('late-main') })).requests[0].tools, S03.tools.late), 0, 'main never gets it')
  assert.equal(await H.h.call('withdraw', { label: 'late' }), true)
  assert.ok(await until(async () => (await cleanups('late')).length === 2, 15_000, 50), 'its cleanups ran on B')
  assert.equal(once((await H.h.call('turnOn', { sessionId: H.b, text: marker('late-off') })).requests[0].tools, S03.tools.late), 0, 'withdrawn from B')
  const { results: [c] } = await H.h.call('createTasks', { taskId: 'task-C' })
  assertCreated(c, 'task C')
  assert.deepEqual(byLive(await calls('late'), c.sessionId), [], 'a new task never gets a withdrawn registration')
  assert.deepEqual(byLive(await calls('task-reg'), c.sessionId).map((x) => x.identity), [taskIdentity(c.sessionId, 'task-C')])
})

test('S03 system: a throwing task callback is logged and disposed, creation still succeeds and later registrations still apply', OPTIONS, async () => {
  const thrown = marker('thrower')
  const logFrom = (await H.h.call('logs', {})).length
  assert.equal((await H.h.call('register', { caller: S03.other, role: S03.role.task, label: 'thrower', throws: thrown })).ok, true)
  assert.equal((await H.h.call('register', { caller: S03.ext, role: S03.role.task, label: 'after-thrower' })).ok, true)
  const { results: [d] } = await H.h.call('createTasks', { taskId: 'task-D' })
  assertCreated(d, 'task D')
  assert.equal(byLive(await calls('after-thrower'), d.sessionId).length, 1, 'the later registration applied')
  assert.ok(await until(async () => byLive(await cleanups('thrower'), d.sessionId).some((c) => c.kind === S03.kind.effect), 15_000, 50), "the thrower's scope was disposed")
  const logs = (await H.h.call('logs', { from: logFrom })).map((l) => json(l))
  assert.ok(logs.some((l) => l.includes(thrown) || l.includes(S03.other)), `the failure is logged: ${logs.slice(-5)}`)
})

// Decision table caller × receiver for taskSessions.create: only the traced board row creates.
test('S03 system DT taskSessions.create: any non-board caller, a detached or unloaded board method, or the untraced root is refused wake-invalid and creates nothing', OPTIONS, async () => {
  const rows = [
    ...S03.nonBoard.map((caller) => ({ label: caller, caller })),
    ...Object.values(S03.receiver).map((receiver) => ({ label: 'board ' + receiver, caller: S03.board, receiver })),
  ]
  const before = (await calls('task-reg')).length
  for (const row of rows) {
    const { results: [out], before: liveBefore, after: liveAfter } = await H.h.call('createTasks', { ...row, taskId: 'task-refused' })
    const where = `${row.label}: ${json(out)}`
    assert.equal(out.status, 'rejected', where)
    assert.equal(out.code, S03.refusal.invalid, where)
    if (!row.receiver) assert.equal(out.sync, false, `${where}: a rejection, not a throw`)
    assert.equal(liveAfter, liveBefore, `${where}: no session`)
  }
  assert.equal((await calls('task-reg')).length, before, 'no task setup ran')
  const { results: [control] } = await H.h.call('createTasks', { taskId: 'task-control' })
  assertCreated(control, 'control: the board creates')
})

// S04 superseded S03's cwd rule (a cwd is now ignored) and added the brief; the taskId classes are S03's plus S04's
// single-path-segment rule.
const INVALID_SEGMENTS = Object.freeze([{ label: "'.'", value: '.' }, { label: "'..'", value: '..' }, { label: 'a/b', value: 'a/b' }, { label: 'a\\b', value: 'a\\b' }])
const INVALID_BRIEFS = Object.freeze([{ label: 'empty array', value: [] }, { label: 'null', value: null }, { label: 'a string', value: 'brief' }, { label: 'one block, not an array', value: { type: 'text', text: 'brief' } }])
test('S03/S04 system EP/BVA taskSessions.create: a missing request, taskId or brief, a blank, non-string or multi-segment taskId, or a non-array or empty brief → TypeError rejection before any Session; non-blank ids create, whatever cwd is sent', OPTIONS, async () => {
  const rows = [
    { label: 'no request', omit: S03.omit.request }, { label: 'no taskId', omit: S03.omit.taskId }, { label: 'no brief', omit: S03.omit.brief, taskId: 'task-ep' },
    ...[...INVALID_TASK_IDS, ...INVALID_SEGMENTS].map(({ label, value }) => ({ label: 'taskId ' + label, taskId: value })),
    ...INVALID_BRIEFS.map(({ label, value }) => ({ label: 'brief ' + label, taskId: 'task-ep', brief: value })),
  ]
  const setupsBefore = (await calls('task-reg')).length
  for (const row of rows) {
    const { results: [out], before, after: liveAfter } = await H.h.call('createTasks', row)
    const where = `${row.label}: ${json(out)}`
    assert.equal(out.sync, false, `${where}: a rejection, not a throw`)
    assert.equal(out.status, 'rejected', where)
    assert.equal(out.isTypeError, true, where)
    assert.equal(liveAfter, before, `${where}: no session`)
  }
  assert.equal((await calls('task-reg')).length, setupsBefore, 'no task setup ran')
  // Each valid id once with a cwd class S03 refused (S04 ignores any cwd): absent, relative, number.
  const cwds = [undefined, path.join(S03.root, 'rel'), 42]
  for (const [i, { label, value }] of VALID_TASK_IDS.entries()) {
    const { results: [out] } = await H.h.call('createTasks', { taskId: value, ...(cwds[i] === undefined ? {} : { cwd: cwds[i] }) })
    assertCreated(out, label + ' cwd ' + json(cwds[i] ?? null))
    assert.deepEqual(byLive(await calls('task-reg'), out.sessionId).map((c) => c.identity), [taskIdentity(out.sessionId, value)], label)
  }
})

test('S03 system: concurrent board creates with distinct taskIds → distinct sessions, each task setup once with its own identity', OPTIONS, async () => {
  const taskIds = ['task-P', 'task-Q', 'task-R']
  const { results, before, after: liveAfter } = await H.h.call('createTasks', { count: taskIds.length, taskIds })
  results.forEach((r, i) => assertCreated(r, taskIds[i]))
  assert.equal(new Set(results.map((r) => r.sessionId)).size, taskIds.length)
  assert.equal(liveAfter - before, taskIds.length)
  const task = await calls('task-reg')
  for (const [i, r] of results.entries()) assert.deepEqual(byLive(task, r.sessionId).map((c) => c.identity), [taskIdentity(r.sessionId, taskIds[i])], taskIds[i])
  assert.equal((await calls('main-reg')).length, 1, 'creating tasks never re-ran a main registration')
})

test('S03 system DT registerTaskSetup: another id or a non-function callback is refused wake-invalid', OPTIONS, async () => {
  const rows = [
    { label: 'board id', as: S03.board }, { label: 'heartbeat id', as: S03.heartbeat.id },
    ...Object.values(S03.fnKind).map((fnKind) => ({ label: 'callback ' + fnKind, fnKind })),
  ]
  for (const row of rows) {
    const out = await H.h.call('register', { caller: S03.other, role: S03.role.task, label: 'refused-' + row.label, ...row })
    assert.equal(out.ok, false, `${row.label}: ${json(out)}`)
    assert.equal(out.code, S03.refusal.invalid, `${row.label}: ${json(out)}`)
  }
})