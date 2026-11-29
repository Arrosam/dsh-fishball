// System rows of the owner's Approve (AP: C §3.1 "Approve", §4 Approve and its routes row; the approved design
// docs/proposals/taskboard-approve/ on taskboard-approve-design @5227ccf1; the lead's requirements of 2026-11-30):
// only an awaiting_review task is approved; one commit sets done (version + 1) with an owner line, the task leaves
// the open count, Fishball gets exactly one wake-less information notice; every refusal changes nothing and tells
// nobody. One booted DSH with the fake core; see USE-CASES.md "The owner's Approve" (TBA-*).
import assert from 'node:assert/strict'
import { APPROVE, CODE, FIELD, OWNER, ROUTE, SESSION_STATE, STATUS, TARGET, FIXTURE, TOOL, WAKE_TEXT } from './system/constants.mjs'
import { refused, row, sessionOf, setWorker } from './system/cases.mjs'
import { BAD_BODIES, activityHas, approve, bodyOf, closedTask, openTask, refusedRoute, reopen, sessionOps, unchanged } from './system/owner.mjs'
import { ask, stateIs, taskAt, whenBlocked } from './system/waiting.mjs'
import { failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-approve')
/** C §2 statuses other than awaiting_review: each refused (EP). */
const NOT_AWAITING = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.done, STATUS.dropped])
const CLOSED = Object.freeze([STATUS.done, STATUS.dropped])

