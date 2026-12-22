/**
 * PS1-WORKER lane cases' shared parent harness (../ps1-worker-lanes.test.mjs, ../ps1-worker-high-risk.test.mjs): one booted
 * world with Projects P and Q, a task Session A in P, a Default task Session D and main, a fake target X, the board
 * stand-in (./world.mjs), and the observations over core's queue file, each Session's admitted items and turns.
 * Harness only; every expected value is in the test files.
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import {
  HARNESS, admitted, bootPs1w, connect, createProject, createTaskSession, epochOf, isMainTarget, isProjectTarget, isTaskTarget, json, mailboxEvent, marker,
  offerEvent, recordsOf, requestId, resultEvent, retirementEvent, settlementEvent, messageEvent, workerId, workerTarget,
} from './fixture.mjs'

const E = K1.EVENT_TYPE

/** One event of each connector type a worker raises, by name; the retirement names the question. */
export function everyEvent(fake, worker) {
  const approvalId = requestId('every')
  const offer = (type, id = requestId('every')) => offerEvent(fake, type, { worker, approvalId: id })
  const question = offer(E.question)
  const report = (stop) => mailboxEvent(fake, E.turnFinished, { sourceSessionId: worker, payload: { sessionId: worker, outcome: K1.TURN_OUTCOME.stopped, stop } })
  return {
    permission: offer(E.permission, approvalId), question, 'plan-review': offer(E.planReview), ask: offer(E.ask),
    'turn-finished completed': resultEvent(fake, { worker }),
    'turn-finished failed': report({ kind: 'error', message: marker('failed') }),
    'turn-finished stopped': report({ kind: 'cancelled', message: marker('stopped') }),
    message: messageEvent(fake, { worker }),
    notice: mailboxEvent(fake, E.notice, { sourceSessionId: worker, payload: { code: 'fbtest-notice', text: marker('notice') } }),
    takeback: mailboxEvent(fake, E.takeback, { sourceSessionId: worker, payload: { sessionId: worker, note: marker('takeback') } }),
    settlement: settlementEvent(fake, { worker, approvalId }),
    retirement: retirementEvent(fake, { worker, retiredEventId: question.eventId }),
  }
}
export const handoverEvent = (fake, worker) => mailboxEvent(fake, E.handover, { sourceSessionId: worker, payload: { sessionId: worker, note: marker('handover') } })

/** The world of one test file; `label` keeps its Project and task ids apart. */
export async function lanesWorld(label) {
  const project = Object.freeze({ P: 'proj_' + label + '_P', Q: 'proj_' + label + '_Q' })
  const task = (name) => 't_' + label + '_' + name
  const h = await bootPs1w()
  const w = { h, project, task, main: (await h.call('ensure')).id }
  assert.deepEqual(await h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the stand-in is the only port')
  await h.call('w03WatchStart')
  w.P = await createProject(h, project.P)
  w.Q = await createProject(h, project.Q)
  /** A card in `projectId` (default P); answers its id. */
  w.card = async (name, projectId = project.P, more = {}) => { await h.call('ps1wTask', { taskId: task(name), projectId, open: true, closing: false, ...more }); return task(name) }
  /** A card with its own Session; answers {taskId, sessionId}. */
  w.led = async (name, projectId) => { const taskId = await w.card(name, projectId); return { taskId, sessionId: await createTaskSession(h, taskId) } }
  w.fake = await workerTarget('fbtest-' + label + '-x')
  w.x = await connect(h, w.fake)
  w.bind = async (taskId, sessionId, stepId = null) => h.call('ps1wSeed', { binding: { taskId, ...epochOf(w.x), stepId, sessionId } })
  /** A worker X lists as managed, bound to `taskId` (null: none); answers {sessionId, bindingId}. */
  w.worker = async (taskId, stepId = null) => {
    const sessionId = workerId(label)
    w.fake.box.workers.add(sessionId)
    return { sessionId, bindingId: taskId === null ? null : await w.bind(taskId, sessionId, stepId) }
  }
  w.detach = (one) => h.call('ps1wDetach', { bindingId: one.bindingId })
  w.on = { main: isMainTarget, P: (target) => isProjectTarget(target, w.P), Q: (target) => isProjectTarget(target, w.Q), task: (sessionId) => (target) => isTaskTarget(target, sessionId) }
  w.turns = async (sessionId) => (await h.call('ps1wTurns', { sessionId })).started
  w.settle = (n = 1) => sleep(HARNESS.budget.settleMs * n)
  const stampOf = (r) => ({ projectId: r.delivery?.projectId ?? null, taskId: r.delivery?.taskId ?? null })
  /** Every record of `eventId` is on the lane `accept` admits; its stamp is `stamp` when given. */
  w.onlyOn = async (eventId, accept, where, stamp) => {
    const records = await recordsOf(h, eventId)
    assert.ok(records.length > 0, where + ': recorded')
    for (const r of records) {
      assert.ok(accept(r.target), where + ': only the expected lane: ' + json(r.target))
      if (stamp) assert.deepEqual(stampOf(r), stamp, where + ': stamp')
    }
  }
  w.nothingRecorded = async (eventId, where) => assert.deepEqual(await recordsOf(h, eventId), [], where + ': recorded nowhere')
  /** Main (or `sessionId`) has no record and no admission of any of `eventIds`. */
  w.never = async (eventIds, where, sessionId = w.main, accept = isMainTarget) => {
    for (const id of eventIds) {
      assert.deepEqual((await recordsOf(h, id)).filter((r) => accept(r.target)), [], where + ': no record')
      assert.deepEqual(await admitted(h, sessionId, id), [], where + ': not admitted')
    }
  }
  w.archive = async (projectId, archived) => { const out = await h.call('ps1wArchive', { projectId, archived }); assert.equal(out?.ok, true, 'harness: archive ' + archived + ': ' + json(out)) }
  w.stop = async () => { await h.stop(); await w.fake.stop().catch(() => {}) }
  return w
}
