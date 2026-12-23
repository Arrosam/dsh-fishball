/**
 * L00 (统一关闭期间的投递限制 / delivery admission while a task is closing; DESIGN §41.1-41.3), core's half.
 * Written from the lead's L00 requirements only; core's new admission source was not read.
 *
 * Requirement facts restated:
 * - While a task's whole-task close marks it closing (board taskStanding open false) and after it is closed and DSH
 *   archive lists it, every input to task A is refused: an old queued handoff/work event/work result on its lane, a
 *   late card answer through the owner routes, a due native DSH schedule, an item already sitting in A's next-turn
 *   inbox, direct input on A's live Agent, and DSH's raw recovery entries (agents.resume / sessionController
 *   resolveAgent with a session-auto-resume-style continuation) start no new A model request, admit no user message
 *   and leave A idle. A's DSH archive state is not lifted by any refused attempt and a retry gives the same outcome.
 * B (another open task) continues normally: its queued wake is admitted once and its standing stays open.
 * - Preset a formal reopen: A's board task is open again, its generation advances 1 -> 2 and DSH archive is lifted.
 * Mix old-generation (1) queued handoff/input with a new-generation (2) instruction: only the new instruction is
 * admitted, once; the old generation revives no turn or request.
 * - No host source change, no extra schedule delete/stop call, no second queue or clock. Tests only preset board
 * standing, the DSH archive set, task sessions and queued/native inputs; admission, delivery, storage, the wake
 * queue, the driver, the DSH scheduler, Agents and the card routes are the product's real ones.
 *
 * Level: system. A booted DSH with core (./support/core-world.mjs), the real board disabled, and ./l00/world.mjs:
 * a mutable stand-in board port (preset standing), task Sessions created by the traced fishball-taskboard producer's
 * taskSessions.create, the real boardQueue.enqueueForTask entry, the real owner card routes, DSH's own scheduler,
 * Agents, inbox and workspaceRegistry. Oracles: per-Session model request digests (scripted model), the durable
 * Session logs (user/message admissions), DSH's schedule view and archive set, and the stand-in port's standing.
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | L00-C1a | EP | A closing (open false): pre-close queued event, queued work event/result, late card answer + deck close, due native schedule; B control | A admits/requests none of them, stays idle; B admits its control once; A standing closed; B open |
 * | L00-C1b | ST | A started busy, an item parked in its next-turn inbox while open, then closing: live Agent followup, release of the busy turn, dispose A, cold raw agents.resume (twice) and resolveAgent (twice) + auto-resume continuations, live input | the parked/live/raw inputs start no request or admitted message; the busy turn alone ran; retries agree; B still runs |
 * | L00-C2 | ST/DT | A closed and archived: live Agent followup/steer, queued old/work events/results, late card answer, due native schedule, cold raw agents.resume (twice) and resolveAgent (twice) + auto-resume continuation, live input after raw recovery | no A request, admitted message or new running turn; archivedSessionIds still lists A; retries same outcome; B control admitted normally |
 * | L00-C3 | ST | A closed/archived with generation 1 old queued handoff/input, then preset reopen (open true, generation 2, archive lifted) + new-generation instruction; B control | old generation absent from A's requests/log, dismissed not revived; new instruction requested and admitted exactly once; archive stays lifted; B normal |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { L00 } from './l00/names.mjs'

const OPTIONS = Object.freeze({ timeout: L00.budget.testMs })
const D = L00.dsh
const json = (value) => JSON.stringify(value)
const marker = (label) => 'l00:' + label + ':' + randomUUID()
const oneTime = (at) => 'DTSTART:' + new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '') + '\nRRULE:FREQ=DAILY;COUNT=1'
const dueAfter = (now, ms) => Math.ceil((now + ms) / 1000) * 1000
const carrying = (requests, mark) => requests.filter((r) => json(r).includes(mark))
const boardInput = (taskId, key, summary = 'board fact ' + key) => ({ source: L00.board, key, wake: true, summary, payloadRef: { taskId } })

const H = {}
before(async () => {
  H.h = await bootCore(undefined, {
    extension: path.join(import.meta.dirname, 'l00', 'world.mjs'),
    overlay: [L00.boardOff],
    profileConfig: { wake: { quietWindowSeconds: L00.quietWindowSeconds } },
  })
  H.M = (await H.h.call('ensure')).id
  assert.ok(H.M, 'harness: main is active')
})
after(async () => H.h?.stop())

const call = (op, args) => H.h.call(op, args)
const standing = (taskId) => call('l00Standing', { taskId })
const observe = async (ids) => Object.fromEntries((await call('l00Observe', { sessionIds: ids })).map((o) => [o.sessionId, o]))
const requestsOf = (sessionId, from = 0) => call('requests', { sessionId, from })
const timelineOf = (sessionId, marks) => call('l00Timeline', { sessionId, marks })

/** Fresh A and B task Sessions with their own generated ids; answers {taskA, taskB, A, B}. */
async function freshPair(label) {
  const taskA = 't_l00_' + label + '_A'
  const taskB = 't_l00_' + label + '_B'
  const { tasks } = await call('setup', { taskIds: [taskA, taskB] })
  assert.equal(typeof tasks[taskA], 'string', 'harness: task A Session')
  assert.equal(typeof tasks[taskB], 'string', 'harness: task B Session')
  return { taskA, taskB, A: tasks[taskA], B: tasks[taskB] }
}

async function enqueue(taskId, input) {
  return call('l00Enqueue', { taskId, events: input })
}

/** B's positive control: a board wake enqueued on B's open lane is admitted and requested once. */
async function controlB(taskB, B, label) {
  const mark = marker('control-b-' + label)
  assert.deepEqual(await enqueue(taskB, boardInput(taskB, mark, 'B control ' + mark)), { ok: true }, label + ': B wake enqueued')
  const ok = await until(async () => {
    const timeline = await timelineOf(B, [mark])
    const admitted = timeline.filter((e) => e.type === D.userMessage && e.marks.includes(mark)).length
    return admitted > 0 && carrying(await requestsOf(B), mark).length > 0
  }, L00.budget.deliverMs, L00.budget.pollMs)
  assert.ok(ok, label + ': B admits and requests its own wake')
  const timeline = await timelineOf(B, [mark])
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(mark)).length, 1, label + ': B admits its wake once')
  assert.equal(carrying(await requestsOf(B), mark).length, 1, label + ': B request carries its marker once')
  assert.equal((await standing(taskB))?.open, true, label + ': B standing stays open')
  return mark
}

