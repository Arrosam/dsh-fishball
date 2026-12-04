// System wake regressions: eligible episodes, owner Stop, unknown/closed partitions, bound
// returns and legacy routine gates. Selective v2 Todo version and merged-stop coverage lives
// in acceptance-task-flow.test.mjs.
import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { EXPIRY, FAKE_CORE, FIXTURE, MS_PER_SECOND, NTW, PLUGIN_ID, PROJECT, ROUTE, ROUTINE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAITING, WAKE_ENTRY, WAKE_TEXT } from './system/constants.mjs'
import { statusChange, inProgressUnattached, row, setWorker, worker } from './system/cases.mjs'
import { closedTask, reopen, reopenBodyOf } from './system/owner.mjs'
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
  const todo = await tb.addOne(FIXTURE.title('wake todo'))
  const prog = await inProgressUnattached(tb, 'wake progress')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const notices = wakeNotices(await tb.notices(mark))
  assert.ok(notices.length >= 1, 'a wake notice: ' + json(notices))
  for (const n of notices) assert.equal(n.pluginId, PLUGIN_ID)
  const progText = notices.filter((n) => n.text.includes(prog)).at(-1)?.text ?? ''
  assert.equal(entryCount(progText, prog), 1, 'one entry for the in_progress task: ' + progText)
  assert.ok(progText.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'in_progress with no attachment: ' + progText)
  // V3: the entry reads "- Task <id> "<title>" (<status>):" with no percent anywhere.
  const t = await tb.task(prog)
  assert.ok(progText.includes(WAKE_ENTRY.head(prog, t.title, STATUS.inProgress)), 'the entry head: ' + progText)
  assert.ok(!progText.includes(WAKE_ENTRY.percent), 'no percent: ' + progText)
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
row(world, 'TBW-ST-01', 'notice-run turns', 'a Task Board-only turn does not recursively nudge unchanged work; a new owner turn still does', async (tb) => {
  const id = await inProgressUnattached(tb, 'chain')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreBudget', { turns: 2 })
  await tb.ownerTurn()
  await tb.quiet()
  const stops = (await tb.call('turnEnds', { sessionId: tb.manager })).length - ends
  const wakes = wakeNotices(await tb.noticesOf(id, mark))
  assert.equal(stops, 2, 'the owner turn and one board-started turn both settled')
  assert.equal(wakes.length, 1, 'the board-only turn must not start another nudge')
  assert.equal(wakes[0].startedTurn, true)
  await tb.call('coreBudget', { turns: 0 })
  const nextMark = await tb.noticeMark()
  await tb.ownerTurn()
  const [next] = await wakesOf(tb, id, nextMark, 1)
  assert.notEqual(next.dedupeKey, wakes[0].dedupeKey, 'a genuinely new owner stop has its own dedupe key')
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
  row(world, 'TBW-EP-03', status, 'a ' + status + ' task without a resolved condition never wakes at a manager stop', async (tb) => {
    const id = await tb.addOne(FIXTURE.title(status))
    // No manual todo → blocked (the user's table of 2026-11-30, later revision): blocked comes from in_progress.
    if (status === STATUS.dropped) await tb.ok(TOOL.update, statusChange(id, status))
    else {
      await tb.attach(id, await worker(tb), TARGET.a.targetId)
      await tb.ok(TOOL.update, statusChange(id, status))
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
// ================================================================= V3: folder edits and unlocked blocks are no wake
// (docs/design/taskboard-v3/README.md "Wake vs reminder", the lead's contract "Wakes").
row(world, 'TBW-V3-01', 'move and rename', 'an already woken in_progress task moved to another Project, then that Project renamed: neither edit wakes Fishball', async (tb) => {
  const [a, b] = [await tb.createProject(FIXTURE.name('wake from')), await tb.createProject(FIXTURE.name('wake to'))]
  const id = await tb.addOne(FIXTURE.title('woken'), {}, a.id)
  const { bindingId } = await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.detach, { taskId: id, bindingId })
  await tb.quiet()
  const mark = await tb.noticeMark()
  assert.equal((await tb.move(id, b.id))?.ok, true)
  await tb.quiet()
  await tb.ok(TOOL.project, { action: PROJECT.action.rename, id: b.id, name: FIXTURE.name('wake renamed') })
  await tb.quiet()
  await wakesOf(tb, id, mark, 0)
})
row(world, 'TBW-V3-02', 'unlocked block', 'a dependency-blocked task unlocked by its dependency\'s done starts no turn by itself (not at the edge, not at a later stop); a wake that happens anyway carries it as context', async (tb) => {
  const prerequisite = await tb.addOne(FIXTURE.title('dependency'))
  const s = await worker(tb, { running: true })
  await tb.attach(prerequisite, s, TARGET.a.targetId)
  const waiting = await inProgressUnattached(tb, 'unlocked')
  await tb.ok(TOOL.update, { id: waiting, status: STATUS.blocked, block: { reason: 'fbtest wait for the dependency', hook: { kind: 'dependency', taskId: prerequisite } } })
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ok(TOOL.update, { id: prerequisite, status: STATUS.done })
  await tb.taskWhen(waiting, (t) => t.status === STATUS.blocked && Boolean(t.block?.unlockedAt), 'the done dependency unlocks the block in place')
  await tb.quiet()
  await tb.ownerTurn()
  await wakesOf(tb, waiting, mark, 0)
  const later = await tb.noticeMark()
  const other = await inProgressUnattached(tb, 'independent wake')
  await tb.quiet()
  const carried = wakeNotices(await tb.notices(later)).filter((n) => n.text.includes(other))
  assert.ok(carried.length >= 1 && carried.some((n) => n.text.includes(waiting)), 'the independent wake carries the unlocked task: ' + json(carried.map((n) => n.text)))
})

row(world, 'TBW-V3-03', 'edits are not new work', 'an in_progress task woken at an owner stop, then retitled, given a note and moved: the next Task Board-only stop (a board turn started by another task\'s reopen) does not wake it again', async (tb) => {
  const id = await inProgressUnattached(tb, 'edited after wake')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 1)
  const p = await tb.createProject(FIXTURE.name('edited wake'))
  await tb.ok(TOOL.update, { id, title: FIXTURE.title('edited title'), note: FIXTURE.title('edited note') })
  assert.equal((await tb.move(id, p.id))?.ok, true)
  const other = await closedTask(tb, 'board turn source', STATUS.done)
  await tb.quiet()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  const before = await tb.noticeMark()
  await tb.call('coreBudget', { turns: 1 })
  assert.equal((await reopen(tb, await reopenBodyOf(tb, other))).status, ROUTE.status.ok)
  await tb.quiet()
  await tb.call('coreBudget', { turns: 0 })
  assert.equal((await tb.call('turnEnds', { sessionId: tb.manager })).length - ends, 1, 'precondition: one board-started turn settled')
  const notices = await tb.notices(before)
  const reopenAt = notices.findIndex((n) => n.wake === true && String(n.text).includes(other))
  assert.ok(reopenAt >= 0 && notices[reopenAt].startedTurn, 'the reopen wake started the board turn: ' + json(notices.map((n) => n.text)))
  assert.deepEqual(wakeNotices(notices.slice(reopenAt + 1)).filter((n) => n.text.includes(id)).map((n) => n.text), [], 'the board-only stop does not re-wake the edited task')
})
