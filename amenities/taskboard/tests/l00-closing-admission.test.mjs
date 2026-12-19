/**
 * L00 (统一关闭期间的投递限制 / delivery admission while a task is closing), the task board's half: the task port's
 * taskStanding(taskId) and the durable close state. Black box, written from the lead's L00 requirements only.
 *
 * Requirement facts restated:
 * - A whole-task close (the owner's Drop, the owner's Approve of the task's final review, taskboard_update to done or
 *   dropped, a Project deletion's close) becomes "closing" durably after its eligibility check passes and before its
 *   first asynchronous session stop. While closing and after closed taskStanding answers open: false; the committed
 *   Session and generation stay those of the card.
 * - A procedure step close (taskboard_step select: step done, skip, redo; the owner's Approve of a step review) never
 *   marks the whole task closing: taskStanding stays open: true and the task stays open.
 * - A close refused before any stop (core's withdrawTask refusing, the close's own check refusing a stale version or a
 *   disallowed status) leaves the task not closing: taskStanding open: true, no whole-task closing marker in the board.
 * - Another task B stays open and unaffected by A's closing and closed state (its standing, bindings and worker are
 *   untouched).
 *
 * Level: system. A booted DSH with this package and the C07 fake core row (./c07/fake-core-cards.mjs, the handoff bind),
 * its session_stop holdable through the fake bridge; ./l00/ext.mjs adds a read-only taskStanding op and the board's
 * stored document is read from its storage file (durable). Nothing of the board's admission is mocked.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | L00-TB-1 | ST/EP | the five whole-task closes with the worker's session_stop held | while held: open false, the closing marker is in the stored board naming the task, the task not closed yet, B open; released: closed, open false, B unchanged |
 * | L00-TB-2 | EP/DT | step done, step skip, step redo (staffed step, session_stop held) and the owner's Approve of a step review | never a whole-task closing marker; taskStanding open true while and after; the task stays in_progress |
 * | L00-TB-3 | DT/ST | update -> done with core refusing withdrawTask, Drop with a stale version, update awaiting_review -> done | refused, not closing (open true, no whole-task marker, no session op); after core recovers a retry closes (open false) |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { inputs, row, statusChange, worker } from './system/cases.mjs'
import { CODE, FAKE_CORE, FIXTURE, PROCEDURE, PROJECT, ROUTE, STATUS, SUBJECT, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { approve, approveBodyOf, bodyOf, drop, refusedRoute, sessionOps } from './system/owner.mjs'
import { inReview, reviewStep, stepOk, staff, taskWith } from './system/procedures.mjs'
import { Taskboard, json } from './system/world.mjs'
import { C07_BOARD as C } from './c07/names.mjs'

const STOP = FAKE_CORE.sessionStop

/** One booted world for the file, with the C07 fake core row and the L00 standing op. */
function l00World(label) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir], extension: path.join(import.meta.dirname, 'l00', 'ext.mjs'),
      overlay: [
        { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'c07', 'fake-core-cards.mjs') }] },
        { id: SUBJECT.name, config: { taskSessions: true } },
      ],
    }
    const t = new Taskboard(await bootWorld(home, options))
    await t.startManager()
    return t
  })())
}
const world = l00World('tb-l00')

/** A case on the L00 world: resets the C07 switch, the handoff script and held session ops afterwards. */
function l00Row(id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    try { await tb.call('l00InputClear'); await fn(tb) } finally {
      await tb.call('c07Reset'); await tb.call('s04Script', { entries: [] }); await tb.call('s04Release', {})
      await tb.call('coreSessionOpsReset'); await tb.call('l00InputClear')
    }
  })
}

