// System rows of the contract changes of 2026-11-29 (commit 065e4eaf, the lead's message; C §2, §3, §4,
// §6): expiry deferred while a session runs, a re-added routine's new period, return / closed-binding /
// routine-change edges, the unaccepted reservation, re-attach after todo, the routine route's
// expectedVersion, the read view's wake reason and today. See
// system/USE-CASES.md (TBR-*).
import assert from 'node:assert/strict'
import { sleep, until } from 'fishball-test-helpers/wait'
import { BLOCKED_REASON, FAKE_CORE, FIXTURE, MS_PER_SECOND, ROUTINE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAITING, WAKE_REASON, WAKE_TEXT } from './system/constants.mjs'
import { inProgressUnattached, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { backToTodo } from './system/owner.mjs'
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
// D (the user, 2026-11-30): the todo task stays todo at expiry (changed from "blocked again"); one notice per period.
const expiryCount = async (tb, id, mark) => expiryNotices(await tb.noticesOf(id, mark)).length
async function expiryNoticesReach(tb, id, mark, n, label) {
  assert.ok(await until(async () => (await expiryCount(tb, id, mark)) >= n, WAIT.untilMs, WAIT.pollMs), label + ': ' + json((await tb.noticesOf(id, mark)).map((x) => x.text)))
}
row(world, 'TBR-ST-02', 'new period', 'clear and re-add a routine: a new (higher) period; when it expires the todo task (still todo) is notified again', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('period'))
  const mark = await tb.noticeMark()
  const first = await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  await expiryNoticesReach(tb, id, mark, 1, 'first expiry')
  await tb.ok(TOOL.routine, { taskId: id, clear: true })
  const second = await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  assert.ok(second.routine.period > first.routine.period, 'periods only rise: ' + json([first.routine, second.routine]))
  await expiryNoticesReach(tb, id, mark, 2, 'second expiry')
  await tb.quiet()
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.wake?.state], [STATUS.todo, WAITING.expiredState], 'stays todo, expired: ' + json(t))
  assert.equal(await expiryCount(tb, id, mark), 2, 'one expiry notice per period')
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
// Updated, NTW (the user, 2026-12-02: a todo task never wakes): the woken task is in_progress with no attachment.
row(world, 'TBR-ST-04', 'reservation', '(updated, NTW: an in_progress task with no attachment) while core refuses a reserved wake, a manager stop does not debit a second one for that task; the retry keeps its dedupe key', async (tb) => {
  await tb.call('coreRefuse', { value: true })
  const id = await inProgressUnattached(tb, 'reserved')
  await tb.quiet()
  await tb.ownerTurn()
  const tried = await wakes(tb, id, 0)
  assert.ok(tried.length >= 1, 'a reserved wake was attempted')
  assert.equal(new Set(tried.map((n) => n.dedupeKey)).size, 1, 'one reservation, retried with its key: ' + json(tried.map((n) => n.dedupeKey)))
  await tb.call('coreRefuse', { value: false })
})
// Updated, ST31: closing detaches every session, so a reopened todo task has no binding. The session's release is
// refused (outcome stopped) so it stays managed; re-attaching it is a new attachment (the old pair is not active:
// C §3 "an already-active pair is a no-op"), and it starts the task again.
row(world, 'TBR-ST-05', 're-attach', '(updated, ST31) done (the session stopped, its release refused) → the owner\'s Reopen (todo, no binding) → re-attaching the same session moves it to in_progress with a new binding, one active attachment', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('reattach'))
  const s = await worker(tb)
  const first = await tb.attach(id, s, TARGET.a.targetId)
  await tb.call('coreSessionOps', { sessionId: s, answers: { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse } })
  await backToTodo(tb, id)
  assert.deepEqual((await tb.task(id)).sessions, [], 'precondition: the reopened task has no binding')
  const again = await tb.attach(id, s, TARGET.a.targetId)
  assert.deepEqual([again.from, again.to], [STATUS.todo, STATUS.inProgress], json(again))
  assert.notEqual(again.bindingId, first.bindingId, 'a new attachment')
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.sessions.filter((x) => x.sessionId === s).length], [STATUS.inProgress, 1])
})
// TBR-EP-01 (POST routine's expectedVersion) was withdrawn with the routine route (the lead's requirements of
// 2026-11-30, A 2); the route now changes nothing: owner.test.mjs TBO-EP-21.
row(world, 'TBR-EP-02', 'wake reason', '(updated, NTW: an in_progress task with no attachment) a woken task under 1/day: set_routine answers today {date, used, limit} and nextAt; the read view\'s wake.reason is daily-limit', async (tb) => {
  const id = await inProgressUnattached(tb, 'daily')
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
row(world, 'TBR-EP-02', 'interval reason', '(updated, NTW: an in_progress task with no attachment) a woken task under a 1 h interval: wake.reason min-interval', async (tb) => {
  const id = await inProgressUnattached(tb, 'interval')
  await tb.quiet()
  await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: ROUTINE.hourSeconds, unlimited: true })
  assert.equal((await tb.task(id)).wake?.reason, WAKE_REASON.minInterval)
})
row(world, 'TBR-EP-02', 'reason is state', 'without a routine wake.reason equals wake.state', async (tb) => {
  const t = await tb.task(await tb.addOne(FIXTURE.title('plain')))
  assert.equal(t.wake?.reason, t.wake?.state, json(t.wake))
})
// TBR-EP-03 (the read view's reviews) and TBR-EP-04 (a reject's `to`) were withdrawn with the review queue
// (e72c10de; the user, 2026-11-29); their replacements are board.test.mjs TBS-ST-06 / TBS-ST-08.