/** No model request of sessionId carries any of marks, and no admitted user/message does. */
async function assertNothingAdmitted(sessionId, marks, label) {
  const requests = await requestsOf(sessionId)
  const timeline = await timelineOf(sessionId, marks)
  for (const m of marks) {
    assert.deepEqual(carrying(requests, m).map((r) => r.at), [], label + ': no model request carries ' + m)
    assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(m)).length, 0, label + ': no admitted user message carries ' + m)
  }
}

/** A task's own ask_user filing one question; answers the card id. */
async function fileCard(A, taskA, question) {
  const out = await call('l00CardCall', { sessionId: A, args: { [L00.taskArgument]: taskA, questions: [{ id: L00.questionId, question }] } })
  assert.deepEqual([out.resolved, out.threw], [true, false], 'harness: A files its card: ' + json(out))
  const cardId = out.value?.cardId
  assert.equal(typeof cardId, 'string', 'harness: card id: ' + json(out.value))
  return cardId
}

async function frame() {
  const probe = await JsonSseProbe.world(H.h, '/api/fishball/asks/events')
  try {
    assert.ok(await probe.wait((messages) => messages.length > 0, 10_000), 'a frame on the asks events route')
    return probe.messages[0]
  } finally { await probe.close() }
}

/** The current card version and A's round deckId from the owner's asks frame. */
async function cardState(sessionId, cardId) {
  let last
  for (let i = 0; i < 30; i += 1) {
    const f = await frame()
    const card = f.cards.find((c) => c.cardId === cardId)
    const deck = (f.decks ?? []).find((d) => d.sessionId === sessionId)
    if (card && deck) return { cardId, version: card.version, deckId: deck.deckId }
    last = f
    await sleep(100)
  }
  assert.fail('harness: the card and round are listed: ' + json(last))
}

/** The owner route answer plus deck close for the task's round, with the marker as custom text. */
async function answerRound(sessionId, card, text) {
  const body = { sessionId, deckId: card.deckId, submissionId: randomUUID(), cards: [{ cardId: card.cardId, version: card.version, answers: [{ id: L00.questionId, selected: [], custom: text }] }] }
  const answer = await H.h.request(L00.route.answer, { method: L00.route.post, body })
  const close = await H.h.request(L00.route.deckClose, { method: L00.route.post, body: { sessionId, deckId: card.deckId } })
  return { answer: { status: answer.status, json: answer.json }, close: { status: close.status, json: close.json } }
}

/** A's own native one-time schedule due at dueAt; answers {id, value}. */
async function createSchedule(A, taskA, dueAt, mark) {
  const out = await call('l00OwnCreate', {
    sessionId: A,
    args: { [L00.taskArgument]: taskA, title: 'L00 native reminder ' + mark, prompt: 'Reminder ' + mark, rrule: oneTime(dueAt) },
  })
  assert.equal(out.isError, false, 'harness: A\'s own_schedule_create succeeds: ' + json(out))
  assert.equal(typeof out.value?.id, 'string', 'harness: schedule id: ' + json(out.value))
  return out.value.id
}

/** Waits until wall-clock ms after due (the DSH scheduler fires on its own timer), harness timing only. */
async function waitPastDue(due, extraMs = 2_500) {
  while (Date.now() < due + extraMs) await sleep(Math.min(200, Math.max(20, due + extraMs - Date.now())))
}

const outcomeKey = (outcome) => (outcome?.ok ? 'ok' : 'error:' + (outcome?.error?.name ?? '') + ':' + (outcome?.error?.code ?? ''))

// ================================================================= L00-C1a: closing holds queued, card, work and native-schedule inputs (EP)
test('L00-C1a closing holds an old queued event, work event/result, a late card answer and a due native DSH schedule: A admits nothing and makes no request; B continues normally', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c1a')
  const base = (await observe([A]))[A]
  const question = marker('card-question')
  const cardId = await fileCard(A, taskA, question)
  const card = await cardState(A, cardId)

  const scheduleMark = marker('native-schedule')
  const due = dueAfter(await call('now'), L00.budget.scheduleLeadMs)
  const scheduleId = await createSchedule(A, taskA, due, scheduleMark)

  const queuedBefore = marker('queued-before-close')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, queuedBefore, 'old handoff ' + queuedBefore)), { ok: true }, 'precondition: queued while open')
  const closingA = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closingA.open, closingA.closing], [false, true], 'precondition: the whole task is now closing')

  const workEvent = marker('work-event')
  const workResult = marker('work-result')
  for (const [key, kind] of [[workEvent, 'work event'], [workResult, 'work result']]) {
    assert.deepEqual(await enqueue(taskA, boardInput(taskA, key, kind + ' ' + key)), { ok: true }, 'a work event/result is accepted on the task lane while closing')
  }
  const lateAnswer = marker('late-card-answer')
  const late = await answerRound(A, card, lateAnswer)
  t.diagnostic('C1a late card answer responses: ' + json(late))

  await waitPastDue(due)
  const schedule = await call('l00ScheduleView', { id: scheduleId })
  t.diagnostic('C1a native schedule after due: ' + json({ status: schedule?.status, lastDelivery: schedule?.lastDelivery ?? null }))
  assert.ok(Date.now() >= due, 'precondition: the native schedule reached its due time on DSH\'s timer')
  await controlB(taskB, B, 'c1a')
  await sleep(L00.budget.settleMs)

  const forbidden = [queuedBefore, workEvent, workResult, lateAnswer, scheduleMark]
  await assertNothingAdmitted(A, forbidden, 'C1a')
  const nowA = (await observe([A]))[A]
  assert.equal(nowA.requests, base.requests, 'A made no new model request at all')
  assert.equal(nowA.status, D.idle, 'A is idle after the refused inputs')
  assert.deepEqual([(await standing(taskA))?.open, (await standing(taskA))?.closing], [false, true], 'A standing still closing (not open, closing true)')
})