/** A task with its own Session (its handoff bound one) and one idle worker on target a; `project` optional. */
async function ownTask(tb, label, project) {
  const id = await tb.addOne(FIXTURE.title(label), {}, project)
  const own = await tb.call('s04Bound', { taskId: id })
  assert.equal(typeof own, 'string', 'precondition: the task has its own Session: ' + json(own))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId, own }
}
const standingOf = (tb, taskId) => tb.call('l00Standing', { taskId })
/** The board's stored document as read from its durable storage file. */
const storedOf = (tb) => tb.storedBoard()
/** No whole-task closing marker for taskId in the stored board. */
const noWholeClosing = (stored, taskId) => !(stored?.closing?.taskId === taskId && stored.closing.step !== true)
/** A whole-task closing marker for taskId in the stored board. */
const hasWholeClosing = (stored, taskId) => stored?.closing?.taskId === taskId && stored.closing.step !== true
/** Holds session_stop of t.s, starts close(), waits until its stop is in flight; answers {pending, release}. */
async function heldClose(tb, t, close) {
  await tb.call('coreSessionOps', { sessionId: t.s, answers: { [STOP]: FAKE_CORE.opAnswer.hold } })
  const pending = close()
  assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the close\'s session_stop is in flight')
  const release = async () => {
    await tb.call('coreSessionOps', { sessionId: t.s, answers: {} })
    await tb.call('coreSessionOpsRelease')
  }
  return { pending, release }
}

const fromTool = (out) => ({ ok: out?.ok === true, raw: out })
const fromRoute = (r) => ({ ok: ROUTE.success(r.status) && r.json?.ok === true, raw: { status: r.status, json: r.json } })
async function deletePreview(tb, projectId) {
  const { preview } = await tb.ok(TOOL.project, { action: PROJECT.action.delete, id: projectId })
  return preview
}
/** [label, closed status, prepare(tb,label) -> t (with beforeStatus and optional project/preview), startClose(tb,t) -> promise]. */
const WHOLE_CLOSES = Object.freeze([
  ['taskboard_update → done', STATUS.done,
    async (tb, l) => ({ ...(await ownTask(tb, l)), beforeStatus: STATUS.inProgress }),
    async (tb, t) => fromTool(await tb.tool(TOOL.update, { id: t.id, status: STATUS.done }))],
  ['taskboard_update → dropped', STATUS.dropped,
    async (tb, l) => ({ ...(await ownTask(tb, l)), beforeStatus: STATUS.inProgress }),
    async (tb, t) => fromTool(await tb.tool(TOOL.update, { id: t.id, status: STATUS.dropped }))],
  ['the owner\'s Drop', STATUS.dropped,
    async (tb, l) => ({ ...(await ownTask(tb, l)), beforeStatus: STATUS.inProgress }),
    async (tb, t) => fromRoute(await drop(tb, await bodyOf(tb, t.id)))],
  ['the owner\'s Approve of the final review', STATUS.done,
    async (tb, l) => {
      const t = await ownTask(tb, l)
      await tb.ok(TOOL.update, statusChange(t.id, STATUS.awaitingReview))
      return { ...t, beforeStatus: STATUS.awaitingReview, body: await approveBodyOf(tb, t.id) }
    },
    async (tb, t) => fromRoute(await approve(tb, t.body))],
  ['a Project deletion', STATUS.dropped,
    async (tb, l) => {
      const project = await tb.createProject(FIXTURE.name(l))
      return { ...(await ownTask(tb, l, project.id)), beforeStatus: STATUS.inProgress, project: project.id }
    },
    async (tb, t) => fromTool(await tb.project({ action: PROJECT.action.delete, id: t.project, confirm_token: t.preview.confirm_token }))],
])

