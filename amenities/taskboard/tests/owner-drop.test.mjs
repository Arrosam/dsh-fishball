// System rows of the owner's Drop (the lead's requirements of 2026-11-30, E; the user confirmed E's shared-session and
// could-not-stop rules the same day): refusals, the commit over the open statuses, per-binding outcomes and concurrency.
// The core's stop / release failures per close and the isolation of other tasks are close.test.mjs; Reopen is
// owner-reopen.test.mjs; a dropped task never waking is owner-waiting.test.mjs. One booted DSH with the fake core; see
// USE-CASES.md (TBO-*).
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CLOSED_STATUSES, CODE, FAKE_CORE, FIXTURE, OPEN_STATUSES, OWNER, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { inputs, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { activityHas, assertDropNotice, assertStopThenRelease, bodyOf, closedTask, drop, dropAnswer, openTask, refusedRoute, sessionOps, unchanged, versionedWriteRefusals } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-drop')
const { released, stopped, detached, failed: couldNotStop } = OWNER.outcome

// ================================================================= E: Drop — refusals (EP, BVA)
versionedWriteRefusals(world, {
  id: 'TBO-EP-01', route: 'drop', call: drop,
  subject: (tb) => openTask(tb, 'drop refused', STATUS.blocked), body: bodyOf,
})
row(world, 'TBO-EP-03', 'closed', 'POST drop of a done and of a dropped task is 409 STATUS_TRANSITION_NOT_ALLOWED; nothing changes, no session touched', async (tb) => {
  await inputs(CLOSED_STATUSES.map((status) => [status]), async (status) => {
    const id = await closedTask(tb, 'drop closed', status)
    const before = await tb.read()
    const mark = await tb.call('coreBridgeCount')
    refusedRoute(await drop(tb, await bodyOf(tb, id)), ROUTE.status.conflict, CODE.notAllowed)
    await unchanged(tb, before, id)
    assert.deepEqual(await sessionOps(tb, mark), [], 'no session_stop / session_release')
  })
})

// ================================================================= E: Drop — the commit (EP over open statuses)
row(world, 'TBO-EP-04', 'open statuses', 'POST drop of a ' + OPEN_STATUSES.join(' / ') + ' task: 200, the task dropped at version + 1, activity "<status> → dropped" and an owner line, no active attachment', async (tb) => {
  await inputs(OPEN_STATUSES.map((status) => [status]), async (status) => {
    const id = await openTask(tb, 'drop ' + status, status)
    const before = await tb.task(id)
    assert.equal(before.status, status, 'precondition: ' + json(before))
    const r = await drop(tb, { taskId: id, expectedVersion: before.version })
    assert.equal(dropAnswer(r, id).size, before.sessions.length, 'one session entry per active binding: ' + r.text)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.sessions.length], [STATUS.dropped, before.version + 1, 0], json(after))
    assert.ok(r.json.revision > 0 && (await tb.read()).revision === r.json.revision, 'the answer\'s revision is the board\'s')
    assert.ok(activityHas(after, OWNER.statusLine(status, STATUS.dropped)), 'status line: ' + json(after.activity))
    assert.ok((after.activity ?? []).some((a) => a.kind === OWNER.ownerKind), 'an owner line: ' + json(after.activity))
  })
})

