/**
 * B01 "Tasks may not drop or approve themselves" (split task B01, DESIGN §41.1): the lead's requirements R1–R4 of
 * 2026-12-18 and the contract docs/plugins/fishball-taskboard.md "Roles". Written from the requirements alone (no product
 * source read); techniques: EP, BVA, decision tables and state transitions, each named on its case.
 *
 * Case matrix (measured input → observation points → expected result):
 * B01-1 (R1, R2; system world, the fake core offering registerTaskSetup, taskTools and taskPort as real core does)
 *   main creates a Project and retitles B → main's taskboard_read → the Project listed, B's new title; main's scope → all
 *   ten taskboard_* tools; task Sessions of A (in_progress, running worker) and R (awaiting_review), bound and set up as
 *   core does → none of them; core's records → task setups only under 'fishball-taskboard', no taskTools.register call
 *   but the own-card read B02 adds (taskboard_read_own), the own block B03 adds (taskboard_block_own) and the own
 *   submit L02 adds (taskboard_submit_own) and the own watch A02 adds (taskboard_watch_own); main's
 *   setup run on another Session with a task identity or none → no tool there.
 * B01-2 (R3; same world) main's taskboard_update executed with A's / R's Agent: A drops itself, marks itself done,
 *   retitles / drops B; R (awaiting_review) marks itself done / drops itself; each with and without its own taskId;
 *   every main tool with bare arguments → {ok: false, code: 'not-manager'}; per call and after a quiet spell: the stored
 *   board byte-identical (revision, versions, statuses, bindings, close records), main's read unchanged, no bridge call
 *   (sessions_list, session_stop, session_release), no notice or wake; A stays in_progress, R awaiting_review.
 * B01-3 (R3; same world) main's taskboard_attach with A's Agent and A's own taskId: B's running worker, an unassigned
 *   managed session (target given); taskboard_detach of B's and of A's binding → not-manager, zero bridge calls, both
 *   cards' versions and bindings unchanged.
 * B01-4 (R1; the row over a fake host, no DSH) EP over core's members {registerTaskSetup, taskTools}: both, either
 *   one, neither → the board binds with no warning and main's setup with the main identity registers exactly the ten
 *   tools; with both, its task setups are under 'fishball-taskboard' and a task identity registers nothing through
 *   taskTools or the scope. EP over the identity main's setup receives (none, null, {}, a task identity, role 'Main',
 *   ' main', the string 'main') → no tool.
 * B01-5..10 (R4; src/task-entries.js over the real board service of the v4 harness, a counting operation):
 *   5 TASK_OPERATIONS frozen; since A02 it holds exactly taskboard_read_own, taskboard_block_own, taskboard_submit_own and
 *   taskboard_watch_own (no management
 *   operation), the default table → those entries. 6 an operation declaring 'taskId' or 'id', alone
 *   or beside a valid one → TypeError. 7 decision table of the four checks in order (agent × taskId × extra key ×
 *   status) → the first failing check's refusal, run never called, no commit. 8 BVA/EP of taskId, of extra keys and of
 *   status → refused or run once with exactly {taskId, declared fields passed}; the entry's shape. 9 run's value
 *   returned unchanged; a board refusal run throws returned as the main tools' refusal value; a record passed as a JSON
 *   string decoded. 10 the chain with the S02 guard (a harness restatement): missing taskId → task-id-required and a
 *   foreign one → task-not-owned before the board guard; the own taskId reaches the board guard.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { settle } from 'fishball-test-helpers/wait'
import { CORE, applyRow, fakeCore, fakeHost } from './row-host.mjs'
import { CALL_ORIGIN, withoutPoll } from './system/call-origin.mjs'
import { inputs, row, sessionOf, statusChange, worker } from './system/cases.mjs'
import { AUTHORED, FAKE_CORE, FIXTURE, PLUGIN_ID, SESSION_STATE, STATUS, TARGET, TOOL, TOOLS } from './system/constants.mjs'
import { TASK_TOOL, guardTaskTool } from './system/task-tools.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { answer, v4World } from './v4-support.mjs'

// The guard module imports DSH's own packages (peers), so it is imported bound to the current DSH like the row.
const { TASK_OPERATIONS, taskEntries } = await importBound(path.join(import.meta.dirname, '..', 'src', 'task-entries.js'))

/** The B01 oracle (R1–R4). */
const B01 = Object.freeze({
  code: Object.freeze({
    notManager: 'not-manager', notOwned: 'task-not-owned', invalidInput: 'invalid-input', selfClose: 'SELF_CLOSE_NOT_ALLOWED',
  }),
  field: Object.freeze({ status: 'status' }),
  role: FAKE_CORE.role,
  /** R4: the names an operation may not declare ('id' is the main tools' card selector; taskId belongs to the guard). */
  reserved: Object.freeze(['taskId', 'id']),
  /** R4: keys a task could add to name another card or pose as main. */
  extraKeys: Object.freeze(['id', 'managerSessionId', 'role', 'asManager']),
  /** R4: the closing statuses a task may not set; requesting acceptance or blocking is not deciding. */
  selfClose: Object.freeze([STATUS.done, STATUS.dropped]),
  passing: Object.freeze([STATUS.awaitingReview, STATUS.blocked, STATUS.inProgress]),
  /** B02 (DESIGN §41.1, docs Roles "Own card"): the one task operation the table holds since B02. */
  ownRead: 'taskboard_read_own',
  /** B03 (DESIGN §41.1, docs Roles "Own block"): the table's second task operation. */
  ownBlock: 'taskboard_block_own',
  /** L02 (DESIGN §41.1, docs Roles): the table's third task operation, the own submit for acceptance (never a decision). */
  ownSubmit: 'taskboard_submit_own',
  /** A02 (DESIGN §41.3): the table's fourth task operation, a watching task's own watch. */
  ownWatch: 'taskboard_watch_own',
  /** B06: the table's fifth task operation, the own ordered requirement addition. */
  ownAppend: 'taskboard_append_own',
  /** U12: the table's report operation, the task's own latest report. */
  ownReport: 'taskboard_report_own',
  /** PS1-WORKER (2026-12-22): the task's request to its manager. */
  askProject: 'taskboard_ask_project',
  /** G1 (2026-12-23): the task's give-up. */
  giveUp: 'taskboard_give_up_own',
  /** B07: the table's sixth task operation, the restricted taskboard_step for the task's own step. */
  ownStep: 'taskboard_step',
})
/** Test data and harness switches only. */
const DATA = Object.freeze({
  worldEnv: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1', [CALL_ORIGIN.env]: '1' }),
  session: Object.freeze({ main: 'session-fbtest-b01-main', task: 'session-fbtest-b01-task', other: 'session-fbtest-b01-other' }),
  op: Object.freeze({
    name: 'fbtest_b01_count', description: 'fbtest: counts its runs',
    fields: Object.freeze({ note: 'fbtest note', status: 'fbtest status', review: 'fbtest record' }),
  }),
  note: 'fbtest b01 note', callId: 'fbtest-b01-call',
  /** A well-formed task ID no board holds. */
  missingTask: FIXTURE.oldId(1),
})

