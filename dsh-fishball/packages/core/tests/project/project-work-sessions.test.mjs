/**
 * PROJECT_WORK, system level (owner, 2026-12-21): every non-Default Project session is offered, on each connected target,
 * the Project work-session tools for its own direct tasks; core wires them as the Project-role setup
 * 'fishball-core-project-work-sessions', whose caller is this very Agent while the board still binds its Session to the
 * Project it was set up for. Written by the test subagent from the requirement only (black box).
 *
 * Level: a booted DSH 0.3 with core (support/core-world.mjs; child side ./project-work/world.mjs), one fake target DSH
 * (fishball-test-helpers startFakeDsh, core's connector tools), two Project sessions PA (Project A) and PB (Project B)
 * opened through DSH's own session controller, and main. fishball-taskboard's row is off; the board is a stand-in port
 * (preset bindings, each task's Project, the work bindings its attach adds) because core's package tests may not install
 * the board (TESTING.md "Independence"). Connector calls are counted on the fake target itself.
 * Techniques: EP (callers: own Agent / another Agent; tasks: own / another Project's / Default's / unknown), decision
 * table (tool class x task's Project), state transitions (the board re-binds the Session; a task moves away and back).
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from '../support/core-world.mjs'
import { CORE_TOOL_VISIBILITY, SEAM_TARGETS, connectorTools, credentialNamesOf, toolNameOf } from '../support/targets-oracle.mjs'

const RAW = Object.freeze({
  start: K1.TOOL.sessionStart, message: K1.TOOL.sessionMessage, redirect: K1.TOOL.sessionRedirect, read: K1.TOOL.sessionRead,
  stop: K1.TOOL.sessionStop, release: K1.TOOL.sessionRelease, list: K1.TOOL.sessionsList,
  workspaces: K1.TOOL.workspacesList, models: K1.TOOL.modelsList, presets: K1.TOOL.presetsList,
})
/** The requirement's Project set as this target lists it (it lists no Watchdog start). */
const PROJECT_TOOLS = Object.freeze(Object.values(RAW))
const WITHHELD = Object.freeze([K1.TOOL.approvalAnswer, K1.TOOL.questionAnswer, K1.TOOL.workspaceCreate, K1.TOOL.approvalsList, K1.TOOL.attachmentRead, K1.TOOL.attachmentPut])
const CODE = Object.freeze({ notProject: 'project-not-owned', notInProject: 'task-not-in-project', notBound: 'WORK_SESSION_NOT_BOUND' })
const LIST_MAX = 100
const PREFIX = 'session-fishball-project-'
const sessionId = () => PREFIX + randomBytes(16).toString('hex')
const PROJECT = Object.freeze({ a: 'p_fbtest_pw_a', b: 'p_fbtest_pw_b', default: 'p_default' })
const TASK = Object.freeze({ a: 't_fbtest_pw_a', a2: 't_fbtest_pw_a2', b: 't_fbtest_pw_b', root: 't_fbtest_pw_root', unknown: 't_fbtest_pw_unknown' })
const BUDGET = Object.freeze({ connectMs: 60_000, toolsMs: 30_000, quietMs: 600, quietBudgetMs: 15_000, pollMs: 100 })
const OPTIONS = Object.freeze({ timeout: 300_000 })
const EXTENSION = path.join(import.meta.dirname, 'project-work', 'world.mjs')
const OVERLAY = Object.freeze([Object.freeze({ id: 'fishball-taskboard', disabled: true })])
const START_ARGS = Object.freeze({ folder: '/tmp/fbtest-pw', message: 'fbtest-pw brief', attachments: [] })
const json = (value) => JSON.stringify(value)
const linkOwned = new Set(CORE_TOOL_VISIBILITY.linkOwned)

const W = {}

async function fakeTarget(name) {
  const box = { managed: new Set(), n: 0 }
  const fake = await startFakeDsh({
    name, tools: connectorTools(K1.TOOLS),
    onTool: (tool, args) => {
      if (tool === RAW.start) { const id = name + '-worker-' + ++box.n; box.managed.add(id); return { sessionId: id, managed: true, running: true } }
      if (tool === RAW.list) return { sessions: [...box.managed].map((id) => ({ sessionId: id, title: 'fbtest', workspaceId: null, running: true, runningSubagents: 0, pendingInteraction: false })) }
      if (tool === RAW.read) return { messages: [], truncated: false }
      if (tool === RAW.workspaces) return { workspaces: [] }
      return undefined
    },
  })
  return Object.assign(fake, { box })
}

