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
  HARNESS, admitted, bootPs1w, connect, connected, createProject, createTaskSession, epochOf, isMainTarget, isProjectTarget, isTaskTarget, json, mailboxEvent, marker,
  offerEvent, recordsOf, reauthorize, requestId, resultEvent, retirementEvent, settlementEvent, messageEvent, workerId, workerTarget,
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
export async function lanesWorld(label, { profileConfig } = {}) {
  const project = Object.freeze({ P: 'proj_' + label + '_P', Q: 'proj_' + label + '_Q' })
  const task = (name) => 't_' + label + '_' + name
  let live = await bootPs1w(undefined, profileConfig)
  /** The running host, whichever process it is now. */
  const h = new Proxy({}, { get: (_target, key) => { const value = live[key]; return typeof value === 'function' ? value.bind(live) : value } })
  const w = { h, project, task, main: (await h.call('ensure')).id }
  assert.deepEqual(await h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the stand-in is the only port')
  await h.call('w03WatchStart')
  w.P = await createProject(h, project.P)
  w.Q = await createProject(h, project.Q)
  /** A card in `projectId` (default P); answers its id. */
  w.card = async (name, projectId = project.P, more = {}) => { await h.call('ps1wTask', { taskId: task(name), projectId, open: true, closing: false, ...more }); return task(name) }
  /** A card with its own Session; answers {taskId, sessionId}. */
  w.led = async (name, projectId) => { const taskId = await w.card(name, projectId); return { taskId, sessionId: await createTaskSession(h, taskId) } }
  w.fakes = []
  /** A further fake target DSH, connected; answers {fake, view}. */
  w.target = async (name) => { const fake = await workerTarget('fbtest-' + label + '-' + name); w.fakes.push(fake); return { fake, view: await connect(h, fake) } }
  ;({ fake: w.fake, view: w.x } = await w.target('x'))
  /**
   * The owner changes `view`'s address: the same DSH (its managed sessions and open requests) under a new endpoint epoch.
   * Answers {fake, view}; the default target's are also kept as w.fake / w.x.
   */
  w.repoint = async (from = w.fake, view = w.x) => {
    const fake = await workerTarget(from.label)
    for (const id of from.box.workers) fake.box.workers.add(id)
    for (const [id, title] of from.box.titles) fake.box.titles.set(id, title)
    for (const [id, list] of from.box.requests) fake.box.requests.set(id, list)
    fake.box.sequence = 1_000
    w.fakes.push(fake)
    const changed = await h.call('targetAction', { op: 'setUrl', args: [view.targetId, fake.url(), { confirmed: true }] })
    assert.equal(changed?.ok, true, 'harness: setUrl: ' + json(changed))
    const now = await reauthorize(h, view.targetId, fake)
    assert.notEqual(now.endpointEpoch, view.endpointEpoch, 'harness: a new endpoint epoch')
    if (from === w.fake) Object.assign(w, { fake, x: now })
    return { fake, view: now }
  }
  /** The owner removes `view`'s DSH in the settings. */
  w.remove = async (view) => {
    const removed = await h.call('targetAction', { op: 'remove', args: [view.targetId, { confirmed: true }] })
    assert.equal(removed?.ok, true, 'harness: removed: ' + json(removed))
  }
  /** The DSH of `view` removed (when it still is listed) and added again: a new target id. Answers {fake, view}; kept as w.fake / w.x too. */
  w.readd = async (from = w.fake, view = w.x, { removed = false } = {}) => {
    if (!removed) await w.remove(view)
    const again = await w.target(from.label.split('-').at(-1))
    for (const id of from.box.workers) again.fake.box.workers.add(id)
    for (const [id, title] of from.box.titles) again.fake.box.titles.set(id, title)
    again.fake.box.sequence = 2_000
    assert.notEqual(again.view.targetId, view.targetId, 'harness: a new target id')
    if (from === w.fake) Object.assign(w, { fake: again.fake, x: again.view })
    return again
  }
  /** The host closed and booted again on the same home, the board as it was; `whileDown` runs in between. */
  w.restart = async (whileDown) => {
    const held = await h.call('ps1wDump')
    const { home } = live
    await live.stop()
    await whileDown?.()
    live = await bootPs1w(home, profileConfig)
    await h.call('ensure')
    await h.call('w03WatchStart')
    await h.call('ps1wLoad', held)
    assert.deepEqual(await h.call('ps1wPortRegister', {}), { ok: true }, 'harness: the board is back')
    w.x = await connected(h, w.x.targetId)
  }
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
  w.stop = async () => { await h.stop(); for (const fake of w.fakes) await fake.stop().catch(() => {}) }
  return w
}
