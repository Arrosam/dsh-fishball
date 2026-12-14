/**
 * The public manager ingress authenticates every call (audit B1): manager.enqueueWake and
 * manager.notify accept only an identified Cordis caller that is the producer it names. An untraced,
 * detached or unidentified receiver is refused wake-invalid and nothing is queued; core's own
 * conversions use the private port (coreWakeInputOf), which the manager object does not expose.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { coreModule } from './manager/inproc.mjs'

// Bound to the installed DSH SDK (fishball-test-helpers/bind), as the other in-process cases load core.
const load = (file) => coreModule(path.resolve(import.meta.dirname, '../src', file))
const { createManagerService } = await load('manager/service.js')
const { coreWakeInputOf, wakeInputOf } = await load('wake-queue/notices.js')

const INVALID = 'wake-invalid'
/** A use-site context as Cordis's tracer hands it: its loader entry names the calling package. */
const contextOf = (pkg) => ({ fiber: { entry: { options: { name: pkg } } } })
const receiverOf = (pkg) => ({ ctx: contextOf(pkg) })
const heartbeat = Object.freeze({ source: 'fishball-heartbeat', key: 'tick-1', wake: true, summary: 'tick' })
const notice = Object.freeze({ pluginId: 'example-plugin', dedupeKey: 'n-1', text: 'hello', wake: true })

async function world(t) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'wq-ingress-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const enqueued = []
  // The row context as far as the manager service reads it: its profile home, and listener/effect
  // registration that this standalone case never fires.
  const ctx = { get: (name) => (name === 'profileContext' ? { home } : undefined), on: () => () => {}, effect: () => () => {} }
  const service = createManagerService(ctx, { queue: { enqueue: async (events) => { enqueued.push(events) } } })
  await service.start()
  t.after(() => service.close())
  return { manager: service.manager, enqueued }
}

const refused = (promise) => assert.rejects(promise, (error) => error.code === INVALID)

test('ING-DT-01 enqueueWake: identified producer accepted; untraced, detached, unidentified or another producer refused', async (t) => {
  const { manager, enqueued } = await world(t)
  await manager.enqueueWake.call(receiverOf('fishball-heartbeat'), heartbeat)
  assert.equal(enqueued.length, 1)
  await refused(manager.enqueueWake(heartbeat))
  const { enqueueWake } = manager
  await refused(enqueueWake(heartbeat))
  await refused(manager.enqueueWake.call(undefined, heartbeat))
  await refused(manager.enqueueWake.call({ ctx: {} }, heartbeat))
  await refused(manager.enqueueWake.call(receiverOf('cordis:builtin'), heartbeat))
  await refused(manager.enqueueWake.call(receiverOf('another-plugin'), heartbeat))
  await refused(manager.enqueueWake.call(receiverOf('fishball-heartbeat'), [heartbeat, { ...heartbeat, source: 'another-plugin', key: 'x' }]))
  assert.equal(enqueued.length, 1, 'no refused call reached the queue')
})

test('ING-DT-02 notify: identified plugin accepted; untraced, detached, unidentified or another plugin refused', async (t) => {
  const { manager, enqueued } = await world(t)
  assert.deepEqual(await manager.notify.call(receiverOf('example-plugin'), notice), { status: 'queued' })
  assert.equal(enqueued.length, 1)
  const other = { ...notice, dedupeKey: 'n-2' }
  await refused(manager.notify(other))
  const { notify } = manager
  await refused(notify(other))
  await refused(manager.notify.call({ ctx: {} }, other))
  await refused(manager.notify.call(receiverOf('another-plugin'), other))
  assert.equal(enqueued.length, 1, 'no refused call reached the queue')
})

test('ING-EP-01 the manager object exposes no trusted submission member', async (t) => {
  const { manager } = await world(t)
  const members = Object.keys(manager)
  for (const name of members) assert.doesNotMatch(name, /trusted|internal|core/i)
})

test('ING-EP-02 wakeInputOf needs a caller equal to the source; coreWakeInputOf validates shape only', () => {
  const member = 'test'
  assert.equal(wakeInputOf(heartbeat, { caller: 'fishball-heartbeat', member }).origin, 'heartbeat')
  for (const caller of [undefined, null, '', 'another-plugin']) {
    assert.throws(() => wakeInputOf(heartbeat, { caller, member }), (error) => error.code === INVALID)
  }
  // An origin whose rule does not admit extensions is refused even for its own producer id.
  const pending = { source: 'fishball-core-pending-requests', key: 's:1', wake: true, summary: 'x' }
  assert.throws(() => wakeInputOf(pending, { caller: pending.source, member }), (error) => error.code === INVALID)
  assert.equal(coreWakeInputOf(pending, member).origin, 'pending-request')
  assert.throws(() => coreWakeInputOf({ ...pending, extra: 1 }, member), (error) => error.code === INVALID)
})
