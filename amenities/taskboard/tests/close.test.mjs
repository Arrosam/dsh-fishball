// System rows of ST31 (the user, 2026-11-30: "As soon as a task enters done or dropped, automatically detach ALL its
// sessions, even if they are still running. Stop the ones that can be stopped before detaching. Detaching also releases
// them from Fishball at the same time."; C §3.1 "Closing detaches every session", rule 4, precedence, Drop / Reopen;
// the lead's requirements and update of the same day): Fishball's taskboard_update to done / dropped × the session's
// state × the stop / release outcome, the notice only on failed / stopped, a shared session only detached, attach to a
// closed task refused TASK_CLOSED, closing an already-closed task, the task held while its close runs, an update
// refused at commit after its sessions were handled, and the host's sweep of a stored closed task that still has
// attachments. One booted DSH with the fake core (and one scenario home for the sweep); see USE-CASES.md (TBC-*).
// Oracle values from system/constants.mjs only; no implementation file was read.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { scenario } from 'fishball-test-helpers/dsh-world'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CLOSE_END, CLOSING, CODE, DSH, FAKE_CORE, FIXTURE, OWNER, ROUTE, SESSION_STATE, STATUS, STORE, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { refused, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { activityHas, assertStopThenRelease, bodyOf, closeAnswer, drop, sessionOps } from './system/owner.mjs'
import { ask, blockedByWait, stateIs, taskAt, whenBlocked } from './system/waiting.mjs'
import { Taskboard, connected, failed, json, sharedWorld, worldOptions } from './system/world.mjs'

const world = sharedWorld('tb-close')
const { released, stopped, detached, failed: couldNotStop } = OWNER.outcome

// ---------------------------------------------------------------- shared steps and checks
/** The stored board (C §2, DSH's JSON storage unit), or null while not written. */
async function storedBoard(tb) {
  const raw = await tb.call('storageUnit', { domain: STORE.domain })
  return raw === null ? null : JSON.parse(raw).global
}
/** C §2 Binding: waits until the stored binding has ended and answers it (harness timing). */
async function endedBinding(tb, bindingId) {
  let found
  const ok = await until(async () => { found = (await storedBoard(tb))?.bindings?.find((b) => b.bindingId === bindingId); return Boolean(found?.endedAt) }, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, 'the stored binding ended: ' + json(found))
  return found
}
/** The wake:false notices naming the task since `mark` (after quiet). */
async function heldNotices(tb, id, mark) { await tb.quiet(); return (await tb.noticesOf(id, mark)).filter((n) => n.wake !== true) }
/** ST31: Fishball gets no notice for the close (every outcome released / detached, or no session). */
async function assertNoCloseNotice(tb, id, mark) {
  assert.deepEqual((await heldNotices(tb, id, mark)).map((n) => n.text), [], 'no notice when nothing failed')
}
/** ST31: exactly one wake:false notice naming the task and each of `sessionIds`. */
async function assertCloseNotice(tb, id, mark, sessionIds) {
  const named = await heldNotices(tb, id, mark)
  assert.equal(named.length, 1, 'one notice naming the closed task: ' + json(named.map((n) => [n.wake, n.text])))
  assert.equal(named[0].wake, false, 'the close notice never wakes')
  for (const s of sessionIds) assert.ok(String(named[0].text).includes(s), 'the notice names session ' + s + ': ' + named[0].text)
  assert.deepEqual((await tb.noticesOf(id, mark)).filter((n) => n.wake === true), [], 'no wake for a closed task')
}
/** ST31: the task closed: status, version + 1 exactly once, no session left, the status line logged. */
async function assertClosed(tb, id, before, to) {
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version, after.sessions], [to, before.version + 1, []], 'closed once, no session: ' + json(after))
  assert.ok(activityHas(after, OWNER.statusLine(before.status, to)), 'status line "' + OWNER.statusLine(before.status, to) + '": ' + json(after.activity))
  return after
}
/** ST31: the activity names each handled session in a line other than the status line (the detach line). */
function assertDetachLines(task, sessions) {
  for (const { sessionId, bindingId } of sessions) {
    assert.ok((task.activity ?? []).some((a) => [sessionId, bindingId].some((x) => String(a.text ?? '').includes(x))), 'a detach line for ' + sessionId + ': ' + json(task.activity))
  }
}

