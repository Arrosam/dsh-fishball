// taskboard_write_watch_hook in Task Board v4 (README §1.2, §2.2, "Decisions taken in the build"; LEAD): create with
// task, re-arm with taskId, neither saves a definition only; task and taskId exclusive and every argument checked
// before the subagent starts; one commit or nothing (bad output, the hook cap, the open-task cap); taskboard_add
// refuses the watching kind; the live board context lists armed watching tasks. System rows on the real tool with a
// scripted subagent (ext.mjs fakeWatchOutput), unit rows on the service over an in-memory board for the caps.
import assert from 'node:assert/strict'
import test from 'node:test'
import { inputs, row } from './system/cases.mjs'
import { TOOL } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'
import { registerPrompt } from '../src/prompt.js'
import { BLOCK, CODE, HOOK_DEF, KIND, PREFIX, PROCEDURE, STATUS, WATCH_STATE, json, refused, stepsOf, v4World } from './v4-support.mjs'

const world = sharedWorld('tb-v4-watch-hook')
let n = 0
const title = (label) => 'fbtest v4 watch ' + label + ' ' + Date.now().toString(36) + '-' + ++n
/** Test data: a timer far enough out that it stays armed during a row. */
const ARMED = (label) => HOOK_DEF.timer(title(label), 86_400_000)
const INSTRUCTION = 'fbtest: fire after a day'
async function write(tb, args, output) {
  if (output !== undefined) await tb.call('fakeWatchOutput', { output })
  return tb.tool(TOOL.writeWatchHook, { instruction: INSTRUCTION, ...args })
}
const calls = async (tb) => (await tb.call('fakeWatchCalls')).length
/** The arm a created watching task carries (README §2.1; LEAD). */
function assertArmed(task, hook, label) {
  assert.deepEqual([task.kind, task.status], [KIND.watching, STATUS.watching], label + ': ' + json(task))
  const w = task.watch
  assert.ok(w?.id?.startsWith(PREFIX.arm), label + ' arm id: ' + json(w))
  assert.deepEqual([w.hookId, w.title, w.kind, w.state, typeof w.armedAt], [hook.id, hook.title, hook.kind, WATCH_STATE.armed, 'number'], label + ': ' + json(w))
}

row(world, 'TB4-WH-ST-01', 'create', 'with task {title, note, procedure}: one subagent call and ONE revision save the hook (wh_…) and create the armed watching task (kind watching, status watching, watch {wa_…, hookId, title, kind, state armed, armedAt, dueAt}); its procedure stays unopened; the read lists the hook', async (tb) => {
  const before = await tb.read()
  const callsBefore = await calls(tb)
  const output = ARMED('create')
  const out = await write(tb, { task: { title: title('create'), note: 'fbtest then follow up', procedure: PROCEDURE([['R']]) } }, output)
  assert.equal(out?.ok, true, json(out))
  assert.deepEqual([out.revision, await calls(tb) - callsBefore], [before.revision + 1, 1], 'one revision, one subagent call: ' + json(out))
  assert.ok(out.hook?.id?.startsWith(PREFIX.hook), json(out.hook))
  assert.deepEqual([out.hook.title, out.hook.kind], [output.title, output.kind])
  const task = await tb.task(out.task.id)
  assertArmed(task, out.hook, 'read')
  assertArmed(out.task, out.hook, 'answer')
  assert.equal(typeof task.watch.dueAt, 'number', 'a timer arm has dueAt')
  assert.equal(task.note, 'fbtest then follow up')
  assert.deepEqual(stepsOf(task).map((s) => s.status), ['pending'], 'the reaction procedure is unopened while armed')
  assert.ok((await tb.read()).watchHooks.some((h) => h.id === out.hook.id))
})

row(world, 'TB4-WH-ST-02', 're-arm and neither', 'with taskId: a new hook and a new arm on that watching task in one revision (no new task); with neither: only a saved definition (no task created or changed); a taskDone hook with sourceTaskId arms on that task', async (tb) => {
  const created = await write(tb, { task: { title: title('rearm') } }, ARMED('rearm a'))
  const id = created.task.id
  const before = await tb.read()
  const out = await write(tb, { taskId: id }, ARMED('rearm b'))
  assert.equal(out?.ok, true, json(out))
  const task = await tb.task(id)
  assert.deepEqual([out.revision, (await tb.read()).tasks.length], [before.revision + 1, before.tasks.length], 'one revision, no new task')
  assertArmed(task, out.hook, 're-armed')
  assert.notEqual(task.watch.id, created.task.watch.id, 'a new arm')
  const saved = await tb.read()
  const only = await write(tb, {}, ARMED('neither'))
  assert.equal(only?.ok, true, json(only))
  assert.equal(only.task, undefined, 'no task: ' + json(only))
  const after = await tb.read()
  assert.deepEqual([after.tasks.map((t) => [t.id, t.version]), after.watchHooks.some((h) => h.id === only.hook.id)], [saved.tasks.map((t) => [t.id, t.version]), true])
  const source = await tb.addOne(title('source'))
  const done = await write(tb, { task: { title: title('on done') }, sourceTaskId: source }, HOOK_DEF.taskDone(title('done hook')))
  assert.equal(done?.ok, true, json(done))
  assert.deepEqual([done.task.watch.kind, done.task.watch.taskId, done.task.watch.state], ['taskDone', source, WATCH_STATE.armed], json(done.task))
})

