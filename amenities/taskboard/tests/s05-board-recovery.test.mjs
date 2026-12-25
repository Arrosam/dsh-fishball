/**
 * S05-3 (board restart recovery), the board's half: an interrupted handoff with no pending item and nobody executing.
 * Written from the lead's S05 requirement for case 3 alone; src/ is a black box at the scheduler seam (./s05/world.mjs).
 *
 * Requirement facts restated:
 * - A task with its own Session (taskSessionId bound) and an admitted task-addressed wake (inherited from the previous
 *   binding, no pending item) still needing work is eligible after a restart: an unattended in_progress task (no work
 *   session, or only idle ones), or an unlocked block. Core confirms the lane is quiet (taskRecovery true), so the board
 *   queues exactly one recovery follow-up fact to THAT task's original Session (enqueueForTask(taskId, event)), never
 *   to main (manager.enqueueWake zero).
 * - No recovery follow-up when the task is not eligible/unattended: a running, waiting or unknown work session, an
 *   unresolved feedback block (or any still-locked block), awaiting_review, closed (done / dropped), or the user's
 *   Stop latch; nor when core reports the lane not quiet (taskRecovery false or throwing), nor while the card's S04a
 *   handoff journal is still in flight (deferred until it settles).
 * - One recovery only: repeated observations, clock advances, and another restart while the recovery fact is pending
 *   add no second fact; a refused task-lane publication retries the same fact, never falling back to main, and a task
 *   keeping an unresolved feedback block adds no main wake/turn while the clock advances.
 *
 * Level: unit/integration at the scheduler seam (real store, service, scheduler over an in-memory domain surviving a
 * restart, with core's queue/lane/query as a scripted boundary double). Techniques: EP (eligibility partitions),
 * decision table (task state x core lane quiet -> fact), BVA (0/1 pending facts, repeated observations), ST (admitted
 * inherited -> restart -> recovery -> repeated evaluations/restart).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { updateTask } from '../src/board.js'
import { BLOCK, REVIEW, SESSION_STATE, START, STATUS, json } from './v4-support.mjs'
import { S05, iso, s05World, settle } from './s05/world.mjs'

const SOURCE = 'fishball-taskboard'
const WAKING = (record) => record.wake === true

/** Exactly one recovery follow-up fact on taskId's own lane, addressed to its original Session; main zero. */
function oneRecovery(w, s, taskId, label) {
  assert.equal(s.wakingCalls.length, 1, label + ': one task-addressed publication: ' + json(s.wakingCalls))
  assert.equal(s.wakingRecords.length, 1, label + ': one task-addressed fact record: ' + json(s.records))
  assert.equal(s.attempts.length, 1, label + ': one task-lane attempt: ' + json(s.attempts))
  const call = s.wakingCalls[0]
  const record = s.wakingRecords[0]
  const task = w.task(taskId)
  assert.equal(call.taskId, taskId, label + ': enqueueForTask names the task: ' + json(call))
  assert.equal(record.delivery.taskId, taskId, label + ': delivery is that task: ' + json(record))
  assert.equal(record.target.sessionId, task.taskSessionId, label + ': delivered to the original task Session: ' + json(record))
  assert.equal(record.wake, true, label + ': a waking follow-up: ' + json(record))
  assert.equal(record.source, SOURCE, label + ': board producer: ' + json(record))
  assert.ok(Array.isArray(record.payloadRef?.taskIds) && record.payloadRef.taskIds.includes(taskId), label + ': payload names the task: ' + json(record))
  assert.ok(typeof record.key === 'string' && record.key.length > 0, label + ': fact key: ' + json(record))
  assert.equal(call.events[0].key, record.key, label + ': the call carries the same fact: ' + json(call))
  assert.equal(s.attempts[0].key, record.key, label + ': the attempt carries the same fact: ' + json(s.attempts))
  assert.ok(w.present(record).includes(taskId), label + ': presented text names the task: ' + w.present(record))
  assert.deepEqual(s.main, [], label + ': main receives no manager.enqueueWake: ' + json(s.main))
  assert.deepEqual(s.notices, [], label + ': main receives no notice: ' + json(s.notices))
  return record
}

