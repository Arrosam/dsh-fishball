/**
 * PS1-WORKER redelivery over real state (SR-2 of the 2026-12-22 self-review; AUD-P2-03 of the independent audit), from the
 * lead's requirements only (black box):
 * - SR-2 a queue withdrawal (delivery-retired) whose ledger write is lost, replayed after a restart, when the queue can no
 *   longer say why: the request is decided anew and rerouted to who holds its task now, never discarded; an outcome of an
 *   occurrence the record has since left changes nothing; a user's Stop still discards;
 * - AUD-P2-03 an earlier version's pending main item without a stamp, recovered with owners: the item is stamped in place
 *   (one item, the same key), so moving its task away withdraws it and main never admits it.
 *
 * Level: integration, in process: core's real events module over its real ledger table, the real wake queue store, queue,
 * driver and recipients (./p2-wake-world.mjs), the board a stand-in port. Techniques: state transitions, fault injection
 * (one lost ledger write), EP (outcome x reason x occurrence).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { offerEvent, requestId } from '../w03/fixture.mjs'
import { MAIN_TARGET, SESSION, boardPort, dueAfter, openWorld } from './p2-wake-world.mjs'

const EVENTS = path.join(import.meta.dirname, '..', '..', 'src', 'events')
const SOURCE = Object.freeze({ targetId: 'fbtest-rd-target', endpointEpoch: 'e-fbtestrdepoch', serverName: 'fbtest-rd', name: 'fbtest-rd' })
const [TASK, WORKER] = ['t_fbtest_rd', 'fbtest-rd-worker']
const [P, Q, DEFAULT] = ['proj_rd_P', 'proj_rd_Q', 'p_default']
const REASON = Object.freeze({ retired: 'delivery-retired', stopped: 'user-stopped' })
const STATE = Object.freeze({ held: 'fishball', discarded: 'discarded' })
const json = (value) => JSON.stringify(value)

/** Real events over the world's ledger: `run(fishball)` is one core run; `record()` the event's ledger record; `failNext()` loses one write. */
async function ledgerWorld(t, projectId) {
  const port = boardPort({ tasks: { [TASK]: { projectId } }, projects: {} })
  port.workOwner = ({ sessionId } = {}) => (sessionId === WORKER ? { taskId: TASK, stepId: null, bindingId: 'fbtest-rd-binding' } : null)
  const w = await openWorld(t, { port })
  const { createEvents } = await importBound(path.join(EVENTS, 'index.js'))
  const { openLedger } = await importBound(path.join(EVENTS, 'ledger.js'))
  const { table, close } = await openLedger(w.life.storage.ctx, w.life.storage.helpers)
  t.after(() => close())
  let lost = 0
  const failing = new Proxy(table, { get(target, key) {
    const value = target[key]
    if (typeof value !== 'function') return value
    return (...args) => { if (key === 'update' && lost > 0) { lost -= 1; return Promise.reject(new Error('fbtest: lost ledger write')) } return value.apply(target, args) }
  } })
  const logger = { debug() {}, info() {}, warn() {}, error() {} }
  const run = (fishball) => createEvents({
    table: failing, logger, now: w.clock.now, link: { ack: async () => ({ ok: true }), live: () => true },
    fishball: { ownerOf: w.recipients.ownerOfWork, enqueueWake: w.queue.enqueue, enqueueForTask: w.recipients.enqueueForTask, present: () => [{ type: 'text', text: 'fbtest rd' }], ...fishball },
  })
  const event = offerEvent({ box: { sequence: 0 } }, K1.EVENT_TYPE.permission, { worker: WORKER, approvalId: requestId('rd') })
  return { w, port, run, event, table, failNext: () => { lost = 1 }, record: () => [...table.entries()].map(([, record]) => record).find((record) => record.eventId === event.eventId) }
}

/** Two Projects' lanes as a list of what was queued: {projectId, input}; the queue's own identity (key) is kept per lane. */
function laneList() {
  const queued = []
  const enqueueForProject = async (projectId, input, taskId) => { if (!queued.some((x) => x.projectId === projectId && x.input.key === input.key)) queued.push({ projectId, input, taskId }) }
  return { queued, enqueueForProject }
}

