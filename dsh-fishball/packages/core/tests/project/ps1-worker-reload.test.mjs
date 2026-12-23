/**
 * RL (the lead, 2026-12-23), real core and real board in one running DSH: a start that failed runs again only when someone starts it.
 * The board's recovery runs whenever it binds to core anew, not only after a restart of DSH, and part of it whenever the list of
 * DSHs changes. Measured (2026-12-23): a change of its known settings binds nothing anew; what does is listed in `RELOADS`.
 * - RL1 / RL2 a Project's and a task's failed start (before the session exists, at the brief, in the first turn) stays as it is over
 *   every one of them: no session made or opened, no turn, no second notice; an explicit start then works, one session, one brief;
 * - RL3 a start that was cut partway goes on by itself: one session, one brief;
 * - RL4 a retry cut partway ends started or failed, never in between, and can be started again.
 * Techniques: DT (what failed x what reloads), state transitions (failed -> reloaded -> started; starting -> reloaded -> started).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { connect, json, workerTarget } from './ps1-worker/fixture.mjs'
import { BUDGET, board, boot, call, carrying, createProject, history, idle, next, quiet, sleep, taskOf, when } from './owner-answer/harness.mjs'

const OPTIONS = Object.freeze({ timeout: 560_000 })
const START_ROUTE = '/api/fishball-taskboard/project/start'
const ROW = Object.freeze({ board: 'fishball-taskboard', core: 'fishball-core' })
const PREFIX = Object.freeze({ project: 'session-fishball-project-', task: 'session-fishball-task-' })
const CODE = 'QUOTA'
let h
let main
const fakes = []
/** One DSH connected all along. */
let lasting
before(async () => {
  ({ h, main } = await boot({ taskSessions: false }))
  const fake = await workerTarget('fbtest-reload-lasting')
  fakes.push(fake)
  lasting = { fake, targetId: (await connect(h, fake)).targetId }
  await quiet(main)
}, OPTIONS)
after(async () => { await h?.stop(); for (const fake of fakes) await fake.stop().catch(() => {}) })

const off = (id) => h.call('setRowEnabled', { id, enabled: false })
const on = (id) => h.call('setRowEnabled', { id, enabled: true })
/** Each way the board binds anew, as {away, back}: `away` takes the plugin out, `back` returns it. A reload is one step. */
const RELOADS = Object.freeze({
  'the board row off and on': { away: () => off(ROW.board), back: () => on(ROW.board) },
  'the board row reloaded': { away: async () => {}, back: () => h.call('oaReload', { id: ROW.board }) },
  'the core row off and on': { away: () => off(ROW.core), back: () => on(ROW.core) },
  'the core row reloaded': { away: async () => {}, back: () => h.call('oaReload', { id: ROW.core }) },
})
let patches = 0
const SWEEPS = Object.freeze({
  'the board row\'s config rewritten with a field it does not know': { away: async () => {}, back: () => h.call('oaPatch', { id: ROW.board, config: { taskSessions: false, fbtest: ++patches } }) },
})
/** No new binding, but the board looks through its starts too whenever the list of DSHs or a connection in it changes. */
const LISTS = Object.freeze({
  'a DSH added': { away: async () => {}, back: async () => { const fake = await workerTarget('fbtest-reload-' + ++patches); fakes.push(fake); await connect(h, fake) } },
  'a DSH\'s connection lost and back': {
    async away() {
      await lasting.fake.drop()
      lasting.fake.dropStreams()
      await connection((state) => state !== 'connected', 'lost')
    },
    async back() { await lasting.fake.restore(); await connection((state) => state === 'connected', 'back') },
  },
})
const EVERY = Object.freeze({ ...RELOADS, ...SWEEPS, ...LISTS })
const connection = (accept, label) => when(async () => accept((await h.call('targets')).targets.find(({ targetId }) => targetId === lasting.targetId)?.state), 'the connection is ' + label)
/** The board answers again after a reload. */
async function settled() {
  await when(async () => (await h.request('/api/fishball-taskboard/board')).status === 200, 'the board is back')
  main = (await h.call('ensure')).id
  await sleep(BUDGET.quietMs)
}
async function reload({ away, back }) {
  await away()
  await sleep(500)
  await back()
  await settled()
}

const openedOf = async (sessionId) => (await h.call('oaOpened')).filter((one) => one.sessionId === sessionId)
const turnsOf = async (sessionId) => (await history(sessionId).catch(() => undefined))?.started ?? 0
/** The messages of a session that carry its brief. */
const briefsOf = async (sessionId, goal) => (await carrying(sessionId, goal)).filter((message) => !message.text.startsWith('<system-reminder>')).length
const toldTo = async (manager, id) => (await carrying(manager, id)).filter((message) => message.wakes.length > 0 && !message.text.includes('oard snapshot')).length

