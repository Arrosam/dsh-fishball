/**
 * W02 (拦截失效目标 / reject stale target authority; DESIGN §41.1 W02 row, task W02): an operation that looked a target
 * up (the board's check / workSession query, or a start the old endpoint already answered) must not reach a replacement
 * endpoint of the same target after its endpoint epoch changed. Written from the requirement only (black box; core's src/
 * was not read for expectations).
 *
 * Requirement facts restated (the lead's contract of 2026-12-18 for W02):
 * - Completion standard: if the target's connection epoch changes between lookup/query and dispatch, the old operation
 *   fails, the replacement endpoint receives no request and no new binding is created.
 * - W02-1 (control): epoch unchanged; A queries (check / workSession) and sends a marker: the original endpoint receives
 *   exactly one request; the binding keeps the original endpointEpoch.
 * - W02-2: the query succeeded, the send is held; the same target switches to a new epoch whose endpoint has a worker with
 *   the SAME session id; released: the old call fails with code 'unknown-target' and sends nothing; the new endpoint
 *   receives no request at all (no message/start/list/stop/release); the board gains no binding.
 * - W02-3: the old endpoint accepted a start (answered a sessionId) but the answer is delayed; the epoch changes meanwhile:
 *   no attach, no sessions_list on the replacement, no compensating stop/release anywhere; the answer is a refusal with
 *   code 'unknown-target' naming the started sessionId with a non-empty message.
 * - D: a refused attach that comes back after the epoch retired is answered the same stale 'unknown-target' refusal with no
 *   undo; a start whose pre-send wait (the board's check) spans the retirement is refused 'unknown-target' and sends nothing;
 *   an attach the board accepted (ok) stands even if the epoch retired before core saw the answer (the start succeeds).
 * - E: core's published target list (fishballInstance.ui.targets onChange) drops the old epoch as soon as its runtime is
 *   stopped by the URL change, before the new epoch appears.
 * - F: an ordinary reconnect of the SAME epoch (link drops and comes back, endpointEpoch unchanged) is not an epoch change.
 * - G: every task Session created through fishballInstance.taskSessions.create (board producer only) gets the work tools
 *   (TASK_WORK.tools under main's model names) in its own Agent scope; main's scope is unaffected; disposing the task
 *   handle withdraws them.
 *
 * Level: system. A booted DSH 0.3 with core (support/core-world.mjs; child side ./w02/world.mjs over the W01 world), fake
 * target DSHs in this process (fishball-test-helpers startFakeDsh), sessions A and B of the fishball-task preset bound to
 * t_A and t_B, the Fishball manager as main. fishball-taskboard's row is off: the board is a stand-in port registered
 * through fishballInstance.taskPort.register whose answers can be held (the pause points); the board's own epoch rule is
 * amenities/taskboard's w02-stale-epoch-attach.test.mjs. An epoch change is the owner's URL change
 * (fishballInstance.ui.targets.setUrl(targetId, url, {confirmed: true})) to a second fake, whose token is then entered, so
 * the replacement endpoint is live and listening when the held operation resumes. Connector calls are counted on the
 * fakes (every tools/call except the link's own mailbox and pairing tools) between quiet windows.
 * Techniques: state transitions (query -> [hold] -> epoch retired -> release; start answered late; attach refused or
 * accepted late; same-epoch drop -> reconnect; published list old -> none -> new), EP over the follow-up tools (message, read, stop), decision table of the pause point
 * (check / workSession / start answer / attach answer) x (epoch changed or not).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { CORE_TOOL_VISIBILITY, SEAM_TARGETS, connectorTools, credentialNamesOf, toolNameOf } from './support/targets-oracle.mjs'
import { W02_WORLD as WW } from './w02/names.mjs'

/** The requirement's words. */
const RAW = Object.freeze({ start: 'session_start', message: 'session_message', read: 'session_read', stop: 'session_stop' })
const FOLLOW_UPS = Object.freeze([RAW.message, RAW.read, RAW.stop])
const WORK_TOOLS = Object.freeze(Object.values(RAW))
/** lostAnswer: core's code for a call that failed after it was sent (the W02-3 system row's answer lost with the old link). */
const CODE = Object.freeze({ stale: 'unknown-target', taskClosed: 'TASK_CLOSED', lostAnswer: 'operation-failed' })
const W02 = Object.freeze({
  extension: path.join(import.meta.dirname, 'w02', 'world.mjs'),
  overlay: Object.freeze([Object.freeze({ id: 'fishball-taskboard', disabled: true })]),
  preset: 'fishball-task',
  task: Object.freeze({ A: 't_A', B: 't_B', G: 't_G' }),
  /** Connector tools a task is never offered (W01 item 1); G checks a created task Session gets none of them. */
  withheld: Object.freeze([K1.TOOL.sessionsList, K1.TOOL.promptAnswer, K1.TOOL.workspaceCreate]),
  budget: Object.freeze({ connectMs: 60_000, toolsMs: 30_000, epochMs: 30_000, quietMs: 700, quietBudgetMs: 15_000, pollMs: 100 }),
})
const OPTIONS = Object.freeze({ timeout: 300_000 })
const json = (value) => JSON.stringify(value)
const linkOwned = new Set(CORE_TOOL_VISIBILITY.linkOwned)