// ---------------------------------------------------------------------------------------------- system world (R1–R3)

const world = sharedWorld('tb-role-authority', { env: DATA.worldEnv })
const SET_PROJECT_ICON = 'set_project_icon'
const visibility = (value) => Object.fromEntries(TOOLS.map((name) => [name, value]))
const visibleTools = (tb, sessionId) => tb.call('visibleTools', { sessionId, names: TOOLS })

/** A task Session as core makes one: a new DSH session bound to `taskId` through the board's port, its task setups run. */
async function taskSession(tb, taskId) {
  const sessionId = await tb.session()
  const bound = await tb.call('coreTaskSession', { sessionId, taskId })
  assert.equal(bound?.ok, true, 'precondition: the board binds the task Session: ' + json(bound))
  return sessionId
}

/**
 * A in_progress with a running worker, B with its own running worker, R awaiting review, an unassigned managed session,
 * and the task Sessions of A and R.
 */
async function scene(tb) {
  const [workerA, workerB, free] = [await worker(tb, { running: true }), await worker(tb, { running: true }), await worker(tb)]
  const [a, b, r] = [await tb.addOne(FIXTURE.title('b01 A')), await tb.addOne(FIXTURE.title('b01 B')), await tb.addOne(FIXTURE.title('b01 R'))]
  const bindingA = (await tb.attach(a, workerA, TARGET.a.targetId)).bindingId
  const bindingB = (await tb.attach(b, workerB, TARGET.a.targetId)).bindingId
  await tb.ok(TOOL.update, statusChange(r, STATUS.awaitingReview))
  const [taskA, taskR] = [await taskSession(tb, a), await taskSession(tb, r)]
  await tb.taskWhen(a, (t) => t.status === STATUS.inProgress && sessionOf(t, workerA)?.state === SESSION_STATE.running, 'A runs its worker')
  await tb.taskWhen(r, (t) => t.status === STATUS.awaitingReview, 'R awaits review')
  await tb.quiet()
  return { a, b, r, workerA, workerB, free, bindingA, bindingB, taskA, taskR }
}