// ---------------------------------------------------------------------------------------------- Projects

const projectOf = async (name) => (await board()).projects.find((project) => project.name === name)
/** Main creates a Project; answers {name, goal} at once, whatever becomes of its start. */
async function newProject() {
  const [name, goal] = [next('Reload'), next('goal')]
  const made = h.call('call', { sessionId: main, name: 'taskboard_project', via: 'native', args: { action: 'create', name, goal, criteria: 'fbtest criteria', background: 'fbtest background' } })
  await when(() => projectOf(name), 'the record')
  return { name, goal, made }
}
const FAILURES = Object.freeze({
  'its start failed before the session existed': (prefix) => h.call('oaCreateRule', { prefix, how: 'create' }),
  'its start failed at the brief, the session bound': (prefix) => h.call('oaCreateRule', { prefix, how: 'brief' }),
  'its first turn failed': (prefix) => h.call('oaFailProjects', { code: CODE, prefix }),
})
async function failedProject(how) {
  await FAILURES[how](PREFIX.project)
  const project = await newProject()
  await project.made
  const row = await when(async () => { const found = await projectOf(project.name); return found.projectSessionStatus === 'start-failed' ? found : undefined }, how)
  await h.call('oaFailProjects', { code: null })
  await quiet(main)
  return { ...project, id: row.id, session: row.projectSessionId }
}
const stateOf = async ({ name, id, session }) => {
  const row = await projectOf(name)
  return { status: row.projectSessionStatus, handoff: row.projectHandoff, session: row.projectSessionId, opened: await openedOf(session), turns: await turnsOf(session), told: await toldTo(main, id) }
}
async function startedOnce({ name, goal, session }, where) {
  await when(async () => (await projectOf(name)).projectSessionStatus === 'active' && await turnsOf(session) > 0, where + ': started: ' + json(await projectOf(name)))
  await idle(session)
  await sleep(1_500)
  assert.equal((await projectOf(name)).projectSessionId, session, where + ': the same session')
  assert.equal(await briefsOf(session, goal), 1, where + ': one brief')
  assert.ok((await openedOf(session)).filter(({ method }) => method === 'create').length <= 1, where + ': made once')
}

test('RL1-DT a Project whose start failed (' + Object.keys(FAILURES).join('; ') + ') over each reload: ' + Object.keys(EVERY).join(', ') + ': nothing starts it and main is told nothing more; the owner\'s retry or main\'s start then works, one session, one brief', OPTIONS, async (t) => {
  const failed = []
  for (const how of Object.keys(FAILURES)) failed.push([how, await failedProject(how)])
  const before = await Promise.all(failed.map(([, project]) => stateOf(project)))
  for (const [way, steps] of Object.entries(EVERY)) await t.test(way, async () => {
    await reload(steps)
    for (const [i, [how, project]] of failed.entries()) assert.deepEqual(await stateOf(project), before[i], how)
  })
  for (const [i, [how, project]] of failed.entries()) await t.test('started again: ' + how, async () => {
    if (i % 2 === 0) assert.equal((await h.request(START_ROUTE, { method: 'POST', body: { projectId: project.id } })).json?.ok, true, 'the owner\'s retry')
    else await call(main, 'taskboard_project', { action: 'start', id: project.id })
    await startedOnce(project, how)
  })
})

// ---------------------------------------------------------------------------------------------- tasks

/** A card of the manager whose session it starts; answers {id, goal, starting}. */
async function newTask(manager) {
  const goal = next('goal')
  const { created: [{ id }] } = await call(manager, 'taskboard_add', { tasks: [{ title: next('task'), goal, criteria: 'fbtest criteria', background: 'fbtest background', status: 'in_progress' }] })
  const starting = h.call('call', { sessionId: manager, name: 'taskboard_task', via: 'native', args: { action: 'start', taskId: id } })
  return { id, goal, starting }
}
const itemOf = async (id) => (await board()).handoffs?.flatMap?.((record) => record.items).find((item) => item.taskId === id)
const taskState = async (manager, { id, session }) => ({ session: (await taskOf(id)).taskSessionId ?? null, opened: session ? await openedOf(session) : [], turns: session ? await turnsOf(session) : 0, told: await toldTo(manager, id) })

