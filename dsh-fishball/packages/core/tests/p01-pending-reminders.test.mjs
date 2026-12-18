/**
 * P01 pending-request reminder wording (W04/P01): the undecided-request reminder is role-specific.
 * Main keeps its own options (Fishball card advice, releasing its own session, closing a task that holds
 * a worker); a task receives only task-valid advice/options: answer the request or stop the worker with
 * session_stop, never main card/withdraw advice, session_release or a task close/drop, and its answer
 * call carries taskId/stepId. Written from P01's requirements only (production source not read).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { startFakeDsh } from 'fishball-test-helpers/fake-connector'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { connectorTools } from './support/targets-oracle.mjs'
import { HARNESS, W03_WORLD as WW, admittedAll, connect, createTask, json, marker, messageEvent, offerEvent, requestId, resultEvent, workerId } from './w03/fixture.mjs'

const P01 = Object.freeze({
  extension: path.join(import.meta.dirname, 'w04', 'world.mjs'),
  task: 't_p01_rem_A',
  workerTitle: 'fbtest p01 worker',
  answerWith: 'Answer with: ',
  taskForbidden: Object.freeze(['ask_user_withdraw', 'session_release', 'taskboard_update', 'taskboard_add', 'taskboard_write_watch_hook', 'message_user']),
  mainForbidden: Object.freeze(['taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own', 'taskboard_append_own', 'taskboard_report_own']),
  option: /^\s*[A-Z]\. /,
  timeout: 300_000,
})
const E = K1.EVENT_TYPE
const jsonText = (value) => JSON.stringify(value)
const optionsOf = (text) => String(text).split('\n').filter((line) => P01.option.test(line))
async function requestTarget(name) {
  const box = { workers: new Set(), requests: new Map(), sequence: 0 }
  const fake = await startFakeDsh({
    name, tools: connectorTools(K1.TOOLS),
    onTool: (tool, args) => {
      if (tool === K1.TOOL.sessionsList) return { sessions: [...box.workers].map((sessionId) => ({ sessionId, title: P01.workerTitle, workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: box.requests.get(sessionId)?.length > 0 })) }
      if (tool === K1.TOOL.approvalsList) return { approvals: structuredClone(box.requests.get(args?.sessionId) ?? []) }
      return undefined
    },
  })
  return Object.assign(fake, { box, label: name })
}
const W = {}
before(async () => {
  W.h = await bootCore(undefined, { extension: P01.extension, overlay: HARNESS.overlay, profileConfig: HARNESS.profileConfig })
  W.main = (await W.h.call('ensure')).id
  assert.deepEqual(await W.h.call('w03PortRegister', { kind: WW.port.full }), { ok: true }, 'harness: the board stand-in port')
  await W.h.call('w03WatchStart')
  W.A = await createTask(W.h, P01.task)
  W.fake = await requestTarget('fbtest-p01-x')
  W.x = await connect(W.h, W.fake)
})
after(async () => { await W.h?.stop(); await W.fake?.stop().catch(() => {}) })
const turns = (sessionId) => W.h.call('w04Turns', { sessionId })
async function turnsEnded(sessionId, min, where) {
  let t
  const ok = await until(async () => { t = await turns(sessionId); return t.ended >= min && t.ended === t.started }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': ' + jsonText(t))
}
async function remindersOf(sessionId) {
  const { deliveries } = await W.h.call('w03Deliveries', { sessionId })
  return deliveries.flatMap((d) => d.all.filter((i) => i.origin === WAKE_ORIGIN.pendingRequest).map((i) => ({ key: i.key, text: i.text || d.text })))
}
async function waitReminder(sessionId, where) {
  let found = []
  const ok = await until(async () => { found = await remindersOf(sessionId); return found.length > 0 }, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  assert.ok(ok, where + ': reminder delivered')
  return found[0]
}
function answerCall(text, id) {
  const lines = text.split('\n')
  const at = lines.findIndex((line) => line.includes(id))
  const line = lines.slice(at).find((l) => l.includes(P01.answerWith))
  assert.ok(at >= 0 && line, 'Answer-with line for ' + id + ': ' + jsonText(text))
  const call = line.slice(line.indexOf(P01.answerWith) + P01.answerWith.length)
  const start = call.indexOf('{')
  for (let end = call.indexOf('}', start); end !== -1; end = call.indexOf('}', end + 1)) {
    try { return JSON.parse(call.slice(start, end + 1)) } catch { /* closes later */ }
  }
  assert.fail('no JSON call in ' + jsonText(line))
}