/** An in_progress task with one attached session in `state` (none: no session). Answers {id, s?, bindingId?, before}. */
const SETUP = Object.freeze({
  none: async (tb, label) => ({ id: await openNoSession(tb, label) }),
  idle: async (tb, label) => attached(tb, label),
  running: async (tb, label) => {
    const t = await attached(tb, label)
    await setWorker(tb, t.s, { running: true, pendingInteraction: false })
    await tb.taskWhen(t.id, stateIs(t.s, SESSION_STATE.running), 'precondition: the session runs')
    return t
  },
  waiting: async (tb, label) => {
    const t = await taskAt(tb, STATUS.inProgress, label)
    await ask(tb, t.s)
    await whenBlocked(tb, t.id, t.s, 'precondition: blocked by the waiting session')
    return t
  },
  unknown: async (tb, label) => {
    const t = await attached(tb, label)
    await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
    await tb.taskWhen(t.id, stateIs(t.s, SESSION_STATE.unknown), 'precondition: the session is unknown')
    return t
  },
})
/** A todo task moved to in_progress by an idle attached session that is then detached (an in_progress task with none). */
async function openNoSession(tb, label) {
  const t = await attached(tb, label)
  await tb.ok(TOOL.detach, { taskId: t.id, bindingId: t.bindingId })
  return t.id
}
async function attached(tb, label) {
  const id = await tb.addOne(FIXTURE.title(label))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId }
}
/** ST31 table: per state, the expected outcome (none: no entry), whether stop / release are expected, and a notice. */
const EXPECT = Object.freeze({
  none: Object.freeze({ outcome: undefined, ops: [], notice: false }),
  idle: Object.freeze({ outcome: released, ops: FAKE_CORE.sessionOps, notice: false }),
  running: Object.freeze({ outcome: released, ops: FAKE_CORE.sessionOps, notice: false }),
  waiting: Object.freeze({ outcome: released, ops: FAKE_CORE.sessionOps, notice: false }),
  unknown: Object.freeze({ outcome: couldNotStop, ops: undefined, notice: true }),
})

// ================================================================= TBC-DT-01: Fishball's close × session state (DT)
for (const to of CLOSING) {
  for (const [state, setup] of Object.entries(SETUP)) {
    const e = EXPECT[state]
    row(world, 'TBC-DT-01', to + ' × ' + state, 'Fishball\'s taskboard_update → ' + to + ' with ' + (state === 'none' ? 'no session' : 'its one session ' + state) + ': allowed (no lock code), {ok, revision, task, sessions}' + (e.outcome ? ' with outcome ' + e.outcome : ' with sessions []') + ', the task\'s version rises once, no session left, ' + (e.notice ? 'one wake:false notice naming the session' : 'no notice') + (e.outcome ? ', the binding ends with endReason closed' : ''), async (tb) => {
      const t = await setup(tb, 'close ' + to + ' ' + state)
      await tb.quiet()
      const before = await tb.task(t.id)
      const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
      const out = await tb.tool(TOOL.update, { id: t.id, status: to })
      const outcomes = closeAnswer(out, t.id, to)
      assert.equal(outcomes.size, t.s ? 1 : 0, 'one entry per attached session: ' + json(out.sessions))
      const after = await assertClosed(tb, t.id, before, to)
      if (!t.s) { await assertNoCloseNotice(tb, t.id, mark); return }
      const entry = outcomes.get(t.s)
      assert.deepEqual([entry?.outcome, entry?.bindingId, entry?.targetId], [e.outcome, t.bindingId, TARGET.a.targetId], json(entry))
      const ops = await sessionOps(tb, from, t.s)
      if (e.ops) assertStopThenRelease(ops, t.s)
      else assert.ok(!ops.some((c) => c.op === FAKE_CORE.sessionRelease), 'an unreachable session is not released: ' + json(ops))
      assertDetachLines(after, [{ sessionId: t.s, bindingId: t.bindingId }])
      assert.equal((await endedBinding(tb, t.bindingId)).endReason, CLOSE_END.closed, 'endReason closed')
      if (e.notice) await assertCloseNotice(tb, t.id, mark, [t.s])
      else await assertNoCloseNotice(tb, t.id, mark)
    })
  }
}

