// Regressions of the hostile review of procedure §0 (2026-12-06, relayed by the lead; TBPS-R-*), written failing-first from
// the lead's expected behaviour. R1 (the destructive v3_2 upgrade) is in fresh-install, R10 (Accept / Approve wording)
// in view/review-wording-cases and review-cards (the waiting panel's review card, 2026-12-11), R11 (core's collapsed waiting row) in fishball-ui's tests.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, BLOCKED_REASON, FAKE_CORE, FIXTURE, PARALLEL, PROCEDURE, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WATCH_WAKE } from './system/constants.mjs'
import { inputs, refusedWith, row, sessionOf, setWorker } from './system/cases.mjs'
import { approve, bodyOf as ownerBodyOf, drop, ensureTaskSession, openTask, reopen, reopenBodyOf } from './system/owner.mjs'
import {
  assertHeading, assertStatuses, assertStepEntry, entriesOfTask, inReview, waitingRow, reviewStep, staff, startedTask, stepIdOf, stepOk,
  stepsOf, taskWith,
} from './system/procedures.mjs'
import { ask, stateIs } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-procedure-regressions')
const { status, step } = PROCEDURE
/** Test data: [Prep] → [A ‖ B] → [Z] with A a review step. */
const REVIEW_A = [['Prep'], [reviewStep('A'), 'B'], ['Z']]
const SPEC = [['Prep'], ['A', 'B'], ['Z']]
/** Test data: a userFeedback hook (its question goes to the owner's waiting panel) and the panel's question source. */
const FEEDBACK = Object.freeze({
  hook: Object.freeze({ kind: 'userFeedback', question: Object.freeze({ question: 'fbtest which source?', header: 'fbtest source', multi_select: false, options: [{ label: 'Archive' }, { label: 'Current' }] }) }),
  source: Object.freeze({ source: 'fishball-taskboard:feedback' }),
})
const questions = (tb) => tb.call('coreWaitingQuestions', FEEDBACK.source)
const blockStep = (tb, id, name, hook = AUTHORED.block.hook) => stepAct(tb, id, name, { block: { reason: AUTHORED.block.reason, hook } })
const stepAct = async (tb, id, name, extra) => tb.tool(TOOL.step, { taskId: id, stepId: stepIdOf(await tb.task(id), name), action: step.block, ...extra })

// ---------------------------------------------------------------- R2 (P1-B): a decision never masks a sibling step
/** Test data: Send back's feedback; the Approve notice's word (C §5 "Review approved", case aside). */
const R2_FEEDBACK = SEND_BACK.feedback('R2')
const APPROVED = /approved/i
/**
 * [label, the owner's decision on A's step review (answers the route's answer), whether a notice text carries it, whether
 * that notice wakes]. v4: a step Approve never wakes (its notice is information only); Send back's instruction wakes at once.
 */
