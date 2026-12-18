// Watching tasks (Task Board v4 §1.2, §2, "Owner's final answers" and "Decisions taken in the build", 2026-12-09) through the
// native structured child and the public manager tools. Updated, A01 (2026-12-19): taskboard_add creates the watching
// card unarmed and one taskboard_write_watch_hook {instruction, taskId} call writes the hook and arms it (the tool no
// longer creates tasks); an armed watch is quiet; the fire keeps the status watching (state fired), unlocks the work
// that depends on it in the same commit and wakes Fishball with what it watched for and the reaction until Fishball
// re-arms or drops it. Not scheduler internals. Updated, A02 (2026-12-19): only a watching task's own Session arms its
// watch, so main's write_watch_hook {taskId} and its re-arm by update are refused task-not-owned; these rows seed the arms
// they need in the stored board (system/world.mjs watchTask, rearmByHook).
import assert from 'node:assert/strict'
import { inputs, inProgressUnattached, refusedWith, row } from './system/cases.mjs'
import { CODE, FIXTURE, KIND, STATUS, TOOL, WAKE_ENTRY, WATCH, WATCH_WAKE } from './system/constants.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { WORK_BRIEF } from './work-brief.mjs'

const world = sharedWorld('tb-pick-watching')
const DATA = Object.freeze({ instruction: 'Create a hook which fires after another task is done', hook: 'On fixture completion',
  note: 'Then follow up with the fixture report.', unknown: 'fbtest-nonexistent-hook' })
const subagentCalls = async (tb) => (await tb.call('fakeWatchCalls')).length
const dependsOn = (taskId) => ({ reason: 'fbtest waits for the watch', hook: { kind: 'dependency', taskId } })
const entryOf = (notice, id) => WAKE_ENTRY.ofTask(notice?.text ?? '', id)[0] ?? []

