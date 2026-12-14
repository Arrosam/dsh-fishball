/**
 * Core's privileged wake capabilities (audit B2, M1):
 * - the board queue capability authenticates the board producer for every method, records its
 *   import under core's own name with board-origin occurrences only, and ties its source view to
 *   the registering context;
 * - the direct-channel registry keeps native owner input apart from adapter input, trusts only a
 *   principal kind an identified adapter registered, and ends a registration with its adapter.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { coreModule } from './manager/inproc.mjs'

const load = (file) => coreModule(path.resolve(import.meta.dirname, '../src', file))
const { BOARD_QUEUE, createBoardQueue } = await load('wake-queue/board.js')
const { createDirectChannels } = await load('wake-queue/channels.js')

const INVALID = 'wake-invalid'
const CONFLICT = 'wake-conflict'
const BOARD = 'fishball-taskboard'

/** A traced receiver as Cordis hands it: `ctx` names the calling package and owns effects. */
function receiverOf(pkg) {
  const effects = new Set()
  const ctx = {
    fiber: { entry: { options: { name: pkg } } },
    effect(fn) { const cleanup = fn(); effects.add(cleanup); return () => { if (effects.delete(cleanup)) cleanup() } },
  }
  return { ctx, unload: () => { for (const cleanup of [...effects]) { effects.delete(cleanup); cleanup() } } }
}
const refusedWith = (code) => (error) => error.code === code

function boardWorld() {
  const imports = []
  const sources = []
  const pending = []
  const discarded = []
  let rechecks = 0
  const queue = { pending: () => pending, unapplied: () => [], replayOutcomes: async () => {}, discard: async (records) => { discarded.push(...records) } }
  const migration = { importSource: async ({ name, collect, cleanup }) => { const collected = await collect(); imports.push({ name, collected }); const entry = { mapping: [], quarantined: [] }; await cleanup(entry); return entry } }
  const driver = { registerSource: (view) => sources.push(view), recheck: () => { rechecks += 1 } }
  const capability = createBoardQueue({ driver, queue, migration, imported: Promise.resolve(), journal: () => false, warn: () => {} })
  return { capability, imports, sources, pending, discarded, rechecks: () => rechecks }
}
const view = (current = true) => ({ isCurrent: () => current, isObsolete: () => false, present: () => [], settle: async () => {} })
const boardEvent = (key) => ({ source: BOARD, key, wake: true, summary: 'follow up', payloadRef: { taskIds: ['t1'] } })

test('B2-DT-01 open(): only the board producer, through a traced receiver', async () => {
  const { capability } = boardWorld()
  await assert.rejects(capability.open(), refusedWith(INVALID))
  const { open } = capability
  await assert.rejects(open(), refusedWith(INVALID))
  await assert.rejects(capability.open.call(receiverOf('another-plugin')), refusedWith(INVALID))
  await assert.rejects(capability.open.call({ ctx: {} }), refusedWith(INVALID))
  const ports = await capability.open.call(receiverOf(BOARD))
  assert.equal(typeof ports.migration.importSource, 'function')
  assert.equal(typeof ports.journal, 'function')
  assert.equal(typeof ports.pendingOwned, 'function')
})

test('B2-DT-02 the import is recorded under core\'s name with board-origin occurrences only', async () => {
  const world = boardWorld()
  const { migration } = await world.capability.open.call(receiverOf(BOARD))
  await migration.importSource({ name: 'chosen-by-caller', collect: async () => ({ events: [{ legacyId: 'a', event: boardEvent('k1') }], quarantined: [] }), cleanup: async () => {} })
  assert.equal(world.imports.length, 1)
  assert.equal(world.imports[0].name, BOARD_QUEUE.migration)
  assert.equal(world.imports[0].collected.events[0].event.origin, 'board')
  for (const event of [
    { ...boardEvent('k2'), source: 'fishball-heartbeat' },
    { ...boardEvent('k3'), source: 'another-plugin' },
    { ...boardEvent('k4'), origin: 'channel' },
    { ...boardEvent('k5'), origin: 'board' },
  ]) {
    await assert.rejects(migration.importSource({ collect: async () => ({ events: [{ legacyId: 'b', event }] }), cleanup: async () => {} }), refusedWith(INVALID))
  }
  assert.equal(world.imports.length, 1, 'a refused collection records nothing')
})