const DECISIONS = Object.freeze([
  ['Approve', (tb, id, reviewId, version) => approve(tb, { taskId: id, expectedVersion: version, reviewId }), (text) => APPROVED.test(text), false],
  ['Send back', (tb, id, reviewId) => tb.post(SEND_BACK.route, { taskId: id, reviewId, feedback: R2_FEEDBACK }), (text) => text.includes(R2_FEEDBACK), true],
])
row(world, 'TBPS-R-02', 'decision and sibling', 'P1-B with A (review) awaiting_review and B unstaffed (v4: in_progress, no session) in a started task: the owner\'s ' + DECISIONS.map(([l]) => l).join(' / ') + ' of A → the very next notice naming the task (at once, or at the next settled stop) carries the decision (Approve: "approved", information only, v4: a step Approve never wakes; Send back: its feedback, one wake that also carries B\'s own entry); the next settled stop wakes B (its own entry)', async (tb) => {
  await inputs(DECISIONS, async (label, decide, carries, wakes) => {
    const id = await startedTask(tb, 'R2 ' + label, REVIEW_A)
    const { recordId } = await inReview(tb, id, 'A')
    await tb.quiet()
    const mark = await tb.noticeMark()
    const version = (await tb.task(id)).version
    const r = await decide(tb, id, recordId, version)
    assert.equal(r.status, ROUTE.status.ok, label + ': ' + r.text)
    const t = await tb.task(id)
    // Delivered at once (an owner instruction) or at the next settled stop (an information notice): either is "next".
    await tb.quiet()
    if ((await tb.noticesOf(id, mark)).length === 0) await tb.ownerTurn()
    const [first] = await tb.noticesOf(id, mark)
    assert.ok(first, 'a notice after the decision')
    assert.ok(carries(first.text), 'it carries the decision: ' + first.text)
    assert.equal(first.wake === true, wakes, 'the decision notice ' + (wakes ? 'wakes Fishball' : 'is information only') + ': ' + json(first))
    const input = await tb.boardInput()
    assert.ok(input.keys.includes(first.dedupeKey) && carries(input.text), 'the decision reached the manager')
    assertStepEntry(input, t, 'B')
    // (updated, FIX-WAKELOOP) that board turn admitted B's wake and changed nothing, an ineffective answer that backs B
    // off (docs/design/wake-loop-guard); Fishball handles the task (its note edited) so B's next wake is at the next stop.
    await tb.ok(TOOL.update, { id, note: 'fbtest handled ' + label })
    const later = await tb.noticeMark()
    await tb.ownerTurn()
    const [next] = await tb.wakesOf(id, later)
    assert.ok(next, 'B keeps waking at a later stop')
    assertStepEntry(next, await tb.task(id), 'B')
    await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  })
})

// ---------------------------------------------------------------- R3 (P2): Reopen of a never-attached procedure task
row(world, 'TBPS-R-03', 'reopen never attached', 'P2/L07: a never-attached procedure task with its own committed task Session dropped and reopened by the owner: the task and its open steps in_progress with no session; the Reopen instruction is addressed to that task Session on its own lane once (new generation), never waking main', async (tb) => {
  const id = await taskWith(tb, 'R3', [['A', 'B']])
  const own = await ensureTaskSession(tb, id)
  assert.equal((await drop(tb, await ownerBodyOf(tb, id))).status, ROUTE.status.ok, 'precondition: dropped')
  await tb.quiet()
  const [mark, queueFrom] = [await tb.noticeMark(), await tb.call('coreTaskQueueCount')]
  const body = await reopenBodyOf(tb, id)
  assert.equal((await reopen(tb, body)).status, ROUTE.status.ok, 'reopened')
  await tb.quiet()
  assert.deepEqual((await tb.wakesOf(id, mark)).map((n) => n.text), [], 'an own-Session task\'s reopen does not wake main')
  const calls = (await tb.call('coreTaskQueue', { from: queueFrom })).filter((c) => c.taskId === id)
  const instructionCalls = calls.filter((c) => c.events.some((e) => String(e.summary).includes(JSON.stringify(body.instruction))))
  assert.equal(instructionCalls.length, 1, 'one instruction fact: ' + json(calls))
  const event = instructionCalls[0].events.find((e) => String(e.summary).includes(JSON.stringify(body.instruction)))
  assert.equal(String(event.summary).split(JSON.stringify(body.instruction)).length - 1, 1, 'the owner\'s instruction quoted once: ' + event.summary)
  const record = (await tb.call('coreTaskLane', { taskId: id })).find((x) => x.key === event.key)
  assert.ok(record, 'the instruction is on the task lane: ' + json(event.key))
  assert.deepEqual(record.target, { kind: FAKE_CORE.wake.taskLane, sessionId: own }, 'addressed to the task\'s own Session')
  assert.equal(record.delivery.generation, 2, 'new generation delivery identity')
  const t = await tb.task(id)
  assertStatuses(t, { A: status.inProgress, B: status.inProgress })
  assert.deepEqual([t.status, t.sessions], [STATUS.inProgress, []])
})