/** A task of `status`: closed and awaiting_review ones without a session (through blocked), the others as openTask. */
const taskOf = (tb, label, status) => (CLOSED.includes(status) || status === STATUS.awaitingReview ? closedTask(tb, label, status) : openTask(tb, label, status))
/** An awaiting_review task without a session, the manager quiet; answers its id. */
async function awaiting(tb, label) {
  const id = await closedTask(tb, label, STATUS.awaitingReview)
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
/** AP: a 200 {ok: true, revision, task} whose task is the board's TaskView of `id`, status done. Answers the answer. */
async function approved(tb, r, id) {
  assert.equal(r.status, ROUTE.status.ok, 'approve: ' + r.text)
  assert.deepEqual([r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [true, 'number', id, STATUS.done], r.text)
  const view = await tb.board()
  assert.equal(r.json.revision, view.revision, 'the answer\'s revision is the board\'s')
  const t = view.tasks.find((x) => x.id === id)
  const facts = (x) => [x.id, x.title, x.status, x.version, x.progress, (x.sessions ?? []).map((s) => s.bindingId), Array.isArray(x.allowed), Array.isArray(x.activity), typeof x.wake?.state]
  assert.deepEqual(facts(r.json.task), facts(t), 'the answer\'s task is the board\'s TaskView: ' + json([r.json.task, t]))
  return r.json
}
/** AP: the activity of an approved task: the status line and the owner line "approved by the owner". */
function assertApprovedActivity(t) {
  assert.ok(activityHas(t, OWNER.statusLine(STATUS.awaitingReview, STATUS.done)), 'status line: ' + json(t.activity))
  assert.ok((t.activity ?? []).some((a) => a.kind === OWNER.ownerKind && a.text === APPROVE.ownerText), 'an owner line "' + APPROVE.ownerText + '": ' + json(t.activity))
}
/** AP: exactly one notice names the task since `mark`: wake false, no turn started, the exact information text. */
async function assertOneNotice(tb, id, title, mark) {
  const named = await namingAfterQuiet(tb, id, mark)
  assert.equal(named.length, 1, 'exactly one notice: ' + json(named.map((n) => [n.wake, n.text])))
  assert.equal(named[0].wake, false, 'the approve notice never wakes')
  assert.ok(!named[0].startedTurn, 'no manager turn started')
  assert.equal(named[0].text, APPROVE.notice(title, id), 'the notice text')
}

// ================================================================= AP: the source status (EP over the six statuses)
for (const status of NOT_AWAITING) {
  row(world, 'TBA-EP-01', status, 'POST approve of a ' + status + ' task is 409 STATUS_TRANSITION_NOT_ALLOWED {taskId, from ' + status + ', to done, allowed [], hint}; no revision, the task unchanged, no notice', async (tb) => {
    const id = await taskOf(tb, 'approve ' + status, status)
    await tb.quiet()
    const before = await tb.read()
    assert.equal(before.tasks.find((t) => t.id === id).status, status, 'precondition')
    const mark = await tb.noticeMark()
    const r = await approve(tb, await bodyOf(tb, id))
    refusedRoute(r, ROUTE.status.conflict, CODE.notAllowed)
    refused(r.json, CODE.notAllowed, { taskId: id, from: status, to: APPROVE.to })
    assert.deepEqual(r.json.allowed, [], 'allowed []: ' + r.text)
    await assertNothing(tb, before, id, mark)
  })
}
row(world, 'TBA-EP-02', 'awaiting_review', 'POST approve of an awaiting_review task (no session): 200 {ok, revision, task} with the board\'s TaskView; done at version + 1, the status line and the owner line "approved by the owner"; unfinished − 1; one notice', async (tb) => {
  const id = await awaiting(tb, 'approve commit')
  const [before, mark] = [await tb.read(), await tb.noticeMark()]
  const t0 = before.tasks.find((t) => t.id === id)
  await approved(tb, await approve(tb, { taskId: id, expectedVersion: t0.version }), id)
  const after = await tb.read()
  const t = after.tasks.find((x) => x.id === id)
  assert.deepEqual([t.status, t.version], [STATUS.done, t0.version + 1], json(t))
  assertApprovedActivity(t)
  assert.equal(after.unfinished, before.unfinished - 1, 'the task leaves the unfinished count: ' + json([before.unfinished, after.unfinished]))
  await assertOneNotice(tb, id, t0.title, mark)
})

// ================================================================= AP: bad requests (EP, BVA)
for (const [label, make, field] of BAD_BODIES) {
  row(world, 'TBA-EP-03', label, 'POST approve with ' + label + ' is 400 invalid-input' + (field ? ' (field ' + field + ' when named)' : '') + '; nothing changes, no notice', async (tb) => {
    const id = await awaiting(tb, 'approve bad')
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    refusedRoute(await approve(tb, make(await bodyOf(tb, id))), ROUTE.status.badRequest, CODE.invalidInput, field)
    await assertNothing(tb, before, id, mark)
  })
}
row(world, 'TBA-EP-04', 'unknown task', 'POST approve of an unknown task id is 404 not-found, field taskId; no revision', async (tb) => {
  const before = await tb.read()
  const r = await approve(tb, { taskId: FIXTURE.oldId(998), expectedVersion: 1 })
  refusedRoute(r, ROUTE.status.notFound, CODE.notFound)
  assert.equal(r.json?.field, OWNER.field.taskId, 'field: ' + r.text)
  await unchanged(tb, before)
})
// BVA around the task's version: v − 1 and v + 1 are stale; v itself approves.
for (const [label, at] of [['version - 1', (v) => v - 1], ['version + 1', (v) => v + 1]]) {
  row(world, 'TBA-BVA-01', label, 'POST approve with expectedVersion ' + label + ' is 409 {code stale, field expectedVersion}; nothing changes, no notice', async (tb) => {
    const id = await awaiting(tb, 'approve stale')
    const [before, mark] = [await tb.read(), await tb.noticeMark()]
    const r = await approve(tb, { taskId: id, expectedVersion: at(before.tasks.find((t) => t.id === id).version) })
    refusedRoute(r, ROUTE.status.conflict, CODE.stale)
    assert.equal(r.json?.field, FIELD.expectedVersion, 'field: ' + r.text)
    await assertNothing(tb, before, id, mark)
  })
}
row(world, 'TBA-BVA-01', 'version', 'POST approve with expectedVersion = the task\'s version approves (200, done)', async (tb) => {
  const id = await awaiting(tb, 'approve exact')
  await approved(tb, await approve(tb, await bodyOf(tb, id)), id)
})

// ================================================================= AP: Fishball is told once, never woken (UC, ST)
row(world, 'TBA-UC-01', 'exact notice, once', 'a hostile title: one wake:false notice, no manager turn, text exactly \'Task board: Owner approved "<title JSON-quoted>" (task <id>). Task is done. This is information only; no further work is requested.\'; a second approve (now done) is refused and adds no notice', async (tb) => {
  const title = APPROVE.hostileTitle()
  const id = await tb.addOne(title)
  await tb.ok(TOOL.update, { id, status: STATUS.blocked })
  await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview })
  // A turn budget, so a notice that wrongly asked for a wake would start a real manager turn (observed as startedTurn).
  await tb.quiet()
  await tb.call('coreBudget', { turns: 1 })
  const mark = await tb.noticeMark()
  await approved(tb, await approve(tb, await bodyOf(tb, id)), id)
  await assertOneNotice(tb, id, title, mark)
  const r = await approve(tb, await bodyOf(tb, id))
  refusedRoute(r, ROUTE.status.conflict, CODE.notAllowed)
  await assertOneNotice(tb, id, title, mark)
})
row(world, 'TBA-ST-02', 'not woken afterwards', 'after an approve, a later manager stop wakes nothing for the done task (done is not actionable): still only the one wake:false notice names it', async (tb) => {
  const id = await awaiting(tb, 'approve quiet')
  const mark = await tb.noticeMark()
  const { task } = await approved(tb, await approve(tb, await bodyOf(tb, id)), id)
  await tb.quiet()
  await tb.ownerTurn()
  await assertOneNotice(tb, id, task.title, mark)
})
row(world, 'TBA-ST-01', 'awaiting_review → done → todo', 'awaiting_review → (Approve) done → (Reopen) todo: version + 2, the owner lines of both, one reopen wake with the todo entry; Approve of the todo task is then refused STATUS_TRANSITION_NOT_ALLOWED', async (tb) => {
  const id = await awaiting(tb, 'approve then reopen')
  const v0 = (await tb.task(id)).version
  await approved(tb, await approve(tb, await bodyOf(tb, id)), id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  const r = await reopen(tb, await bodyOf(tb, id))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version], [STATUS.todo, v0 + 2], json(after))
  assertApprovedActivity(after)
  assert.ok(activityHas(after, OWNER.statusLine(STATUS.done, STATUS.todo)), json(after.activity))
  const wakes = (await namingAfterQuiet(tb, id, mark)).filter((n) => n.wake === true)
  assert.equal(wakes.length, 1, 'one reopen wake: ' + json(wakes.map((n) => n.text)))
  assert.ok(String(wakes[0].text).includes(WAKE_TEXT.todo), wakes[0].text)
  const again = await approve(tb, await bodyOf(tb, id))
  refusedRoute(again, ROUTE.status.conflict, CODE.notAllowed)
  refused(again.json, CODE.notAllowed, { taskId: id, from: STATUS.todo, to: APPROVE.to })
})

