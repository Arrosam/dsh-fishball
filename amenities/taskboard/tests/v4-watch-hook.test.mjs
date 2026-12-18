// taskboard_write_watch_hook in Task Board v4 (README §1.2, §2.2, "Decisions taken in the build"; LEAD): arm with
// taskId, neither saves a definition only; every argument checked before the subagent starts; one commit or nothing
// (bad output, the hook cap); the live board context lists armed watching tasks. System rows on the real tool with a
// scripted subagent (ext.mjs fakeWatchOutput), unit rows on the service over an in-memory board for the caps.
// Updated, A01 (create the watching task before its trigger, 2026-12-19): the tool no longer creates tasks (its `task`
// argument is refused invalid-input before the subagent starts); a watching card is created unarmed by taskboard_add
// {kind: "watching", status: "watching"} and then armed here with taskId. The rows that created an armed watching task
// with `task` now create the card by taskboard_add and arm it with taskId; the full A01 contract is in
// a01-watch-start.test.mjs.
// Updated, A02 (a watching task arms only its own watch, 2026-12-19): main's write_watch_hook {taskId} is refused
// task-not-owned before its subagent starts, so the rows that armed with taskId now assert that refusal, and the rows
// that only need an armed card seed its arm in the stored board (system/world.mjs rearmByHook, v4-support seedArm);
// arming by a task's own Session is a02-watch-own.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { inputs, row } from './system/cases.mjs'
import { CODE as SYS_CODE, TOOL } from './system/constants.mjs'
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
/** An armed watching task: the card by taskboard_add (A01), its arm seeded (A02); answers {id, out: {hook, task}}. */
async function armedWatching(tb, label, output = ARMED(label), { sourceTaskId } = {}) {
  const id = await addWatching(tb, label)
  const out = await tb.rearmByHook(id, { output, sourceTaskId })
  return { id, out }
}
/** A02: main's write_watch_hook (args, output) is refused task-not-owned before the subagent starts and saves nothing. */
async function notOwned(tb, args, output) {
  const [before, callsBefore] = [await tb.read(), await calls(tb)]
  const out = await write(tb, args, output)
  assert.deepEqual([out?.ok, out?.code], [false, SYS_CODE.taskNotOwned], json(out))
  const after = await tb.read()
  assert.deepEqual([after.revision, await calls(tb), after.watchHooks.length], [before.revision, callsBefore, before.watchHooks.length], 'no subagent, no revision, no hook')
  return out
}
/** The arm a created watching task carries (README §2.1; LEAD). */
function assertArmed(task, hook, label) {
  assert.deepEqual([task.kind, task.status], [KIND.watching, STATUS.watching], label + ': ' + json(task))
  const w = task.watch
  assert.ok(w?.id?.startsWith(PREFIX.arm), label + ' arm id: ' + json(w))
  assert.deepEqual([w.hookId, w.title, w.kind, w.state, typeof w.armedAt], [hook.id, hook.title, hook.kind, WATCH_STATE.armed, 'number'], label + ': ' + json(w))
}

row(world, 'TB4-WH-ST-01', 'arm a created card refused', '(updated, A01, A02) a card created by taskboard_add {kind watching, status watching, note, procedure} is NOT armed by main\'s write_watch_hook {instruction, taskId}: task-not-owned before the subagent starts, no revision, no hook, the card unarmed with its note and its procedure unopened', async (tb) => {
  const id = await addWatching(tb, 'create', { note: 'fbtest then follow up', procedure: PROCEDURE([['R']]) })
  await notOwned(tb, { taskId: id }, ARMED('create'))
  const task = await tb.task(id)
  assert.deepEqual([task.kind, task.status, task.watch ?? null, task.note], [KIND.watching, STATUS.watching, null, 'fbtest then follow up'], json(task))
  assert.deepEqual(stepsOf(task).map((s) => s.status), ['pending'], 'the reaction procedure is unopened')
})

row(world, 'TB4-WH-ST-02', 're-arm refused and neither', '(updated, A02) with taskId of an armed watching task: task-not-owned before the subagent, the arm kept; with neither: only a saved definition (no task created or changed); a taskDone hook with taskId and sourceTaskId: task-not-owned, nothing saved', async (tb) => {
  const { id } = await armedWatching(tb, 'rearm', ARMED('rearm a'))
  const arm = (await tb.task(id)).watch
  await notOwned(tb, { taskId: id }, ARMED('rearm b'))
  assert.deepEqual((await tb.task(id)).watch, arm, 'the arm is kept')
  const saved = await tb.read()
  const only = await write(tb, {}, ARMED('neither'))
  assert.equal(only?.ok, true, json(only))
  assert.equal(only.task, undefined, 'no task: ' + json(only))
  const after = await tb.read()
  assert.deepEqual([after.tasks.map((t) => [t.id, t.version]), after.watchHooks.some((h) => h.id === only.hook.id)], [saved.tasks.map((t) => [t.id, t.version]), true])
  const source = await tb.addOne(title('source'))
  const onDone = await addWatching(tb, 'on done')
  await notOwned(tb, { taskId: onDone, sourceTaskId: source }, HOOK_DEF.taskDone(title('done hook')))
  assert.equal((await tb.task(onDone)).watch ?? null, null, 'still unarmed')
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
  // Updated, A02: with taskId the call is refused (task-not-owned) before the output is read; either way nothing is saved.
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
test('TB4-WH-BVA-01: the saved-hook cap: with every saved hook in use by an armed task, a new hook is limit-reached and nothing is saved; cap - 1 in use is accepted', async (t) => {
  const w = await v4World(t, { limits: { watchHooks: 2 } })
  await w.watching('fbtest cap a')
  // Updated, A01: watching cards are created by taskboard_add. Updated, A02: only a card's own task Session arms it,
  // so the arms filling the cap are seeded and the new hook is a definition-only write (main's taskId is refused).
  const accepted = await w.writeWatch({}, HOOK_DEF.timer('fbtest cap b'))
  assert.equal(accepted.ok, true, 'one more hook up to the cap: ' + json(accepted))
  const second = await w.addOne('fbtest cap b', { kind: KIND.watching, status: STATUS.watching })
  await w.seedArm(second, { hookId: accepted.hook.id })
  const before = w.doc()
  refused(await w.writeWatch({}, HOOK_DEF.timer('fbtest cap c')), CODE.limitReached)
  assert.equal(w.doc(), before, 'nothing saved')
})
test('TB4-WH-BVA-02: the open-task cap: at cap - 1 open tasks a new watching task is accepted; at the cap (updated, A01) taskboard_add of a watching card is limit-reached and nothing is saved; (A02) main\'s re-arm at the cap is task-not-owned, not limit-reached, and creates nothing', async (t) => {
  const w = await v4World(t, { limits: { openTasks: 2 } })
  await w.addOne('fbtest open a')
  const id = await w.watching('fbtest open b')
  const before = w.doc()
  refused(await w.add([{ title: 'fbtest open c', kind: KIND.watching, status: STATUS.watching }]), CODE.limitReached)
  assert.equal(w.doc(), before, 'nothing saved')
  refused(await w.writeWatch({ taskId: id }, HOOK_DEF.timer('fbtest open d')), CODE.taskNotOwned)
  assert.equal(w.doc(), before, 'nothing saved')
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