// ================================================================= TBC-DT-02: stop / release outcomes and sharing (DT)
for (const [label, answers, outcome, ops] of [
  ['stop refused', { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse }, couldNotStop, [FAKE_CORE.sessionStop]],
  ['stop throws', { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.throw }, couldNotStop, [FAKE_CORE.sessionStop]],
  ['release refused', { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse }, stopped, FAKE_CORE.sessionOps],
  ['release throws', { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.throw }, stopped, FAKE_CORE.sessionOps],
]) {
  row(world, 'TBC-DT-02', label, 'Fishball\'s → done with session_' + label + ': calls ' + ops.join(' then ') + ', outcome ' + outcome + ', the task still closes (done, version + 1, the binding ended closed) and one wake:false notice names the session', async (tb) => {
    const t = await attached(tb, 'close ' + label)
    await tb.call('coreSessionOps', { sessionId: t.s, answers })
    await tb.quiet()
    const before = await tb.task(t.id)
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = closeAnswer(await tb.tool(TOOL.update, { id: t.id, status: STATUS.done }), t.id, STATUS.done)
    assert.equal(outcomes.get(t.s)?.outcome, outcome, json([...outcomes.values()]))
    assert.deepEqual((await sessionOps(tb, from, t.s)).map((c) => c.op), [...ops], 'the bridge calls')
    await assertClosed(tb, t.id, before, STATUS.done)
    assert.equal((await endedBinding(tb, t.bindingId)).endReason, CLOSE_END.closed)
    await assertCloseNotice(tb, t.id, mark, [t.s])
  })
}
for (const otherStatus of [STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview]) {
  row(world, 'TBC-DT-02', 'shared with ' + otherStatus, 'the running session also serves an open (' + otherStatus + ') task: Fishball\'s → dropped only detaches it (outcome detached, no session_stop / session_release, no notice); the other task keeps its binding, status and version', async (tb) => {
    const t = await attached(tb, 'close shared')
    const other = await tb.addOne(FIXTURE.title('close shared other'))
    await tb.attach(other, t.s, TARGET.a.targetId)
    if (otherStatus !== STATUS.inProgress) await tb.ok(TOOL.update, { id: other, status: otherStatus })
    if (otherStatus === STATUS.inProgress) {
      await setWorker(tb, t.s, { running: true, pendingInteraction: false })
      await tb.taskWhen(t.id, stateIs(t.s, SESSION_STATE.running), 'precondition: runs')
    }
    await tb.quiet()
    const [before, otherBefore] = [await tb.task(t.id), await tb.task(other)]
    assert.equal(sessionOf(otherBefore, t.s)?.shared, true, 'precondition: shared')
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    const outcomes = closeAnswer(await tb.tool(TOOL.update, { id: t.id, status: STATUS.dropped }), t.id, STATUS.dropped)
    assert.equal(outcomes.get(t.s)?.outcome, detached, json([...outcomes.values()]))
    assert.deepEqual(await sessionOps(tb, from, t.s), [], 'a shared session is neither stopped nor released')
    await assertClosed(tb, t.id, before, STATUS.dropped)
    await assertNoCloseNotice(tb, t.id, mark)
    const otherAfter = await tb.task(other)
    assert.deepEqual([otherAfter.status, otherAfter.version, sessionOf(otherAfter, t.s)?.bindingId], [otherBefore.status, otherBefore.version, sessionOf(otherBefore, t.s).bindingId], 'the other task is untouched: ' + json(otherAfter))
  })
}
row(world, 'TBC-DT-02', 'shared with a closed task', 'the session served A and B; B closed first (detached: A is open); then A → done: the session is A\'s alone, so it is stopped then released (outcome released), no notice', async (tb) => {
  const t = await attached(tb, 'close then close a')
  const b = await tb.addOne(FIXTURE.title('close then close b'))
  await tb.attach(b, t.s, TARGET.a.targetId)
  const first = closeAnswer(await tb.tool(TOOL.update, { id: b, status: STATUS.done }), b, STATUS.done)
  assert.equal(first.get(t.s)?.outcome, detached, 'B: shared with the open A: ' + json([...first.values()]))
  await tb.quiet()
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const second = closeAnswer(await tb.tool(TOOL.update, { id: t.id, status: STATUS.done }), t.id, STATUS.done)
  assert.equal(second.get(t.s)?.outcome, released, 'A: shared only with a closed task: ' + json([...second.values()]))
  assertStopThenRelease(await sessionOps(tb, from, t.s), t.s)
  await assertNoCloseNotice(tb, t.id, mark)
})
row(world, 'TBC-DT-02', 'mixed', 'one task with released, detached (shared with an open task) and failed (stop refused) sessions closed by Fishball: each outcome in one answer, every binding ended, one wake:false notice naming the failed session', async (tb) => {
  const t = await attached(tb, 'close mixed')
  const [shared, refusing] = [await worker(tb), await worker(tb)]
  for (const s of [shared, refusing]) await tb.attach(t.id, s, TARGET.a.targetId)
  await tb.attach(await tb.addOne(FIXTURE.title('close mixed other')), shared, TARGET.a.targetId)
  await tb.call('coreSessionOps', { sessionId: refusing, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse } })
  await tb.quiet()
  const before = await tb.task(t.id)
  const mark = await tb.noticeMark()
  const outcomes = closeAnswer(await tb.tool(TOOL.update, { id: t.id, status: STATUS.done }), t.id, STATUS.done)
  assert.deepEqual([t.s, shared, refusing].map((s) => outcomes.get(s)?.outcome), [released, detached, couldNotStop], json([...outcomes.values()]))
  const after = await assertClosed(tb, t.id, before, STATUS.done)
  assertDetachLines(after, [...outcomes.values()])
  await assertCloseNotice(tb, t.id, mark, [refusing])
})