// ---------------------------------------------------------------- R4 (P2): attach retries use the bound step
row(world, 'TBPS-R-04', 'attach retries', 'P2: re-attaching a step\'s own session to it is a no-op (one binding, its workers never duplicated after done); after Send back of A (v4: A in_progress, its session still attached) while B is blocked (the task blocked), re-attaching A\'s session to A is accepted, keeps one binding and A in_progress', async (tb) => {
  const id = await startedTask(tb, 'R4 retry', SPEC)
  const { s, bindingId } = await staff(tb, id, 'A')
  const again = await tb.tool(TOOL.attach, { taskId: id, sessionId: s, target: TARGET.a.targetId, stepId: stepIdOf(await tb.task(id), 'A') })
  assert.equal(again?.ok, true, 'a retry is accepted: ' + json(again))
  const t = await tb.task(id)
  assert.deepEqual([stepsOf(t).A.sessions, (t.sessions ?? []).filter((x) => x.sessionId === s).length], [[bindingId], 1], 'one binding: ' + json(t))
  await stepOk(tb, id, 'A', step.done)
  assert.deepEqual(stepsOf(await tb.task(id)).A.workers, [s], 'its workers once')
  const other = await startedTask(tb, 'R4 send back', REVIEW_A)
  await staff(tb, other, 'B')
  assert.equal((await blockStep(tb, other, 'B'))?.ok, true, 'precondition: B blocked')
  const a = await inReview(tb, other, 'A')
  assert.equal((await tb.post(SEND_BACK.route, { taskId: other, reviewId: a.recordId, feedback: SEND_BACK.feedback('R4') })).status, ROUTE.status.ok)
  const back = await tb.task(other)
  assert.deepEqual([stepsOf(back).A.status, stepsOf(back).B.status, back.status, Boolean(sessionOf(back, a.s))], [status.inProgress, status.blocked, STATUS.blocked, true], 'precondition: ' + json(back))
  const retried = await tb.tool(TOOL.attach, { taskId: other, sessionId: a.s, target: TARGET.a.targetId, stepId: stepIdOf(back, 'A') })
  assert.equal(retried?.ok, true, json(retried))
  const retriedTask = await tb.task(other)
  assert.deepEqual([stepsOf(retriedTask).A.status, (retriedTask.sessions ?? []).filter((x) => x.sessionId === a.s).length], [status.inProgress, 1], 'the retry keeps A in_progress with one binding')
})

// ---------------------------------------------------------------- R5 (P2): an atomic refusal
row(world, 'TBPS-R-05', 'procedure with watching', 'P2 (v4: watching is no work status and a watch payload on a work task is refused): taskboard_update {procedure, status watching, watch} on a never-attached in_progress work task is refused and writes nothing (no procedure, no watch, in_progress, the same revision)', async (tb) => {
  const source = await tb.addOne(FIXTURE.title('R5 source'))
  const id = await tb.addOne(FIXTURE.title('R5'))
  // TB2a: main has no write_watch_hook; any hook id suffices for the refused atomic update (the arm check runs first).
  const hookId = 'wh_fbtest_r5'
  const revision = (await tb.read()).revision
  const out = await tb.tool(TOOL.update, { id, procedure: { name: FIXTURE.name('R5'), stages: [{ steps: [{ name: 'A', instruction: '', review: false }] }] }, status: STATUS.watching, watch: { hookId, taskId: source } })
  assert.equal(out?.ok, false, 'refused: ' + json(out))
  const t = await tb.task(id)
  assert.deepEqual([t.kind, t.status, t.procedure ?? null, t.watch ?? null, (await tb.read()).revision], ['work', STATUS.inProgress, null, null, revision], json(t))
})