test('P01-REMINDER main and task undecided-request reminders are role-specific: task gets only task-valid options (answer / session_stop / block), no main card-withdraw advice, release or task close/drop; main gets its own options and no task-only tools', { timeout: P01.timeout }, async () => {
  const x = W.fake
  const wA = workerId('a')
  const wM = workerId('m')
  x.box.workers.add(wA)
  x.box.workers.add(wM)
  await W.h.call('w03Seed', { binding: { taskId: P01.task, targetId: W.x.targetId, endpointEpoch: W.x.endpointEpoch, sessionId: wA } })
  const idA = requestId('a')
  const offerA = offerEvent(x, E.permission, { worker: wA, approvalId: idA })
  x.box.requests.set(wA, [offerA.payload])
  const aTurns = (await turns(W.A)).started
  x.enqueue(offerA)
  await admittedAll(W.h, W.A, [offerA.eventId], 'A admits its request offer')
  await turnsEnded(W.A, aTurns + 1, 'A first work turn')
  await sleep(HARNESS.budget.settleMs)
  const resultA = resultEvent(x, { worker: wA, text: marker('result-a') })
  x.enqueue(resultA)
  await admittedAll(W.h, W.A, [resultA.eventId], 'A admits its worker result')
  const taskReminder = await waitReminder(W.A, 'A reminder')

  const idM = requestId('m')
  const offerM = offerEvent(x, E.question, { worker: wM, approvalId: idM })
  x.box.requests.set(wM, [offerM.payload])
  const ping = messageEvent(x, { worker: null })
  x.enqueue(ping)
  await admittedAll(W.h, W.main, [ping.eventId], 'main admits its own request message')
  const mainReminder = await waitReminder(W.main, 'main reminder')

  // Task reminder: only task-valid advice/options.
  const taskText = taskReminder.text
  const taskOptions = optionsOf(taskText)
  assert.ok(taskOptions.length > 0, 'task reminder offers options: ' + taskText)
  for (const name of P01.taskForbidden) assert.equal(taskText.includes(name), false, 'task reminder mentions main-only tool ' + name + ': ' + taskText)
  assert.equal(/\bask_user_withdraw\b/i.test(taskText), false, 'task reminder gives withdraw advice')
  for (const line of taskOptions) {
    assert.equal(/\b(?:session_release|release\b)/i.test(line), false, 'task option advises release: ' + line)
    assert.equal(/\b(?:drop|dropped)\b|close (?:that|the) task|done or dropped/i.test(line), false, 'task option advises task close/drop: ' + line)
    assert.equal(/\bask_user_withdraw\b|\bwithdraw\b/i.test(line), false, 'task option advises card withdraw: ' + line)
  }
  assert.equal(/close (?:that|the) task|status[^\n]{0,30}dropped|\bdone or dropped\b/i.test(taskText), false, 'task reminder advises closing/dropping its task: ' + taskText)
  assert.ok(taskText.includes('taskboard_block_own'), 'task reminder names task-callable block for owner decision: ' + taskText)
  assert.equal(/\bsession_stop\b/.test(taskText), true, 'task reminder offers session_stop for work no longer wanted: ' + taskText)
  const taskCall = answerCall(taskText, idA)
  assert.equal(taskCall.taskId, P01.task, 'task answer call carries taskId: ' + jsonText(taskCall))

  // Main reminder: main options, no task-only tools or task ids in its answer call.
  const mainText = mainReminder.text
  const mainOptions = optionsOf(mainText)
  assert.ok(mainOptions.length > 0, 'main reminder offers options: ' + mainText)
  for (const name of P01.mainForbidden) assert.equal(mainText.includes(name), false, 'main reminder mentions task-only tool ' + name + ': ' + mainText)
  assert.equal(mainOptions.some((line) => /\bask_user\b/i.test(line)), true, 'main reminder keeps its card advice: ' + jsonText(mainOptions))
  const mainCall = answerCall(mainText, idM)
  assert.equal('taskId' in mainCall || 'stepId' in mainCall, false, 'main answer call carries no task ids: ' + jsonText(mainCall))
  // The two roles do not get the same option list.
  assert.notDeepEqual(taskOptions, mainOptions, 'task and main reminders carry different role options')
})