// ================================================================= L00-TB-1: whole-task close marks closing before the first stop (ST/EP)
l00Row('L00-TB-1', 'whole-task close', 'the five whole-task closes of an own-Session task with its worker\'s session_stop held: while held the task is not open (taskStanding open false), a durable whole-task closing marker names it in the stored board and the task is not closed yet; released the close completes with the task not open; task B stays open with its worker bound throughout', async (tb) => {
  const b = await ownTask(tb, 'l00 bystander B')
  await tb.quiet()
  const bBefore = await tb.task(b.id)
  await inputs(WHOLE_CLOSES, async (label, to, prepare, close) => {
    const t = await prepare(tb, 'l00 whole ' + label)
    if (t.project !== undefined) {
      t.preview = await deletePreview(tb, t.project)
      assert.equal((await standingOf(tb, t.id)).open, true, label + ': a delete preview does not close')
    }
    await tb.quiet()
    const bridgeFrom = await tb.call('coreBridgeCount')
    const inputFrom = (await tb.call('l00InputCalls')).length
    const beforeTask = await tb.task(t.id)
    assert.deepEqual([beforeTask.status, (await standingOf(tb, t.id)).open], [t.beforeStatus, true], label + ': precondition open before the close')
    const { pending, release } = await heldClose(tb, t, () => close(tb, t))
    try {
      const during = await standingOf(tb, t.id)
      assert.deepEqual([during?.open, during?.closing], [false, true], label + ': while the first stop is in flight taskStanding reports not open and closing: ' + json(during))
      assert.equal(during.taskSessionId, t.own, label + ': the standing keeps the committed Session')
      const stored = await storedOf(tb)
      assert.ok(hasWholeClosing(stored, t.id), label + ': a durable whole-task closing marker names the task in the stored board: ' + json(stored?.closing))
      assert.equal((await tb.task(t.id)).status, t.beforeStatus, label + ': the task is not closed before its stops finish')
      const nowB = await tb.task(b.id)
      assert.deepEqual([nowB.status, nowB.sessions.map((x) => x.bindingId)], [bBefore.status, bBefore.sessions.map((x) => x.bindingId)], label + ': B stays open and bound')
      assert.deepEqual([(await standingOf(tb, b.id)).open, (await standingOf(tb, b.id)).closing === true], [true, false], label + ': B standing still open, not closing')
      assert.deepEqual(await sessionOps(tb, bridgeFrom, b.s), [], label + ': no session op on B\'s worker')
    } finally { await release() }
    const out = await pending
    assert.equal(out.ok, true, label + ': the close succeeds after the stop is released: ' + json(out.raw))
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.sessions], [to, []], label + ': closed and unbound')
    assert.deepEqual([(await standingOf(tb, t.id))?.open, (await standingOf(tb, t.id))?.closing === true], [false, false], label + ': after closed taskStanding reports not open and not closing')
    const inputCalls = await tb.call('l00InputCalls', { from: inputFrom })
    assert.deepEqual(inputCalls.map((c) => [c.op, c.taskId, c.argCount, c.restore ?? null]), [['withdrawInput', t.id, 1, null], ['restoreInput', t.id, 2, false]], label + ': whole-task close calls withdrawInput then restoreInput(taskId, false) on a close that stands: ' + json(inputCalls))
    const bridge = await tb.call('coreBridgeCalls', { from: 0 })
    const stopAt = bridge.findIndex((c) => c.op === STOP && c.args?.sessionId === t.s)
    assert.ok(stopAt >= 0, label + ': the close stopped its worker: ' + json(bridge.slice(bridgeFrom)))
    assert.ok(inputCalls[0].bridgeAtCall <= stopAt, label + ': withdrawInput was called before the first session_stop (' + inputCalls[0].bridgeAtCall + ' <= ' + stopAt + ')')
    assert.ok(inputCalls[1].bridgeAtCall >= stopAt, label + ': restoreInput(false) was called on the standing close after its stop (' + inputCalls[1].bridgeAtCall + ' >= ' + stopAt + ')')
    const bAfter = await tb.task(b.id)
    assert.deepEqual([bAfter.status, bAfter.sessions.map((x) => x.bindingId)], [bBefore.status, bBefore.sessions.map((x) => x.bindingId)], label + ': B remains untouched after A closed')
    assert.equal((await standingOf(tb, b.id)).open, true, label + ': B standing open after A closed')
  })
})

