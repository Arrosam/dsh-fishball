// TBPS-BVA-01 (the owner, m06828; procedure §0): a parallel step's own wake at the scheduler seam (src/scheduler.js
// createScheduler over an in-memory board built with the board's own operations, an injected clock). The system rows
// (procedure-parallel) keep the transport. The wake idle trigger (the owner, 2026-12-10): the board has no gap (the old
// SCHEDULE.wakeGapMs is gone); core now owns idle timing, so here a stop
// wakes at once however soon after the last wake; TEST_INTERVAL_MS is only test spacing.
import assert from 'node:assert/strict'
import { WORK_BRIEF } from './work-brief.mjs'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { addTasks, updateTask } from '../src/board.js'
import { stepped } from '../src/procedures.js'
import { attach, closeBindings, settleProcedure, withChange } from '../src/tasks.js'
import { emptyDoc } from '../src/store.js'
import { PARALLEL } from './system/constants/parallel.mjs'
import { ENTRY_HEAD, SESSION_STATE, STATUS, TEST_INTERVAL_MS } from './unit/constants.mjs'
import { START, boardScheduler, ids } from './unit/scheduler.mjs'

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
/** Row (a): Prep done; in stage 2 A had a session and is done (released), B never had one (v4: in_progress, unstaffed). */
function gatedBoard() {
  const newId = ids()
  let doc = addTasks(emptyDoc(), { tasks: [{ ...WORK_BRIEF, title: TITLE, status: STATUS.inProgress, procedure: PROCEDURE }] }, START, newId).doc
  const taskId = doc.tasks[0].id
  const stage = (i) => doc.tasks[0].procedure.stages[i].steps.map(({ id }) => id)
  const [prep] = stage(0)
  doc = finished(bound(doc, taskId, prep, SESSION.prep, newId), taskId, prep, newId)
  const [a, b] = stage(1)
  doc = finished(bound(doc, taskId, a, SESSION.a, newId), taskId, a, newId)
  return { doc, taskId, steps: { a, b }, newId }
}

/** The scheduler over `built`; `states` maps a session id to its state (default idle). */
const schedulerOf = (t, built, states) => boardScheduler(t, built.doc, { newId: built.newId, states })

test('TBPS-BVA-01: (updated, wake-unified; updated, FIX-WAKELOOP: each repeat follows a turn that handled the task) with A done and B unstaffed (v4: in_progress, no session), B\'s Needs a session wake at a stop 1 ms or 29 999 ms after the last wake comes at once (no gap from the last wake), one wake per stop, each naming only B; a fourth stop wakes B again (no wake limit) with B and the task still in_progress; B staffed idle (in_progress) wakes with the in_progress step\'s options a gap later; B running wakes nothing', async (t) => {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const built = gatedBoard()
  const states = {}
  const f = schedulerOf(t, built, states)
  const task = () => f.store.read().tasks[0]
  /**
   * (updated, FIX-WAKELOOP) Fishball's turn handled the task (its note edited) before the next stop: a manager-lane wake
   * answered by a completed turn that changes nothing backs off and, at the second, is blocked on an owner question
   * (docs/design/wake-loop-guard; wake-loop-guard.test.mjs). The repeats below are of a task Fishball keeps handling.
   */
  let notes = 0
  const handled = () => f.store.change((doc) => ({ doc: updateTask(doc, { id: built.taskId, note: 'fbtest handled ' + ++notes }, f.now(), () => [], { newId: built.newId }).doc }))
  const stepLine = (id) => PARALLEL.stepPrefix(id)
  /** `count` wakes so far, each a new key, the newest naming only B (the task then `status`) with options naming `tools`. */
  const wakes = (count, tools, label, status = STATUS.inProgress) => {
    assert.equal(f.notices.length, count, label + ': ' + json(f.notices.map((n) => n.text)))
    if (count === 0) return
    assert.ok(f.notices.every((n) => n.wake === true) && new Set(f.notices.map((n) => n.dedupeKey)).size === count, label + ': wakes with a new key each')
    const { text } = f.notices.at(-1)
    assert.ok(text.includes(ENTRY_HEAD(built.taskId, TITLE, status)) && text.includes(stepLine(built.steps.b)) && tools.every((tool) => text.includes(tool)), label + ': B\'s entry: ' + text)
    assert.ok(!text.includes(stepLine(built.steps.a)), label + ': A is done and never named: ' + text)
  }
  await f.evaluate('s1')
  wakes(1, PARALLEL.optionTools.unstaffed, 'the first stop')
  f.advance(1)
  await handled()
  await f.evaluate('s2')
  wakes(2, PARALLEL.optionTools.unstaffed, 'a stop 1 ms after the last wake')
  f.advance(TEST_INTERVAL_MS - 1)
  await settle()
  wakes(2, PARALLEL.optionTools.unstaffed, 'no timer of its own')
  await handled()
  await f.evaluate('s3')
  wakes(3, PARALLEL.optionTools.unstaffed, 'a stop 29 999 ms after the last wake')
  await f.evaluate('s3')
  f.advance(TEST_INTERVAL_MS)
  await f.evaluate()
  wakes(3, PARALLEL.optionTools.unstaffed, 'one wake per stop; time alone is no stop')
  // The owner's correction (2026-12-06): no wake limit; the step keeps waking and the host never blocks it.
  // (updated, FIX-WAKELOOP) That holds while Fishball's turns handle the task; unhandled, it backs off and is blocked.
  f.advance(TEST_INTERVAL_MS)
  await handled()
  await f.evaluate('s3b')
  wakes(4, PARALLEL.optionTools.unstaffed, 'a fourth stop: a fourth wake')
  const still = task().procedure.stages[1].steps.find((s) => s.id === built.steps.b)
  assert.deepEqual([still.status, still.blockedReason ?? null, still.sessions ?? [], task().status], [STATUS.inProgress, null, [], STATUS.inProgress], json(task().procedure))
  await f.store.change((doc) => ({ doc: bound(doc, built.taskId, built.steps.b, SESSION.b, built.newId) }))
  f.advance(TEST_INTERVAL_MS)
  await f.evaluate('s4')
  wakes(5, PARALLEL.optionTools.in_progress, 'B staffed, idle', STATUS.inProgress)
  states[SESSION.b] = SESSION_STATE.running
  f.advance(TEST_INTERVAL_MS)
  await f.evaluate('s5')
  wakes(5, PARALLEL.optionTools.in_progress, 'B running', STATUS.inProgress)
})
