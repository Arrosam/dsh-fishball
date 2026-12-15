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
import { callerHost, impersonator, rejectedCalls } from './manager/traced-receiver.mjs'
import { coreModule } from './manager/inproc.mjs'

const load = (file) => coreModule(path.resolve(import.meta.dirname, '../src', file))
const { BOARD_QUEUE, createBoardQueue } = await load('wake-queue/board.js')
const { createDirectChannels } = await load('wake-queue/channels.js')

const INVALID = 'wake-invalid'
const CONFLICT = 'wake-conflict'
const BOARD = 'fishball-taskboard'
const OTHER = 'another-plugin'
const ADAPTER = 'dsh-qq-adapter'

const refusedWith = (code) => (error) => error.code === code

async function boardWorld(t) {
  const host = await callerHost(t)
  const imports = []
  const sources = []
  const pending = []
  const discarded = []
  let rechecks = 0
  const queue = { pending: () => pending, unapplied: () => [], replayOutcomes: async () => {}, discard: async (records) => { discarded.push(...records) } }
  const migration = { importSource: async ({ name, collect, cleanup }) => { const collected = await collect(); imports.push({ name, collected }); const entry = { mapping: [], quarantined: [] }; await cleanup(entry); return entry } }
  const driver = { registerSource: (view) => sources.push(view), recheck: () => { rechecks += 1 } }
  const capability = createBoardQueue({ ctx: host.ctx, driver, queue, migration, imported: Promise.resolve(), journal: () => false, warn: () => {} })
  host.publish({ boardQueue: capability })
  const board = await host.load(BOARD)
  const other = (await host.load(OTHER)).instance.boardQueue
  return { host, board, other, capability, imports, sources, pending, discarded, rechecks: () => rechecks }
}
const view = (current = true) => ({ isCurrent: () => current, isObsolete: () => false, present: () => [], settle: async () => {} })
const boardEvent = (key) => ({ source: BOARD, key, wake: true, summary: 'follow up', payloadRef: { taskIds: ['t1'] } })

test('B2-DT-01 open(): only the board producer, through a traced receiver', async (t) => {
  const { board, other, capability } = await boardWorld(t)
  await assert.rejects(capability.open(), refusedWith(INVALID))
  const { open } = capability
  await assert.rejects(open(), refusedWith(INVALID))
  await assert.rejects(other.open(), refusedWith(INVALID))
  await assert.rejects(capability.open.call({ ctx: {} }), refusedWith(INVALID))
  await assert.rejects(capability.open.call(impersonator(BOARD)), refusedWith(INVALID))
  const ports = await board.instance.boardQueue.open()
  assert.equal(typeof ports.migration.importSource, 'function')
  assert.equal(typeof ports.journal, 'function')
  assert.equal(typeof ports.pendingOwned, 'function')
})