// ================================================================= L00-TB-2: step closes never mark the whole task closing (EP/DT/ST)
l00Row('L00-TB-2', 'step closes', 'procedure step closes on own-Session tasks - step done, step skip and step redo with the step session\'s stop held, and the owner\'s Approve of a step review: no whole-task closing marker in the stored board, taskStanding stays open true while and after the step close, and the task stays in_progress', async (tb) => {
  /** One step action with its step session's stop held: while in flight and after, the task never becomes closing. */
  async function heldStep(label, spec, act, prepare) {
    const id = await taskWith(tb, label, spec)
    assert.equal(typeof (await tb.call('s04Bound', { taskId: id })), 'string', label + ': own Session')
    const staffed = await prepare(id)
    await tb.quiet()
    const inputFrom = (await tb.call('l00InputCalls')).length
    await tb.call('coreSessionOps', { sessionId: staffed.s, answers: { [STOP]: FAKE_CORE.opAnswer.hold } })
    const pending = act(id, staffed)
    try {
      assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), label + ': precondition: the step close\'s session_stop is in flight')
      assert.deepEqual([(await standingOf(tb, id)).open, (await standingOf(tb, id)).closing === true], [true, false], label + ': while the step close stops its session the whole task is still open and not closing')
      const stored = await storedOf(tb)
      assert.ok(noWholeClosing(stored, id), label + ': no whole-task closing marker while the step closes: ' + json(stored?.closing))
      assert.equal((await tb.task(id)).status, STATUS.inProgress, label + ': the task is still in_progress while the step closes')
    } finally {
      await tb.call('coreSessionOps', { sessionId: staffed.s, answers: {} })
      await tb.call('coreSessionOpsRelease')
    }
    const out = await pending
    assert.equal(out?.ok, true, label + ': the step action succeeds: ' + json(out))
    await tb.quiet()
    assert.equal((await tb.task(id)).status, STATUS.inProgress, label + ': the task stays in_progress after the step close')
    assert.deepEqual([(await standingOf(tb, id)).open, (await standingOf(tb, id)).closing === true], [true, false], label + ': taskStanding stays open and not closing after the step close')
    assert.ok(noWholeClosing(await storedOf(tb), id), label + ': no whole-task closing marker after the step close')
    assert.deepEqual(await tb.call('l00InputCalls', { from: inputFrom }), [], label + ': a step close calls neither withdrawInput nor restoreInput')
  }

  await heldStep('l00 step done', [['A'], ['B']],
    (id) => stepOk(tb, id, 'A', PROCEDURE.step.done),
    (id) => staff(tb, id, 'A'))
  await heldStep('l00 step skip', [['A'], ['B']],
    (id, staffed) => stepOk(tb, id, 'A', PROCEDURE.step.skip),
    (id) => staff(tb, id, 'A'))
  await heldStep('l00 step redo', [['A'], ['B'], ['C']],
    (id) => stepOk(tb, id, 'B', PROCEDURE.step.redo),
    async (id) => {
      await staff(tb, id, 'A')
      await stepOk(tb, id, 'A', PROCEDURE.step.skip)
      await staff(tb, id, 'B')
      await stepOk(tb, id, 'B', PROCEDURE.step.done)
      return staff(tb, id, 'C')
    })
  // The owner's Approve of a step review is the other step-close path; the task stays open.
  const reviewTaskId = await taskWith(tb, 'l00 step review', [[reviewStep('R')], ['B']])
  const { recordId } = await inReview(tb, reviewTaskId, 'R')
  await tb.quiet()
  const stepReviewFrom = (await tb.call('l00InputCalls')).length
  const r = await approve(tb, { taskId: reviewTaskId, expectedVersion: (await tb.task(reviewTaskId)).version, reviewId: recordId })
  assert.equal(r.status, ROUTE.status.ok, 'the step review is approved: ' + r.text)
  await tb.quiet()
  assert.equal((await tb.task(reviewTaskId)).status, STATUS.inProgress, 'the task stays in_progress after a step review approval')
  assert.deepEqual([(await standingOf(tb, reviewTaskId)).open, (await standingOf(tb, reviewTaskId)).closing === true], [true, false], 'taskStanding stays open and not closing after a step review approval')
  assert.ok(noWholeClosing(await storedOf(tb), reviewTaskId), 'no whole-task closing marker after a step review approval')
  assert.deepEqual(await tb.call('l00InputCalls', { from: stepReviewFrom }), [], 'a step review approval calls neither withdrawInput nor restoreInput')
})