// ---------------------------------------------------------------- R6: a step block follows the task rule
/** Test data: the replacing block's question (the owner's TBPICK-FEEDBACK-ST "replace": one current question). */
const REPLACED = Object.freeze({ ...FEEDBACK.hook, question: Object.freeze({ ...FEEDBACK.hook.question, question: 'fbtest which source now?' }) })
const cardsAsking = async (tb, text) => (await questions(tb)).filter((c) => c.question?.question === text)
/** [label, make(tb): answers {id, block(), check(out)}] — each re-block as a task's blocked → blocked would go. */
const REBLOCK = Object.freeze([
  ['a pending step (a later stage): STEP_NOT_OPEN, nothing written', async (tb) => {
    const id = await startedTask(tb, 'R6 pending', SPEC)
    const revision = (await tb.read()).revision
    return { id, block: () => blockStep(tb, id, 'Z'), check: async (out) => { refusedWith(out, PROCEDURE.code.stepNotOpen); assert.equal((await tb.read()).revision, revision) } }
  }],
  ['(v4) an unstaffed step (in_progress, no session): accepted, the step and the task blocked (in_progress → blocked)', async (tb) => {
    const id = await startedTask(tb, 'R6 unstaffed', SPEC)
    return { id, block: () => blockStep(tb, id, 'A'), check: async (out) => {
      assert.equal(out?.ok, true, json(out))
      const t = await tb.task(id)
      assert.deepEqual([stepsOf(t).A.status, stepsOf(t).A.block?.reason, t.status], [status.blocked, AUTHORED.block.reason, STATUS.blocked], json(t.procedure))
    } }
  }],
  ['a step blocked on a pending question: accepted, the new block\'s question replaces the old card', async (tb) => {
    const id = await startedTask(tb, 'R6 feedback', SPEC)
    await staff(tb, id, 'A')
    assert.equal((await blockStep(tb, id, 'A', FEEDBACK.hook))?.ok, true, 'precondition: A blocked on a question')
    assert.ok(await until(async () => (await cardsAsking(tb, FEEDBACK.hook.question.question)).length === 1, WAIT.untilMs, WAIT.pollMs), 'precondition: its question card')
    const [old] = await cardsAsking(tb, FEEDBACK.hook.question.question)
    return { id, block: () => blockStep(tb, id, 'A', REPLACED), check: async (out) => {
      assert.equal(out?.ok, true, json(out))
      assert.ok(await until(async () => (await cardsAsking(tb, REPLACED.question.question)).length === 1 && (await cardsAsking(tb, FEEDBACK.hook.question.question)).length === 0, WAIT.untilMs, WAIT.pollMs), 'one current question, the new one: ' + json(await questions(tb)))
      assert.ok(!(await questions(tb)).some((c) => c.cardId === old.cardId), 'the old card is gone')
      assertStatuses(await tb.task(id), { A: status.blocked })
    } }
  }],
  ['a step whose session waits on the owner: accepted, still blocked waiting_for_owner with the new block', async (tb) => {
    const id = await startedTask(tb, 'R6 waiting', SPEC)
    const { s } = await staff(tb, id, 'A')
    await ask(tb, s)
    await tb.taskWhen(id, stateIs(s, SESSION_STATE.waiting), 'precondition: A\'s session waits')
    return { id, block: () => blockStep(tb, id, 'A'), check: async (out) => {
      assert.equal(out?.ok, true, json(out))
      const t = await tb.task(id)
      const a = stepsOf(t).A
      assert.deepEqual([a.status, a.blockedReason, a.block?.reason, t.status], [status.blocked, BLOCKED_REASON.waitingForOwner, AUTHORED.block.reason, STATUS.blocked], 'the wait is not lost: ' + json(t.procedure))
    } }
  }],
])
row(world, 'TBPS-R-06', 're-block a step', 'taskboard_step block follows the task rule: ' + REBLOCK.map(([l]) => l).join('; '), async (tb) => {
  await inputs(REBLOCK, async (label, make) => {
    const { id, block, check } = await make(tb)
    await check(await block())
    await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  })
})

