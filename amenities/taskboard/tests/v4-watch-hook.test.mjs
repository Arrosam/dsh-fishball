// taskboard_write_watch_hook in Task Board v4 (README §1.2, §2.2, "Decisions taken in the build"; LEAD): arm with
// taskId, neither saves a definition only; every argument checked before the subagent starts; one commit or nothing
// (bad output, the hook cap); the live board context lists armed watching tasks. System rows on the real tool with a
// scripted subagent (ext.mjs fakeWatchOutput), unit rows on the service over an in-memory board for the caps.
// Updated, A01 (create the watching task before its trigger, 2026-12-19): the tool no longer creates tasks (its `task`
// argument is refused invalid-input before the subagent starts); a watching card is created unarmed by taskboard_add
// {kind: "watching", status: "watching"} and then armed here with taskId. The rows that created an armed watching task
// with `task` now create the card by taskboard_add and arm it with taskId; the full A01 contract is in
// a01-watch-start.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { inputs, row } from './system/cases.mjs'
import { TOOL } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'
import { withBrief } from './work-brief.mjs'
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
/** A01: a watching card created unarmed by taskboard_add (kind and status watching); answers its id. */
const addWatching = async (tb, label, extra = {}) => tb.addOne(title(label), { kind: KIND.watching, status: STATUS.watching, ...extra })
/** A01: an armed watching task: the card by taskboard_add, then armed by write_watch_hook {taskId}; answers {id, out}. */
async function armedWatching(tb, label, output = ARMED(label), extra = {}) {
  const id = await addWatching(tb, label)
  const out = await write(tb, { taskId: id, ...extra }, output)
  assert.equal(out?.ok, true, 'precondition: armed: ' + json(out))
  return { id, out }
}
/** The arm a created watching task carries (README §2.1; LEAD). */
function assertArmed(task, hook, label) {
  assert.deepEqual([task.kind, task.status], [KIND.watching, STATUS.watching], label + ': ' + json(task))
  const w = task.watch
  assert.ok(w?.id?.startsWith(PREFIX.arm), label + ' arm id: ' + json(w))
  assert.deepEqual([w.hookId, w.title, w.kind, w.state, typeof w.armedAt], [hook.id, hook.title, hook.kind, WATCH_STATE.armed, 'number'], label + ': ' + json(w))
}

row(world, 'TB4-WH-ST-01', 'arm a created card', '(updated, A01) a card created by taskboard_add {kind watching, status watching, note, procedure} is armed by write_watch_hook {instruction, taskId}: one subagent call and ONE revision save the hook (wh_…) and arm the task (kind watching, status watching, watch {wa_…, hookId, title, kind, state armed, armedAt, dueAt}); no new task; its procedure stays unopened; the read lists the hook', async (tb) => {
  const id = await addWatching(tb, 'create', { note: 'fbtest then follow up', procedure: PROCEDURE([['R']]) })
  const before = await tb.read()
  const callsBefore = await calls(tb)
  const output = ARMED('create')
  const out = await write(tb, { taskId: id }, output)
  assert.equal(out?.ok, true, json(out))
  assert.deepEqual([out.revision, await calls(tb) - callsBefore, (await tb.read()).tasks.length], [before.revision + 1, 1, before.tasks.length], 'one revision, one subagent call, no new task: ' + json(out))
  assert.ok(out.hook?.id?.startsWith(PREFIX.hook), json(out.hook))
  assert.deepEqual([out.hook.title, out.hook.kind], [output.title, output.kind])
  const task = await tb.task(id)
  assertArmed(task, out.hook, 'read')
  assertArmed(out.task, out.hook, 'answer')
  assert.equal(out.task.id, id, 'the answer\'s task is the armed card')
  assert.equal(typeof task.watch.dueAt, 'number', 'a timer arm has dueAt')
  assert.equal(task.note, 'fbtest then follow up')
  assert.deepEqual(stepsOf(task).map((s) => s.status), ['pending'], 'the reaction procedure is unopened while armed')
  assert.ok((await tb.read()).watchHooks.some((h) => h.id === out.hook.id))
})

row(world, 'TB4-WH-ST-02', 're-arm and neither', 'with taskId: a new hook and a new arm on that watching task in one revision (no new task); with neither: only a saved definition (no task created or changed); a taskDone hook with sourceTaskId arms on that task', async (tb) => {
  const { id } = await armedWatching(tb, 'rearm', ARMED('rearm a'))
  const created = { task: await tb.task(id) }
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
  const { id: onDone } = await armedWatching(tb, 'on done', HOOK_DEF.taskDone(title('done hook')), { sourceTaskId: source })
  const doneTask = await tb.task(onDone)
  assert.deepEqual([doneTask.watch.kind, doneTask.watch.taskId, doneTask.watch.state], ['taskDone', source, WATCH_STATE.armed], json(doneTask))
})

