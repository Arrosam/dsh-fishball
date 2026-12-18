/**
 * C06-3 system tests with approvals.highRiskNeedsUser off. Real core on a throwaway DSH home, tasks A and B with
 * their own work bindings, the board stand-in and a fake connector target. With the switch off the owning task decides
 * its high-risk work request without a card proof, while the task/work-session permission checks still block A from
 * operating on B\'s work request with zero connector calls.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { C06 } from './c06/names.mjs'
import {
  RAW, answerArgs, boot, callTool, connect, createTask, fakeTarget, json, nameOf, raised, refusalOf, requestId, seedWork, valueOf, waitOffered, withTask, workerId,
} from './c06/fixture.mjs'

const OPTIONS = Object.freeze({ timeout: 300_000 })
const T = C06.task
const approvalOf = (fake, request) => fake.callsOf(RAW.approval).filter((c) => c.args?.approvalId === request)

describe('C06-3 highRiskNeedsUser off: the owning task decides without proof; task/work-session checks still hold', () => {
  const W = { home: newHome(C06.tempPrefix + 'off') }
  before(async () => {
    W.h = await boot(W.home, { highRisk: C06.setting.off })
    W.M = (await W.h.call('ensure')).id
    assert.deepEqual(await W.h.call('w03PortRegister', { kind: 'full' }), { ok: true })
    await W.h.call('w03WatchStart')
    W.fake = await fakeTarget('fbtest-c06-off-x')
    W.view = await connect(W.h, W.fake)
    await waitOffered(W.h, W.view)
    W.A = await createTask(W.h, T.A)
    W.B = await createTask(W.h, T.B)
    const wanted = [nameOf(W.view, RAW.approval), nameOf(W.view, RAW.question)]
    for (const s of [W.A, W.B]) {
      const ok = await until(async () => { const have = (await W.h.call('w03ToolNames', { sessionId: s })) ?? []; return wanted.every((n) => have.includes(n)) }, C06.budget.toolsMs, C06.budget.pollMs)
      assert.ok(ok, 'harness: task tools offered: ' + s)
    }
  })
  after(async () => {
    try { await W.h?.stop() } finally { await W.fake?.stop().catch(() => {}); removeHome(W.home, C06.tempPrefix + 'off') }
  })

  test('C06-3 switch off: A\'s high-risk allow of its own work request is sent without any card proof; A operating on B\'s work request is refused with zero connector calls; B still decides its own; A cannot borrow B\'s task id', OPTIONS, async () => {
    const wA = workerId('off-a')
    const wB = workerId('off-b')
    await seedWork(W.h, T.A, W.view, wA)
    await seedWork(W.h, T.B, W.view, wB)
    const rA = requestId('off-a')
    const rB = requestId('off-b')
    await raised(W.h, W.fake, W.A, { worker: wA, approvalId: rA, label: 'off-a' })
    await raised(W.h, W.fake, W.B, { worker: wB, approvalId: rB, label: 'off-b' })
    const ownA = answerArgs(RAW.approval, { worker: wA, request: rA })
    const allowedA = await callTool(W.h, W.A, W.view, RAW.approval, withTask(ownA, { taskId: T.A }))
    assert.equal(valueOf(allowedA, 'A own allow off')?.ok, true, 'A decides its own high-risk request without a card: ' + json(allowedA))
    assert.deepEqual(approvalOf(W.fake, rA).map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, ownA]], 'A\'s allow reached target X once, without taskId/stepId/userApproval')
    assert.equal(JSON.stringify(approvalOf(W.fake, rA)).includes(C06.argument), false, 'no userApproval reached the connector')
    // A operating on B\'s work request: blocked by the work-session binding check even with the switch off.
    const onB = answerArgs(RAW.approval, { worker: wB, request: rB })
    const blocked = await callTool(W.h, W.A, W.view, RAW.approval, withTask(onB, { taskId: T.A }))
    assert.deepEqual(refusalOf(valueOf(blocked, 'A on B request off')), { ok: false, code: C06.code.notBound }, 'A is refused B\'s work request')
    assert.equal(approvalOf(W.fake, rB).length, 0, 'zero connector calls for A operating on B\'s request')
    // A naming B\'s task id is refused by the bound-task guard before any connector call.
    const borrow = await callTool(W.h, W.A, W.view, RAW.approval, withTask(onB, { taskId: T.B }))
    assert.equal(borrow.threw, true, 'bound-task guard throws for a foreign taskId: ' + json(borrow))
    assert.equal(borrow.code, C06.code.notOwned, 'task-not-owned: ' + json(borrow))
    assert.equal(approvalOf(W.fake, rB).length, 0, 'still zero connector calls for B\'s request')
    // The owner B decides its own request without proof too.
    const allowedB = await callTool(W.h, W.B, W.view, RAW.approval, withTask(onB, { taskId: T.B }))
    assert.equal(valueOf(allowedB, 'B own allow off')?.ok, true, 'B decides its own high-risk request: ' + json(allowedB))
    assert.deepEqual(approvalOf(W.fake, rB).map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, onB]], 'B\'s allow reached target X once, unchanged')
    assert.equal(approvalOf(W.fake, rA).length, 1, 'only one call for A\'s request')
  })
})