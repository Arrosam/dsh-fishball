// DESIGN §41.1 / T03: ordinary session IDs are host inputs, not sessions on a connected target.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { DSH, PROCEDURE as RULES, STORE, TOOL, WAIT } from './system/constants.mjs'
import { Taskboard, worldOptions } from './system/world.mjs'
import { KIND, PROCEDURE, STATUS, TEST_INTERVAL_MS, json, stepsOf, v4World } from './v4-support.mjs'

const CARD = Object.freeze({ title: 'fbtest same title', status: STATUS.inProgress })
const ID = Object.freeze({
  a: '00000000-0000-4000-8000-00000000000a', b: '00000000-0000-4000-8000-00000000000b',
  worker: 'session-fbtest-worker', missing: 't_00000000-0000-4000-8000-0000000000ff',
})
const EDIT = Object.freeze({ note: 'fbtest revised A' })
const bind = (w, taskId, taskSessionId) => w.service.taskPort.bindTaskSession({ taskId, taskSessionId })
// Re-open the real reader and service with just the wire data, never references from the writing service.
const reload = (t, w, limits) => v4World(t, { doc: JSON.parse(json(w.doc())), limits })

function privateOwnership(value) {
  const text = json(value)
  assert.doesNotMatch(text, /"taskSessionId"\s*:/)
  for (const session of [ID.a, ID.b]) assert.ok(!text.includes(session), text)
}
/** L06 additive close result: only the closed task's own taskSession.sessionId is exposed; everything else keeps private ownership. */
function privateCloseOwnership(value, expectedSession) {
  const { taskSession, ...rest } = value
  assert.ok(taskSession !== null && typeof taskSession === 'object', 'additive taskSession on close result: ' + json(value))
  assert.equal(taskSession.sessionId, expectedSession, 'close names the closed task\'s own Session: ' + json(taskSession))
  assert.ok(!json(taskSession).includes(expectedSession === ID.b ? ID.a : ID.b), 'the other task\'s Session is not exposed: ' + json(taskSession))
  assert.doesNotMatch(json(taskSession), /"taskSessionId"\s*:/)
  privateOwnership(rest)
}

async function pair(w) {
  const out = await w.add([{ ...CARD, procedure: PROCEDURE() }, CARD])
  assert.equal(out.ok, true, json(out))
  const [a, b] = out.created.map(({ id }) => id)
  assert.notEqual(a, b)
  for (const id of [a, b]) assert.equal(w.task(id).title, CARD.title)
  return [a, b]
}

function checkCard(w, taskId, expectedSession, workers = []) {
  const port = w.service.taskPort
  const taskSessionId = port.taskSessionIdFor(taskId)
  assert.equal(taskSessionId, expectedSession, taskId)
  const reverse = port.taskIdForSession(taskSessionId ?? ID.worker)
  assert.equal(reverse, taskSessionId === null ? null : taskId)
  const card = w.service.view().tasks.find((task) => task.id === taskId)
  privateOwnership(card)
  const sessions = card.sessions.map(({ sessionId }) => sessionId)
  assert.deepEqual(sessions, workers, taskId)
  if (card.procedure) {
    const staffed = stepsOf(card).flatMap((step) => step.sessions)
    assert.deepEqual(staffed, card.sessions.map(({ bindingId }) => bindingId), taskId)
  }
  return { taskId, taskSessionId, reverse, sessions }
}

async function attachWorker(w, taskId, stepId) {
  const attached = await w.attachTool(taskId, { stepId, sessionId: ID.worker })
  assert.equal(attached.ok, true, json(attached))
  assert.ok(attached.bindingId)
  return { taskId, bindingId: attached.bindingId, sessionId: ID.worker, endedAt: null }
}

