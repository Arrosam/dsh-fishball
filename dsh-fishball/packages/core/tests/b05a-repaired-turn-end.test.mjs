/**
 * B05a (owner decision 2026-12-20), core's half (R7): the wake driver's published turn-end fact carries `repaired: true`
 * only for DSH's crash-repair turn end, a `turn/end` session event whose `data.reason.kind` is 'interrupted' (DSH's
 * synthetic end of a turn left open by a restart). A live turn end (completed, or aborted with any cause, or ended by an
 * error or a blocked step) carries no `repaired` member at all. The outcome mapping is unchanged: completed →
 * 'completed', the owner's Stop (aborted, cause user) → 'stopped', an owner teardown (aborted, cause disposed) →
 * 'teardown', anything else → 'interrupted'; the crash repair still reports 'interrupted'. The board-only
 * boardQueue.onTaskTurnEnd hands the driver's fact on with the task's id, so `repaired` must survive that hop too.
 * Written from the requirements alone (core's src/ is a black box).
 *
 * Techniques: equivalence partitions over DSH's turn/end reasons (completed; aborted × cause user / disposed / hook;
 * error; blocked; interrupted), a decision table reason → (outcome, repaired present), and a state transition
 * (turn open at a restart → driver reopened over the same storage → DSH's synthetic interrupted turn/end).
 *
 * Level: unit. The real wake store, queue and driver over real DSH storage with a fake clock and fake Agents
 * (./project/p2-wake-world.mjs); observation point: driver.onTurnEnd listeners for main's and a task's target.
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { DSH, SESSION, openWorld, taskTarget } from './project/p2-wake-world.mjs'

const { createTaskTurns } = await importBound(resolve(import.meta.dirname, '../src/wake-queue', 'board.js'))

/** The requirement's names. */
const R7 = Object.freeze({
  member: 'repaired',
  outcome: Object.freeze({ completed: 'completed', stopped: 'stopped', teardown: 'teardown', interrupted: 'interrupted' }),
})
/** DSH's turn/end reasons (the installed SDK's vocabulary) and the outcome each maps to; `repaired` only for the last. */
const REASONS = Object.freeze([
  Object.freeze({ label: 'completed', reason: Object.freeze({ kind: 'completed' }), outcome: R7.outcome.completed, repaired: false }),
  Object.freeze({ label: 'aborted by the owner\'s Stop', reason: Object.freeze({ kind: 'aborted', reason: Object.freeze({ kind: 'user' }) }), outcome: R7.outcome.stopped, repaired: false }),
  Object.freeze({ label: 'aborted by an owner teardown', reason: Object.freeze({ kind: 'aborted', reason: Object.freeze({ kind: 'disposed' }) }), outcome: R7.outcome.teardown, repaired: false }),
  Object.freeze({ label: 'aborted by a hook', reason: Object.freeze({ kind: 'aborted', reason: Object.freeze({ kind: 'hook' }) }), outcome: R7.outcome.interrupted, repaired: false }),
  Object.freeze({ label: 'error', reason: Object.freeze({ kind: 'error', error: Object.freeze({ message: 'fbtest-b05a-model-failure' }) }), outcome: R7.outcome.interrupted, repaired: false }),
  Object.freeze({ label: 'blocked', reason: Object.freeze({ kind: 'blocked' }), outcome: R7.outcome.interrupted, repaired: false }),
  Object.freeze({ label: 'crash repair (interrupted)', reason: Object.freeze({ kind: 'interrupted' }), outcome: R7.outcome.interrupted, repaired: true }),
])
const DATA = Object.freeze({ taskId: 't_fbtest_b05a_core' })
const json = (value) => JSON.stringify(value)

/** One turn of `agent`: turn/start, then turn/end with `reason`, as DSH logs them. */
async function turnWith(agent, turn, reason) {
  await agent.setBusy()
  await agent.sessionEvent(DSH.turnStart, { turn })
  await agent.sessionEvent(DSH.turnEnd, { turn, reason })
  await agent.setIdle()
}

