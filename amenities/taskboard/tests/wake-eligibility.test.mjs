// Wake eligibility (C §5, NTW, PW, V3): the owner's Stop and Resume, session states and statuses that never wake, an
// attached session's return, todo tasks, folder edits and unlocked blocks; its own world so its 30 s gaps run beside
// wake-delivery.test.mjs.
import assert from 'node:assert/strict'
import { FAKE_CORE, FIXTURE, NTW, PLUGIN_ID, PROJECT, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAKE_ENTRY, WAKE_TEXT } from './system/constants.mjs'
import { assertWakeView, assertWakes, inProgressUnattached, inputs, row, sessionOf, setWorker, unlockedBlocked, worker } from './system/cases.mjs'
import { failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-wake-eligibility')

// TBO-ST-12 (owner-action-delivery) shows ui.asks holds no wake and Resume releases a held one.
row(world, 'TBW-ST-02', 'owner Stop and Resume', '(updated, NTW) an owner Stop of Fishball latches pause: an edit of an in_progress task with no attachment wakes nothing; Resume (POST settings {resume: true}) clears the pause; at the next stop that task wakes and a todo task created while paused does not', async (tb) => {
  const id = await inProgressUnattached(tb, 'stop')
  await tb.quiet()
  await tb.ownerStop()
  await tb.quiet()
  assert.ok((await tb.read()).paused, 'paused after the owner Stop: ' + json((await tb.read()).paused))
  const mark = await tb.noticeMark()
  const todo = await tb.addOne(FIXTURE.title('todo paused'))
  await tb.ok(TOOL.update, { id, title: FIXTURE.title('renamed while paused') })
  await tb.quiet()
  await assertWakes(tb, id, mark, 0)
  const r = await tb.post(ROUTE.settings, { resume: true })
  assert.equal(r.status, ROUTE.status.ok, r.text)
  assert.equal((await tb.read()).paused, null, 'Resume clears the pause')
  await tb.quiet()
  await tb.ownerTurn()
  assert.ok((await tb.wakesOf(id, mark)).length >= 1, 'the in_progress task wakes once the pause is cleared')
  await assertWakes(tb, todo, mark, 0)
})
row(world, 'TBW-EP-02', 'unknown', 'a task whose only session is unknown (target failed) never wakes, at a stop or on the edge', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('unknown'))
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 0)
  assert.equal((await tb.task(id)).status, STATUS.inProgress, 'unknown never auto-switches')
})
// RUN (C §2 "Session state", §5): one stop decides every input at once; each task is named by its own entry, so a
// wrongly eligible input would appear in that stop's notice. Every status × session-state cell: unit wake WK-DT-01; how
// running / runningSubagents read: board TBS-ST-07. Then TBW-ST-04: the subagents-only session's runningSubagents drops
// to 0 and the next stop wakes that task.
const SESSION_INPUTS = Object.freeze([
  ['running (TBW-EP-02)', { running: true }, 0],
  ['running false × runningSubagents 1 (subagents only)', { running: false, runningSubagents: 1 }, 0],
  ['running false × runningSubagents missing', { running: false }, 1],
])
row(world, 'TBW-EP-05', 'session table', '(with TBW-EP-02 running, TBW-EP-03, TBW-ST-04) at one Fishball stop: an in_progress task whose attached session reads ' + SESSION_INPUTS.map(([label, , wakes]) => label + ' → ' + wakes).join(', ') + ' wake(s), the woken one with the attached in_progress text; then the subagents-only session\'s runningSubagents reads 0 and the next stop wakes that task', async (tb) => {
  const sessions = []
  for (const [label, summary, wakes] of SESSION_INPUTS) {
    const id = await tb.addOne(FIXTURE.title('run wake'))
    // Listed in its state before the attach, so a running input is never idle on the board for a moment.
    const s = await worker(tb, summary)
    await tb.attach(id, s, TARGET.a.targetId)
    await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === (wakes ? SESSION_STATE.idle : SESSION_STATE.running), label + ': the session state')
    sessions.push([label, id, s, wakes])
  }
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await inputs(sessions, async (label, id, s, wakes) => {
    const found = await assertWakes(tb, id, mark, wakes)
    if (wakes) assert.ok(found[0].text.includes(WAKE_TEXT.inProgress) && !found[0].text.includes(WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment), 'the in_progress text with an attachment: ' + found[0].text)
  })
  const [, subagentsOnly, s] = sessions[1]
  await setWorker(tb, s, { running: false, runningSubagents: 0 })
  await tb.taskWhen(subagentsOnly, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle, 'TBW-ST-04: idle again')
  await tb.quiet()
  mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, subagentsOnly, mark, 1)
})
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
// NTW (the user, 2026-12-02; PW keeps it for a todo task with no owner instruction): a todo task never wakes Fishball.
row(world, 'TBW-NT-03', 'todo → in_progress', 'ST: a todo task is not woken at a stop (wake.state not-actionable in read and board; TBPICK-NUDGE-DT: nor at its creation or edit); once a session is attached (in_progress) and detached (nothing attached, nothing running) the next stop wakes it with the in_progress text', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('todo then progress'))
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, id, mark, 0)
  await assertWakeView(tb, id, STATUS.todo, NTW.wakeState.notActionable)
  const { bindingId } = await tb.attach(id, await worker(tb), TARGET.a.targetId)
  assert.equal((await tb.task(id)).status, STATUS.inProgress, 'attach starts it')
  mark = await tb.noticeMark()
  await tb.ok(TOOL.detach, { taskId: id, bindingId })
  await tb.quiet()
  await tb.ownerTurn()
  const found = await tb.wakesOf(id, mark)
  assert.ok(found.length >= 1, 'the in_progress task wakes: ' + json(found.map((n) => n.text)))
  assert.ok(found.every((n) => n.text.includes(WAKE_TEXT.inProgress) && !n.text.includes(WAKE_TEXT.todo)), 'the in_progress text only: ' + json(found.map((n) => n.text)))
  assert.equal((await tb.task(id)).wake?.state === NTW.wakeState.notActionable, false, 'an eligible in_progress task is not not-actionable')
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
  await assertWakes(tb, id, mark, 0)
})
row(world, 'TBW-V3-02', 'unlocked block', '(updated, PW R1 b: was "starts no turn by itself") a dependency-blocked task unlocked by its dependency\'s done wakes Fishball on its own by the next stop: an entry "- Task <id> "<title>" (blocked):" with the blocked text; its wake.state is due in read and board', async (tb) => {
  const mark = await tb.noticeMark()
  const id = await unlockedBlocked(tb, 'unlocked')
  await tb.quiet()
  await tb.ownerTurn()
  const t = await tb.task(id)
  const own = (await tb.wakesOf(id, mark)).filter((n) => n.text.includes(WAKE_ENTRY.head(id, t.title, STATUS.blocked)))
  assert.ok(own.length >= 1 && own.every((n) => n.text.includes(WAKE_TEXT.blocked)), 'a wake with its blocked entry: ' + json(own.map((n) => n.text)))
  await assertWakeView(tb, id, STATUS.blocked, NTW.wakeState.due)
})
// TBW-V3-03 (edits are not new work: a board-only stop did not re-wake an edited task) was withdrawn with PW R2: every
// completed stop re-wakes standing work (TBW-ST-01), so there is no "unchanged" suppression left to test.
