/**
 * PROJECT_WORK, system level (owner, 2026-12-21; narrowed by the approved PS1-WORKER model, 2026-12-22): every non-Default
 * Project session is offered, on each connected target, exactly session_stop, session_release and sessions_list for its own
 * direct tasks' workers, and no engineering tool (start, message, redirect, read, answers, listings); core wires them as the Project-role setup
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
/** The requirement's Project set (PS1-WORKER C1). */
const PROJECT_TOOLS = Object.freeze([RAW.stop, RAW.release, RAW.list])
const WITHHELD = Object.freeze([RAW.message, RAW.redirect, RAW.read, RAW.workspaces, RAW.models, RAW.presets, K1.TOOL.approvalAnswer, K1.TOOL.questionAnswer, K1.TOOL.workspaceCreate, K1.TOOL.approvalsList, K1.TOOL.attachmentRead, K1.TOOL.attachmentPut])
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
/** Workers the board already holds, one per Project's task (a task's own Session started them; a Project cannot). */
const WORKER = Object.freeze({ a: 'fbtest-pw-worker-a', b: 'fbtest-pw-worker-b' })
const json = (value) => JSON.stringify(value)
const linkOwned = new Set(CORE_TOOL_VISIBILITY.linkOwned)

const W = {}

async function fakeTarget(name) {
  const box = { managed: new Set(Object.values(WORKER)) }
  const fake = await startFakeDsh({
    name, tools: connectorTools(K1.TOOLS),
    onTool: (tool, args) => {
      if (tool === RAW.list) return { sessions: [...box.managed].map((id) => ({ sessionId: id, title: 'fbtest', workspaceId: null, running: true, runningSubagents: 0, pendingInteraction: false })) }
      if (tool === RAW.stop) return { stopped: true }
      if (tool === RAW.release) return { sessionId: args?.sessionId, managed: false }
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
const owners = () => [[WORKER.a, TASK.a], [WORKER.b, TASK.b]].map(([sessionId, taskId]) => ({ targetId: W.view.targetId, endpointEpoch: W.view.endpointEpoch, sessionId, taskId }))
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
  W.fake = await fakeTarget('fbtest-pw-x')
  W.view = await connect(W.fake)
  assert.deepEqual(await W.h.call('pwRegisterPort', board()), { ok: true }, 'harness: the board stand-in')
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

test('PW-SYS-EP-01 offered set: each Project session (A and B) is offered exactly session_stop, session_release and sessions_list under main\'s names, none of the withheld tools; main keeps every listed tool but the start', OPTIONS, async () => {
  const wanted = PROJECT_TOOLS.map(nameOf)
  const everyConnectorName = new Set(connectorTools(K1.TOOLS).map((t) => nameOf(t.name)))
  for (const [who, id] of [['PA', W.PA], ['PB', W.PB]]) {
    const have = await toolsOf(id, wanted)
    const offered = have.filter((n) => everyConnectorName.has(n))
    assert.deepEqual([...offered].sort(), [...wanted].sort(), who + ': exactly the Project tools of the target')
  }
  const main = (await W.h.call('managerTools')).map((t) => t.name)
  for (const raw of [...PROJECT_TOOLS, ...WITHHELD]) assert.ok(main.includes(nameOf(raw)), 'main still offers ' + raw)
  assert.equal(main.includes(nameOf(RAW.start)), false, 'main is not offered the start (C3)')
})

test('PW-SYS-DT-02 foreign tasks: PA\'s stop, release and list for Project B\'s, Default\'s or an unknown task are task-not-in-project with no binding read or connector call', OPTIONS, async () => {
  await toolsOf(W.PA, PROJECT_TOOLS.map(nameOf))
  for (const taskId of [TASK.b, TASK.root, TASK.unknown]) {
    for (const [raw, args] of [[RAW.stop, { sessionId: WORKER.b }], [RAW.release, { sessionId: WORKER.b }], [RAW.list, {}]]) {
      const { result, calls, port } = await observed(() => call(W.PA, raw, { ...args, taskId }))
      refused(result, CODE.notInProject, raw + ' ' + taskId)
      assert.deepEqual(calls, [], raw + ' ' + taskId + ': no connector call')
      assert.deepEqual(port, [], raw + ' ' + taskId + ': no check, attach or workSession')
    }
  }
})

test('PW-SYS-DT-03 stop and release: PA\'s call on its own task\'s worker asks workSession with projectId A and is sent once without task fields; PB cannot reach that worker through its own task (WORK_SESSION_NOT_BOUND, nothing sent)', OPTIONS, async () => {
  await toolsOf(W.PB, PROJECT_TOOLS.map(nameOf))
  for (const raw of [RAW.stop, RAW.release]) {
    const own = await observed(() => call(W.PA, raw, { sessionId: WORKER.a, taskId: TASK.a }))
    assert.equal(valueOf(own.result, 'own ' + raw)?.ok, true, json(own.result))
    assert.deepEqual(own.port.map((e) => [e.method, e.args]), [['workSession', { taskId: TASK.a, targetId: W.view.targetId, endpointEpoch: W.view.endpointEpoch, sessionId: WORKER.a, projectId: PROJECT.a }]])
    assert.deepEqual(own.calls.filter((c) => c.name === raw).map((c) => c.args), [{ sessionId: WORKER.a }], raw + ': sent once, no task field')
    const foreign = await observed(() => call(W.PB, raw, { sessionId: WORKER.a, taskId: TASK.b }))
    refused(foreign.result, CODE.notBound, 'PB on A\'s worker')
    assert.deepEqual(foreign.calls, [], 'nothing sent')
  }
})

test('PW-SYS-EP-02 sessions_list: PA\'s list for its task asks the target for 100 without taskId and shows only that task\'s workers', OPTIONS, async () => {
  for (const [caller, taskId, wanted] of [[W.PA, TASK.a, [WORKER.a]], [W.PB, TASK.b, [WORKER.b]], [W.PA, TASK.a2, []]]) {
    const { result, calls } = await observed(() => call(caller, RAW.list, { taskId }))
    const value = valueOf(result, 'list ' + taskId)
    assert.equal(value?.ok, true, json(value))
    assert.deepEqual(value.sessions.map((s) => s.sessionId), wanted, taskId + ': only its own workers')
    assert.deepEqual(calls.map((c) => [c.name, c.args]), [[RAW.list, { limit: LIST_MAX }]], 'the connector maximum, no taskId')
  }
})

test('PW-SYS-DT-04 caller: PA\'s definitions run with main\'s or PB\'s Agent as the exec are project-not-owned, nothing sent', OPTIONS, async () => {
  for (const [who, execAs] of [['main', W.main], ['PB', W.PB]]) {
    for (const [raw, args] of [[RAW.stop, { sessionId: WORKER.a, taskId: TASK.a }], [RAW.release, { sessionId: WORKER.a, taskId: TASK.a }], [RAW.list, { taskId: TASK.a }]]) {
      const { result, calls, port } = await observed(() => call(W.PA, raw, args, execAs))
      assert.equal(result?.value?.ok, false, who + ' ' + raw + ': ' + json(result))
      assert.equal(result.value.code, CODE.notProject, who + ' ' + raw + ': ' + json(result))
      assert.deepEqual([calls, port], [[], []], who + ' ' + raw + ': nothing asked or sent')
    }
  }
})

test('PW-SYS-ST-01 board changes: the board re-binds Project A to another Session -> PA is project-not-owned; bound again -> allowed; a task moved to B -> PA refused, PB allowed; moved back -> PA allowed', OPTIONS, async () => {
  const list = (caller, taskId) => observed(() => call(caller, RAW.list, { taskId }))
  await W.h.call('pwBind', { projectId: PROJECT.a, sessionId: sessionId() })
  const unbound = await list(W.PA, TASK.a)
  refused(unbound.result, CODE.notProject, 'unbound list')
  assert.deepEqual(unbound.calls, [])
  await W.h.call('pwBind', { projectId: PROJECT.a, sessionId: W.PA })
  const bound = await list(W.PA, TASK.a)
  assert.equal(valueOf(bound.result, 'bound again')?.ok, true, json(bound.result))
  await W.h.call('pwMoveTask', { taskId: TASK.a2, projectId: PROJECT.b })
  refused((await observed(() => call(W.PA, RAW.list, { taskId: TASK.a2 }))).result, CODE.notInProject, 'moved away from A')
  assert.equal(valueOf((await observed(() => call(W.PB, RAW.list, { taskId: TASK.a2 }))).result, 'B owns it now')?.ok, true)
  await W.h.call('pwMoveTask', { taskId: TASK.a2, projectId: PROJECT.a })
  assert.equal(valueOf((await observed(() => call(W.PA, RAW.list, { taskId: TASK.a2 }))).result, 'moved back')?.ok, true)
})