/** No recovery fact and no main wake for the task across the restart and later observations. */
async function noRecovery(t, label, { prepare, mutate, recovery } = {}) {
  const w = await s05World(t)
  const taskId = w.taskIds[0]
  if (prepare) await prepare(w, taskId)
  if (recovery) w.gate.recovery = recovery
  const mark = w.mark()
  await w.restart(typeof mutate === 'function' ? (doc) => mutate(doc, taskId, w) : undefined)
  await w.startup()
  let s = w.since(mark)
  assert.deepEqual(s.wakingCalls, [], label + ': no task-addressed recovery fact: ' + json(s.wakingCalls))
  assert.deepEqual(s.wakingRecords, [], label + ': no task-lane record: ' + json(s.wakingRecords))
  assert.deepEqual(s.attempts, [], label + ': no enqueueForTask attempt: ' + json(s.attempts))
  assert.deepEqual(s.main, [], label + ': main receives no wakeup: ' + json(s.main))
  assert.deepEqual(s.notices, [], label + ': main receives no notice: ' + json(s.notices))
  // No scanner/poll/failure threshold/timeout: later observations and clock advances stay quiet too.
  for (let i = 0; i < 3; i += 1) { w.advance(30_000); await w.startup(); await w.evaluate() }
  s = w.since(mark)
  assert.deepEqual(s.wakingCalls, [], label + ': no delayed recovery publication: ' + json(s.wakingCalls))
  assert.deepEqual(s.wakingRecords, [], label + ': no delayed recovery record: ' + json(s.wakingRecords))
  assert.deepEqual(s.main, [], label + ': main stays quiet: ' + json(s.main))
  return w
}

// ------------------------------------------------------------------------- the owner's Stop of main stands over the restart

for (const [when, during] of [['at once', async () => {}], ['after a second restart', (w) => w.restart()]]) {
  test('S05-C3-MAIN-STOP (ST main stopped -> restart -> main goes on ' + when + '): nothing is told while the Stop stands; once it ends the cut task is told once, on its own Session', async (t) => {
    const w = await s05World(t)
    const mark = w.mark()
    await w.restart((doc) => ({ ...doc, paused: { reason: 'ownerStop', at: w.now() } }))
    await w.startup()
    await during(w)
    for (let i = 0; i < 3; i += 1) { w.advance(30_000); await w.startup(); await w.evaluate() }
    assert.deepEqual([w.since(mark).wakingRecords, w.since(mark).main], [[], []], 'while the Stop stands')
    await w.store.change((doc) => ({ doc: { ...doc, paused: null } }))
    for (let i = 0; i < 4; i += 1) { w.advance(30_000); await w.startup(); await w.evaluate() }
    oneRecovery(w, w.since(mark), w.taskIds[0], 'after the Stop')
  })
}
test('S05-C3-MAIN-STOP a task whose lane is not quiet once the Stop of main ends is not told', async (t) => {
  const w = await s05World(t)
  const mark = w.mark()
  await w.restart((doc) => ({ ...doc, paused: { reason: 'ownerStop', at: w.now() } }))
  await w.startup()
  w.gate.recovery = () => false
  await w.store.change((doc) => ({ doc: { ...doc, paused: null } }))
  for (let i = 0; i < 4; i += 1) { w.advance(30_000); await w.startup(); await w.evaluate() }
  assert.deepEqual(w.since(mark).wakingRecords, [])
})

// ----------------------------------------------------------------------------------- eligible: one recovery fact