// ================================================================= AP: Fishball's guide
row(world, 'TBA-EP-05', 'guide line', 'the manager\'s "fishball-taskboard" system prompt section holds the Approve line verbatim', async (tb) => {
  const section = (await tb.call('promptSections', { sessionId: tb.manager })).find((s) => s.name === OWNER.guideSection)
  assert.ok(section, 'no ' + OWNER.guideSection + ' section')
  assert.ok(section.text.split('\n').some((l) => l.trim() === APPROVE.guideLine), 'the guide line: ' + section.text)
})

// ================================================================= pre-merge: attached sessions (DT over the session state)
// PRE-MERGE (the lead, 2026-11-30): on this branch Approve keeps the task's attachments (as Fishball's done does) and
// is refused while an attached session runs or waits, which has already moved the task (C §3.1 Approve). The user's new rule — a task that becomes done
// or dropped by any path stops, detaches and releases its sessions (a session shared with another open task only
// detached) — arrives with the shared close path of branch taskboard-done-ignores-wait at merge. These TBA-PM rows are
// then replaced by that path's stop / detach / release rows; nothing outside this group depends on them.
for (const [label, setup, check] of [
  ['idle', async () => {}, async (tb, t, r, from) => {
    const after = await tb.task(t.id)
    assert.deepEqual([sessionOf(after, t.s)?.bindingId, sessionOf(after, t.s)?.state], [t.bindingId, SESSION_STATE.idle], 'the binding kept: ' + json(after.sessions))
    assert.deepEqual(await sessionOps(tb, from), [], 'no session_stop / session_release')
  }],
  ['unknown', async (tb, t) => {
    await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
    await tb.taskWhen(t.id, stateIs(t.s, SESSION_STATE.unknown), 'precondition: the session is unknown')
  }, async (tb, t) => {
    // C §3.1 precedence: an unknown session blocks only a change out of in_progress, so awaiting_review → done is allowed.
    const after = await tb.task(t.id)
    assert.deepEqual([sessionOf(after, t.s)?.bindingId, sessionOf(after, t.s)?.state], [t.bindingId, SESSION_STATE.unknown], 'the binding kept: ' + json(after.sessions))
  }],
]) {
  row(world, 'TBA-PM-DT-01', label, 'pre-merge: an awaiting_review task with one ' + label + ' attached session: Approve 200, done, the binding kept (same bindingId, state ' + label + '), one notice', async (tb) => {
    const t = await taskAt(tb, STATUS.awaitingReview, 'approve ' + label)
    await setup(tb, t)
    await tb.quiet()
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const { task } = await approved(tb, await approve(tb, await bodyOf(tb, t.id)), t.id)
    await check(tb, t, task, from)
    assertApprovedActivity(await tb.task(t.id))
    await assertOneNotice(tb, t.id, task.title, mark)
  })
}
// Running forces in_progress (rule 1) and waiting forces blocked (rule 0) at once, so the task is no longer awaiting_review:
// the status check comes first (C §3.1 Approve, "checked first"; the lead, 2026-11-30), the answer the owner can act
// on. The lock codes answer only in the short window before the host moves the task, which a black-box row cannot
// hit deterministically, so no row aims at it (the lead's instruction).
for (const [label, start, from] of [
  ['running', (tb, t) => setWorker(tb, t.s, { running: true, pendingInteraction: false }).then(() => tb.taskWhen(t.id, (x) => x.status === STATUS.inProgress && stateIs(t.s, SESSION_STATE.running)(x), 'precondition: running forces in_progress')), STATUS.inProgress],
  ['waiting', (tb, t) => ask(tb, t.s).then(() => whenBlocked(tb, t.id, t.s)), STATUS.blocked],
]) {
  row(world, 'TBA-PM-DT-01', label, 'pre-merge: an awaiting_review task whose attached session is ' + label + ' (the host moved it to ' + from + '): Approve 409 STATUS_TRANSITION_NOT_ALLOWED {taskId, from ' + from + ', to done, allowed [], non-empty hint}; nothing changes, no session_stop / release, no notice', async (tb) => {
    const t = await taskAt(tb, STATUS.awaitingReview, 'approve ' + label)
    await start(tb, t)
    await tb.quiet()
    const [before, mark, ops] = [await tb.read(), await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const r = await approve(tb, await bodyOf(tb, t.id))
    refusedRoute(r, ROUTE.status.conflict, CODE.notAllowed)
    refused(r.json, CODE.notAllowed, { taskId: t.id, from, to: APPROVE.to })
    assert.deepEqual(r.json.allowed, [], 'allowed []: ' + r.text)
    assert.ok(r.json.hint.trim() !== '', 'a non-empty hint: ' + r.text)
    await assertNothing(tb, before, t.id, mark)
    assert.deepEqual(await sessionOps(tb, ops), [], 'no session_stop / session_release')
  })
}