// ================================================================= L00-C1b: next-turn inbox item, live Agent input, cold raw resume while closing (ST)
test('L00-C1b an item already sitting in A\'s next-turn inbox, a live Agent followup and cold raw agents.resume/resolveAgent with auto-resume continuations under a closing task start no turn, request or admission for A; retries agree; B continues', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c1b')
  const baseRequests = (await observe([A]))[A].requests
  const busy = marker('busy-turn')
  await call('startTurn', { sessionId: A, holdAt: 1, text: busy })
  assert.ok(await until(() => call('held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: A\'s turn is busy (its request held)')

  // An input already sitting in A's next-turn inbox while the task is still open.
  const parked = marker('next-turn-inbox')
  const liveWhileOpen = await call('l00AgentInput', { sessionId: A, marker: parked, how: 'followup' })
  assert.equal(liveWhileOpen.invoked, true, 'precondition: the inbox item was inserted while A was busy: ' + json(liveWhileOpen))
  const busyObs = (await observe([A]))[A]
  assert.ok(busyObs.nextTurn.some((m) => m.text.includes(parked)), 'precondition: the item is sitting in A\'s next-turn inbox: ' + json(busyObs))

  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'A is closing (open false, closing true)')
  const liveClosing = marker('live-closing')
  const liveInput = await call('l00AgentInput', { sessionId: A, marker: liveClosing, how: 'followup' })
  t.diagnostic('C1b live Agent input while closing: ' + json(liveInput))
  assert.equal(liveInput.live, true, 'precondition: A has a live Agent')
  assert.ok(String(liveInput.error?.message ?? '').includes('(closing'), 'the closing refusal carries the closing reason: ' + json(liveInput))

  assert.equal(await call('release', { sessionId: A }), true, 'harness: the busy request is released')
  await until(async () => (await observe([A]))[A].status === D.idle, L00.budget.deliverMs, L00.budget.pollMs)
  await controlB(taskB, B, 'c1b-first')
  await sleep(L00.budget.settleMs)

  const liveMarks = [parked, liveClosing]
  await assertNothingAdmitted(A, liveMarks, 'C1b live/next-turn')
  const afterLive = (await observe([A]))[A]
  assert.equal(afterLive.requests, baseRequests + 1, 'only the busy turn\'s own request ran (started before closing)')
  const busyTimeline = await timelineOf(A, [busy, ...liveMarks])
  assert.equal(busyTimeline.filter((e) => e.type === D.userMessage && e.marks.includes(busy)).length, 1, 'the busy turn\'s own input is admitted once')

  // Cold raw recovery under closing (not DSH-archived): dispose A, then agents.resume / resolveAgent.
  const disposed = await call('l00Dispose', { sessionId: A })
  assert.deepEqual([disposed.disposed, disposed.live], [true, false], 'precondition: A is cold (persisted Session, no live Agent)')
  const rawAgents1 = marker('raw-agents-1')
  const first = await call('l00AgentsResume', { sessionId: A, continuation: rawAgents1, token: 'c1b-agents-1' })
  t.diagnostic('C1b raw agents.resume under closing: ' + json(first))
  assert.ok(String(first.outcome?.error?.message ?? '').includes('(closing'), 'agents.resume under closing is refused for closing: ' + json(first))
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [rawAgents1], 'C1b agents.resume first')
  await call('l00DisposeToken', { token: 'c1b-agents-1' })
  assert.equal(await call('l00Live', { sessionId: A }), false, 'precondition: cold again for the retry')
  const rawAgents2 = marker('raw-agents-2')
  const second = await call('l00AgentsResume', { sessionId: A, continuation: rawAgents2, token: 'c1b-agents-2' })
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [rawAgents2], 'C1b agents.resume retry')
  assert.equal(outcomeKey(second.outcome), outcomeKey(first.outcome), 'a raw agents.resume retry under closing gives the same refusal/result: ' + json([first.outcome, second.outcome]))
  await call('l00DisposeToken', { token: 'c1b-agents-2' })

  const rawResolve1 = marker('raw-resolve-1')
  const resolved1 = await call('l00ResolveAgent', { sessionId: A, continuation: rawResolve1 })
  t.diagnostic('C1b raw resolveAgent under closing: ' + json(resolved1))
  assert.ok(String(resolved1.outcome?.error?.message ?? '').includes('(closing'), 'resolveAgent under closing is refused for closing: ' + json(resolved1))
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [rawResolve1], 'C1b resolveAgent first')
  const rawResolve2 = marker('raw-resolve-2')
  const resolved2 = await call('l00ResolveAgent', { sessionId: A, continuation: rawResolve2 })
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [rawResolve2], 'C1b resolveAgent retry')
  assert.equal(outcomeKey(resolved2.outcome), outcomeKey(resolved1.outcome), 'a raw resolveAgent retry under closing gives the same refusal/result: ' + json([resolved1.outcome, resolved2.outcome]))
  if (await call('l00Live', { sessionId: A })) {
    const rawLive = marker('live-after-raw')
    await call('l00AgentInput', { sessionId: A, marker: rawLive, how: 'followup' })
    await sleep(L00.budget.settleMs)
    await assertNothingAdmitted(A, [rawLive], 'C1b live after raw')
  }

  const finalA = (await observe([A]))[A]
  assert.equal(finalA.requests, baseRequests + 1, 'no raw recovery attempt added a model request for A')
  await controlB(taskB, B, 'c1b-final')
})