row(world, 'TB4-WH-EP-01', 'arguments first', 'refused before the subagent starts (no call, no revision): task and taskId together, taskId of a work task (TASK_KIND_WATCHING), of an unknown task (not-found), sourceTaskId with neither task nor taskId, a task with a bad title or an unknown key', async (tb) => {
  const watching = (await write(tb, { task: { title: title('exclusive') } }, ARMED('exclusive'))).task.id
  const work = await tb.addOne(title('work'))
  const CASES = [
    ['task and taskId', { task: { title: title('both') }, taskId: watching }, CODE.invalidInput],
    ['taskId of a work task', { taskId: work }, CODE.taskKindWatching],
    ['taskId unknown', { taskId: 't_00000000-0000-4000-8000-00000000fb41' }, CODE.notFound],
    ['sourceTaskId alone', { sourceTaskId: work }, CODE.invalidInput],
    ['empty title', { task: { title: '' } }, CODE.invalidInput],
    ['unknown task key', { task: { title: title('key'), status: STATUS.inProgress } }, CODE.invalidInput],
  ]
  await tb.call('fakeWatchOutput', { output: ARMED('never used') })
  await inputs(CASES, async (label, args, code) => {
    const [before, callsBefore] = [await tb.read(), await calls(tb)]
    const out = await tb.tool(TOOL.writeWatchHook, { instruction: INSTRUCTION, ...args })
    assert.deepEqual([out?.ok, out?.code], [false, code], json(out))
    assert.deepEqual([(await tb.read()).revision, await calls(tb)], [before.revision, callsBefore], 'no subagent, no revision')
  })
  await tb.call('fakeWatchOutput', { output: undefined })
})

/** Schema-valid subagent outputs the host refuses (a definition saveable by none of the bounds). */
const BAD_OUTPUT = Object.freeze([
  ['a timer of 0 ms', { title: 'fbtest bad timer', kind: 'timer', delayMs: 0 }],
  ['a time in the past', { title: 'fbtest bad time', kind: 'time', at: '2000-01-01T00:00:00Z' }],
  ['a poll below one minute', { title: 'fbtest bad poll', kind: 'poll', intervalMs: 1000, script: 'true' }],
  ['an empty title', { title: '', kind: 'timer', delayMs: 60000 }],
])
row(world, 'TB4-WH-EP-02', 'bad output', 'a subagent output the host refuses (' + BAD_OUTPUT.map(([l]) => l).join(', ') + ') saves neither the hook nor the task: refused, the same revision, hooks and tasks; with taskId the arm is kept', async (tb) => {
  const id = (await write(tb, { task: { title: title('keep') } }, ARMED('keep'))).task.id
  const arm = (await tb.task(id)).watch
  await inputs(BAD_OUTPUT, async (label, output) => {
    for (const args of [{ task: { title: title(label) } }, { taskId: id }]) {
      const before = await tb.read()
      const out = await write(tb, args, output)
      assert.equal(out?.ok, false, json(out))
      const after = await tb.read()
      assert.deepEqual([after.revision, after.watchHooks.map((h) => h.id), after.tasks.map((t) => t.id)], [before.revision, before.watchHooks.map((h) => h.id), before.tasks.map((t) => t.id)], json(args))
      assert.deepEqual((await tb.task(id)).watch, arm, 'the arm is kept')
    }
  })
})

row(world, 'TB4-WH-EP-03', 'add refuses the kind', 'taskboard_add with kind watching (status in_progress, or blocked with a block) is refused whole, TASK_KIND_WATCHING on tasks[0].kind for an initial status, with a hint naming taskboard_write_watch_hook', async (tb) => {
  for (const item of [{ status: STATUS.inProgress }, { status: STATUS.blocked, block: BLOCK.time() }]) {
    const before = await tb.read()
    const out = await tb.tool(TOOL.add, { tasks: [{ title: title('kind'), kind: KIND.watching, ...item }] })
    refused(out, CODE.taskKindWatching, 'tasks[0].kind')
    assert.ok(String(out.hint).includes('taskboard_write_watch_hook'), json(out))
    assert.equal((await tb.read()).revision, before.revision)
  }
})