row(world, 'TBPICK-WATCH-ST', 'write → fire → re-arm', '(updated, A01, A02) taskboard_add creates the watching card; main\'s write_watch_hook {instruction, taskId, sourceTaskId} is refused task-not-owned with no child call; a seeded arm saves the hook (wh_…) and arms the watching task in one revision (kind watching, status watching, watch wa_… armed, taskId the source); armed it is quiet and its dependent stays pending; the source\'s Done fires it: still watching, state fired with firedAt and the evidence, the dependent unlocked in the same commit (resolution dependency, fired true), one wake naming both; the fired task wakes again after each settled turn; blocking on it while fired is refused block.hook.taskId; main\'s re-arm (watching + watch {hookId, taskId}) and write_watch_hook {taskId} are refused task-not-owned; a seeded re-arm keeps the dependent unlocked, goes quiet and fires again on the next Done', async (tb) => {
  const [source, nextSource] = [await inProgressUnattached(tb, 'first watch source'), await inProgressUnattached(tb, 'second watch source')]
  const outsider = await tb.session()
  assert.equal((await tb.call('visibleTools', { sessionId: outsider, names: [TOOL.writeWatchHook] }))[TOOL.writeWatchHook], false, 'manager-only authoring')
  const [revision, calls] = [(await tb.read()).revision, await subagentCalls(tb)]
  const title = FIXTURE.title('watched fixture')
  // Updated, A02 (the owner: only a watching task's own Session arms its watch): main's write_watch_hook {instruction,
  // taskId, sourceTaskId} on the new card is refused task-not-owned before its child starts and saves nothing; the
  // card has no task Session in this world, so its taskDone arm is seeded in the stored board (a precondition).
  const card = (await tb.ok(TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title('refused arm'), kind: KIND.watching, status: STATUS.watching }] })).created[0].id
  const refusedRevision = (await tb.read()).revision
  await tb.call('fakeWatchOutput', { output: WATCH.doneOutput(DATA.hook) })
  refusedWith(await tb.tool(TOOL.writeWatchHook, { instruction: DATA.instruction, taskId: card, sourceTaskId: source }), CODE.taskNotOwned)
  assert.deepEqual([await subagentCalls(tb), (await tb.read()).revision, (await tb.task(card)).watch ?? null], [calls, refusedRevision, null], 'no child call, nothing saved, the card unarmed')
  await tb.ok(TOOL.update, { id: card, status: STATUS.dropped })
  const start = (await tb.read()).revision
  const made = await tb.watchTask({ title, note: DATA.note }, { output: WATCH.doneOutput(DATA.hook), sourceTaskId: source })
  assert.equal(made.revision, start + 2, 'one revision creates the card (taskboard_add, no task Session member in this world), one saves the hook and arms it')
  assert.ok(revision < start, 'precondition: the refused card was written before')
  assert.ok(made.hook.id.startsWith(WATCH.hookPrefix) && made.hook.title === DATA.hook && made.hook.kind === 'taskDone', json(made.hook))
  const { id } = made
  const armed = await tb.task(id)
  assert.deepEqual([armed.kind, armed.status, armed.title, armed.note], [KIND.watching, STATUS.watching, title, DATA.note], json(armed))
  assert.deepEqual([armed.watch?.id.startsWith(WATCH.armPrefix), armed.watch?.hookId, armed.watch?.title, armed.watch?.kind, armed.watch?.state, Number.isFinite(armed.watch?.armedAt), armed.watch?.taskId], [true, made.hook.id, DATA.hook, 'taskDone', WATCH.state.armed, true, source], json(armed.watch))
  assert.ok((await tb.read()).watchHooks.some((hook) => hook.id === made.hook.id), 'the hook is saved')
  const dependent = await tb.addBlocked(FIXTURE.title('waits for the watch'), { block: dependsOn(id) })
  await tb.quiet()
  const quiet = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual([await tb.wakesOf(id, quiet), await tb.wakesOf(dependent, quiet)], [[], []], 'an armed watch and its pending dependent are quiet')

  let hookId = made.hook.id
  for (const [round, sourceId] of [['first', source], ['second', nextSource]]) {
    const trigger = await tb.noticeMark()
    await tb.ok(TOOL.update, { id: sourceId, status: STATUS.done })
    const fired = await tb.taskWhen(id, (t) => t.watch?.state === WATCH.state.fired, round + ': the source\'s Done fires the watch')
    assert.deepEqual([fired.kind, fired.status, Number.isFinite(fired.watch.firedAt)], [KIND.watching, STATUS.watching, true], round + ': ' + json(fired))
    assert.ok(json(fired.watch).includes(WATCH.evidence.done(sourceId)), round + ': the evidence: ' + json(fired.watch))
    if (round === 'first') {
      const unlocked = await tb.task(dependent)
      assert.deepEqual([unlocked.status, unlocked.block?.resolution?.kind, unlocked.block?.resolution?.taskId, unlocked.block?.resolution?.fired], [STATUS.blocked, 'dependency', id, true], 'the dependent unlocks in place: ' + json(unlocked.block))
      assert.equal(unlocked.block.resolution.at, fired.watch.firedAt, 'in the same commit as the fire')
    }
    // The edge announces the fire; the next completed turn carries live options and dependencies.
    assert.ok((await tb.wakesOf(id, trigger)).some((n) => n.text.includes(WATCH.evidence.done(sourceId))))
    const stop = await tb.noticeMark()
    await tb.ownerTurn()
    const [first] = await tb.wakeBatches(stop)
    assert.ok(first, round + ': the fire wakes Fishball')
    const lines = entryOf(first, id)
    assert.ok(lines[0]?.startsWith(WATCH_WAKE.head(id, title)), round + ': the watching head: ' + first.text)
    const why = WAKE_ENTRY.why(lines) ?? ''
    assert.ok(why.includes(WATCH_WAKE.firedStart(DATA.hook, 'taskDone')) && why.includes(WATCH_WAKE.firedEvidence(WATCH.evidence.done(sourceId))) && why.includes(WATCH_WAKE.reaction(DATA.note)), round + ': the Why: ' + why)
    const options = WAKE_ENTRY.optionLines(lines).join('\n')
    for (const part of [WATCH_WAKE.option.react, WATCH_WAKE.option.keep, WATCH_WAKE.option.drop]) assert.ok(options.includes(part), round + ': the option "' + part + '": ' + options)
    if (round === 'first') {
      const lifted = WAKE_ENTRY.why(entryOf(first, dependent)) ?? ''
      assert.ok(lifted.includes(WATCH_WAKE.lifted) && lifted.includes(WATCH_WAKE.liftedBy(id)), 'the dependent rides in the same wake: ' + first.text)
      refusedWith(await tb.tool(TOOL.update, { id: await tb.addOne(FIXTURE.title('blocks on a fired watch')), status: STATUS.blocked, block: dependsOn(id) }), CODE.invalidInput, 'block.hook.taskId')
    }
    const again = await tb.noticeMark()
    await tb.ownerTurn()
    assert.equal((await tb.wakesOf(id, again)).filter((n) => entryOf(n, id)?.length).length, 1, round + ': a fired watching task wakes again after a settled turn')
    if (round === 'first') {
      // Updated, A02: main's re-arm {status watching, watch {hookId, taskId}} is refused task-not-owned and changes
      // nothing; the re-arm, a precondition of the second round, is seeded.
      const held = await tb.task(id)
      refusedWith(await tb.tool(TOOL.update, { id, status: STATUS.watching, watch: { hookId, taskId: nextSource } }), CODE.taskNotOwned)
      assert.deepEqual([(await tb.task(id)).version, (await tb.task(id)).watch?.id], [held.version, held.watch.id], 'main\'s re-arm changes nothing')
      await tb.rearmByHook(id, { hookId, sourceTaskId: nextSource })
      const rearmed = await tb.task(id)
      assert.deepEqual([rearmed.status, rearmed.watch?.state, rearmed.watch?.taskId], [STATUS.watching, WATCH.state.armed, nextSource], json(rearmed.watch))
      assert.ok((await tb.task(dependent)).block?.resolution?.fired, 'a re-arm does not block the unlocked dependent again')
      await tb.ok(TOOL.update, { id: dependent, status: STATUS.dropped })
      await tb.quiet()
      const rest = await tb.noticeMark()
      await tb.ownerTurn()
      assert.deepEqual(await tb.wakesOf(id, rest), [], 're-armed, it is quiet')
    }
  }
  // Updated, A02: main's write_watch_hook {instruction, taskId} no longer replaces the arm: refused before its child starts.
  const last = await tb.task(id)
  await tb.call('fakeWatchOutput', { output: WATCH.armedOutput('fbtest replacement hook') })
  refusedWith(await tb.tool(TOOL.writeWatchHook, { instruction: DATA.instruction, taskId: id }), CODE.taskNotOwned)
  const now = await tb.task(id)
  assert.deepEqual([await subagentCalls(tb), now.version, now.watch?.id, now.watch?.hookId], [calls, last.version, last.watch?.id, hookId], 'no child call, the arm unchanged: ' + json(now.watch))
})

