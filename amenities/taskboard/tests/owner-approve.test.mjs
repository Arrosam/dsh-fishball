// System rows of the owner's Approve (AP: C §3.1 "Approve", §4 Approve and its routes row; the approved design
// docs/proposals/taskboard-approve/ on taskboard-approve-design @5227ccf1; the lead's requirements of 2026-11-30; V3:
// the review id is mandatory): only an awaiting_review task is approved; one commit sets done (version + 1) with an owner
// line, the task leaves the open count, Fishball gets exactly one information-only decision; every refusal changes
// nothing and tells nobody. The shared close (each session stopped, detached and released; a failed stop or release
// still approves) is close.test.mjs; here its owner line and notice. One booted DSH with the fake core; see
// USE-CASES.md "The owner's Approve" (TBA-*).
import assert from 'node:assert/strict'
import { APPROVE, CLOSED_STATUSES, CODE, FAKE_CORE, FIXTURE, INVENTORY, OWNER, REVIEW_DECISION, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL } from './system/constants.mjs'
import { inputs, listPage, row, setWorker, statusChange, worker } from './system/cases.mjs'
import { BAD_BODIES, BAD_REVIEW_BODIES, activityHas, approve, approveBodyOf, assertStopThenRelease, closeRouteAnswer, closedTask, openTask, refusedRoute, reviewTask, sessionOps, unchanged } from './system/owner.mjs'
import { ask, stateIs, taskAt, whenBlocked } from './system/waiting.mjs'
import { failed, isWake, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-approve')
/** C §2 statuses other than awaiting_review: each refused (EP). */
const NOT_AWAITING = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.done, STATUS.dropped])
const { released, stopped, failed: couldNotStop } = OWNER.outcome

/** An awaiting_review task without a session (reviewTask; `options` as reviewTask), the manager quiet; answers its id. */
async function awaiting(tb, label, options) {
  const id = await reviewTask(tb, label, options)
  await tb.quiet()
  return id
}
/** The notices naming `id` since `mark`, after the manager settled. */
async function namingAfterQuiet(tb, id, mark) { await tb.quiet(); return tb.noticesOf(id, mark) }
/** AP: a refusal changes nothing — the same revision and task — and no notice names the task. */
async function assertNothing(tb, before, id, mark) {
  await unchanged(tb, before, id)
  assert.deepEqual((await namingAfterQuiet(tb, id, mark)).map((n) => n.text), [], 'a refusal tells Fishball nothing')
}
/** V3 (the lead, 2026-12-04): a task no longer awaiting review refuses the decision with its current status. */
function statusChanged(r, status) {
  refusedRoute(r, ROUTE.status.conflict, REVIEW_DECISION.statusChanged)
  assert.equal(r.json?.status, status, 'the current status: ' + r.text)
}
/**
 * AP, C §3.1 Approve: approves `id` at its current version: a 200 {ok, revision, task, sessions} whose task is the
 * board's TaskView, done at a higher version with no session left, the status line and the owner line "approved by the
 * owner" then "; " and each session's line (OWNER.sessionLine). Answers {answer, outcomes, before, mark, from}.
 */
async function approveNow(tb, id) {
  await tb.quiet()
  const before = await tb.task(id)
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const r = await approve(tb, await approveBodyOf(tb, id, { expectedVersion: before.version }))
  const outcomes = closeRouteAnswer(r, id, STATUS.done)
  const view = await tb.board()
  assert.equal(r.json.revision, view.revision, 'the answer\'s revision is the board\'s')
  const t = view.tasks.find((x) => x.id === id)
  const facts = (x) => [x.id, x.title, x.status, x.version, x.project_id, (x.sessions ?? []).map((s) => s.bindingId), Array.isArray(x.allowed), Array.isArray(x.activity), typeof x.wake?.state]
  assert.deepEqual(facts(r.json.task), facts(t), 'the answer\'s task is the board\'s TaskView: ' + json([r.json.task, t]))
  assert.equal(outcomes.size, before.sessions.length, 'one entry per attached session: ' + r.text)
  assert.deepEqual([t.status, t.sessions], [STATUS.done, []], 'done, every attachment closed: ' + json(t))
  assert.ok(t.version > before.version, 'a higher version: ' + json([before.version, t.version]))
  const owner = APPROVE.ownerLine(r.json.sessions.map((x) => OWNER.sessionLine(x.sessionId, x.targetId, x.outcome)))
  assert.ok(activityHas(t, OWNER.statusLine(STATUS.awaitingReview, STATUS.done)), 'status line: ' + json(t.activity))
  assert.ok((t.activity ?? []).some((a) => a.kind === OWNER.ownerKind && a.text === owner), 'an owner line "' + owner + '": ' + json(t.activity))
  return { answer: r.json, outcomes, before, mark, from }
}
/** AP: after an owner turn exactly one information-only decision names the task, and only one wake (no recurring one). */
async function assertDecisionNotice(tb, id, title, mark) {
  await tb.ownerTurn()
  const named = await namingAfterQuiet(tb, id, mark)
  assert.equal(named.filter((n) => n.text.includes(APPROVE.decisionNotice(title, id))).length, 1, 'one information-only decision in the coordinator batch: ' + json(named))
  assert.equal(named.filter(isWake).length, 1, 'no duplicate or recurring wake once Done')
}

