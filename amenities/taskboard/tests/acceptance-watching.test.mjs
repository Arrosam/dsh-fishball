// Item 8: native structured-child boundary and public manager board tools, not scheduler internals.
import assert from 'node:assert/strict'
import { row, inProgressUnattached } from './system/cases.mjs'
import { FIXTURE, STATUS, TOOL } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-pick-watching')
const WRITE = 'taskboard_write_watch_hook'
const WATCHING = 'watching'
const DATA = Object.freeze({ instruction: 'Create a reusable hook which fires after another task is done',
  title: 'On fixture completion', kind: 'taskDone', unknown: 'fbtest-nonexistent-hook' })
const update = (tb, id, watch) => tb.tool(TOOL.update, { id, status: WATCHING, watch })
const wakes = async (tb, id, mark) => (await tb.noticesOf(id, mark)).filter((notice) => notice.wake === true)

row(world, 'TBPICK-WATCH-ST', 'author → arm → fire → reuse', 'author in a native structured child with ordinary permissions; fire each arm once on a separate Done edge', async (tb) => {
  const source = await inProgressUnattached(tb, 'first watch source')
  const nextSource = await inProgressUnattached(tb, 'second watch source')
  const id = await tb.addOne(FIXTURE.title('watched fixture'))
  await tb.call('fakeWatchOutput', { output: { title: DATA.title, kind: DATA.kind } })
  const outsider = await tb.session()
  assert.equal((await tb.call('visibleTools', { sessionId: outsider, names: [WRITE] }))[WRITE], false, 'manager-only authoring')
  const authored = await tb.tool(WRITE, { instruction: DATA.instruction })
  const activations = await tb.call('fakeWatchCalls')
  assert.equal(authored?.ok, true, 'hook authoring result and native child calls: ' + JSON.stringify([authored, activations]))
  const hookId = authored.hook?.id
  assert.ok(hookId, 'a reusable hook identity')
  assert.equal(authored.hook.title, DATA.title)
  assert.equal(activations.length, 1)
  assert.ok(activations[0].sessionId && activations[0].sessionId !== tb.manager, 'native structured output comes from a child session')
  assert.ok((await tb.read()).watchHooks.some((hook) => hook.id === hookId))

  for (const bad of [undefined, { hookId: DATA.unknown, taskId: source }, { hookId, taskId: id }]) {
    assert.equal((await update(tb, id, bad))?.ok, false)
    assert.equal((await tb.task(id)).status, STATUS.todo)
  }
  for (const sourceId of [source, nextSource]) {
    assert.equal((await update(tb, id, { hookId, taskId: sourceId }))?.ok, true)
    const armed = await tb.task(id)
    assert.equal(armed.status, WATCHING)
    assert.ok(armed.watch)
    await tb.quiet()
    const mark = await tb.noticeMark()
    await tb.ownerTurn()
    assert.deepEqual(await wakes(tb, id, mark), [], 'an armed watch alone is passive')
    const triggerMark = await tb.noticeMark()
    await tb.ok(TOOL.update, { id: sourceId, status: STATUS.done })
    const fired = await tb.taskWhen(id, (task) => task.status === STATUS.inProgress, 'the source Done edge starts watched work')
    assert.ok(fired.version > armed.version)
    await tb.ownerTurn()
    assert.equal((await wakes(tb, id, triggerMark)).length, 1, 'the firing and the first eligible in-progress nudge share delivery')
  }
  assert.equal((await tb.call('fakeWatchCalls')).length, 1, 're-arming reuses the authored definition')
})
