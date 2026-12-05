// System rows of the owner's Approve (AP: C §3.1 "Approve", §4 Approve and its routes row; the approved design
// docs/proposals/taskboard-approve/ on taskboard-approve-design @5227ccf1; the lead's requirements of 2026-11-30):
// only an awaiting_review task is approved; one commit sets done (version + 1) with an owner line, the task leaves
// the open count, Fishball gets exactly one wake-less information notice; every refusal changes nothing and tells
// nobody. Merged with the shared close of C §3.1 (taskboard-done-ignores-wait; the lead, 2026-11-30): each attached
// session is stopped, detached and released (a session shared with another open task only detached; a failed stop or
// release still approves); the owner line and the notice name each session's outcome. One booted DSH with the fake
// core; see USE-CASES.md "The owner's Approve" (TBA-*).
import assert from 'node:assert/strict'
import { APPROVE, CLOSED_STATUSES, CODE, FAKE_CORE, INVENTORY, OWNER, REVIEW_DECISION, ROUTE, SESSION_STATE, STATUS, TARGET, FIXTURE, TOOL, WAKE_TEXT } from './system/constants.mjs'
import { inputs, listPage, refused, row, statusChange, setWorker, worker } from './system/cases.mjs'
import { BAD_BODIES, BAD_REVIEW_BODIES, OP_FAILURES, activityHas, approve, assertStopThenRelease, approveBodyOf, closeRouteAnswer, closedTask, openTask, refusedRoute, reopen, reopenBodyOf, reviewTask, sessionOps, unchanged } from './system/owner.mjs'
import { ask, stateIs, taskAt, whenBlocked } from './system/waiting.mjs'
import { failed, isWake, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-approve')
/** C §2 statuses other than awaiting_review: each refused (EP). */
const NOT_AWAITING = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.done, STATUS.dropped])

const { released, stopped, detached, failed: couldNotStop } = OWNER.outcome

/**
 * A task of `status`: closed ones without a session (closedTask), awaiting_review without a session (reviewTask:
 * attach → in_progress → awaiting_review → detach, the user's table of 2026-11-30), the others as openTask.
 */
const taskOf = (tb, label, status) => (CLOSED_STATUSES.includes(status) ? closedTask(tb, label, status) : status === STATUS.awaitingReview ? reviewTask(tb, label) : openTask(tb, label, status))
/** An awaiting_review task without a session (`options` as reviewTask), the manager quiet; answers its id. */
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
/**
 * AP, C §3.1 Approve: a 200 {ok: true, revision, task, sessions} (Drop's shape) whose task is the board's TaskView of
 * `id`, status done. Answers the answer with `outcomes`, its session entries by session id.
 */
async function approved(tb, r, id) {
  const outcomes = closeRouteAnswer(r, id, STATUS.done)
  const view = await tb.board()
  assert.equal(r.json.revision, view.revision, 'the answer\'s revision is the board\'s')
  const t = view.tasks.find((x) => x.id === id)
  const facts = (x) => [x.id, x.title, x.status, x.version, x.project_id, (x.sessions ?? []).map((s) => s.bindingId), Array.isArray(x.allowed), Array.isArray(x.activity), typeof x.wake?.state]
  assert.deepEqual(facts(r.json.task), facts(t), 'the answer\'s task is the board\'s TaskView: ' + json([r.json.task, t]))
  return { ...r.json, outcomes }
}
/**
 * AP: the activity of an approved task: the status line and the owner line, exactly "approved by the owner" then
 * "; " and each session's line (`lines`, OWNER.sessionLine; none without a session).
 */
function assertApprovedActivity(t, lines = []) {
  const owner = APPROVE.ownerLine(lines)
  assert.ok(activityHas(t, OWNER.statusLine(STATUS.awaitingReview, STATUS.done)), 'status line: ' + json(t.activity))
  assert.ok((t.activity ?? []).some((a) => a.kind === OWNER.ownerKind && a.text === owner), 'an owner line "' + owner + '": ' + json(t.activity))
}
/**
 * AP: exactly one notice names the task since `mark`: wake false, no turn started, the exact information text, then
 * one "  · " line per session (`lines`; none without a session).
 */
