/**
 * PS1-WORKER C4, the upgrade row (the approved model, 2026-12-22): a connector record that an earlier version queued on
 * main's lane before owners were decided (its ledger record names no owner) and whose worker a Default task without a
 * Session holds is REPLAYED at the first recovery with owners, not refused: one main item, delivered once. Written from the
 * lead's requirement only (black box).
 *
 * Level: integration, in process: core's real events module over a real ledger table, the real wake queue store, queue and
 * recipients (./p2-wake-world.mjs, fake clock and Agents), the board a stand-in port. The earlier version is modelled by
 * its durable state: the item queued on main without a stamp and the ledger record without an owner field.
 * Techniques: state transition (queued by the earlier version -> recovered with owners -> recovered again -> delivered),
 * EP over the event types that wake.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { MAIN_TARGET, boardPort, openWorld } from './p2-wake-world.mjs'
import { messageEvent, offerEvent, requestId, resultEvent } from '../w03/fixture.mjs'

const EVENTS = path.join(import.meta.dirname, '..', '..', 'src', 'events')
const OWNER_FIELD = 'workOwner'
const SOURCE = Object.freeze({ targetId: 'fbtest-up-target', endpointEpoch: 'e-fbtestupepoch', serverName: 'fbtest-up', name: 'fbtest-up' })
const TASK = 't_fbtest_up_default'
const WORKER = 'fbtest-up-worker'
const json = (value) => JSON.stringify(value)

const TYPES = Object.freeze({
  permission: (fake) => offerEvent(fake, K1.EVENT_TYPE.permission, { worker: WORKER, approvalId: requestId('up') }),
  question: (fake) => offerEvent(fake, K1.EVENT_TYPE.question, { worker: WORKER, approvalId: requestId('up') }),
  'turn-finished': (fake) => resultEvent(fake, { worker: WORKER }),
  message: (fake) => messageEvent(fake, { worker: WORKER }),
})

for (const [type, eventOf] of Object.entries(TYPES)) {
  test('PS1W-C4-UPGRADE ' + type + ': main\'s item of a Default task\'s worker queued before owners were decided is replayed at recovery, not refused: one main item, one owner decision, and a further recovery changes nothing', async (t) => {
    const port = boardPort({ tasks: { [TASK]: { projectId: 'p_default' } } })
    port.workOwner = ({ sessionId } = {}) => (sessionId === WORKER ? { taskId: TASK, stepId: null, bindingId: 'fbtest-up-binding' } : null)
    const w = await openWorld(t, { port })
    const { createEvents } = await importBound(path.join(EVENTS, 'index.js'))
    const { openLedger } = await importBound(path.join(EVENTS, 'ledger.js'))
    const { table, close } = await openLedger(w.life.storage.ctx, w.life.storage.helpers)
    t.after(() => close())
    const warnings = []
    const logger = { debug() {}, info() {}, warn: (...args) => warnings.push(args), error: (...args) => warnings.push(args) }
    const run = (ownerOf) => createEvents({
      table, logger, now: w.clock.now, link: { ack: async () => ({ ok: true }), live: () => true },
      fishball: {
        ownerOf, enqueueWake: w.queue.enqueue, enqueueForTask: w.recipients.enqueueForTask, enqueueForProject: w.recipients.enqueueForProject,
        present: () => [{ type: 'text', text: 'fbtest up' }],
      },
    })
    const onMain = () => w.queue.forTarget(MAIN_TARGET).pending()
    // The earlier version: queued on main; its ledger record knows no owner.
    const old = run(() => null)
    await old.recover()
    const event = eventOf({ box: { sequence: 0 } })
    await old.intake(event, SOURCE)
    await w.clock.flush()
    assert.equal(onMain().length, 1, 'harness: one item on main: ' + json(onMain()))
    const key = onMain()[0].key
    await old.close()
    const [recordKey] = [...table.entries()].find(([, record]) => record.eventId === event.eventId)
    await table.update(recordKey, ({ [OWNER_FIELD]: _owner, ...record }) => record)
    assert.equal(Object.hasOwn(table.get(recordKey), OWNER_FIELD), false, 'harness: no owner decided')
    // This version recovers over that state, twice.
    for (const round of ['first', 'second']) {
      const now = run(w.recipients.ownerOfWork)
      await now.recover()
      await w.clock.flush()
      assert.deepEqual(warnings, [], round + ' recovery: nothing refused')
      assert.deepEqual(onMain().map((item) => item.key), [key], round + ' recovery: the same one item on main')
      assert.equal(table.get(recordKey)[OWNER_FIELD]?.taskId, TASK, round + ' recovery: the owner is decided durably')
      await now.close()
    }
  })
}