// ================================================================= TBC-EP-11: closing targets under each lock; others still locked (EP)
row(world, 'TBC-EP-11', 'locks keep the rest', 'with a running session in_progress → blocked / awaiting_review stay SESSIONS_STILL_RUNNING, with an unknown one SESSION_STATE_UNKNOWN; each refusal\'s allowed is [done, dropped]; nothing changes', async (tb) => {
  const run = await SETUP.running(tb, 'locks running')
  for (const to of [STATUS.blocked, STATUS.awaitingReview]) {
    const out = await tb.tool(TOOL.update, { id: run.id, status: to })
    refused(out, CODE.stillRunning, { taskId: run.id, from: STATUS.inProgress, to })
    assert.deepEqual([...out.allowed].sort(), [...CLOSING].sort(), json(out.allowed))
  }
  await setWorker(tb, run.s, { running: false, pendingInteraction: false })
  const unk = await SETUP.unknown(tb, 'locks unknown')
  const out = await tb.tool(TOOL.update, { id: unk.id, status: STATUS.blocked })
  refused(out, CODE.stateUnknown, { taskId: unk.id, from: STATUS.inProgress, to: STATUS.blocked })
  assert.deepEqual([...out.allowed].sort(), [...CLOSING].sort(), json(out.allowed))
  assert.equal((await tb.task(unk.id)).status, STATUS.inProgress)
})
row(world, 'TBC-EP-11', 'todo has no done', 'todo → done stays STATUS_TRANSITION_NOT_ALLOWED (allowed [dropped]): closing is only what the table lists', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('todo done'))
  const out = await tb.tool(TOOL.update, { id, status: STATUS.done })
  refused(out, CODE.notAllowed, { taskId: id, from: STATUS.todo, to: STATUS.done })
  assert.deepEqual(out.allowed, [STATUS.dropped])
})
row(world, 'TBC-EP-11', 'todo → dropped', 'todo → dropped (no session) answers {ok, revision, task, sessions: []}, version + 1, no bridge call, no notice', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('todo dropped'))
  await tb.quiet()
  const before = await tb.task(id)
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  assert.equal(closeAnswer(await tb.tool(TOOL.update, { id, status: STATUS.dropped }), id, STATUS.dropped).size, 0)
  await assertClosed(tb, id, before, STATUS.dropped)
  assert.deepEqual(await sessionOps(tb, from), [], 'no session op')
  await assertNoCloseNotice(tb, id, mark)
})