async function connect(fake) {
  const added = await W.h.call('targetAction', { op: 'add', args: [fake.url()] })
  assert.equal(added?.ok, true, 'harness: add ' + json(added))
  const viewOf = async () => (await W.h.call('targets')).targets.find((t) => t.targetId === added.targetId)
  await W.h.call('credSet', { ref: credentialNamesOf(await viewOf()).tokenRef, value: fake.addEntry().secret })
  let view
  const ok = await until(async () => { view = await viewOf(); return view?.state === SEAM_TARGETS.state.connected && view.name !== null }, BUDGET.connectMs, BUDGET.pollMs)
  assert.ok(ok, 'harness: target never connected: ' + json(view))
  return view
}

const nameOf = (raw) => toolNameOf({ targetId: W.view.targetId, endpointEpoch: W.view.endpointEpoch, serverName: W.view.serverName, name: W.view.name }, raw)
const counted = () => W.fake.calls.filter((c) => !linkOwned.has(c.name))
async function quiet() {
  let last = -1
  let stable = Date.now()
  const end = Date.now() + BUDGET.quietBudgetMs
  while (Date.now() < end) {
    const n = counted().length
    if (n !== last) { last = n; stable = Date.now() } else if (Date.now() - stable >= BUDGET.quietMs) return
    await sleep(BUDGET.pollMs)
  }
}
/** `work`'s result, the connector calls it caused, and the port calls it made. */
async function observed(work) {
  await quiet()
  await W.h.call('pwClearLog')
  const mark = counted().length
  const result = await work()
  await quiet()
  return { result, calls: counted().slice(mark), port: await W.h.call('pwLog') }
}
const call = (caller, raw, args, execAs) => W.h.call('pwCall', { sessionId: caller, name: nameOf(raw), args, ...(execAs === undefined ? {} : { execAs }) })
function valueOf(out, where) {
  assert.equal(out?.isError ?? false, false, where + ': not a pipeline error: ' + json(out))
  assert.equal(out?.threw, undefined, where + ': not thrown: ' + json(out))
  return out.value
}
function refused(out, code, where) {
  const value = valueOf(out, where)
  assert.equal(value?.ok, false, where + ': ' + json(value))
  assert.equal(value.code, code, where + ': ' + json(value))
}
const owners = () => []
const board = () => ({
  projects: { [PROJECT.a]: W.PA, [PROJECT.b]: W.PB },
  tasks: { [TASK.a]: PROJECT.a, [TASK.a2]: PROJECT.a, [TASK.b]: PROJECT.b, [TASK.root]: PROJECT.default },
  owners: owners(),
})

before(async () => {
  W.h = await bootCore(undefined, { extension: EXTENSION, overlay: OVERLAY })
  W.main = (await W.h.call('ensure')).id
  W.PA = sessionId()
  W.PB = sessionId()
  assert.deepEqual(await W.h.call('pwRegisterPort', board()), { ok: true }, 'harness: the board stand-in')
  W.fake = await fakeTarget('fbtest-pw-x')
  W.view = await connect(W.fake)
  for (const id of [W.PA, W.PB]) {
    const out = await W.h.call('pwOpen', { sessionId: id })
    assert.equal(out?.ok, true, 'harness: open ' + id + ': ' + json(out))
  }
})
after(async () => {
  await W.h?.stop()
  await W.fake?.stop().catch(() => {})
})

async function toolsOf(id, wanted) {
  let have = []
  await until(async () => { have = await W.h.call('pwToolNames', { sessionId: id }); return wanted.every((n) => have.includes(n)) }, BUDGET.toolsMs, BUDGET.pollMs)
  return have
}

test('PW-SYS-EP-01 offered set: each Project session (A and B) is offered exactly the target\'s Project work tools and discovery listings under main\'s names, none of the withheld tools; main keeps its full set', OPTIONS, async () => {
  const wanted = PROJECT_TOOLS.map(nameOf)
  const everyConnectorName = new Set(connectorTools(K1.TOOLS).map((t) => nameOf(t.name)))
  for (const [who, id] of [['PA', W.PA], ['PB', W.PB]]) {
    const have = await toolsOf(id, wanted)
    const offered = have.filter((n) => everyConnectorName.has(n))
    assert.deepEqual([...offered].sort(), [...wanted].sort(), who + ': exactly the Project tools of the target')
  }
  const main = (await W.h.call('managerTools')).map((t) => t.name)
  for (const raw of [...PROJECT_TOOLS, ...WITHHELD]) assert.ok(main.includes(nameOf(raw)), 'main still offers ' + raw)
})

