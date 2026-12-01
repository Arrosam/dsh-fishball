// System rows of waking Fishball (C §5, §6 expiry, §7 returns): one notice per evaluation with one
// entry per eligible task and the fixed texts, the uncapped task woken at every distinct ordinary
// manager stop and never twice for one, the owner's Stop latch, the question-card hold, the unknown and
// closed partitions, interception of attached returns, and routine expiry. See system/USE-CASES.md (TBW-*).
// NTW (the user, 2026-12-02: "todo tasks should not wake Fishball"): only an in_progress task wakes; a todo task never
// does, with or without a routine, at an edge, at a Fishball stop or at a routine timer. The waking rows use an
// in_progress task with no attachment (system/cases.mjs inProgressUnattached); the TBW-NT rows cover todo.
import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { EXPIRY, FAKE_CORE, FIXTURE, MS_PER_SECOND, NTW, PLUGIN_ID, ROUTE, ROUTINE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { inProgressUnattached, row, setWorker, worker } from './system/cases.mjs'
import { failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-wake')
const entryCount = (text, taskId) => String(text).split(taskId).length - 1
const wakeNotices = (notices) => notices.filter((n) => n.wake === true)

/** C §5: the notice from `from` that names taskId; asserts exactly `count` of them. */
async function wakesOf(tb, taskId, from, count) {
  const found = wakeNotices(await tb.noticesOf(taskId, from))
  assert.equal(found.length, count, count + ' wake notice(s) naming ' + taskId + ': ' + json(found.map((n) => n.text)))
  return found
}

// Updated, NTW: the todo task created beside the in_progress one is no longer woken (was: woken with the todo text).
row(world, 'TBW-UC-01', 'one notice', '(updated, NTW) a todo task and an in_progress task with no attachment created while Fishball is idle: the in_progress one is woken with one entry and the fixed text (in_progress with no attachment); no wake names the todo one', async (tb) => {
  const mark = await tb.noticeMark()
  const todo = await tb.addOne(FIXTURE.title('wake todo'))
  const prog = await inProgressUnattached(tb, 'wake progress')
  await tb.quiet()
  const notices = wakeNotices(await tb.notices(mark))
  assert.ok(notices.length >= 1, 'a wake notice: ' + json(notices))
  for (const n of notices) assert.equal(n.pluginId, PLUGIN_ID)
  const progText = notices.filter((n) => n.text.includes(prog)).at(-1)?.text ?? ''
  assert.equal(entryCount(progText, prog), 1, 'one entry for the in_progress task: ' + progText)
  assert.ok(progText.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'in_progress with no attachment: ' + progText)
  assert.deepEqual(notices.filter((n) => n.text.includes(todo)).map((n) => n.text), [], 'NTW: no wake names the todo task')
})
row(world, 'TBW-UC-01', 'same evaluation', '(updated, NTW: two in_progress tasks with no attachment) tasks eligible at the same manager stop share one notice, one entry per task', async (tb) => {
  const [a, b] = [await inProgressUnattached(tb, 'pair a'), await inProgressUnattached(tb, 'pair b')]
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const both = wakeNotices(await tb.notices(mark)).filter((n) => n.text.includes(a) && n.text.includes(b))
  assert.equal(both.length, 1, 'one notice with both: ' + json((await tb.notices(mark)).map((n) => n.text)))
  assert.deepEqual([entryCount(both[0].text, a), entryCount(both[0].text, b)], [1, 1])
})
row(world, 'TBW-ST-01', 'uncapped', '(updated, NTW: an in_progress task with no attachment) an uncapped eligible task wakes again at every distinct ordinary manager stop (two turns, two wakes)', async (tb) => {
  const id = await inProgressUnattached(tb, 'uncapped')
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 1)
  mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 1)
})
row(world, 'TBW-ST-01', 'notice-run turns', '(updated, NTW: an in_progress task with no attachment) a woken turn that ends wakes the uncapped task once more per stop, never twice for the same stop', async (tb) => {
  const id = await inProgressUnattached(tb, 'chain')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreBudget', { turns: 2 })
  await tb.ownerTurn()
  await tb.quiet()
  const stops = (await tb.call('turnEnds', { sessionId: tb.manager })).length - ends
  const wakes = wakeNotices(await tb.noticesOf(id, mark))
  assert.equal(wakes.length, stops, 'one wake per distinct stop: ' + json({ stops, wakes: wakes.length }))
  assert.equal(new Set(wakes.map((n) => n.dedupeKey)).size, wakes.length, 'no dedupe key twice')
})
row(world, 'TBW-ST-02', 'owner stop', '(updated, NTW: an in_progress task with no attachment) an owner Stop of Fishball latches pause: later stops deliver nothing until the owner\'s next message', async (tb) => {
  const id = await inProgressUnattached(tb, 'stop')
  await tb.quiet()
  await tb.ownerStop()
  await tb.quiet()
  assert.ok((await tb.read()).paused, 'paused after the owner Stop: ' + json((await tb.read()).paused))
  const mark = await tb.noticeMark()
  await tb.ok(TOOL.update, { id, title: FIXTURE.title('renamed while paused') })
  await tb.quiet()
  await wakesOf(tb, id, mark, 0)
  await tb.ownerTurn()
  assert.equal((await tb.read()).paused, null, 'the owner\'s own message clears the pause')
})
row(world, 'TBW-ST-02', 'resume', 'Resume (POST settings {resume: true}) clears the latched pause', async (tb) => {
  await tb.addOne(FIXTURE.title('resume'))
  await tb.quiet()
  await tb.ownerStop()
  await tb.quiet()
  assert.ok((await tb.read()).paused)
  const r = await tb.post(ROUTE.settings, { resume: true })
  assert.equal(r.status, ROUTE.status.ok, r.text)
  assert.equal((await tb.read()).paused, null)
})
// Re-baselined by R6 (the user, 2026-11-30): core has no ui.asks; a wake is deliverable while Fishball is idle and
// not owner-paused, so neither an absent ui.asks nor an open card an older core still lists holds it.
for (const [label, offered] of [['no ui.asks', false], ['ui.asks with an open card', true]]) {
  row(world, 'TBW-EP-01', label, `(updated, NTW: was the todo task) ${label}: a stop wakes the in_progress task with no attachment once`, async (tb) => {
    const id = await inProgressUnattached(tb, 'card ' + offered)
    await tb.quiet()
    await tb.call('coreCards', { cards: offered ? [FIXTURE.questionCard(tb.manager)] : [], offered })
    const mark = await tb.noticeMark()
    await tb.ownerTurn()
    await wakesOf(tb, id, mark, 1)
  })
}
row(world, 'TBW-EP-02', 'unknown', 'a task whose only session is unknown (target failed) never wakes, at a stop or on the edge', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('unknown'))
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 0)
  assert.equal((await tb.task(id)).status, STATUS.inProgress, 'unknown never auto-switches')
})
row(world, 'TBW-EP-02', 'running', 'a task with a running attached session never wakes', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('running'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { running: true })
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 0)
})
// RUN (C §2 "Session state", §5): a session running by its subagents only never wakes; contrast rows wake.
for (const [label, running, runningSubagents, wakes] of [
  ['running false × runningSubagents 1 (subagents only)', false, 1, 0],
  ['running true × runningSubagents 1', true, 1, 0],
  ['running false × runningSubagents 0', false, 0, 1],
  ['running false × runningSubagents missing', false, undefined, 1],
]) {
  row(world, 'TBW-EP-05', label, 'an in_progress task whose attached session reads ' + label + ' is woken ' + wakes + ' time(s) at a Fishball stop', async (tb) => {
    const id = await tb.addOne(FIXTURE.title('run wake'))
    const s = await worker(tb)
    await tb.attach(id, s, TARGET.a.targetId)
    await setWorker(tb, s, { running, runningSubagents })
    await tb.taskWhen(id, (t) => t.sessions.find((x) => x.sessionId === s)?.state === (wakes ? SESSION_STATE.idle : SESSION_STATE.running), 'the session state')
    await tb.quiet()
    const mark = await tb.noticeMark()
    await tb.ownerTurn()
    const found = await wakesOf(tb, id, mark, wakes)
    if (wakes) assert.ok(found[0].text.includes(WAKE_TEXT.inProgress) && !found[0].text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'the in_progress text with an attachment: ' + found[0].text)
  })
}
// Updated, ST31: a todo task never holds a binding (attaching starts it; a reopened task has none), so the row uses
// an attached in_progress task whose session runs by subagents only.
row(world, 'TBW-ST-04', 'subagents end', '(updated, ST31) an attached in_progress task whose session runs by subagents only is not woken at a stop; once runningSubagents is 0 the next stop wakes it', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('subagents wake'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { running: false, runningSubagents: 1 })
  await tb.taskWhen(id, (t) => t.sessions.find((x) => x.sessionId === s)?.state === SESSION_STATE.running, 'running by subagents')
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 0)
  await setWorker(tb, s, { running: false, runningSubagents: 0 })
  await tb.taskWhen(id, (t) => t.sessions.find((x) => x.sessionId === s)?.state === SESSION_STATE.idle, 'idle again')
  await tb.quiet()
  mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 1)
})
for (const status of [STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]) {
  row(world, 'TBW-EP-03', status, 'a ' + status + ' task never wakes at a manager stop', async (tb) => {
    const id = await tb.addOne(FIXTURE.title(status))
    // No manual todo → blocked (the user's table of 2026-11-30, later revision): blocked comes from in_progress.
    if (status === STATUS.dropped) await tb.ok(TOOL.update, { id, status })
    else {
      await tb.attach(id, await worker(tb), TARGET.a.targetId)
      await tb.ok(TOOL.update, { id, status })
    }
    await tb.quiet()
    const mark = await tb.noticeMark()
    await tb.ownerTurn()
    await wakesOf(tb, id, mark, 0)
  })
}
row(world, 'TBW-EP-04', 'intercept', 'an attached session\'s turn-finished is intercepted (not delivered to Fishball); an unattached one is not; the attached report becomes lastReport and a held notice', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('return'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  const loose = await worker(tb)
  const report = FIXTURE.reportText('attached')
  const mark = await tb.noticeMark()
  const attached = await tb.call('coreTurnFinished', { target: TARGET.a, sessionId: s, outcome: FAKE_CORE.outcome.completed, text: report, eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: 1 })
  const unattached = await tb.call('coreTurnFinished', { target: TARGET.a, sessionId: loose, outcome: FAKE_CORE.outcome.completed, text: FIXTURE.reportText('loose'), eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: 1 })
  assert.equal(attached.to, PLUGIN_ID, 'intercepted: ' + json(attached))
  assert.equal(unattached.to, FAKE_CORE.fishball, 'core\'s ordinary handling: ' + json(unattached))
  const t = await tb.taskWhen(id, (x) => x.sessions.find((y) => y.sessionId === s)?.lastReport?.text === report, 'the binding\'s lastReport')
  assert.ok(t)
  await tb.quiet()
  assert.ok((await tb.notices(mark)).some((n) => n.wake === false && String(n.text).includes(report)), 'a held notice carries the report as data')
})
// D (the user, 2026-11-30): changed from "blocks the todo task": an expired todo task stays todo, gets one notice
// "stays todo (routine expired; it no longer wakes you)" and no further wakes.
row(world, 'TBW-ST-03', 'expiry', 'a routine that expires leaves the todo task todo (wake expired), sends exactly one expiry notice ("stays todo …"), and the task is never woken (NTW: not before the expiry either)', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('expiry'))
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ok(TOOL.routine, { taskId: id, minIntervalSeconds: FIXTURE.routineSeconds, durationSeconds: FIXTURE.routineSeconds })
  const t = await tb.taskWhen(id, (x) => x.wake?.state === WAITING.expiredState, 'expired')
  assert.equal(t.status, STATUS.todo, 'todo stays todo')
  await sleep(FIXTURE.routineSeconds * MS_PER_SECOND + WAIT.expiryMarginMs)
  const blockedMark = await tb.noticeMark()
  await tb.ownerTurn()
  await tb.ownerTurn()
  const naming = await tb.noticesOf(id, mark)
  const isWake = (n) => String(n.text).includes(WAKE_TEXT.todo) || String(n.text).includes(WAKE_TEXT.inProgress)
  const expiry = naming.filter((n) => !isWake(n))
  assert.equal(expiry.length, 1, 'exactly one expiry notice: ' + json(naming.map((n) => n.text)))
  assert.ok(String(expiry[0].text).includes(EXPIRY.stays(STATUS.todo)), 'the notice line: ' + expiry[0].text)
  await wakesOf(tb, id, blockedMark, 0)
  assert.equal((await tb.task(id)).status, STATUS.todo)
})