async function assertOneNotice(tb, id, title, mark) {
  await tb.ownerTurn()
  await assertDecisionNotice(tb, id, title, mark)
}
/** AP: assertOneNotice's checks once the owner turn ran (one turn may serve several approved tasks). */
async function assertDecisionNotice(tb, id, title, mark) {
  const decision = APPROVE.decisionNotice(title, id)
  const named = await namingAfterQuiet(tb, id, mark)
  assert.equal(named.filter((n) => n.text.includes(decision)).length, 1, 'one information-only decision in the coordinator batch: ' + json(named))
  assert.equal(named.filter(isWake).length, 1, 'no duplicate or recurring wake once Done')
}
/**
 * C §3.1 Approve, the shared close, for each [label, id] of `closes`: approves the task at its current version and
 * checks the close — one answer entry per attached session, done at a higher version with no session left, the status
 * line, and the owner line and the one notice each naming every session's outcome in the answer's order. One owner turn
 * after all the approvals serves every notice check (each task is named on its own), so a table pays one wake gap.
 * Answers [label, {...the answer, outcomes, from}] per close (`from`: the bridge-call index before its approve).
 */
async function approveCloses(tb, closes) {
  const done = []
  await inputs(closes, async (label, id) => done.push([label, id, await approveCommit(tb, id)]))
  await tb.ownerTurn()
  await inputs(done, async (label, id, { answer, before, mark }) => {
    await assertDecisionNotice(tb, id, before.title, mark)
    for (const session of answer.sessions.filter((s) => [stopped, couldNotStop].includes(s.outcome))) {
      const notices = await tb.noticesOf(id, mark)
      assert.ok(notices.some((n) => !n.wake && n.text.includes(OWNER.sessionLine(session.sessionId, session.targetId, session.outcome))), 'cleanup failure is reported separately')
    }
  })
  return done.map(([label, , { answer, from }]) => [label, { ...answer, from }])
}
/** One close of approveCloses up to its notice: answers {answer, before, mark, from}. */
async function approveCommit(tb, id) {
  await tb.quiet()
  const before = await tb.task(id)
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const answer = await approved(tb, await approve(tb, await approveBodyOf(tb, id, { expectedVersion: before.version })), id)
  assert.equal(answer.outcomes.size, before.sessions.length, 'one entry per attached session: ' + json(answer.sessions))
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.sessions], [STATUS.done, []], 'done, every attachment closed: ' + json(after))
  assert.ok(after.version > before.version, 'a higher version: ' + json([before.version, after.version]))
  const lines = answer.sessions.map((x) => OWNER.sessionLine(x.sessionId, x.targetId, x.outcome))
  assertApprovedActivity(after, lines)
  return { answer, before, mark, from }
}
/** approveCloses of one task; answers its {...the answer, outcomes, from}. */
const approveClose = async (tb, id) => (await approveCloses(tb, [['approve', id]]))[0][1]
/** C §3.1: the answer's entry of session `s`: its outcome, bindingId and target a. */
function assertEntry(outcomes, s, outcome, bindingId) {
  const e = outcomes.get(s)
  assert.deepEqual([e?.outcome, e?.bindingId, e?.targetId], [outcome, bindingId, TARGET.a.targetId], json([...outcomes.values()]))
}

// ================================================================= AP: the source status (EP over the six statuses)
/** V3 (the lead, 2026-12-04): a task no longer awaiting review refuses the decision with its current status. */
function statusChanged(r, status) {
  refusedRoute(r, ROUTE.status.conflict, REVIEW_DECISION.statusChanged)
  assert.equal(r.json?.status, status, 'the current status: ' + r.text)
}
for (const status of NOT_AWAITING) {
  row(world, 'TBA-EP-01', status, '(updated, V3) POST approve of a ' + status + ' task is 409 REVIEW_STATUS_CHANGED {status ' + status + '}; no revision, the task unchanged, no notice', async (tb) => {
    const id = await taskOf(tb, 'approve ' + status, status)
    await tb.quiet()
    const before = await tb.read()
    assert.equal(before.tasks.find((t) => t.id === id).status, status, 'precondition')
    const mark = await tb.noticeMark()
    statusChanged(await approve(tb, await approveBodyOf(tb, id)), status)
    await assertNothing(tb, before, id, mark)
  })
}
row(world, 'TBA-EP-02', 'awaiting_review', 'POST approve of an awaiting_review task (no session): 200 {ok, revision, task} with the board\'s TaskView; done at version + 1, the status line and the owner line "approved by the owner"; unfinished − 1; one notice', async (tb) => {
  const id = await awaiting(tb, 'approve commit')
  const [before, mark] = [await tb.read(), await tb.noticeMark()]
  const t0 = before.tasks.find((t) => t.id === id)
  await approved(tb, await approve(tb, await approveBodyOf(tb, id, { expectedVersion: t0.version })), id)
  const after = await tb.read()
  const t = after.tasks.find((x) => x.id === id)
  assert.deepEqual([t.status, t.version], [STATUS.done, t0.version + 1], json(t))
  assertApprovedActivity(t)
  assert.equal(after.unfinished, before.unfinished - 1, 'the task leaves the unfinished count: ' + json([before.unfinished, after.unfinished]))
  await assertOneNotice(tb, id, t0.title, mark)
})