// ---------------------------------------------------------------- R7 (P2): a failed inventory read is unknown
row(world, 'TBPS-R-07', 'failed inventory read', 'P2: while sessions_list of the connected target ' + Object.values(FAKE_CORE.listFail).join(' / ') + 's, an attached idle session reads unknown (not idle): its in_progress task keeps the binding and does not wake at a stop; a later successful read restores idle', async (tb) => {
  await inputs(Object.values(FAKE_CORE.listFail).map((mode) => [mode]), async (mode) => {
    const id = await openTask(tb, 'R7 ' + mode, STATUS.inProgress)
    const [{ sessionId, bindingId }] = (await tb.task(id)).sessions
    await tb.call('coreListFail', { value: mode })
    try {
      await setWorker(tb, sessionId, { running: false })
      await tb.taskWhen(id, stateIs(sessionId, SESSION_STATE.unknown), 'the failed read makes the session unknown')
      await tb.quiet()
      const mark = await tb.noticeMark()
      await tb.ownerTurn()
      assert.deepEqual(await tb.wakesOf(id, mark), [], 'an unknown session never wakes')
      assert.equal(sessionOf(await tb.task(id), sessionId)?.bindingId, bindingId, 'the binding is kept')
    } finally { await tb.call('coreListFail', { value: false }) }
    await setWorker(tb, sessionId, { running: false })
    await tb.taskWhen(id, stateIs(sessionId, SESSION_STATE.idle), 'a successful read restores idle')
    await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  })
})

// ---------------------------------------------------------------- R8: sidebar notices per owner-facing unit
/** The sidebar notices' lines since `from` (a notice may carry a heading line before its status lines). */
const sidebarSince = async (tb, from) => (await tb.call('coreBridgeCalls', { from })).filter(({ op }) => op === PARALLEL.sidebar.op).flatMap((c) => String(c.args?.message ?? '').split('\n'))
/** The sidebar lines since `from` naming `title`, once the host has settled. */
async function sidebarOf(tb, from, title) {
  await until(async () => (await sidebarSince(tb, from)).some((m) => m.includes(title)), WAIT.untilMs, WAIT.pollMs)
  await tb.quiet()
  return (await sidebarSince(tb, from)).filter((m) => m.includes(title))
}
row(world, 'TBPS-R-08', 'sidebar per step', 'a step entering blocked sends exactly one sidebar line "<Status>: <title> · <step>": A blocks (the task in_progress → blocked: no separate task line), then B blocks with the task already blocked; a review step entering awaiting_review sends none (the task rule: while the waiting panel shows reviews its row is the notice)', async (tb) => {
  const id = await startedTask(tb, 'R8 block', SPEC)
  await staff(tb, id, 'A')
  await staff(tb, id, 'B')
  const { title } = await tb.task(id)
  const { label, line } = PARALLEL.sidebar
  await inputs([['A', STATUS.inProgress], ['B', STATUS.blocked]].map(([name, before]) => [name + ' blocks (task ' + before + ')', name]), async (what, name) => {
    await tb.quiet()
    const from = await tb.call('coreBridgeCount')
    assert.equal((await blockStep(tb, id, name))?.ok, true)
    assert.deepEqual(await sidebarOf(tb, from, title), [line(label.blocked, title, name)])
  })
  const reviewed = await startedTask(tb, 'R8 review', REVIEW_A)
  await staff(tb, reviewed, 'B')
  const t = await tb.task(reviewed)
  await tb.quiet()
  const from = await tb.call('coreBridgeCount')
  await inReview(tb, reviewed, 'A')
  assert.ok(await until(async () => Boolean(await waitingRow(tb, reviewed)), WAIT.untilMs, WAIT.pollMs), 'precondition: the review is in the waiting panel')
  await tb.quiet()
  assert.deepEqual((await sidebarSince(tb, from)).filter((l) => l.includes(t.title)), [], 'no sidebar line for a step awaiting review')
})

// ---------------------------------------------------------------- R9: the heading counts tasks
row(world, 'TBPS-R-09', 'heading counts tasks', 'one task with two due steps (A idle, B unstaffed): the wake reads "' + PARALLEL.heading + '" with two step entries', async (tb) => {
  const id = await startedTask(tb, 'R9', SPEC)
  const { s } = await staff(tb, id, 'A')
  await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'A idle')
  const t = await tb.task(id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const [notice] = await tb.wakesOf(id, mark)
  assert.ok(notice, 'a wake')
  assertHeading(notice, 1)
  assert.equal(entriesOfTask(notice, id).length, 2, notice.text)
  assertStepEntry(notice, t, 'A', [s])
  assertStepEntry(notice, t, 'B')
})