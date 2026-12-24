/**
 * Simple watches end to end (docs/design/simple-watch): the package's own index.js in a booted DSH (./system/world.mjs) on the real clock.
 * Main sets watches of every minute for the session of another Project, for a task of it and for itself; each check arrives on its own lane
 * and on no other; found and pause end what they should, and a watch left alone goes on. The file waits for two real minutes.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { FAKE_CORE } from './system/constants.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-simple-watch', { env: { [FAKE_CORE.taskRolesEnv]: '1' } })
const TOOL = Object.freeze({ add: 'taskboard_add', update: 'taskboard_update', watch: 'taskboard_watch', own: 'taskboard_watch_own' })
const ROUTE = Object.freeze({ save: '/api/fishball-taskboard/watch/save', pause: '/api/fishball-taskboard/watch/pause' })
const MINUTE = 60_000
const PATIENCE = Object.freeze({ ms: 90_000, pollMs: 250 })
const accepted = (out, label) => { assert.equal(out?.ok, true, label + ': ' + json(out)); return out }

test('SW-SYS-01 main\'s watches for another Project, for a task of it and for itself: checks on the right lanes; found, pause; the others go on', async () => {
  const tb = await world()
  /** Main itself, never routed to the Project's session as the older rows' helper does. */
  const main = async (name, args) => (await tb.call('tool', { sessionId: tb.manager, name, args })).value
  const project = await tb.createProject('fbtest watched project')
  const items = { project: { target: 'project' }, task: { target: 'task' }, goesOn: { target: 'project' }, paused: { target: 'project' } }
  const setAt = Date.now()
  const out = accepted(await main(TOOL.add, { project: project.id, tasks: Object.entries(items).map(([name, { target }]) => ({ kind: 'watching', watch: { prompt: 'fbtest look at ' + name, everyMinutes: 1, target } })) }), 'main adds for another Project')
  const ids = Object.fromEntries(Object.keys(items).map((name, index) => [name, out.created[index].id]))
  ids.main = accepted(await main(TOOL.add, { tasks: [{ kind: 'watching', watch: { prompt: 'fbtest look at main', everyMinutes: 1, target: 'project' } }] }), 'main adds for itself').created[0].id
  const owners = accepted((await tb.post(ROUTE.save, { project: project.id, prompt: 'fbtest look at owner', everyMinutes: 1440 })).json, 'the owner adds one')
  assert.equal(owners.created[0].watch.turnsPerDay, 1)
  const session = await tb.session()
  accepted(await tb.call('coreTaskSession', { sessionId: session, taskId: ids.task }), 'the watching task has its session')
  assert.equal((await main(TOOL.update, { id: ids.project, note: 'fbtest' })).code, 'task-not-in-project', 'main changes nothing else there')

  const isCheck = (event) => typeof event.payloadRef?.checkId === 'string'
  const read = async () => {
    const [tasks, projects] = [await tb.call('coreTaskQueue'), await tb.call('coreProjectQueue')]
    const calls = [...tasks.map((call) => ({ ...call, lane: 'task' })), ...projects.map((call) => ({ ...call, lane: call.projectId }))]
    return calls.flatMap(({ lane, at, events }) => events.filter(isCheck).map((event) => ({ lane, at, id: event.payloadRef.taskIds[0], armId: event.payloadRef.checkId, text: event.summary })))
  }
  const of = (list, name) => list.filter(({ id }) => id === ids[name])
  let checks
  const first = await until(async () => { checks = await read(); return Object.keys(ids).every((name) => of(checks, name).length > 0) }, PATIENCE.ms, PATIENCE.pollMs)
  assert.ok(first, 'every watch checked: ' + json(checks))
  assert.ok(checks.every(({ at }) => at - setAt >= MINUTE), 'none early: ' + json(checks.map(({ at }) => at - setAt)))
  for (const [name, lane] of Object.entries({ project: project.id, goesOn: project.id, paused: project.id, main: 'p_default', task: 'task' })) {
    assert.deepEqual(of(checks, name).map((check) => check.lane), [lane], name)
    assert.ok(of(checks, name)[0].text.includes('fbtest look at ' + name), name)
  }

  const armOf = (name) => of(checks, name)[0].armId
  const report = (name) => ({ action: 'found', armId: armOf(name), text: 'fbtest found ' + name })
  assert.equal((await main(TOOL.watch, { id: ids.project, ...report('project') })).ok, false, 'main cannot report for the Project\'s session')
  accepted(await tb.projectTool(project.id, TOOL.watch, { id: ids.project, ...report('project') }), 'the Project\'s session')
  accepted((await tb.call('tool', { sessionId: session, name: TOOL.own, args: { taskId: ids.task, ...report('task') } })).value, 'the task\'s session')
  accepted(await main(TOOL.watch, { id: ids.main, action: 'pause' }), 'main pauses its own')
  const board = async () => new Map((await tb.board()).tasks.map((task) => [task.id, task]))
  accepted((await tb.post(ROUTE.pause, { taskId: ids.paused, expectedVersion: (await board()).get(ids.paused).version })).json, 'the owner pauses one')
  const second = await until(async () => { checks = await read(); return of(checks, 'goesOn').length > 1 }, PATIENCE.ms, PATIENCE.pollMs)
  assert.ok(second, 'the watch left alone checks again')
  assert.ok(of(checks, 'goesOn')[1].at - of(checks, 'goesOn')[0].at >= MINUTE - 1_000)
  assert.deepEqual(['project', 'task', 'main', 'paused'].map((name) => of(checks, name).length), [1, 1, 1, 1])
  const cards = await board()
  assert.deepEqual(Object.keys(ids).map((name) => [name, cards.get(ids[name]).watch.state]), [['project', 'fired'], ['task', 'fired'], ['goesOn', 'armed'], ['paused', 'paused'], ['main', 'paused']])
  for (const name of ['project', 'task']) assert.equal(cards.get(ids[name]).latestReport.text, 'fbtest found ' + name)
})