/** A forced call: main's own definition of `name` executed with the Agent of Session `as`. */
async function forced(tb, name, args, as) {
  const out = await tb.call('tool', { sessionId: tb.manager, name, args, asSessionId: as })
  assert.ok(!out.missing, name + ' is registered for main')
  assert.ok(!out.threw, name + ' threw instead of returning a refusal: ' + json(out.threw))
  return out.value
}

/** What no refused call may change: the stored board and main's read of each task. */
async function boardState(tb) {
  const read = await tb.read()
  const tasks = read.tasks.map(({ id, status, version, title, review, sessions }) => ({ id, status, version, title, review, bindings: sessions.map((s) => s.bindingId) }))
  return { stored: json(await tb.storedBoard()), revision: read.revision, tasks }
}
/** The marks of the side effects: bridge calls (connector) and notices (wakes included). */
const marks = async (tb) => ({ bridge: await tb.call('coreBridgeCount'), notices: await tb.noticeMark() })
async function assertNothingHappened(tb, before, from, label) {
  // While something is attached the board lists its sessions on a timer of its own, which a slow run meets in this window.
  // Only that timer's own listing is left out, by its origin: whatever a forced call causes, a listing too, still fails.
  assert.deepEqual(withoutPoll(await tb.call('coreBridgeCalls', { from: from.bridge })), [], label + ': no connector call')
  assert.deepEqual(await tb.notices(from.notices), [], label + ': no notice or wake')
  assert.deepEqual(await boardState(tb), before, label + ': the board is unchanged')
}

/** Each row [label, tool, args, as] refused not-manager with nothing changed, per call and again after a quiet spell. */
async function forcedRefusals(tb, rows) {
  const [initial, start] = [await boardState(tb), await marks(tb)]
  await inputs(rows, async (label, name, args, as) => {
    const [before, from] = [await boardState(tb), await marks(tb)]
    const out = await forced(tb, name, args, as)
    assert.deepEqual([out?.ok, out?.code], [false, B01.code.notManager], json(out))
    await assertNothingHappened(tb, before, from, label)
  })
  await tb.quiet()
  await assertNothingHappened(tb, initial, start, 'after all forced calls')
}

