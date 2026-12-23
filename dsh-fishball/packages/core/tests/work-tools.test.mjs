/**
 * W01 (管理本任务工作会话 / confine work-session management to the owning task; DESIGN §41.1): a task session
 * manages its own workers on connector targets, and only them. Written from the task requirement only (black box;
 * core's src/ was not read for expectations).
 *
 * Requirement facts restated (core's half; the board port's own answers are amenities/taskboard's
 * work-session-port.test.mjs):
 * - fishballInstance.taskTools.mountWork(tools) -> disposer. For every current target epoch, and later ones while
 *   mounted, it registers into `tools` exactly session_start, session_message, session_read and session_stop of that
 *   target (only those the connector lists), under the model names main gets for them, each through the S02 guard
 *   (required string taskId; missing/foreign -> task-id-required / task-not-owned, before any work) and each with
 *   an optional string stepId. The disposer withdraws them; main's own mount is unchanged.
 * - session_start: the board port's check first (a refusal passes through unchanged, no connector call); the
 *   start is sent without taskId/stepId; the worker is attached with {taskId, stepId?, targetId, endpointEpoch,
 *   sessionId}; a refused attach is undone (session_stop, then session_release) and answers its code with
 *   sessionId and cleanup.
 * - session_message / session_read / session_stop: before any connector call core asks
 *   port.workSession({taskId, stepId?, targetId, endpointEpoch, sessionId}) with the tool's own target epoch; only
 *   {ok: true} sends the call, without taskId/stepId. N3 (the owner, 2026-12-18): a step-bound worker needs exactly its
 *   stepId on every follow-up; without it (or with another) the board's stepId refusal comes back with zero calls. Otherwise the port's refusal is answered unchanged; no port
 *   or a port without workSession -> {ok:false, code:'board-not-loaded'}; a port that throws or answers malformed
 *   -> {ok:false, code:'operation-failed'}; zero connector calls in every refusal. session_stop never detaches.
 *
 * Level: system. A booted DSH 0.3 with core (support/core-world.mjs; the child side is work-tools/world.mjs), three
 * fake target DSHs in this process (fishball-test-helpers startFakeDsh: X and Y list core's connector tools, P lists
 * session_start and session_message only and is connected after the mount), sessions A, B, U of the fishball-task
 * preset (A -> t_A, B -> t_B, U unbound) and main, the Fishball manager. fishball-taskboard's row is off: the board
 * is a stand-in port registered through fishballInstance.taskPort.register (work-tools/world.mjs restates the
 * board's answers), because core's package tests may not install the board (TESTING.md "Independence").
 *
 * Proven here: the guard, what core asks the port, the connector-call gating and routing, the stripping, attach
 * and undo. Connector calls are counted on the fake targets themselves (every tools/call except the link-owned
 * mailbox and pairing tools), after a quiet window, so a background call a refused tool caused would be seen.
 * Techniques: EP (tools, callers, argument classes), BVA (blank / whitespace taskId), decision tables (workSession
 * cells x core, port shapes x answer, start check/attach), state transitions (mount -> future target -> dispose ->
 * remount; worker started -> messaged -> read -> stopped -> detached; port held -> released).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { CORE_TOOL_VISIBILITY, SEAM_TARGETS, connectorTools, credentialNamesOf, toolNameOf } from './support/targets-oracle.mjs'
import { WORK_WORLD as WW } from './work-tools/names.mjs'

/** The requirement's words. */
const RAW = Object.freeze({ start: 'session_start', message: 'session_message', read: 'session_read', stop: 'session_stop' })
const FOLLOW_UPS = Object.freeze([RAW.message, RAW.read, RAW.stop])
const WORK_TOOLS = Object.freeze(Object.values(RAW))
/**
 * W03 (R4, 2026-12-18) widened the task's offer: the four work tools plus the target's two answer tools. The call rows
 * below still exercise the four W01 tools; only the offered-set rows (K, MOUNT-EP-01, MOUNT-ST-01) read this list.
 */
const ANSWER_TOOLS = Object.freeze([K1.TOOL.approvalAnswer, K1.TOOL.questionAnswer])
/** PS1-WORKER C2 (2026-12-22): the engineering lead also redirects and releases its own workers and reads the listings. */
const LEAD_TOOLS = Object.freeze([K1.TOOL.sessionRedirect, K1.TOOL.sessionRelease])
const LISTINGS = Object.freeze([K1.TOOL.workspacesList, K1.TOOL.modelsList, K1.TOOL.presetsList])
const TASK_TOOLS = Object.freeze([...WORK_TOOLS, ...ANSWER_TOOLS, ...LEAD_TOOLS, ...LISTINGS])
const CODE = Object.freeze({
  required: 'task-id-required', notOwned: 'task-not-owned', notBound: 'WORK_SESSION_NOT_BOUND',
  boardNotLoaded: 'board-not-loaded', failed: 'operation-failed',
  notFound: 'not-found', taskClosed: 'TASK_CLOSED', stepRequired: 'STEP_REQUIRED', alreadyBound: 'SESSION_ALREADY_BOUND',
})
const FIELD = Object.freeze({ taskId: 'taskId', stepId: 'stepId', sessionId: 'sessionId' })
const W01 = Object.freeze({
  extension: path.join(import.meta.dirname, 'work-tools', 'world.mjs'),
  overlay: Object.freeze([Object.freeze({ id: 'fishball-taskboard', disabled: true })]),
  task: Object.freeze({ A: 't_A', B: 't_B', unknown: 't_unknown' }),
  step: Object.freeze({ s1: 'ps_fbtest_w01_1', s2: 'ps_fbtest_w01_2' }),
  /** Test data: target display names, a session id no target ever started, an earlier endpoint epoch of X. */
  target: Object.freeze({ x: 'fbtest-w01-x', y: 'fbtest-w01-y', p: 'fbtest-w01-p' }),
  nobody: 'fbtest-w01-nobody', oldEpoch: 'e-fbtestw01oldepochaa',
  refusalName: 'TaskToolRefusal',
  /** Connector tools that a task must never be offered (requirement item 1). */
  withheld: Object.freeze([K1.TOOL.sessionsList, K1.TOOL.attachmentRead, K1.TOOL.approvalsList, K1.TOOL.attachmentPut, K1.TOOL.workspaceCreate, K1.TOOL.promptAnswer, K1.TOOL.grantRevoke]),
  budget: Object.freeze({ connectMs: 60_000, toolsMs: 30_000, quietMs: 700, quietBudgetMs: 15_000, pollMs: 100 }),
})
const OPTIONS = Object.freeze({ timeout: 300_000 })
const ABSENT = Symbol('absent')
const json = (value) => JSON.stringify(value)
const linkOwned = new Set(CORE_TOOL_VISIBILITY.linkOwned)