// ================================================================= AP: the source status and the commit (EP, UC, ST)
row(world, 'TBA-EP-01', 'not awaiting review', '(updated, V3) POST approve of a ' + NOT_AWAITING.join(' / ') + ' task is 409 REVIEW_STATUS_CHANGED {status}; no revision, the task unchanged, no notice', async (tb) => {
  await inputs(NOT_AWAITING.map((status) => [status]), async (status) => {
    const id = await (CLOSED_STATUSES.includes(status) ? closedTask(tb, 'approve ' + status, status) : openTask(tb, 'approve ' + status, status))
    await tb.quiet()
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    statusChanged(await approve(tb, await approveBodyOf(tb, id)), status)
    await assertNothing(tb, before, id, mark)
  })
})
row(world, 'TBA-UC-01', 'approve once', 'POST approve of an awaiting_review task with a hostile title (no session) at its version: 200 with the board\'s TaskView; done at version + 1, the status line and the owner line "approved by the owner"; unfinished − 1; one information-only decision quoting the title; a second approval is REVIEW_STATUS_CHANGED {status done} and later stops tell Fishball nothing more', async (tb) => {
  const title = APPROVE.hostileTitle()
  const id = await awaiting(tb, 'approve hostile', { title })
  const unfinished = (await tb.read()).unfinished
  const { before, mark } = await approveNow(tb, id)
  const after = await tb.read()
  assert.equal(after.tasks.find((t) => t.id === id).version, before.version + 1)
  assert.equal(after.unfinished, unfinished - 1, 'the task leaves the unfinished count: ' + json([unfinished, after.unfinished]))
  await assertDecisionNotice(tb, id, title, mark)
  statusChanged(await approve(tb, await approveBodyOf(tb, id)), STATUS.done)
  await assertDecisionNotice(tb, id, title, mark)
})

// ================================================================= AP: bad requests (EP, BVA)
const APPROVE_BAD_BODIES = Object.freeze([...BAD_BODIES, ...BAD_REVIEW_BODIES])
row(world, 'TBA-EP-03', 'malformed bodies', 'POST approve with each malformed body (' + APPROVE_BAD_BODIES.map(([label]) => label).join('; ') + ') is 400 invalid-input, naming its field when the answer names one; an unknown task id is 404 not-found field taskId; nothing changes, no notice', async (tb) => {
  const id = await awaiting(tb, 'approve bad')
  await inputs(APPROVE_BAD_BODIES, async (label, make, field) => {
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    refusedRoute(await approve(tb, make(await approveBodyOf(tb, id))), ROUTE.status.badRequest, CODE.invalidInput, field)
    await assertNothing(tb, before, id, mark)
  })
  const before = await tb.read()
  const r = await approve(tb, { taskId: FIXTURE.oldId(998), expectedVersion: 1, reviewId: APPROVE.noReview })
  refusedRoute(r, ROUTE.status.notFound, CODE.notFound)
  assert.equal(r.json?.field, OWNER.field.taskId, 'field: ' + r.text)
  await unchanged(tb, before)
})
row(world, 'TBA-BVA-01', 'stale', '(updated, V3) POST approve with expectedVersion version − 1 or version + 1 is 409 stale field expectedVersion; nothing changes, no notice (the version itself approves: TBA-UC-01)', async (tb) => {
  const id = await awaiting(tb, 'approve stale')
  await inputs([['version - 1', -1], ['version + 1', 1]], async (label, delta) => {
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    const r = await approve(tb, await approveBodyOf(tb, id, { expectedVersion: before.tasks.find((t) => t.id === id).version + delta }))
    refusedRoute(r, ROUTE.status.conflict, CODE.stale, OWNER.field.expectedVersion)
    await assertNothing(tb, before, id, mark)
  })
})