test('B2-DT-02 the import is recorded under core\'s name with board-origin occurrences only', async (t) => {
  const world = await boardWorld(t)
  await assert.rejects(world.capability.open.call(impersonator(BOARD)), refusedWith(INVALID))
  const { migration } = await world.board.instance.boardQueue.open()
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

test('B2-ST-01 setSource: authenticated registration, replacement, withdrawal and unload', async (t) => {
  const world = await boardWorld(t)
  const source = world.sources[0]
  const board = world.board.instance.boardQueue
  assert.throws(() => world.capability.setSource(view()), refusedWith(INVALID))
  assert.throws(() => world.other.setSource(view()), refusedWith(INVALID))
  assert.throws(() => board.setSource({ isCurrent: () => true }), refusedWith(INVALID))
  assert.equal(source.isCurrent({}), false, 'no view: nothing is current')
  board.setSource(view(true))
  assert.equal(source.isCurrent({}), true)
  board.setSource(view(false))
  assert.equal(source.isCurrent({}), false, 'the replacement is in force')
  board.setSource(view(true))
  board.setSource(undefined)
  assert.equal(source.isCurrent({}), false, 'withdrawn')
  board.setSource(view(true))
  await world.board.unload()
  assert.equal(source.isCurrent({}), false, 'the view goes with the registering context')
  assert.throws(() => world.other.setSource(undefined), refusedWith(INVALID))
})

// The owner's mixed presentation (2026-12-15): the board heads several woken tasks with one summary, so its
// registered view must see the message's other board members (driver.js present(record, siblings)).
test('B2-ST-02 the board view presents a member with the message\'s board members', async (t) => {
  const world = await boardWorld(t)
  const seen = []
  world.board.instance.boardQueue.setSource({ ...view(), present: (record, siblings) => { seen.push([record, siblings]); return [] } })
  const [one, two] = [{ seq: 1, key: 'one' }, { seq: 2, key: 'two' }]
  world.sources[0].present(one, [one, two])
  assert.deepEqual(seen, [[one, [one, two]]])
})

async function channelWorld(t) {
  const host = await callerHost(t)
  const channels = createDirectChannels(host.ctx)
  host.publish({ directChannels: channels.service })
  const adapter = await host.load(ADAPTER)
  return { host, channels, adapter, service: adapter.instance.directChannels }
}

const message = (source) => ({ id: 'm', role: 'user', content: [], source })

test('M1-DT-01 classification: native owner, registered adapter, unregistered principal, other sources', async (t) => {
  const { channels, service } = await channelWorld(t)
  assert.equal(channels.classify(message({ kind: 'user', rpcId: 'r' })), 'owner')
  assert.equal(channels.classify(message({ kind: 'user', rpcId: 'r', principal: { kind: 'qq', id: '1' } })), undefined)
  assert.equal(channels.isDirect(message({ kind: 'user', rpcId: 'r', principal: { kind: 'qq', id: '1' } })), false)
  assert.throws(() => channels.service.registerAdapter.call(impersonator(ADAPTER), 'qq'), refusedWith(INVALID))
  service.registerAdapter('qq')
  assert.equal(channels.classify(message({ kind: 'user', rpcId: 'r', principal: { kind: 'qq', id: '1' } })), 'channel')
  assert.equal(channels.classify(message({ kind: 'user', rpcId: 'r', principal: { kind: 'matrix', id: '2' } })), undefined)
  assert.equal(channels.classify(message({ kind: 'user', principal: { kind: 'owner' } })), undefined)
  for (const kind of ['retry', 'fishball-wake', 'schedule', 'fishball-notice', undefined]) {
    assert.equal(channels.isDirect(message(kind ? { kind } : undefined)), false)
  }
})

test('M1-DT-02 registration is authenticated, exclusive per kind, and ends with its adapter', async (t) => {
  const { host, channels, adapter, service } = await channelWorld(t)
  const qqMessage = message({ kind: 'user', principal: { kind: 'qq', id: '1' } })
  assert.throws(() => channels.service.registerAdapter('qq'), refusedWith(INVALID))
  const { registerAdapter } = channels.service
  assert.throws(() => registerAdapter('qq'), refusedWith(INVALID))
  assert.throws(() => channels.service.registerAdapter.call({ ctx: {} }, 'qq'), refusedWith(INVALID))
  const other = (await host.load(OTHER)).instance.directChannels
  for (const kind of ['', 'owner', 7, undefined]) assert.throws(() => service.registerAdapter(kind), refusedWith(INVALID))
  const dispose = service.registerAdapter('qq')
  assert.throws(() => other.registerAdapter('qq'), refusedWith(CONFLICT))
  assert.equal(channels.isDirect(qqMessage), true)
  dispose()
  assert.equal(channels.isDirect(qqMessage), false)
  service.registerAdapter('qq')
  await adapter.unload()
  assert.equal(channels.isDirect(qqMessage), false, 'unloading the adapter ends its registration')
  other.registerAdapter('qq')
  assert.equal(channels.isDirect(qqMessage), true, 'a different plugin may claim the released kind')
})

test('B2 caller matrix: open and setSource', async (t) => {
  const { host, capability, sources, board } = await boardWorld(t)
  const calls = (method, ...args) => rejectedCalls(t, host, BOARD, 'boardQueue', capability, method, ...args)
  for (const [label, call] of Object.entries(await calls('open'))) await assert.rejects(call, { code: INVALID }, label)
  for (const [label, call] of Object.entries(await calls('setSource', view()))) {
    assert.throws(call, { code: INVALID }, label)
    assert.equal(sources[0].isCurrent({}), false, label)
  }
  const ports = await board.instance.boardQueue.open()
  board.instance.boardQueue.setSource(view())
  assert.equal(sources[0].isCurrent({}), true)
  await board.unload()
  assert.throws(() => ports.journal('k'), refusedWith(INVALID))
  assert.throws(() => ports.pendingOwned('k'), refusedWith(INVALID))
})

test('B2 unload invalidates importSource before and during collection', async (t) => {
  const { board, imports } = await boardWorld(t)
  const { migration } = await board.instance.boardQueue.open()
  const collect = t.mock.fn(async () => {
    await board.unload()
    return { events: [{ legacyId: 'a', event: boardEvent('k') }] }
  })
  const submit = () => migration.importSource({ collect, cleanup: assert.fail })
  await assert.rejects(submit, refusedWith(INVALID))
  await assert.rejects(submit, refusedWith(INVALID))
  assert.equal(collect.mock.callCount(), 1)
  assert.deepEqual(imports, [])
})

const principal = (kind) => message({ kind: 'user', principal: { kind, id: '1' } })

test('M1 caller matrix: only a successful registration makes that kind direct', async (t) => {
  const { host, channels, service } = await channelWorld(t)
  const calls = await rejectedCalls(t, host, ADAPTER, 'directChannels', channels.service, 'registerAdapter', 'qq')
  for (const [label, call] of Object.entries(calls)) {
    assert.throws(call, { code: INVALID }, label)
    assert.equal(channels.isDirect(principal('qq')), false, label)
  }
  service.registerAdapter('qq')
  assert.equal(channels.isDirect(principal('qq')), true)
  assert.equal(channels.isDirect(principal('matrix')), false)
})

for (const [failure, effect] of [
  ['throws', () => { throw new Error('cannot bind') }],
  ['returns no disposer', () => undefined],
]) {
  test('M2 no partial registration when effect ' + failure, async (t) => {
    const { board, sources } = await boardWorld(t)
    const { adapter, channels, service } = await channelWorld(t)
    const capability = board.instance.boardQueue
    capability.setSource(view())
    for (const { ctx } of [board, adapter]) Object.defineProperty(ctx, 'effect', { configurable: true, value: effect })
    assert.throws(() => capability.setSource(view(false)), refusedWith(INVALID))
    assert.equal(sources[0].isCurrent({}), true, 'failure preserved the previous registration')
    assert.throws(() => service.registerAdapter('qq'), refusedWith(INVALID))
    assert.equal(channels.isDirect(principal('qq')), false)
  })
}