// ------------------------------------------------------------------------------------------- the fakes

const W = { fakes: [] }
let fakeCount = 0
/**
 * One fake target DSH. session_start answers the next id of box.next (or a fresh one), optionally held by box.startGate
 * (the old endpoint has accepted the start but its answer is delayed); it lists its workers in sessions_list; the
 * follow-ups answer for the session asked; session_release unlists.
 */
async function fakeTarget(label) {
  const name = 'fbtest-w02-' + label + '-' + ++fakeCount
  const box = { managed: new Set(), next: [], n: 0, startGate: null }
  const fake = await startFakeDsh({
    name, tools: connectorTools(K1.TOOLS),
    onTool: async (tool, args) => {
      if (tool === RAW.start) {
        const sessionId = box.next.shift() ?? name + '-worker-' + ++box.n
        box.managed.add(sessionId)
        if (box.startGate) await box.startGate.promise
        return { sessionId, managed: true, running: true }
      }
      if (tool === K1.TOOL.sessionsList) return { sessions: [...box.managed].map((sessionId) => ({ sessionId, title: 'fbtest worker', workspaceId: null, running: true, runningSubagents: 0, pendingInteraction: false })) }
      if (tool === RAW.message) return { status: 'delivered', running: true }
      if (tool === RAW.read) return { messages: [{ seq: 1, role: 'assistant', author: String(args?.sessionId), text: 'fbtest-w02 read', images: [] }], truncated: false }
      if (tool === RAW.stop) return { stopped: true }
      if (tool === K1.TOOL.sessionRelease) { box.managed.delete(args?.sessionId); return { sessionId: args?.sessionId, managed: false } }
      return undefined
    },
  })
  Object.assign(fake, { box, label: name })
  W.fakes.push(fake)
  return fake
}

const viewOf = async (targetId) => (await W.h.call('targets')).targets.find((t) => t.targetId === targetId)
/** Enters the fake's token under the view's own reference and waits until the target is connected with a name. */
async function authorize(targetId, fake) {
  await W.h.call('credSet', { ref: credentialNamesOf(await viewOf(targetId)).tokenRef, value: fake.addEntry().secret })
  let view
  const ok = await until(async () => { view = await viewOf(targetId); return view?.state === SEAM_TARGETS.state.connected && view.name !== null }, W02.budget.connectMs, W02.budget.pollMs)
  assert.ok(ok, 'harness: target never connected: ' + json(view))
  return view
}
/** Adds a fake's URL as a new target, connected. */
async function connect(fake) {
  const added = await W.h.call('targetAction', { op: 'add', args: [fake.url()] })
  assert.equal(added?.ok, true, 'harness: add ' + json(added))
  return authorize(added.targetId, fake)
}
/**
 * The owner changes the target's URL to the fake (a new endpoint epoch, same target id) and connects it. setUrl is not
 * awaited before the new epoch is seen, so a core that waited on a held old call could not deadlock the harness.
 */
async function repoint(view, fake) {
  const changed = W.h.call('targetAction', { op: 'setUrl', args: [view.targetId, fake.url(), { confirmed: true }] })
  let now
  const moved = await until(async () => { now = await viewOf(view.targetId); return now !== undefined && now.endpointEpoch !== view.endpointEpoch }, W02.budget.epochMs, W02.budget.pollMs)
  assert.ok(moved, 'harness: setUrl gave the target a new endpoint epoch: ' + json(now))
  assert.equal((await changed)?.ok, true, 'harness: setUrl answered ok')
  const next = await authorize(view.targetId, fake)
  assert.equal(next.targetId, view.targetId, 'the same target id')
  assert.notEqual(next.endpointEpoch, view.endpointEpoch, 'a new endpoint epoch')
  return next
}