// ================================================================= L00-TB-3: a refused close before stops leaves the task not closing (DT/ST)
l00Row('L00-TB-3', 'refused closes', 'a close refused before any stop - taskboard_update to done while core refuses withdrawTask task-not-owned, the owner\'s Drop with a stale version, taskboard_update awaiting_review -> done - leaves taskStanding open true, no whole-task closing marker in the stored board and no session op; after core recovers a retry of the refused whole close succeeds and marks the task not open', async (tb) => {
  // (a) C07 withdrawal refuses: the early closing state must be cleared.
  const t = await ownTask(tb, 'l00 refused withdraw')
  await tb.quiet()
  const before = await tb.task(t.id)
  await tb.call('c07Set', { answer: { kind: C.answer.refuse, code: C.coreCode.notOwned } })
  const bridgeFrom = await tb.call('coreBridgeCount')
  const inputFrom = (await tb.call('l00InputCalls')).length
  let out
  try { out = await tb.tool(TOOL.update, { id: t.id, status: STATUS.done }) } finally { await tb.call('c07Reset') }
  assert.deepEqual([out?.ok, out?.code], [false, C.unavailable], 'the close is refused board-unavailable: ' + json(out))
  await tb.quiet()
  assert.deepEqual([(await standingOf(tb, t.id)).open, (await standingOf(tb, t.id)).closing === true], [true, false], 'a refused close leaves the task not closing (taskStanding open true, closing false)')
  assert.ok(noWholeClosing(await storedOf(tb), t.id), 'a refused close leaves no whole-task closing marker')
  const afterRefusal = await tb.task(t.id)
  assert.deepEqual([afterRefusal.status, afterRefusal.version, afterRefusal.sessions.map((x) => x.bindingId)], [before.status, before.version, before.sessions.map((x) => x.bindingId)], 'nothing closed or unbound')
  assert.deepEqual(await sessionOps(tb, bridgeFrom), [], 'no session stopped or released by the refused close')
  const refusedInput = await tb.call('l00InputCalls', { from: inputFrom })
  const restoreTrue = refusedInput.filter((c) => c.op === 'restoreInput')
  assert.deepEqual(restoreTrue.map((c) => [c.op, c.taskId, c.argCount, c.restore]), [['restoreInput', t.id, 2, true]], 'a refused whole-task close calls restoreInput(taskId, true) once: ' + json(refusedInput))
  const withdrawCalls = refusedInput.filter((c) => c.op === 'withdrawInput')
  assert.ok(withdrawCalls.length <= 1, 'at most one withdrawInput call before the refusal: ' + json(refusedInput))
  if (withdrawCalls.length === 1) {
    assert.deepEqual([withdrawCalls[0].taskId, withdrawCalls[0].argCount], [t.id, 1], 'withdrawInput(taskId): ' + json(withdrawCalls[0]))
    assert.ok(refusedInput.indexOf(withdrawCalls[0]) < refusedInput.indexOf(restoreTrue[0]), 'withdrawInput precedes restoreInput(true): ' + json(refusedInput))
  }
  // Retry once core answers: the close marks closing before the stop and then closes.
  const retried = await tb.tool(TOOL.update, { id: t.id, status: STATUS.done })
  assert.equal(retried?.ok, true, 'the retry closes: ' + json(retried))
  assert.equal((await tb.task(t.id)).status, STATUS.done)
  assert.equal((await standingOf(tb, t.id)).open, false, 'the retried close ends closed and not open')

  // (b) the close's own check refuses: stale version Drop, disallowed status transition.
  const stale = await ownTask(tb, 'l00 stale drop')
  await tb.quiet()
  const staleBody = await bodyOf(tb, stale.id, { expectedVersion: (await tb.task(stale.id)).version + 1 })
  const staleFrom = (await tb.call('l00InputCalls')).length
  const staleRoute = await drop(tb, staleBody)
  refusedRoute(staleRoute, ROUTE.status.conflict, CODE.stale)
  await tb.quiet()
  assert.deepEqual([(await standingOf(tb, stale.id)).open, (await standingOf(tb, stale.id)).closing === true], [true, false], 'a stale Drop leaves the task not closing')
  assert.ok(noWholeClosing(await storedOf(tb), stale.id), 'a stale Drop leaves no whole-task closing marker')
  assert.deepEqual(await tb.call('l00InputCalls', { from: staleFrom }), [], 'an own-check refusal calls neither withdrawInput nor restoreInput')

  const review = await ownTask(tb, 'l00 disallowed close')
  await tb.ok(TOOL.update, statusChange(review.id, STATUS.awaitingReview))
  await tb.quiet()
  const disallowed = await tb.tool(TOOL.update, { id: review.id, status: STATUS.done })
  assert.deepEqual([disallowed?.ok, disallowed?.code], [false, CODE.notAllowed], json(disallowed))
  await tb.quiet()
  assert.deepEqual([(await standingOf(tb, review.id)).open, (await standingOf(tb, review.id)).closing === true], [true, false], 'a disallowed close leaves the task not closing')
  assert.ok(noWholeClosing(await storedOf(tb), review.id), 'a disallowed close leaves no whole-task closing marker')
})