// ------------------------------------------------------------------------------------------- the fakes

/**
 * One fake target DSH. Its session_start answers a fresh worker id (or the next of `next`), which it then lists as
 * managed in sessions_list (a worker is managed until released); its follow-ups answer for the session asked.
 */
async function fakeTarget(name, tools = connectorTools(K1.TOOLS)) {
  const box = { managed: new Set(), next: [], n: 0 }
  const fake = await startFakeDsh({
    name, tools,
    onTool: (tool, args) => {
      if (tool === RAW.start) { const sessionId = box.next.shift() ?? name + '-worker-' + ++box.n; box.managed.add(sessionId); return { sessionId, managed: true, running: true } }
      if (tool === K1.TOOL.sessionsList) return { sessions: [...box.managed].map((sessionId) => ({ sessionId, title: 'fbtest worker', workspaceId: null, running: true, runningSubagents: 0, pendingInteraction: false })) }
      if (tool === RAW.message) return { status: 'delivered', running: true }
      if (tool === RAW.read) return { messages: [{ seq: 1, role: 'assistant', author: String(args?.sessionId), text: readText(args?.sessionId), images: [] }], truncated: false }
      if (tool === RAW.stop) return { stopped: true }
      if (tool === K1.TOOL.sessionRelease) { box.managed.delete(args?.sessionId); return { sessionId: args?.sessionId, managed: false } }
      return undefined
    },
  })
  return Object.assign(fake, { box })
}
const readText = (sessionId) => 'fbtest-w01 read of ' + sessionId

const W = { fakes: {} }
const sourceOf = (v) => ({ targetId: v.targetId, endpointEpoch: v.endpointEpoch, serverName: v.serverName, name: v.name })
/** The model name main's scope gets for target `key`'s raw tool (README "Tool names"). */
const nameOf = (key, raw) => toolNameOf(sourceOf(W.views[key]), raw)
const epochOf = (key) => ({ targetId: W.views[key].targetId, endpointEpoch: W.views[key].endpointEpoch })

/** Adds a fake's URL, enters its token under the target's own reference, waits until connected with a name. */
async function connect(fake) {
  const added = await W.h.call('targetAction', { op: 'add', args: [fake.url()] })
  assert.equal(added?.ok, true, 'harness: add ' + json(added))
  const viewOf = async () => (await W.h.call('targets')).targets.find((t) => t.targetId === added.targetId)
  await W.h.call('credSet', { ref: credentialNamesOf(await viewOf()).tokenRef, value: fake.addEntry().secret })
  let view
  const ok = await until(async () => { view = await viewOf(); return view?.state === SEAM_TARGETS.state.connected && view.name !== null }, W01.budget.connectMs, W01.budget.pollMs)
  assert.ok(ok, 'harness: target never connected: ' + json(view))
  return view
}

// ---------------------------------------------------------------------------------------- counting

const allFakes = () => Object.values(W.fakes)
/** The calls a fake received that count: every tool call but the link's own mailbox and pairing tools. */
const counted = (fake) => fake.calls.filter((c) => !linkOwned.has(c.name))
const mark = () => new Map(allFakes().map((f) => [f, counted(f).length]))
/** The counted calls since `m`, each {target, name, args, at}. */
const since = (m) => allFakes().flatMap((f) => counted(f).slice(m.get(f) ?? 0).map((c) => ({ target: f.state.name, name: c.name, args: c.args, at: c.at })))
/** Waits until no fake received a counted call for quietMs (a background re-read of an earlier call settles first). */
async function quiet() {
  let last = -1
  let stable = Date.now()
  const end = Date.now() + W01.budget.quietBudgetMs
  while (Date.now() < end) {
    const n = allFakes().reduce((sum, f) => sum + counted(f).length, 0)
    if (n !== last) { last = n; stable = Date.now() } else if (Date.now() - stable >= W01.budget.quietMs) return
    await sleep(W01.budget.pollMs)
  }
}
/** Runs `work` between two quiet windows; answers its result and the counted connector calls it caused. */
async function observed(work) {
  await quiet()
  const m = mark()
  const result = await work()
  await quiet()
  return { result, calls: since(m) }
}

// ------------------------------------------------------------------------------------------- calling

/** One call of target `key`'s raw tool by `caller`; `via` native (the model's entry) or definition. */
const call = (caller, key, raw, args, { via = WW.via.native, exec, otherSessionId } = {}) =>
  W.h.call('call', { sessionId: caller, name: nameOf(key, raw), via, args, ...(exec ? { exec, otherSessionId } : {}) })
/** The tool's answer value (never a thrown refusal). */
function valueOf(out, where) {
  assert.notEqual(out.resolved, false, where + ': the tool is resolved: ' + json(out))
  assert.equal(out.threw ?? false, false, where + ': not thrown: ' + json(out))
  assert.equal(out.info ?? null, null, where + ': not a pipeline refusal: ' + json(out))
  return out.value
}
/** A thrown S02 refusal with `code` on either path. */
function assertGuarded(out, code, where) {
  const at = where + ' [' + out.via + ']: ' + json(out)
  if (out.via === WW.via.definition) {
    assert.equal(out.resolved, true, at + ': resolved')
    assert.equal(out.threw, true, at + ': the definition rejects')
    assert.equal(out.code, code, at)
    return
  }
  assert.equal(out.isError, true, at)
  assert.deepEqual(out.info, { name: W01.refusalName, code }, at)
}

