// System rows of waking Fishball (C §5, §6 expiry, §7 returns): one notice per evaluation with one
// entry per eligible task and the fixed texts, the uncapped task woken at every distinct ordinary
// manager stop and never twice for one, the owner's Stop latch, the question-card hold, the unknown and
// closed partitions, interception of attached returns, and routine expiry. See system/USE-CASES.md (TBW-*).
import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { EXPIRY, FAKE_CORE, FIXTURE, MS_PER_SECOND, PLUGIN_ID, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAITING, WAKE_TEXT } from './system/constants.mjs'
import { row, setWorker, worker } from './system/cases.mjs'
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

row(world, 'TBW-UC-01', 'one notice', 'two eligible tasks created while Fishball is idle are woken by notices with one entry each and the fixed texts (todo; in_progress with no attachment)', async (tb) => {
  const mark = await tb.noticeMark()
  const todo = await tb.addOne(FIXTURE.title('wake todo'))
  const s = await worker(tb)
  const prog = await tb.addOne(FIXTURE.title('wake progress'))
  const { bindingId } = await tb.attach(prog, s, TARGET.a.targetId)
  await tb.ok(TOOL.detach, { taskId: prog, bindingId })
  await tb.quiet()
  const notices = wakeNotices(await tb.notices(mark))
  assert.ok(notices.length >= 1, 'a wake notice: ' + json(notices))
  for (const n of notices) assert.equal(n.pluginId, PLUGIN_ID)
  const todoText = notices.find((n) => n.text.includes(todo))?.text ?? ''
  assert.equal(entryCount(todoText, todo), 1, 'one entry for the todo task: ' + todoText)
  assert.ok(todoText.includes(WAKE_TEXT.todo), 'the todo instruction: ' + todoText)
  const progText = notices.filter((n) => n.text.includes(prog)).at(-1)?.text ?? ''
  assert.ok(progText.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'in_progress with no attachment: ' + progText)
})
row(world, 'TBW-UC-01', 'same evaluation', 'tasks eligible at the same manager stop share one notice, one entry per task', async (tb) => {
  const [a, b] = [await tb.addOne(FIXTURE.title('pair a')), await tb.addOne(FIXTURE.title('pair b'))]
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const both = wakeNotices(await tb.notices(mark)).filter((n) => n.text.includes(a) && n.text.includes(b))
  assert.equal(both.length, 1, 'one notice with both: ' + json((await tb.notices(mark)).map((n) => n.text)))
  assert.deepEqual([entryCount(both[0].text, a), entryCount(both[0].text, b)], [1, 1])
})
row(world, 'TBW-ST-01', 'uncapped', 'an uncapped eligible task wakes again at every distinct ordinary manager stop (two turns, two wakes)', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('uncapped'))
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 1)
  mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 1)
})
row(world, 'TBW-ST-01', 'notice-run turns', 'a woken turn that ends wakes the uncapped task once more per stop, never twice for the same stop', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('chain'))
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
row(world, 'TBW-ST-02', 'owner stop', 'an owner Stop of Fishball latches pause: later stops deliver nothing until the owner\'s next message', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('stop'))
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
  row(world, 'TBW-EP-01', label, `${label}: a stop wakes the todo task once`, async (tb) => {
    const id = await tb.addOne(FIXTURE.title('card ' + offered))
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
row(world, 'TBW-ST-03', 'expiry', 'a routine that expires leaves the todo task todo (wake expired), sends exactly one expiry notice ("stays todo …"), and the task no longer wakes', async (tb) => {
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