row(world, 'TBPICK-WATCH-NOTE', 'timer, no reaction note', 'v4: a watching task armed with a 1 s timer is armed with dueAt = armedAt + 1 s, then fires at its deadline (still watching, evidence "' + WATCH.evidence.timer + '"); without a note it wakes with "' + WATCH_WAKE.noNote.trim() + '"; dropped by Fishball it wakes no more', async (tb) => {
  const mark = await tb.noticeMark()
  const delayMs = 1000
  const made = await tb.watchTask({ title: FIXTURE.title('no note watch') }, { output: WATCH.soonOutput('fbtest soon timer', delayMs) })
  assert.deepEqual([made.task.watch?.state, made.task.watch?.dueAt - made.task.watch?.armedAt, made.task.watch?.kind], [WATCH.state.armed, delayMs, 'timer'], json(made.task.watch))
  const fired = await tb.taskWhen(made.id, (t) => t.watch?.state === WATCH.state.fired, 'the timer fires')
  assert.ok(fired.status === STATUS.watching && fired.watch.firedAt >= made.task.watch.dueAt && json(fired.watch).includes(WATCH.evidence.timer), json(fired))
  assert.ok((await tb.wakesOf(made.id, mark)).some((n) => n.text.includes(WATCH.evidence.timer)))
  const stop = await tb.noticeMark()
  await tb.ownerTurn()
  const [wake] = await tb.wakesOf(made.id, stop)
  const why = WAKE_ENTRY.why(entryOf(wake, made.id)) ?? ''
  assert.ok(why.includes(WATCH_WAKE.noNote) && why.includes(WATCH_WAKE.firedEvidence(WATCH.evidence.timer)), 'the timer evidence and the no-note Why: ' + wake?.text)
  await tb.ok(TOOL.update, { id: made.id, status: STATUS.dropped })
  await tb.quiet()
  const after = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual(await tb.wakesOf(made.id, after), [], 'dropped, it is quiet')
})

