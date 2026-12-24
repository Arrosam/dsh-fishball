// Legacy watch hooks in Task Board v4 (README §1.2, §2.2): taskboard_add takes no kind but its own statuses and saves no
// hook; the saved-hook and open-task caps refuse a whole write; the live board context lists armed watching tasks. Arming by
// a task's own Session is a02-watch-own.test.mjs; the tool that wrote hooks is gone (script-watch-removed.test.mjs).
import assert from 'node:assert/strict'
import test from 'node:test'
import { inputs, row } from './system/cases.mjs'
import { TOOL } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'
import { registerPrompt } from '../src/prompt.js'
import { BLOCK, CODE, HOOK_DEF, KIND, STATUS, WATCH_STATE, answer, json, refused, v4World } from './v4-support.mjs'

const world = sharedWorld('tb-v4-watch-hook')
let n = 0
const title = (label) => 'fbtest v4 watch ' + label + ' ' + Date.now().toString(36) + '-' + ++n
/** A01: a watching card created unarmed by taskboard_add (kind and status watching); answers its id. */
const addWatching = async (tb, label, extra = {}) => tb.seedLegacyWatching({ title: title(label), ...extra })

row(world, 'TB4-WH-EP-03', 'add takes the kind', '(updated, A01: taskboard_add now creates watching cards) taskboard_add with kind watching and status in_progress is refused whole INITIAL_STATUS_NOT_ALLOWED on tasks[0].status (allowed [watching]), and with status watching plus a block invalid-input on tasks[0].block, no revision; with status watching alone it creates an unarmed watching card and saves no hook', async (tb) => {
  for (const [item, code, field] of [[{ status: STATUS.inProgress, watch: { prompt: 'fbtest look' } }, CODE.initialNotAllowed, 'tasks[0].status'], [{ status: STATUS.watching, watch: { prompt: 'fbtest look' }, block: BLOCK.time() }, CODE.invalidInput, 'tasks[0].block']]) {
    const before = await tb.read()
    const out = await tb.tool(TOOL.add, { tasks: [{ title: title('kind'), kind: KIND.watching, ...item }] })
    refused(out, code, field)
    if (code === CODE.initialNotAllowed) assert.deepEqual(out.allowed, [STATUS.watching], json(out))
    assert.equal((await tb.read()).revision, before.revision)
  }
  const hooks = (await tb.read()).watchHooks.map((h) => h.id)
  const task = await tb.task(await addWatching(tb, 'kind'))
  assert.deepEqual([task.kind, task.status, task.watch?.state ?? null, task.watch?.model], [KIND.watching, STATUS.watching, null, 'old'], json(task))
  assert.deepEqual((await tb.read()).watchHooks.map((h) => h.id), hooks, 'no hook saved')
})

// ---- unit: the caps of the one commit (README §2.2 2: any refused part saves nothing)
test('TB4-WH-BVA-01: the saved-hook cap: with every saved hook in use by an armed task, a new hook is limit-reached and nothing is saved; cap - 1 in use is accepted', async (t) => {
  const w = await v4World(t, { limits: { watchHooks: 2 } })
  await w.watching('fbtest cap a')
  // Updated, A02: only a card's own task Session arms it, which saves the definition in the same commit.
  const own = async (label) => {
    const { task: { id } } = await w.legacyWatching('fbtest cap ' + label)
    const session = await w.bindTask(id)
    return () => answer(() => w.service.watchOwn({ taskId: id, hook: HOOK_DEF.timer('fbtest cap ' + label) }, session))
  }
  const [second, third] = [await own('b'), await own('c')]
  const accepted = await second()
  assert.equal(accepted.ok, true, 'one more hook up to the cap: ' + json(accepted))
  const before = w.doc()
  refused(await third(), CODE.limitReached)
  assert.equal(w.doc(), before, 'nothing saved')
})
test('TB4-WH-BVA-02: the open-task cap: at cap - 1 open tasks a new watching task is accepted; at the cap (updated, A01) taskboard_add of a watching card is limit-reached and nothing is saved', async (t) => {
  const w = await v4World(t, { limits: { openTasks: 2 } })
  await w.addOne('fbtest open a')
  await w.watching('fbtest open b')
  const before = w.doc()
  refused(await answer(() => w.legacyWatching('fbtest open c')), CODE.limitReached, 'tasks')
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
  assert.deepEqual(Object.keys(data).sort(), ['dependencies', 'feedback', 'openRequests', 'watching'], json(data))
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