// ================================================================= TBC-EP-12: attach to a closed task (EP)
for (const status of CLOSING) {
  row(world, 'TBC-EP-12', status, 'taskboard_attach of a managed idle session to a ' + status + ' task is refused TASK_CLOSED (field taskId when named): no binding, same status, version and revision', async (tb) => {
    const id = await tb.addOne(FIXTURE.title('attach closed'))
    await tb.ok(TOOL.update, { id, status: STATUS.dropped })
    if (status === STATUS.done) await tb.ok(TOOL.update, { id, status })
    const s = await worker(tb)
    const [before, revision] = [await tb.task(id), (await tb.read()).revision]
    const out = await tb.tool(TOOL.attach, { taskId: id, sessionId: s, target: TARGET.a.targetId })
    assert.deepEqual([out?.ok, out?.code], [false, CODE.taskClosed], json(out))
    if (out.field !== undefined) assert.equal(out.field, OWNER.field.taskId, json(out))
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.sessions, (await tb.read()).revision], [status, before.version, [], revision], 'nothing changes: ' + json(after))
  })
}

// ================================================================= TBC-ST-11: closing an already-closed task (ST)
row(world, 'TBC-ST-11', 'done ⇄ dropped', 'in_progress (idle session) → done (released) → dropped → done: each later close answers sessions [], makes no bridge call and no notice; the version rises once per move', async (tb) => {
  const t = await attached(tb, 'reclose')
  closeAnswer(await tb.tool(TOOL.update, { id: t.id, status: STATUS.done }), t.id, STATUS.done)
  await tb.quiet()
  for (const to of [STATUS.dropped, STATUS.done]) {
    const before = await tb.task(t.id)
    const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    assert.equal(closeAnswer(await tb.tool(TOOL.update, { id: t.id, status: to }), t.id, to).size, 0, 'nothing to handle')
    await assertClosed(tb, t.id, before, to)
    assert.deepEqual(await sessionOps(tb, from), [], 'no session op')
    await assertNoCloseNotice(tb, t.id, mark)
  }
})