// ---------------------------------------------------------------------------------------- counting

/** The calls a fake received that count: every tool call but the link's own mailbox and pairing tools. */
const counted = (fake) => fake.calls.filter((c) => !linkOwned.has(c.name))
const mark = () => new Map(W.fakes.map((f) => [f, counted(f).length]))
/** The counted calls since the mark (fakes made after it count from 0), each {target, name, args}. */
const since = (m) => W.fakes.flatMap((f) => counted(f).slice(m.get(f) ?? 0).map((c) => ({ target: f.label, name: c.name, args: c.args })))
async function quiet() {
  let last = -1
  let stable = Date.now()
  const end = Date.now() + W02.budget.quietBudgetMs
  while (Date.now() < end) {
    const n = W.fakes.reduce((sum, f) => sum + counted(f).length, 0)
    if (n !== last) { last = n; stable = Date.now() } else if (Date.now() - stable >= W02.budget.quietMs) return
    await sleep(W02.budget.pollMs)
  }
}

// ------------------------------------------------------------------------------------------- calling

const sourceOf = (v) => ({ targetId: v.targetId, endpointEpoch: v.endpointEpoch, serverName: v.serverName, name: v.name })
/** The model name main's scope gets for that epoch's raw tool (README "Tool names"); W01 mounts it under the same name. */
const nameOf = (view, raw) => toolNameOf(sourceOf(view), raw)
const epochOf = (view) => ({ targetId: view.targetId, endpointEpoch: view.endpointEpoch })
async function waitNames(sessionId, wanted) {
  let have = []
  const ok = await until(async () => { have = (await W.h.call('w02ToolNames', { sessionId })) ?? []; return wanted.every((n) => have.includes(n)) }, W02.budget.toolsMs, W02.budget.pollMs)
  assert.ok(ok, 'harness: ' + sessionId + ' offered ' + json(wanted) + ': ' + json(have))
  return have
}
let markers = 0
const marker = () => 'fbtest-w02-marker-' + ++markers + '-' + randomUUID()
const ownArgs = (raw, sessionId) => ({
  [RAW.start]: () => ({ folder: '/tmp/fbtest-w02', message: 'fbtest-w02 brief', attachments: [], title: 'fbtest-w02 ' + randomUUID() }),
  [RAW.message]: () => ({ sessionId, message: marker(), attachments: [] }),
  [RAW.read]: () => ({ sessionId, maxMessages: 5, maxBytes: 4096 }),
  [RAW.stop]: () => ({ sessionId, reason: 'fbtest-w02 stop' }),
})[raw]()
const argsOf = (raw, sessionId) => ({ ...ownArgs(raw, sessionId), taskId: W02.task.A })
const withoutTask = ({ taskId: _t, stepId: _s, ...own }) => own
/** A's call of the view's raw tool through the resolved definition's own execute (a thrown refusal is reported, not hidden). */
const call = (view, raw, args) => W.h.call('call', { sessionId: W.A, name: nameOf(view, raw), via: 'definition', args })
function valueOf(out, where) {
  assert.equal(out.resolved, true, where + ': the tool is resolved: ' + json(out))
  assert.equal(out.threw, false, where + ': answered, not thrown: ' + json(out))
  return out.value
}
/** The stale refusal: ok false, code unknown-target (other members are checked where the requirement names them). */
function assertStale(value, where) {
  assert.equal(value?.ok, false, where + ': refused: ' + json(value))
  assert.equal(value.code, CODE.stale, where + ': code: ' + json(value))
}
const portLog = () => W.h.call('w02Log')
const board = () => W.h.call('w02Board')
const methodsOf = (log) => log.filter((e) => e.method !== WW.method.lookup)
/** Waits until a call of the port's method waits at its gate. */
async function untilWaiting(method) {
  const ok = await until(async () => (await W.h.call('w02Waiting', { method })) >= 1, W02.budget.toolsMs, W02.budget.pollMs)
  assert.ok(ok, 'harness: the port\'s ' + method + ' was asked and is held')
}
const hold = (method) => W.h.call('w02Hold', { method })
const release = (method) => W.h.call('w02Release', { method })

