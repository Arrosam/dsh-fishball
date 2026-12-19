/**
 * TB2b address and publisher routing tests (requirements 1 and 2), written from the requirements only.
 * Covers: FACT_RECIPIENT.project, factAddress/managerAddress equivalence partitions (own task Session
 * present/absent, Default and non-Default Project), and the publisher decision table:
 *   recipient project + callback -> enqueueForProject(projectId, events, taskId) (including p_default);
 *   recipient project + p_default without callback -> manager.enqueueWake (transitional only);
 *   recipient project + non-Default without callback -> no main fallback, durable retry;
 *   recipient task -> enqueueForTask; main/absent -> manager.enqueueWake;
 *   project facts with different taskIds never share one stamped taskId;
 *   project-level fact without a task uses taskId null; transient failure retries same key/lane/stamp.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createBoardFacts } from '../src/board-context.js'
import { FACT_RECIPIENT } from '../src/constants/scheduling.js'
import * as tasks from '../src/tasks.js'
import { emptyDoc, serialQueue } from '../src/store.js'
import { ids } from './unit/scheduler.mjs'
import { TB2B, json } from './tb2b/world.mjs'

const PROJECT_A = TB2B.project.a.id
const PROJECT_B = TB2B.project.b.id
const P_DEFAULT = TB2B.defaultProject

/** A minimal in-memory facts store for driving the publisher alone. */
function factsStore(doc) {
  let current = { ...emptyDoc(), ...doc, facts: doc.facts ?? {} }
  const listeners = new Set()
  const queue = serialQueue()
  return {
    read: () => current,
    canWrite: () => true,
    bindFacts: () => () => {},
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    change(fn) {
      return queue(async () => {
        const before = current
        const { doc: next = before, ...result } = await fn(before)
        if (next !== before) {
          current = next
          for (const listener of listeners) listener(current, before)
        }
        return { before, after: current, result }
      })
    },
  }
}

const fact = (noticeId, extra = {}) => ({
  noticeId, taskIds: ['t_fbtest_one'], wake: true, text: 'fbtest fact ' + noticeId, ...extra,
})
const flushed = async (n = 10) => { for (let i = 0; i < n; i += 1) await setImmediate() }

function fakeCore() {
  const calls = { main: [], project: [], task: [] }
  let view
  const core = {
    calls,
    manager: { async enqueueWake(input) { calls.main.push(JSON.parse(JSON.stringify(input))) } },
    async enqueueForTask(taskId, input) {
      // The publisher passes one event object per task publication (an array is tolerated too).
      calls.task.push({ taskId, events: JSON.parse(JSON.stringify(Array.isArray(input) ? input : [input])) })
    },
    async enqueueForProject(projectId, input, taskId) {
      calls.project.push({ projectId, taskId, events: JSON.parse(JSON.stringify(Array.isArray(input) ? input : [input])) })
    },
    changed(current) { view = current },
    view: () => view,
  }
  return core
}

function factsWorld(t, { facts, withProject = true, withTask = true, core = fakeCore(), setTimer = (fn) => { return { fn, unref() {} } } } = {}) {
  const store = factsStore({ facts: Object.fromEntries(facts.map((item) => [item.noticeId, item])) })
  const board = createBoardFacts({
    store, manager: core.manager,
    ...(withTask ? { enqueueForTask: core.enqueueForTask } : {}),
    ...(withProject ? { enqueueForProject: core.enqueueForProject } : {}),
    changed: core.changed, now: () => 1_000, newId: ids(), setTimer, clearTimer: () => {}, warn: () => {},
  })
  t.after(() => board.dispose())
  return { store, board, core }
}

