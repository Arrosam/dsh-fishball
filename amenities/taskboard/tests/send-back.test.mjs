// V3 Send back (docs/design/taskboard-v3 "Send back: decide the review, not the binding snapshot"): the decision on
// the filed review id and the sessions attached at commit, through the real owner route; the waiting panel's review card
// (REVIEW_CARD, the owner 2026-12-11) refreshes on binding and session-state changes.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { APPROVE, CARD_ANSWER, CODE, FAKE_CORE, FIXTURE, REVIEW_CARD, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, codePoints } from './system/constants.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'
import { inputs, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { activityHas, openTask, refusedRoute, sessionOps } from './system/owner.mjs'
import { assertRoster, cardSessions, reviewCard as waitingRow } from './system/waiting.mjs'

const world = sharedWorld('tb-send-back')
const sendBack = (tb, body) => tb.post(SEND_BACK.route, body)
const watch = { kind: FAKE_CORE.watch.waiting, name: REVIEW_CARD.source }
const changes = (tb) => tb.call('coreWatchCount', watch)
const notifiedAfter = async (tb, count, why) => assert.ok(await until(async () => (await changes(tb)) > count, WAIT.untilMs, WAIT.pollMs), 'the review card was refreshed: ' + why)
/** An awaiting_review task with one idle attached session and its filed review. */
async function filed(tb, label) {
  const id = await openTask(tb, 'send back ' + label, STATUS.awaitingReview)
  await tb.quiet()
  const task = await tb.task(id)
  return { id, task, reviewId: task.review.id, session: task.sessions[0] }
}
/** The card: its ids are the review id, its header the title; its roster one line per attached session (`states`, in order). */
function assertRow(r, task, states) {
  assert.deepEqual([r?.cardId, r?.question?.id, r?.question?.header], [task.review.id, task.review.id, task.title], json(r))
  assertRoster(r, states.map((state) => REVIEW_CARD.sessionLine(FIXTURE.remoteTitle, state)))
}
/**
 * Accept: 200 in_progress (v4), the review closed, the feedback in the activity, idle bindings kept, no session
 * started, stopped or released, the card gone; a repeat is refused and sends nothing. The owner instruction goes to
 * the coordinator (main) for a Default task (or through p_default's resolution), or to the owning Project lane for
 * `projectId` after a move to a non-Default Project - never main.
 */
async function assertAccepted(tb, f, body, { projectId = null } = {}) {
  const before = await tb.task(f.id)
  const [mark, projectMark, bridge] = [await tb.noticeMark(), await tb.call('coreProjectQueueCount'), await tb.call('coreBridgeCount')]
  const r = await sendBack(tb, body)
  assert.deepEqual([r.status, r.json?.ok, r.json?.task?.status], [ROUTE.status.ok, true, STATUS.inProgress], r.text)
  await tb.quiet()
  const after = await tb.task(f.id)
  assert.deepEqual([after.status, after.review ?? null, activityHas(after, body.feedback.trim())], [STATUS.inProgress, null, true], 'in_progress, review closed, feedback recorded: ' + json(after))
  assert.deepEqual(after.sessions.map((s) => s.bindingId), before.sessions.map((s) => s.bindingId), 'idle bindings stay attached')
  const wakes = await tb.wakes(mark)
  if (projectId === null) {
    assert.equal(wakes.length, 1, 'one coordinator wake: ' + json(wakes.map((n) => [n.dedupeKey, n.text])))
    assert.ok(String(wakes[0].dedupeKey).endsWith(SEND_BACK.dedupeEnd(f.reviewId)) && String(wakes[0].text).includes(f.id), 'keyed by the review, naming the task')
    assert.ok(String(wakes[0].text).includes(JSON.stringify(body.feedback.trim())), 'the wake quotes the feedback: ' + wakes[0].text)
  } else {
    assert.deepEqual(wakes, [], 'no coordinator/main wake for a non-Default Project instruction: ' + json(wakes.map((n) => [n.dedupeKey, n.text])))
    const calls = await tb.call('coreProjectQueue', { from: projectMark })
    const sent = calls.filter((call) => call.projectId === projectId && (call.events ?? []).some((event) => String(event.key).endsWith(SEND_BACK.dedupeEnd(f.reviewId))))
    assert.equal(sent.length, 1, 'one Project-lane instruction on ' + projectId + ': ' + json(calls))
    const [call] = sent
    const [event] = call.events.filter((item) => String(item.key).endsWith(SEND_BACK.dedupeEnd(f.reviewId)))
    assert.equal(call.taskId, f.id, 'instruction carries the open task id stamp: ' + json(call))
    assert.equal(event.wake, true, 'instruction wakes the owning Project manager: ' + json(event))
    assert.equal(event.payloadRef?.projectId, projectId, 'instruction addressed to the owning Project: ' + json(event))
    assert.ok(String(event.summary).includes(f.id), 'the instruction names the task: ' + event.summary)
    assert.ok(String(event.summary).includes(JSON.stringify(body.feedback.trim())), 'the instruction quotes the feedback: ' + event.summary)
  }
  assert.deepEqual(await sessionOps(tb, bridge), [], 'no session stopped or released')
  assert.ok((await tb.call('coreBridgeCalls', { from: bridge })).every((c) => c.op === FAKE_CORE.sessionsList), 'no session started or prompted')
  assert.equal(await waitingRow(tb, f.id), undefined, 'the decided card leaves the panel')
  assert.equal((await assertRefused(tb, f, body, SEND_BACK.code.statusChanged)).json?.status, STATUS.inProgress, 'a repeat')
}
/** A refusal: 409 with `code`, the task, its review and the outbox unchanged, no session call. Answers the answer. */
async function assertRefused(tb, f, body, code) {
  await tb.quiet()
  const before = await tb.task(f.id)
  const [mark, projectMark, bridge] = [await tb.noticeMark(), await tb.call('coreProjectQueueCount'), await tb.call('coreBridgeCount')]
  const r = await sendBack(tb, body)
  refusedRoute(r, ROUTE.status.conflict, code)
  await tb.quiet()
  const after = await tb.task(f.id)
  assert.deepEqual([after.status, after.version, after.review?.id, await tb.noticeMark(), await tb.call('coreProjectQueueCount'), await sessionOps(tb, bridge)], [before.status, before.version, before.review?.id, mark, projectMark, []], 'nothing changed, told, queued or stopped')
  return r
}
const bodyOf = (f, feedback = SEND_BACK.feedback('ok')) => ({ taskId: f.id, reviewId: f.reviewId, feedback })

row(world, 'TBSB-DT-01', 'roster changes', 'the review\'s last session detaches: the card refreshes in place (same id, no Sessions section); after Fishball\'s stop is spent a different idle session is attached: the card refreshes with the new roster under the same id and the review stays pending; Send back (a 620-code-point multibyte/astral feedback, a stale expectedVersion ignored) accepts with one wake quoting it complete and keeps the new idle binding', async (tb) => {
  const f = await filed(tb, 'roster')
  assertRow(await waitingRow(tb, f.id), f.task, [SESSION_STATE.idle])
  assert.ok(await tb.call('coreWatch', watch), 'the review provider offers onChange')
  let count = await changes(tb)
  await tb.ok(TOOL.detach, { taskId: f.id, bindingId: f.session.bindingId })
  await notifiedAfter(tb, count, 'detach of the last session')
  assertRow(await waitingRow(tb, f.id), await tb.task(f.id), [])
  await tb.ownerTurn()
  count = await changes(tb)
  const next = await worker(tb)
  await tb.attach(f.id, next, TARGET.a.targetId)
  await notifiedAfter(tb, count, 'idle attach')
  const now = await tb.task(f.id)
  assert.deepEqual([now.status, now.review?.id], [STATUS.awaitingReview, f.reviewId], 'an idle attach keeps the review pending')
  assertRow(await waitingRow(tb, f.id), now, [SESSION_STATE.idle])
  const feedback = '  ' + CARD_ANSWER.make('roster') + '  '
  assert.equal(codePoints(feedback.trim()), CARD_ANSWER.long, 'test data beyond the removed bound')
  assert.ok(CARD_ANSWER.long > CARD_ANSWER.legacyMax, 'test data over 500 code points')
  await assertAccepted(tb, f, { ...bodyOf(f, feedback), expectedVersion: 0 })
  assert.ok(sessionOf(await tb.task(f.id), next), 'the new idle session stays attached')
})
row(world, 'TBSB-DT-01', 'decision gone', 'the task left awaiting_review (Fishball dropped it): 409 REVIEW_STATUS_CHANGED naming the current status; a newer review was filed (the worker ran, went idle and Fishball filed again): the card is replaced by the new id and Send back of the old id is 409 REVIEW_REPLACED', async (tb) => {
  const left = await filed(tb, 'status left')
  await tb.ok(TOOL.update, { id: left.id, status: STATUS.dropped })
  assert.equal((await assertRefused(tb, left, bodyOf(left), SEND_BACK.code.statusChanged)).json?.status, STATUS.dropped)
  const f = await filed(tb, 'replaced')
  const s = f.session.sessionId
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(f.id, (t) => t.status === STATUS.inProgress, 'the worker resumes')
  await setWorker(tb, s, { running: false })
  await tb.taskWhen(f.id, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle, 'the worker is idle again')
  await tb.ok(TOOL.update, { id: f.id, status: STATUS.awaitingReview, review: { whatToReview: 'fbtest the revised result', howToVerify: 'fbtest compare the new totals' } })
  const now = await tb.task(f.id)
  assert.deepEqual([now.review.id !== f.reviewId, (await waitingRow(tb, f.id))?.cardId], [true, now.review.id], 'a new review id; the card is the new review')
  await assertRefused(tb, f, bodyOf(f), SEND_BACK.code.replaced)
  // V3: Approve checks the review id before its expectedVersion, so it refuses the old id alike.
  refusedRoute(await tb.post(APPROVE.route, { taskId: f.id, reviewId: f.reviewId, expectedVersion: now.version }), ROUTE.status.conflict, SEND_BACK.code.replaced)
})
// The lead (2026-12-04): the host's own rule may move the task meanwhile; Send back itself names the worker and does nothing.
row(world, 'TBSB-DT-01', 'busy', 'an attached session is running or waiting when the decision is taken (seen by the refresh before the host\'s own observation): 409 REVIEW_SESSION_BUSY {sessionId, targetId, state}; Send back has no effect (no feedback, no owner wake) and stops nothing', async (tb) => {
  await inputs([[SESSION_STATE.running, { running: true }], [SESSION_STATE.waiting, { running: false, pendingInteraction: true }]], async (state, flags) => {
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
      // v4: in_progress no longer tells a send back apart (the host's rule may move a running task there itself).
      assert.deepEqual([activityHas(after, body.feedback), await sessionOps(tb, bridge)], [false, []], 'not sent back, no feedback, nothing stopped: ' + json(after))
      assert.deepEqual((await tb.notices(mark)).filter((n) => String(n.dedupeKey).endsWith(SEND_BACK.dedupeEnd(f.reviewId))), [], 'no owner wake')
    } finally { await tb.call('coreTargetsNotify') }
  })
})
row(world, 'TBSB-DT-01', 'unknown', 'the attached session\'s target is unreachable: the card lists the session unknown; 409 REVIEW_UNAVAILABLE {sessionId, targetId}; once the target is back the same Send back accepts', async (tb) => {
  const f = await filed(tb, 'unknown')
  assert.ok(await tb.call('coreWatch', watch))
  const count = await changes(tb)
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  await tb.taskWhen(f.id, (t) => sessionOf(t, f.session.sessionId)?.state === SESSION_STATE.unknown, 'precondition: unknown')
  await notifiedAfter(tb, count, 'an observed session-state change')
  assert.deepEqual(cardSessions(await waitingRow(tb, f.id)), [REVIEW_CARD.sessionLine(FIXTURE.remoteTitle, SESSION_STATE.unknown)])
  const body = bodyOf(f)
  const r = await assertRefused(tb, f, body, SEND_BACK.code.unavailable)
  assert.deepEqual([r.json?.sessionId, r.json?.targetId], [f.session.sessionId, TARGET.a.targetId], r.text)
  await tb.call('coreTargets', { targets: [connected(TARGET.a)] })
  await tb.taskWhen(f.id, (t) => sessionOf(t, f.session.sessionId)?.state === SESSION_STATE.idle, 'the target is back')
  await assertAccepted(tb, f, body)
})
row(world, 'TBSB-ST-01', 'body, move and edit', 'feedback missing, empty or blank is 400 invalid-input field feedback and an unknown task 404 not-found, changing nothing; a 501-code-point and a 620-code-point multibyte/astral feedback are accepted and quoted complete; a Project move and a title edit of the reviewed task keep the card id and do not make Send back refuse', async (tb) => {
  const f = await filed(tb, 'moved')
  const [before, mark] = [await tb.task(f.id), await tb.noticeMark()]
  for (const feedback of [undefined, '', ' \t\n ']) {
    refusedRoute(await sendBack(tb, { taskId: f.id, reviewId: f.reviewId, ...(feedback === undefined ? {} : { feedback }) }), ROUTE.status.badRequest, CODE.invalidInput, SEND_BACK.field)
  }
  refusedRoute(await sendBack(tb, { ...bodyOf(f), taskId: FIXTURE.oldId(997) }), ROUTE.status.notFound, CODE.notFound)
  assert.deepEqual([await tb.task(f.id), await tb.noticeMark()], [before, mark], 'nothing changed')
  const p = await tb.createProject(FIXTURE.name('send back destination'))
  await tb.ok(TOOL.update, { id: f.id, project_id: p.id })
  await tb.ok(TOOL.update, { id: f.id, title: FIXTURE.title('send back retitled') })
  assert.equal((await waitingRow(tb, f.id))?.cardId, f.reviewId, 'the same card')
  const atBoundary = '  ' + '退'.repeat(CARD_ANSWER.legacyMax + 1) + '  '
  await assertAccepted(tb, f, bodyOf(f, atBoundary), { projectId: p.id })
  assert.equal((await tb.task(f.id)).project_id, p.id, 'the decision keeps the folder')
  const g = await filed(tb, 'long moved')
  const p2 = await tb.createProject(FIXTURE.name('send back long destination'))
  await tb.ok(TOOL.update, { id: g.id, project_id: p2.id })
  const long = CARD_ANSWER.make('send back route')
  await assertAccepted(tb, g, bodyOf(g, long), { projectId: p2.id })
  assert.equal((await tb.task(g.id)).project_id, p2.id, 'the decision keeps the folder')
})