test('S05-C3-ELIGIBLE-1 (ST admitted -> restart): an unattended in_progress task with its own Session and an inherited admitted wake gets exactly one task-addressed recovery follow-up on its original Session; main gets zero; repeated observations, clock advances, another restart before admission and admission thereafter add no second recovery', async (t) => {
  const w = await s05World(t)
  const taskId = w.taskIds[0]
  const mark = w.mark()
  await w.restart()
  await w.startup()
  let s = w.since(mark)
  const record = oneRecovery(w, s, taskId, 'restart recovery')
  for (let i = 0; i < 3; i += 1) { w.advance(30_000); await w.startup(); await w.evaluate() }
  s = w.since(mark)
  assert.equal(s.wakingRecords.length, 1, 'repeated evaluations and clock: still one recovery: ' + json(s.records))
  assert.equal(s.wakingCalls.length, 1, 'one publication only: ' + json(s.wakingCalls))
  assert.equal(s.attempts.length, 1, 'one attempt only: ' + json(s.attempts))
  assert.deepEqual(s.main, [], 'main zero across observations: ' + json(s.main))
  // Another restart while the recovery fact is still pending on the lane: no duplicate.
  await w.restart()
  await w.startup()
  s = w.since(mark)
  assert.equal(s.wakingRecords.length, 1, 'second restart before admission: still one recovery: ' + json(s.records))
  assert.equal(s.wakingCalls.length, 1, 'second restart: no second publication: ' + json(s.wakingCalls))
  assert.deepEqual(s.main, [], 'second restart: main zero: ' + json(s.main))
  // Once the recovery fact is admitted, the same binding does not queue a second recovery.
  await w.settle(record, 'admitted')
  await w.startup()
  w.advance(30_000)
  await w.evaluate()
  s = w.since(mark)
  assert.equal(s.wakingRecords.length, 1, 'after admission: still one recovery: ' + json(s.records))
  assert.deepEqual(s.main, [], 'after admission: main zero: ' + json(s.main))
})

test('S05-C3-ELIGIBLE-2 (EP only idle work sessions): an in_progress task whose work sessions are all idle is eligible and gets one recovery follow-up on its original Session; main zero', async (t) => {
  const w = await s05World(t)
  const taskId = w.taskIds[0]
  const worker = S05.worker('idle')
  await w.attach(taskId, worker, SESSION_STATE.idle)
  const mark = w.mark()
  await w.restart()
  await w.startup()
  const s = w.since(mark)
  oneRecovery(w, s, taskId, 'idle work session')
})

test('S05-C3-ELIGIBLE-3 (EP unlocked block): a blocked task whose time hook resolved (unlocked) gets one recovery follow-up on its original Session; main zero', async (t) => {
  const w = await s05World(t)
  const taskId = w.taskIds[0]
  const mark = w.mark()
  await w.restart((doc) => updateTask(doc, {
    id: taskId, status: STATUS.blocked,
    block: { reason: 'fbtest wait', hook: { kind: 'time', at: iso(START + 1_000) } },
  }, w.now(), () => [], { newId: w.newId }).doc)
  w.advance(1_000)
  await w.startup()
  const task = w.task(taskId)
  assert.equal(task.status, STATUS.blocked, 'precondition: blocked')
  assert.ok(task.block?.unlockedAt != null, 'precondition: the time hook unlocked in place: ' + json(task.block))
  const s = w.since(mark)
  oneRecovery(w, s, taskId, 'unlocked block')
})

// ------------------------------------------------------------------- ineligible: no recovery follow-up, no main

for (const state of [SESSION_STATE.running, SESSION_STATE.waiting, SESSION_STATE.unknown]) {
  test('S05-C3-NO-' + state.toUpperCase() + ' (EP work session ' + state + '): an eligible task with an inherited admitted wake gets no recovery follow-up when a work session is ' + state + '; main zero', async (t) => {
    await noRecovery(t, 'work session ' + state, {
      prepare: async (w, taskId) => {
        const worker = S05.worker(state)
        await w.attach(taskId, worker, SESSION_STATE.idle)
        w.setState(worker, state)
      },
    })
  })
}

test('S05-C3-NO-FEEDBACK (EP unresolved feedback block): a task blocked on an unresolved feedback hook with an inherited admitted wake gets no recovery follow-up; main zero', async (t) => {
  await noRecovery(t, 'unresolved feedback block', {
    mutate: (doc, taskId, w) => updateTask(doc, { id: taskId, status: STATUS.blocked, block: BLOCK.feedback() }, w.now(), () => [], { newId: w.newId }).doc,
  })
})

test('S05-C3-NO-LOCKED (EP still-locked block): a task blocked on a future time hook (not unlocked) with an inherited admitted wake gets no recovery follow-up; main zero', async (t) => {
  await noRecovery(t, 'locked time block', {
    mutate: (doc, taskId, w) => updateTask(doc, { id: taskId, status: STATUS.blocked, block: BLOCK.time(iso(w.now() + 86_400_000)) }, w.now(), () => [], { newId: w.newId }).doc,
  })
})