/** The fact has the reason's outcome and carries `repaired: true` exactly when the reason is the crash repair. */
function judged(fact, { label, outcome, repaired }, where) {
  assert.ok(fact, where + ' ' + label + ': a fact was published')
  assert.equal(fact.outcome, outcome, where + ' ' + label + ': outcome: ' + json(fact))
  if (repaired) assert.equal(fact[R7.member], true, where + ' ' + label + ': repaired true: ' + json(fact))
  else assert.equal(Object.hasOwn(fact, R7.member), false, where + ' ' + label + ': no repaired member: ' + json(fact))
}

test('B05a-R7-1 (EP / DT DSH turn/end reason → outcome, repaired): main\'s and a task target\'s turn-end facts carry repaired true only for reason interrupted; every live end has no repaired member; outcomes unchanged', async (t) => {
  const w = await openWorld(t)
  const target = taskTarget(SESSION.taskA)
  const task = w.agent(SESSION.taskA)
  w.driver.bind(task, target)
  const facts = { main: [], task: [] }
  w.driver.onTurnEnd((fact) => facts.main.push(fact))
  w.driver.onTurnEnd((fact) => facts.task.push(fact), target)
  let turn = 0
  for (const entry of REASONS) {
    turn += 1
    for (const [where, agent] of [['main', w.main], ['task', task]]) {
      const before = facts[where].length
      await turnWith(agent, turn, entry.reason)
      await w.clock.flush()
      const got = facts[where].slice(before)
      assert.equal(got.length, 1, where + ' ' + entry.label + ': exactly one fact: ' + json(got))
      judged(got[0], entry, where)
      assert.equal(got[0].sessionId, agent.id, where + ' ' + entry.label + ': its own Session: ' + json(got[0]))
    }
  }
})

test('B05a-R7-2 (ST turn open at a restart → driver reopened → DSH\'s synthetic interrupted turn/end): the repaired turn end is published once with outcome interrupted and repaired true; a later live turn of the same Session has no repaired member', async (t) => {
  const w = await openWorld(t)
  const target = taskTarget(SESSION.taskA)
  const first = w.agent(SESSION.taskA)
  w.driver.bind(first, target)
  await first.setBusy()
  await first.sessionEvent(DSH.turnStart, { turn: 1 })
  const log = first.session.snapshotEvents()
  await w.restart()
  const task = w.agent(SESSION.taskA, { log, busy: true })
  w.driver.bind(task, target)
  const facts = []
  w.driver.onTurnEnd((fact) => facts.push(fact), target)
  await task.sessionEvent(DSH.turnEnd, { turn: 1, reason: REASONS.at(-1).reason })
  await task.setIdle()
  await w.clock.flush()
  assert.equal(facts.length, 1, 'one fact for the repaired turn end: ' + json(facts))
  judged(facts[0], REASONS.at(-1), 'after restart')
  await turnWith(task, 2, REASONS[0].reason)
  await w.clock.flush()
  assert.equal(facts.length, 2, 'one more fact for the live turn: ' + json(facts))
  judged(facts[1], REASONS[0], 'the next live turn')
})

test('B05a-R7-3 (EP repaired present / absent) boardQueue.onTaskTurnEnd\'s publisher hands the driver\'s fact on with the task id: repaired true survives; a live fact gains no repaired member', () => {
  const turns = createTaskTurns(() => {})
  const got = []
  turns.subscribe((fact) => got.push(fact))
  const base = { sessionId: SESSION.taskA, turn: 1, seq: 2, startedAtMs: 10, endedAtMs: 20, outcome: R7.outcome.interrupted, admitted: [] }
  turns.publish(DATA.taskId, { ...base, repaired: true })
  turns.publish(DATA.taskId, { ...base, seq: 3, outcome: R7.outcome.completed })
  assert.equal(got.length, 2, 'both facts handed on: ' + json(got))
  assert.deepEqual([got[0].taskId, got[0].outcome, got[0][R7.member]], [DATA.taskId, R7.outcome.interrupted, true], 'the repaired fact keeps repaired true: ' + json(got[0]))
  assert.deepEqual([got[1].taskId, Object.hasOwn(got[1], R7.member)], [DATA.taskId, false], 'the live fact has no repaired member: ' + json(got[1]))
})
