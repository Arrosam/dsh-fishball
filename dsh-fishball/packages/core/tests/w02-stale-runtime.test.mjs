/**
 * W02 (拦截失效目标 / reject stale target authority), the target-runtime half: a guarded start through one target epoch's
 * bridge façade, where the epoch is retired (the runtime disposed, as a URL change retires it) while the start is in flight.
 * Written from the W02 requirement only (black box; core's src/ was not read for expectations). The booted rows are
 * w02-stale-target.test.mjs; this file reaches the windows a real link cannot hold open: the old endpoint's answer to
 * session_start (a sessionId) arriving only after the retirement, and the board's attach refusal arriving after it.
 *
 * Requirement facts restated (the lead's contract of 2026-12-18):
 * - W02-3: the old endpoint accepted a start (answered a sessionId) but the answer is delayed; meanwhile the epoch retires.
 *   Core must not ask the board to attach, must not query membership (sessions_list), must not send a compensating stop or
 *   release; it answers a refusal with code 'unknown-target' naming the started sessionId with a non-empty message.
 * - D: a refused attach that comes back after the epoch retired is answered the same stale 'unknown-target' refusal, with
 *   no undo through the retired façade; a start whose pre-send wait (the board's check) spans the retirement is refused
 *   'unknown-target' and sends nothing; an attach the board accepted (ok) stands even if the epoch retired before core saw
 *   the answer: the start is answered as a success and nothing is undone.
 * - Control: without a retirement the same start is checked, sent and attached with the runtime's targetId and
 *   endpointEpoch; a refused attach is undone (stop, then release), except SESSION_ALREADY_BOUND (the lead, 2026-12-23):
 *   that session works for another task, so it is never this start's to stop.
 *
 * Level: integration of createTargetRuntime (src/targets/runtime.js) over the wire area's scripted link (no network), with a
 * stand-in task port whose check and attach can be held: the harness shape of targets-runtime-task-start.test.mjs.
 * Techniques: state transitions (start in flight -> retired -> answered; check held -> retired -> released; attach held ->
 * retired -> refused or accepted) and the decision table pause point x retired-or-not (x attach answer refused / ok).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { MCP, TASK_START } from '../contracts/constants.js'
import { importWithLink } from './support/link-swap.mjs'
import { linkScope } from './wire/running-sessions-link.mjs'

const SCRIPTED = path.join(import.meta.dirname, 'wire', 'running-sessions-link.mjs')
const RUNTIME = path.join(import.meta.dirname, '..', 'src', 'targets', 'runtime.js')
const START = TASK_START.tools.sessionStart
const CODE = Object.freeze({ stale: 'unknown-target', taskClosed: 'TASK_CLOSED', alreadyBound: 'SESSION_ALREADY_BOUND' })
/** Test data. */
const RECORD = Object.freeze({ id: 't-fbtestwzerotwoaaaa', endpointEpoch: 'e-fbtestwzerotwoaaaa' })
const SESSION = 'fbtest-w02-started-session'
const TASK = Object.freeze({ taskId: 't_fbtest_w02' })
const URL_REMOTE = 'https://w02.example/api/agent/mcp'
const SETTLE_TICKS = 20

const table = () => { const rows = new Map(); return { entries: () => rows.entries(), get: (k) => rows.get(k), put: async (k, v) => rows.set(k, v), delete: async (k) => rows.delete(k) } }
const CTX = Object.freeze({
  credentials: { async resolve() {}, async unset() {}, async readRecord() {}, async deleteRecord() {}, async modifyRecord() {} },
  settings: { describe: () => [] },
  on: () => () => {},
})
const settle = async () => { for (let i = 0; i < SETTLE_TICKS; i += 1) await tick() }

/** A stand-in task port: logs every call; hold.check / hold.attach keep that answer until released; attachAnswer is its answer. */
function port() {
  const seen = { check: [], attach: [] }
  const hold = {}
  const gates = { check: Promise.withResolvers(), attach: Promise.withResolvers() }
  const state = { attachAnswer: { ok: true, bindingId: 'fbtest-w02-binding' } }
  const p = {
    async check(args) { seen.check.push(structuredClone(args)); if (hold.check) await gates.check.promise; return { ok: true } },
    async attach(args) { seen.attach.push(structuredClone(args)); if (hold.attach) await gates.attach.promise; return state.attachAnswer },
  }
  return { seen, hold, gates, state, taskStart: Object.freeze({ port: () => p }) }
}