// ================================================================= L00-TB-4: an overtaken whole-task close restores the suspended input
l00Row('L00-TB-4', 'overtaken close', 'a whole-task close overtaken before its detach commit (the task stays open in the same generation) calls withdrawInput before its stop and restoreInput(taskId, true) when it is overtaken, leaving taskStanding open true / closing false and no whole-task closing marker', async (tb) => {
  const t = await ownTask(tb, 'l00 overtaken close')
  await tb.ok(TOOL.update, statusChange(t.id, STATUS.awaitingReview))
  await tb.quiet()
  const body = await approveBodyOf(tb, t.id)
  const inputFrom = (await tb.call('l00InputCalls')).length
  await tb.call('coreSessionOps', { sessionId: t.s, answers: { [STOP]: FAKE_CORE.opAnswer.hold } })
  const pending = approve(tb, body)
  try {
    assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the close\'s session_stop is in flight')
    // Another write overtakes the close while its stop is held: the task's version changes but it stays open.
    const concurrent = await tb.tool(TOOL.update, { id: t.id, note: 'l00 overtaken note' })
    console.log('L00-TB-4 concurrent update: ' + json(concurrent))
  } finally {
    await tb.call('coreSessionOps', { sessionId: t.s, answers: {} })
    await tb.call('coreSessionOpsRelease')
  }
  const r = await pending
  console.log('L00-TB-4 approve answer: ' + json({ status: r.status, json: r.json }))
  await tb.quiet()
  const after = await tb.task(t.id)
  console.log('L00-TB-4 after: ' + json({ status: after.status, version: after.version, sessions: after.sessions.map((x) => x.bindingId), standing: await standingOf(tb, t.id) }))
  assert.equal(after.status, STATUS.awaitingReview, 'the overtaken task stays open (awaiting_review)')
  const standing = await standingOf(tb, t.id)
  assert.deepEqual([standing?.open, standing?.closing === true], [true, false], 'overtaken close leaves the task open and not closing: ' + json(standing))
  assert.ok(noWholeClosing(await storedOf(tb), t.id), 'no whole-task closing marker remains after an overtaken close')
  const calls = await tb.call('l00InputCalls', { from: inputFrom })
  assert.deepEqual(calls.map((c) => [c.op, c.restore ?? null]).filter(([op]) => op === 'restoreInput'), [['restoreInput', true]], 'an overtaken whole-task close calls restoreInput(taskId, true): ' + json(calls))
  const w = calls.find((c) => c.op === 'withdrawInput')
  assert.ok(w && w.taskId === t.id && w.argCount === 1, 'the overtaken whole-task close called withdrawInput(taskId): ' + json(calls))
  assert.ok(calls.indexOf(w) < calls.findIndex((c) => c.op === 'restoreInput'), 'withdrawInput precedes restoreInput(true): ' + json(calls))
})
