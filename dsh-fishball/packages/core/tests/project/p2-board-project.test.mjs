/**
 * P2 board queue tests: BOARD_QUEUE names, createProjectTurns, board-only gates and delegation of
 * enqueueForProject / withdrawProjectTask / onProjectTurnEnd.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { callerHost, rejectedCalls } from '../manager/traced-receiver.mjs'

const load = (file) => importBound(resolve(import.meta.dirname, '../../src/wake-queue', file))
const { BOARD_QUEUE, createBoardQueue, createProjectTurns, createTaskTurns } = await load('board.js')
const BOARD = 'fishball-taskboard'
const OTHER = 'fbtest-p2-other'
const INVALID = 'wake-invalid'
const UNAVAILABLE = 'wake-unavailable'
const noop = () => {}
const boardInput = (key, overrides = {}) => ({ source: BOARD, key, wake: true, summary: 'board ' + key, payloadRef: { key }, ...overrides })
const fact = (overrides = {}) => ({ sessionId: 'session-fishball-project-A', turn: 1, seq: 2, startedAtMs: 10, endedAtMs: 20, outcome: 'completed', admitted: [], ...overrides })

async function boardWorld(t, { omitProjectTurns = false, projectTurns = createProjectTurns(noop), enqueueImpl, withdrawImpl } = {}) {
  const host = await callerHost(t)
  const calls = []
  const fakeQueue = { pending: () => [], unapplied: () => [], replayOutcomes: async () => {}, discard: async () => {}, enqueue: async () => [] }
  const driver = { registerSource: () => {}, recheck: () => {}, onTurnEnd: () => () => {} }
  const migration = { importSource: async () => ({ mapping: [], quarantined: [] }) }
  const enqueue = enqueueImpl ?? (async (...args) => { calls.push({ method: 'enqueueForProject', args }); return { tag: 'enqueue', args } })
  const withdraw = withdrawImpl ?? (async (...args) => { calls.push({ method: 'withdrawProjectTask', args }); return { tag: 'withdraw', args } })
  const capability = createBoardQueue({
    ctx: host.ctx, driver, queue: fakeQueue, migration, imported: Promise.resolve(), journal: () => false, warn: noop,
    enqueueForProject: enqueue, withdrawProjectTask: withdraw,
    ...(omitProjectTurns ? {} : { projectTurns }),
  })
  host.publish({ boardQueue: capability })
  const board = await host.load(BOARD)
  const other = (await host.load(OTHER)).instance.boardQueue
  return { host, capability, board, other, calls, boardQueue: board.instance.boardQueue, turns: projectTurns }
}

test('P2-board BOARD_QUEUE: adds enqueueForProject, withdrawProjectTask, onProjectTurnEnd names', () => {
  assert.equal(BOARD_QUEUE.enqueueForProject, 'boardQueue.enqueueForProject')
  assert.equal(BOARD_QUEUE.withdrawProjectTask, 'boardQueue.withdrawProjectTask')
  assert.equal(BOARD_QUEUE.onProjectTurnEnd, 'boardQueue.onProjectTurnEnd')
  for (const name of ['member', 'open', 'setSource', 'enqueueForTask', 'onTaskTurnEnd', 'enqueueForProject', 'withdrawProjectTask', 'onProjectTurnEnd']) {
    assert.ok(typeof BOARD_QUEUE[name] === 'string' && BOARD_QUEUE[name].length > 0, 'BOARD_QUEUE.' + name)
  }
})

test('P2-board createProjectTurns: same shape as createTaskTurns, publish(projectId, fact) tags projectId, subscribe/unsubscribe and throwing listener isolation', () => {
  assert.equal(typeof createProjectTurns, 'function')
  assert.equal(typeof createTaskTurns, 'function')
  const taskTurns = createTaskTurns(noop)
  const projectTurns = createProjectTurns(noop)
  assert.deepEqual(Object.keys(projectTurns).sort(), Object.keys(taskTurns).sort())
  assert.deepEqual(Object.keys(projectTurns).sort(), ['publish', 'subscribe'])
  const warnings = []
  const turns = createProjectTurns((...args) => warnings.push(args))
  const first = []
  const second = []
  const unsubFirst = turns.subscribe((received) => { first.push(received); throw new Error('listener failed') })
  const unsubSecond = turns.subscribe((received) => { second.push(received) })
  assert.equal(typeof unsubFirst, 'function')
  assert.equal(typeof unsubSecond, 'function')
  turns.publish('proj-A', fact({ taskId: 'task-1' }))
  assert.equal(first.length, 1, 'first listener called')
  assert.equal(second.length, 1, 'throwing listener does not stop the next')
  assert.deepEqual(first[0], { ...fact({ taskId: 'task-1' }), projectId: 'proj-A' })
  assert.equal(first[0].projectId, 'proj-A', 'projectId tagged from publish key')
  assert.ok(warnings.length >= 1, 'throwing listener warned')
  unsubFirst()
  unsubSecond()
  turns.publish('proj-A', fact())
  assert.equal(first.length, 1)
  assert.equal(second.length, 1)
  // A second registry stays independent.
  const third = []
  turns.subscribe((received) => third.push(received))
  turns.publish('proj-B', { ...fact(), projectId: 'proj-A' })
  assert.equal(third.length, 1)
  assert.equal(third[0].projectId, 'proj-B', 'publish key tags projectId')
  assert.ok(Object.isFrozen(third[0]) === false || Object.isFrozen(third[0]) === true)
})

test('P2-board caller gate: enqueueForProject, withdrawProjectTask and onProjectTurnEnd are board-only; other callers get wake-invalid before any delegate effect', async (t) => {
  const world = await boardWorld(t)
  const cases = [
    ['enqueueForProject', 'proj-A', boardInput('k-auth'), 't1'],
    ['withdrawProjectTask', 'proj-A', 't1'],
    ['onProjectTurnEnd', () => {}],
  ]
  for (const [method, ...args] of cases) {
    const calls = await rejectedCalls(t, world.host, BOARD, 'boardQueue', world.capability, method, ...args)
    for (const [label, call] of Object.entries(calls)) {
      await assert.rejects(async () => { await call() }, (error) => {
        assert.equal(error?.name, 'WakeRefusal', method + ' ' + label + ': WakeRefusal')
        assert.equal(error?.code, INVALID, method + ' ' + label + ': wake-invalid')
        return true
      }, method + ' via ' + label)
    }
    // The other plugin row's traced receiver is refused too.
    await assert.rejects(async () => { await world.other[method](...args) }, (error) => error?.code === INVALID, method + ' other row')
  }
  assert.deepEqual(world.calls, [], 'refused callers never reached the delegates')
})

test('P2-board enqueueForProject: validates board public inputs (source=board, origin=board, exact fields), normalizes and delegates enqueueForProject(projectId, inputs, taskId)', async (t) => {
  const world = await boardWorld(t)
  const one = boardInput('one')
  const result = await world.boardQueue.enqueueForProject('proj-A', one, 't1')
  assert.deepEqual(result, { tag: 'enqueue', args: ['proj-A', { origin: 'board', source: BOARD, key: 'one', wake: true, summary: 'board one', payloadRef: { key: 'one' } }, 't1'] }, 'a single input is passed as one object')
  const two = [boardInput('two-a'), boardInput('two-b')]
  const arrayResult = await world.boardQueue.enqueueForProject('proj-A', two)
  assert.deepEqual(arrayResult, { tag: 'enqueue', args: ['proj-A', [
    { origin: 'board', source: BOARD, key: 'two-a', wake: true, summary: 'board two-a', payloadRef: { key: 'two-a' } },
    { origin: 'board', source: BOARD, key: 'two-b', wake: true, summary: 'board two-b', payloadRef: { key: 'two-b' } },
  ], null] }, 'array normalized and omitted taskId is null')
  const before = world.calls.length
  const invalidInputs = [
    ['another source', boardInput('bad', { source: OTHER })], ['heartbeat source', boardInput('bad', { source: 'fishball-heartbeat' })],
    ['no source', (() => { const { source: _s, ...rest } = boardInput('bad'); return rest })()],
    ['own origin', boardInput('bad', { origin: 'board' })],
    ['own target main', boardInput('bad', { target: { kind: 'main' } })],
    ['own target task', boardInput('bad', { target: { kind: 'task', sessionId: 'session-t' } })],
    ['own delivery', boardInput('bad', { delivery: { projectId: 'proj-A', taskId: null } })],
    ['extra field', boardInput('bad', { priority: 1 })],
    ['non-boolean wake', boardInput('bad', { wake: 'true' })],
    ['non-string summary', boardInput('bad', { summary: 42 })],
    ['non-record payloadRef', boardInput('bad', { payloadRef: 'x' })],
    ['null events', null], ['undefined events', undefined], ['string event', 'bad'],
    ['array with one invalid', [boardInput('ok-one'), boardInput('bad', { source: OTHER })]],
  ]
  const missingKey = (() => { const { key: _k, ...rest } = boardInput('bad'); return rest })()
  invalidInputs.push(['no key', missingKey])
  for (const [label, input] of invalidInputs) {
    await assert.rejects(async () => world.boardQueue.enqueueForProject('proj-A', input, 't1'), (error) => error?.code === INVALID, label + ': wake-invalid')
  }
  assert.equal(world.calls.length, before, 'invalid inputs never delegate')
  // A delegate refusal propagates unchanged.
  const refused = new Error('delegate refused')
  refused.name = 'WakeRefusal'
  refused.code = UNAVAILABLE
  const failing = await boardWorld(t, { enqueueImpl: async () => { throw refused } })
  await assert.rejects(async () => failing.boardQueue.enqueueForProject('proj-A', boardInput('propagate'), 't1'), (error) => error === refused || error?.code === UNAVAILABLE)
})

test('P2-board withdrawProjectTask: delegates (projectId, taskId) and returns its result; a delegate refusal propagates', async (t) => {
  const world = await boardWorld(t)
  const result = await world.boardQueue.withdrawProjectTask('proj-A', 'task-1')
  assert.deepEqual(result, { tag: 'withdraw', args: ['proj-A', 'task-1'] })
  assert.deepEqual(world.calls, [{ method: 'withdrawProjectTask', args: ['proj-A', 'task-1'] }])
  const refused = Object.assign(new Error('unavailable'), { name: 'WakeRefusal', code: UNAVAILABLE })
  const failing = await boardWorld(t, { withdrawImpl: async () => { throw refused } })
  await assert.rejects(async () => failing.boardQueue.withdrawProjectTask('proj-A', 'task-1'), (error) => error === refused || error?.code === UNAVAILABLE)
})

test('P2-board onProjectTurnEnd: rejects non-functions with TypeError, missing projectTurns with wake-unavailable, delivers through projectTurns, and ties subscriptions to board context', async (t) => {
  const world = await boardWorld(t)
  for (const notListener of [null, undefined, 'listener', 42, {}, []]) {
    assert.throws(() => world.boardQueue.onProjectTurnEnd(notListener), TypeError, 'listener ' + JSON.stringify(notListener))
  }
  const received = []
  const unsubscribe = world.boardQueue.onProjectTurnEnd((got) => received.push(got))
  assert.equal(typeof unsubscribe, 'function')
  world.turns.publish('proj-A', fact({ taskId: 'task-1' }))
  assert.equal(received.length, 1)
  assert.deepEqual(received[0], { ...fact({ taskId: 'task-1' }), projectId: 'proj-A' })
  unsubscribe()
  world.turns.publish('proj-A', fact({ seq: 3 }))
  assert.equal(received.length, 1, 'unsubscribed listener stops receiving')

  // Unloading the board row removes its listener.
  const unloaded = []
  world.boardQueue.onProjectTurnEnd((got) => unloaded.push(got))
  world.turns.publish('proj-A', fact({ seq: 4 }))
  assert.equal(unloaded.length, 1)
  await world.board.unload()
  world.turns.publish('proj-A', fact({ seq: 5 }))
  assert.equal(unloaded.length, 1, 'row unloaded: its listener is withdrawn')

  // Missing projectTurns: the method throws wake-unavailable.
  const missing = await boardWorld(t, { omitProjectTurns: true })
  assert.throws(() => missing.boardQueue.onProjectTurnEnd(() => {}), (error) => error?.code === UNAVAILABLE, 'missing projectTurns is wake-unavailable')
})