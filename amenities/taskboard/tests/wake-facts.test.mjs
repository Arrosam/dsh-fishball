import assert from 'node:assert/strict'
import { WORK_BRIEF } from './work-brief.mjs'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createBoardFacts } from '../src/board-context.js'
import { importBoardFacts } from '../src/migration.js'
import { addTasks } from '../src/board.js'
import { ids, START } from './unit/scheduler.mjs'
import { memoryBoardStore, PROCEDURE, STATUS } from './v4-support.mjs'

const SESSION = 'manager-A'
const TASKS = ['First unattended', 'Second unattended', 'Third unattended']
const end = (seq, origin, outcome = 'completed') => ({
  seq, sessionId: SESSION, outcome, turn: seq, startedAtMs: START, endedAtMs: START + seq,
  admitted: origin ? [{ seq, origin, source: origin, key: 'turn-' + seq, legacy: false,
    class: origin === 'board' ? 'ordinary' : 'immediate' }] : [],
})

async function board(t, intercept) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = await memoryBoardStore()
  const holds = new Set()
  const stateOf = () => 'idle'
  const migration = { async importSource({ collect, cleanup }) {
    await collect()
    await cleanup({ mapping: [], quarantined: [] })
  } }
  await importBoardFacts(store, { migration, stateOf, journal: () => false, pendingOwned: () => false })
  const newId = ids()
  const calls = []
  const manager = {
    async enqueueWake(input) {
      const batch = [input].flat()
      const accept = () => calls.push(structuredClone(batch))
      if (intercept) return intercept(batch, accept, store.read().tasks)
      accept()
    },
  }
  const facts = createBoardFacts({ store, manager, newId, stateOf, held: () => holds, now: () => START })
  t.after(() => facts.dispose())
  const evaluate = async (fact) => { await facts.evaluate(fact); await setImmediate() }
  async function add(titles, options) {
    if (titles.length) await store.change((doc) => addTasks(doc, {
      tasks: titles.map((title) => ({ ...WORK_BRIEF, title, status: STATUS.inProgress, ...options })),
    }, START, newId))
    await evaluate()
  }
  return { calls, evaluate, add, holds, store }
}

for (const count of [0, 1, TASKS.length]) {
  test('D4: one atomic repeat set per completed turn for ' + count + ' unhandled tasks', async (t) => {
    const w = await board(t)
    const titles = TASKS.slice(0, count)
    await w.add(titles)
    w.calls.length = 0 // already actionable at bootstrap, independently of any end
    const keys = new Set()
    for (const [index, origin] of ['owner', 'heartbeat', 'board', null, 'channel'].entries()) {
      const fact = end(index + 1, origin)
      await w.evaluate(fact)
      if (count) {
        assert.equal(w.calls.length, 1)
        const batch = w.calls.shift()
        assert.equal(batch.length, count)
        assert.deepEqual(batch.map(({ payloadRef }) => payloadRef.taskIds).sort(), w.store.read().tasks.map(({ id }) => [id]).sort())
        for (const event of batch) {
          assert.equal(event.source, 'fishball-taskboard')
          assert.equal(event.wake, true)
          assert.ok(event.key && !keys.has(event.key))
          keys.add(event.key)
        }
      }
      await w.evaluate(fact)
      await w.evaluate()
      assert.deepEqual(w.calls, [], 'duplicate end or unchanged poll published work')
    }
  })
}

for (const outcome of ['stopped', 'interrupted', 'teardown']) {
  test('D4: no completed-turn repeats on ' + outcome, async (t) => {
    const w = await board(t)
    await w.add(TASKS)
    w.calls.length = 0
    await w.evaluate(end(1, 'owner', outcome))
    assert.deepEqual(w.calls, [])
  })
}

for (const accepted of [true, false]) {
  test('audit: stalled board publisher ' + (accepted ? 'after' : 'before') + ' acceptance cannot reserve later work', async (t) => {
    const held = Promise.withResolvers()
    const [a, b, c] = TASKS
    const w = await board(t, (batch, accept, tasks) => {
      const firstId = tasks.find(({ title }) => title === a).id
      if (!batch.some(({ payloadRef }) => payloadRef.taskIds.includes(firstId))) return accept()
      if (accepted) accept()
      return held.promise
    })
    const first = w.add([a])
    await setImmediate()
    const second = w.add([b])
    await setImmediate()
    const visible = () => new Set(w.calls.flat().flatMap(({ payloadRef }) => payloadRef.taskIds.map((id) => w.store.read().tasks.find((task) => task.id === id).title)))
    assert.deepEqual(visible(), new Set(accepted ? [a, b] : [b]))
    if (accepted) held.resolve()
    else held.reject(new Error('publication refused'))
    await Promise.all([first, second])
    await w.add([c])
    assert.ok(visible().has(c))
  })
}

test('D4: two parallel steps still repeat as one task; a held task does not repeat', async (t) => {
  const w = await board(t)
  await w.add([TASKS[0]], { procedure: PROCEDURE() })
  const [task] = w.store.read().tasks
  w.calls.length = 0
  await w.evaluate(end(1, 'board'))
  assert.deepEqual(w.calls.flat().map(({ payloadRef }) => payloadRef.taskIds), [[task.id]])
  w.calls.length = 0
  w.holds.add(task.id)
  await w.evaluate(end(2, 'owner'))
  assert.deepEqual(w.calls, [])
})
