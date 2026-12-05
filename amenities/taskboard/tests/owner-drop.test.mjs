// System rows of the owner's Drop (the lead's requirements of 2026-11-30, E; the user confirmed E's shared-session and
// could-not-stop rules the same day): refusals, the commit over the open statuses, per-binding outcomes, concurrency and
// no wake. Reopen is owner-reopen.test.mjs, the reopen wake's delivery owner-action-delivery.test.mjs. One booted DSH
// with the fake core; see USE-CASES.md (TBO-*).
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CLOSED_STATUSES, CODE, FAKE_CORE, FIXTURE, OPEN_STATUSES, OWNER, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { inputs, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { OP_FAILURES, activityHas, assertDropNotice, assertStopThenRelease, bodyOf, closedTask, drop, dropAnswer, openTask, refusedRoute, sessionOps, unchanged, versionedWriteRefusals } from './system/owner.mjs'
import { taskAt } from './system/waiting.mjs'
import { failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-owner-drop')
const { released, stopped, detached, failed: couldNotStop } = OWNER.outcome

// ================================================================= E: Drop — refusals (EP, BVA)
versionedWriteRefusals(world, {
  route: 'drop', call: drop, ids: { bodies: 'TBO-EP-01', stale: 'TBO-BVA-01', unknown: 'TBO-EP-02' },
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
    const outcomes = dropAnswer(r, id)
    assert.equal(outcomes.size, before.sessions.length, 'one session entry per active binding: ' + r.text)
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
/** The drop of `t`; asserts its one session's outcome, the task dropped with no attachment and one wake:false notice. Answers the bridge calls of `t.s`. */
async function dropOne(tb, t, outcome) {
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, t.id)), t.id)
  assert.equal(outcomes.get(t.s)?.outcome, outcome, json([...outcomes.values()]))
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, sessionOf(after, t.s)], [STATUS.dropped, undefined], 'dropped, no active attachment: ' + json(after))
  await assertDropNotice(tb, t, mark, [t.s])
  return { outcomes, calls: await sessionOps(tb, from, t.s) }
}
row(world, 'TBO-DT-01', 'ok', 'an idle and a running unshared session: the host calls session_stop then session_release (non-empty reason) on its target; both ok → outcome released; one notice, wake false, names id, title and session', async (tb) => {
  await inputs([['idle', false], ['running', true]], async (label, running) => {
    const t = await withSession(tb, 'drop release', { running })
    const { outcomes, calls } = await dropOne(tb, t, released)
    assert.equal(outcomes.get(t.s)?.targetId, TARGET.a.targetId)
    assertStopThenRelease(calls, t.s)
  })
})
// E 2 (confirmed by the user, 2026-11-30; refined by the lead's review the same day): session_stop not ok → failed
// (release not attempted); stop ok but session_release not ok → stopped. Either way the drop proceeds and detaches.
row(world, 'TBO-DT-01', 'op failures', OP_FAILURES.map(([label, , outcome, ops]) => 'session_' + label + ': ' + ops.join(' then ') + ', ' + outcome).join('; ') + '; the drop still commits (dropped, the binding closed), one notice wake false naming the session', async (tb) => {
  await inputs(OP_FAILURES, async (label, answers, outcome, ops) => {
    const t = await withSession(tb, 'drop ' + label)
    await tb.call('coreSessionOps', { sessionId: t.s, answers })
    const { calls } = await dropOne(tb, t, outcome)
    assert.deepEqual(calls.map((c) => c.op), [...ops], 'the bridge calls: ' + json(calls))
  })
})
row(world, 'TBO-DT-01', 'target unreachable', 'the session\'s target is not connected (the session unknown): outcome failed, the drop commits, the binding closed', async (tb) => {
  const t = await withSession(tb, 'drop unreachable')
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  await tb.taskWhen(t.id, (x) => sessionOf(x, t.s)?.state === SESSION_STATE.unknown, 'the session is unknown')
  await dropOne(tb, t, couldNotStop)
})
row(world, 'TBO-DT-02', 'other tasks', 'closing only affects its own worker: other tasks at in_progress, blocked, awaiting_review and done keep their task, binding and worker', async (tb) => {
  const t = await withSession(tb, 'isolated close')
  const others = []
  for (const status of [STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done]) others.push([status, await taskAt(tb, status, 'different worker')])
  await tb.quiet()
  const before = new Map()
  for (const [, other] of others) before.set(other.id, await tb.task(other.id))
  const from = await tb.call('coreBridgeCount')
  await drop(tb, await bodyOf(tb, t.id))
  assert.equal((await tb.task(t.id)).status, STATUS.dropped)
  await inputs(others, async (status, other) => {
    assert.deepEqual(await tb.task(other.id), before.get(other.id), 'other task and binding unchanged')
    assert.deepEqual(await sessionOps(tb, from, other.s), [], 'no cleanup of the other worker')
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
/**
 * Starts a drop of `id` and waits until its session_stop is held in flight (fake core `hold`). Answers
 * `{pending}`, the request still in flight: wrapped, because an async function's returned promise would be
 * awaited by the caller and the held drop would never let it go.
 */
async function heldDrop(tb, id, sessionId) {
  await tb.call('coreSessionOps', { sessionId, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  const pending = drop(tb, await bodyOf(tb, id))
  assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the drop\'s session_stop is in flight')
  return { pending }
}
row(world, 'TBO-ST-02', 'serialized drops', 'two concurrent drops of the same version clean up the worker exactly once', async (tb) => {
  const a = await withSession(tb, 'drop race a')
  const from = await tb.call('coreBridgeCount')
  const body = await bodyOf(tb, a.id)
  const results = await Promise.all([drop(tb, body), drop(tb, body)])
  const [success, conflict] = results.sort((a, b) => a.status - b.status)
  assert.equal(dropAnswer(success, a.id).get(a.s)?.outcome, released)
  assert.equal(conflict.status, ROUTE.status.conflict)
  assertStopThenRelease(await sessionOps(tb, from, a.s), a.s)
  assert.equal((await tb.task(a.id)).status, STATUS.dropped)
})
// The lead's review (d) and (e), 2026-11-30: a change of the task while the drop's stops run. The host may queue
// that change behind the drop (its one write queue), so the case starts it without waiting, lets the held stop
// go after a harness pause, and accepts either serialization, each checked for its own facts.
const PAUSE_MS = WAIT.quietMs
/**
 * Diagnostics only: a timeline of the case's steps and the fake bridge's calls (ms from the start), printed
 * with the row so a hang or an ordering shows which call waited on which. `bounded` answers a step's
 * promise or, after WAIT.untilMs * 3, fails the row with the timeline instead of hanging it.
 */
function timeline(tb) {
  const t0 = Date.now()
  const steps = []
  const mark = (what) => steps.push([Date.now() - t0, what])
  return {
    mark,
    async bounded(what, promise) {
      const out = await Promise.race([promise.then((v) => ({ v })), sleep(WAIT.untilMs * 3).then(() => null)])
      if (out) { mark(what + ' resolved'); return out.v }
      assert.fail(what + ' did not resolve: ' + json(await this.dump()))
    },
    async dump() {
      const calls = (await tb.call('coreBridgeCalls', { from: 0 })).filter((c) => c.at >= t0).map((c) => [c.at - t0, c.op, c.args?.sessionId ?? null])
      return { steps, calls }
    },
  }
}
row(world, 'TBO-ST-03', 'attached meanwhile', 'a session attached while the drop\'s stops run: either the commit closes it and lists it detached, or the attach comes after the commit (the task already dropped, not in the answer)', async (tb) => {
  const t = await withSession(tb, 'drop late attach')
  const late = await worker(tb)
  const line = timeline(tb)
  const { pending } = await heldDrop(tb, t.id, t.s)
  line.mark('stop held')
  const attaching = tb.tool(TOOL.attach, { taskId: t.id, sessionId: late, target: TARGET.a.targetId })
  line.mark('attach started')
  const attachedEarly = await Promise.race([attaching.then(() => true), sleep(PAUSE_MS).then(() => false)])
  line.mark('attach ' + (attachedEarly ? 'answered while the stop was held' : 'still waiting after ' + PAUSE_MS + ' ms'))
  await tb.call('coreSessionOpsRelease')
  line.mark('stop released')
  const r = await line.bounded('drop', pending)
  const attached = await line.bounded('attach', attaching)
  const outcomes = dropAnswer(r, t.id)
  console.log('TBO-ST-03: ' + (outcomes.has(late) ? 'attached before the commit' : 'attached after the commit') + ' ' + json(await line.dump()))
  if (outcomes.has(late)) {
    assert.equal(outcomes.get(late).outcome, detached, json([...outcomes.values()]))
    assert.equal(sessionOf(await tb.task(t.id), late), undefined, 'the late binding is closed')
  } else {
    assert.equal(attached?.from, STATUS.dropped, 'the attach ran after the commit: ' + json(attached))
  }
})
for (const status of CLOSED_STATUSES) {
  row(world, 'TBO-ST-04', 'Fishball closes meanwhile (' + status + ')', 'Fishball sets the task ' + status + ' while the drop\'s stops run: either 409 STATUS_TRANSITION_NOT_ALLOWED with a sessions array, the task keeping ' + status + ' with its bindings closed and one wake:false notice, or Fishball\'s change comes after the drop (no update lost)', async (tb) => {
    const t = await withSession(tb, 'drop overtaken ' + status)
    const mark = await tb.noticeMark()
    const line = timeline(tb)
    const { pending } = await heldDrop(tb, t.id, t.s)
    line.mark('stop held')
    const updating = tb.tool(TOOL.update, { id: t.id, status })
    line.mark('update started')
    const early = await Promise.race([updating.then(() => true), sleep(PAUSE_MS).then(() => false)])
    line.mark('update ' + (early ? 'answered while the stop was held' : 'still waiting after ' + PAUSE_MS + ' ms'))
    await tb.call('coreSessionOpsRelease')
    line.mark('stop released')
    const r = await line.bounded('drop', pending)
    const update = await line.bounded('update', updating)
    const after = await tb.task(t.id)
    console.log('TBO-ST-04 ' + status + ': ' + (r.status === ROUTE.status.conflict ? 'Fishball first (409)' : 'drop first (' + r.status + ')') + ' ' + json(await line.dump()))
    if (r.status === ROUTE.status.conflict) {
      refusedRoute(r, ROUTE.status.conflict, CODE.notAllowed)
      assert.ok(Array.isArray(r.json?.sessions), 'a sessions array: ' + r.text)
      assert.equal(update?.ok, true, 'Fishball\'s change was applied first: ' + json(update))
      assert.deepEqual([after.status, after.sessions.length], [status, 0], json(after))
      await tb.quiet()
      const named = await tb.noticesOf(t.id, mark)
      assert.ok(named.some((n) => n.wake === false), 'a wake:false notice: ' + json(named.map((n) => [n.wake, n.text])))
    } else {
      dropAnswer(r, t.id)
      // dropped → done is allowed (C §3.1 rule 6), dropped → dropped a no-op: Fishball's change is never lost.
      assert.equal(update?.ok, true, 'Fishball\'s change after the drop: ' + json(update))
      assert.equal(after.status, status, json(after))
    }
  })
}

// ================================================================= E: Drop — no wake (ST open → dropped)
row(world, 'TBO-ST-01', 'never wakes', 'a dropped task never wakes Fishball: no wake at the drop, none at a later manager stop', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('drop quiet'))
  await tb.quiet()
  const mark = await tb.noticeMark()
  dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  await tb.quiet()
  await tb.ownerTurn()
  assert.deepEqual(await tb.wakesOf(id, mark), [], 'no wake naming the dropped task')
})