test('S05-C3-NO-AWAITING (EP awaiting_review): an awaiting_review task with an inherited admitted wake gets no recovery follow-up; main zero', async (t) => {
  await noRecovery(t, 'awaiting_review', {
    mutate: (doc, taskId, w) => updateTask(doc, { id: taskId, status: STATUS.awaitingReview, review: REVIEW }, w.now(), () => [], { newId: w.newId }).doc,
  })
})

for (const status of [STATUS.done, STATUS.dropped]) {
  test('S05-C3-NO-' + status.toUpperCase() + ' (EP closed ' + status + '): a ' + status + ' task with an inherited admitted wake gets no recovery follow-up; main zero', async (t) => {
    await noRecovery(t, 'closed ' + status, {
      mutate: (doc, taskId, w) => updateTask(doc, { id: taskId, status }, w.now(), () => [], { newId: w.newId }).doc,
    })
  })
}

test('S05-C3-NO-STOPPED (ST user-stopped latch): a task whose own Session was stopped by the owner (latched, stop notice queued non-waking) gets no recovery follow-up after a restart; main zero', async (t) => {
  const w = await noRecovery(t, 'user-stopped latch', {
    prepare: async (w, taskId) => { await w.stop(taskId) },
  })
  assert.ok(w.doc().wakes[w.taskIds[0]]?.paused != null, 'precondition: the task stop latch is stored: ' + json(w.doc().wakes[w.taskIds[0]]))
})

test('S05-C3-NO-QUIET (decision: core lane not quiet): when core answers taskRecovery false the board queues no recovery fact and never falls back to main; a later quiet answer does not add one (no scanner/poll)', async (t) => {
  const w = await s05World(t)
  const taskId = w.taskIds[0]
  w.gate.recovery = () => false
  const mark = w.mark()
  await w.restart()
  await w.startup()
  let s = w.since(mark)
  assert.deepEqual(s.wakingCalls, [], 'lane busy: no recovery fact: ' + json(s.wakingCalls))
  assert.deepEqual(s.attempts, [], 'lane busy: no task-lane attempt: ' + json(s.attempts))
  assert.deepEqual(s.main, [], 'lane busy: main zero: ' + json(s.main))
  w.gate.recovery = () => true
  for (let i = 0; i < 3; i += 1) { w.advance(30_000); await w.startup(); await w.evaluate() }
  s = w.since(mark)
  assert.deepEqual(s.wakingCalls, [], 'no delayed retry after core turns quiet: ' + json(s.wakingCalls))
  assert.deepEqual(s.attempts, [], 'no delayed enqueueForTask: ' + json(s.attempts))
  assert.deepEqual(s.main, [], 'main zero throughout: ' + json(s.main))
})

test('S05-C3-NO-THROW (boundary: core lane query throws): a throwing taskRecovery is treated as not quiet: no recovery fact, no crash, main zero', async (t) => {
  await noRecovery(t, 'taskRecovery throws', {
    recovery: () => { throw new Error('fbtest lane query failed') },
  })
})

test('S05-C3-HANDOFF (S04a interaction): while the card\'s handoff journal is still in flight the restart recovery fact waits; once the brief settles admitted the next evaluation queues exactly one task-addressed recovery follow-up, main zero', async (t) => {
  const w = await s05World(t)
  const taskId = w.taskIds[0]
  const task = w.task(taskId)
  const messageId = 'fb_brief_' + taskId
  const journal = {
    requestId: 'fbtest-s05-handoff', at: START, project: 'p_default',
    created: [{ id: taskId, title: task.title, project_id: 'p_default' }],
    items: [{
      position: 0, taskId, sessionId: task.taskSessionId, messageId,
      brief: [{ type: 'text', text: 'fbtest s05 brief' }],
      state: 'queued', createdAt: START, boundAt: START, queuedAt: START,
    }],
  }
  const mark = w.mark()
  await w.restart((doc) => ({ ...doc, handoffs: [journal] }))
  await w.startup()
  let s = w.since(mark)
  assert.deepEqual(s.wakingCalls, [], 'handoff in flight: no recovery yet: ' + json(s.wakingCalls))
  assert.deepEqual(s.attempts, [], 'handoff in flight: no task-lane attempt: ' + json(s.attempts))
  assert.deepEqual(s.main, [], 'handoff in flight: main zero: ' + json(s.main))
  const settledBrief = await w.service.taskPort.briefAdmitted({ taskId, sessionId: task.taskSessionId, messageId })
  assert.equal(settledBrief?.ok, true, 'brief admission settled: ' + json(settledBrief))
  await settle()
  s = w.since(mark)
  oneRecovery(w, s, taskId, 'after handoff settled')
})

