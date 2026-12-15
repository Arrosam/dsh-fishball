/**
 * The public manager ingress authenticates every call (audit B1): manager.enqueueWake and
 * manager.notify accept only an identified Cordis caller that is the producer it names. An untraced,
 * detached or unidentified receiver is refused wake-invalid and nothing is queued; core's own
 * conversions use the private port (coreWakeInputOf), which the manager object does not expose.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { callerHost, rejectedCalls } from './manager/traced-receiver.mjs'
import { MAIL_WORLD } from './manager/mail-wake-fixture.mjs'
import { coreModule } from './manager/inproc.mjs'

// Bound to the installed DSH SDK (fishball-test-helpers/bind), as the other in-process cases load core.
const load = (file) => coreModule(path.resolve(import.meta.dirname, '../src', file))
const { createManagerService } = await load('manager/service.js')
const { coreWakeInputOf, wakeInputOf } = await load('wake-queue/notices.js')

const INVALID = 'wake-invalid'
const OTHER = 'another-plugin'
const heartbeat = Object.freeze({ source: 'fishball-heartbeat', key: 'tick-1', wake: true, summary: 'tick' })
const notice = Object.freeze({ pluginId: 'example-plugin', dedupeKey: 'n-1', text: 'hello', wake: true })

async function world(t, seed, ready = true, beforeCore) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'wq-ingress-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const enqueued = []
  const host = await callerHost(t)
  host.ctx.provide('profileContext', { home })
  await beforeCore?.(host.ctx)
  const journal = path.join(home, MAIL_WORLD.journal)
  if (seed) await writeFile(journal, JSON.stringify(seed) + '\n')
  const queue = { enqueue: async (events) => { enqueued.push(events) } }
  const recheck = t.mock.fn()
  const listeners = new Set()
  const turns = { recheck, onTurnEnd(fn) { listeners.add(fn); return () => listeners.delete(fn) } }
  const service = createManagerService(host.ctx, { queue, turns })
  host.publish({ apiVersion: FISHBALL_HOST.apiVersion, manager: service.manager })
  await service.start()
  if (ready) service.markReady()
  t.after(() => service.close())
  const producer = async (name) => (await host.load(name)).instance.manager
  return { host, service, manager: service.manager, producer, enqueued, queue, journal, recheck, listeners }
}

const ENABLED = Object.freeze({ intervalSeconds: 60, maxConsecutive: 1 })
const ACTIVE = 2
const VIEW = 'fishball/heartbeat-view'
for (const coreFirst of [true, false]) {
  test('ING enabled heartbeat installs its manager setup: ' + (coreFirst ? 'core first' : 'heartbeat first'), async (t) => {
    let entry
    async function install(ctx) {
      const loader = ctx.get('loader', false)
      // Bind the public package's DSH peers to the same SDK as the installed loader.
      loader.internal = { import: (name) => coreModule(fileURLToPath(import.meta.resolve(name))) }
      const id = await loader.create({ name: heartbeat.source, config: { ...ENABLED } })
      await loader.await()
      entry = loader.resolve(id)
      assert.equal(entry.fiber.state, ACTIVE)
    }
    const { host: { ctx }, service } = await world(t, undefined, true, coreFirst ? undefined : install)
    if (coreFirst) await install(ctx)
    const tools = []
    ctx.provide('tools', { register: (tool) => { tools.push(tool.name) } })
    const live = { session: { id: OTHER, snapshotEvents: () => [] } }
    await service.setup(ctx, live)
    assert.equal(entry.fiber.state, ACTIVE)
    assert.deepEqual(tools, ['heartbeat_focus'])
    assert.equal(typeof ctx.bail(VIEW, live)?.isCurrent, 'function')
  })
}

const refused = (promise) => assert.rejects(promise, (error) => error.code === INVALID)

test('ING-DT-01 enqueueWake: identified producer accepted; untraced, detached, unidentified or another producer refused', async (t) => {
  const { manager, producer, enqueued } = await world(t)
  await (await producer(heartbeat.source)).enqueueWake(heartbeat)
  assert.equal(enqueued.length, 1)
  await refused(manager.enqueueWake(heartbeat))
  const { enqueueWake } = manager
  await refused(enqueueWake(heartbeat))
  await refused(manager.enqueueWake.call(undefined, heartbeat))
  await refused(manager.enqueueWake.call({ ctx: {} }, heartbeat))
  await refused((await producer('cordis:builtin')).enqueueWake(heartbeat))
  await refused((await producer(OTHER)).enqueueWake(heartbeat))
  await refused((await producer(heartbeat.source)).enqueueWake([heartbeat, { ...heartbeat, source: 'another-plugin', key: 'x' }]))
  assert.equal(enqueued.length, 1, 'no refused call reached the queue')
})

test('ING loader identity survives entry metadata mutation before the first call', async (t) => {
  const { host, enqueued } = await world(t)
  const { ctx, instance } = await host.load(OTHER)
  ctx.fiber.entry.options.name = heartbeat.source
  assert.equal(ctx.fiber.entry.options.name, heartbeat.source)
  await refused(instance.manager.enqueueWake(heartbeat))
  await instance.manager.enqueueWake({ ...heartbeat, source: OTHER })
  assert.deepEqual(enqueued.map(({ source }) => source), [OTHER])
})

test('ING-DT-02 notify: identified plugin accepted; untraced, detached, unidentified or another plugin refused', async (t) => {
  const { manager, producer, enqueued } = await world(t)
  assert.deepEqual(await (await producer(notice.pluginId)).notify(notice), { status: 'queued' })
  assert.equal(enqueued.length, 1)
  const other = { ...notice, dedupeKey: 'n-2' }
  await refused(manager.notify(other))
  const { notify } = manager
  await refused(notify(other))
  await refused(manager.notify.call({ ctx: {} }, other))
  await refused((await producer(OTHER)).notify(other))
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

const stop = Object.freeze({ kind: 'mail-owner-stop', locked: true, sessionId: 'manager', seq: 1 })
const mail = Object.freeze({ ...notice, pluginId: MAIL_WORLD.pluginId, dedupeKey: MAIL_WORLD.pluginId + ':held' })

for (const [method, name, input] of [
  ['enqueueWake', heartbeat.source, heartbeat],
  ['enqueueWake', heartbeat.source, []],
  ['notify', notice.pluginId, notice],
  ['notify', mail.pluginId, mail],
]) {
  test('ING caller matrix: ' + method + ' ' + name + (Array.isArray(input) ? ' empty' : ''), async (t) => {
    const { host, manager, enqueued, producer } = await world(t, input === mail ? stop : undefined)
    const calls = await rejectedCalls(t, host, name, 'manager', manager, method, input)
    for (const [label, call] of Object.entries(calls)) await assert.rejects(call, { code: INVALID }, label)
    assert.deepEqual(enqueued, [])
    const result = await (await producer(name))[method](input)
    if (input === mail) {
      assert.deepEqual(result, { status: 'held' })
      assert.equal(manager.mailWakeStopped(), true)
    } else if (input === notice) assert.deepEqual(result, { status: 'queued' })
    else assert.equal(result, undefined)
    assert.equal(enqueued.flat().length, input === mail || Array.isArray(input) ? 0 : 1)
  })
}

async function mailRefusals(t, { host, manager, producer }, method, ...args) {
  const calls = await rejectedCalls(t, host, mail.pluginId, 'manager', manager, method, ...args)
  const wrong = await producer(OTHER)
  calls.wrong = () => wrong[method](...args)
  return Object.entries(calls)
}

const integrity = 'ING integrity among trusted plugins: '

test(integrity + 'resume after an owner Stop requires the mail context', async (t) => {
  const w = await world(t, stop)
  const { producer, manager, enqueued, journal } = w
  const method = 'resumeMailWakeAfterOwnerStop'
  const before = await readFile(journal, 'utf8')
  assert.equal(manager.mailWakeStopped(), true)
  for (const [label, call] of await mailRefusals(t, w, method)) {
    await assert.rejects(call, { code: INVALID }, label)
    assert.equal(manager.mailWakeStopped(), true, label)
  }
  assert.equal(await readFile(journal, 'utf8'), before)
  await (await producer(mail.pluginId))[method]()
  assert.equal(manager.mailWakeStopped(), false)
  const last = (await readFile(journal, 'utf8')).trimEnd().split('\n').at(-1)
  assert.deepEqual(JSON.parse(last), { ...stop, locked: false })
  assert.deepEqual(enqueued, [])
})

const allow = () => true
const deny = () => false

for (const [method, args] of [['registerMailWakePolicy', [allow]], ['refreshMailWakePolicy', []]]) {
  test(integrity + method, async (t) => {
    const w = await world(t)
    const count = () => w.recheck.mock.callCount()
    const before = count()
    for (const [label, call] of await mailRefusals(t, w, method, ...args)) assert.throws(call, { code: INVALID }, label)
    assert.equal(count(), before, 'refusals cannot trigger the driver')
    const owner = await w.producer(mail.pluginId)
    owner[method](...args)
    assert.ok(count() > before, 'the authenticated policy change reaches the driver')
  })
}

test(integrity + 'mail policy is exclusive and withdrawn on unload', async (t) => {
  const { host, producer, enqueued } = await world(t)
  const owner = await host.load(mail.pluginId)
  const other = await producer(OTHER)
  const next = await producer(mail.pluginId)
  const release = owner.instance.manager.registerMailWakePolicy(allow)
  assert.throws(() => other.registerMailWakePolicy(deny), { code: INVALID })
  assert.throws(() => next.registerMailWakePolicy(deny))
  assert.deepEqual(await next.notify(mail), { status: 'queued' })
  await owner.unload()
  const fresh = { ...mail, dedupeKey: mail.dedupeKey + '-next' }
  assert.deepEqual(await next.notify(fresh), { status: 'held' })
  assert.equal(enqueued.flat().length, 1)
  const dispose = next.registerMailWakePolicy(allow)
  release() // a stale disposer cannot withdraw a replacement
  assert.deepEqual(await next.notify(fresh), { status: 'queued' })
  dispose()
  assert.equal(enqueued.flat().length, 2)
})

test(integrity + 'failed cleanup installation leaves no mail policy', async (t) => {
  const { host, producer } = await world(t)
  const owner = await host.load(mail.pluginId)
  Object.defineProperty(owner.ctx, 'effect', { configurable: true, value: () => undefined })
  assert.throws(() => owner.instance.manager.registerMailWakePolicy(allow), { code: INVALID })
  const next = await producer(mail.pluginId)
  assert.deepEqual(await next.notify(mail), { status: 'held' })
  next.registerMailWakePolicy(allow)()
})

test(integrity + 'onTurnEnd follows the live loader activation', async (t) => {
  const { manager, host, listeners } = await world(t)
  const listener = t.mock.fn()
  const calls = await rejectedCalls(t, host, OTHER, 'manager', manager, 'onTurnEnd', listener)
  for (const [label, call] of Object.entries(calls)) assert.throws(call, { code: INVALID }, label)
  const row = await host.load(OTHER)
  const subscribe = () => row.instance.manager.onTurnEnd(listener)
  Object.defineProperty(row.ctx, 'effect', { configurable: true, value: () => undefined })
  assert.throws(subscribe, { code: INVALID })
  delete row.ctx.effect
  assert.equal(listeners.size, 0)
  const dispose = subscribe()
  assert.equal(listeners.size, 1)
  dispose()
  assert.equal(listeners.size, 0)
  subscribe()
  const [saved] = listeners
  const fact = { sessionId: 'manager' }
  saved(fact)
  await row.unload()
  assert.equal(listeners.size, 0)
  saved(fact)
  assert.deepEqual(listener.mock.calls.map(({ arguments: args }) => args), [[fact]])
})

test('ING Cordis attributes a shared receiver to its context, not to the code using it', async (t) => {
  const { host, enqueued } = await world(t)
  const owner = await host.load(heartbeat.source)
  const other = await host.load(OTHER)
  const submit = other.instance.manager.enqueueWake
  await refused(submit.call(other.instance.manager, heartbeat))
  const borrowed = owner.instance.manager
  await submit.call(borrowed, heartbeat)
  await owner.unload()
  await refused(submit.call(borrowed, heartbeat))
  assert.equal(enqueued.length, 1)
})

test('ING registerSetup refuses invalid owners, mismatched names, invalid callbacks and failed cleanup before publication', async (t) => {
  const { manager, service, host } = await world(t)
  const setup = t.mock.fn()
  const calls = await rejectedCalls(t, host, OTHER, 'manager', manager, 'registerSetup', OTHER, setup)
  for (const [label, call] of Object.entries(calls)) assert.throws(call, { code: INVALID }, label)
  const { ctx, instance } = await host.load(OTHER)
  assert.throws(() => instance.manager.registerSetup(heartbeat.source, setup), { code: INVALID })
  assert.throws(() => instance.manager.registerSetup(OTHER, null))
  Object.defineProperty(ctx, 'effect', { configurable: true, value: () => undefined })
  assert.throws(() => instance.manager.registerSetup(OTHER, setup), { code: INVALID })
  await service.setup(host.ctx, {})
  assert.equal(setup.mock.callCount(), 0)
})

test('ING registerSetup unload removes current effects and future mounts, even while setup is awaiting', async (t) => {
  const { service, host } = await world(t)
  const row = await host.load(OTHER)
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  const cleanup = t.mock.fn(), late = t.mock.fn(), listener = t.mock.fn()
  const setup = t.mock.fn(async (scope) => {
    scope.on(OTHER, listener)
    scope.effect(() => cleanup)
    started.resolve()
    await finish.promise
    return late
  })
  row.instance.manager.registerSetup(OTHER, setup)
  const mounting = service.setup(host.ctx, {})
  await started.promise
  try {
    host.ctx.emit(OTHER)
    assert.equal(listener.mock.callCount(), 1)
    await row.unload()
    host.ctx.emit(OTHER)
    assert.equal(listener.mock.callCount(), 1, 'listener withdrawn before callback settles')
    assert.equal(cleanup.mock.callCount(), 1)
    assert.equal(late.mock.callCount(), 0)
  } finally { finish.resolve() }
  await mounting
  host.ctx.emit(OTHER)
  assert.equal(listener.mock.callCount(), 1)
  await service.setup(host.ctx, {})
  assert.equal(setup.mock.callCount(), 1)
  assert.equal(cleanup.mock.callCount(), 1)
  assert.equal(late.mock.callCount(), 1)
})

test('ING registerSetup contains callback failure and lets a live caller withdraw a late mount', async (t) => {
  const { service, host, producer } = await world(t)
  const manager = await producer(OTHER)
  const cleanup = t.mock.fn()
  const off = manager.registerSetup(OTHER, (scope) => {
    scope.effect(() => cleanup)
    throw new Error(OTHER)
  })
  await service.setup(host.ctx, {})
  assert.equal(cleanup.mock.callCount(), 1)
  off()
  const mounted = Promise.withResolvers(), removed = Promise.withResolvers()
  const release = manager.registerSetup(OTHER, (scope) => {
    scope.effect(() => () => { cleanup(); removed.resolve() })
    mounted.resolve()
  })
  await mounted.promise
  release()
  await removed.promise
  await service.setup(host.ctx, {})
  assert.equal(cleanup.mock.callCount(), 2)
})

test('ING ensureSession accepts any live plugin, refuses invalid receivers before activation', async (t) => {
  const { host, service, producer, manager } = await world(t)
  const activateAttached = t.mock.fn(async () => ({ id: OTHER }))
  service.bind({ activateAttached })
  const calls = await rejectedCalls(t, host, OTHER, 'manager', manager, 'ensureSession')
  for (const [label, call] of Object.entries(calls)) await assert.rejects(call(), { code: INVALID }, label)
  assert.equal(activateAttached.mock.callCount(), 0)
  for (const id of [OTHER, notice.pluginId]) assert.equal(await (await producer(id)).ensureSession(), OTHER)
  assert.equal(activateAttached.mock.callCount(), 2)
})

for (const ready of [false, true]) test('ING ensureSession drops an unloaded waiter: ready=' + ready, async (t) => {
  const { host, service } = await world(t, undefined, ready)
  const row = await host.load(OTHER)
  const started = Promise.withResolvers(), attached = Promise.withResolvers()
  const activateAttached = t.mock.fn(() => { started.resolve(); return attached.promise })
  service.bind({ activateAttached })
  const rejected = refused(row.instance.manager.ensureSession())
  if (ready) await started.promise
  await row.unload()
  await rejected
  service.markReady()
  attached.resolve({ id: OTHER })
  assert.equal(activateAttached.mock.callCount(), Number(ready))
})

test('ING arrays cannot suppress validation with map or an empty iterator', async (t) => {
  const { manager, producer, enqueued } = await world(t)
  const hidden = Object.assign([{ ...heartbeat, source: OTHER }], { map: () => [], *[Symbol.iterator]() {} })
  await refused(manager.enqueueWake(hidden))
  const caller = await producer(heartbeat.source)
  await refused(caller.enqueueWake(hidden))
  await refused(caller.enqueueWake(Array(1)))
  assert.deepEqual(enqueued, [])
})

test('ING a matching dedupe key cannot submit another producer’s pending journal row', async (t) => {
  const { producer, queue, enqueued } = await world(t)
  const owner = await producer(notice.pluginId)
  const other = await producer(OTHER)
  const failure = new Error('queue write interrupted after journaling')
  t.mock.method(queue, 'enqueue', async () => { throw failure }, { times: 1 })
  await assert.rejects(owner.notify(notice), failure)
  await refused(other.notify({ ...notice, pluginId: OTHER }))
  assert.deepEqual(enqueued, [])
  assert.deepEqual(await owner.notify(notice), { status: 'queued' })
  assert.deepEqual(enqueued.map(({ source, key }) => [source, key]), [[notice.pluginId, notice.dedupeKey]])
})