// ================================================================= AP: bad requests (EP, BVA)
const APPROVE_BAD_BODIES = Object.freeze([...BAD_BODIES, ...BAD_REVIEW_BODIES])
row(world, 'TBA-EP-03', 'malformed bodies', 'POST approve with each malformed body (' + APPROVE_BAD_BODIES.map(([label]) => label).join('; ') + ') is 400 invalid-input, naming its field when the answer names one; nothing changes, no notice', async (tb) => {
  const id = await awaiting(tb, 'approve bad')
  await inputs(APPROVE_BAD_BODIES, async (label, make, field) => {
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    refusedRoute(await approve(tb, make(await approveBodyOf(tb, id))), ROUTE.status.badRequest, CODE.invalidInput, field)
    await assertNothing(tb, before, id, mark)
  })
})
row(world, 'TBA-EP-04', 'unknown task', 'POST approve of an unknown task id is 404 not-found, field taskId; no revision', async (tb) => {
  const before = await tb.read()
  const r = await approve(tb, { taskId: FIXTURE.oldId(998), expectedVersion: 1, reviewId: APPROVE.noReview })
  refusedRoute(r, ROUTE.status.notFound, CODE.notFound)
  assert.equal(r.json?.field, OWNER.field.taskId, 'field: ' + r.text)
  await unchanged(tb, before)
})
// BVA around the task's version: v − 1 and v + 1 are stale; v itself approves.
for (const [label, at] of [['version - 1', (v) => v - 1], ['version + 1', (v) => v + 1]]) {
  row(world, 'TBA-BVA-01', label, '(updated, V3) POST approve with expectedVersion ' + label + ' is 409 stale field expectedVersion; nothing changes, no notice', async (tb) => {
    const id = await awaiting(tb, 'approve stale')
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    const r = await approve(tb, await approveBodyOf(tb, id, { expectedVersion: at(before.tasks.find((t) => t.id === id).version) }))
    refusedRoute(r, ROUTE.status.conflict, CODE.stale, OWNER.field.expectedVersion)
    await assertNothing(tb, before, id, mark)
  })
}
row(world, 'TBA-BVA-01', 'version', 'POST approve with expectedVersion = the task\'s version approves (200, done)', async (tb) => {
  const id = await awaiting(tb, 'approve exact')
  await approved(tb, await approve(tb, await approveBodyOf(tb, id)), id)
})

// ================================================================= AP: Fishball is told once, never woken (UC, ST)
row(world, 'TBA-UC-01', 'exact notice, once', 'the one information-only decision quotes a hostile title and never repeats after a second approval attempt', async (tb) => {
  const title = APPROVE.hostileTitle()
  const id = await awaiting(tb, 'approve hostile', { title })
  const mark = await tb.noticeMark()
  await approved(tb, await approve(tb, await approveBodyOf(tb, id)), id)
  await assertOneNotice(tb, id, title, mark)
  statusChanged(await approve(tb, await approveBodyOf(tb, id)), STATUS.done)
  await assertOneNotice(tb, id, title, mark)
})
row(world, 'TBA-ST-02', 'not woken afterwards', 'one merged approval outcome, then later coordinator stops do not wake the Done task', async (tb) => {
  const id = await awaiting(tb, 'approve quiet')
  const mark = await tb.noticeMark()
  const { task } = await approved(tb, await approve(tb, await approveBodyOf(tb, id)), id)
  await tb.quiet()
  await tb.ownerTurn()
  await assertOneNotice(tb, id, task.title, mark)
})
row(world, 'TBA-ST-01', 'awaiting_review → done → todo', 'awaiting_review → (Approve) done → (Reopen) todo: version + 2, the owner lines of both, one reopen wake with the todo entry; Approve of the todo task is then refused REVIEW_STATUS_CHANGED {status todo}', async (tb) => {
  const id = await awaiting(tb, 'approve then reopen')
  const v0 = (await tb.task(id)).version
  await approved(tb, await approve(tb, await approveBodyOf(tb, id)), id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  const r = await reopen(tb, await reopenBodyOf(tb, id))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version], [STATUS.todo, v0 + 2], json(after))
  assertApprovedActivity(after)
  assert.ok(activityHas(after, OWNER.statusLine(STATUS.done, STATUS.todo)), json(after.activity))
  const wakes = (await namingAfterQuiet(tb, id, mark)).filter(isWake)
  assert.equal(wakes.length, 1, 'one reopen wake: ' + json(wakes.map((n) => n.text)))
  assert.ok(String(wakes[0].text).includes(WAKE_TEXT.todo), wakes[0].text)
  statusChanged(await approve(tb, await approveBodyOf(tb, id)), STATUS.todo)
})