row(world, 'B01-1', 'main and task roles', 'main creates a Project and retitles a task (read shows both); only main sees the taskboard management tools (the task scope sees only its own step tool of those names); task Sessions and wrongly routed main setups get no management tool; the task table registers only the own-card read (B02), the own block (B03), the own submit (L02), the own watch (A02), the own append (B06), the own report (U12), the request to its Project (PS1-WORKER) and the own step (B07)', async (tb) => {
  const s = await scene(tb)
  const name = FIXTURE.name('b01 project')
  const project = await tb.createProject(name)
  const title = FIXTURE.title('b01 retitled')
  await tb.ok(TOOL.update, { id: s.b, title })
  const read = await tb.read()
  assert.ok(read.projects.some((p) => p.id === project.id && p.name === name), 'the new Project: ' + json(read.projects))
  assert.equal(read.tasks.find((t) => t.id === s.b)?.title, title)

  assert.deepEqual(await visibleTools(tb, tb.manager), visibility(true), 'main manages the board')
  const taskVisibility = Object.fromEntries(TOOLS.map((name) => [name, name === B01.ownStep]))
  for (const [label, sessionId] of [['task A', s.taskA], ['task R', s.taskR]]) assert.deepEqual(await visibleTools(tb, sessionId), taskVisibility, label + ' has only its own step among those names')
  const roles = await tb.call('coreTaskRoles')
  assert.ok(roles.taskSetups.length > 0 && roles.taskSetups.every((id) => id === PLUGIN_ID), 'task setups under the board\'s id: ' + json(roles))
  assert.deepEqual([...new Set(roles.taskTools)].sort(), [B01.ownRead, B01.ownBlock, B01.ownSubmit, B01.ownWatch, B01.ownAppend, B01.askProject, B01.giveUp, B01.ownReport, B01.ownStep].sort(), 'the task table registers only B02\'s own-card read, B03\'s own block, L02\'s own submit, A02\'s own watch, B06\'s own append, U12\'s own report, PS1-WORKER\'s request to its Project and give-up and B07\'s own step: ' + json(roles.taskTools))

  // No main-identity control here: a second main would take over the board's one manager for the later rows (B01-4
  // shows the same setup mounting the ten tools for the main identity).
  await inputs([['a task identity', (sessionId) => ({ role: B01.role.task, sessionId, taskId: s.a })], ['no identity', () => null]], async (label, identityOf) => {
    const sessionId = await tb.session()
    await tb.call('coreSetupAs', { sessionId, identity: identityOf(sessionId) })
    assert.deepEqual(await visibleTools(tb, sessionId), visibility(false))
  })
})

row(world, 'B01-2', 'forced update', 'DT: a task forces main\'s taskboard_update to drop or approve itself or change B (with and without its taskId), and every main tool: not-manager, no write, stop, release, close or notice', async (tb) => {
  const s = await scene(tb)
  const own = { [s.taskA]: s.a, [s.taskR]: s.r }
  const attempts = [
    ['A drops itself', { id: s.a, status: STATUS.dropped }, s.taskA],
    ['A marks itself done', { id: s.a, status: STATUS.done }, s.taskA],
    ['A retitles B', { id: s.b, title: FIXTURE.title('b01 hijacked') }, s.taskA],
    ['A drops B', { id: s.b, status: STATUS.dropped }, s.taskA],
    ['R (awaiting review) approves itself', { id: s.r, status: STATUS.done }, s.taskR],
    ['R (awaiting review) drops itself', { id: s.r, status: STATUS.dropped }, s.taskR],
  ]
  const rows = attempts.flatMap(([label, args, as]) => [
    [label, TOOL.update, args, as],
    [label + ' with its own taskId', TOOL.update, { ...args, taskId: own[as] }, as],
  ])
  const bare = TOOLS.map((name) => ['A calls ' + name + ' {taskId}', name, { taskId: s.a }, s.taskA])
  await forcedRefusals(tb, [...rows, ...bare])
  assert.equal((await tb.task(s.a)).status, STATUS.inProgress)
  assert.equal((await tb.task(s.r)).status, STATUS.awaitingReview)
})

row(world, 'B01-3', 'forced attach', 'A with its own taskId forces main\'s taskboard_attach of B\'s worker or an unassigned session, and detach of B\'s and its own binding: not-manager, zero connector calls, versions and bindings unchanged', async (tb) => {
  const s = await scene(tb)
  const target = TARGET.a.targetId
  await forcedRefusals(tb, [
    ['attach B\'s worker to A', TOOL.attach, { taskId: s.a, sessionId: s.workerB, target }, s.taskA],
    ['attach an unassigned session to A', TOOL.attach, { taskId: s.a, sessionId: s.free, target }, s.taskA],
    ['detach B\'s binding', TOOL.detach, { taskId: s.b, bindingId: s.bindingB }, s.taskA],
    ['detach A\'s own binding', TOOL.detach, { taskId: s.a, bindingId: s.bindingA }, s.taskA],
  ])
  for (const [id, sessionId] of [[s.a, s.workerA], [s.b, s.workerB]]) assert.ok(sessionOf(await tb.task(id), sessionId), 'still bound: ' + id)
})

// ---------------------------------------------------------------------------------------- the row over a fake host (R1)