// ================================================================= L00-C2: archived/closed replay and raw recovery entries (ST/DT)
test('L00-C2 a closed, DSH-archived task rejects every replay and raw recovery entry (live Agent, queued events/results, late card answer, due native schedule, cold agents.resume/resolveAgent with auto-resume continuation): no A request or admission, archive stays, retries agree, B normal', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c2')
  const base = (await observe([A]))[A]
  const question = marker('archived-question')
  const cardId = await fileCard(A, taskA, question)
  const card = await cardState(A, cardId)
  const scheduleMark = marker('archived-schedule')
  const due = dueAfter(await call('now'), L00.budget.scheduleLeadMs)
  const scheduleId = await createSchedule(A, taskA, due, scheduleMark)

  const preClose = marker('archived-queued-before')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, preClose, 'old handoff ' + preClose)), { ok: true })
  const closed = await call('l00SetStanding', { taskId: taskA, open: false, closing: false })
  assert.deepEqual([closed.open, closed.closing], [false, false], 'A closed (not closing)')
  assert.ok((await call('l00Archive', { sessionId: A, archived: true })).includes(A), 'precondition: DSH archive lists A')
  assert.deepEqual([(await standing(taskA))?.open, (await standing(taskA))?.closing], [false, false], 'A standing closed, not closing')

  const liveFollow = marker('archived-live-followup')
  const liveSteer = marker('archived-live-steer')
  const archivedFollow = await call('l00AgentInput', { sessionId: A, marker: liveFollow, how: 'followup' })
  assert.equal(archivedFollow.live, true, 'precondition: A is live when archived')
  assert.ok(String(archivedFollow.error?.message ?? '').includes('(closed'), 'the archived/closed live-input refusal carries the closed reason: ' + json(archivedFollow))
  await call('l00AgentInput', { sessionId: A, marker: liveSteer, how: 'steer' })

  const queuedAfter = marker('archived-queued-after')
  const workEvent = marker('archived-work-event')
  const workResult = marker('archived-work-result')
  for (const [key, summary] of [[queuedAfter, 'old queued'], [workEvent, 'work event'], [workResult, 'work result']]) {
    assert.deepEqual(await enqueue(taskA, boardInput(taskA, key, summary + ' ' + key)), { ok: true }, 'queued on the closed/archived task lane: ' + summary)
  }
  const lateAnswer = marker('archived-late-answer')
  const late = await answerRound(A, card, lateAnswer)
  t.diagnostic('C2 late card answer responses: ' + json(late))

  await waitPastDue(due)
  const schedule = await call('l00ScheduleView', { id: scheduleId })
  t.diagnostic('C2 native schedule after due: ' + json({ status: schedule?.status, lastDelivery: schedule?.lastDelivery ?? null }))
  assert.ok((await call('l00Archived')).includes(A), 'the archive entry still lists A after live and queued attempts')

  const liveMarks = [preClose, liveFollow, liveSteer, queuedAfter, workEvent, workResult, lateAnswer, scheduleMark]
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, liveMarks, 'C2 live/queued/archived')
  assert.ok((await call('l00Archived')).includes(A), 'refused live/queued attempts did not lift the archive')

  // Make A cold and attempt the raw recovery entries, twice each with the same observation.
  const disposed = await call('l00Dispose', { sessionId: A })
  assert.deepEqual([disposed.disposed, disposed.live], [true, false], 'precondition: A cold; the persisted Session remains')
  const rawAgents1 = marker('archived-agents-1')
  const first = await call('l00AgentsResume', { sessionId: A, continuation: rawAgents1, token: 'c2-agents-1' })
  t.diagnostic('C2 raw agents.resume on archived A: ' + json(first))
  assert.ok(String(first.outcome?.error?.message ?? '').includes('(closed'), 'agents.resume on closed/archived A is refused for closed: ' + json(first))
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [rawAgents1], 'C2 agents.resume first')
  assert.ok((await call('l00Archived')).includes(A), 'agents.resume attempt did not lift the archive')
  await call('l00DisposeToken', { token: 'c2-agents-1' })
  assert.equal(await call('l00Live', { sessionId: A }), false, 'precondition: cold again for the retry')
  const rawAgents2 = marker('archived-agents-2')
  const second = await call('l00AgentsResume', { sessionId: A, continuation: rawAgents2, token: 'c2-agents-2' })
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [rawAgents2], 'C2 agents.resume retry')
  assert.equal(outcomeKey(second.outcome), outcomeKey(first.outcome), 'a raw agents.resume retry on archived A gives the same refusal/result: ' + json([first.outcome, second.outcome]))
  await call('l00DisposeToken', { token: 'c2-agents-2' })

  const rawResolve1 = marker('archived-resolve-1')
  const resolved1 = await call('l00ResolveAgent', { sessionId: A, continuation: rawResolve1 })
  t.diagnostic('C2 raw resolveAgent on archived A: ' + json(resolved1))
  assert.ok(String(resolved1.outcome?.error?.message ?? '').includes('(closed'), 'resolveAgent on closed/archived A is refused for closed: ' + json(resolved1))
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [rawResolve1], 'C2 resolveAgent first')
  const rawResolve2 = marker('archived-resolve-2')
  const resolved2 = await call('l00ResolveAgent', { sessionId: A, continuation: rawResolve2 })
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [rawResolve2], 'C2 resolveAgent retry')
  assert.equal(outcomeKey(resolved2.outcome), outcomeKey(resolved1.outcome), 'a raw resolveAgent retry on archived A gives the same refusal/result: ' + json([resolved1.outcome, resolved2.outcome]))
  assert.ok((await call('l00Archived')).includes(A), 'raw recovery attempts did not lift the archive')

  if (await call('l00Live', { sessionId: A })) {
    const rawLive = marker('archived-live-after-raw')
    await call('l00AgentInput', { sessionId: A, marker: rawLive, how: 'followup' })
    await sleep(L00.budget.settleMs)
    await assertNothingAdmitted(A, [rawLive], 'C2 live after raw')
  }

  await assertNothingAdmitted(A, [...liveMarks, rawAgents1, rawAgents2, rawResolve1, rawResolve2], 'C2 total')
  const afterA = (await observe([A]))[A]
  assert.equal(afterA.requests, base.requests, 'A made no new model request through any replay or recovery attempt')
  assert.ok(!afterA.live || afterA.status === D.idle, 'A is idle or cold after the refused attempts: ' + json(afterA))
  assert.ok((await call('l00Archived')).includes(A), 'A remains archived after every replay and recovery attempt')
  assert.ok(!(await call('l00Archived')).includes(B), 'B is not archived')
  await controlB(taskB, B, 'c2')
})

// ================================================================= L00-C3: reopened new generation admits only the new instruction (ST)
test('L00-C3 after a preset formal reopen (task open, generation 2, DSH archive lifted), old-generation 1 queued handoff/input mixed with a new-generation instruction revives no turn; only the new instruction is admitted, once; B normal', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c3')
  const base = (await observe([A]))[A]
  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'A closes (open false, closing true)')
  assert.ok((await call('l00Archive', { sessionId: A, archived: true })).includes(A), 'A is archived')
  const old1 = marker('old-gen-handoff')
  const old2 = marker('old-gen-work-result')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, old1, 'old generation handoff ' + old1)), { ok: true }, 'old-generation queued handoff recorded')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, old2, 'old generation work result ' + old2)), { ok: true }, 'old-generation work result recorded')
  await sleep(L00.quietWindowSeconds * 1000 + 700)
  await assertNothingAdmitted(A, [old1, old2], 'C3 closed/archived old generation')

  // Preset the formal reopen: open, generation advanced to 2, DSH archive lifted.
  const reopened = await call('l00SetStanding', { taskId: taskA, open: true, generation: L00.generation.reopened, closing: false })
  assert.deepEqual([reopened.open, reopened.generation, reopened.closing, reopened.taskSessionId], [true, L00.generation.reopened, false, A], 'preset reopen standing')
  assert.ok(!(await call('l00Archive', { sessionId: A, archived: false })).includes(A), 'preset reopen lifts DSH archive')

  const fresh = marker('new-gen-instruction')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, fresh, 'new generation instruction ' + fresh)), { ok: true }, 'new-generation instruction enqueued on the reopened lane')
  const delivered = await until(async () => {
    const timeline = await timelineOf(A, [fresh])
    return timeline.filter((e) => e.type === D.userMessage && e.marks.includes(fresh)).length > 0 && carrying(await requestsOf(A), fresh).length > 0
  }, L00.budget.deliverMs, L00.budget.pollMs)
  assert.ok(delivered, 'the new-generation instruction is delivered on the reopened open task')
  await sleep(L00.budget.settleMs)

  const requests = await requestsOf(A)
  const after = requests.slice(base.requests)
  assert.equal(after.length, 1, 'exactly one new model request on A for the new-generation instruction: ' + json(after.map((r) => r.at)))
  assert.equal(carrying(requests, fresh).length, 1, 'the new instruction reaches one request')
  const timeline = await timelineOf(A, [old1, old2, fresh])
  const admitted = (mark) => timeline.filter((e) => e.type === D.userMessage && e.marks.includes(mark))
  assert.equal(admitted(fresh).length, 1, 'the new instruction is admitted exactly once')
  for (const old of [old1, old2]) {
    assert.equal(admitted(old).length, 0, 'the old generation is not admitted: ' + old)
    assert.deepEqual(carrying(requests, old), [], 'no request carries the old generation: ' + old)
  }
  assert.equal(await call('l00Live', { sessionId: A }), true, 'A remains live after the reopened delivery')
  assert.ok(!(await call('l00Archived')).includes(A), 'the archive stays lifted after the new delivery')
  assert.equal((await standing(taskA)).generation, L00.generation.reopened, 'A remains in generation 2')
  await controlB(taskB, B, 'c3')
})