// ================================================================= TBC-ST-12: the task is held while its close runs (ST)
/** Starts Fishball's close of `id` with its session `s`'s stop held in flight; answers {pending} (wrapped, see owner.test.mjs heldDrop). */
async function heldClose(tb, id, s, to) {
  await tb.call('coreSessionOps', { sessionId: s, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  const pending = tb.tool(TOOL.update, { id, status: to })
  assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the close\'s session_stop is in flight')
  return { pending }
}
/** Lets the held stop go; later session ops of `s` answer ok again (a later stop must not be held forever). */
async function releaseHeld(tb, s) {
  await tb.call('coreSessionOps', { sessionId: s, answers: {} })
  await tb.call('coreSessionOpsRelease')
}
row(world, 'TBC-ST-12', 'held', 'while Fishball\'s close of an in_progress task waits on session_stop, the session asking the owner does not force the task blocked; released, the task ends done (version + 1 in all), no session, no blocked line', async (tb) => {
  const t = await attached(tb, 'close held')
  await tb.quiet()
  const before = await tb.task(t.id)
  const { pending } = await heldClose(tb, t.id, t.s, STATUS.done)
  await ask(tb, t.s)
  await sleep(WAIT.quietMs)
  const during = await tb.task(t.id)
  assert.ok(!blockedByWait(during), 'not forced blocked while closing: ' + json(during))
  await releaseHeld(tb, t.s)
  closeAnswer(await pending, t.id, STATUS.done)
  await tb.quiet()
  const after = await assertClosed(tb, t.id, before, STATUS.done)
  assert.ok(!activityHas(after, OWNER.statusLine(STATUS.inProgress, STATUS.blocked)), 'no blocked line: ' + json(after.activity))
})

// ================================================================= TBC-ST-13: refused at commit after the sessions were handled (ST)
row(world, 'TBC-ST-13', 'refused at commit', 'Fishball\'s → done of v while its stop is held, and the owner drops the task meanwhile: either Fishball\'s update is refused (its sessions stay handled: no binding left, a wake:false notice naming the task says so) and the task is dropped, or the drop waits for the close and is refused 409 (the task done); the row logs which', async (tb) => {
  const t = await attached(tb, 'close refused at commit')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const dropBody = await bodyOf(tb, t.id)
  const { pending } = await heldClose(tb, t.id, t.s, STATUS.done)
  const dropping = drop(tb, dropBody)
  const early = await Promise.race([dropping.then(() => true), sleep(WAIT.quietMs).then(() => false)])
  await releaseHeld(tb, t.s)
  const [update, r] = [await pending, await dropping]
  const after = await tb.task(t.id)
  console.log('TBC-ST-13: ' + json({ dropAnsweredWhileHeld: early, update: { ok: update?.ok, code: update?.code }, drop: r.status, status: after.status }))
  assert.deepEqual(after.sessions, [], 'no binding left either way: ' + json(after))
  if (update?.ok === false) {
    assert.equal(after.status, STATUS.dropped, 'the owner\'s drop won: ' + json(after))
    assert.ok(typeof update.code === 'string', 'a refusal code: ' + json(update))
    const named = await heldNotices(tb, t.id, mark)
    assert.ok(named.some((n) => n.wake === false && String(n.text).includes(t.s)), 'a wake:false notice naming the handled session: ' + json(named.map((n) => n.text)))
    return
  }
  closeAnswer(update, t.id, STATUS.done)
  assert.equal(r.status, ROUTE.status.conflict, 'the drop after the close: ' + r.text)
  assert.equal(after.status, STATUS.done)
})

// ================================================================= TBC-EP-13: Drop keeps endReason dropped (EP)
row(world, 'TBC-EP-13', 'drop end reason', 'the owner\'s Drop of an in_progress task ends its binding with endReason dropped (Fishball\'s close: closed, TBC-DT-01)', async (tb) => {
  const t = await attached(tb, 'drop end reason')
  const r = await drop(tb, await bodyOf(tb, t.id))
  assert.equal(r.status, ROUTE.status.ok, r.text)
  assert.equal((await endedBinding(tb, t.bindingId)).endReason, CLOSE_END.dropped)
})

// ================================================================= TBC-ST-14: the start-up sweep (ST, a stored board)
/**
 * Boot 1 writes a real board: A done (idle session, released), B dropped (session whose stop will be refused), C
 * in_progress with an idle session (contrast). The stored value is then given back A's and B's bindings as active
 * (endedAt null, endReason null): a board saved before ST31. Boot 2 lists the sessions, connects target a and the
 * sweep runs.
 */
const unitFile = (home) => path.join(home, DSH.storagesDir, STORE.domain + DSH.json)
const sweep = scenario('tb-close-sweep', [
  async (boot, f) => {
    f.manager = await new Taskboard(await boot(worldOptions({ core: false, packages: [] }))).session()
  },
  async (boot, f) => {
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    await tb.startManager(f.manager)
    f.home = tb.w.home
    f.t = {}
    for (const [key, to] of [['a', STATUS.done], ['b', STATUS.dropped], ['c', null]]) {
      const t = await attached(tb, 'sweep ' + key)
      if (to) await tb.ok(TOOL.update, { id: t.id, status: to })
      f.t[key] = t
    }
    await tb.quiet()
    f.storedEnd = (await storedBoard(tb)).bindings.find((b) => b.bindingId === f.t.a.bindingId)?.endReason
  },
  async (boot, f) => {
    const unit = JSON.parse(fs.readFileSync(unitFile(f.home), 'utf8'))
    for (const key of ['a', 'b']) {
      const b = unit.global.bindings.find((x) => x.bindingId === f.t[key].bindingId)
      Object.assign(b, { endedAt: null, endReason: null })
    }
    fs.writeFileSync(unitFile(f.home), JSON.stringify(unit, null, 2) + '\n')
    const tb = new Taskboard(await boot(worldOptions({ env: { [FAKE_CORE.managerEnv]: f.manager } })))
    // Not startManager: its per-case reset would clear B's refusal. The case's table first, then target a connects.
    tb.manager = f.manager
    await tb.call('coreSessionOps', { sessionId: f.t.b.s, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse } })
    await tb.call('coreSessions', { targetId: TARGET.a.targetId, sessions: ['a', 'b', 'c'].map((k) => ({ sessionId: f.t[k].s, title: FIXTURE.remoteTitle, running: false })) })
    const from = await tb.call('coreBridgeCount')
    const mark = await tb.noticeMark()
    await tb.call('coreStart', { sessionId: f.manager })
    await tb.call('coreTargets', { targets: [connected(TARGET.a)] })
    await until(async () => (await sessionOps(tb, from)).length >= 3, WAIT.untilMs, WAIT.pollMs)
    await tb.quiet()
    f.ops = await sessionOps(tb, from)
    f.notices = await tb.notices(mark)
    f.board = await tb.board()
    f.stored = await storedBoard(tb)
  },
], {})
const T = { timeout: WAIT.testMs * 3 }
const storedOf = (f, key) => f.stored.bindings.find((b) => b.bindingId === f.t[key].bindingId)
caseTest('TBC-ST-14', 'precondition', 'boot 1: Fishball\'s done ended A\'s binding with endReason closed', T, async () => {
  const f = await sweep(); assert.ifError(f.error)
  assert.equal(f.storedEnd, CLOSE_END.closed)
})
caseTest('TBC-ST-14', 'released', 'after start a done task\'s stored active binding is swept: session_stop then session_release of its session, the binding ended with endReason closed, the task still done with no session, no notice naming it', T, async () => {
  const f = await sweep(); assert.ifError(f.error)
  assertStopThenRelease(f.ops.filter((c) => c.args?.sessionId === f.t.a.s), f.t.a.s)
  assert.deepEqual([storedOf(f, 'a').endReason, Boolean(storedOf(f, 'a').endedAt)], [CLOSE_END.closed, true], json(storedOf(f, 'a')))
  const a = f.board.tasks.find((t) => t.id === f.t.a.id)
  assert.deepEqual([a.status, a.sessions], [STATUS.done, []], json(a))
  assert.deepEqual(f.notices.filter((n) => String(n.text).includes(f.t.a.id)).map((n) => n.text), [], 'silent when released')
})
caseTest('TBC-ST-14', 'failed', 'a dropped task\'s stored active binding whose stop is refused: only session_stop, the binding still ended (closed), the task dropped with no session, one wake:false notice naming the session', T, async () => {
  const f = await sweep(); assert.ifError(f.error)
  assert.deepEqual(f.ops.filter((c) => c.args?.sessionId === f.t.b.s).map((c) => c.op), [FAKE_CORE.sessionStop])
  assert.equal(storedOf(f, 'b').endReason, CLOSE_END.closed, json(storedOf(f, 'b')))
  const b = f.board.tasks.find((t) => t.id === f.t.b.id)
  assert.deepEqual([b.status, b.sessions], [STATUS.dropped, []], json(b))
  const named = f.notices.filter((n) => String(n.text).includes(f.t.b.s))
  assert.equal(named.length, 1, json(f.notices.map((n) => [n.wake, n.text])))
  assert.equal(named[0].wake, false)
})
caseTest('TBC-ST-14', 'open untouched', 'contrast: the open in_progress task\'s active binding is not swept: no session op for its session, still attached', T, async () => {
  const f = await sweep(); assert.ifError(f.error)
  assert.deepEqual(f.ops.filter((c) => c.args?.sessionId === f.t.c.s), [])
  const c = f.board.tasks.find((t) => t.id === f.t.c.id)
  assert.deepEqual([c.status, c.sessions.map((s) => s.bindingId)], [STATUS.inProgress, [f.t.c.bindingId]], json(c))
})