/**
 * One runtime for RECORD over a scripted link that lists the start and undo tools. Every callTool is recorded; the start's
 * answer waits on startGate when one is set.
 */
async function world(t, taskStart) {
  const { createTargetRuntime } = await importWithLink(RUNTIME, SCRIPTED)
  const links = []
  const runtime = linkScope.run({ links }, () => createTargetRuntime(CTX, {
    record: RECORD,
    names: () => ({ serverName: null, name: null }),
    url: () => URL_REMOTE,
    isClosing: () => false,
    clientId: () => 'fbtest-client', clientMetadataUrl: () => 'https://a.example/client.json', name: () => 'fbtest',
    identityRecords: table(),
    events: { intake: async () => {} },
    bindings: { admit: () => true },
    recovered: Promise.resolve(),
    bridgeOptions: { taskStart },
    onServerName: () => {},
  }))
  let disposed = false
  const dispose = async () => { if (!disposed) { disposed = true; await runtime.dispose() } }
  t.after(dispose)
  const [scripted] = links
  assert.ok(scripted, 'the runtime made its link through the scripted module')
  const w = { runtime, dispose, calls: [], startGate: null }
  const listed = [START, MCP.tools.sessionStop, MCP.tools.sessionRelease, MCP.tools.sessionsList]
  scripted.link.tools = () => listed.map((name) => ({ name, inputSchema: { type: 'object', properties: {} } }))
  scripted.link.callTool = async (name, args) => {
    w.calls.push({ name, args: structuredClone(args ?? null) })
    if (name === START) { if (w.startGate) await w.startGate.promise; return { ok: true, sessionId: SESSION } }
    if (name === MCP.tools.sessionsList) return { ok: true, sessions: [{ sessionId: SESSION, title: 'fbtest', running: true, runningSubagents: 0, pendingInteraction: false }] }
    return { ok: true }
  }
  scripted.connect()
  // The runtime's own running-sessions read on connect is not part of any start: the log starts after it settles.
  await settle()
  w.calls.length = 0
  w.start = () => runtime.bridge.bridge('fbtest-plugin', [START]).call(START, { ...TASK, title: 'fbtest-w02' })
  return w
}
const names = (calls) => calls.map((c) => c.name)
function assertStale(value, where) {
  assert.equal(value?.ok, false, where + ': refused: ' + JSON.stringify(value))
  assert.equal(value.code, CODE.stale, where + ': code: ' + JSON.stringify(value))
}

test('W02-RT-1 control: without a retirement the start is checked, sent and attached with the runtime\'s targetId and endpointEpoch', async (t) => {
  const p = port()
  const w = await world(t, p.taskStart)
  const out = await w.start()
  assert.equal(out?.ok, true, JSON.stringify(out))
  assert.equal(out.sessionId, SESSION)
  assert.deepEqual(p.seen.check, [TASK])
  assert.deepEqual(p.seen.attach, [{ ...TASK, targetId: RECORD.id, endpointEpoch: RECORD.endpointEpoch, sessionId: SESSION }])
  assert.deepEqual(names(w.calls).filter((n) => n !== MCP.tools.sessionsList), [START], 'one start, nothing undone')
})

test('W02-RT-3 (W02-3) the old endpoint accepted the start; its answer (a sessionId) arrives only after the epoch retired: no attach, no sessions_list, no stop or release; unknown-target naming the sessionId with a message', async (t) => {
  const p = port()
  const w = await world(t, p.taskStart)
  w.startGate = Promise.withResolvers()
  const pending = w.start()
  await settle()
  assert.deepEqual(names(w.calls), [START], 'harness: the start was sent and waits for its answer')
  await w.dispose()
  const after = w.calls.length
  w.startGate.resolve()
  const value = await pending
  await settle()
  assertStale(value, 'late start answer')
  assert.equal(value.sessionId, SESSION, 'names the started session: ' + JSON.stringify(value))
  assert.equal(typeof value.message, 'string', 'a model-facing message: ' + JSON.stringify(value))
  assert.notEqual(value.message.trim(), '', 'a non-empty message')
  assert.deepEqual(p.seen.attach, [], 'the board was never asked to attach')
  assert.deepEqual(w.calls.slice(after), [], 'no sessions_list, stop, release or any call after the retirement: ' + JSON.stringify(w.calls.slice(after)))
})