test('TB2b-ADDR-EP-01 FACT_RECIPIENT carries project; factAddress uses own task Session, managerAddress always owning Project', () => {
  assert.deepEqual({ ...FACT_RECIPIENT }, { main: 'main', task: 'task', project: 'project' })
  assert.equal(Object.isFrozen(FACT_RECIPIENT), true, 'FACT_RECIPIENT stays frozen')
  assert.equal(typeof tasks.managerAddress, 'function', 'tasks.js exports managerAddress(task)')
  const { factAddress, managerAddress } = tasks
  const cases = [
    // label, task, factAddress expected, managerAddress expected
    ['project A with own task Session', { id: 't1', project_id: PROJECT_A, taskSessionId: 'session-fbtest-task-1' }, { recipient: 'task' }, { recipient: 'project', projectId: PROJECT_A }],
    ['project A without task Session (null)', { id: 't2', project_id: PROJECT_A, taskSessionId: null }, { recipient: 'project', projectId: PROJECT_A }, { recipient: 'project', projectId: PROJECT_A }],
    ['project A without task Session (absent)', { id: 't3', project_id: PROJECT_A }, { recipient: 'project', projectId: PROJECT_A }, { recipient: 'project', projectId: PROJECT_A }],
    ['project A blank task Session is absent (empty)', { id: 't4', project_id: PROJECT_A, taskSessionId: '' }, { recipient: 'project', projectId: PROJECT_A }, { recipient: 'project', projectId: PROJECT_A }],
    ['project A blank task Session is absent (spaces)', { id: 't5', project_id: PROJECT_A, taskSessionId: '   ' }, { recipient: 'project', projectId: PROJECT_A }, { recipient: 'project', projectId: PROJECT_A }],
    ['Default with own task Session: fact -> task, manager -> project p_default', { id: 't6', project_id: P_DEFAULT, taskSessionId: 'session-fbtest-task-6' }, { recipient: 'task' }, { recipient: 'project', projectId: P_DEFAULT }],
    ['Default without task Session: both -> project p_default', { id: 't7', project_id: P_DEFAULT, taskSessionId: null }, { recipient: 'project', projectId: P_DEFAULT }, { recipient: 'project', projectId: P_DEFAULT }],
    ['project B with own task Session: manager still project B', { id: 't8', project_id: PROJECT_B, taskSessionId: 'session-fbtest-task-8' }, { recipient: 'task' }, { recipient: 'project', projectId: PROJECT_B }],
  ]
  for (const [label, task, expectedFact, expectedManager] of cases) {
    assert.deepEqual(factAddress(task), expectedFact, label + ': factAddress')
    assert.deepEqual(managerAddress(task), expectedManager, label + ': managerAddress')
  }
})

test('TB2b-PUB-DT-01 recipient project with enqueueForProject routes to its Project (including p_default) and strips recipient, keeping projectId and taskId stamp', async (t) => {
  for (const [label, projectId, taskId] of [['Project A', PROJECT_A, 't_fbtest_one'], ['Default p_default', P_DEFAULT, 't_fbtest_one']]) {
    const core = fakeCore()
    const w = factsWorld(t, { core, facts: [fact('n_fbtest_project_' + label.replace(/\W+/g, '_'), { recipient: 'project', projectId, taskIds: [taskId] })] })
    await flushed()
    assert.equal(core.calls.project.length, 1, label + ': exactly one enqueueForProject call: ' + json(core.calls))
    const [call] = core.calls.project
    assert.equal(call.projectId, projectId, label + ': projectId')
    assert.equal(call.taskId, taskId, label + ': per-record taskId stamp')
    assert.equal(Array.isArray(call.events), true, label + ': events is an array')
    assert.equal(call.events.length, 1, label + ': one event')
    assert.equal(call.events[0].source, 'fishball-taskboard')
    assert.equal(call.events[0].wake, true)
    assert.equal(call.events[0].payloadRef.projectId, projectId, label + ': top-level projectId survives in payloadRef')
    assert.equal(Object.hasOwn(call.events[0].payloadRef, 'recipient'), false, label + ': recipient is publisher-only')
    assert.deepEqual(call.events[0].payloadRef.taskIds, [taskId])
    assert.deepEqual(core.calls.main, [], label + ': never manager.enqueueWake when callback exists')
    assert.deepEqual(core.calls.task, [], label + ': never task lane')
    await flushed()
    assert.deepEqual(w.store.read().facts, {}, label + ': fact cleared after accepted publication')
  }
})