/** A new worker of A started on the view (no hold); answers its session id. */
async function startWorker(view) {
  const value = valueOf(await call(view, RAW.start, argsOf(RAW.start)), 'precondition: start')
  assert.equal(value?.ok, true, 'precondition: start: ' + json(value))
  return value.sessionId
}
/** A fresh connected target on a new fake, its work tools offered to A. */
async function freshTarget(label) {
  const fake = await fakeTarget(label)
  const view = await connect(fake)
  await waitNames(W.A, WORK_TOOLS.map((raw) => nameOf(view, raw)))
  return { fake, view }
}
/** Drops the fake's endpoint and brings it back on the same URL; answers the target's view once connected again. */
async function bounce(fake, view) {
  await fake.drop()
  let now
  assert.ok(await until(async () => { now = await viewOf(view.targetId); return now.state !== SEAM_TARGETS.state.connected }, W02.budget.connectMs, W02.budget.pollMs), 'harness: the link noticed the drop: ' + json(now))
  await fake.restore()
  assert.ok(await until(async () => { now = await viewOf(view.targetId); return now.state === SEAM_TARGETS.state.connected }, W02.budget.connectMs, W02.budget.pollMs), 'harness: reconnected: ' + json(now))
  return now
}

// --------------------------------------------------------------------------------------------- boot

before(async () => {
  W.h = await bootCore(undefined, { extension: W02.extension, overlay: W02.overlay })
  const create = async () => (await W.h.call('create', { agentPreset: W02.preset })).sessionId
  W.A = await create()
  W.B = await create()
  W.main = (await W.h.call('ensure')).id
  W.registered = await W.h.call('w02PortRegister', { sessions: { [W02.task.A]: W.A, [W02.task.B]: W.B } })
  W.mounted = await W.h.call('mount', { sessionId: W.A })
})
after(async () => {
  for (const method of Object.values(WW.method)) await W.h?.call('w02Release', { method }).catch(() => {})
  for (const fake of W.fakes) { fake.box.startGate?.resolve(); await fake.stop().catch(() => {}) }
  await W.h?.stop()
})

/** Every case starts with the stand-in registered, A mounted, nothing held, no scripted attach, a quiet world and an empty log. */
async function fresh() {
  assert.deepEqual(W.registered, { ok: true }, 'harness: the stand-in is the port core holds: ' + json(W.registered))
  assert.equal(W.mounted?.ok, true, 'fishballInstance.taskTools.mountWork mounts into A: ' + json(W.mounted))
  for (const method of Object.values(WW.method)) await release(method)
  await W.h.call('w02ScriptAttach', { refusals: [] })
  await quiet()
  await W.h.call('w02ClearLog')
}

// -------------------------------------------------------------------------------- W02-1 control

test('W02-1 control, epoch unchanged: A starts a worker on X (check, one start, attach on X\'s epoch), then sends a marker whose workSession answer is held and released: X receives exactly that one message; the binding keeps X\'s original endpointEpoch', OPTIONS, async () => {
  await fresh()
  const { fake, view } = await freshTarget('w1')
  await quiet()
  let m = mark()
  const worker = await startWorker(view)
  await quiet()
  assert.deepEqual(since(m).filter((c) => c.name === RAW.start).map((c) => c.target), [fake.label], 'one start, on X')
  let log = methodsOf(await portLog())
  assert.deepEqual(log.map((e) => e.method), [WW.method.check, WW.method.attach], 'check, then attach')
  assert.deepEqual(log[1].args, { taskId: W02.task.A, ...epochOf(view), sessionId: worker }, 'attached on X\'s epoch')

  await W.h.call('w02ClearLog')
  await hold(WW.method.workSession)
  m = mark()
  const args = argsOf(RAW.message, worker)
  const pending = call(view, RAW.message, args)
  try {
    await untilWaiting(WW.method.workSession)
    await quiet()
    assert.deepEqual(since(m), [], 'nothing is sent while the query is held')
  } finally { await release(WW.method.workSession) }
  const value = valueOf(await pending, 'message')
  await quiet()
  assert.equal(value?.ok, true, 'the message is delivered: ' + json(value))
  assert.deepEqual(since(m).filter((c) => c.name !== K1.TOOL.sessionsList).map((c) => [c.target, c.name, c.args]), [[fake.label, RAW.message, withoutTask(args)]], 'X receives exactly this one request (a membership read is not counted here)')
  log = methodsOf(await portLog())
  assert.deepEqual(log.map((e) => [e.method, e.args]), [[WW.method.workSession, { taskId: W02.task.A, ...epochOf(view), sessionId: worker, order: true }]], 'one query (an order), on X\'s epoch; nothing written')
  assert.equal((await viewOf(view.targetId)).endpointEpoch, view.endpointEpoch, 'the epoch did not change')
  const bound = (await board()).filter((b) => b.active && b.sessionId === worker)
  assert.deepEqual(bound.map((b) => [b.taskId, b.targetId, b.endpointEpoch]), [[W02.task.A, view.targetId, view.endpointEpoch]], 'the binding keeps the original epoch')
})