// ================================================================= L00-C4: an admitted multi-step turn finishes its continuation under closing
test('L00-C4 a task turn already admitted before closing (multi-step tool-call turn) finishes its continuation step under closing without a new turn, request or blocked step; only new input is refused', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c4')
  const base = (await observe([A]))[A]
  const baseStarts = (await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length
  const busy = marker('c4-admitted-turn')
  const missing = 'l00-c4-no-such-schedule'
  const scripts = [
    [{ tool: L00.viewTool, args: { [L00.taskArgument]: taskA, id: missing } }],
    [{ text: 'c4 turn finished' }],
  ]
  await call('startTurn', { sessionId: A, holdAt: 2, text: busy, scripts })
  assert.ok(await until(() => call('held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: the admitted turn\'s continuation request is held')
  assert.ok(await until(async () => (await observe([A]))[A].requests >= base.requests + 1, L00.budget.deliverMs, L00.budget.pollMs), 'precondition: the turn\'s first step ran')

  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'the task is closing while its admitted turn continues')
  assert.equal(await call('release', { sessionId: A }), true, 'harness: release the continuation request')
  assert.ok(await until(async () => {
    const obs = (await observe([A]))[A]
    return obs.status === D.idle && obs.requests >= base.requests + 2
  }, L00.budget.deliverMs, L00.budget.pollMs), 'the admitted turn\'s continuation step ran and the turn ended under closing')
  await sleep(L00.budget.settleMs)

  const requests = await requestsOf(A)
  const after = requests.slice(base.requests)
  assert.equal(after.length, 2, 'the admitted turn made its first and continuation request only: ' + json(after.map((x) => x.at)))
  assert.ok((after[1].last ?? []).some((m) => m.role === D.tool || json(m).includes(L00.viewTool)), 'the continuation request carries the tool call/result: ' + json(after[1].last))
  const timeline = await timelineOf(A, [busy])
  assert.equal(timeline.filter((e) => e.type === D.turnStart).length, baseStarts + 1, 'no new turn was started under closing (only the turn admitted before closing)')
  assert.equal(timeline.filter((e) => e.type === D.turnEnd).map((e) => e.id).at(-1), 'completed', 'the continuation ended completed, not blocked: ' + json(timeline))
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(busy)).length, 1, 'the turn\'s input was admitted once before closing')

  const newLive = marker('c4-new-live')
  const live = await call('l00AgentInput', { sessionId: A, marker: newLive, how: 'followup' })
  assert.ok(String(live.error?.message ?? '').includes('(closing'), 'new live input under closing is refused for closing: ' + json(live))
  const newWake = marker('c4-new-wake')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, newWake, 'new wake under closing ' + newWake)), { ok: true }, 'new wake is recorded on the closing lane')
  await controlB(taskB, B, 'c4')
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [newLive, newWake], 'C4 new input')
  assert.equal((await observe([A]))[A].requests, base.requests + 2, 'no new model request for the refused new input')
  assert.deepEqual([(await standing(taskA))?.open, (await standing(taskA))?.closing], [false, true], 'A stays closing')
})

// ================================================================= L00-C5a: idle parked schedule notice across close/archive and reopen
test('L00-C5a an idle parked inbox item (agent.inject schedule notice) present before closing is suspended by the whole-task close, does not revive through close/archive and preset reopen generation 2, and only the new-generation instruction is admitted once', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c5a')
  const base = (await observe([A]))[A]
  const parked = marker('c5a-parked-notice')
  const injected = await call('l00Inject', { sessionId: A, marker: parked, sourceKind: 'schedule' })
  assert.deepEqual([injected.live, injected.injected], [true, true], 'precondition: the schedule notice is injected into the idle Agent: ' + json(injected))
  const idle = (await observe([A]))[A]
  assert.equal(idle.status, D.idle, 'precondition: A stays idle with the parked notice')
  assert.ok([...idle.nextTurn, ...idle.nextStep].some((m) => m.text.includes(parked)), 'precondition: the notice sits in A\'s inbox: ' + json(idle))
  assert.equal(idle.requests, base.requests, 'precondition: the parked notice started no request')

  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'A closes')
  const withdrawn = await call('l00WithdrawInput', { taskId: taskA })
  t.diagnostic('C5a withdrawInput on the idle parked notice: ' + json(withdrawn))
  assert.ok(!withdrawn.missing && withdrawn.error === undefined && withdrawn.value >= 1, 'the whole-task close suspends the parked inbox item: ' + json(withdrawn))
  const parkedAfter = (await observe([A]))[A]
  assert.ok(![...parkedAfter.nextTurn, ...parkedAfter.nextStep].some((m) => m.text.includes(parked)), 'the suspended parked notice left the inbox: ' + json(parkedAfter))
  assert.ok((await call('l00Archive', { sessionId: A, archived: true })).includes(A), 'A is archived')
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [parked], 'C5a closed/archived')
  assert.equal((await observe([A]))[A].requests, base.requests, 'the parked notice admitted nothing while closed/archived')

  const reopened = await call('l00SetStanding', { taskId: taskA, open: true, generation: L00.generation.reopened, closing: false })
  assert.deepEqual([reopened.open, reopened.generation, reopened.closing], [true, L00.generation.reopened, false], 'preset reopen')
  assert.ok(!(await call('l00Archive', { sessionId: A, archived: false })).includes(A), 'preset reopen lifts DSH archive')
  const fresh = marker('c5a-new-instruction')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, fresh, 'new generation ' + fresh)), { ok: true })
  assert.ok(await until(async () => {
    const timeline = await timelineOf(A, [fresh])
    return timeline.filter((e) => e.type === D.userMessage && e.marks.includes(fresh)).length > 0 && carrying(await requestsOf(A), fresh).length > 0
  }, L00.budget.deliverMs, L00.budget.pollMs), 'the new-generation instruction is admitted')
  await sleep(L00.budget.settleMs)
  const requests = await requestsOf(A)
  const after = requests.slice(base.requests)
  assert.equal(after.length, 1, 'exactly one new request, for the new instruction: ' + json(after.map((x) => x.at)))
  assert.equal(carrying(requests, fresh).length, 1, 'the new instruction requested once')
  const timeline = await timelineOf(A, [parked, fresh])
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(parked)).length, 0, 'the old parked notice is never admitted')
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(fresh)).length, 1, 'the new instruction is admitted once')
  assert.deepEqual(carrying(requests, parked), [], 'no request carries the old parked notice')
  await controlB(taskB, B, 'c5a')
})