// ================================================================= AP: attached sessions (DT over the session state)
// Running forces in_progress (rule 1) and waiting forces blocked (rule 0) at once, so the task is no longer awaiting_review:
// the status check comes before any session is touched (C §3.1 Approve; the lead, 2026-11-30). V3 (the lead, 2026-12-04):
// the displayed review id is sent; the refusal names the forced status (REVIEW_STATUS_CHANGED) or the busy worker.
row(world, 'TBA-DT-01', 'busy worker', '(updated, V3) an awaiting_review task whose attached session runs (the host moved it to in_progress) or waits (blocked): Approve of the displayed review is 409 REVIEW_STATUS_CHANGED {that status} or REVIEW_SESSION_BUSY naming the session; nothing changes, no session_stop / release, no notice', async (tb) => {
  await inputs([
    ['running', (t) => setWorker(tb, t.s, { running: true, pendingInteraction: false }).then(() => tb.taskWhen(t.id, (x) => x.status === STATUS.inProgress && stateIs(t.s, SESSION_STATE.running)(x), 'precondition: running forces in_progress')), STATUS.inProgress],
    ['waiting', (t) => ask(tb, t.s).then(() => whenBlocked(tb, t.id, t.s)), STATUS.blocked],
  ], async (label, start, from) => {
    const t = await taskAt(tb, STATUS.awaitingReview, 'approve ' + label)
    const displayed = await approveBodyOf(tb, t.id)
    await start(t)
    await tb.quiet()
    const [before, mark, ops] = [await tb.read(), await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const r = await approve(tb, { ...displayed, expectedVersion: (await tb.task(t.id)).version })
    assert.equal(r.status, ROUTE.status.conflict, r.text)
    if (r.json?.code === REVIEW_DECISION.busy) assert.equal(r.json.sessionId, t.s, 'names the busy session: ' + r.text)
    else statusChanged(r, from)
    await assertNothing(tb, before, t.id, mark)
    assert.deepEqual(await sessionOps(tb, ops), [], 'no session_stop / session_release')
  })
})
// R3-P1-3 (the review of 2026-12-06; C §2 "Session state"): a worker left out of a full sessions_list page is not
// verified by its earlier idle read, so Approve refuses it like an unreachable one and touches nothing.
row(world, 'R3-P1-3:', 'approve, unverified worker', 'an awaiting_review task whose idle worker is left out of a full page (100 listed, after a fresh read), or whose target is unreachable: Approve is 409 REVIEW_UNAVAILABLE naming the worker; the review stays pending, nothing changes and no session_stop / release', async (tb) => {
  await inputs([
    ['100 listed (a full page)', async () => {
      const page = await listPage(tb, INVENTORY.pageLimit)
      // A verified attach of a session on that page: a fresh read has seen it.
      await tb.attach(await tb.addOne(FIXTURE.title('approve full page fresh read')), page.ids[0], TARGET.a.targetId)
      return page.restore
    }],
    ['target unreachable', async (t) => {
      await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
      await tb.taskWhen(t.id, stateIs(t.s, SESSION_STATE.unknown), 'precondition: the session is unknown')
      return async () => {}
    }],
  ], async (label, unverify) => {
    const t = await taskAt(tb, STATUS.awaitingReview, 'approve ' + label)
    const restore = await unverify(t)
    try {
      const [before, from] = [await tb.read(), await tb.call('coreBridgeCount')]
      const r = await approve(tb, await approveBodyOf(tb, t.id))
      refusedRoute(r, ROUTE.status.conflict, REVIEW_DECISION.unavailable)
      assert.deepEqual([r.json?.sessionId, r.json?.targetId], [t.s, TARGET.a.targetId], 'names the unverified worker: ' + r.text)
      await unchanged(tb, before, t.id)
      assert.deepEqual(await sessionOps(tb, from, t.s), [], 'an unverified worker is not touched')
    } finally { await restore() }
  })
})
row(world, 'TBA-DT-04', 'three sessions', 'one review closes three sessions — ok, stop refused, release refused — as released (session_stop then session_release), failed and stopped; the owner line names each outcome; the decision is told once and each cleanup failure is reported on its own', async (tb) => {
  const t = await taskAt(tb, STATUS.inProgress, 'approve mixed')
  const [refusing, unreleased] = [await worker(tb), await worker(tb)]
  for (const s of [refusing, unreleased]) await tb.attach(t.id, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, statusChange(t.id, STATUS.awaitingReview))
  await tb.call('coreSessionOps', { sessionId: refusing, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse } })
  await tb.call('coreSessionOps', { sessionId: unreleased, answers: { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse } })
  const { answer, outcomes, before, mark, from } = await approveNow(tb, t.id)
  assert.deepEqual([t.s, refusing, unreleased].map((s) => outcomes.get(s)?.outcome), [released, couldNotStop, stopped], json([...outcomes.values()]))
  assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
  await assertDecisionNotice(tb, t.id, before.title, mark)
  const notices = await tb.noticesOf(t.id, mark)
  for (const s of answer.sessions.filter((x) => x.outcome !== released)) {
    assert.ok(notices.some((n) => !n.wake && n.text.includes(OWNER.sessionLine(s.sessionId, s.targetId, s.outcome))), 'cleanup failure is reported separately: ' + s.sessionId)
  }
})