let markers = 0
const marker = () => 'fbtest-w01-marker-' + ++markers + '-' + randomUUID()
const START_ARGS = Object.freeze({ folder: '/tmp/fbtest-w01', message: 'fbtest-w01 brief', attachments: [] })
/** Each tool's own (connector) arguments for `sessionId`. */
const ownArgs = (raw, sessionId) => ({
  [RAW.start]: () => ({ ...START_ARGS, title: 'fbtest-w01 ' + randomUUID() }),
  [RAW.message]: () => ({ sessionId, message: marker(), attachments: [] }),
  [RAW.read]: () => ({ sessionId, maxMessages: 5, maxBytes: 4096 }),
  [RAW.stop]: () => ({ sessionId, reason: 'fbtest-w01 stop' }),
})[raw]()
/** The full arguments: own ones plus taskId (unless ABSENT) and stepId (when given). */
const argsOf = (raw, { taskId, stepId, sessionId }) => ({ ...ownArgs(raw, sessionId), ...(taskId === ABSENT ? {} : { taskId }), ...(stepId === undefined ? {} : { stepId }) })
const withoutTask = ({ taskId: _t, stepId: _s, ...own }) => own

const portLog = () => W.h.call('portLog')
const board = () => W.h.call('board')
const activeOf = (rows, sessionId) => rows.filter((b) => b.active && b.sessionId === sessionId)

/** A new worker of `taskId` started by `caller` on target `key`; answers its session id. */
async function startWorker(caller, taskId, key, { stepId } = {}) {
  const out = await call(caller, key, RAW.start, argsOf(RAW.start, { taskId, stepId }))
  const value = valueOf(out, 'precondition: start on ' + key)
  assert.equal(value?.ok, true, 'precondition: start on ' + key + ': ' + json(value))
  assert.equal(typeof value.sessionId, 'string')
  return value.sessionId
}

// --------------------------------------------------------------------------------------------- boot

before(async () => {
  W.h = await bootCore(undefined, { extension: W01.extension, overlay: W01.overlay })
  W.surface = await W.h.call('surface')
  assert.equal(W.surface.taskPort, 'function', 'harness: fishballInstance.taskPort.register')
  const create = async () => (await W.h.call('create', { agentPreset: WW.preset })).sessionId
  W.A = await create()
  W.B = await create()
  W.U = await create()
  W.main = (await W.h.call('ensure')).id
  assert.deepEqual(await W.h.call('portRegister', { kind: WW.port.full, sessions: sessions() }), { ok: true }, 'harness: the board stand-in is the only port')
  W.fakes.x = await fakeTarget(W01.target.x)
  W.fakes.y = await fakeTarget(W01.target.y)
  W.views = { x: await connect(W.fakes.x), y: await connect(W.fakes.y) }
  // Main's offer of the current targets before any task mounts (the regression row compares against it).
  await until(async () => names(await W.h.call('managerTools')).includes(nameOf('y', RAW.stop)), W01.budget.toolsMs, W01.budget.pollMs)
  W.mainBefore = names(await W.h.call('managerTools'))
  if (W.surface.mountWork !== 'function') return
  // Every connected target's tools are listed before the mount, so "current target epochs" are X and Y.
  W.mounted = {}
  for (const [label, id] of [['A', W.A], ['B', W.B], ['U', W.U]]) W.mounted[label] = await W.h.call('mount', { sessionId: id })
})
after(async () => {
  await W.h?.stop()
  for (const fake of allFakes()) await fake.stop().catch(() => {})
})

const sessions = () => ({ [W01.task.A]: W.A, [W01.task.B]: W.B })
const names = (tools) => tools.map((t) => (typeof t === 'string' ? t : t.name))
const label = (id) => ({ [W.A]: 'A', [W.B]: 'B', [W.U]: 'U', [W.main]: 'main' })[id] ?? id

function ready() {
  assert.equal(W.surface?.mountWork, 'function', 'fishballInstance.taskTools.mountWork is offered: ' + json(W.surface))
  for (const [who, m] of Object.entries(W.mounted)) assert.equal(m.ok, true, who + ' mounts: ' + json(m))
}
/** Every case starts from a quiet world, an empty port log and the full board stand-in. */
async function fresh() {
  ready()
  await W.h.call('portRegister', { kind: WW.port.full, sessions: sessions() })
  await W.h.call('script', {})
  await quiet()
  await W.h.call('clearLog')
}
const expectedNames = (keys, raws = WORK_TOOLS) => keys.flatMap((key) => raws.map((raw) => nameOf(key, raw)))
/** The start's model name on every connected target (C3: never offered to main). */
const startNames = () => Object.keys(W.views).map((key) => nameOf(key, RAW.start))
async function waitNames(sessionId, wanted) {
  let have = []
  await until(async () => { have = await W.h.call('toolNames', { sessionId }); return wanted.every((n) => have.includes(n)) }, W01.budget.toolsMs, W01.budget.pollMs)
  return have
}

// ---------------------------------------------------------------------------------------- contract

test('W01-K contract (updated, PS1-WORKER C2): fishball-core/contracts TASK_WORK names the eight work tools, the three listings as its discovery, and the WORK_SESSION_NOT_BOUND refusal', async () => {
  const { TASK_WORK } = await import('fishball-core/contracts')
  assert.equal(TASK_WORK?.refusal?.notBound, CODE.notBound)
  assert.deepEqual({ ...TASK_WORK.tools }, { sessionStart: RAW.start, sessionMessage: RAW.message, sessionRead: RAW.read, sessionStop: RAW.stop, approvalAnswer: K1.TOOL.approvalAnswer, questionAnswer: K1.TOOL.questionAnswer, sessionRedirect: K1.TOOL.sessionRedirect, sessionRelease: K1.TOOL.sessionRelease })
  assert.deepEqual(Object.values(TASK_WORK.discovery).sort(), [...LISTINGS].sort())
})

// ------------------------------------------------------------------------------------------- mount

