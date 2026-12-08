// Wake eligibility (C §5, NTW, PW, V3; v4 §5.1): the owner's Stop and Resume, running sessions, an attached session's
// return, the creation statuses (v4: no passive todo), folder edits, the unlocked block's view and watching tasks
// (armed quiet, fired wakes); its own world so its 30 s gaps run beside wake-delivery.
import assert from 'node:assert/strict'
import { FAKE_CORE, FIXTURE, KIND, NTW, PLUGIN_ID, PROJECT, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAKE_ENTRY, WATCH, WATCH_WAKE } from './system/constants.mjs'
import { assertWakeView, assertWakes, inProgressUnattached, inputs, row, sessionOf, setWorker, unlockedBlocked, worker } from './system/cases.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-wake-eligibility')
const attachedText = (n) => WAKE_ENTRY.attached(n.text)

// ui.asks and a held wake at Resume: owner-action-delivery TBO-ST-12.
row(world, 'TBW-ST-02', 'owner Stop and Resume', '(updated, v4) an owner Stop latches pause: an edit of unattended in_progress work and a task created in_progress wake nothing; Resume clears the pause; the next stop wakes both (no passive status) but not a task created blocked on a pending hook', async (tb) => {
  const id = await inProgressUnattached(tb, 'stop')
  await tb.quiet()
  await tb.ownerStop()
  await tb.quiet()
  assert.ok((await tb.read()).paused)
  const mark = await tb.noticeMark()
  const fresh = await tb.addOne(FIXTURE.title('created while paused'))
  const held = await tb.addBlocked(FIXTURE.title('blocked while paused'))
  await tb.ok(TOOL.update, { id, title: FIXTURE.title('renamed while paused') })
  await tb.quiet()
  await inputs([['edited', id], ['created', fresh]], (label, x) => assertWakes(tb, x, mark, 0))
  assert.equal((await tb.post(ROUTE.settings, { resume: true })).status, ROUTE.status.ok)
  assert.equal((await tb.read()).paused, null)
  await tb.quiet()
  await tb.ownerTurn()
  for (const x of [id, fresh]) assert.ok((await tb.wakesOf(x, mark)).length >= 1, x + ' wakes after Resume')
  await assertWakes(tb, held, mark, 0)
})
// RUN (C §2, §5): one stop decides every input. Unknown and every status × state cell: unit WK-DT-01; how running /
// runningSubagents read: board TBS-ST-07.
const SESSION_INPUTS = Object.freeze([['running', { running: true }, 0], ['subagents only', { running: false, runningSubagents: 1 }, 0], ['idle', { running: false }, 1]])
row(world, 'TBW-EP-05', 'running sessions', 'at one stop an in_progress task whose attached session is running or runs subagents only does not wake, an idle one wakes with the attached text; once the subagents end the next stop wakes that task (TBW-ST-04)', async (tb) => {
  const sessions = []
  for (const [label, summary, wakes] of SESSION_INPUTS) {
    const id = await tb.addOne(FIXTURE.title('run wake'))
    const s = await worker(tb, summary) // listed before the attach, so a running input is never idle for a moment
    await tb.attach(id, s, TARGET.a.targetId)
    await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === (wakes ? SESSION_STATE.idle : SESSION_STATE.running), label)
    sessions.push([label, id, s, wakes])
  }
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await inputs(sessions, async (label, id, s, wakes) => assert.ok((await assertWakes(tb, id, mark, wakes)).every(attachedText)))
  const [, subagentsOnly, s] = sessions[1]
  await setWorker(tb, s, { running: false, runningSubagents: 0 })
  await tb.taskWhen(subagentsOnly, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle, 'idle again')
  await tb.quiet()
  mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, subagentsOnly, mark, 1)
})
row(world, 'TBW-EP-04', 'intercept', 'an attached session\'s turn-finished is intercepted (an unattached one is not): its report becomes lastReport and a held (wake:false) notice', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('return'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  const report = FIXTURE.reportText('attached')
  const mark = await tb.noticeMark()
  const finished = async (sessionId, text) => (await tb.call('coreTurnFinished', { target: TARGET.a, sessionId, outcome: FAKE_CORE.outcome.completed, text, eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: 1 })).to
  assert.deepEqual([await finished(s, report), await finished(await worker(tb), FIXTURE.reportText('loose'))], [PLUGIN_ID, FAKE_CORE.fishball])
  await tb.taskWhen(id, (x) => sessionOf(x, s)?.lastReport?.text === report, 'the binding\'s lastReport')
  await tb.quiet()
  assert.ok((await tb.notices(mark)).some((n) => n.wake === false && String(n.text).includes(report)))
})
// v4 (the owner, 2026-12-09, superseding NTW's "a todo task never wakes Fishball"): every task is created in_progress or
// blocked; one created in_progress and never attached wakes at the next stop, one created blocked on a pending hook is quiet.
row(world, 'TBW-NT-03', 'creation status', '(rewritten, v4) a task created in_progress and never attached reads wake.state due and the next stop wakes it with the unattended in_progress entry; a task created blocked on a pending time hook is not woken', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('created in progress'))
  const held = await tb.addBlocked(FIXTURE.title('created blocked'))
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakeView(tb, id, STATUS.inProgress, NTW.wakeState.due)
  const found = await tb.wakesOf(id, mark)
  assert.ok(found.length >= 1 && found.every((n) => WAKE_ENTRY.unattended(WAKE_ENTRY.ofTask(n.text, id).flat().join('\n'))), json(found.map((n) => n.text)))
  await assertWakes(tb, held, mark, 0)
})
// V3 ("Wake vs reminder"): folder edits are no wake; PW R1 b: an unlocked block is due (its wake: wake-delivery TBW-ST-01).
row(world, 'TBW-V3-01', 'folder edits, unlocked block', 'unattended in_progress work moved to another Project, then that Project renamed: no wake; a dependency-blocked task unlocked by its dependency\'s done reads wake.state due in read and board', async (tb) => {
  const [a, b] = [await tb.createProject(FIXTURE.name('wake from')), await tb.createProject(FIXTURE.name('wake to'))]
  const id = await tb.addOne(FIXTURE.title('woken'), {}, a.id)
  const { bindingId } = await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.detach, { taskId: id, bindingId })
  await tb.quiet()
  const mark = await tb.noticeMark()
  assert.equal((await tb.move(id, b.id))?.ok, true)
  await tb.ok(TOOL.project, { action: PROJECT.action.rename, id: b.id, name: FIXTURE.name('wake renamed') })
  await tb.quiet()
  await assertWakes(tb, id, mark, 0)
  await assertWakeView(tb, await unlockedBlocked(tb, 'unlocked'), STATUS.blocked, NTW.wakeState.due)
})
// v4 §1.2, §5.1 and "Decisions taken in the build": an armed watching task is quiet; a fired one stays watching and wakes
// with what it watched for and its reaction; its sessions never move its status and only keep the wake quiet while one runs.
row(world, 'TBW-WT-01', 'watching tasks', 'an armed watching task (written by taskboard_write_watch_hook) does not wake; a fired one (status watching, watch fired) reads wake.state due and wakes with its watch, evidence and reaction; a running session attached to it keeps it watching and quiet; idle again, it wakes offering to prompt that session', async (tb) => {
  const note = 'fbtest then follow up with the release notes'
  const armed = await tb.watchTask({ title: FIXTURE.title('armed watch'), note })
  assert.deepEqual([armed.task?.kind, armed.task?.status, armed.task?.watch?.state], [KIND.watching, STATUS.watching, WATCH.state.armed], json(armed))
  assert.ok(armed.hook?.id?.startsWith(WATCH.hookPrefix) && armed.task.watch.id?.startsWith(WATCH.armPrefix) && armed.task.watch.hookId === armed.hook.id, json(armed))
  const fired = await tb.firedWatchTask({ title: FIXTURE.title('fired watch'), note })
  assert.equal(fired.task.status, STATUS.watching, 'a fire keeps the status: ' + json(fired.task))
  await tb.quiet()
  let mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, armed.id, mark, 0)
  await assertWakeView(tb, fired.id, STATUS.watching, NTW.wakeState.due)
  const why = WATCH_WAKE.firedStart(fired.hook.title, fired.hook.kind)
  const found = await tb.wakesOf(fired.id, mark)
  assert.ok(found.length >= 1, 'the fired task wakes')
  for (const n of found) {
    const entry = WAKE_ENTRY.ofTask(n.text, fired.id).flat().join('\n')
    assert.ok(entry.startsWith(WATCH_WAKE.head(fired.id, fired.task.title)) && entry.includes(why) && entry.includes(WATCH_WAKE.firedEvidence(WATCH.evidence.done(fired.source))) && entry.includes(WATCH_WAKE.reaction(note)), entry)
    assert.ok(entry.includes(WATCH_WAKE.option.react) && entry.includes(WATCH_WAKE.option.keep) && entry.includes(WATCH_WAKE.option.drop), entry)
  }
  const s = await worker(tb, { running: true })
  await tb.attach(fired.id, s, TARGET.a.targetId)
  await tb.taskWhen(fired.id, (t) => sessionOf(t, s)?.state === SESSION_STATE.running && t.status === STATUS.watching, 'a running session leaves it watching')
  await tb.quiet()
  mark = await tb.noticeMark()
  await tb.ownerTurn()
  await assertWakes(tb, fired.id, mark, 0)
  await setWorker(tb, s, { running: false })
  await tb.taskWhen(fired.id, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle && t.status === STATUS.watching, 'idle again, still watching')
  await tb.quiet()
  mark = await tb.noticeMark()
  await tb.ownerTurn()
  const again = await tb.wakesOf(fired.id, mark)
  assert.ok(again.length >= 1 && again.every((n) => WAKE_ENTRY.ofTask(n.text, fired.id).flat().join('\n').includes(WATCH_WAKE.option.reactPrompt([s]))), json(again.map((n) => n.text)))
})
