/**
 * The owner's parallel-steps rule (m06828): each open step of a parallel stage is handled like its own task for
 * wakes. v4: the task is created in_progress (a status is required), so stage 1 opens at once. Pure seam: src/scheduler.js plan() over a board built with the board's own pure operations.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addTasks } from '../src/board.js'
import { stepped } from '../src/procedures.js'
import { plan } from '../src/scheduler.js'
import { emptyDoc } from '../src/store.js'
import { attach, closeBindings, settleProcedure, withChange } from '../src/tasks.js'

const START = Date.parse('2026-12-24T00:00:00Z')
const GAP = 30_000
const step = (name) => ({ name, instruction: '' })
const PROCEDURE = { name: 'Two-way review', stages: [{ steps: [step('Draft')] }, { steps: [step('Step A'), step('Step B')] }, { steps: [step('Merge')] }] }

function ids() { let count = 0; return (prefix) => prefix + ++count }

/** A task in stage 2 (both parallel steps open); `staff` attaches one session per named step. */
function board(staff) {
  const newId = ids()
  let doc = addTasks(emptyDoc(), { tasks: [{ title: 'Parallel task', status: 'in_progress', procedure: PROCEDURE }] }, START, newId).doc
  const taskId = doc.tasks[0].id
  const draft = doc.tasks[0].procedure.stages[0].steps[0].id
  doc = attach(doc, { taskId, targetId: 't', endpointEpoch: 1, sessionId: 's-draft', title: '', stepId: draft }, { at: START, newId }).doc
  doc = finish(doc, taskId, draft, newId)
  const [a, b] = doc.tasks[0].procedure.stages[1].steps.map(({ id }) => id)
  const steps = { a, b }
  for (const name of staff) doc = attach(doc, { taskId, targetId: 't', endpointEpoch: 1, sessionId: 's-' + name, title: '', stepId: steps[name] }, { at: START, newId }).doc
  return { doc, taskId, steps, newId }
}

/** taskboard_step done as the service commits it: the step ends, its sessions detach, the hold settles. */
function finish(doc, taskId, stepId, newId) {
  const task = doc.tasks.find((item) => item.id === taskId)
  const { procedure } = stepped(task.procedure, { action: 'done', stepId }, { at: START, newId })
  const next = closeBindings(withChange(doc, task, { procedure }, START), (binding) => binding.stepId === stepId, 'closed', START)
  return settleProcedure(next, taskId, START)
}

const wakeOf = (doc, states, stopKey = 'stop-1', now = START + GAP) => plan(doc, {
  now, stopKey, deliverable: true, newId: ids(), stateOf: (binding) => states[binding.sessionId] ?? 'idle',
}).doc.outbox.filter((item) => item.wake)

const CASES = [
  { name: 'A done (released), B never staffed', staff: ['a', 'b'], done: ['a'], detachB: true, states: {}, wakes: ['b'] },
  { name: 'A done (released), B idle', staff: ['a', 'b'], done: ['a'], states: { 's-b': 'idle' }, wakes: ['b'] },
  { name: 'A running, B never staffed', staff: ['a'], done: [], states: { 's-a': 'running' }, wakes: ['b'] },
  { name: 'A running, B idle', staff: ['a', 'b'], done: [], states: { 's-a': 'running', 's-b': 'idle' }, wakes: ['b'] },
  { name: 'A idle, B never staffed: one turn names both', staff: ['a'], done: [], states: { 's-a': 'idle' }, wakes: ['a', 'b'] },
  { name: 'both running: no wake', staff: ['a', 'b'], done: [], states: { 's-a': 'running', 's-b': 'running' }, wakes: [] },
]

for (const row of CASES) test('parallel steps: ' + row.name, () => {
  let { doc, taskId, steps, newId } = board(row.staff)
  if (row.detachB) doc = settleProcedure(closeBindings(doc, (binding) => binding.stepId === steps.b, 'released', START), taskId, START)
  for (const name of row.done) doc = finish(doc, taskId, steps[name], newId)
  const wakes = wakeOf(doc, row.states)
  assert.equal(wakes.length, row.wakes.length ? 1 : 0, 'one Fishball turn when any step needs attention')
  // Each step that needs Fishball is named (id and name) in that one notice; a step that does not is not.
  const named = ['a', 'b'].filter((name) => wakes[0]?.text.includes('step ' + steps[name] + ' "Step ' + name.toUpperCase() + '"'))
  assert.deepEqual(named, row.wakes, wakes[0]?.text)
})