/** v4 §2.2: arguments checked before the child starts; a refusal saves neither the hook nor the task. */
const BAD_ARGS = Object.freeze([
  ['task and taskId together', (task, id) => ({ instruction: DATA.instruction, task, taskId: id })],
  ['taskId of a work task', (task, id, work) => ({ instruction: DATA.instruction, taskId: work })],
  ['taskId unknown', () => ({ instruction: DATA.instruction, taskId: FIXTURE.oldId(404) })],
  ['task without a title', () => ({ instruction: DATA.instruction, task: { note: DATA.note } })],
  // Updated, A01: the tool no longer creates tasks; any task argument is refused before the child starts.
  ['task with a title', (task) => ({ instruction: DATA.instruction, task })],
])
row(world, 'TBPICK-WATCH-EP', 'refusals', 'v4: write_watch_hook with ' + BAD_ARGS.map(([label]) => label).join(' / ') + ' is refused before the child starts (no child call, no revision); a child output the host refuses (a timer of 0 ms) saves nothing (updated, A01: a definition-only write, as no write creates a task any more); a watch payload on a work task and an unknown hookId on a watching task are refused', async (tb) => {
  const made = await tb.watchTask({ title: FIXTURE.title('refusal subject') })
  const work = await inProgressUnattached(tb, 'refusal work')
  await inputs(BAD_ARGS, async (label, args) => {
    const [before, calls] = [await tb.read(), await subagentCalls(tb)]
    const out = await tb.tool(TOOL.writeWatchHook, args({ title: FIXTURE.title('refused ' + label) }, made.id, work))
    assert.equal(out?.ok, false, 'refused: ' + json(out))
    assert.deepEqual([await subagentCalls(tb), (await tb.read()).revision], [calls, before.revision], 'no child, nothing saved')
  })
  const before = await tb.read()
  await tb.call('fakeWatchOutput', { output: WATCH.soonOutput('fbtest zero timer', 0) })
  const title = FIXTURE.title('bad output')
  const out = await tb.tool(TOOL.writeWatchHook, { instruction: DATA.instruction })
  assert.equal(out?.ok, false, 'a refused output: ' + json(out))
  const after = await tb.read()
  assert.deepEqual([after.revision, after.watchHooks.length, after.tasks.some((t) => t.title === title)], [before.revision, before.watchHooks.length, false], 'neither hook nor task')
  assert.equal((await tb.tool(TOOL.update, { id: work, status: STATUS.inProgress, watch: { hookId: made.hook.id } }))?.ok, false, 'a watch on a work task')
  assert.equal((await tb.tool(TOOL.update, { id: made.id, status: STATUS.watching, watch: { hookId: DATA.unknown } }))?.ok, false, 'an unknown hook')
  assert.equal((await tb.task(made.id)).watch?.hookId, made.hook.id, 'the arm is unchanged')
})