// Not awaitable and converting to '' (a member read as text), so the stand-in neither hangs nor throws.
const member = (key) => (typeof key === 'symbol' || key === 'then' ? undefined : key === 'toString' || key === 'valueOf' ? () => '' : inert)
/** A stand-in for any host member the fake host does not model: every read, call or construction answers itself. */
const inert = new Proxy(function () {}, { get: (_, key) => member(key), apply: () => inert, construct: () => inert })
/** `own` with every other member an inert stand-in. */
const withInert = (own) => new Proxy(own, { get: (target, key) => (key in target ? target[key] : member(key)) })
/** An Agent's scope that records the tools registered in it. */
function recordingScope() {
  const names = []
  return { scope: withInert({ tools: { register(definition) { names.push(definition?.name); return () => {} } } }), names }
}
/** Runs every setup of the board in `setups` on a fresh scope with `identity`: the tool names it registered, any error. */
async function runBoardSetups(setups, identity) {
  const { scope, names } = recordingScope()
  const agent = withInert({ id: identity?.sessionId ?? DATA.session.other })
  let error
  for (const { pluginId, fn } of setups) {
    if (pluginId !== PLUGIN_ID) continue
    try { await fn(scope, agent, identity) } catch (thrown) { error = thrown }
  }
  return { names: names.sort(), error }
}
const MAIN = Object.freeze({ role: B01.role.main, sessionId: DATA.session.main })
const TASK = Object.freeze({ role: B01.role.task, sessionId: DATA.session.task, taskId: DATA.missingTask })

/** A core whose members are chosen by the row; it records task setups and taskTools.register calls. */
function roleCore({ taskSetup, taskTools }) {
  const rec = { taskSetups: [], taskTools: [] }
  const manager = { sessionId: () => DATA.session.main }
  if (taskSetup) manager[CORE.registerTaskSetup] = (pluginId, fn) => { rec.taskSetups.push({ pluginId, fn }); return () => {} }
  const member = taskTools ? { [CORE.taskTools]: { register: (tools, definition) => { rec.taskTools.push(definition?.name); return tools.register(definition) } } } : {}
  return { rec, core: fakeCore(member, { manager }) }
}
async function boundRow(t, members) {
  const host = fakeHost()
  const { rec, core } = roleCore(members)
  host.provide(core.instance)
  await applyRow(t, host)
  await settle()
  assert.ok(core.setups > 0, 'the board binds and registers its main setup')
  assert.deepEqual(host.warnings, [])
  return { rec, core }
}

for (const [label, members] of [
  ['both members', { taskSetup: true, taskTools: true }],
  ['registerTaskSetup only', { taskSetup: true, taskTools: false }],
  ['taskTools only', { taskSetup: false, taskTools: true }],
  ['neither member', { taskSetup: false, taskTools: false }],
]) {
  test('B01-4 EP core with ' + label + ': the board binds and main\'s setup with the main identity registers exactly the manager tools plus set_project_icon', async (t) => {
    const { rec, core } = await boundRow(t, members)
    const main = await runBoardSetups(core.mainSetups, MAIN)
    assert.equal(main.error, undefined, 'main setup: ' + main.error?.stack)
    // set_project_icon (docs/project-icon.md) is main's own-identity tool beside the board tools; it answers its own codes.
    assert.deepEqual(main.names, [...TOOLS, SET_PROJECT_ICON].sort())
    if (!(members.taskSetup && members.taskTools)) return
    assert.ok(rec.taskSetups.length > 0 && rec.taskSetups.every(({ pluginId }) => pluginId === PLUGIN_ID), 'task setups under the board\'s id: ' + json(rec.taskSetups.map((s) => s.pluginId)))
    const task = await runBoardSetups(rec.taskSetups, TASK)
    const own = [B01.ownRead, B01.ownBlock, B01.ownSubmit, B01.ownWatch, B01.ownAppend, B01.askProject, B01.giveUp, B01.ownReport, B01.ownStep].sort()
    assert.deepEqual([task.names, [...rec.taskTools].sort()], [own, own], 'the task table registers only the own read, own block, own submit, own watch, own append, own report, request to its Project and own step')
  })
}