function checkpoint(w, phase, cards, expectedBindings = []) {
  const bindings = w.doc().bindings.map(({ taskId, bindingId, sessionId, endedAt }) => ({ taskId, bindingId, sessionId, endedAt }))
  assert.deepEqual(bindings, expectedBindings, phase)
  assert.equal(w.service.taskPort.taskIdForSession(ID.worker), null)
  if (process.env.FBTEST_T03_EVIDENCE) process.stdout.write('T03 ' + json({ phase, cards, bindings }) + '\n')
}

test('T03-1/2: same-title concurrent bindings survive edits, step staffing, detach and cold reads', async (t) => {
  const initial = await v4World(t)
  const [a, b] = await pair(initial)
  const cards = (w, workers) => [checkCard(w, a, ID.a, workers), checkCard(w, b, ID.b)]
  const results = await Promise.all([bind(initial, a, ID.a), bind(initial, b, ID.b)])
  for (const result of results) assert.equal(result.ok, true, json(result))
  checkpoint(initial, 'bound', cards(initial))
  const w = await reload(t, initial)
  checkpoint(w, 'cold', cards(w))
  await w.ok({ id: a, ...EDIT })
  assert.equal(w.task(a).note, EDIT.note)
  checkpoint(w, 'revised', cards(w))

  // A task identity must neither staff a step nor trip the 'ever attached' procedure edit gate (§9).
  const [step] = stepsOf(w.task(a))
  assert.equal((await w.service.taskPort.check({ taskId: a, stepId: step.id })).ok, true)
  await w.ok({ id: b, procedure: PROCEDURE() })
  const binding = await attachWorker(w, a, step.id)
  checkpoint(w, 'attached', cards(w, [ID.worker]), [binding])
  assert.equal(w.doc().bindings[0].stepId, step.id)
  w.advance(TEST_INTERVAL_MS)
  const detached = await w.service.detach({ taskId: a, bindingId: binding.bindingId })
  assert.equal(detached.closed, true, json(detached))
  const ended = { ...binding, endedAt: w.now() }
  checkpoint(w, 'detached', cards(w), [ended])
  const cold = await reload(t, w)
  checkpoint(cold, 'cold after detach', cards(cold), [ended])
  assert.equal(cold.task(a).note, EDIT.note)
  assert.equal((await cold.update({ id: a, procedure: null })).code, RULES.code.started)
})

test('T03-3: worker-only C never acquires a task session, even after reload', async (t) => {
  const w = await v4World(t)
  const c = await w.addOne(CARD.title)
  checkCard(w, c, null)
  const worker = await attachWorker(w, c)
  const observe = (phase, board) => checkpoint(board, phase, [checkCard(board, c, null, [ID.worker])], [worker])
  observe('worker only', w)
  observe('worker only cold', await reload(t, w))
})

test('T03 uniqueness: a contested ID has one winner; neither side can be overwritten', async (t) => {
  const w = await v4World(t)
  const ids = await pair(w)
  const results = await Promise.all(ids.map((id) => bind(w, id, ID.a)))
  const winners = ids.filter((_, index) => results[index].ok === true)
  assert.equal(winners.length, 1, json(results))
  const [winner] = winners
  const other = ids.find((id) => id !== winner)
  const cold = await reload(t, w)
  for (const [taskId, session] of [[winner, ID.b], [other, ID.a], [ID.missing, ID.b], [other, ''], [other, '  ']]) {
    const out = await bind(cold, taskId, session)
    assert.equal(out.ok, false, json({ taskId, session, out }))
    checkCard(cold, winner, ID.a)
    checkCard(cold, other, null)
    assert.equal(cold.service.taskPort.taskIdForSession(ID.b), null)
    assert.equal(cold.service.taskPort.taskSessionIdFor(ID.missing), null)
  }
})