// ================================================================= E: Drop — per-binding outcomes (DT)
/** An in_progress task with one attached session `s` (running or idle). */
async function withSession(tb, label, { running = false } = {}) {
  const id = await tb.addOne(FIXTURE.title(label))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  if (running) { await setWorker(tb, s, { running: true }); await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === SESSION_STATE.running, 'the session runs') }
  return { id, s, title: (await tb.task(id)).title }
}
row(world, 'TBO-DT-01', 'ok', 'an idle and a running unshared session: the host calls session_stop then session_release (non-empty reason) on its target; both ok → outcome released; the task dropped with no active attachment; one notice, wake false, names id, title and session', async (tb) => {
  await inputs([['idle', false], ['running', true]], async (label, running) => {
    const t = await withSession(tb, 'drop release', { running })
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
    assert.deepEqual([outcomes.get(t.s)?.outcome, outcomes.get(t.s)?.targetId], [released, TARGET.a.targetId], json([...outcomes.values()]))
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, sessionOf(after, t.s)], [STATUS.dropped, undefined], 'dropped, no active attachment: ' + json(after))
    assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
    await assertDropNotice(tb, t, mark, [t.s])
  })
})
row(world, 'TBO-DT-03', 'three bindings', 'one task with three sessions — success, stop refused, release refused — answers released / failed / stopped, closes all three, one notice naming all three', async (tb) => {
  const t = await withSession(tb, 'drop mixed')
  const [refusing, unreleased] = [await worker(tb), await worker(tb)]
  for (const s of [refusing, unreleased]) await tb.attach(t.id, s, TARGET.a.targetId)
  await tb.call('coreSessionOps', { sessionId: refusing, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse } })
  await tb.call('coreSessionOps', { sessionId: unreleased, answers: { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse } })
  const mark = await tb.noticeMark()
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
  assert.deepEqual([t.s, refusing, unreleased].map((s) => outcomes.get(s)?.outcome), [released, couldNotStop, stopped], json([...outcomes.values()]))
  assert.equal((await tb.task(t.id)).sessions.length, 0, 'every active binding closed')
  await assertDropNotice(tb, t, mark, [t.s, refusing, unreleased])
})

// ================================================================= E: Drop — concurrency (the lead's review, 2026-11-30)
row(world, 'TBO-ST-02', 'serialized drops', 'two concurrent drops of the same version clean up the worker exactly once', async (tb) => {
  const a = await withSession(tb, 'drop race a')
  const from = await tb.call('coreBridgeCount')
  const body = await bodyOf(tb, a.id)
  const [success, conflict] = (await Promise.all([drop(tb, body), drop(tb, body)])).sort((x, y) => x.status - y.status)
  assert.equal(dropAnswer(success, a.id).get(a.s)?.outcome, released)
  assert.equal(conflict.status, ROUTE.status.conflict)
  assertStopThenRelease(await sessionOps(tb, from, a.s), a.s)
  assert.equal((await tb.task(a.id)).status, STATUS.dropped)
})
// The lead's review (d) and (e), 2026-11-30: a change of the task while the drop's stops run. The host may queue that
// change behind the drop (its one write queue), so the case starts it without waiting, lets the held stop go after a
// harness pause, and accepts either serialization, each checked for its own facts.
/**
 * Starts a drop of `t` with its session_stop held in flight (fake core `hold`), then `change()`; lets the stop go after
 * a harness pause. Answers {r: the drop's answer, changed: the change's answer, early: whether it answered while held};
 * a step that never answers fails the row with the bridge calls made (diagnostics) instead of hanging it.
 */