test('B01-4 EP identity: main\'s setup with any identity whose role is not main registers no tool', async (t) => {
  const { core } = await boundRow(t, { taskSetup: true, taskTools: true })
  await inputs([
    ['no identity', undefined], ['null', null], ['an empty record', {}], ['a task identity', TASK],
    ['role Main', { ...MAIN, role: 'Main' }], ['role " main"', { ...MAIN, role: ' ' + B01.role.main }], ['the string main', B01.role.main],
  ], async (label, identity) => assert.deepEqual((await runBoardSetups(core.mainSetups, identity)).names, []))
})

// ------------------------------------------------------------------------------------- the task-entry guard (R4)

/** A harmless operation counting its runs; `run` answers its own value (default: one fixed record). */
function counting({ fields = DATA.op.fields, run } = {}) {
  const calls = []
  const value = { ok: true, fbtest: DATA.op.name }
  const operation = { ...DATA.op, fields, run(service, args) { calls.push({ service, args }); return run ? run(service, args) : value } }
  return { calls, value, operation }
}
/** One v4 board with tasks `own` and `other`, and the entry of `operation` for a task Session bound (by identity) to `own`. */
async function guarded(t, operation) {
  const w = await v4World(t)
  const own = await w.addOne(FIXTURE.title('b01 own'))
  const other = await w.addOne(FIXTURE.title('b01 other'))
  const agent = Object.freeze({ id: DATA.session.task })
  const identity = Object.freeze({ role: B01.role.task, sessionId: agent.id, taskId: own })
  const entries = taskEntries({ service: w.service, agent, identity }, [operation])
  assert.equal(entries.length, 1)
  return { w, own, other, agent, entry: entries[0] }
}
const execOf = (agent) => ({ callId: DATA.callId, rootCallId: DATA.callId, agent, signal: new AbortController().signal })
/** execute's answer; a throw fails the case (a board refusal is returned, never thrown). */
async function execute(entry, args, exec) {
  try { return await entry.execute(args, exec) } catch (error) { return assert.fail('execute threw: ' + (error?.code ?? '') + ' ' + error?.message) }
}
/** `args` is refused {code, field?} before run, with no commit and no notice. */
async function assertRefused(g, calls, args, exec, code, field) {
  const [commits, notices, runs] = [g.w.commits.length, g.w.notices.length, calls.length]
  const out = await execute(g.entry, args, exec)
  assert.deepEqual([out?.ok, out?.code], [false, code], json(out))
  if (field !== undefined) assert.equal(out.field, field, json(out))
  assert.equal(calls.length, runs, 'run was called: ' + json(calls.slice(runs).map((c) => c.args)))
  assert.deepEqual([g.w.commits.length, g.w.notices.length], [commits, notices], 'no commit, no notice')
}
/** `args` reaches run once with exactly `expected`; the entry answers run's value unchanged. */
async function assertRuns(g, counter, args, exec, expected) {
  counter.calls.length = 0
  const out = await execute(g.entry, args, exec)
  assert.equal(counter.calls.length, 1, 'run once: ' + json(out))
  assert.equal(counter.calls[0].service, g.w.service, 'run gets the board service')
  assert.deepEqual(counter.calls[0].args, expected)
  assert.equal(out, counter.value, 'run\'s value unchanged')
}

test('B01-5: TASK_OPERATIONS is frozen and holds only B02\'s taskboard_read_own, B03\'s taskboard_block_own, L02\'s taskboard_submit_own, A02\'s taskboard_watch_own, B06\'s taskboard_append_own, U12\'s taskboard_report_own and B07\'s taskboard_step; the default table gives a task those entries', async (t) => {
  const w = await v4World(t)
  assert.ok(Object.isFrozen(TASK_OPERATIONS))
  const own = [B01.ownRead, B01.ownBlock, B01.ownSubmit, B01.ownWatch, B01.ownAppend, B01.askProject, B01.giveUp, B01.ownReport, B01.ownStep].sort()
  assert.deepEqual(TASK_OPERATIONS.map((op) => op.name).sort(), own)
  assert.deepEqual(taskEntries({ service: w.service, agent: { id: DATA.session.task }, identity: TASK }).map((e) => e.name).sort(), own)
})