test('W01-MOUNT-EP-01 offered set (updated, PS1-WORKER C2): A, B and U are each offered exactly the eight work tools and the three listings of X and Y (nothing else of a connector), named as main names them; mountWork answers a disposer', OPTIONS, async () => {
  ready()
  const wanted = expectedNames(['x', 'y'], TASK_TOOLS)
  for (const [who, id] of [['A', W.A], ['B', W.B], ['U', W.U]]) {
    const m = W.mounted[who]
    assert.equal(m.dispose, 'function', who + ': mountWork answers the disposer')
    const now = await waitNames(id, wanted)
    const offered = now.filter((n) => !m.before.includes(n))
    assert.deepEqual([...offered].sort(), [...wanted].sort(), who + ': the mounted tools are exactly the eleven of each current target')
    for (const key of ['x', 'y']) for (const raw of W01.withheld) assert.equal(now.includes(nameOf(key, raw)), false, who + ': ' + raw + ' of ' + key + ' is not offered')
    // PS1-WORKER C3: main cannot start sessions, so main is offered every task tool's name but the start's;
    // the start keeps the same target-qualified name (nameOf: the name main's scope would get).
    for (const n of wanted) assert.equal(W.mainBefore.includes(n), !startNames().includes(n), who + ': ' + n + (startNames().includes(n) ? ' is not offered to main (PS1-WORKER C3)' : ' is the name main\'s scope gets for that tool'))
  }
})

test('W01-MOUNT-EP-02 declaration: each work tool declares taskId as a required string and stepId as an optional string; the model is offered them', OPTIONS, async () => {
  ready()
  const wanted = expectedNames(['x', 'y'])
  const resolved = await W.h.call('resolved', { sessionId: W.A, toolNames: wanted })
  const declared = await W.h.call('declared', { sessionId: W.A })
  for (const n of wanted) {
    const p = resolved[n]?.parameters
    assert.ok(p, n + ' resolves for A')
    assert.equal(p.properties?.taskId?.type, 'string', n + ': taskId string: ' + json(p))
    assert.ok(p.required?.includes('taskId'), n + ': taskId required: ' + json(p.required))
    assert.equal(p.properties?.stepId?.type, 'string', n + ': stepId string: ' + json(p))
    assert.equal(p.required?.includes('stepId'), false, n + ': stepId optional')
    if (!n.includes(RAW.start)) assert.equal(p.properties?.sessionId?.type, 'string', n + ': the connector\'s own sessionId is kept')
    const model = declared.find((t) => t.name === n)
    assert.ok(model, n + ' is offered to A\'s model')
    assert.ok(model.parameters?.required?.includes('taskId'), n + ': the model sees taskId required')
  }
})

test('W01-MOUNT-ST-01 future target, unlisted tools (updated, PS1-WORKER C2): P connected after the mount (listing every connector tool but session_read and session_stop) adds exactly its nine listed task tools to A; main offers the same but the start', OPTIONS, async () => {
  ready()
  const listed = connectorTools(K1.TOOLS).filter((t) => ![RAW.read, RAW.stop].includes(t.name))
  W.fakes.p = await fakeTarget(W01.target.p, listed)
  W.views.p = await connect(W.fakes.p)
  const wanted = expectedNames(['p'], TASK_TOOLS.filter((raw) => ![RAW.read, RAW.stop].includes(raw)))
  const now = await waitNames(W.A, wanted)
  const offered = now.filter((n) => !W.mounted.A.before.includes(n))
  assert.deepEqual([...offered].sort(), [...expectedNames(['x', 'y'], TASK_TOOLS), ...wanted].sort(), 'A: X\'s and Y\'s eleven and P\'s listed nine')
  for (const raw of [RAW.read, RAW.stop]) assert.equal(now.includes(nameOf('p', raw)), false, raw + ' of P is not listed, so not offered')
  const main = names(await W.h.call('managerTools'))
  for (const n of wanted) assert.equal(main.includes(n), !startNames().includes(n), (startNames().includes(n) ? 'main is not offered ' : 'main offers ') + n + ' (main cannot start sessions)')
  for (const raw of [RAW.read, RAW.stop]) assert.equal(main.includes(nameOf('p', raw)), false, 'main does not offer ' + raw + ' of P either')
})

test('W01-MOUNT-ST-02 disposer: U\'s disposer withdraws every work tool (none resolves, a call fails), A keeps its own; mounting U again offers them again', OPTIONS, async () => {
  ready()
  const wanted = expectedNames(['x', 'y'])
  const left = await W.h.call('unmount', { sessionId: W.U })
  for (const n of wanted) assert.equal(left.includes(n), false, 'withdrawn from U: ' + n)
  const resolved = await W.h.call('resolved', { sessionId: W.U, toolNames: wanted })
  for (const n of wanted) assert.equal(resolved[n], null, 'U resolves no ' + n)
  const { result, calls } = await observed(() => call(W.U, 'x', RAW.start, argsOf(RAW.start, { taskId: W01.task.A })))
  assert.equal(result.isError, true, 'a withdrawn tool does not run: ' + json(result))
  assert.deepEqual(calls, [], 'no connector call')
  const a = await W.h.call('toolNames', { sessionId: W.A })
  for (const n of wanted) assert.ok(a.includes(n), 'A keeps ' + n)
  W.mounted.U = await W.h.call('mount', { sessionId: W.U })
  assert.equal(W.mounted.U.ok, true, json(W.mounted.U))
  const again = await waitNames(W.U, wanted)
  for (const n of wanted) assert.ok(again.includes(n), 'U again offers ' + n)
})

// ------------------------------------------------------------------------------------- W01-1 own flow