test('TB2b-PUB-DT-02 p_default without enqueueForProject falls back to manager.enqueueWake; a non-Default Project never falls back to main', async (t) => {
  // Transitional wiring: no callback, p_default may still reach main.
  const coreDefault = fakeCore()
  const wDefault = factsWorld(t, {
    core: coreDefault, withProject: false,
    facts: [fact('n_fbtest_pdefault_fallback', { recipient: 'project', projectId: P_DEFAULT })],
  })
  await flushed()
  assert.equal(coreDefault.calls.main.length, 1, 'p_default without callback wakes main: ' + json(coreDefault.calls))
  const [mainInput] = coreDefault.calls.main
  assert.equal(mainInput.key, 'n_fbtest_pdefault_fallback')
  assert.equal(mainInput.payloadRef.projectId, P_DEFAULT, 'p_default projectId is kept for core resolution')
  assert.deepEqual(coreDefault.calls.project, [], 'no callback was supplied')
  assert.deepEqual(coreDefault.calls.task, [], 'not a task lane')
  await flushed()
  assert.deepEqual(wDefault.store.read().facts, {}, 'delivered fact cleared')

  // Non-Default without callback: publication fails, stays durably queued, never falls back to main.
  const coreA = fakeCore()
  const timers = []
  const wA = factsWorld(t, {
    core: coreA, withProject: false, setTimer: (fn) => { const handle = { fn, unref() {} }; timers.push(handle); return handle },
    facts: [fact('n_fbtest_project_no_fallback', { recipient: 'project', projectId: PROJECT_A })],
  })
  await flushed()
  assert.deepEqual(coreA.calls.main, [], 'non-Default project fact must NOT call manager.enqueueWake')
  assert.deepEqual(coreA.calls.task, [], 'not a task lane')
  assert.deepEqual(coreA.calls.project, [], 'no callback')
  assert.ok(wA.store.read().facts.n_fbtest_project_no_fallback, 'failed publication stays queued: ' + json(wA.store.read().facts))
  assert.equal(timers.length, 1, 'retry timer scheduled for durable retry')
})

test('TB2b-PUB-DT-03 recipient task and main/absent keep their existing lanes', async (t) => {
  const core = fakeCore()
  factsWorld(t, {
    core,
    facts: [
      fact('n_fbtest_task_lane', { recipient: 'task', taskIds: ['t_fbtest_task'] }),
      fact('n_fbtest_main_lane', { recipient: 'main', taskIds: ['t_fbtest_main'] }),
      fact('n_fbtest_absent_lane', { taskIds: ['t_fbtest_absent'] }),
    ],
  })
  await flushed()
  assert.equal(core.calls.task.length, 1, 'one task-lane call: ' + json(core.calls))
  assert.deepEqual([core.calls.task[0].taskId, core.calls.task[0].events[0].key], ['t_fbtest_task', 'n_fbtest_task_lane'])
  assert.equal(core.calls.main.length, 2, 'main/absent each go to manager.enqueueWake: ' + json(core.calls))
  assert.deepEqual(core.calls.main.map((item) => item.key).sort(), ['n_fbtest_absent_lane', 'n_fbtest_main_lane'].sort())
  assert.deepEqual(core.calls.project, [], 'no project-lane calls')
})

test('TB2b-PUB-DT-04 project facts for the same turn and project with different taskIds are partitioned per record taskId', async (t) => {
  const core = fakeCore()
  factsWorld(t, {
    core,
    facts: [
      fact('n_fbtest_turn_a', { recipient: 'project', projectId: PROJECT_A, taskIds: ['t_fbtest_a'], turn: 'turn-fbtest-shared' }),
      fact('n_fbtest_turn_b', { recipient: 'project', projectId: PROJECT_A, taskIds: ['t_fbtest_b'], turn: 'turn-fbtest-shared' }),
      fact('n_fbtest_turn_c', { recipient: 'project', projectId: PROJECT_A, taskIds: ['t_fbtest_c'], turn: 'turn-fbtest-shared' }),
    ],
  })
  await flushed()
  assert.equal(core.calls.project.length, 3, 'each stamped taskId gets its own call: ' + json(core.calls.project))
  const seen = new Map()
  for (const call of core.calls.project) {
    assert.equal(call.projectId, PROJECT_A)
    assert.equal(call.events.length, 1, 'no call mixes another task record: ' + json(call))
    const [taskId] = call.events[0].payloadRef.taskIds
    assert.equal(call.taskId, taskId, 'call taskId equals its record taskId: ' + json(call))
    seen.set(taskId, (seen.get(taskId) ?? 0) + 1)
  }
  assert.deepEqual([...seen.keys()].sort(), ['t_fbtest_a', 't_fbtest_b', 't_fbtest_c'])
})