test('B01-6 EP: an operation declaring taskId or id, or whose fields are not a record, is a TypeError, alone or beside a valid one', async (t) => {
  const w = await v4World(t)
  const context = { service: w.service, agent: { id: DATA.session.task }, identity: TASK }
  const reserved = B01.reserved.map((name) => [name, { ...DATA.op.fields, [name]: DATA.note }])
  const notRecords = [['fields null', null], ['fields an array', [DATA.note]], ['fields a string', DATA.note], ['fields missing', undefined]]
  await inputs([...reserved, ...notRecords].flatMap(([label, fields]) => {
    const bad = { ...counting().operation, fields }
    return [[label + ' alone', [bad]], [label + ' after a valid operation', [counting().operation, bad]]]
  }), async (label, operations) => assert.throws(() => taskEntries(context, operations), TypeError))
})

test('B01-7 DT: the four checks run in order (agent, taskId, extra key, closing status), all before run', async (t) => {
  const counter = counting()
  const g = await guarded(t, counter.operation)
  const agents = { own: g.agent, other: Object.freeze({ id: DATA.session.other }), none: undefined }
  const taskIds = { own: g.own, other: g.other, missing: undefined }
  const argsOf = (taskId, extra, status) => ({
    ...(taskIds[taskId] === undefined ? {} : { taskId: taskIds[taskId] }), note: DATA.note,
    ...(extra ? { [extra]: g.other } : {}), ...(status ? { status } : {}),
  })
  // [label, agent, taskId, extra key, status, code, field]; code null: passes every check and runs.
  await inputs([
    ['another agent, every other check failing too', 'other', 'other', 'asManager', STATUS.done, B01.code.notOwned],
    ['another agent, all else valid', 'other', 'own', null, null, B01.code.notOwned],
    ['no agent', 'none', 'own', null, null, B01.code.notOwned],
    ['own agent, a foreign taskId with an extra key and done', 'own', 'other', 'id', STATUS.done, B01.code.notOwned],
    ['own agent, no taskId', 'own', 'missing', null, null, B01.code.notOwned],
    ['own taskId, extra id and done', 'own', 'own', 'id', STATUS.done, B01.code.invalidInput, 'id'],
    ['own taskId, extra role and dropped', 'own', 'own', 'role', STATUS.dropped, B01.code.invalidInput, 'role'],
    ['own taskId, done', 'own', 'own', null, STATUS.done, B01.code.selfClose, B01.field.status],
    ['own taskId, dropped', 'own', 'own', null, STATUS.dropped, B01.code.selfClose, B01.field.status],
    ['own taskId, awaiting_review', 'own', 'own', null, STATUS.awaitingReview, null],
    ['own taskId, no status', 'own', 'own', null, null, null],
  ], async (label, agent, taskId, extra, status, code, field) => {
    const args = argsOf(taskId, extra, status)
    if (code !== null) return assertRefused(g, counter.calls, args, execOf(agents[agent]), code, field)
    return assertRuns(g, counter, args, execOf(agents[agent]), { taskId: g.own, note: DATA.note, ...(status ? { status } : {}) })
  })
  await assertRefused(g, counter.calls, { taskId: g.own }, undefined, B01.code.notOwned)
})