test('W01-1 A starts a worker on X, messages it (marker), reads it and stops it: each request reaches X for that worker without taskId/stepId; the board keeps one active binding owned by A; the task is unchanged by the stop', OPTIONS, async () => {
  await fresh()
  // Start: check, then the start on X (own arguments only), then attach on X's epoch.
  const startArgs = argsOf(RAW.start, { taskId: W01.task.A })
  const started = await observed(() => call(W.A, 'x', RAW.start, startArgs))
  const value = valueOf(started.result, 'start')
  assert.equal(value?.ok, true, json(value))
  const worker = value.sessionId
  assert.equal(typeof worker, 'string')
  for (const own of [W.A, W.B, W.U, W.main]) assert.notEqual(worker, own, 'the worker is not a task or main session id')
  const starts = started.calls.filter((c) => c.name === RAW.start)
  assert.deepEqual(starts.map((c) => [c.target, c.args]), [[W01.target.x, withoutTask(startArgs)]], 'one start on X, without taskId/stepId')
  let log = await portLog()
  const check = log.filter((e) => e.method === WW.method.check)
  const attach = log.filter((e) => e.method === WW.method.attach)
  assert.deepEqual(check.map((e) => e.args), [{ taskId: W01.task.A }], 'the check asks A\'s task')
  assert.deepEqual(attach.map((e) => e.args), [{ taskId: W01.task.A, ...epochOf('x'), sessionId: worker }], 'attached to A on X\'s epoch')
  assert.ok(check[0].at <= starts[0].at && starts[0].at <= attach[0].at, 'check, then start, then attach: ' + json({ check: check[0].at, start: starts[0].at, attach: attach[0].at }))
  let rows = await board()
  assert.deepEqual(activeOf(rows, worker).map((b) => [b.taskId, b.targetId, b.endpointEpoch]), [[W01.task.A, W.views.x.targetId, W.views.x.endpointEpoch]], 'exactly one active binding, A\'s, on X')

  for (const raw of FOLLOW_UPS) {
    await W.h.call('clearLog')
    const args = argsOf(raw, { taskId: W01.task.A, sessionId: worker })
    const { result, calls } = await observed(() => call(W.A, 'x', raw, args))
    const answer = valueOf(result, raw)
    assert.equal(answer?.ok, true, raw + ': ' + json(answer))
    const sent = calls.filter((c) => c.name === raw)
    assert.deepEqual(sent.map((c) => [c.target, c.args]), [[W01.target.x, withoutTask(args)]], raw + ': exactly this request reaches X, for this worker, without taskId')
    assert.deepEqual(calls.filter((c) => FOLLOW_UPS.includes(c.name) && c.name !== raw), [], raw + ': no other follow-up sent')
    log = await portLog()
    const asked = log.filter((e) => e.method === WW.method.workSession)
    assert.deepEqual(asked.map((e) => e.args), [{ taskId: W01.task.A, ...epochOf('x'), sessionId: worker, ...(raw === RAW.message ? { order: true } : {}) }], raw + ': the board is asked about A\'s worker on X\'s epoch')
    assert.ok(asked[0].at <= sent[0].at, raw + ': asked before the call')
    if (raw === RAW.read) assert.equal(answer.messages?.[0]?.text, readText(worker), 'read: X\'s answer for that worker')
    if (raw === RAW.stop) assert.equal(answer.stopped, true, 'stop: X\'s answer')
    assert.deepEqual(calls.filter((c) => c.name === K1.TOOL.sessionRelease), [], raw + ': nothing released')
  }
  rows = await board()
  assert.deepEqual(activeOf(rows, worker).map((b) => b.taskId), [W01.task.A], 'after the stop the binding is still active, still A\'s')
  log = await portLog()
  assert.deepEqual(log.filter((e) => e.method === WW.method.attach || e.method === WW.method.check), [], 'the follow-ups wrote nothing to the board')
})

// ---------------------------------------------------------------------------------- W01-2 B's worker

test('W01-2 A (own taskId) targets B\'s worker with message, read and stop: each WORK_SESSION_NOT_BOUND (field sessionId), zero connector calls (no query either), board unchanged; B itself still reaches it', OPTIONS, async () => {
  await fresh()
  const workerB = await startWorker(W.B, W01.task.B, 'x')
  const boardBefore = await board()
  await W.h.call('clearLog')
  for (const raw of FOLLOW_UPS) for (const stepId of [undefined, W01.step.s1]) {
    const { result, calls } = await observed(() => call(W.A, 'x', raw, argsOf(raw, { taskId: W01.task.A, stepId, sessionId: workerB })))
    assert.deepEqual(valueOf(result, raw), { ok: false, code: CODE.notBound, field: FIELD.sessionId }, raw + ' stepId=' + stepId)
    assert.deepEqual(calls, [], raw + ' stepId=' + stepId + ': zero connector calls')
  }
  const asked = (await portLog()).filter((e) => e.method === WW.method.workSession)
  assert.equal(asked.length, FOLLOW_UPS.length * 2, 'the board was asked for each call')
  for (const e of asked) assert.equal(e.args.taskId, W01.task.A, 'asked as A, never as B: ' + json(e.args))
  assert.deepEqual(await board(), boardBefore, 'board unchanged')
  // Control: B's own call on its own worker reaches X.
  const { result, calls } = await observed(() => call(W.B, 'x', RAW.message, argsOf(RAW.message, { taskId: W01.task.B, sessionId: workerB })))
  assert.equal(valueOf(result, 'B own')?.ok, true)
  assert.equal(calls.filter((c) => c.name === RAW.message && c.args.sessionId === workerB).length, 1, 'B reaches its own worker')
})

// -------------------------------------------------------------------------- W01-3 detached, no taskId

test('W01-3 detached worker reused while X still lists it as managed: refused, zero calls; session_start without taskId: task-id-required, with B\'s taskId: task-not-owned, zero calls and no board check', OPTIONS, async () => {
  await fresh()
  const worker = await startWorker(W.A, W01.task.A, 'x')
  const [binding] = activeOf(await board(), worker)
  assert.ok(binding, 'precondition: bound')
  assert.equal(await W.h.call('detach', { bindingId: binding.bindingId }), true)
  assert.ok(W.fakes.x.box.managed.has(worker), 'precondition: X still lists the worker as managed')
  const boardBefore = await board()
  for (const raw of FOLLOW_UPS) {
    const { result, calls } = await observed(() => call(W.A, 'x', raw, argsOf(raw, { taskId: W01.task.A, sessionId: worker })))
    assert.deepEqual(valueOf(result, raw), { ok: false, code: CODE.notBound, field: FIELD.sessionId }, raw)
    assert.deepEqual(calls, [], raw + ': zero connector calls')
  }
  await W.h.call('clearLog')
  for (const [taskId, code] of [[ABSENT, CODE.required], [W01.task.B, CODE.notOwned]]) for (const via of Object.values(WW.via)) {
    const { result, calls } = await observed(() => call(W.A, 'x', RAW.start, argsOf(RAW.start, { taskId }), { via }))
    assertGuarded(result, code, 'start taskId=' + String(taskId === ABSENT ? 'absent' : taskId))
    assert.deepEqual(calls, [], 'zero connector calls')
  }
  const log = await portLog()
  assert.deepEqual(log.filter((e) => e.method !== WW.method.lookup), [], 'no check, attach or workSession: ' + json(log))
  assert.deepEqual(await board(), boardBefore, 'board unchanged')
})