// --------------------------------------------------------- another unresolved feedback block + repeated failures

test('S05-C3-MIXED (DT two tasks): on one restart the eligible task gets its one recovery follow-up while another task keeps an unresolved feedback block with none; advancing the clock and evaluating repeatedly adds no main wake/turn and the feedback block stays pending', async (t) => {
  const w = await s05World(t, { tasks: [{ title: S05.title('eligible') }, { title: S05.title('feedback') }] })
  const [a, b] = w.taskIds
  const mark = w.mark()
  await w.restart((doc) => updateTask(doc, { id: b, status: STATUS.blocked, block: BLOCK.feedback() }, w.now(), () => [], { newId: w.newId }).doc)
  await w.startup()
  let s = w.since(mark)
  oneRecovery(w, s, a, 'eligible task beside feedback block')
  assert.equal(s.wakingRecords.filter((record) => record.delivery.taskId === b).length, 0, 'feedback-blocked task gets no recovery: ' + json(s.records))
  for (let i = 1; i <= 5; i += 1) { w.advance(60_000); await w.startup(); await w.evaluate() }
  s = w.since(mark)
  assert.equal(s.wakingRecords.length, 1, 'one recovery only across clock advances: ' + json(s.records))
  assert.equal(s.wakingRecords[0].delivery.taskId, a, 'the one recovery stays on the eligible task')
  assert.deepEqual(s.main, [], 'no main wakeups/turns while the feedback block stays unresolved: ' + json(s.main))
  assert.deepEqual(s.notices, [], 'no main notices: ' + json(s.notices))
  assert.equal(w.task(b).status, STATUS.blocked, 'the other task remains blocked')
  assert.equal(w.task(b).block.unlockedAt ?? undefined, undefined, 'its feedback block stays unresolved: ' + json(w.task(b).block))
})

test('S05-C3-RETRY (repeated task-lane publication failures while advancing the clock): the recovery fact is retried with the same key, never sent to main, and another task keeping an unresolved feedback block gets no recovery; once accepted exactly one task-addressed fact exists', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const w = await s05World(t, { tasks: [{ title: S05.title('eligible') }, { title: S05.title('feedback') }] })
  const [a, b] = w.taskIds
  await w.restart((doc) => updateTask(doc, { id: b, status: STATUS.blocked, block: BLOCK.feedback() }, w.now(), () => [], { newId: w.newId }).doc)
  let refusals = 2
  w.gate.refuse = (_attempt, taskId, event) => event.wake === true && taskId === a && refusals-- > 0
  const mark = w.mark()
  await w.startup()
  let s = w.since(mark)
  assert.equal(s.attempts.length, 1, 'precondition: first recovery publication refused: ' + json(s.attempts))
  assert.deepEqual(s.wakingRecords, [], 'precondition: nothing accepted yet: ' + json(s.records))
  assert.deepEqual(s.main, [], 'a refused task-lane fact never falls back to main: ' + json(s.main))
  for (let i = 0; i < 10 && w.since(mark).wakingRecords.length === 0; i += 1) {
    w.advance(5_000); t.mock.timers.tick(5_000); await settle()
  }
  s = w.since(mark)
  assert.equal(s.wakingRecords.length, 1, 'eventually accepted once on the task lane: ' + json(s.records))
  const record = s.wakingRecords[0]
  assert.equal(record.delivery.taskId, a, 'accepted on the eligible task: ' + json(record))
  assert.equal(record.target.sessionId, w.task(a).taskSessionId, 'to its original Session: ' + json(record))
  assert.ok(s.attempts.length >= 2 && s.attempts.every((event) => event.key === record.key), 'every failure retried the same fact key: ' + json(s.attempts))
  assert.equal(s.wakingRecords.filter((r) => r.delivery.taskId === b).length, 0, 'the feedback-blocked task gets no recovery: ' + json(s.records))
  assert.deepEqual(s.main, [], 'main gets zero wakeups throughout the failures: ' + json(s.main))
  assert.deepEqual(s.notices, [], 'main gets zero notices throughout the failures: ' + json(s.notices))
})