// ---- unit: the caps of the one commit (README §2.2 2: any refused part saves nothing)
test('TB4-WH-BVA-01: the saved-hook cap: with every saved hook in use by an armed task, a new hook is limit-reached and neither the hook nor the task (or the re-arm) is saved; cap - 1 in use is accepted', async (t) => {
  const w = await v4World(t, { limits: { watchHooks: 2 } })
  const first = await w.watching('fbtest cap a')
  const accepted = await w.writeWatch({ task: { title: 'fbtest cap b' } }, HOOK_DEF.timer('fbtest cap b'))
  assert.equal(accepted.ok, true, 'one more hook up to the cap: ' + json(accepted))
  for (const args of [{ task: { title: 'fbtest cap c' } }, { taskId: first }]) {
    const before = w.doc()
    refused(await w.writeWatch(args, HOOK_DEF.timer('fbtest cap c')), CODE.limitReached)
    assert.equal(w.doc(), before, 'nothing saved: ' + json(args))
  }
})
test('TB4-WH-BVA-02: the open-task cap: at cap - 1 open tasks a new watching task is accepted; at the cap it is limit-reached and the hook is not saved either; a re-arm at the cap creates no task and is accepted', async (t) => {
  const w = await v4World(t, { limits: { openTasks: 2 } })
  await w.addOne('fbtest open a')
  const id = await w.watching('fbtest open b')
  const before = w.doc()
  refused(await w.writeWatch({ task: { title: 'fbtest open c' } }, HOOK_DEF.timer('fbtest open c')), CODE.limitReached)
  assert.equal(w.doc(), before, 'neither hook nor task')
  const rearm = await w.writeWatch({ taskId: id }, HOOK_DEF.timer('fbtest open d'))
  assert.equal(rearm.ok, true, json(rearm))
  assert.equal(w.doc().tasks.length, 2)
})
/** The live board context as the manager's prompt assembles it (a fake prompt registry collecting registerPrompt's contexts). */
function liveContext(store) {
  const contexts = new Map()
  const agentCtx = {
    systemPrompt: { context: ({ name, text }) => contexts.set(name, text), section: () => {}, getSectionOrder: () => 0 },
    on: () => {}, logger: () => ({ warn: () => {} }),
  }
  registerPrompt(agentCtx, { session: { snapshotEvents: () => [] } }, store)
  return [...contexts.values()].map((text) => (typeof text === 'function' ? text({}) : text)).filter((text) => typeof text === 'string')
}
test('TB4-WH-ST-03: the live board context lists armed watching tasks {id, title, project_path, hook, dueAt?}, a dependency on one {id, dependsOn, status, unlocked} with status "fired" once it fired, and has no todo list; a fired or dropped watching task is not listed as armed', async (t) => {
  const w = await v4World(t)
  const timer = await w.watching('fbtest ctx timer', HOOK_DEF.timer('fbtest ctx timer hook', 60_000))
  const source = await w.addOne('fbtest ctx source')
  const done = await w.watching('fbtest ctx done', HOOK_DEF.taskDone('fbtest ctx done hook'), {}, { sourceTaskId: source })
  const dependent = await w.addOne('fbtest ctx dependent', { status: STATUS.blocked, block: BLOCK.dependency(timer) })
  const read = () => {
    const text = liveContext(w.store).find((x) => x.includes(timer))
    assert.ok(text, 'a live context names the watching task')
    return JSON.parse(text.slice(text.indexOf('{')))
  }
  let data = read()
  assert.deepEqual(Object.keys(data).sort(), ['dependencies', 'feedback', 'watching'], json(data))
  assert.deepEqual(data.watching.find((x) => x.id === timer), { id: timer, title: 'fbtest ctx timer', project_path: data.watching[0].project_path, hook: 'timer', dueAt: w.task(timer).watch.dueAt })
  const doneEntry = data.watching.find((x) => x.id === done)
  assert.deepEqual([doneEntry?.hook, Object.hasOwn(doneEntry ?? {}, 'dueAt')], ['taskDone', false], json(doneEntry))
  assert.deepEqual(data.dependencies.find((d) => d.id === dependent), { id: dependent, dependsOn: timer, status: STATUS.watching, unlocked: false })
  await w.tick(60_000)
  assert.equal(w.task(timer).watch.state, WATCH_STATE.fired, 'precondition: fired')
  data = read()
  assert.equal(data.watching.some((x) => x.id === timer), false, 'a fired watch is not armed')
  assert.deepEqual(data.dependencies.find((d) => d.id === dependent), { id: dependent, dependsOn: timer, status: WATCH_STATE.fired, unlocked: true })
})