test('B2-ST-01 setSource: authenticated registration, replacement, withdrawal and unload', () => {
  const world = boardWorld()
  const source = world.sources[0]
  const board = receiverOf(BOARD)
  assert.throws(() => world.capability.setSource(view()), refusedWith(INVALID))
  assert.throws(() => world.capability.setSource.call(receiverOf('another-plugin'), view()), refusedWith(INVALID))
  assert.throws(() => world.capability.setSource.call(board, { isCurrent: () => true }), refusedWith(INVALID))
  assert.equal(source.isCurrent({}), false, 'no view: nothing is current')
  world.capability.setSource.call(board, view(true))
  assert.equal(source.isCurrent({}), true)
  world.capability.setSource.call(board, view(false))
  assert.equal(source.isCurrent({}), false, 'the replacement is in force')
  world.capability.setSource.call(board, view(true))
  world.capability.setSource.call(board, undefined)
  assert.equal(source.isCurrent({}), false, 'withdrawn')
  world.capability.setSource.call(board, view(true))
  board.unload()
  assert.equal(source.isCurrent({}), false, 'the view goes with the registering context')
  assert.throws(() => world.capability.setSource.call(receiverOf('another-plugin'), undefined), refusedWith(INVALID))
})

const message = (source) => ({ id: 'm', role: 'user', content: [], source })

test('M1-DT-01 classification: native owner, registered adapter, unregistered principal, other sources', () => {
  const channels = createDirectChannels()
  assert.equal(channels.classify(message({ kind: 'user', rpcId: 'r' })), 'owner')
  assert.equal(channels.classify(message({ kind: 'user', rpcId: 'r', principal: { kind: 'qq', id: '1' } })), undefined)
  assert.equal(channels.isDirect(message({ kind: 'user', rpcId: 'r', principal: { kind: 'qq', id: '1' } })), false)
  const qq = receiverOf('dsh-qq-adapter')
  channels.service.registerAdapter.call(qq, 'qq')
  assert.equal(channels.classify(message({ kind: 'user', rpcId: 'r', principal: { kind: 'qq', id: '1' } })), 'channel')
  assert.equal(channels.classify(message({ kind: 'user', rpcId: 'r', principal: { kind: 'matrix', id: '2' } })), undefined)
  assert.equal(channels.classify(message({ kind: 'user', principal: { kind: 'owner' } })), undefined)
  for (const kind of ['retry', 'fishball-wake', 'schedule', 'fishball-notice', undefined]) {
    assert.equal(channels.isDirect(message(kind ? { kind } : undefined)), false)
  }
})

test('M1-DT-02 registration is authenticated, exclusive per kind, and ends with its adapter', () => {
  const channels = createDirectChannels()
  const qqMessage = message({ kind: 'user', principal: { kind: 'qq', id: '1' } })
  assert.throws(() => channels.service.registerAdapter('qq'), refusedWith(INVALID))
  const { registerAdapter } = channels.service
  assert.throws(() => registerAdapter('qq'), refusedWith(INVALID))
  assert.throws(() => channels.service.registerAdapter.call({ ctx: {} }, 'qq'), refusedWith(INVALID))
  const adapter = receiverOf('dsh-qq-adapter')
  for (const kind of ['', 'owner', 7, undefined]) assert.throws(() => channels.service.registerAdapter.call(adapter, kind), refusedWith(INVALID))
  const dispose = channels.service.registerAdapter.call(adapter, 'qq')
  assert.throws(() => channels.service.registerAdapter.call(receiverOf('another-plugin'), 'qq'), refusedWith(CONFLICT))
  assert.equal(channels.isDirect(qqMessage), true)
  dispose()
  assert.equal(channels.isDirect(qqMessage), false)
  channels.service.registerAdapter.call(adapter, 'qq')
  adapter.unload()
  assert.equal(channels.isDirect(qqMessage), false, 'unloading the adapter ends its registration')
})