test('W02-RT-D1 the board\'s check is held across the retirement: unknown-target, no session_start sent, no membership read, no attach', async (t) => {
  const p = port()
  p.hold.check = true
  const w = await world(t, p.taskStart)
  const pending = w.start()
  await settle()
  assert.equal(p.seen.check.length, 1, 'harness: the check was asked')
  await w.dispose()
  p.gates.check.resolve()
  const value = await pending
  await settle()
  assertStale(value, 'check held across the retirement')
  assert.deepEqual(names(w.calls), [], 'nothing was sent: ' + JSON.stringify(w.calls))
  assert.deepEqual(p.seen.attach, [], 'no attach')
})

test('W02-RT-D2 a refused attach (TASK_CLOSED) answered after the retirement: the stale unknown-target naming the sessionId, no undo (no stop, no release). Control: the same refusal without a retirement is undone (stop, then release); SESSION_ALREADY_BOUND never is', async (t) => {
  await t.test('control: bound to another task, not undone', async (t) => {
    const p = port()
    p.state.attachAnswer = { ok: false, code: CODE.alreadyBound, field: 'sessionId' }
    const w = await world(t, p.taskStart)
    const value = await w.start()
    await settle()
    assert.equal(value?.code, CODE.alreadyBound, JSON.stringify(value))
    assert.equal(value.sessionId, SESSION, 'names the session')
    assert.deepEqual(names(w.calls).filter((n) => n !== MCP.tools.sessionsList), [START], 'no stop, no release')
  })
  await t.test('control: undone', async (t) => {
    const p = port()
    p.state.attachAnswer = { ok: false, code: CODE.taskClosed, field: 'taskId' }
    const w = await world(t, p.taskStart)
    const value = await w.start()
    await settle()
    assert.equal(value?.code, CODE.taskClosed, JSON.stringify(value))
    assert.deepEqual(w.calls.filter((c) => c.name !== MCP.tools.sessionsList).map((c) => [c.name, c.name === START ? null : c.args?.sessionId]), [[START, null], [MCP.tools.sessionStop, SESSION], [MCP.tools.sessionRelease, SESSION]])
  })
  await t.test('retired before the refusal arrives', async (t) => {
    const p = port()
    p.hold.attach = true
    p.state.attachAnswer = { ok: false, code: CODE.taskClosed, field: 'taskId' }
    const w = await world(t, p.taskStart)
    const pending = w.start()
    await settle()
    assert.equal(p.seen.attach.length, 1, 'harness: the attach was asked')
    await w.dispose()
    const after = w.calls.length
    p.gates.attach.resolve()
    const value = await pending
    await settle()
    assertStale(value, 'refused attach after the retirement')
    assert.equal(value.sessionId, SESSION, 'names the started session: ' + JSON.stringify(value))
    assert.deepEqual(w.calls.slice(after), [], 'no undo through the retired façade: ' + JSON.stringify(w.calls.slice(after)))
  })
})

test('W02-RT-D3 an attach the board ACCEPTED (ok), its answer arriving after the retirement: the start stands (ok, the started sessionId), nothing undone (no stop, no release, no call at all after the retirement)', async (t) => {
  const p = port()
  p.hold.attach = true
  const w = await world(t, p.taskStart)
  const pending = w.start()
  await settle()
  assert.equal(p.seen.attach.length, 1, 'harness: the attach was asked')
  assert.deepEqual(p.seen.attach, [{ ...TASK, targetId: RECORD.id, endpointEpoch: RECORD.endpointEpoch, sessionId: SESSION }], 'the attach names the start\'s own epoch')
  await w.dispose()
  const after = w.calls.length
  p.gates.attach.resolve()
  const value = await pending
  await settle()
  assert.equal(value?.ok, true, 'the accepted start stands: ' + JSON.stringify(value))
  assert.equal(value.sessionId, SESSION, 'the started session: ' + JSON.stringify(value))
  assert.deepEqual(w.calls.slice(after), [], 'nothing undone: ' + JSON.stringify(w.calls.slice(after)))
})