// --------------------------------------------------------------------------------- W02-2 held send

for (const raw of FOLLOW_UPS) {
  test('W02-2 ' + raw + ': the board\'s workSession answers ok for the old epoch but is held; the target moves to a new endpoint that has a worker with the SAME session id; released: unknown-target, nothing sent anywhere (the new endpoint gets no request), no binding added', OPTIONS, async () => {
    await fresh()
    const { fake: old, view } = await freshTarget('w2-old')
    const worker = await startWorker(view)
    const replacement = await fakeTarget('w2-new')
    replacement.box.managed.add(worker)
    await hold(WW.method.workSession)
    await W.h.call('w02ClearLog')
    const args = argsOf(raw, worker)
    let pending
    let next
    try {
      await quiet()
      const before = mark()
      pending = call(view, raw, args)
      await untilWaiting(WW.method.workSession)
      next = await repoint(view, replacement)
      await quiet()
      assert.deepEqual(since(before).filter((c) => c.target === old.label), [], 'nothing reached the old endpoint before the release')
    } catch (error) { await release(WW.method.workSession); throw error }
    const boardBefore = await board()
    const m = mark()
    await release(WW.method.workSession)
    const out = await pending
    await quiet()
    assertStale(valueOf(out, raw), raw)
    assert.deepEqual(since(m), [], 'no request reached any endpoint (old or replacement): ' + json(since(m)))
    const log = methodsOf(await portLog())
    assert.deepEqual(log.map((e) => [e.method, e.args]), [[WW.method.workSession, { taskId: W02.task.A, ...epochOf(view), sessionId: worker, ...(raw === RAW.message ? { order: true } : {}) }]], 'the one query was about the old epoch; no attach')
    assert.deepEqual(await board(), boardBefore, 'the board gained no binding')
    assert.equal((await board()).some((b) => b.endpointEpoch === next.endpointEpoch), false, 'no binding on the new epoch')
  })
}

// ---------------------------------------------------------------------- D: start held at the check

test('W02-D-01 session_start: the board\'s check is held; the target moves to a new endpoint; released: unknown-target, no session_start on either endpoint, no attach', OPTIONS, async () => {
  await fresh()
  const { view } = await freshTarget('d1-old')
  const replacement = await fakeTarget('d1-new')
  await hold(WW.method.check)
  let pending
  try {
    pending = call(view, RAW.start, argsOf(RAW.start))
    await untilWaiting(WW.method.check)
    await repoint(view, replacement)
    await quiet()
  } catch (error) { await release(WW.method.check); throw error }
  const boardBefore = await board()
  const m = mark()
  await release(WW.method.check)
  const out = await pending
  await quiet()
  assertStale(valueOf(out, 'start'), 'start held at the check')
  assert.deepEqual(since(m), [], 'nothing sent to any endpoint: ' + json(since(m)))
  assert.deepEqual(methodsOf(await portLog()).map((e) => e.method), [WW.method.check], 'no attach after the check')
  assert.deepEqual(await board(), boardBefore, 'no binding')
})

// ------------------------------------------------------------------------- W02-3 late start answer

/*
 * Through a real link the delayed answer cannot reach core once the URL change stopped the old link (its HTTP exchange is
 * closed with it), so core may never learn the session id here. This row therefore checks the invariants of W02-3 (no
 * attach, nothing to the replacement or anywhere, no binding, the start is not reported started); the refusal's own shape
 * for an answer that DID arrive after the retirement (unknown-target naming the session, a message) is W02-RT-3 in
 * w02-stale-runtime.test.mjs, whose scripted link can still deliver it.
 */
