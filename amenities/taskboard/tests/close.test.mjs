// Closing is a board write with best-effort cleanup of the exclusive worker assignment.
import assert from 'node:assert/strict'
import { row, setWorker, worker } from './system/cases.mjs'
import { CODE, FAKE_CORE, FIXTURE, OWNER, STATUS, TARGET, TOOL, V2 } from './system/constants.mjs'
import { bodyOf, closeAnswer, drop, dropAnswer, sessionOps } from './system/owner.mjs'
import { ask, whenBlocked } from './system/waiting.mjs'
import { connected, failed, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-close')
const OUTCOME = OWNER.outcome
for (const [label, stopState, owner, result] of [
  ['running', 'running', false, OUTCOME.released],
  ['waiting', 'waiting', true, OUTCOME.released],
  ['unreachable', 'unknown', true, OUTCOME.failed],
  ['older peer', 'unsupported', true, OUTCOME.failed],
]) {
  row(world, 'TBC-V2-01', label, 'the task closes and detaches, not relying on an unfenced operation', async (tb) => {
    const id = await tb.addOne(FIXTURE.title(label))
    const s = await worker(tb, { running: stopState === 'running' })
    if (stopState === 'unsupported') await tb.call('coreLifecycle', { sessionId: s, proof: { unavailable: true } })
    await tb.attach(id, s, TARGET.a.targetId)
    if (stopState === 'waiting') { await ask(tb, s); await whenBlocked(tb, id, s) }
    if (stopState === 'unknown') await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
    const before = await tb.task(id)
    const mark = await tb.call('coreBridgeCount')
    const status = owner ? STATUS.dropped : STATUS.done
    const sessions = owner ? dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
      : closeAnswer(await tb.ok(TOOL.update, { id, status }), id, status)
    assert.equal(sessions.get(s)?.outcome, result)
    const after = await tb.task(id)
    assert.deepEqual([after.status, after.version, after.sessions.length], [status, before.version + 1, 0])
    const calls = await sessionOps(tb, mark)
    assert.ok(calls.every(({ op, args }) => op === V2.cleanup && args.sessionId === s && args.assignmentId === FAKE_CORE.assignment))
    if (result === OUTCOME.released) assert.equal(calls.length, 1)
    if (stopState === 'unsupported') assert.deepEqual(calls, [])
    if (stopState === 'unknown') await tb.call('coreTargets', { targets: [connected(TARGET.a)] })
    const fresh = await worker(tb)
    assert.equal((await tb.tool(TOOL.attach, { taskId: id, sessionId: fresh, target: TARGET.a.targetId })).code, CODE.taskClosed)
  })
}

row(world, 'TBC-V2-02', 'stale assignment', 'cleanup cannot stop a worker reassigned after the board attached it', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('old assignment'))
  const s = await worker(tb)
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(id, (task) => task.sessions.some((worker) => worker.sessionId === s && worker.state === 'running'))
  // Change only the connector proof, without announcing a new inventory frame before Drop.
  await tb.call('coreLifecycle', { sessionId: s, proof: { assignment: { id: 'replacement-assignment' } } })
  const mark = await tb.call('coreBridgeCount')
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, id)), id)
  assert.equal(outcomes.get(s)?.outcome, OUTCOME.failed)
  assert.deepEqual((await tb.task(id)).sessions, [])
  const [cleanup, ...extra] = await sessionOps(tb, mark)
  assert.deepEqual(extra, [])
  assert.equal(cleanup?.op, V2.cleanup)
  assert.equal(cleanup.args.assignmentId, FAKE_CORE.assignment)
  assert.ok(cleanup.args.operationId.includes(bindingId))
  assert.ok((await tb.board()).unassigned.some((worker) => worker.sessionId === s && worker.state === 'running'))
})
