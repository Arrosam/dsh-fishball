// TBPS-BVA-01 (the owner, m06828; procedure §0 with PW R3's SCHEDULE.wakeGapMs): a parallel step's own wake at the scheduler seam
// (src/scheduler.js createScheduler over an in-memory board built with the board's own operations, an injected clock).
// The system rows (procedure-parallel) keep the transport; here the gap's 29 999 / 30 000 ms boundary of a step wake.
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { addTasks } from '../src/board.js'
import { stepped } from '../src/procedures.js'
import { createScheduler } from '../src/scheduler.js'
import { attach, closeBindings, settleProcedure, withChange } from '../src/tasks.js'
import { emptyDoc } from '../src/store.js'
import { BLOCKED_REASON } from './system/constants/board.mjs'
import { PARALLEL } from './system/constants/parallel.mjs'
import { ENTRY_HEAD, SESSION_STATE, STATUS, WAKE_GAP_MS } from './unit/constants.mjs'
import { START, ids, memoryStore } from './unit/scheduler.mjs'

/** Harness: microtask turns for a mocked timer's evaluation to reach notify; test data: the board, target and sessions. */
const SEAM = Object.freeze({ yields: 10, mockApis: Object.freeze(['setTimeout']), closed: 'closed' })
const TITLE = 'fbtest parallel gap'
const stepOf = (name) => ({ name, instruction: '' })
const PROCEDURE = Object.freeze({ name: 'fbtest two-way', stages: [{ steps: [stepOf('Prep')] }, { steps: [stepOf('A'), stepOf('B')] }, { steps: [stepOf('Z')] }] })
const TARGET = Object.freeze({ targetId: 't-fbtest-seam', endpointEpoch: 1 })
const SESSION = Object.freeze({ prep: 's-fbtest-prep', a: 's-fbtest-a', b: 's-fbtest-b' })
const json = (value) => JSON.stringify(value)

async function settle() { for (let i = 0; i < SEAM.yields; i += 1) await setImmediate() }

const bound = (doc, taskId, stepId, sessionId, newId) => attach(doc, { taskId, ...TARGET, sessionId, title: '', stepId }, { at: START, newId }).doc
/** taskboard_step done as the service commits it: the step ends, its sessions are closed, the procedure settles. */
function finished(doc, taskId, stepId, newId) {
  const task = doc.tasks.find((item) => item.id === taskId)
  const { procedure } = stepped(task.procedure, { action: 'done', stepId }, { at: START, newId })
  const next = closeBindings(withChange(doc, task, { procedure }, START), (binding) => binding.stepId === stepId, SEAM.closed, START)
  return settleProcedure(next, taskId, START)
}
/** Row (a): Prep done; in stage 2 A had a session and is done (released), B never had one (todo). */
function gatedBoard() {
  const newId = ids()
  let doc = addTasks(emptyDoc(), { tasks: [{ title: TITLE, procedure: PROCEDURE }] }, START, newId).doc
  const taskId = doc.tasks[0].id
  const stage = (i) => doc.tasks[0].procedure.stages[i].steps.map(({ id }) => id)
  const [prep] = stage(0)
  doc = finished(bound(doc, taskId, prep, SESSION.prep, newId), taskId, prep, newId)
  const [a, b] = stage(1)
  doc = finished(bound(doc, taskId, a, SESSION.a, newId), taskId, a, newId)
  return { doc, taskId, steps: { a, b }, newId }
}

/** The scheduler over `built`; `states` maps a session id to its state (default idle). */
function schedulerOf(t, built, states) {
  const store = memoryStore(built.doc)
  const notices = []
  let at = START
  const scheduler = createScheduler({
    store, now: () => at, newId: built.newId, stateOf: (binding) => states[binding.sessionId] ?? SESSION_STATE.idle,
    deliverable: () => true, notify: async (notice) => { notices.push(notice); return { ok: true } }, logger: { warn: () => {} }, runPoll: async () => false,
  })
  t.after(() => scheduler.dispose())
  return {
    store, notices,
    advance: (ms) => { at += ms; t.mock.timers.tick(ms) },
    async evaluate(stop) { await scheduler.evaluate(stop); await setImmediate(); await scheduler.evaluate() },
  }
}

test('TBPS-BVA-01: with A done and B unstaffed, B\'s todo wake at a stop 29 999 ms after the last wake waits for a timer at 30 000 ms, a stop at the gap wakes at once, one wake per stop, each naming only B; after the third todo wake (the bound) a fourth stop is quiet and B is blocked unstaffed; B staffed idle (in_progress) wakes with the unattended instruction a gap later; B running wakes nothing', async (t) => {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const built = gatedBoard()
  const states = {}
  const f = schedulerOf(t, built, states)
  const task = () => f.store.read().tasks[0]
  const stepLine = (id) => PARALLEL.stepPrefix(id)
  /** `count` wakes so far, each a new key, the newest naming only B (the task then `status`) with `instruction`. */
  const wakes = (count, instruction, label, status = STATUS.todo) => {
    assert.equal(f.notices.length, count, label + ': ' + json(f.notices.map((n) => n.text)))
    if (count === 0) return
    assert.ok(f.notices.every((n) => n.wake === true) && new Set(f.notices.map((n) => n.dedupeKey)).size === count, label + ': wakes with a new key each')
    const { text } = f.notices.at(-1)
    assert.ok(text.includes(ENTRY_HEAD(built.taskId, TITLE, status)) && text.includes(stepLine(built.steps.b)) && text.includes(instruction), label + ': B\'s entry: ' + text)
    assert.ok(!text.includes(stepLine(built.steps.a)), label + ': A is done and never named: ' + text)
  }
  await f.evaluate('s1')
  wakes(1, PARALLEL.instruction.todo, 'the first stop')
  f.advance(WAKE_GAP_MS - 1)
  await f.evaluate('s2')
  wakes(1, PARALLEL.instruction.todo, '1 ms inside the gap')
  f.advance(1)
  await settle()
  wakes(2, PARALLEL.instruction.todo, 'the timer at the gap')
  f.advance(WAKE_GAP_MS)
  await f.evaluate('s3')
  wakes(3, PARALLEL.instruction.todo, 'a stop at the gap')
  await f.evaluate('s3')
  f.advance(WAKE_GAP_MS)
  await f.evaluate()
  wakes(3, PARALLEL.instruction.todo, 'one wake per stop; time alone is no stop')
  // §0 SCHEDULE.stepTodoWakes: the third todo wake is the last; the step is blocked unstaffed and a later stop is quiet.
  f.advance(WAKE_GAP_MS)
  await f.evaluate('s3b')
  wakes(3, PARALLEL.instruction.todo, 'a fourth stop: no fourth todo wake')
  const stalled = task().procedure.stages[1].steps.find((s) => s.id === built.steps.b)
  assert.deepEqual([stalled.status, stalled.blockedReason, task().status], [STATUS.blocked, BLOCKED_REASON.unstaffed, STATUS.blocked], json(task().procedure))
  await f.store.change((doc) => ({ doc: bound(doc, built.taskId, built.steps.b, SESSION.b, built.newId) }))
  f.advance(WAKE_GAP_MS)
  await f.evaluate('s4')
  wakes(4, PARALLEL.instruction.in_progress, 'B staffed, idle', STATUS.inProgress)
  states[SESSION.b] = SESSION_STATE.running
  f.advance(WAKE_GAP_MS)
  await f.evaluate('s5')
  wakes(4, PARALLEL.instruction.in_progress, 'B running', STATUS.inProgress)
})