row(world, 'TB4-WH-EP-01', 'arguments first', 'refused before the subagent starts (no call, no revision): task and taskId together, taskId of a work task (TASK_KIND_WATCHING), of an unknown task (not-found), sourceTaskId without taskId, and (updated, A01) any task argument: a valid title, a bad title or an unknown key', async (tb) => {
  const { id: watching } = await armedWatching(tb, 'exclusive')
  const work = await tb.addOne(title('work'))
  const CASES = [
    ['task and taskId', { task: { title: title('both') }, taskId: watching }, CODE.invalidInput],
    ['taskId of a work task', { taskId: work }, CODE.taskKindWatching],
    ['taskId unknown', { taskId: 't_00000000-0000-4000-8000-00000000fb41' }, CODE.notFound],
    ['sourceTaskId alone', { sourceTaskId: work }, CODE.invalidInput],
    ['task with a valid title (A01: the tool no longer creates tasks)', { task: { title: title('valid') } }, CODE.invalidInput],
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
row(world, 'TB4-WH-EP-02', 'bad output', 'a subagent output the host refuses (' + BAD_OUTPUT.map(([l]) => l).join(', ') + ') saves nothing: refused, the same revision, hooks and tasks, with taskId (the arm is kept) and (updated, A01: no task creation any more) with neither target', async (tb) => {
  const { id } = await armedWatching(tb, 'keep')
  const arm = (await tb.task(id)).watch
  await inputs(BAD_OUTPUT, async (label, output) => {
    for (const args of [{}, { taskId: id }]) {
      const before = await tb.read()
      const out = await write(tb, args, output)
      assert.equal(out?.ok, false, json(out))
      const after = await tb.read()
      assert.deepEqual([after.revision, after.watchHooks.map((h) => h.id), after.tasks.map((t) => t.id)], [before.revision, before.watchHooks.map((h) => h.id), before.tasks.map((t) => t.id)], json(args))
      assert.deepEqual((await tb.task(id)).watch, arm, 'the arm is kept')
    }
  })
})

row(world, 'TB4-WH-EP-03', 'add takes the kind', '(updated, A01: taskboard_add now creates watching cards) taskboard_add with kind watching and status in_progress is refused whole INITIAL_STATUS_NOT_ALLOWED on tasks[0].status (allowed [watching]), and with status watching plus a block invalid-input on tasks[0].block, no revision; with status watching alone it creates an unarmed watching card and saves no hook', async (tb) => {
  for (const [item, code, field] of [[{ status: STATUS.inProgress }, CODE.initialNotAllowed, 'tasks[0].status'], [{ status: STATUS.watching, block: BLOCK.time() }, CODE.invalidInput, 'tasks[0].block']]) {
    const before = await tb.read()
    const out = await tb.tool(TOOL.add, { tasks: [withBrief({ title: title('kind'), kind: KIND.watching, ...item })] })
    refused(out, code, field)
    if (code === CODE.initialNotAllowed) assert.deepEqual(out.allowed, [STATUS.watching], json(out))
    assert.equal((await tb.read()).revision, before.revision)
  }
  const hooks = (await tb.read()).watchHooks.map((h) => h.id)
  const task = await tb.task(await addWatching(tb, 'kind'))
  assert.deepEqual([task.kind, task.status, task.watch ?? null], [KIND.watching, STATUS.watching, null], json(task))
  assert.deepEqual((await tb.read()).watchHooks.map((h) => h.id), hooks, 'no hook saved')
})

// ---- unit: the caps of the one commit (README §2.2 2: any refused part saves nothing)
test('TB4-WH-BVA-01: the saved-hook cap: with every saved hook in use by an armed task, a new hook is limit-reached and neither the hook nor the arm (of a created card or a re-arm) is saved; cap - 1 in use is accepted', async (t) => {
  const w = await v4World(t, { limits: { watchHooks: 2 } })
  const first = await w.watching('fbtest cap a')
  // Updated, A01: watching cards are created by taskboard_add and armed with taskId.
  const second = await w.addOne('fbtest cap b', { kind: KIND.watching, status: STATUS.watching })
  const accepted = await w.writeWatch({ taskId: second }, HOOK_DEF.timer('fbtest cap b'))
  assert.equal(accepted.ok, true, 'one more hook up to the cap: ' + json(accepted))
  const third = await w.addOne('fbtest cap c', { kind: KIND.watching, status: STATUS.watching })
  for (const args of [{ taskId: third }, { taskId: first }]) {
    const before = w.doc()
    refused(await w.writeWatch(args, HOOK_DEF.timer('fbtest cap c')), CODE.limitReached)
    assert.equal(w.doc(), before, 'nothing saved: ' + json(args))
  }
})
test('TB4-WH-BVA-02: the open-task cap: at cap - 1 open tasks a new watching task is accepted; at the cap (updated, A01) taskboard_add of a watching card is limit-reached and nothing is saved; a re-arm at the cap creates no task and is accepted', async (t) => {
  const w = await v4World(t, { limits: { openTasks: 2 } })
  await w.addOne('fbtest open a')
  const id = await w.watching('fbtest open b')
  const before = w.doc()
  refused(await w.add([{ title: 'fbtest open c', kind: KIND.watching, status: STATUS.watching }]), CODE.limitReached)
  assert.equal(w.doc(), before, 'nothing saved')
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