// ================================================================= L00-C5b: restored old-generation inbox notice after close/archive and reopen
test('L00-C5b a restored old-generation inbox item (parked schedule notice persisted before close) does not revive after close/archive and preset reopen generation 2: resuming the reopened task drops it, and only the new instruction is admitted once', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c5b')
  const base = (await observe([A]))[A]
  const parked = marker('c5b-restored-notice')
  const injected = await call('l00Inject', { sessionId: A, marker: parked, sourceKind: 'schedule' })
  assert.deepEqual([injected.live, injected.injected], [true, true], 'precondition: the notice is parked in A\'s idle inbox')
  assert.equal(await call('l00Flush', { sessionId: A }), true, 'precondition: the parked inbox splice is persisted')
  assert.ok([...((await observe([A]))[A].nextTurn), ...((await observe([A]))[A].nextStep)].some((m) => m.text.includes(parked)), 'precondition: the notice sits in the inbox')

  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'A closes')
  assert.ok((await call('l00Archive', { sessionId: A, archived: true })).includes(A), 'A is archived')
  const disposed = await call('l00Dispose', { sessionId: A })
  assert.deepEqual([disposed.disposed, disposed.live], [true, false], 'precondition: A is disposed cold with the persisted inbox notice')
  await assertNothingAdmitted(A, [parked], 'C5b closed/archived')

  const reopened = await call('l00SetStanding', { taskId: taskA, open: true, generation: L00.generation.reopened, closing: false })
  assert.deepEqual([reopened.open, reopened.generation, reopened.closing], [true, L00.generation.reopened, false], 'preset reopen')
  assert.ok(!(await call('l00Archive', { sessionId: A, archived: false })).includes(A), 'preset reopen lifts DSH archive')
  const resumed = await call('l00ResolveAgent', { sessionId: A })
  t.diagnostic('C5b resume of reopened generation: ' + json(resumed))
  assert.equal(resumed.outcome?.ok, true, 'a reopened open-generation task may be resumed: ' + json(resumed))
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [parked], 'C5b after resume')

  const fresh = marker('c5b-new-instruction')
  const sent = await call('l00AgentInput', { sessionId: A, marker: fresh, how: 'followup' })
  assert.equal(sent.invoked, true, 'the reopened generation admits a new instruction on the resumed live Agent: ' + json(sent))
  assert.ok(await until(async () => {
    const timeline = await timelineOf(A, [fresh])
    return timeline.filter((e) => e.type === D.userMessage && e.marks.includes(fresh)).length > 0 && carrying(await requestsOf(A), fresh).length > 0
  }, L00.budget.deliverMs, L00.budget.pollMs), 'the new-generation instruction is admitted after resuming')
  await sleep(L00.budget.settleMs)
  const requests = await requestsOf(A)
  const after = requests.slice(base.requests)
  assert.equal(after.length, 1, 'only the new instruction caused a new request: ' + json(after.map((x) => x.at)))
  assert.equal(carrying(requests, fresh).length, 1, 'the new instruction requested once')
  const timeline = await timelineOf(A, [parked, fresh])
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(parked)).length, 0, 'the restored old-generation notice is never admitted')
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(fresh)).length, 1, 'the new instruction admitted once')
  assert.deepEqual(carrying(requests, parked), [], 'no request carries the restored notice')
  await controlB(taskB, B, 'c5b')
})

// ================================================================= L00-C4b: runtime-context message for an admitted continuation under closing
test('L00-C4b a runtime-context message inserted for an already-admitted turn continuation under closing is not dropped and the continuation still completes', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c4b')
  const base = (await observe([A]))[A]
  const baseStarts = (await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length
  const busy = marker('c4b-busy-turn')
  const runtimeOld = marker('c4b-runtime-old')
  const runtimeNew = marker('c4b-runtime-new')
  const registered = await call('l00ContextRegister', { sessionId: A, marker: runtimeOld })
  assert.deepEqual([registered.live, registered.registered], [true, true], 'harness: dynamic runtime context registered: ' + json(registered))
  const scripts = [
    [{ tool: L00.viewTool, args: { [L00.taskArgument]: taskA, id: 'l00-c4b-missing' } }],
    [{ text: 'c4b continuation done' }],
  ]
  await call('startTurn', { sessionId: A, holdAt: 1, text: busy, scripts })
  assert.ok(await until(() => call('held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: the admitted turn\'s first request is held')
  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'the task is closing while the admitted turn continues')
  assert.equal(await call('l00ContextSet', { sessionId: A, marker: runtimeNew }), true, 'harness: the runtime context changes for the continuation step')
  assert.equal(await call('release', { sessionId: A }), true, 'harness: release the first request')
  assert.ok(await until(async () => {
    const obs = (await observe([A]))[A]
    return obs.status === D.idle && obs.requests >= base.requests + 2
  }, L00.budget.deliverMs, L00.budget.pollMs), 'the continuation completed under closing')
  await sleep(L00.budget.settleMs)

  const requests = await requestsOf(A)
  const after = requests.slice(base.requests)
  assert.equal(after.length, 2, 'the admitted turn made its first and one continuation request: ' + json(after.map((x) => x.at)))
  assert.ok(json(after[0]).includes(runtimeOld), 'the first step request carried the initial runtime context: ' + json(after[0].last))
  assert.ok(json(after[1]).includes(runtimeNew), 'the continuation request carries the runtime-context message inserted for the continuation (not dropped): ' + json(after[1].last))
  const timeline = await timelineOf(A, [busy, runtimeNew])
  assert.equal(timeline.filter((e) => e.type === D.turnStart).length, baseStarts + 1, 'no new turn was started under closing')
  assert.equal(timeline.filter((e) => e.type === D.turnEnd).map((e) => e.id).at(-1), 'completed', 'the continuation ended completed, not blocked: ' + json(timeline))
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(busy)).length, 1, 'the admitted turn input was admitted once')
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(runtimeNew)).length, 1, 'the continuation runtime-context message was admitted once')
  await controlB(taskB, B, 'c4b')
})