test('TB2b-PUB-BVA-01 project-level fact with no task uses taskId null', async (t) => {
  const core = fakeCore()
  factsWorld(t, {
    core,
    facts: [fact('n_fbtest_project_level', { recipient: 'project', projectId: PROJECT_B, taskIds: [], text: 'fbtest project notice' })],
  })
  await flushed()
  assert.equal(core.calls.project.length, 1, 'one project-lane call: ' + json(core.calls))
  assert.equal(core.calls.project[0].projectId, PROJECT_B)
  assert.equal(core.calls.project[0].taskId, null, 'no task -> null stamp')
  assert.equal(core.calls.project[0].events[0].key, 'n_fbtest_project_level')
})

test('TB2b-PUB-BVA-02 closed final-completion facts use taskId null stamp while payloadRef keeps projectId and taskIds', async (t) => {
  const core = fakeCore()
  factsWorld(t, {
    core,
    facts: [
      fact('n_fbtest_closed_a', { recipient: 'project', projectId: PROJECT_A, taskIds: ['t_fbtest_done_a'], closed: true, reviewId: 'r_a' }),
      fact('n_fbtest_closed_default', { recipient: 'project', projectId: P_DEFAULT, taskIds: ['t_fbtest_done_default'], closed: true, reviewId: 'r_d' }),
    ],
  })
  await flushed()
  assert.equal(core.calls.project.length, 2, 'one project-lane call per closed completion fact: ' + json(core.calls.project))
  for (const call of core.calls.project) {
    assert.equal(call.taskId, null, 'closed completion uses project-level taskId null stamp: ' + json(call))
    assert.equal(call.events.length, 1)
    const event = call.events[0]
    assert.equal(event.payloadRef.projectId, call.projectId, 'payloadRef keeps projectId')
    assert.equal(event.payloadRef.taskIds.length, 1, 'payloadRef keeps the completed task id')
    assert.equal(event.payloadRef.closed, true, 'payloadRef marks closed completion')
  }
  assert.deepEqual(core.calls.main, [], 'closed completions with callback never wake main directly')
})

test('TB2b-PUB-ST-01 transient enqueueForProject failure retries the original key, projectId and taskId, never main', async (t) => {
  const calls = { main: [], project: [] }
  let failFirst = true
  const manager = { async enqueueWake(input) { calls.main.push(input) } }
  const enqueueForProject = async (projectId, input, taskId) => {
    calls.project.push({ projectId, taskId, events: JSON.parse(JSON.stringify(input)) })
    if (failFirst) { failFirst = false; throw Object.assign(new Error('fbtest transient'), { code: 'fbtest-transient' }) }
  }
  const timers = []
  const store = factsStore({ facts: { n_fbtest_retry: fact('n_fbtest_retry', { recipient: 'project', projectId: PROJECT_A, taskIds: ['t_fbtest_retry'] }) } })
  const board = createBoardFacts({
    store, manager, enqueueForProject, changed: () => {}, now: () => 1_000, newId: ids(),
    setTimer: (fn) => { const handle = { fn, unref() {} }; timers.push(handle); return handle }, clearTimer: () => {}, warn: () => {},
  })
  t.after(() => board.dispose())
  await flushed()
  assert.equal(calls.project.length, 1, 'first attempt refused')
  assert.ok(store.read().facts.n_fbtest_retry, 'fact remains queued after failure')
  assert.deepEqual(calls.main, [], 'failure never falls back to main')
  assert.equal(timers.length, 1, 'one retry timer')
  timers[0].fn()
  await flushed()
  assert.equal(calls.project.length, 2, 'retry attempted once')
  const [first, retry] = calls.project
  assert.deepEqual([retry.projectId, retry.taskId], [first.projectId, first.taskId], 'same projectId and taskId on retry')
  assert.equal(retry.events[0].key, first.events[0].key, 'same fact key on retry')
  assert.deepEqual(retry.events, first.events, 'same event payload on retry')
  assert.deepEqual(store.read().facts, {}, 'fact cleared after successful retry')
  assert.deepEqual(calls.main, [], 'still no main fallback')
})