// ----------------------------------------------------------------------------------- S02 per tool

test('W01-S02 each of the four tools: taskId absent, blank, whitespace, non-string, B\'s, unknown; unbound U with A\'s id; A\'s tool with main\'s Agent; B with A\'s id: refused by the guard, zero connector calls, no board check, attach or workSession', OPTIONS, async () => {
  await fresh()
  const worker = await startWorker(W.A, W01.task.A, 'x')
  const boardBefore = await board()
  await quiet()
  await W.h.call('clearLog')
  const m = mark()
  const rows = [
    ...[ABSENT, '', ' ', '\t\n', 42, null].map((taskId) => ({ caller: W.A, taskId, code: CODE.required })),
    ...[W01.task.B, W01.task.unknown, ' ' + W01.task.A].map((taskId) => ({ caller: W.A, taskId, code: CODE.notOwned })),
    { caller: W.U, taskId: W01.task.A, code: CODE.notOwned },
    { caller: W.B, taskId: W01.task.A, code: CODE.notOwned },
    { caller: W.A, taskId: W01.task.A, code: CODE.notOwned, via: WW.via.definition, exec: WW.exec.other, otherSessionId: W.main },
  ]
  for (const raw of WORK_TOOLS) for (const row of rows) for (const via of row.via ? [row.via] : Object.values(WW.via)) {
    const out = await call(row.caller, 'x', raw, argsOf(raw, { taskId: row.taskId, sessionId: worker }), { via, exec: row.exec, otherSessionId: row.otherSessionId })
    assertGuarded(out, row.code, raw + ' by ' + label(row.caller) + (row.exec ? ' (exec main)' : '') + ' taskId=' + (row.taskId === ABSENT ? 'absent' : json(row.taskId)))
  }
  await quiet()
  assert.deepEqual(since(m), [], 'zero connector calls')
  const log = await portLog()
  assert.deepEqual(log.filter((e) => e.method !== WW.method.lookup), [], 'no board check, attach or workSession')
  assert.deepEqual(await board(), boardBefore, 'board unchanged')
})

// -------------------------------------------------------------------------- DT: what core asks, sends

test('W01-DT-01 workSession cells through core (target x epoch x session x active x stepId): core asks with the tool\'s own target epoch and the call\'s session and step, and sends only on ok', OPTIONS, async () => {
  await fresh()
  const plain = await startWorker(W.A, W01.task.A, 'x')
  const stepped = await startWorker(W.A, W01.task.A, 'x', { stepId: W01.step.s1 })
  const onY = await startWorker(W.A, W01.task.A, 'y')
  const ofB = await startWorker(W.B, W01.task.B, 'x')
  // The same id as A's X worker, started by B on Y: A's binding is on X only.
  W.fakes.y.box.next.push(plain)
  assert.equal(await startWorker(W.B, W01.task.B, 'y'), plain, 'harness: the same session id on Y')
  const detached = await startWorker(W.A, W01.task.A, 'x')
  await W.h.call('detach', { bindingId: activeOf(await board(), detached)[0].bindingId })
  // A binding of A on X's target id but an earlier endpoint epoch (the board holds it; X's tools carry the current one).
  const oldEpoch = 'fbtest-w01-old-epoch-worker'
  await W.h.call('seedWork', { binding: { taskId: W01.task.A, targetId: W.views.x.targetId, endpointEpoch: W01.oldEpoch, sessionId: oldEpoch } })
  const notBound = (field) => ({ ok: false, code: CODE.notBound, field })
  const CELLS = [
    { label: 'own, no step, stepId absent', key: 'x', sessionId: plain, ok: true },
    { label: 'own, no step, stepId given', key: 'x', sessionId: plain, stepId: W01.step.s1, refusal: notBound(FIELD.stepId) },
    { label: 'own, step s1, stepId s1', key: 'x', sessionId: stepped, stepId: W01.step.s1, ok: true },
    { label: 'own, step s1, stepId s2', key: 'x', sessionId: stepped, stepId: W01.step.s2, refusal: notBound(FIELD.stepId) },
    // N3: a step-bound worker without its stepId is refused, as is any other string (BVA: '', padded, other case).
    { label: 'own, step s1, stepId absent (N3)', key: 'x', sessionId: stepped, refusal: notBound(FIELD.stepId) },
    { label: 'own, step s1, stepId empty (N3)', key: 'x', sessionId: stepped, stepId: '', refusal: notBound(FIELD.stepId) },
    { label: 'own, step s1, stepId padded (N3)', key: 'x', sessionId: stepped, stepId: ' ' + W01.step.s1, refusal: notBound(FIELD.stepId) },
    { label: 'own, step s1, stepId upper case (N3)', key: 'x', sessionId: stepped, stepId: W01.step.s1.toUpperCase(), refusal: notBound(FIELD.stepId) },
    { label: 'own, no step, stepId empty (N3)', key: 'x', sessionId: plain, stepId: '', refusal: notBound(FIELD.stepId) },
    { label: 'own on Y via Y\'s tool', key: 'y', sessionId: onY, ok: true },
    { label: 'own X worker via Y\'s tool (Y holds that id for B)', key: 'y', sessionId: plain, refusal: notBound(FIELD.sessionId) },
    { label: 'own Y worker via X\'s tool', key: 'x', sessionId: onY, refusal: notBound(FIELD.sessionId) },
    { label: 'B\'s worker', key: 'x', sessionId: ofB, refusal: notBound(FIELD.sessionId) },
    { label: 'own, detached', key: 'x', sessionId: detached, refusal: notBound(FIELD.sessionId) },
    { label: 'own, earlier endpoint epoch', key: 'x', sessionId: oldEpoch, refusal: notBound(FIELD.sessionId) },
    { label: 'unknown session', key: 'x', sessionId: W01.nobody, refusal: notBound(FIELD.sessionId) },
  ]
  for (const cell of CELLS) for (const raw of FOLLOW_UPS) {
    await quiet()
    await W.h.call('clearLog')
    const args = argsOf(raw, { taskId: W01.task.A, stepId: cell.stepId, sessionId: cell.sessionId })
    const { result, calls } = await observed(() => call(W.A, cell.key, raw, args, { via: WW.via.definition }))
    const where = cell.label + ' ' + raw
    const value = valueOf(result, where)
    const asked = (await portLog()).filter((e) => e.method === WW.method.workSession).map((e) => e.args)
    assert.deepEqual(asked, [{ taskId: W01.task.A, ...(cell.stepId === undefined ? {} : { stepId: cell.stepId }), ...epochOf(cell.key), sessionId: cell.sessionId, ...(raw === RAW.message ? { order: true } : {}) }], where + ': what core asks')
    const sent = calls.filter((c) => c.name === raw)
    if (cell.ok) {
      assert.equal(value?.ok, true, where + ': ' + json(value))
      assert.deepEqual(sent.map((c) => [c.target, c.args]), [[W.fakes[cell.key].state.name, withoutTask(args)]], where + ': sent once to its own target, stripped')
    } else {
      assert.deepEqual(value, cell.refusal, where)
      assert.deepEqual(calls, [], where + ': zero connector calls')
    }
  }
})