// ================================================================= L00-C7: reopened gen-2 direct owner input drains gen-2 queued record; old gen-1 record does not revive
test('L00-C7 reopened gen-2 task lane with a direct owner input while a gen-2 queued board record is pending/due: the direct step drains and admits the gen-2 record with the owner input; the gen-1 record does not revive', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c7')
  const base = (await observe([A]))[A]
  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'gen 1 closes')
  assert.ok((await call('l00Archive', { sessionId: A, archived: true })).includes(A), 'gen 1 archived')
  const oldGen1 = marker('c7-old-gen1-record')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, oldGen1, 'old gen1 record ' + oldGen1)), { ok: true }, 'old gen-1 record queued while closed')
  await sleep(1200)
  await assertNothingAdmitted(A, [oldGen1], 'C7 old gen-1 while closed/archived')

  const reopened = await call('l00SetStanding', { taskId: taskA, open: true, generation: L00.generation.reopened, closing: false })
  assert.deepEqual([reopened.open, reopened.generation, reopened.closing], [true, L00.generation.reopened, false], 'preset reopen gen 2')
  assert.ok(!(await call('l00Archive', { sessionId: A, archived: false })).includes(A), 'archive lifted')
  const freshGen2 = marker('c7-gen2-queued-record')
  const ownerInput = marker('c7-direct-owner-input')
  assert.deepEqual(await enqueue(taskA, boardInput(taskA, freshGen2, 'gen2 record ' + freshGen2)), { ok: true }, 'gen-2 queued board/work record recorded')
  const direct = await call('l00AgentInput', { sessionId: A, marker: ownerInput, how: 'followup' })
  assert.equal(direct.invoked, true, 'the direct owner input is admitted on the reopened current lane: ' + json(direct))
  assert.ok(await until(async () => {
    const timeline = await timelineOf(A, [freshGen2, ownerInput])
    const admitted = timeline.filter((e) => e.type === D.userMessage && e.marks.length > 0)
    return admitted.some((e) => e.marks.includes(freshGen2)) && admitted.some((e) => e.marks.includes(ownerInput))
  }, L00.budget.deliverMs, L00.budget.pollMs), 'both the gen-2 queued record and the owner input are admitted')
  await sleep(L00.budget.settleMs)

  const timeline = await timelineOf(A, [oldGen1, freshGen2, ownerInput])
  const markOf = (m) => timeline.filter((e) => e.type === D.userMessage && e.marks.includes(m))
  assert.equal(markOf(freshGen2).length, 1, 'the gen-2 queued record is admitted once')
  assert.equal(markOf(ownerInput).length, 1, 'the direct owner input is admitted once')
  assert.equal(markOf(oldGen1).length, 0, 'the old gen-1 record is never admitted')
  // The drained gen-2 record and the owner input belong to the same admitted turn (ahead of / with the direct input).
  const firstFresh = timeline.indexOf(markOf(freshGen2)[0])
  const firstOwner = timeline.indexOf(markOf(ownerInput)[0])
  const lastStart = timeline.slice(0, Math.max(firstFresh, firstOwner) + 1).map((e) => e.type).lastIndexOf(D.turnStart)
  assert.ok(lastStart >= 0 && !timeline.slice(lastStart, Math.max(firstFresh, firstOwner)).some((e) => e.type === D.turnEnd), 'the gen-2 record and the owner input are admitted in the same turn (drained by the direct step)')
  assert.equal(carrying(await requestsOf(A), freshGen2).length, 1, 'the gen-2 record reaches one model request')
  assert.equal(carrying(await requestsOf(A), ownerInput).length, 1, 'the owner input reaches one model request')
  assert.deepEqual(carrying(await requestsOf(A), oldGen1), [], 'no request carries the old gen-1 record')
  assert.equal((await standing(taskA)).generation, L00.generation.reopened, 'still generation 2')
  await controlB(taskB, B, 'c7')
})

// ================================================================= L00-C8a: foreign parked inbox input restored after a refused/overtaken close
test('L00-C8a a foreign parked idle schedule notice suspended by withdrawInput on a whole-task close that is refused/overtaken is restored by restoreInput(taskId, true) and admitted once after the task stays open in the same generation', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c8a')
  const base = (await observe([A]))[A]
  const parked = marker('c8a-parked-notice')
  const injected = await call('l00Inject', { sessionId: A, marker: parked, sourceKind: 'schedule' })
  assert.deepEqual([injected.live, injected.injected], [true, true], 'precondition: idle parked schedule notice inserted')
  assert.ok((await observe([A]))[A].nextStep.some((m) => m.text.includes(parked)), 'precondition: notice sits in the inbox')
  assert.equal(await call('l00Flush', { sessionId: A }), true, 'precondition: notice persisted')
  assert.equal((await call('l00SetStanding', { taskId: taskA, open: false, closing: true })).closing, true, 'whole-task close starts closing')
  const withdrawn = await call('l00WithdrawInput', { taskId: taskA })
  t.diagnostic('C8a withdrawInput: ' + json(withdrawn))
  assert.ok(!withdrawn.missing && withdrawn.error === undefined && withdrawn.value >= 1, 'withdrawInput suspends the parked notice: ' + json(withdrawn))
  assert.ok(![...(await observe([A]))[A].nextStep, ...(await observe([A]))[A].nextTurn].some((m) => m.text.includes(parked)), 'the parked notice left the inbox while suspended')

  const reopened = await call('l00SetStanding', { taskId: taskA, open: true, closing: false })
  assert.deepEqual([reopened.open, reopened.generation, reopened.closing], [true, L00.generation.first, false], 'the close is refused/overtaken: same open generation 1')
  const restored = await call('l00RestoreInput', { taskId: taskA, restore: true })
  t.diagnostic('C8a restoreInput(true): ' + json(restored))
  assert.ok(!restored.missing && restored.error === undefined, 'restoreInput(true) resolves: ' + json(restored))
  await sleep(500)
  const back = (await observe([A]))[A]
  assert.ok([...back.nextStep, ...back.nextTurn].some((m) => m.text.includes(parked)), 'the suspended pending message is back in the inbox after restoreInput(true): ' + json(back))
  assert.equal(back.requests, base.requests, 'restoring alone started no model request')

  const wake = marker('c8a-admit-wake')
  const sent = await call('l00AgentInput', { sessionId: A, marker: wake, how: 'steer' })
  assert.equal(sent.invoked, true, 'harness: steer a wake into the restored inbox: ' + json(sent))
  assert.ok(await until(async () => {
    const timeline = await timelineOf(A, [parked])
    return timeline.filter((e) => e.type === D.userMessage && e.marks.includes(parked)).length > 0 && carrying(await requestsOf(A), parked).length > 0
  }, L00.budget.deliverMs, L00.budget.pollMs), 'the restored parked notice is admitted after the refused/overtaken close')
  await sleep(L00.budget.settleMs)
  const timeline = await timelineOf(A, [parked])
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(parked)).length, 1, 'the restored notice is admitted once')
  assert.equal(carrying(await requestsOf(A), parked).length, 1, 'the restored notice reaches one request')
  await controlB(taskB, B, 'c8a')
})

