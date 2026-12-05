// System wake regressions: eligible episodes, owner Stop, unknown/closed partitions, bound
// returns and legacy routine gates. Selective v2 Todo version and merged-stop coverage lives
// in acceptance-task-flow.test.mjs. PW (the owner's persistent-wake decision of 2026-12-05): a standing condition wakes
// again after every completed Fishball turn, at least WAKE_GAP_MS after the previous wake (tb.ownerTurn waits out the
// gap; its boundaries are scheduler rows in wake-persist.test.mjs).
import assert from 'node:assert/strict'
import { sleep } from 'fishball-test-helpers/wait'
import { DSH, FAKE_CORE, FIXTURE, NTW, PLUGIN_ID, PROJECT, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, TURN_END, WAKE_ENTRY, WAKE_GAP_MS, WAKE_TEXT } from './system/constants.mjs'
import { assertWakeView, statusChange, inProgressUnattached, row, sessionOf, setWorker, unlockedBlocked, worker } from './system/cases.mjs'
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
// PW R1 a b, R2, R3 (the owner's bug report of 2026-12-05): the turn that only handled a board wake is a stop too.
row(world, 'TBW-ST-01', 'notice-run turns', '(updated, PW: the reported bug) an unattended in_progress task and an unlocked blocked task: the owner turn wakes Fishball naming both; the board-started turn that only handled that wake ends inside the gap, so the board wakes again at the gap with a new key, naming both; no third wake without another stop', async (tb) => {
  const prog = await inProgressUnattached(tb, 'chain')
  const blocked = await unlockedBlocked(tb, 'chain blocked')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreBudget', { turns: 1 })
  await tb.ownerTurn()
  await tb.wakesUntil(prog, mark, 2)
  await tb.quiet()
  const stops = (await tb.call('turnEnds', { sessionId: tb.manager })).length - ends
  assert.equal(stops, 2, 'the owner turn and one board-started turn both settled')
  const [prior, title] = [await tb.task(prog), (await tb.task(blocked)).title]
  const wakes = wakeNotices(await tb.noticesOf(prog, mark))
  assert.equal(wakes.length, 2, 'one wake per stop: ' + json(wakes.map((n) => n.text)))
  assert.deepEqual(wakes.map((n) => n.startedTurn), [true, false], 'the first wake started the board turn; the second found no budget')
  assert.notEqual(wakes[1].dedupeKey, wakes[0].dedupeKey, 'a new dedupe key')
  for (const n of wakes) {
    assert.ok(n.text.includes(WAKE_ENTRY.head(prog, prior.title, STATUS.inProgress)) && n.text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'the in_progress entry: ' + n.text)
    assert.ok(n.text.includes(WAKE_ENTRY.head(blocked, title, STATUS.blocked)) && n.text.includes(WAKE_TEXT.blocked), 'the unlocked blocked entry: ' + n.text)
  }
})
// PW R1 (the owner, 2026-12-05): the chain runs on the woken turns alone. Test data: the fake core starts a turn for the
// first CHAIN.wokenTurns wakes; the wake after them finds no budget, so it is the last stop's wake.
const CHAIN = Object.freeze({ wokenTurns: 2 })
row(world, 'TBW-ST-05', 'woken turns only', 'an in_progress task whose attached session is idle: after one owner turn, every quickly ending woken turn is followed by a new wake (new dedupe key) at least WAKE_GAP_MS after the previous one, with no owner input in between', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('attached chain'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle, 'the attached session is idle')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const ownerMessages = async () => (await tb.call('userTexts', { sessionId: tb.manager })).filter((m) => m.kind === DSH.userKind).length
  const owned = await ownerMessages()
  await tb.call('coreBudget', { turns: CHAIN.wokenTurns })
  await tb.ownerTurn()
  for (let count = 2; count <= CHAIN.wokenTurns + 1; count += 1) await tb.wakesUntil(id, mark, count)
  await tb.quiet()
  const wakes = wakeNotices(await tb.noticesOf(id, mark))
  assert.deepEqual(wakes.map((n) => n.startedTurn), [...Array(CHAIN.wokenTurns).fill(true), false], 'one wake per stop: ' + json(wakes.map((n) => n.text)))
  assert.equal(await ownerMessages() - owned, 1, 'the owner spoke once, before the chain')
  assert.equal(new Set(wakes.map((n) => n.dedupeKey)).size, wakes.length, 'a new dedupe key per wake')
  for (const [i, n] of wakes.entries()) {
    assert.ok(n.text.includes(WAKE_TEXT.inProgress) && !n.text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'the attached in_progress text: ' + n.text)
    if (i > 0) assert.ok(n.at - wakes[i - 1].at >= WAKE_GAP_MS, 'spaced by the gap: ' + (n.at - wakes[i - 1].at) + ' ms')
  }
})
// PW R2 d (the lead, 2026-12-05): a manager turn's start drops a held, not yet used stop. Contrast: TBW-ST-01 notice-run
// turns (a completed turn inside the gap, no later turn, wakes at the gap).
row(world, 'TBW-ST-06', 'new turn drops a held stop', 'an unattended in_progress task: right after a wake, a completed owner turn inside the gap holds its stop; another turn starts inside the gap and ends in error: no wake at the gap end; the next completed owner turn wakes once', async (tb) => {
  const id = await inProgressUnattached(tb, 'dropped stop')
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  const [first] = await wakesOf(tb, id, mark, 1)
  mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.turnNow()
  await tb.failedTurn()
  assert.ok(Date.now() - first.at < WAKE_GAP_MS, 'precondition: both turns ended inside the gap')
  assert.deepEqual((await tb.call('turnEnds', { sessionId: tb.manager })).slice(ends).map((e) => e.kind), [TURN_END.completed, TURN_END.error], 'precondition: completed, then error')
  await tb.wakeGap()
  await tb.quiet()
  await wakesOf(tb, id, mark, 0)
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 1)
})
// R3 (review fishball-taskboard-v2 P2 "Superseded stop can wake after a failed turn", relayed by the lead 2026-12-06):
// a stop whose evaluation is still pending (its inventory refresh is slow) is superseded by the next turn's start like
// a held one; when that turn fails, the late refresh must not bring the old stop back.
row(world, 'R3-P2-stop', 'superseded delayed stop', 'an unattended in_progress task, the gap elapsed: turn A completes while its stop\'s inventory read (sessions_list) is held; turn B then starts and ends in error; the held read let go: no wake; the next completed owner turn (C) wakes once', async (tb) => {
  const id = await inProgressUnattached(tb, 'superseded stop')
  await tb.quiet()
  await tb.wakeGap()
  const mark = await tb.noticeMark()
  const ends = (await tb.call('turnEnds', { sessionId: tb.manager })).length
  await tb.call('coreListHold', { value: true })
  try {
    await tb.turnNow()
    assert.ok(await tb.call('coreListHeld') > 0, 'precondition: turn A\'s stop waits on a held inventory read')
    await tb.failedTurn()
    assert.deepEqual((await tb.call('turnEnds', { sessionId: tb.manager })).slice(ends).map((e) => e.kind), [TURN_END.completed, TURN_END.error], 'precondition: A completed, then B failed')
  } finally {
    await tb.call('coreListHold', { value: false })
  }
  await tb.quiet()
  await wakesOf(tb, id, mark, 0)
  await tb.ownerTurn()
  await wakesOf(tb, id, mark, 1)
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
// (the user, 2026-12-02; PW keeps it for a todo task with no owner instruction). Contrasts use an in_progress task with
// no attachment in the same world and the same stops.
const assertNotActionable = (tb, id) => assertWakeView(tb, id, STATUS.todo, NTW.wakeState.notActionable)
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
row(world, 'TBW-V3-02', 'unlocked block', '(updated, PW R1 b: was "starts no turn by itself") a dependency-blocked task unlocked by its dependency\'s done wakes Fishball on its own by the next stop: an entry "- Task <id> "<title>" (blocked):" with the blocked text; its wake.state is due in read and board', async (tb) => {
  const mark = await tb.noticeMark()
  const id = await unlockedBlocked(tb, 'unlocked')
  await tb.quiet()
  await tb.ownerTurn()
  const t = await tb.task(id)
  const own = wakeNotices(await tb.noticesOf(id, mark)).filter((n) => n.text.includes(WAKE_ENTRY.head(id, t.title, STATUS.blocked)))
  assert.ok(own.length >= 1 && own.every((n) => n.text.includes(WAKE_TEXT.blocked)), 'a wake with its blocked entry: ' + json(own.map((n) => n.text)))
  await assertWakeView(tb, id, STATUS.blocked, NTW.wakeState.due)
})
// TBW-V3-03 (edits are not new work: a board-only stop did not re-wake an edited task) was withdrawn with PW R2: every
// completed stop re-wakes standing work (TBW-ST-01), so there is no "unchanged" suppression left to test.