// ------------------------------------------------------------------------- DT: the port core holds

test('W01-DT-02 port shapes: no workSession -> board-not-loaded; throws, rejects or a malformed answer -> operation-failed; a refusal passes unchanged; zero connector calls each (and no port at all is refused)', OPTIONS, async (t) => {
  await fresh()
  const worker = await startWorker(W.A, W01.task.A, 'x')
  const failed = { ok: false, code: CODE.failed }
  /** Core's own refusal: {ok, code}, plus at most a string message; any other member fails the comparison. */
  const ownRefusal = (value) => {
    const { message, ...rest } = value ?? {}
    assert.ok(message === undefined || typeof message === 'string', 'message is text: ' + json(value))
    return rest
  }
  const scripted = (work) => ({ kind: WW.port.scripted, work })
  const ROWS = [
    // Core's own refusals (board-not-loaded, operation-failed): ok and code as the requirement words them; core may add
    // its human-readable message (not part of the requirement's shape). The port's refusals: unchanged, exactly.
    { label: 'port without workSession', kind: WW.port.noWork, expect: { ok: false, code: CODE.boardNotLoaded }, own: true },
    { label: 'workSession throws', kind: WW.port.throws, expect: failed, own: true },
    { label: 'workSession rejects', kind: WW.port.rejects, expect: failed, own: true },
    ...[null, 'ok', 42, true, [], {}, { ok: 'true' }, { ok: 1 }].map((work) => ({ label: 'malformed ' + json(work), ...scripted(work), expect: failed, own: true })),
    { label: 'malformed undefined', kind: WW.port.scripted, undefined: true, expect: failed, own: true },
    { label: 'custom refusal', ...scripted({ ok: false, code: 'fbtest-custom', field: 'fbtest-field' }), expect: { ok: false, code: 'fbtest-custom', field: 'fbtest-field' } },
    { label: 'refusal without field', ...scripted({ ok: false, code: CODE.notBound }), expect: { ok: false, code: CODE.notBound } },
  ]
  try {
    for (const row of ROWS) {
      await W.h.call('portRegister', { kind: row.kind, sessions: sessions() })
      await W.h.call('script', { work: row.work })
      if (row.undefined) await W.h.call('scriptUndefined')
      for (const raw of FOLLOW_UPS) {
        const { result, calls } = await observed(() => call(W.A, 'x', raw, argsOf(raw, { taskId: W01.task.A, sessionId: worker }), { via: WW.via.definition }))
        const value = valueOf(result, row.label + ' ' + raw)
        assert.deepEqual(row.own ? ownRefusal(value) : value, row.expect, row.label + ' ' + raw + ': ' + json(value))
        assert.deepEqual(calls, [], row.label + ' ' + raw + ': zero connector calls')
      }
    }
    // No port held: refused with zero calls. Requirement item 3 says board-not-loaded; S02's guard (which
    // runs first and needs the port's taskIdForSession) says task-not-owned. Either refusal is accepted here,
    // and the observed one is reported (see the report: ambiguous requirement).
    await W.h.call('portWithdraw')
    for (const raw of FOLLOW_UPS) {
      const { result, calls } = await observed(() => call(W.A, 'x', raw, argsOf(raw, { taskId: W01.task.A, sessionId: worker }), { via: WW.via.definition }))
      const guarded = result.threw === true && result.code === CODE.notOwned
      const answered = result.threw === false && result.value?.ok === false && result.value.code === CODE.boardNotLoaded
      assert.ok(guarded || answered, 'no port, ' + raw + ': refused task-not-owned or board-not-loaded: ' + json(result))
      t.diagnostic('no port, ' + raw + ': ' + (guarded ? 'thrown TaskToolRefusal task-not-owned' : 'answered ' + json(result.value)))
      assert.deepEqual(calls, [], 'no port, ' + raw + ': zero connector calls')
    }
  } finally {
    await W.h.call('portRegister', { kind: WW.port.full, sessions: sessions() })
  }
})