test('PW-SYS-DT-01 own task start: PA\'s session_start for its own task is checked and attached with projectId A, and the target receives it without taskId, stepId or projectId', OPTIONS, async () => {
  await toolsOf(W.PA, [nameOf(RAW.start)])
  const { result, calls, port } = await observed(() => call(W.PA, RAW.start, { ...START_ARGS, title: 'fbtest-pw own', taskId: TASK.a }))
  const value = valueOf(result, 'own start')
  assert.equal(value?.ok, true, json(value))
  W.workerA = value.sessionId
  // Core's own session listing may refresh after a start; only the start itself is this call's.
  const starts = calls.filter((c) => c.name === RAW.start)
  assert.equal(starts.length, 1, 'one start reached the target: ' + json(calls.map((c) => c.name)))
  for (const key of ['taskId', 'stepId', 'projectId']) assert.equal(Object.hasOwn(starts[0].args, key), false, key + ' never reaches the connector')
  assert.deepEqual(port.filter((e) => e.method === 'check').map((e) => e.args), [{ taskId: TASK.a, projectId: PROJECT.a }])
  assert.deepEqual(port.filter((e) => e.method === 'attach').map((e) => e.args), [{ taskId: TASK.a, targetId: W.view.targetId, endpointEpoch: W.view.endpointEpoch, sessionId: W.workerA, projectId: PROJECT.a }])
})

test('PW-SYS-DT-02 foreign tasks: PA\'s start and follow-ups for Project B\'s, Default\'s or an unknown task are task-not-in-project with no port check, binding read or connector call', OPTIONS, async () => {
  for (const taskId of [TASK.b, TASK.root, TASK.unknown]) {
    for (const [raw, args] of [[RAW.start, { ...START_ARGS, title: 'fbtest-pw foreign' }], [RAW.read, { sessionId: W.workerA ?? 'fbtest-pw-none' }], [RAW.list, {}]]) {
      const { result, calls, port } = await observed(() => call(W.PA, raw, { ...args, taskId }))
      refused(result, CODE.notInProject, raw + ' ' + taskId)
      assert.deepEqual(calls, [], raw + ' ' + taskId + ': no connector call')
      assert.deepEqual(port, [], raw + ' ' + taskId + ': no check, attach or workSession')
    }
  }
})

test('PW-SYS-DT-03 follow-ups: PA reads its own task\'s worker (workSession with projectId A, sent without task fields); PB cannot reach that worker through its own task (WORK_SESSION_NOT_BOUND, nothing sent)', OPTIONS, async () => {
  assert.ok(W.workerA, 'precondition: PW-SYS-DT-01 started a worker')
  const own = await observed(() => call(W.PA, RAW.read, { sessionId: W.workerA, taskId: TASK.a }))
  assert.equal(valueOf(own.result, 'own read')?.ok, true, json(own.result))
  assert.deepEqual(own.port.map((e) => [e.method, e.args]), [['workSession', { taskId: TASK.a, targetId: W.view.targetId, endpointEpoch: W.view.endpointEpoch, sessionId: W.workerA, projectId: PROJECT.a }]])
  const reads = own.calls.filter((c) => c.name === RAW.read)
  assert.equal(reads.length, 1, 'one read sent')
  for (const key of ['taskId', 'stepId', 'projectId']) assert.equal(Object.hasOwn(reads[0].args, key), false, key + ' never reaches the connector')
  await toolsOf(W.PB, [nameOf(RAW.read)])
  const foreign = await observed(() => call(W.PB, RAW.read, { sessionId: W.workerA, taskId: TASK.b }))
  refused(foreign.result, CODE.notBound, 'PB on A\'s worker')
  assert.deepEqual(foreign.calls, [], 'nothing sent')
})

test('PW-SYS-EP-02 sessions_list: PA\'s list for its task asks the target for 100 without taskId and shows only that task\'s workers', OPTIONS, async () => {
  assert.ok(W.workerA, 'precondition: PW-SYS-DT-01 started a worker')
  const other = await observed(() => call(W.PB, RAW.start, { ...START_ARGS, title: 'fbtest-pw B worker', taskId: TASK.b }))
  const workerB = valueOf(other.result, 'PB start')?.sessionId
  assert.equal(typeof workerB, 'string', json(other.result))
  for (const [caller, taskId, wanted] of [[W.PA, TASK.a, [W.workerA]], [W.PB, TASK.b, [workerB]], [W.PA, TASK.a2, []]]) {
    const { result, calls } = await observed(() => call(caller, RAW.list, { taskId }))
    const value = valueOf(result, 'list ' + taskId)
    assert.equal(value?.ok, true, json(value))
    assert.deepEqual(value.sessions.map((s) => s.sessionId), wanted, taskId + ': only its own workers')
    assert.deepEqual(calls.map((c) => [c.name, c.args]), [[RAW.list, { limit: LIST_MAX }]], 'the connector maximum, no taskId')
  }
})

