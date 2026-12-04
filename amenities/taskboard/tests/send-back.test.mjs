// V3 Send back (docs/design/taskboard-v3/README.md "Send back: decide the review, not the binding snapshot"; the lead's
// contract of 2026-12-04): the decision is taken on the filed review id and the currently attached sessions at commit,
// through the real owner route; the waiting panel's review row refreshes on binding and session-state changes.
// Techniques: DT (the decision table: no session / idle new set / status left / newer review / running / waiting /
// unknown), BVA (feedback 0 / 1 / 500 / 501 code points), ST (accept → repeat; refuse → retry). No implementation file
// was read.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { CODE, FAKE_CORE, FIXTURE, PROJECT, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, codePoints } from './system/constants.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'
import { row, sessionOf, setWorker, sortedKeys, worker } from './system/cases.mjs'
import { activityHas, openTask, refusedRoute, sessionOps } from './system/owner.mjs'

const world = sharedWorld('tb-send-back')
const sendBack = (tb, body) => tb.post(SEND_BACK.route, body)
const waitingRow = async (tb, taskId) => (await tb.call('coreWaitingRows', { source: SEND_BACK.source })).find((r) => r.taskId === taskId)
const watch = { kind: FAKE_CORE.watch.waiting, name: SEND_BACK.source }
const changes = (tb) => tb.call('coreWatchCount', watch)
/** Waits until the waiting provider has notified more than `count` times (harness timing). */
async function notifiedAfter(tb, count, why) {
  assert.ok(await until(async () => (await changes(tb)) > count, WAIT.untilMs, WAIT.pollMs), 'the review row was refreshed: ' + why)
}
/** An awaiting_review task with one idle attached session (attach → in_progress → awaiting_review with a review). */
async function filed(tb, label) {
  const id = await openTask(tb, 'send back ' + label, STATUS.awaitingReview)
  await tb.quiet()
  const task = await tb.task(id)
  assert.ok(task.review?.id, 'precondition: a filed review: ' + json(task))
  return { id, task, reviewId: task.review.id, session: task.sessions[0] }
}
/** The row's facts: its id is the review id, the review and the current attached sessions. */
function assertRow(r, task, sessionIds) {
  assert.ok(r, 'a review row for ' + task.id)
  assert.deepEqual(sortedKeys(r).filter((k) => SEND_BACK.rowKeys.includes(k)), SEND_BACK.rowKeys, json(r))
  assert.deepEqual([r.id, r.taskId, r.review?.id], [task.review.id, task.id, task.review.id], json(r))
  assert.deepEqual(r.sessions.map((s) => s.sessionId), sessionIds, 'the current roster: ' + json(r.sessions))
  for (const s of r.sessions) assert.deepEqual(sortedKeys(s), SEND_BACK.sessionKeys, json(s))
}
/**
 * Accept: 200, todo, the review closed, the feedback in the activity, exactly one wake (dedupe key ending
 * owner:<reviewId>) naming the task, idle bindings kept, no session started, stopped or released, the row gone; a
 * repeat is refused (the task is todo) and sends nothing more.
 */
async function assertAccepted(tb, f, body) {
  const before = await tb.task(f.id)
  const [mark, bridge] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const r = await sendBack(tb, body)
  assert.equal(r.status, ROUTE.status.ok, r.text)
  assert.deepEqual([r.json?.ok, r.json?.task?.status], [true, STATUS.todo], r.text)
  await tb.quiet()
  const after = await tb.task(f.id)
  assert.equal(after.status, STATUS.todo)
  assert.equal(after.review ?? null, null, 'the review is closed: ' + json(after.review))
  assert.ok(activityHas(after, body.feedback.trim()), 'the activity records the feedback: ' + json(after.activity))
  assert.deepEqual(after.sessions.map((s) => s.bindingId), before.sessions.map((s) => s.bindingId), 'idle bindings stay attached')
  const wakes = (await tb.notices(mark)).filter((n) => n.wake === true)
  assert.equal(wakes.length, 1, 'one coordinator wake: ' + json(wakes.map((n) => [n.dedupeKey, n.text])))
  assert.ok(String(wakes[0].dedupeKey).endsWith(SEND_BACK.dedupeEnd(f.reviewId)), 'keyed by the review: ' + wakes[0].dedupeKey)
  assert.ok(String(wakes[0].text).includes(f.id), 'the wake names the task')
  assert.deepEqual(await sessionOps(tb, bridge), [], 'no session stopped or released')
  assert.ok((await tb.call('coreBridgeCalls', { from: bridge })).every((c) => c.op === FAKE_CORE.sessionsList), 'no session started or prompted')
  assert.equal(await waitingRow(tb, f.id), undefined, 'the decided row leaves the panel')
  const repeatMark = await tb.noticeMark()
  const repeat = await sendBack(tb, body)
  refusedRoute(repeat, ROUTE.status.conflict, SEND_BACK.code.statusChanged)
  assert.equal(repeat.json?.status, STATUS.todo, repeat.text)
  await tb.quiet()
  assert.equal(await tb.noticeMark(), repeatMark, 'no second notice')
}
/** A refusal: 409 with `code`, the task, its review and the outbox unchanged, no session call. Answers the answer. */
async function assertRefused(tb, f, body, code) {
  await tb.quiet()
  const before = await tb.task(f.id)
  const [mark, bridge] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const r = await sendBack(tb, body)
  refusedRoute(r, ROUTE.status.conflict, code)
  await tb.quiet()
  const after = await tb.task(f.id)
  assert.deepEqual([after.status, after.version, after.review?.id], [before.status, before.version, before.review?.id], 'nothing changed: ' + json(after))
  assert.equal(await tb.noticeMark(), mark, 'no notice')
  assert.deepEqual(await sessionOps(tb, bridge), [], 'nothing stopped')
  return r
}
const bodyOf = (f, feedback = SEND_BACK.feedback('ok')) => ({ taskId: f.id, reviewId: f.reviewId, feedback })