// ================================================================= NTW: a todo task never wakes Fishball
// (the user, 2026-12-02). Contrasts use an in_progress task with no attachment in the same world and the same stops.
/** NTW: the todo task's wake view in taskboard_read and the board view. */
async function assertNotActionable(tb, id) {
  const view = (await tb.board()).tasks.find((t) => t.id === id)
  for (const [name, t] of [['read', await tb.task(id)], ['board', view]]) {
    assert.equal(t.status, STATUS.todo, name + ' status: ' + json(t.status))
    assert.equal(t.wake?.state, NTW.wakeState.notActionable, name + ' wake: ' + json(t.wake))
  }
}
/** NTW: `stops` owner turns (each a distinct ordinary manager stop). */
async function stops(tb, count) { for (let i = 0; i < count; i += 1) await tb.ownerTurn() }
const STOPS = 3
row(world, 'TBW-NT-01', 'no routine', 'a todo task with no routine: no wake at its creation (the edge), none at ' + STOPS + ' later manager stops, none after a title edit; wake.state not-actionable in read and board', async (tb) => {
  const mark = await tb.noticeMark()
  const id = await tb.addOne(FIXTURE.title('todo never'))
  await tb.quiet()
  await wakesOf(tb, id, mark, 0)
  await stops(tb, STOPS)
  await tb.ok(TOOL.update, { id, title: FIXTURE.title('todo renamed') })
  await tb.quiet()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 0)
  await assertNotActionable(tb, id)
})
// NTW DT: routine (gate open / reopened by its timer / closed) × status; a todo task is never woken, an in_progress task
// with no attachment is woken while its gate is open. [label, routine, gate open: the in_progress contrast is ≥ 1 wake
// since the case began when open; when the gate is closed (its creation wake spent 1/day or started the 1 h interval)
// it gets none after the routine is set]
const ROUTINE_ROWS = Object.freeze([
  ['daily large, unlimited (gates open)', { maxWakesPerDay: ROUTINE.largeDaily, unlimited: true }, true],
  ['interval 1 s, unlimited (the timer reopens the gate)', { minIntervalSeconds: FIXTURE.routineSeconds, unlimited: true }, true],
  ['1/day, unlimited', { maxWakesPerDay: ROUTINE.oneADay, unlimited: true }, false],
  ['1 h interval, unlimited', { minIntervalSeconds: ROUTINE.hourSeconds, unlimited: true }, false],
])
for (const [label, routine, open] of ROUTINE_ROWS) {
  row(world, 'TBW-NT-02', label, 'a todo task with routine ' + label + ': no wake when the routine is set (an edge), past the routine\'s timer, or at ' + STOPS + ' manager stops; wake.state not-actionable; today.used stays 0; contrast: an in_progress task with no attachment and the same routine is woken ' + (open ? 'at least once' : 'no more after the routine is set (its gate closed)'), async (tb) => {
    const mark = await tb.noticeMark()
    const todo = await tb.addOne(FIXTURE.title('todo routine'))
    const prog = await inProgressUnattached(tb, 'progress routine')
    await tb.ok(TOOL.routine, { taskId: todo, ...routine })
    await tb.ok(TOOL.routine, { taskId: prog, ...routine })
    await tb.quiet()
    const progMark = await tb.noticeMark()
    await sleep(FIXTURE.routineSeconds * MS_PER_SECOND + WAIT.expiryMarginMs)
    await stops(tb, STOPS)
    await wakesOf(tb, todo, mark, 0)
    await assertNotActionable(tb, todo)
    assert.equal((await tb.task(todo)).routine?.today?.used, 0, 'a todo task debits no wake: ' + json((await tb.task(todo)).routine))
    const progWakes = wakeNotices(await tb.noticesOf(prog, open ? mark : progMark)).length
    assert.ok(open ? progWakes >= 1 : progWakes === 0, 'contrast: the in_progress task is woken as its gate allows: ' + progWakes)
  })
}
row(world, 'TBW-NT-03', 'todo → in_progress', 'ST: a todo task is not woken at a stop; once a session is attached (in_progress) and detached (nothing attached, nothing running) the next stop wakes it with the in_progress text', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('todo then progress'))
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 0)
  const { bindingId } = await tb.attach(id, await worker(tb), TARGET.a.targetId)
  assert.equal((await tb.task(id)).status, STATUS.inProgress, 'attach starts it')
  mark = await tb.noticeMark()
  await tb.ok(TOOL.detach, { taskId: id, bindingId })
  await tb.quiet()
  await tb.ownerTurn()
  const found = wakeNotices(await tb.noticesOf(id, mark))
  assert.ok(found.length >= 1, 'the in_progress task wakes: ' + json(found.map((n) => n.text)))
  assert.ok(found.every((n) => n.text.includes(WAKE_TEXT.inProgress) && !n.text.includes(WAKE_TEXT.todo)), 'the in_progress text only: ' + json(found.map((n) => n.text)))
  assert.equal((await tb.task(id)).wake?.state === NTW.wakeState.notActionable, false, 'an eligible in_progress task is not not-actionable')
})
row(world, 'TBW-NT-04', 'resume', 'ST: a todo task created while Fishball is paused by the owner\'s Stop is not woken when Resume clears the pause, nor at a later stop', async (tb) => {
  await tb.ownerStop()
  assert.ok((await tb.read()).paused, 'precondition: paused')
  const mark = await tb.noticeMark()
  const id = await tb.addOne(FIXTURE.title('todo paused'))
  await tb.quiet()
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 0)
})