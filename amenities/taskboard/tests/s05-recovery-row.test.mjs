/**
 * S05-3 row wiring: the taskboard row reads core's board-queue port taskRecoverable(taskId) and passes it to the
 * scheduler as taskRecovery; on startup (attach -> handoff recovery -> scheduler.evaluate) an eligible task with an
 * inherited admitted wake gets one recovery follow-up through boardQueue.enqueueForTask(taskId, event) and never
 * through manager.enqueueWake; when core reports the lane not quiet, nothing is queued and main still gets zero.
 * Written from the requirement; row over a fake Cordis context and core double (./s05/row-world.mjs), no DSH home.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { json } from './v4-support.mjs'
import { S05, s05World, settle } from './s05/world.mjs'
import { boardDomain, mountRow, rowCore } from './s05/row-world.mjs'

const SOURCE = 'fishball-taskboard'
const clone = (value) => JSON.parse(JSON.stringify(value))

/** A persisted board after a previous binding admitted the bound task's derived wake (an inherited admission). */
async function persistedAdmitted(t, label) {
  const w = await s05World(t, { tasks: [{ title: S05.title(label) }] })
  const taskId = w.taskIds[0]
  return { doc: clone(w.doc()), taskId, taskSessionId: w.task(taskId).taskSessionId }
}

test('S05-C3-ROW-TRUE: on a cold row start with core confirming the task lane quiet, the eligible task gets exactly one recovery follow-up on its original Session via boardQueue.enqueueForTask; manager.enqueueWake gets zero', async (t) => {
  const { doc, taskId } = await persistedAdmitted(t, 'row eligible')
  const domain = boardDomain(doc)
  const core = rowCore({ taskRecoverable: () => true })
  await mountRow(t, domain, core)
  await settle()
  assert.ok(core.state.recoverChecks.includes(taskId), 'the row asked core taskRecoverable for the task: ' + json(core.state.recoverChecks))
  assert.equal(core.state.laneCalls.length, 1, 'one task-addressed recovery publication: ' + json(core.state.laneCalls))
  const [call] = core.state.laneCalls
  assert.equal(call.taskId, taskId, 'enqueueForTask names the task: ' + json(call))
  assert.equal(call.events.length, 1, 'one event: ' + json(call))
  const [event] = call.events
  assert.equal(event.wake, true, 'a waking follow-up: ' + json(event))
  assert.equal(event.source, SOURCE, 'board producer: ' + json(event))
  assert.deepEqual(event.payloadRef.taskIds, [taskId], 'payload names the task: ' + json(event))
  assert.ok(typeof event.key === 'string' && event.key.length > 0, 'a fact key: ' + json(event))
  assert.ok(core.state.source !== undefined, 'the board set its wake source on the row binding')
  assert.deepEqual(core.state.mainCalls, [], 'manager.enqueueWake is never called: ' + json(core.state.mainCalls))
  // Further observations do not add a second recovery on the row binding.
  await settle()
  assert.equal(core.state.laneCalls.length, 1, 'still one recovery publication: ' + json(core.state.laneCalls))
})

test('S05-C3-ROW-FALSE: when core reports the task lane not quiet (taskRecoverable false), the cold row start queues no recovery follow-up and still wakes main zero times', async (t) => {
  const { doc, taskId } = await persistedAdmitted(t, 'row busy')
  const domain = boardDomain(doc)
  const core = rowCore({ taskRecoverable: () => false })
  await mountRow(t, domain, core)
  await settle()
  assert.ok(core.state.recoverChecks.includes(taskId), 'the row asked core taskRecoverable for the task: ' + json(core.state.recoverChecks))
  assert.deepEqual(core.state.laneCalls, [], 'no recovery publication while the lane is not quiet: ' + json(core.state.laneCalls))
  assert.deepEqual(core.state.mainCalls, [], 'no fallback to main: ' + json(core.state.mainCalls))
  assert.ok(core.state.port !== undefined, 'the row still attached and registered its task port')
})