// ================================================================= the decision table (DT)
row(world, 'TBSB-DT-01', 'last session detached', 'the review\'s last session detaches: the row refreshes in place (same id, no session); Send back after Fishball\'s stop was already spent accepts with one wake, ignoring a stale expectedVersion', async (tb) => {
  const f = await filed(tb, 'detached')
  assertRow(await waitingRow(tb, f.id), f.task, [f.session.sessionId])
  assert.ok(await tb.call('coreWatch', watch), 'the waiting provider offers onChange')
  const count = await changes(tb)
  await tb.ok(TOOL.detach, { taskId: f.id, bindingId: f.session.bindingId })
  await notifiedAfter(tb, count, 'detach of the last session')
  assertRow(await waitingRow(tb, f.id), await tb.task(f.id), [])
  await tb.ownerTurn()
  await assertAccepted(tb, f, { ...bodyOf(f, 'y'), expectedVersion: 0 })
})
row(world, 'TBSB-DT-01', 'idle new set', 'detach the filing session and attach a different idle one: the row shows the new roster under the same id; Send back accepts (500 code points of feedback) and keeps the new idle binding', async (tb) => {
  const f = await filed(tb, 'new set')
  assert.ok(await tb.call('coreWatch', watch))
  let count = await changes(tb)
  await tb.ok(TOOL.detach, { taskId: f.id, bindingId: f.session.bindingId })
  await notifiedAfter(tb, count, 'detach')
  count = await changes(tb)
  const next = await worker(tb)
  await tb.attach(f.id, next, TARGET.a.targetId)
  await notifiedAfter(tb, count, 'idle attach')
  const now = await tb.task(f.id)
  assert.deepEqual([now.status, now.review?.id], [STATUS.awaitingReview, f.reviewId], 'an idle attach keeps the review pending')
  assertRow(await waitingRow(tb, f.id), now, [next])
  const feedback = '  ' + 'f'.repeat(SEND_BACK.feedbackMax) + '  '
  assert.equal(codePoints(feedback.trim()), SEND_BACK.feedbackMax, 'test data at the bound')
  await assertAccepted(tb, f, bodyOf(f, feedback))
  assert.ok(sessionOf(await tb.task(f.id), next), 'the new idle session stays attached')
})
row(world, 'TBSB-DT-01', 'status left', 'the task left awaiting_review (Fishball dropped it): 409 REVIEW_STATUS_CHANGED naming the current status', async (tb) => {
  const f = await filed(tb, 'status left')
  await tb.ok(TOOL.update, { id: f.id, status: STATUS.dropped })
  const r = await assertRefused(tb, f, bodyOf(f), SEND_BACK.code.statusChanged)
  assert.equal(r.json?.status, STATUS.dropped, r.text)
})
row(world, 'TBSB-DT-01', 'newer review', 'a newer review was filed (the worker ran, went idle and Fishball filed again): the row is replaced by the new id; Send back of the old id is 409 REVIEW_REPLACED', async (tb) => {
  const f = await filed(tb, 'replaced')
  const s = f.session.sessionId
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(f.id, (t) => t.status === STATUS.inProgress, 'the worker resumes')
  await setWorker(tb, s, { running: false })
  await tb.taskWhen(f.id, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle, 'the worker is idle again')
  await tb.ok(TOOL.update, { id: f.id, status: STATUS.awaitingReview, review: { whatToReview: 'fbtest the revised result', howToVerify: 'fbtest compare the new totals' } })
  const now = await tb.task(f.id)
  assert.notEqual(now.review.id, f.reviewId, 'precondition: a new review id')
  assert.equal((await waitingRow(tb, f.id))?.id, now.review.id, 'the row is the new review')
  await assertRefused(tb, { ...f }, bodyOf(f), SEND_BACK.code.replaced)
})
// The lead (2026-12-04): the refresh may let the host's own rule move the task (running → in_progress, waiting → blocked);
// that move is the host's. Send back itself must name the worker and do nothing: no todo, no feedback, no owner wake.
for (const [state, flags] of [[SESSION_STATE.running, { running: true }], [SESSION_STATE.waiting, { running: false, pendingInteraction: true }]]) {
  row(world, 'TBSB-DT-01', state, 'an attached session is ' + state + ' when the decision is taken (seen by the refresh before the host\'s own observation): 409 REVIEW_SESSION_BUSY {sessionId, targetId, state ' + state + '}; Send back has no effect (no todo, no feedback, no owner wake) and stops nothing', async (tb) => {
    const f = await filed(tb, state)
    await setWorker(tb, f.session.sessionId, { ...flags, quiet: true })
    try {
      const [mark, bridge] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
      const body = bodyOf(f)
      const r = await sendBack(tb, body)
      refusedRoute(r, ROUTE.status.conflict, SEND_BACK.code.busy)
      assert.deepEqual([r.json?.sessionId, r.json?.targetId, r.json?.state], [f.session.sessionId, TARGET.a.targetId, state], r.text)
      await tb.quiet()
      const after = await tb.task(f.id)
      assert.notEqual(after.status, STATUS.todo, 'not sent back')
      assert.ok(!activityHas(after, body.feedback), 'no feedback recorded: ' + json(after.activity))
      assert.deepEqual((await tb.notices(mark)).filter((n) => String(n.dedupeKey).endsWith(SEND_BACK.dedupeEnd(f.reviewId))), [], 'no owner wake')
      assert.deepEqual(await sessionOps(tb, bridge), [], 'nothing stopped')
    } finally { await tb.call('coreTargetsNotify') }
  })
}
row(world, 'TBSB-DT-01', 'unknown', 'the attached session\'s target is unreachable: the row shows the session unknown; 409 REVIEW_UNAVAILABLE {sessionId, targetId}; once the target is back the same Send back accepts', async (tb) => {
  const f = await filed(tb, 'unknown')
  assert.ok(await tb.call('coreWatch', watch))
  const count = await changes(tb)
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  await tb.taskWhen(f.id, (t) => sessionOf(t, f.session.sessionId)?.state === SESSION_STATE.unknown, 'precondition: unknown')
  await notifiedAfter(tb, count, 'an observed session-state change')
  assert.equal((await waitingRow(tb, f.id))?.sessions[0]?.state, SESSION_STATE.unknown)
  const body = bodyOf(f)
  const r = await assertRefused(tb, f, body, SEND_BACK.code.unavailable)
  assert.deepEqual([r.json?.sessionId, r.json?.targetId], [f.session.sessionId, TARGET.a.targetId], r.text)
  await tb.call('coreTargets', { targets: [connected(TARGET.a)] })
  await tb.taskWhen(f.id, (t) => sessionOf(t, f.session.sessionId)?.state === SESSION_STATE.idle, 'the target is back')
  await assertAccepted(tb, f, body)
})
row(world, 'TBSB-ST-01', 'move and edit', 'a Project move and a title edit of the reviewed task keep the row id and do not make Send back refuse', async (tb) => {
  const f = await filed(tb, 'moved')
  const p = await tb.createProject(FIXTURE.name('send back destination'))
  await tb.ok(TOOL.update, { id: f.id, project_id: p.id })
  await tb.ok(TOOL.update, { id: f.id, title: FIXTURE.title('send back retitled') })
  assert.equal((await waitingRow(tb, f.id))?.id, f.reviewId, 'the same row')
  await assertAccepted(tb, f, bodyOf(f))
  assert.equal((await tb.task(f.id)).project_id, p.id, 'the decision keeps the folder')
})

// ================================================================= the body (BVA, EP)
row(world, 'TBSB-BVA-01', 'feedback and task', 'feedback missing, empty, blank or 501 code points is 400 invalid-input field feedback; an unknown task 404 not-found; nothing changes', async (tb) => {
  const f = await filed(tb, 'bad bodies')
  const before = await tb.task(f.id)
  const mark = await tb.noticeMark()
  for (const feedback of [undefined, '', ' \t\n ', 'f'.repeat(SEND_BACK.feedbackMax + 1)]) {
    refusedRoute(await sendBack(tb, { taskId: f.id, reviewId: f.reviewId, ...(feedback === undefined ? {} : { feedback }) }), ROUTE.status.badRequest, CODE.invalidInput, SEND_BACK.field)
  }
  refusedRoute(await sendBack(tb, { ...bodyOf(f), taskId: FIXTURE.oldId(997) }), ROUTE.status.notFound, CODE.notFound)
  assert.deepEqual(await tb.task(f.id), before)
  assert.equal(await tb.noticeMark(), mark)
  assert.equal((await tb.task(f.id)).project_id, PROJECT.defaultId)
})