test('SR-2-ST a withdrawal from P\'s lane whose ledger write is lost, then a restart whose queue replays it without a reason: the request is rerouted to Q as a new occurrence, not discarded; the old occurrence\'s outcomes then change nothing; the new one\'s admission ends it', async (t) => {
  const f = await ledgerWorld(t, P)
  const lanes = laneList()
  const first = f.run(lanes)
  await first.recover()
  await first.intake(f.event, SOURCE)
  assert.deepEqual(lanes.queued.map((x) => [x.projectId, x.taskId]), [[P, TASK]], 'queued on P')
  const old = lanes.queued[0].input
  f.port.setTask(TASK, { projectId: Q })
  f.failNext()
  await assert.rejects(async () => first.wakeSource.settle([old.payloadRef], 'discarded', REASON.retired), 'the lost write is reported to the queue')
  assert.equal(f.record().state, STATE.held, 'still held')
  await first.close()

  const second = f.run(lanes)
  await second.recover()
  await second.wakeSource.settle([old.payloadRef], 'discarded', undefined)
  await f.w.clock.flush()
  assert.equal(f.record().state, STATE.held, 'not discarded')
  assert.deepEqual(lanes.queued.map((x) => x.projectId), [P, Q], 'rerouted to Q, once')
  const moved = lanes.queued[1].input
  assert.notEqual(moved.key, old.key, 'an occurrence of its own')
  for (const [outcome, reason] of [['discarded', undefined], ['discarded', REASON.stopped], ['discarded', REASON.retired], ['admitted', undefined]]) {
    await second.wakeSource.settle([old.payloadRef], outcome, reason)
    assert.equal(f.record().state, STATE.held, 'the older occurrence ' + outcome + ' ' + reason + ' changes nothing')
  }
  assert.equal(lanes.queued.length, 2, 'nothing queued again')
  assert.equal(second.wakeSource.eligible(old.payloadRef, { kind: 'project', sessionId: 'fbtest' }), false, 'the older item is no longer shown')
  await second.wakeSource.settle([moved.payloadRef], 'admitted')
  assert.equal(f.record().state, 'admitted')
  await second.close()
})

test('SR-2-EP a user\'s Stop of a Project\'s item discards it, and nothing is queued again', async (t) => {
  const f = await ledgerWorld(t, P)
  const lanes = laneList()
  const events = f.run(lanes)
  await events.recover()
  await events.intake(f.event, SOURCE)
  await events.wakeSource.settle([lanes.queued[0].input.payloadRef], 'discarded', REASON.stopped)
  assert.equal(f.record().state, STATE.discarded)
  assert.equal(lanes.queued.length, 1)
  await events.close()
})

test('AUD-P2-03 an earlier version\'s unstamped pending main item of a Default task: the recovery stamps it in place (one item, same key); the task moved to P then withdraws it, and main never admits it, not even when due', async (t) => {
  const f = await ledgerWorld(t, DEFAULT)
  const { w } = f
  const onMain = () => w.queue.forTarget(MAIN_TARGET).pending()
  const old = f.run({ ownerOf: () => null })
  await old.recover()
  await old.intake(f.event, SOURCE)
  await w.clock.flush()
  await old.close()
  const { key: recordKey } = f.record()
  await f.table.update(recordKey, ({ workOwner: _owner, ...record }) => record)
  const [{ key, delivery }] = onMain()
  assert.equal(delivery, undefined, 'harness: queued without a stamp')

  const now = f.run({ enqueueForProject: w.recipients.enqueueForProject })
  await now.recover()
  await w.clock.flush()
  assert.deepEqual(onMain().map((item) => [item.key, item.delivery]), [[key, { projectId: DEFAULT, taskId: TASK }]], 'stamped in place')
  f.port.setTask(TASK, { projectId: P })
  await w.recipients.withdrawForProjectTask(DEFAULT, TASK)
  await w.clock.flush()
  assert.deepEqual(onMain(), [], 'the move withdraws it')
  await w.clock.advanceTo(dueAfter(w))
  assert.equal(json([w.main.followups, w.main.requests]).includes(key), false, SESSION.main + ' admits nothing of it')
  await now.close()
})

test('C17-ST an event whose lane refuses it as unavailable just after the board said it changed (that call found nothing waiting yet): it is queued without a further event or change', async (t) => {
  const f = await ledgerWorld(t, P)
  const lanes = laneList()
  const [asked, gate] = [Promise.withResolvers(), Promise.withResolvers()]
  let tries = 0
  const events = f.run({ async enqueueForProject(...args) {
    tries += 1
    if (tries > 1) return lanes.enqueueForProject(...args)
    asked.resolve()
    await gate.promise
    throw Object.assign(new Error('fbtest: no Project Session yet'), { code: 'wake-unavailable' })
  } })
  await events.recover()
  const taken = events.intake(f.event, SOURCE)
  await asked.promise
  // The Project's Session is there now: the board says so while the first try is still under way.
  const changed = events.republish()
  gate.resolve()
  await Promise.all([taken, changed])
  await f.w.clock.flush()
  assert.deepEqual(lanes.queued.map((x) => x.projectId), [P], 'queued once')
  await events.close()
})