test('W02-3 the old endpoint accepted session_start but its answer is delayed; the target moves to a new endpoint holding that same id meanwhile: no attach, no sessions_list, stop or release on the replacement (nor anywhere); the start is refused (never reported started), naming no other session', OPTIONS, async () => {
  await fresh()
  const { fake: old, view } = await freshTarget('w3-old')
  const replacement = await fakeTarget('w3-new')
  const worker = 'fbtest-w02-late-' + randomUUID()
  old.box.next.push(worker)
  replacement.box.managed.add(worker)
  old.box.startGate = Promise.withResolvers()
  const startsBefore = old.callsOf(RAW.start).length
  let pending
  try {
    pending = call(view, RAW.start, argsOf(RAW.start))
    const accepted = await until(() => old.callsOf(RAW.start).length > startsBefore, W02.budget.toolsMs, W02.budget.pollMs)
    assert.ok(accepted, 'harness: the old endpoint received the start')
    await repoint(view, replacement)
    await quiet()
  } catch (error) { old.box.startGate.resolve(); throw error }
  const boardBefore = await board()
  const m = mark()
  old.box.startGate.resolve()
  const out = await pending
  await quiet()
  const value = valueOf(out, 'late start')
  // The invariants first (no request, no attach, no binding), then the refusal's own shape.
  assert.deepEqual(since(m), [], 'no sessions_list, stop, release or any request on either endpoint: ' + json(since(m)))
  assert.deepEqual(methodsOf(await portLog()).map((e) => e.method), [WW.method.check], 'the board was checked before the start, never asked to attach')
  assert.deepEqual(await board(), boardBefore, 'no binding')
  assert.ok(replacement.box.managed.has(worker) && old.box.managed.has(worker), 'nothing released the worker on either side')
  assert.equal(value?.ok, false, 'the start is refused, never reported as a started worker: ' + json(value))
  assert.ok([CODE.stale, CODE.lostAnswer].includes(value.code), 'the refusal is unknown-target (answer seen) or operation-failed (answer lost with the link): ' + json(value))
  if (value.code === CODE.stale) assert.equal(value.sessionId, worker, 'a stale refusal names the started session: ' + json(value))
  assert.equal(typeof value.message, 'string', 'a model-facing message: ' + json(value))
  assert.notEqual(value.message.trim(), '', 'the message is not empty')
})

// -------------------------------------------------------------------- D: refused attach, late

test('W02-D-02 a refused attach (TASK_CLOSED) held while the target moves to a new endpoint: the answer is the stale unknown-target naming the started sessionId; no undo (no stop, no release) is sent anywhere. Control: the same refusal without an epoch change is undone on the old endpoint (stop, then release)', OPTIONS, async () => {
  await fresh()
  const { fake: old, view } = await freshTarget('d2-old')
  const refusal = { ok: false, code: CODE.taskClosed, field: 'taskId' }

  // Control (epoch unchanged): the undo is observable on this endpoint.
  await W.h.call('w02ScriptAttach', { refusals: [refusal] })
  await hold(WW.method.attach)
  let m = mark()
  let pending = call(view, RAW.start, argsOf(RAW.start))
  try { await untilWaiting(WW.method.attach) } finally { await release(WW.method.attach) }
  let value = valueOf(await pending, 'control')
  await quiet()
  assert.equal(value?.code, CODE.taskClosed, 'control: the attach\'s own code: ' + json(value))
  const undone = since(m).filter((c) => [RAW.stop, K1.TOOL.sessionRelease].includes(c.name)).map((c) => [c.target, c.name, c.args?.sessionId])
  assert.deepEqual(undone, [[old.label, RAW.stop, value.sessionId], [old.label, K1.TOOL.sessionRelease, value.sessionId]], 'control: stop then release on the old endpoint')

  // The attach answer arrives after the epoch was retired.
  const replacement = await fakeTarget('d2-new')
  const worker = 'fbtest-w02-refused-' + randomUUID()
  old.box.next.push(worker)
  replacement.box.managed.add(worker)
  await W.h.call('w02ScriptAttach', { refusals: [refusal] })
  await hold(WW.method.attach)
  try {
    pending = call(view, RAW.start, argsOf(RAW.start))
    await untilWaiting(WW.method.attach)
    await repoint(view, replacement)
    await quiet()
  } catch (error) { await release(WW.method.attach); throw error }
  m = mark()
  await release(WW.method.attach)
  value = valueOf(await pending, 'late refusal')
  await quiet()
  assertStale(value, 'late refused attach')
  assert.equal(value.sessionId, worker, 'names the started session: ' + json(value))
  assert.deepEqual(since(m), [], 'no undo through the retired façade, nothing to the replacement: ' + json(since(m)))
})