test('PW-SYS-EP-03 discovery: PA\'s workspaces_list needs no task and reaches the target as is', OPTIONS, async () => {
  const { result, calls, port } = await observed(() => call(W.PA, RAW.workspaces, {}))
  assert.equal(valueOf(result, 'workspaces_list')?.ok, true, json(result))
  assert.deepEqual(calls.map((c) => [c.name, c.args]), [[RAW.workspaces, {}]])
  assert.deepEqual(port, [])
})

test('PW-SYS-DT-04 caller: PA\'s definitions run with main\'s or PB\'s Agent as the exec are project-not-owned, nothing sent', OPTIONS, async () => {
  for (const [who, execAs] of [['main', W.main], ['PB', W.PB]]) {
    for (const [raw, args] of [[RAW.start, { ...START_ARGS, title: 'fbtest-pw hijack', taskId: TASK.a }], [RAW.workspaces, {}], [RAW.list, { taskId: TASK.a }]]) {
      const { result, calls, port } = await observed(() => call(W.PA, raw, args, execAs))
      assert.equal(result?.value?.ok, false, who + ' ' + raw + ': ' + json(result))
      assert.equal(result.value.code, CODE.notProject, who + ' ' + raw + ': ' + json(result))
      assert.deepEqual([calls, port], [[], []], who + ' ' + raw + ': nothing asked or sent')
    }
  }
})

test('PW-SYS-ST-01 board changes: the board re-binds Project A to another Session -> PA is project-not-owned; bound again -> allowed; a task moved to B -> PA refused, PB allowed; moved back -> PA allowed', OPTIONS, async () => {
  const read = (caller, taskId) => observed(() => call(caller, RAW.workspaces, {})).then(async (d) => ({ discovery: d, list: await observed(() => call(caller, RAW.list, { taskId })) }))
  await W.h.call('pwBind', { projectId: PROJECT.a, sessionId: sessionId() })
  const unbound = await read(W.PA, TASK.a)
  refused(unbound.discovery.result, CODE.notProject, 'unbound discovery')
  refused(unbound.list.result, CODE.notProject, 'unbound list')
  assert.deepEqual([unbound.discovery.calls, unbound.list.calls], [[], []])
  await W.h.call('pwBind', { projectId: PROJECT.a, sessionId: W.PA })
  const bound = await read(W.PA, TASK.a)
  assert.equal(valueOf(bound.list.result, 'bound again')?.ok, true, json(bound.list.result))
  await W.h.call('pwMoveTask', { taskId: TASK.a2, projectId: PROJECT.b })
  refused((await observed(() => call(W.PA, RAW.list, { taskId: TASK.a2 }))).result, CODE.notInProject, 'moved away from A')
  assert.equal(valueOf((await observed(() => call(W.PB, RAW.list, { taskId: TASK.a2 }))).result, 'B owns it now')?.ok, true)
  await W.h.call('pwMoveTask', { taskId: TASK.a2, projectId: PROJECT.a })
  assert.equal(valueOf((await observed(() => call(W.PA, RAW.list, { taskId: TASK.a2 }))).result, 'moved back')?.ok, true)
})

test('PW-SYS-EP-04 regression: main\'s session_start for a Default task is checked and attached without projectId', OPTIONS, async () => {
  await toolsOf(W.main, [nameOf(RAW.start)])
  const { result, port } = await observed(() => call(W.main, RAW.start, { ...START_ARGS, title: 'fbtest-pw root', taskId: TASK.root }))
  const value = valueOf(result, 'main start')
  assert.equal(value?.ok, true, json(value))
  assert.deepEqual(port.filter((e) => e.method === 'check').map((e) => e.args), [{ taskId: TASK.root }])
  assert.deepEqual(port.filter((e) => e.method === 'attach').map((e) => e.args), [{ taskId: TASK.root, targetId: W.view.targetId, endpointEpoch: W.view.endpointEpoch, sessionId: value.sessionId }])
})