test('T03 closure: no first binding on a pruning candidate; an existing pair replays without a write', async (t) => {
  const w = await v4World(t)
  const oldest = await w.addOne(CARD.title)
  const retained = await w.addOne(CARD.title)
  assert.equal((await bind(w, retained, ID.b)).ok, true)
  await w.ok({ id: oldest, status: STATUS.dropped })
  w.advance(TEST_INTERVAL_MS)
  privateCloseOwnership(await w.ok({ id: retained, status: STATUS.dropped }), ID.b)
  privateCloseOwnership(await w.ok({ id: retained, status: STATUS.done }), ID.b)
  await w.tick()
  checkCard(w, retained, ID.b)

  // Lowering the cap takes effect at the next edit. A false success here could erase the very card it bound.
  const cold = await reload(t, w, { closedTasks: 1 })
  assert.equal(cold.task(oldest).status, STATUS.dropped)
  assert.equal(cold.task(retained).status, STATUS.done)
  const before = json(cold.doc())
  const commits = cold.commits.length
  for (const [id, session, ok] of [[oldest, ID.a, false], [retained, ID.b, true]]) {
    const out = await bind(cold, id, session)
    assert.equal(out.ok, ok, json(out))
    assert.equal(cold.commits.length, commits)
    assert.equal(json(cold.doc()), before)
  }
  assert.equal(cold.service.taskPort.taskIdForSession(ID.a), null)
  checkCard(cold, retained, ID.b)
  await cold.addOne(CARD.title)
  assert.equal(cold.task(oldest), undefined)
  checkCard(cold, retained, ID.b)
})

test('T03: model-supplied IDs cannot bind work or watches; the host can bind a watch', async (t) => {
  const w = await v4World(t)
  const forged = { taskSessionId: ID.b }
  await w.add([{ ...CARD, ...forged }])
  // A new watching task takes none either.
  const watching = await w.add([{ title: CARD.title, kind: KIND.watching, status: STATUS.watching, watch: { prompt: 'fbtest look' }, ...forged }])
  assert.deepEqual([watching.ok, watching.field], [false, 'tasks[0].taskSessionId'], json(watching))
  const id = await w.addOne(CARD.title)
  await w.update({ id, ...EDIT, ...forged })
  for (const task of w.doc().tasks) checkCard(w, task.id, null)
  assert.equal(w.service.taskPort.taskIdForSession(ID.b), null)
  const watch = await w.watching(CARD.title)
  assert.equal((await bind(w, watch, ID.a)).ok, true)
  const cold = await reload(t, w)
  assert.equal(cold.task(watch).kind, KIND.watching)
  checkCard(cold, watch, ID.a)
  checkCard(cold, id, null)
})

const DISK = 'tb-task-identity'
test('T03-host: private ownership survives disk schema parsing and a manager edit', { timeout: WAIT.testMs }, async (t) => {
  // DSH owns the unit header. Seed the binding via the host port on a real, freshly initialized board.
  const home = newHome(DISK)
  let world
  t.after(async () => { try { await world?.stop() } finally { removeHome(home, DISK) } })
  async function boot() {
    world = await bootWorld(home, worldOptions())
    const tb = new Taskboard(world)
    await tb.startManager()
    return tb
  }
  const initial = await boot()
  const id = await initial.addOne(CARD.title)
  await world.stop()
  const file = path.join(home, DSH.storagesDir, STORE.domain + DSH.json)
  const unit = JSON.parse(readFileSync(file, 'utf8'))
  const w = await v4World(t, { doc: unit.global })
  assert.equal((await bind(w, id, ID.a)).ok, true)
  writeFileSync(file, json({ ...unit, global: w.doc() }))
  const tb = await boot()
  privateOwnership(await tb.read())
  privateOwnership(await tb.board())
  privateOwnership(await tb.ok(TOOL.update, { id, ...EDIT }))
  const cold = await v4World(t, { doc: await tb.storedBoard() })
  assert.equal(cold.task(id).note, EDIT.note)
  checkCard(cold, id, ID.a)
  for (const name of [TOOL.add, TOOL.update]) {
    const schema = await tb.call('toolParameters', { sessionId: tb.manager, name })
    assert.ok(schema.properties, name)
    privateOwnership(schema)
  }
})
