// Regressions of the hostile review of procedure §0 (2026-12-06, relayed by the lead; TBPS-R-*), written failing-first from
// the lead's expected behaviour. R1 (the destructive v3_2 upgrade) is in fresh-install, R10 (Accept / Approve wording)
// in view/review-wording-cases and acceptance-review-actions, R11 (core's collapsed waiting row) in fishball-ui's tests.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, BLOCKED_REASON, CODE, FAKE_CORE, FIXTURE, PARALLEL, PROCEDURE, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { inputs, refusedWith, row, sessionOf, setWorker } from './system/cases.mjs'
import { approve, bodyOf as ownerBodyOf, drop, openTask, reopen, reopenBodyOf } from './system/owner.mjs'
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
/** [label, the owner's decision on A's step review (answers the route's answer), whether a notice text carries it]. */
const DECISIONS = Object.freeze([
  ['Approve', (tb, id, reviewId, version) => approve(tb, { taskId: id, expectedVersion: version, reviewId }), (text) => APPROVED.test(text)],
  ['Send back', (tb, id, reviewId) => tb.post(SEND_BACK.route, { taskId: id, reviewId, feedback: R2_FEEDBACK }), (text) => text.includes(R2_FEEDBACK)],
])
row(world, 'TBPS-R-02', 'decision and sibling', 'P1-B with A (review) awaiting_review and B todo in a started task: the owner\'s ' + DECISIONS.map(([l]) => l).join(' / ') + ' of A → the very next notice naming the task (at once, or at the next settled stop) is one wake that carries the decision (Approve: "approved"; Send back: its feedback) AND B\'s own todo entry; the next settled stop wakes B again', async (tb) => {
  await inputs(DECISIONS, async (label, decide, carries) => {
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
    assert.equal(first.wake, true, 'the decision notice wakes Fishball for B: ' + json(first))
    assert.ok(carries(first.text), 'it carries the decision: ' + first.text)
    assertStepEntry(first, t, 'B')
    const later = await tb.noticeMark()
    await tb.ownerTurn()
    const [next] = await tb.wakesOf(id, later)
    assert.ok(next, 'B keeps waking at a later stop')
    assertStepEntry(next, await tb.task(id), 'B')
    await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  })
})

// ---------------------------------------------------------------- R3 (P2): Reopen of a never-attached procedure task
row(world, 'TBPS-R-03', 'reopen never attached', 'P2: a never-attached procedure task dropped and reopened by the owner: the Reopen instruction is delivered at once and repeated (a new key) after the next settled stop while the task stays todo, like a plain task\'s Reopen; its todo steps never wake on their own (the task\'s one entry, no step instruction)', async (tb) => {
  const id = await taskWith(tb, 'R3', [['A', 'B']])
  assert.equal((await drop(tb, await ownerBodyOf(tb, id))).status, ROUTE.status.ok, 'precondition: dropped')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const body = await reopenBodyOf(tb, id)
  assert.equal((await reopen(tb, body)).status, ROUTE.status.ok, 'reopened')
  assert.ok(await until(async () => (await tb.wakesOf(id, mark)).length > 0, WAIT.untilMs, WAIT.pollMs), 'the instruction is delivered')
  await tb.quiet()
  await tb.ownerTurn()
  const wakes = await tb.wakesOf(id, mark)
  assert.equal(wakes.length, 2, 'delivered, then repeated after the stop: ' + json(wakes.map((n) => n.text)))
  assert.notEqual(wakes[1].dedupeKey, wakes[0].dedupeKey, 'a new key')
  const t = await tb.task(id)
  assert.equal(t.status, STATUS.todo)
  for (const n of wakes) {
    assert.ok(n.text.includes(body.instruction), 'the owner\'s instruction: ' + n.text)
    // The wake prompt optimization: no fixed step instruction any more. The task's one entry is the reopen entry (it
    // carries the owner's instruction; its step lines are facts), so no todo step has an entry of its own.
    const entries = entriesOfTask(n, id)
    assert.ok(entries.length === 1 && entries[0].join('\n').includes(body.instruction), 'no step wakes on its own: ' + n.text)
  }
})

// ---------------------------------------------------------------- R4 (P2): attach retries use the bound step
row(world, 'TBPS-R-04', 'attach retries', 'P2: re-attaching a step\'s own session to it is a no-op (one binding, its workers never duplicated after done); after Send back of A (A todo, its session still attached) while B is blocked (the task blocked), re-attaching A\'s session to A starts A (in_progress)', async (tb) => {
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
  assert.deepEqual([stepsOf(back).A.status, stepsOf(back).B.status, back.status, Boolean(sessionOf(back, a.s))], [status.todo, status.blocked, STATUS.blocked, true], 'precondition: ' + json(back))
  const retried = await tb.tool(TOOL.attach, { taskId: other, sessionId: a.s, target: TARGET.a.targetId, stepId: stepIdOf(back, 'A') })
  assert.equal(retried?.ok, true, json(retried))
  assert.equal(stepsOf(await tb.task(other)).A.status, status.inProgress, 'the retry starts A')
})

// ---------------------------------------------------------------- R5 (P2): an atomic refusal
row(world, 'TBPS-R-05', 'procedure with watching', 'P2: taskboard_update {procedure, status watching, watch} on a never-attached todo task is PROCEDURE_INCOMPLETE and writes nothing (no procedure, no watch, todo, the same revision)', async (tb) => {
  const source = await tb.addOne(FIXTURE.title('R5 source'))
  const id = await tb.addOne(FIXTURE.title('R5'))
  await tb.call('fakeWatchOutput', { output: { title: 'fbtest R5 watch', kind: 'taskDone' } })
  const { hook } = await tb.ok(TOOL.writeWatchHook, { instruction: 'Create a reusable hook which fires after another task is done' })
  const revision = (await tb.read()).revision
  const out = await tb.tool(TOOL.update, { id, procedure: { name: FIXTURE.name('R5'), stages: [{ steps: [{ name: 'A', instruction: '', review: false }] }] }, status: STATUS.watching, watch: { hookId: hook.id, taskId: source } })
  refusedWith(out, PROCEDURE.code.incomplete)
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.procedure ?? null, t.watch ?? null, (await tb.read()).revision], [STATUS.todo, null, null, revision], json(t))
})

// ---------------------------------------------------------------- R6: a step block follows the task rule
/** Test data: the replacing block's question (the owner's TBPICK-FEEDBACK-ST "replace": one current question). */
const REPLACED = Object.freeze({ ...FEEDBACK.hook, question: Object.freeze({ ...FEEDBACK.hook.question, question: 'fbtest which source now?' }) })
const cardsAsking = async (tb, text) => (await questions(tb)).filter((c) => c.question?.question === text)
/** [label, make(tb): answers {id, block(), check(out)}] — each re-block as a task's blocked → blocked would go. */
const REBLOCK = Object.freeze([
  ['a todo step: STATUS_TRANSITION_NOT_ALLOWED, nothing written', async (tb) => {
    const id = await startedTask(tb, 'R6 todo', SPEC)
    const revision = (await tb.read()).revision
    return { id, block: () => blockStep(tb, id, 'A'), check: async (out) => { refusedWith(out, CODE.notAllowed); assert.equal((await tb.read()).revision, revision) } }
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
row(world, 'TBPS-R-09', 'heading counts tasks', 'one task with two due steps (A idle, B todo): the wake reads "' + PARALLEL.heading(1) + '" with two step entries', async (tb) => {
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