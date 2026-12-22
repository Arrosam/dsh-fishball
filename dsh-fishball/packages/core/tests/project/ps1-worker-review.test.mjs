/**
 * PS1-WORKER self-review findings on real Sessions (2026-12-22; DESIGN §42.11 "Who receives what", "Whose session it is must
 * be certain"). Written from the lead's requirements SR-1, 3, 6, 7, 10 only (black box); SR-2 and AUD-P2-03 are
 * ./ps1-worker-redelivery.test.mjs, SR-SDK ../dsh-escalation-reason.test.mjs.
 * - SR-1 a closing task without a Session: an event its worker raises, or one already queued, is neither admitted nor
 *   recorded again and again while the close runs; delivered once after it: ended -> the last task's Project (main for
 *   Default), refused -> the lane it belonged to;
 * - SR-3 with more managed sessions than one list shows, main reaches one that raised an event before; one that did not is
 *   operation-failed (it may be managed), nothing sent; with a complete list an unlisted id stays forbidden;
 * - SR-6 a live task Agent that never got its Task set-up is set up when its lane has work;
 * - SR-7 a worker whose start was undone is its Project's until the owner hands it to Fishball, then main's, whatever the
 *   remote clock says;
 * - SR-10 while a start is in flight on a target, main's answer to an unheld session there is operation-failed, and works
 *   once the start settled.
 *
 * Level: system (./ps1-worker/lanes.mjs). Techniques: state transitions, DT (new / queued x closed / refused x P / Default),
 * BVA (the 100-session list).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { HARNESS, PS1W_WORLD as PS, admitted, admittedAll, json, marker, messageEvent, nameOf, observed, offerEvent, recordedWhere, recordsOf, requestId, waitTools, workerId } from './ps1-worker/fixture.mjs'
import { handoverEvent, lanesWorld } from './ps1-worker/lanes.mjs'

const RAW = K1.TOOL
const OPTIONS = Object.freeze({ timeout: 400_000 })
const LIST_LIMIT = 100
const START = Object.freeze({ folder: '/tmp/fbtest-review', title: 'fbtest-review', message: 'fbtest-review', attachments: [] })

let w
before(async () => {
  w = await lanesWorld('ps1w_review')
  // Main's first turn also asks the model for a title; a held turn (holdMain) must not hold that request instead.
  await w.h.call('turn', { sessionId: w.main })
})
after(() => w?.stop())
const permission = (worker, request = requestId('review')) => offerEvent(w.fake, K1.EVENT_TYPE.permission, { worker, approvalId: request })
const mainCall = async (raw, args) => {
  const { result, calls } = await observed([w.fake], () => w.h.call('managerCall', { tool: nameOf(w.x, raw), args }))
  return { value: JSON.parse(result.result.text), sent: calls.filter((c) => c.name === raw).map((c) => c.args) }
}

/** Holds main in a turn, so what is queued for it stays queued; answers the release. */
async function holdMain() {
  await w.h.call('startTurn', { sessionId: w.main, holdAt: 1 })
  assert.ok(await until(() => w.h.call('held', { sessionId: w.main }), HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: main is held')
  return () => w.h.call('ps1wRelease', { sessionId: w.main })
}

for (const [who, projectId] of [['P', undefined], ['Default', PS.defaultProject]]) for (const queued of [false, true]) for (const closes of [true, false]) {
  const name = [who, queued ? 'queued' : 'raised', closes ? 'closed' : 'refused'].join('-')
  test('SR-1-' + name + ' a ' + who + ' task without a Session is closing; its worker\'s event ' + (queued ? 'was queued before' : 'is raised meanwhile') + ': for over 5 s nobody admits it and at most two records exist; the close ' + (closes ? 'ends -> its last Project\'s manager' : 'is refused -> the same lane') + ' gets it once', OPTIONS, async () => {
    const card = 'sr1-' + name
    const one = await w.worker(await w.card(card, projectId))
    const manager = projectId === undefined ? w.P : w.main
    const lane = projectId === undefined ? w.on.P : w.on.main
    const event = permission(one.sessionId)
    let release
    if (queued) {
      if (projectId === undefined) await w.archive(w.project.P, true)
      else release = await holdMain()
      w.fake.enqueue(event)
      await recordedWhere(w.h, event.eventId, lane, 'queued')
    }
    await w.card(card, projectId, { closing: true })
    await w.h.call('ps1wChanged')
    if (!queued) w.fake.enqueue(event)
    else if (release) await release()
    else await w.archive(w.project.P, false)
    // Board changes meanwhile must not make it circle.
    for (let i = 0; i < 6; i += 1) { await w.settle(0.25); await w.h.call('ps1wChanged') }
    const during = await recordsOf(w.h, event.eventId)
    assert.ok(during.length <= 2, 'at most two records while closing: ' + during.length)
    for (const sessionId of [w.P, w.main]) assert.deepEqual(await admitted(w.h, sessionId, event.eventId), [], 'admitted by nobody while closing')
    if (closes) await w.detach(one)
    await w.card(card, projectId, { open: !closes, closing: false })
    await w.h.call('ps1wChanged')
    await admittedAll(w.h, manager, [event.eventId], 'after the close')
    await w.settle()
    assert.equal((await admitted(w.h, manager, event.eventId)).length, 1, 'exactly once')
    if (projectId === undefined) await w.never([event.eventId], 'main')
    assert.ok((await recordsOf(w.h, event.eventId)).length <= 3, 'no pile of records')
  })
}

test('SR-3-BVA main and the managed-session list at its limit: the session past the hundredth is messaged when it raised an event before, else operation-failed with nothing sent; one session fewer than the limit: an unlisted id is forbidden', OPTIONS, async () => {
  const box = w.fake.box.workers
  const kept = [...box]
  try {
    box.clear()
    for (let i = 1; i < LIST_LIMIT; i += 1) box.add('fbtest-review-filler-' + i)
    const order = (sessionId) => ({ sessionId, message: marker('sr3'), attachments: [] })
    const unlisted = await mainCall(RAW.sessionMessage, order(workerId('sr3-unlisted')))
    assert.deepEqual([unlisted.value.code, unlisted.sent], ['forbidden', []], '99 listed: ' + json(unlisted.value))
    box.add('fbtest-review-filler-' + LIST_LIMIT)
    const [known, silent] = [workerId('sr3-known'), workerId('sr3-silent')]
    box.add(known)
    box.add(silent)
    const event = permission(known)
    w.fake.enqueue(event)
    await admittedAll(w.h, w.main, [event.eventId], 'the known one\'s event')
    const args = order(known)
    const sent = await mainCall(RAW.sessionMessage, args)
    assert.equal(sent.value.ok, true, 'the 101st, known by its event: ' + json(sent.value))
    assert.deepEqual(sent.sent, [args])
    const refused = await mainCall(RAW.sessionMessage, order(silent))
    assert.deepEqual([refused.value.code, refused.sent], ['operation-failed', []], 'the 102nd, silent: ' + json(refused.value))
  } finally { box.clear(); for (const id of kept) box.add(id) }
})

test('SR-6-ST a live task Agent that never got the Task set-up (DSH opened it before the board named its task) is set up when its lane has work: the Task tools appear and the event is admitted there', OPTIONS, async () => {
  const taskId = await w.card('sr6')
  const sessionId = 'session-fishball-task-fbtestsr6' + Date.now()
  assert.equal(await w.h.call('ps1wOpenBare', { taskId, sessionId }), true, 'harness: open and bound')
  const tools = [nameOf(w.x, RAW.sessionStart), nameOf(w.x, RAW.approvalAnswer)]
  const bare = await w.h.call('w03ToolNames', { sessionId })
  assert.deepEqual(tools.filter((n) => bare.includes(n)), [], 'harness: not set up')
  const event = permission((await w.worker(taskId)).sessionId)
  w.fake.enqueue(event)
  await admittedAll(w.h, sessionId, [event.eventId], 'its lane')
  await waitTools(w.h, sessionId, tools, 'set up')
  await w.never([event.eventId], 'main')
})

/** `task`'s start with its attach held; answers {done, worker}. */
async function heldStart(task) {
  await waitTools(w.h, task.sessionId, [nameOf(w.x, RAW.sessionStart)], 'the Task\'s start')
  await w.h.call('ps1wClearLog')
  await w.h.call('ps1wAttachHold')
  const done = w.h.call('call', { sessionId: task.sessionId, name: nameOf(w.x, RAW.sessionStart), via: 'definition', args: { ...START, taskId: task.taskId } })
  let attach
  assert.ok(await until(async () => { attach = (await w.h.call('ps1wLog', { method: PS.method.attach })).at(-1); return attach !== undefined }, HARNESS.budget.routeMs, HARNESS.budget.pollMs), 'harness: the attach is asked')
  return { done, worker: attach.args.sessionId }
}

test('SR-7-ST a worker whose start was undone: its event goes to the Project; the owner\'s handover, dated an hour behind by the remote clock, and every later event go to main', OPTIONS, async () => {
  await w.h.call('ps1wScript', { attach: [{ ok: false, code: 'TASK_STOPPED', field: 'taskId' }] })
  const { done, worker } = await heldStart(await w.led('sr7'))
  await w.h.call('ps1wAttachRelease')
  assert.equal((await done).value?.ok, false, 'harness: the start is undone')
  const early = permission(worker)
  w.fake.enqueue(early)
  await recordedWhere(w.h, early.eventId, w.on.P, 'before the handover')
  const handover = handoverEvent(w.fake, worker)
  w.fake.enqueue({ ...handover, at: Date.now() - 3_600_000 })
  await recordedWhere(w.h, handover.eventId, w.on.main, 'the handover')
  const late = permission(worker)
  w.fake.enqueue(late)
  await recordedWhere(w.h, late.eventId, w.on.main, 'after it')
  await w.settle()
  await w.onlyOn(late.eventId, w.on.main, 'after it')
  await w.never([early.eventId], 'main')
})

test('SR-10-ST main answers an unheld session\'s request while a start is in flight on that target: operation-failed, nothing sent; the same answer is sent once the start settled', OPTIONS, async () => {
  const free = await w.worker(null)
  const request = requestId('sr10')
  const event = permission(free.sessionId, request)
  w.fake.enqueue(event)
  await admittedAll(w.h, w.main, [event.eventId], 'main\'s request')
  const args = { sessionId: free.sessionId, approvalId: request, offerId: K1.formatOfferId(request, K1.OFFER_ID.firstRevision), answer: { decision: 'allow', risk: 'low', reason: 'fbtest review' } }
  const { done } = await heldStart(await w.led('sr10'))
  try {
    const during = await mainCall(RAW.approvalAnswer, args)
    assert.deepEqual([during.value.code, during.sent], ['operation-failed', []], json(during.value))
  } finally { await w.h.call('ps1wAttachRelease') }
  assert.equal((await done).value?.ok, true, 'harness: the start settled')
  const settled = await mainCall(RAW.approvalAnswer, args)
  assert.equal(settled.value.ok, true, json(settled.value))
  assert.deepEqual(settled.sent, [args])
})