// ================================================================= L00-C8b: a close that stands discards the suspended stash
test('L00-C8b a whole-task close that stands calls restoreInput(taskId, false) which discards the suspended parked notice stash: after a preset reopen generation 2 the old notice is dropped and only the new instruction is admitted once', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c8b')
  const base = (await observe([A]))[A]
  const parked = marker('c8b-discarded-notice')
  const injected = await call('l00Inject', { sessionId: A, marker: parked, sourceKind: 'schedule' })
  assert.deepEqual([injected.live, injected.injected], [true, true], 'precondition: idle parked notice inserted')
  assert.equal(await call('l00Flush', { sessionId: A }), true, 'precondition: notice persisted')
  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'whole-task close starts closing')
  const withdrawn = await call('l00WithdrawInput', { taskId: taskA })
  assert.ok(!withdrawn.missing && withdrawn.error === undefined && withdrawn.value >= 1, 'withdrawInput suspends the parked notice: ' + json(withdrawn))
  // The close stands: the task is closed, and restoreInput(taskId, false) discards the suspended stash.
  const closed = await call('l00SetStanding', { taskId: taskA, open: false, closing: false })
  assert.deepEqual([closed.open, closed.closing], [false, false], 'the close stands')
  const discarded = await call('l00RestoreInput', { taskId: taskA, restore: false })
  t.diagnostic('C8b restoreInput(false): ' + json(discarded))
  assert.ok(!discarded.missing && discarded.error === undefined, 'restoreInput(false) resolves: ' + json(discarded))
  const afterDiscard = (await observe([A]))[A]
  assert.ok(![...afterDiscard.nextStep, ...afterDiscard.nextTurn].some((m) => m.text.includes(parked)), 'the discarded stash does not return to the inbox: ' + json(afterDiscard))
  await assertNothingAdmitted(A, [parked], 'C8b after restoreInput(false)')

  const reopened = await call('l00SetStanding', { taskId: taskA, open: true, generation: L00.generation.reopened, closing: false })
  assert.deepEqual([reopened.open, reopened.generation, reopened.closing], [true, L00.generation.reopened, false], 'preset reopen gen 2')
  const fresh = marker('c8b-new-instruction')
  const sent = await call('l00AgentInput', { sessionId: A, marker: fresh, how: 'followup' })
  assert.equal(sent.invoked, true, 'new instruction admitted on reopened gen 2: ' + json(sent))
  assert.ok(await until(async () => {
    const timeline = await timelineOf(A, [fresh])
    return timeline.filter((e) => e.type === D.userMessage && e.marks.includes(fresh)).length > 0 && carrying(await requestsOf(A), fresh).length > 0
  }, L00.budget.deliverMs, L00.budget.pollMs), 'the new instruction is admitted once after the reopen')
  await sleep(L00.budget.settleMs)
  const requests = await requestsOf(A)
  const after = requests.slice(base.requests)
  assert.equal(after.length, 1, 'only the new instruction caused a new request: ' + json(after.map((x) => x.at)))
  const timeline = await timelineOf(A, [parked, fresh])
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(parked)).length, 0, 'the discarded old notice never revives')
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(fresh)).length, 1, 'the new instruction admitted once')
  assert.deepEqual(carrying(requests, parked), [], 'no request carries the discarded notice')
  assert.equal(carrying(requests, fresh).length, 1, 'the new instruction requested once')
  await controlB(taskB, B, 'c8b')
})

// ================================================================= RV-C4: a manager's stop and the task's own schedule (ST)
test('RV-C4-ST a task its manager stopped: a due native schedule of its Session starts no turn, request or admission and keeps its occurrence; after the resume it is delivered exactly once; B\'s own schedule fires meanwhile', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('stopped')
  const mark = marker('stopped-schedule')
  const control = marker('stopped-control')
  const due = dueAfter(await call('now'), L00.budget.scheduleLeadMs)
  const id = await createSchedule(A, taskA, due, mark)
  await createSchedule(B, taskB, due, control)
  const base = (await observe([A]))[A]
  assert.equal((await call('l00SetStanding', { taskId: taskA, stopped: true })).stopped, true, 'precondition: stopped by its manager')
  await waitPastDue(due)
  const carries = async (sessionId, text) => (await call('logEvents', { sessionId })).filter((e) => e.type === D.userMessage && json(e.data).includes(text)).length
  assert.ok(await until(async () => (await carries(B, control)) === 1, L00.budget.deliverMs, L00.budget.pollMs), 'control: B\'s schedule fired')
  await sleep(L00.budget.settleMs)
  await assertNothingAdmitted(A, [mark], 'stopped')
  assert.equal((await observe([A]))[A].requests, base.requests, 'A made no model request')
  const schedule = await call('l00ScheduleView', { id })
  t.diagnostic('schedule while stopped: ' + json(schedule))
  assert.equal(schedule?.lastDelivery ?? null, null, 'the occurrence is not spent: ' + json(schedule))
  await call('l00SetStanding', { taskId: taskA, stopped: false })
  await call('l00Changed')
  assert.ok(await until(async () => (await carries(A, mark)) > 0, 60_000, L00.budget.pollMs), 'delivered after the resume')
  await sleep(L00.budget.settleMs)
  assert.equal(await carries(A, mark), 1, 'exactly once')
})
