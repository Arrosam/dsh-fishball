// System rows of the contract changes of 2026-11-29 (commit 065e4eaf, the lead's message; C §2, §3, §4,
// §6): expiry deferred while a session runs, a re-added routine's new period, return / closed-binding /
// routine-change edges, the unaccepted reservation, re-attach after todo, the routine route's
// expectedVersion, the read view's wake reason, reviews and today, and the reject's `to`. See
// system/USE-CASES.md (TBR-*).
import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { BLOCKED_REASON, CODE, DECISION, FAKE_CORE, FIELD, FIXTURE, MS_PER_SECOND, ROUTE, ROUTINE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAKE_REASON, WAKE_TEXT } from './system/constants.mjs'
import { row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-findings')
const isWake = (n) => n.wake === true && (String(n.text).includes(WAKE_TEXT.todo) || String(n.text).includes(WAKE_TEXT.inProgress))
const expiryNotices = (list) => list.filter((n) => !isWake(n))
const wakes = async (tb, id, from) => (await tb.noticesOf(id, from)).filter(isWake)
const expireAfter = () => sleep(FIXTURE.routineSeconds * MS_PER_SECOND + WAIT.expiryMarginMs)
let sequence = 0
const finish = (tb, sessionId) => tb.call('coreTurnFinished', { target: TARGET.a, sessionId, outcome: FAKE_CORE.outcome.completed, text: FIXTURE.reportText('edge'), eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: ++sequence })

row(world, 'TBR-ST-01', 'expiry while running', 'expiry while an attached session runs: in_progress and no notice; once it stops, blocked routine_expired and exactly one expiry notice', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('expiry running'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === SESSION_STATE.running, 'running')
  const mark = await tb.noticeMark()
  await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  await expireAfter()
  await tb.quiet()
  assert.equal((await tb.task(id)).status, STATUS.inProgress, 'rule 1 keeps it in_progress')
  assert.deepEqual(expiryNotices(await tb.noticesOf(id, mark)), [], 'no expiry notice yet')
  await setWorker(tb, s, { running: false })
  const t = await tb.taskWhen(id, (x) => x.status === STATUS.blocked, 'blocked once stopped')
  assert.equal(t.blockedReason, BLOCKED_REASON.routineExpired)
  await tb.quiet()
  assert.equal(expiryNotices(await tb.noticesOf(id, mark)).length, 1, json((await tb.noticesOf(id, mark)).map((n) => n.text)))
})
row(world, 'TBR-ST-02', 'new period', 'clear and re-add a routine: a new (higher) period; when it expires the task is blocked again and notified again', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('period'))
  const mark = await tb.noticeMark()
  const first = await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  await tb.taskWhen(id, (x) => x.status === STATUS.blocked, 'first expiry')
  await tb.ok(TOOL.routine, { taskId: id, clear: true })
  await tb.ok(TOOL.update, { id, status: STATUS.todo })
  const second = await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  assert.ok(second.routine.period > first.routine.period, 'periods only rise: ' + json([first.routine, second.routine]))
  await tb.taskWhen(id, (x) => x.status === STATUS.blocked && x.blockedReason === BLOCKED_REASON.routineExpired, 'second expiry')
  await tb.quiet()
  assert.equal(expiryNotices(await tb.noticesOf(id, mark)).length, 2, 'one expiry notice per period')
})
for (const [label, act] of [
  ['an attached session\'s return', async (tb, id, s) => { await finish(tb, s) }],
  ['a closed binding', async (tb, id, s) => { const b = sessionOf(await tb.task(id), s); await tb.ok(TOOL.detach, { taskId: id, bindingId: b.bindingId }) }],
  ['a routine change', async (tb, id) => { await tb.ok(TOOL.routine, { taskId: id, maxWakesPerDay: ROUTINE.largeDaily, unlimited: true }) }],
]) {
  row(world, 'TBR-ST-03', label, label + ' is an edge: an eligible uncapped task wakes again at once, with no ineligible observation between', async (tb) => {
    const id = await tb.addOne(FIXTURE.title('edge'))
    const s = await worker(tb)
    await tb.attach(id, s, TARGET.a.targetId)
    await tb.quiet()
    const mark = await tb.noticeMark()
    await act(tb, id, s)
    await tb.quiet()
    assert.ok((await wakes(tb, id, mark)).length >= 1, 'woken again: ' + json(await tb.notices(mark)))
  })
}
row(world, 'TBR-ST-04', 'reservation', 'while core refuses a reserved wake, a manager stop does not debit a second one for that task; the retry keeps its dedupe key', async (tb) => {
  await tb.call('coreRefuse', { value: true })
  const id = await tb.addOne(FIXTURE.title('reserved'))
  await tb.quiet()
  await tb.ownerTurn()
  const tried = await wakes(tb, id, 0)
  assert.ok(tried.length >= 1, 'a reserved wake was attempted')
  assert.equal(new Set(tried.map((n) => n.dedupeKey)).size, 1, 'one reservation, retried with its key: ' + json(tried.map((n) => n.dedupeKey)))
  await tb.call('coreRefuse', { value: false })
})
row(world, 'TBR-ST-05', 're-attach', 'a task moved back to todo with its binding kept: re-attaching the same session moves it to in_progress with the same binding', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('reattach'))
  const s = await worker(tb)
  const first = await tb.attach(id, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, { id, status: STATUS.blocked })
  await tb.ok(TOOL.update, { id, status: STATUS.todo })
  const again = await tb.attach(id, s, TARGET.a.targetId)
  assert.deepEqual([again.bindingId, again.from, again.to], [first.bindingId, STATUS.todo, STATUS.inProgress])
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.sessions.filter((x) => x.sessionId === s).length], [STATUS.inProgress, 1])
})
row(world, 'TBR-EP-01', 'routine expectedVersion', 'POST routine without expectedVersion is 400 invalid-input field expectedVersion', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('no version'))
  const r = await tb.post(ROUTE.routine, { taskId: id, routine: { maxWakesPerDay: ROUTINE.oneADay, unlimited: true } })
  assert.deepEqual([r.status, r.json?.code, r.json?.field], [ROUTE.status.badRequest, CODE.invalidInput, FIELD.expectedVersion], r.text)
})
row(world, 'TBR-EP-02', 'wake reason', 'a woken task under 1/day: set_routine answers today {date, used, limit} and nextAt; the read view\'s wake.reason is daily-limit', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('daily'))
  await tb.quiet()
  const set = await tb.ok(TOOL.routine, { taskId: id, maxWakesPerDay: ROUTINE.oneADay, unlimited: true })
  assert.equal(typeof set.today?.date, 'string', json(set))
  assert.equal(set.today.limit, ROUTINE.oneADay)
  assert.ok(set.today.used >= 1, 'the earlier wake counts (usage is never refunded): ' + json(set.today))
  assert.equal(typeof set.nextAt, 'number', 'waiting: nextAt ' + json(set))
  const t = await tb.task(id)
  assert.equal(t.wake?.reason, WAKE_REASON.dailyLimit, json(t.wake))
  assert.deepEqual(t.routine?.today?.limit, ROUTINE.oneADay)
})
row(world, 'TBR-EP-02', 'interval reason', 'a woken task under a 1 h interval: wake.reason min-interval', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('interval'))
  await tb.quiet()
  await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: ROUTINE.hourSeconds, unlimited: true })
  assert.equal((await tb.task(id)).wake?.reason, WAKE_REASON.minInterval)
})
row(world, 'TBR-EP-02', 'reason is state', 'without a routine wake.reason equals wake.state', async (tb) => {
  const t = await tb.task(await tb.addOne(FIXTURE.title('plain')))
  assert.equal(t.wake?.reason, t.wake?.state, json(t.wake))
})
row(world, 'TBR-EP-03', 'reviews', 'taskboard_read returns the open review of an awaiting_review task in reviews', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('open review'))
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview })
  const read = await tb.read()
  assert.ok(read.reviews.some((r) => r.taskId === id && r.resolved === null), json(read.reviews))
})
for (const [label, to] of [['missing', undefined], ['awaiting_review', STATUS.awaitingReview], ['not a status', FIXTURE.title('nope')]]) {
  row(world, 'TBR-EP-04', 'reject to ' + label, 'a review reject with to ' + label + ' is 400 invalid-input field to; the review stays open', async (tb) => {
    const id = await tb.addOne(FIXTURE.title('reject to'))
    await tb.attach(id, await worker(tb), TARGET.a.targetId)
    await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview })
    const { reviewId } = (await tb.task(id)).review
    const r = await tb.post(ROUTE.review, { reviewId, decision: DECISION.reject, ...(to === undefined ? {} : { to }) })
    assert.deepEqual([r.status, r.json?.code, r.json?.field], [ROUTE.status.badRequest, CODE.invalidInput, FIELD.to], r.text)
    assert.equal((await tb.task(id)).status, STATUS.awaitingReview)
  })
}