// ------------------------------------------------------------------- D: accepted attach, late

test('W02-D-03 an attach the board ACCEPTED (ok), its answer held while the target moves to a new endpoint holding the same id: the start stands (ok, the started sessionId); the binding on the old epoch is kept; nothing is undone or sent to either endpoint', OPTIONS, async () => {
  await fresh()
  const { fake: old, view } = await freshTarget('d3-old')
  const replacement = await fakeTarget('d3-new')
  const worker = 'fbtest-w02-accepted-' + randomUUID()
  old.box.next.push(worker)
  replacement.box.managed.add(worker)
  await hold(WW.method.attach)
  let pending
  try {
    pending = call(view, RAW.start, argsOf(RAW.start))
    await untilWaiting(WW.method.attach)
    await repoint(view, replacement)
    await quiet()
  } catch (error) { await release(WW.method.attach); throw error }
  const m = mark()
  await release(WW.method.attach)
  const value = valueOf(await pending, 'accepted attach')
  await quiet()
  assert.equal(value?.ok, true, 'the accepted start stands: ' + json(value))
  assert.equal(value.sessionId, worker, 'the started session: ' + json(value))
  assert.deepEqual(since(m), [], 'nothing undone (no stop, no release) and nothing sent to either endpoint: ' + json(since(m)))
  const attach = methodsOf(await portLog()).filter((e) => e.method === WW.method.attach)
  assert.deepEqual(attach.map((e) => e.args), [{ taskId: W02.task.A, ...epochOf(view), sessionId: worker }], 'one attach, on the start\'s own (old) epoch')
  const bound = (await board()).filter((b) => b.sessionId === worker)
  assert.deepEqual(bound.map((b) => [b.active, b.taskId, b.targetId, b.endpointEpoch]), [[true, W02.task.A, view.targetId, view.endpointEpoch]], 'the binding stands on the old epoch')
})

// ------------------------------------------------------------------- E: the published target list

test('W02-E during a URL change the published target list stops showing the old epoch once its runtime is stopped: a list without it is published before any list showing the new epoch, and the old epoch never comes back', OPTIONS, async () => {
  await fresh()
  const { view } = await freshTarget('e-old')
  const replacement = await fakeTarget('e-new')
  await W.h.call('w02WatchTargets', { targetId: view.targetId })
  let next
  let published
  try { next = await repoint(view, replacement) } finally { published = await W.h.call('w02Published'); await W.h.call('w02Unwatch') }
  const epochs = published.map((e) => e.endpointEpoch)
  const firstNew = epochs.indexOf(next.endpointEpoch)
  const lastOld = epochs.lastIndexOf(view.endpointEpoch)
  assert.ok(firstNew >= 0, 'the new epoch was published: ' + json(published))
  assert.ok(lastOld < firstNew, 'no list shows the old epoch once the new one appeared: ' + json(published))
  assert.ok(epochs.slice(lastOld + 1, firstNew).includes(null), 'a list without the old epoch (and not yet the new one) was published in between: ' + json(published))
  assert.equal(epochs.slice(firstNew).includes(view.endpointEpoch), false, 'the old epoch never comes back: ' + json(published))
})

// ------------------------------------------------------------------- F: same-epoch reconnect