test('B01-8 BVA/EP: taskId must be exactly the identity\'s; only taskId and declared fields pass; closing statuses refused, others run with exactly the passed fields', async (t) => {
  const counter = counting()
  const g = await guarded(t, counter.operation)
  const exec = execOf(g.agent)
  assert.equal(g.entry.name, DATA.op.name)
  assert.equal(typeof g.entry.description, 'string')
  assert.equal(typeof g.entry.execute, 'function')
  for (const field of Object.keys(DATA.op.fields)) assert.ok(Object.hasOwn(g.entry.parameters?.properties ?? {}, field), 'declares ' + field + ': ' + json(g.entry.parameters))

  const own = g.own
  await inputs([
    ['empty', ''], ['blank', ' '], ['tab', '\t'], ['trailing space', own + ' '], ['leading space', ' ' + own],
    ['upper case', own.toUpperCase()], ['one character short', own.slice(0, -1)], ['one character long', own + '0'],
    ['another task', g.other], ['a number', 42], ['null', null], ['a record', { taskId: own }], ['an array', [own]],
  ], (label, taskId) => assertRefused(g, counter.calls, { taskId, note: DATA.note }, exec, B01.code.notOwned))
  await assertRefused(g, counter.calls, {}, exec, B01.code.notOwned)

  await inputs(B01.extraKeys.map((key) => [key]), (key) => assertRefused(g, counter.calls, { taskId: own, [key]: g.other }, exec, B01.code.invalidInput, key))
  await inputs(B01.selfClose.map((status) => [status]), (status) => assertRefused(g, counter.calls, { taskId: own, status }, exec, B01.code.selfClose, B01.field.status))
  await inputs(B01.passing.map((status) => [status]), (status) => assertRuns(g, counter, { taskId: own, status }, exec, { taskId: own, status }))
  await assertRuns(g, counter, { taskId: own }, exec, { taskId: own })
  await assertRuns(g, counter, { taskId: own, note: DATA.note, status: STATUS.blocked, review: AUTHORED.review }, exec, { taskId: own, note: DATA.note, status: STATUS.blocked, review: AUTHORED.review })

  // status undeclared: it is just another extra key.
  const { status: _status, ...noStatus } = DATA.op.fields
  const plain = counting({ fields: noStatus })
  const h = await guarded(t, plain.operation)
  await inputs([STATUS.done, STATUS.awaitingReview].map((status) => [status]), (status) => assertRefused(h, plain.calls, { taskId: h.own, status }, execOf(h.agent), B01.code.invalidInput, B01.field.status))
})

test('B01-9: a board refusal run throws is returned as the main tools\' refusal value; a record passed as a JSON string is decoded', async (t) => {
  const update = { id: DATA.missingTask, title: FIXTURE.title('b01 nowhere') }
  const refusing = counting({ run: (service) => service.update(update) })
  const g = await guarded(t, refusing.operation)
  const expected = await answer(() => g.w.service.update(update))
  assert.equal(expected?.ok, false, 'precondition: the board refuses ' + json(expected))
  assert.deepEqual(await execute(g.entry, { taskId: g.own }, execOf(g.agent)), expected)

  const decoding = counting()
  const h = await guarded(t, decoding.operation)
  await assertRuns(h, decoding, { taskId: h.own, review: json(AUTHORED.review), note: DATA.note }, execOf(h.agent), { taskId: h.own, review: AUTHORED.review, note: DATA.note })
})

test('B01-10 ST: with core\'s S02 guard in front, a missing or foreign taskId is refused before the board guard; the own taskId reaches it', async (t) => {
  const counter = counting()
  const g = await guarded(t, counter.operation)
  const port = g.w.service.taskPort
  assert.equal((await port.bindTaskSession({ taskId: g.own, taskSessionId: g.agent.id })).ok, true, 'precondition: bound')
  const tools = []
  const registry = { register: (definition) => { tools.push(definition); return () => {} } }
  registry.register(guardTaskTool(g.entry, (sessionId) => port.taskIdForSession(sessionId)))
  const [chained] = tools
  const exec = execOf(g.agent)
  await inputs([
    ['no taskId', { note: DATA.note }, exec, TASK_TOOL.refusal.required],
    ['a foreign taskId', { taskId: g.other, note: DATA.note }, exec, TASK_TOOL.refusal.notOwned],
    ['the own taskId from an unbound Agent', { taskId: g.own }, execOf({ id: DATA.session.other }), TASK_TOOL.refusal.notOwned],
  ], async (label, args, callExec, code) => {
    await assert.rejects(chained.execute(args, callExec), (error) => error.code === code)
    assert.equal(counter.calls.length, 0)
  })
  const chain = { ...g, entry: chained }
  await assertRefused(chain, counter.calls, { taskId: g.own, id: g.other }, exec, B01.code.invalidInput, 'id')
  await assertRefused(chain, counter.calls, { taskId: g.own, status: STATUS.dropped }, exec, B01.code.selfClose, B01.field.status)
  await assertRuns(chain, counter, { taskId: g.own, note: DATA.note }, exec, { taskId: g.own, note: DATA.note })
})