test('RL2-DT a task whose session start failed, and one whose first turn failed, over each reload: nothing starts them and their manager is told nothing more; its start or words then work, one session, one brief', OPTIONS, async (t) => {
  const project = await createProject()
  await quiet(main, project.session)
  const failed = []
  for (const how of ['its start failed before the session existed', 'its first turn failed']) {
    await FAILURES[how](PREFIX.task)
    const task = await newTask(project.session)
    const out = await task.starting
    if (how === 'its first turn failed') await when(async () => await toldTo(project.session, task.id) > 0, 'the manager hears: ' + how)
    else assert.equal(out.value?.ok, false, 'harness: ' + json(out.value))
    await h.call('oaFailProjects', { code: null })
    failed.push([how, { ...task, session: (await taskOf(task.id)).taskSessionId ?? out.value?.taskSessionId }])
    await quiet(main, project.session)
  }
  const before = await Promise.all(failed.map(([, task]) => taskState(project.session, task)))
  for (const [way, steps] of Object.entries(EVERY)) await t.test(way, async () => {
    await reload(steps)
    for (const [i, [how, task]] of failed.entries()) assert.deepEqual(await taskState(project.session, task), before[i], how)
  })
  for (const [how, task] of failed) await t.test('started again: ' + how, async () => {
    const turns = task.session ? await turnsOf(task.session) : 0
    if (how === 'its first turn failed') await call(project.session, 'taskboard_task', { action: 'message', taskId: task.id, text: next('try again') })
    else await call(project.session, 'taskboard_task', { action: 'start', taskId: task.id })
    const session = await when(async () => (await taskOf(task.id)).taskSessionId, 'its session')
    await when(async () => await turnsOf(session) > turns, 'it runs')
    await idle(session)
    assert.equal(await briefsOf(session, task.goal), 1, 'one brief')
  })
})

// ---------------------------------------------------------------------------------------------- starts cut partway

for (const [way, { away, back }] of Object.entries({ ...RELOADS, ...LISTS })) {
  test('RL3-ST ' + way + ' while a Project\'s and a task\'s session are being made: each goes on by itself, one session, one brief', OPTIONS, async (t) => {
    const project = await createProject()
    await quiet(main, project.session)
    await t.test('a Project', async () => {
      await h.call('oaCreateRule', { prefix: PREFIX.project, how: 'hold' })
      const made = await newProject()
      await when(() => h.call('oaCreateHeld'), 'being made')
      const { projectSessionId: session } = await projectOf(made.name)
      await away()
      const returning = back()
      await sleep(1_500)
      await h.call('oaReleaseCreate')
      await returning
      await settled()
      await startedOnce({ ...made, session }, way)
    })
    await t.test('a task', async () => {
      await h.call('oaCreateRule', { prefix: PREFIX.task, how: 'hold' })
      const task = await newTask(project.session)
      await when(() => h.call('oaCreateHeld'), 'being made')
      await away()
      const returning = back()
      await sleep(1_500)
      await h.call('oaReleaseCreate')
      await returning
      await settled()
      const session = await when(async () => (await taskOf(task.id)).taskSessionId, 'its session: ' + json(await itemOf(task.id) ?? null))
      await when(async () => await turnsOf(session) > 0, 'it runs')
      await idle(session)
      assert.equal(await briefsOf(session, task.goal), 1, 'one brief')
      assert.equal((await openedOf(session)).filter(({ method }) => method === 'create').length, 1, 'made once')
    })
  })

  test('RL4-ST ' + way + ' while the retry of a failed Project makes its session: it ends started or failed, one session, one brief; a failed one can be started again', OPTIONS, async (t) => {
    const project = await failedProject('its start failed before the session existed')
    await h.call('oaCreateRule', { prefix: PREFIX.project, how: 'hold' })
    const retrying = h.request(START_ROUTE, { method: 'POST', body: { projectId: project.id } }).catch(() => undefined)
    await when(() => h.call('oaCreateHeld'), 'being made')
    await away()
    const returning = back()
    await sleep(1_500)
    await h.call('oaReleaseCreate')
    await returning
    await retrying
    await settled()
    const { projectSessionStatus: status } = await projectOf(project.name)
    t.diagnostic(way + ': ' + status)
    assert.ok(['active', 'start-failed'].includes(status), 'not left in between: ' + json(await projectOf(project.name)))
    if (status === 'start-failed') assert.equal((await h.request(START_ROUTE, { method: 'POST', body: { projectId: project.id } })).json?.ok, true, 'a new retry')
    await startedOnce(project, way)
  })
}