test('W02-F-01 an ordinary reconnect of the same epoch (the endpoint drops and comes back, endpointEpoch unchanged) is not an epoch change: a follow-up and a start afterwards work normally on that endpoint', OPTIONS, async () => {
  await fresh()
  const { fake, view } = await freshTarget('f1')
  const worker = await startWorker(view)
  const now = await bounce(fake, view)
  assert.equal(now.endpointEpoch, view.endpointEpoch, 'the same endpoint epoch after the reconnect')
  await waitNames(W.A, WORK_TOOLS.map((raw) => nameOf(view, raw)))
  await quiet()
  await W.h.call('w02ClearLog')
  const m = mark()
  const args = argsOf(RAW.message, worker)
  const sent = valueOf(await call(view, RAW.message, args), 'message after reconnect')
  assert.equal(sent?.ok, true, 'the message works: ' + json(sent))
  const started = valueOf(await call(view, RAW.start, argsOf(RAW.start)), 'start after reconnect')
  assert.equal(started?.ok, true, 'the start works: ' + json(started))
  await quiet()
  assert.deepEqual(since(m).filter((c) => c.name === RAW.message).map((c) => [c.target, c.args]), [[fake.label, withoutTask(args)]], 'the message reached the same endpoint once')
  const attach = methodsOf(await portLog()).filter((e) => e.method === WW.method.attach)
  assert.deepEqual(attach.map((e) => e.args), [{ taskId: W02.task.A, ...epochOf(view), sessionId: started.sessionId }], 'attached on the same epoch')
})

test('W02-F-02 a follow-up whose query is held across a same-epoch drop and reconnect is not refused as stale once released: it is sent once to the same endpoint', OPTIONS, async () => {
  await fresh()
  const { fake, view } = await freshTarget('f2')
  const worker = await startWorker(view)
  await hold(WW.method.workSession)
  const args = argsOf(RAW.message, worker)
  let pending
  try {
    pending = call(view, RAW.message, args)
    await untilWaiting(WW.method.workSession)
    const now = await bounce(fake, view)
    assert.equal(now.endpointEpoch, view.endpointEpoch, 'same epoch')
    await quiet()
  } catch (error) { await release(WW.method.workSession); throw error }
  const m = mark()
  await release(WW.method.workSession)
  const value = valueOf(await pending, 'held across reconnect')
  await quiet()
  assert.notEqual(value?.code, CODE.stale, 'not a stale refusal: ' + json(value))
  assert.equal(value?.ok, true, 'sent: ' + json(value))
  assert.deepEqual(since(m).filter((c) => c.name === RAW.message).map((c) => [c.target, c.args]), [[fake.label, withoutTask(args)]], 'sent once to the same endpoint')
})

// ----------------------------------------------------------------------------------- G: wiring

test('W02-G a task Session created through fishballInstance.taskSessions.create by the board gets the four work tools of every current target in its own scope (none of the withheld ones); main\'s tools are unchanged; disposing the handle withdraws them', OPTIONS, async () => {
  await fresh()
  const { view } = await freshTarget('g')
  const mainBefore = await W.h.call('w02ToolNames', { sessionId: W.main })
  const wanted = WORK_TOOLS.map((raw) => nameOf(view, raw))
  // S04: create({taskId, brief}); core binds G through this world's port before the brief's first turn.
  const created = await W.h.call('w02CreateTask', { taskId: W02.task.G })
  assert.equal(created.ok, true, 'the board creates a task Session: ' + json(created))
  const offered = await waitNames(created.sessionId, wanted)
  for (const raw of W02.withheld) assert.equal(offered.includes(nameOf(view, raw)), false, raw + ' is not offered to the task')
  const targets = (await W.h.call('targets')).targets.filter((t) => t.state === SEAM_TARGETS.state.connected && t.name !== null)
  for (const t of targets) for (const raw of WORK_TOOLS) assert.ok(offered.includes(nameOf(t, raw)), 'the task gets ' + raw + ' of every current target (' + t.name + ')')
  const mainAfter = await W.h.call('w02ToolNames', { sessionId: W.main })
  assert.deepEqual([...mainAfter].sort(), [...mainBefore].sort(), 'main\'s scope is unaffected by the task\'s mount')
  const disposed = await W.h.call('w02DisposeTask', { sessionId: created.sessionId })
  assert.equal(disposed.ok, true, json(disposed))
  if (disposed.live) {
    const left = await W.h.call('w02ToolNames', { sessionId: created.sessionId })
    for (const n of wanted) assert.equal(left.includes(n), false, 'withdrawn on dispose: ' + n)
  }
  const a = await W.h.call('w02ToolNames', { sessionId: W.A })
  for (const n of wanted) assert.ok(a.includes(n), 'A keeps its own mount: ' + n)
})