// ================================================================= AP: Fishball's guide
row(world, 'TBA-EP-05', 'guide line', 'the manager\'s "fishball-taskboard" system prompt section holds the Approve line verbatim', async (tb) => {
  const section = (await tb.call('promptSections', { sessionId: tb.manager })).find((s) => s.name === OWNER.guideSection)
  assert.ok(section, 'no ' + OWNER.guideSection + ' section')
  assert.ok(section.text.split('\n').some((l) => l.trim() === APPROVE.guideLine), 'the guide line: ' + section.text)
})

// ================================================================= AP: attached sessions (DT over the session state; C §3.1 the shared close)
// Running forces in_progress (rule 1) and waiting forces blocked (rule 0) at once, so the task is no longer awaiting_review:
// the status check comes first, before any session is touched (C §3.1 Approve, "checked before any session is stopped";
// the lead, 2026-11-30). V3 (the lead, 2026-12-04): the displayed review id is sent; the refusal names either the
// status the host forced (REVIEW_STATUS_CHANGED) or the busy worker (REVIEW_SESSION_BUSY) — both say why.
for (const [label, start, from] of [
  ['running', (tb, t) => setWorker(tb, t.s, { running: true, pendingInteraction: false }).then(() => tb.taskWhen(t.id, (x) => x.status === STATUS.inProgress && stateIs(t.s, SESSION_STATE.running)(x), 'precondition: running forces in_progress')), STATUS.inProgress],
  ['waiting', (tb, t) => ask(tb, t.s).then(() => whenBlocked(tb, t.id, t.s)), STATUS.blocked],
]) {
  row(world, 'TBA-DT-01', label, '(updated, V3) an awaiting_review task whose attached session is ' + label + ' (the host moved it to ' + from + '): Approve of the displayed review is 409 REVIEW_STATUS_CHANGED {status ' + from + '} or REVIEW_SESSION_BUSY naming the session; nothing changes, no session_stop / release, no notice', async (tb) => {
    const t = await taskAt(tb, STATUS.awaitingReview, 'approve ' + label)
    const displayed = await approveBodyOf(tb, t.id)
    await start(tb, t)
    await tb.quiet()
    const [before, mark, ops] = [await tb.read(), await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const r = await approve(tb, { ...displayed, expectedVersion: (await tb.task(t.id)).version })
    assert.equal(r.status, ROUTE.status.conflict, r.text)
    if (r.json?.code === REVIEW_DECISION.busy) assert.equal(r.json.sessionId, t.s, 'names the busy session: ' + r.text)
    else statusChanged(r, from)
    await assertNothing(tb, before, t.id, mark)
    assert.deepEqual(await sessionOps(tb, ops), [], 'no session_stop / session_release')
  })
}
// C §3.1 (E 2): ok, and each failing core answer (OP_FAILURES) of the one idle unshared session; one table case.
const CLOSE_ANSWERS = Object.freeze([['idle, ok', {}, released, FAKE_CORE.sessionOps], ...OP_FAILURES])
row(world, 'TBA-DT-02', 'core answers', 'an awaiting_review task with one idle unshared session, per core answer (' + CLOSE_ANSWERS.map(([label, , outcome]) => label + ' → ' + outcome).join('; ') + '): Approve 200 {ok, revision, task, sessions}; the calls made (ok: session_stop then session_release with a non-empty reason through its target\'s bridge); the task approved (done at a higher version, no session); the owner line and the one notice name "session <id> on <target>: <outcome text>"', async (tb) => {
  const cases = []
  for (const [label, answers, outcome, ops] of CLOSE_ANSWERS) {
    const t = await taskAt(tb, STATUS.awaitingReview, 'approve ' + label)
    await tb.call('coreSessionOps', { sessionId: t.s, answers })
    cases.push([label, t, outcome, ops])
  }
  const closed = new Map(await approveCloses(tb, cases.map(([label, t]) => [label, t.id])))
  await inputs(cases, async (label, t, outcome, ops) => {
    const { outcomes, from } = closed.get(label)
    assertEntry(outcomes, t.s, outcome, t.bindingId)
    const calls = await sessionOps(tb, from, t.s)
    assert.deepEqual(calls.map((c) => c.op), [...ops], 'the bridge calls')
    if (outcome === released) assertStopThenRelease(calls, t.s)
  })
})
row(world, 'TBA-DT-02', 'target unreachable', 'an unverifiable worker leaves the review pending without cleanup', async (tb) => {
  const t = await taskAt(tb, STATUS.awaitingReview, 'approve unreachable')
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  await tb.taskWhen(t.id, stateIs(t.s, SESSION_STATE.unknown), 'precondition: the session is unknown')
  const before = await tb.read()
  const from = await tb.call('coreBridgeCount')
  const r = await approve(tb, await approveBodyOf(tb, t.id))
  refusedRoute(r, ROUTE.status.conflict, REVIEW_DECISION.unavailable)
  assert.deepEqual([r.json?.sessionId, r.json?.targetId], [t.s, TARGET.a.targetId], 'names the unreachable session: ' + r.text)
  await unchanged(tb, before, t.id)
  assert.deepEqual(await sessionOps(tb, from, t.s), [], 'unverified worker is not touched')
})
// R3 P1-3 (the review of 2026-12-06; C §2 "Session state"): a worker left out of a full sessions_list page is not
// verified by its earlier idle read, so Approve refuses it like an unreachable one and touches nothing.
row(world, 'R3-P1-3:', 'approve, 100 listed (a full page)', 'an awaiting_review task whose idle worker is left out of a full page (after a fresh read): Approve is 409 REVIEW_UNAVAILABLE naming the worker; nothing changes and no session_stop / release', async (tb) => {
  const t = await taskAt(tb, STATUS.awaitingReview, 'approve full page')
  const page = await listPage(tb, INVENTORY.pageLimit)
  try {
    // A verified attach of a session on that page: a fresh read has seen it.
    await tb.attach(await tb.addOne(FIXTURE.title('approve full page fresh read')), page.ids[0], TARGET.a.targetId)
    const [before, from] = [await tb.read(), await tb.call('coreBridgeCount')]
    const r = await approve(tb, await approveBodyOf(tb, t.id))
    refusedRoute(r, ROUTE.status.conflict, REVIEW_DECISION.unavailable)
    assert.deepEqual([r.json?.sessionId, r.json?.targetId], [t.s, TARGET.a.targetId], 'names the unverified worker: ' + r.text)
    await unchanged(tb, before, t.id)
    assert.deepEqual(await sessionOps(tb, from, t.s), [], 'an unverified worker is not touched')
  } finally { await page.restore() }
})
row(world, 'TBA-DT-03', 'other tasks', 'closing only affects its own worker: other tasks at in_progress, blocked, awaiting_review and done keep their task and binding (apart from ordinary reminder bookkeeping) and their workers are not cleaned up', async (tb) => {
  const t = await taskAt(tb, STATUS.awaitingReview, 'isolated close')
  const others = []
  for (const status of [STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done]) others.push([status, await taskAt(tb, status, 'different worker')])
  await tb.quiet()
  const before = new Map()
  for (const [, other] of others) before.set(other.id, await tb.task(other.id))
  const from = await tb.call('coreBridgeCount')
  await approveClose(tb, t.id)
  assert.equal((await tb.task(t.id)).status, STATUS.done)
  const workFacts = ({ wake: { lastAt: _lastAt, ...wake }, activity, ...task }) => ({ ...task, wake, activity: activity.filter(({ kind }) => kind !== 'wake') })
  await inputs(others, async (status, other) => {
    assert.deepEqual(workFacts(await tb.task(other.id)), workFacts(before.get(other.id)), 'other task and binding unchanged apart from ordinary reminder bookkeeping')
    assert.deepEqual(await sessionOps(tb, from, other.s), [], 'no cleanup of the other worker')
  })
})
row(world, 'TBA-DT-04', 'three sessions', 'one review closes three sessions with released, failed and stopped outcomes', async (tb) => {
  const t = await taskAt(tb, STATUS.inProgress, 'approve mixed')
  const [refusing, unreleased] = [await worker(tb), await worker(tb)]
  for (const s of [refusing, unreleased]) await tb.attach(t.id, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, statusChange(t.id, STATUS.awaitingReview))
  await tb.call('coreSessionOps', { sessionId: refusing, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse } })
  await tb.call('coreSessionOps', { sessionId: unreleased, answers: { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse } })
  const { outcomes } = await approveClose(tb, t.id)
  assert.deepEqual([t.s, refusing, unreleased].map((s) => outcomes.get(s)?.outcome), [released, couldNotStop, stopped], json([...outcomes.values()]))
})