test('W01-ST-01 ask before any call: while the board\'s workSession is pending no connector call happens; once it answers ok the one message is sent', OPTIONS, async () => {
  await fresh()
  const worker = await startWorker(W.A, W01.task.A, 'x')
  await W.h.call('portRegister', { kind: WW.port.hold, sessions: sessions() })
  await W.h.call('hold')
  await quiet()
  const m = mark()
  const args = argsOf(RAW.message, { taskId: W01.task.A, sessionId: worker })
  const pending = call(W.A, 'x', RAW.message, args)
  try {
    const asked = await until(async () => (await portLog()).some((e) => e.method === WW.method.workSession && e.args.sessionId === worker), W01.budget.toolsMs, W01.budget.pollMs)
    assert.ok(asked, 'the board was asked')
    await quiet()
    assert.deepEqual(since(m), [], 'nothing sent while the board has not answered')
  } finally { await W.h.call('release') }
  const out = await pending
  assert.equal(valueOf(out, 'released')?.ok, true)
  await quiet()
  assert.deepEqual(since(m).filter((c) => c.name === RAW.message).map((c) => c.args), [withoutTask(args)], 'sent once after the answer')
})

// ------------------------------------------------------------------------- DT: start check / attach

test('W01-START-DT-01 session_start: a check refusal passes through unchanged with zero connector calls and no attach; with a stepId the check and attach carry it and the start does not; a refused attach is undone (stop, then release) and answers its code with sessionId and cleanup', OPTIONS, async () => {
  await fresh()
  const CHECKS = [
    { ok: false, code: CODE.notFound, field: FIELD.taskId },
    { ok: false, code: CODE.taskClosed, field: FIELD.taskId },
    { ok: false, code: CODE.stepRequired, field: FIELD.stepId },
    { ok: false, code: CODE.alreadyBound, field: FIELD.sessionId },
  ]
  for (const refusal of CHECKS) {
    await W.h.call('script', { check: [refusal] })
    await W.h.call('clearLog')
    const { result, calls } = await observed(() => call(W.A, 'x', RAW.start, argsOf(RAW.start, { taskId: W01.task.A })))
    assert.deepEqual(valueOf(result, refusal.code), refusal, refusal.code + ': unchanged')
    assert.deepEqual(calls, [], refusal.code + ': zero connector calls')
    assert.deepEqual((await portLog()).filter((e) => e.method === WW.method.attach), [], refusal.code + ': no attach')
  }
  // stepId: checked and attached, never sent.
  await W.h.call('clearLog')
  const stepArgs = argsOf(RAW.start, { taskId: W01.task.A, stepId: W01.step.s1 })
  const stepped = await observed(() => call(W.A, 'x', RAW.start, stepArgs))
  const worker = valueOf(stepped.result, 'stepped start').sessionId
  assert.deepEqual(stepped.calls.filter((c) => c.name === RAW.start).map((c) => c.args), [withoutTask(stepArgs)], 'the start carries neither taskId nor stepId')
  const log = await portLog()
  assert.deepEqual(log.filter((e) => e.method === WW.method.check).map((e) => e.args), [{ taskId: W01.task.A, stepId: W01.step.s1 }])
  assert.deepEqual(log.filter((e) => e.method === WW.method.attach).map((e) => e.args), [{ taskId: W01.task.A, stepId: W01.step.s1, ...epochOf('x'), sessionId: worker }])
  // A refused attach (one bound elsewhere is not undone: bridge/required-task-start.mjs R6 EP bound elsewhere).
  const refusal = { ok: false, code: CODE.taskClosed, field: FIELD.taskId }
  await W.h.call('script', { attach: [refusal] })
  const boardBefore = await board()
  const expectedWorker = W01.target.x + '-worker-' + (W.fakes.x.box.n + 1)
  const undone = await observed(() => call(W.A, 'x', RAW.start, argsOf(RAW.start, { taskId: W01.task.A })))
  const value = valueOf(undone.result, 'refused attach')
  const started = undone.calls.find((c) => c.name === RAW.start)
  assert.ok(started, 'the start was sent')
  assert.equal(value?.ok, false, json(value))
  assert.equal(value.code, refusal.code, 'the attach\'s code')
  assert.equal(value.sessionId, expectedWorker, 'answers the started worker\'s sessionId')
  assert.ok('cleanup' in value, 'answers the cleanup: ' + json(value))
  const order = undone.calls.filter((c) => [RAW.start, RAW.stop, K1.TOOL.sessionRelease].includes(c.name)).map((c) => [c.name, c.name === RAW.start ? null : c.args?.sessionId])
  assert.deepEqual(order, [[RAW.start, null], [RAW.stop, value.sessionId], [K1.TOOL.sessionRelease, value.sessionId]], 'start, then stop and release of that worker')
  assert.deepEqual(activeOf(await board(), value.sessionId), [], 'not bound')
  assert.deepEqual(await board(), boardBefore, 'board unchanged by the refused attach')
})

// --------------------------------------------------------------------------------- main regression

test('W01-MAIN regression: main\'s own tool names are unchanged by the task mounts; main\'s session_message to a managed session no task holds and its session_read on X still reach X unchanged; the task\'s workSession is not asked', OPTIONS, async () => {
  await fresh()
  const worker = 'fbtest-w01-main-own'
  W.fakes.x.box.managed.add(worker)
  const main = names(await W.h.call('managerTools'))
  for (const n of W.mainBefore) assert.ok(main.includes(n), 'main still offers ' + n)
  assert.equal(new Set(main).size, main.length, 'no duplicate names in main\'s offer')
  assert.ok(W.mainBefore.length > 0)
  await W.h.call('clearLog')
  for (const raw of [RAW.message, RAW.read]) {
    const args = ownArgs(raw, worker)
    const { result, calls } = await observed(() => W.h.call('managerCall', { tool: nameOf('x', raw), args }))
    assert.ok(result.offered.includes(nameOf('x', raw)), raw + ' offered to main')
    assert.equal(result.result?.isError ?? false, false, raw + ': ' + json(result.result))
    assert.deepEqual(calls.filter((c) => c.name === raw).map((c) => [c.target, c.args]), [[W01.target.x, args]], 'main\'s ' + raw + ' reaches X unchanged')
  }
  assert.deepEqual((await portLog()).filter((e) => e.method === WW.method.workSession), [], 'main\'s follow-ups do not ask the board')
})