async function duringHeldDrop(tb, t, change) {
  const t0 = Date.now()
  const bounded = async (what, promise) => {
    const out = await Promise.race([promise.then((v) => ({ v })), sleep(WAIT.untilMs * 3).then(() => null)])
    if (out) return out.v
    const calls = (await tb.call('coreBridgeCalls', { from: 0 })).filter((c) => c.at >= t0).map((c) => [c.at - t0, c.op, c.args?.sessionId ?? null])
    assert.fail(what + ' did not resolve: ' + json(calls))
  }
  await tb.call('coreSessionOps', { sessionId: t.s, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  const pending = drop(tb, await bodyOf(tb, t.id))
  assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the drop\'s session_stop is in flight')
  const changing = change()
  const early = await Promise.race([changing.then(() => true), sleep(WAIT.quietMs).then(() => false)])
  await tb.call('coreSessionOpsRelease')
  return { r: await bounded('drop', pending), changed: await bounded('change', changing), early }
}
row(world, 'TBO-ST-03', 'attached meanwhile', 'a session attached while the drop\'s stops run: either the commit closes it and lists it detached, or the attach comes after the commit (the task already dropped, not in the answer)', async (tb) => {
  const t = await withSession(tb, 'drop late attach')
  const late = await worker(tb)
  const { r, changed, early } = await duringHeldDrop(tb, t, () => tb.tool(TOOL.attach, { taskId: t.id, sessionId: late, target: TARGET.a.targetId }))
  const outcomes = dropAnswer(r, t.id)
  console.log('TBO-ST-03: ' + (outcomes.has(late) ? 'attached before the commit' : 'attached after the commit') + json({ early }))
  if (!outcomes.has(late)) { assert.equal(changed?.from, STATUS.dropped, 'the attach ran after the commit: ' + json(changed)); return }
  assert.equal(outcomes.get(late).outcome, detached, json([...outcomes.values()]))
  assert.equal(sessionOf(await tb.task(t.id), late), undefined, 'the late binding is closed')
})
row(world, 'TBO-ST-04', 'Fishball closes meanwhile', 'Fishball sets the task done / dropped while the drop\'s stops run: either 409 STATUS_TRANSITION_NOT_ALLOWED with a sessions array, the task keeping Fishball\'s status with its bindings closed and one wake:false notice, or Fishball\'s change comes after the drop (no update lost)', async (tb) => {
  await inputs(CLOSED_STATUSES.map((status) => [status]), async (status) => {
    const t = await withSession(tb, 'drop overtaken ' + status)
    const mark = await tb.noticeMark()
    const { r, changed, early } = await duringHeldDrop(tb, t, () => tb.tool(TOOL.update, { id: t.id, status }))
    const after = await tb.task(t.id)
    console.log('TBO-ST-04 ' + status + ': ' + (r.status === ROUTE.status.conflict ? 'Fishball first (409)' : 'drop first (' + r.status + ')') + json({ early }))
    assert.equal(changed?.ok, true, 'Fishball\'s change is applied either way: ' + json(changed))
    assert.equal(after.status, status, json(after))
    if (r.status !== ROUTE.status.conflict) { dropAnswer(r, t.id); return }
    refusedRoute(r, ROUTE.status.conflict, CODE.notAllowed)
    assert.ok(Array.isArray(r.json?.sessions), 'a sessions array: ' + r.text)
    assert.equal(after.sessions.length, 0, json(after))
    await tb.quiet()
    const named = await tb.noticesOf(t.id, mark)
    assert.ok(named.some((n) => n.wake === false), 'a wake:false notice: ' + json(named.map((n) => [n.wake, n.text])))
  })
})
// R3 owner stale / version refusals (TBOWNER-STALE-ST): the Drop's version is checked at commit, after its worker stops.
row(world, 'TBO-ST-05', 'edit during Drop', 'an edit that commits while the Drop\'s worker stop is held: of another task, the Drop succeeds without undoing it; of the target task, the Drop is 409 stale field expectedVersion, reports the worker it stopped and released, and leaves the task\'s status and the edit as they are', async (tb) => {
  await inputs([['unrelated task edit', true], ['target task edit', false]], async (label, unrelated) => {
    const t = await withSession(tb, 'drop while task is edited')
    const editedId = unrelated ? await tb.addOne(FIXTURE.title('unrelated to held Drop')) : t.id
    const [{ bindingId, targetId }] = (await tb.task(t.id)).sessions
    const title = FIXTURE.title('latest title during Drop')
    const { r } = await duringHeldDrop(tb, t, () => tb.ok(TOOL.update, { id: editedId, title }))
    if (unrelated) dropAnswer(r, t.id)
    else {
      refusedRoute(r, ROUTE.status.conflict, CODE.stale)
      assert.equal(r.json?.field, OWNER.field.expectedVersion, r.text)
      assert.deepEqual(r.json?.sessions, [{ bindingId, sessionId: t.s, targetId, outcome: released }], 'the stale Drop reports the worker it stopped and released')
    }
    assert.equal((await tb.task(editedId)).title, title, 'the committed edit survives the Drop')
    // Handling the worker can still stand; a stale Drop must not apply the obsolete status change.
    assert.equal((await tb.task(t.id)).status, unrelated ? STATUS.dropped : STATUS.inProgress)
  })
})
