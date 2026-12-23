/**
 * PS1-WORKER, a request that waited before its task had a Session (RV2-R6; the review of 5954a1130, N6). Written from the
 * lead's requirement only (black box):
 * - a worker of a task without a Session asks for something: only its manager gets it. The Task Session started afterwards is
 *   reminded of that open request when its FIRST turn (the brief) ends, once, with the call that answers it;
 * - a later turn on its manager's message reminds it only when it was never told (the request could not be read then);
 * - without an open request nothing is told; a Project's lane never gets a reminder.
 *
 * Level: system (./ps1-worker/lanes.mjs), approvals_list scripted on the fake target. Techniques: state transitions (raised ->
 * started -> reminded -> message), DT (open / settled / unreadable x task kind).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { HARNESS, PS1W_WORLD as PS, createTaskSession, json, nameOf, offerEvent, recordedWhere, requestId } from './ps1-worker/fixture.mjs'
import { lanesWorld } from './ps1-worker/lanes.mjs'

const OPTIONS = Object.freeze({ timeout: 300_000 })
let w
before(async () => {
  w = await lanesWorld('ps1w_open')
  assert.deepEqual(await w.h.call('ps1wBoardOpen'), { ok: true })
  await w.h.call('ps1wChanged')
})
after(() => w?.stop())

const reminders = async (sessionId) => (await w.h.call('w03Deliveries', { sessionId })).deliveries.flatMap((d) => d.all.filter((i) => i.origin === WAKE_ORIGIN.pendingRequest).map((i) => i.text || d.text))
/** A card without a Session whose worker's request its manager got and X still lists as open. */
async function waiting(name, projectId) {
  const taskId = await w.card(name, projectId)
  const worker = (await w.worker(taskId)).sessionId
  const request = requestId('open')
  const event = offerEvent(w.fake, K1.EVENT_TYPE.permission, { worker, approvalId: request })
  w.fake.enqueue(event)
  await recordedWhere(w.h, event.eventId, projectId === undefined ? w.on.P : w.on.main, 'its manager')
  w.fake.box.requests.set(worker, [event.payload])
  return { taskId, worker, request }
}
async function reminded(sessionId, count, where) {
  await until(async () => (await reminders(sessionId)).length >= count, HARNESS.budget.deliverMs, HARNESS.budget.pollMs)
  await w.settle(2)
  const texts = await reminders(sessionId)
  assert.equal(texts.length, count, where + ': reminders: ' + json(texts))
  return texts
}
/** Its manager's message, taken in by the Task Session. */
async function message(taskId, sessionId) {
  const key = 'fbtest-open-' + requestId('msg')
  await w.h.call('ps1wTaskMessage', { taskId, key })
  assert.ok(await until(async () => json((await w.h.call('w03Deliveries', { sessionId })).deliveries).includes(key), HARNESS.budget.deliverMs, HARNESS.budget.pollMs), 'the message is taken in')
}

for (const [who, projectId] of [['P\'s', undefined], ['a Default', PS.defaultProject]]) {
  test('RV2-R6-ST ' + who + ' task started while a request of its worker waits: reminded once when the brief\'s turn ended, naming the request, the task and the call; its own reminder turn and its manager\'s next message tell it nothing again', OPTIONS, async () => {
    const row = await waiting('r6' + (projectId ? 'd' : 'p'), projectId)
    try {
      const sessionId = await createTaskSession(w.h, row.taskId)
      const [text] = await reminded(sessionId, 1, 'after the brief')
      for (const word of [row.request, row.taskId, row.worker, nameOf(w.x, K1.TOOL.approvalAnswer)]) assert.ok(text.includes(word), 'names ' + word + ': ' + text)
      await message(row.taskId, sessionId)
      await reminded(sessionId, 1, 'after a manager\'s message')
    } finally { w.fake.box.requests.delete(row.worker) }
  })
}

test('RV2-R6-ST the requests could not be read when the brief\'s turn ended: nothing told then; the turn on the manager\'s message reminds it, once', OPTIONS, async () => {
  const row = await waiting('r6late')
  w.fake.box.approvalsBroken = true
  try {
    const sessionId = await createTaskSession(w.h, row.taskId)
    await reminded(sessionId, 0, 'unreadable')
    w.fake.box.approvalsBroken = false
    await message(row.taskId, sessionId)
    const [text] = await reminded(sessionId, 1, 'after the message')
    assert.ok(text.includes(row.request))
    await message(row.taskId, sessionId)
    await reminded(sessionId, 1, 'told once')
  } finally {
    w.fake.box.approvalsBroken = false
    w.fake.box.requests.delete(row.worker)
  }
})

test('RV2-R6-DT no open request: a task whose worker\'s request was settled meanwhile, one whose worker asked nothing and one without a worker are told nothing, after the brief and after a message; no Project lane ever got a reminder', OPTIONS, async () => {
  const settled = await waiting('r6settled')
  w.fake.box.requests.delete(settled.worker)
  w.fake.live.end(settled.request)
  const quiet = await w.card('r6quiet')
  await w.worker(quiet)
  for (const taskId of [settled.taskId, quiet, await w.card('r6none')]) {
    const sessionId = await createTaskSession(w.h, taskId)
    await message(taskId, sessionId)
    await reminded(sessionId, 0, taskId)
  }
  for (const sessionId of [w.P, w.Q]) assert.deepEqual(await reminders(sessionId), [], 'a Project')
})
