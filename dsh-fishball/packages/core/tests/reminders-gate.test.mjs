/**
 * The reminders producer's gated startup (card O cutover, defect O-02), registration-free over a fake Cordis context
 * and a temporary profile home. Requirements (the card's text):
 * - createReminders(ctx, {deferStart: true}) suppresses ALL dispatch until reminders.start(migration); deferStart
 *   defaults to false, which keeps today's behavior;
 * - start is one-shot and idempotent; it first awaits migration.importSource for the pre-existing pending occurrences
 *   in a stable order (also when there are none), then enables the ordinary loop;
 * - an importSource rejection rejects start and leaves the loop off;
 * - pre-existing cutoff: an occurrence pending in the store at start is imported; a task due at load or created
 *   between load and start goes the ordinary path; never both;
 * - wakeSource.ownsOccurrence(sessionId, id) answers whether the producer holds that occurrence pending.
 *
 * Techniques: ST (deferred → started; rejected → retried), DT (deferStart × start call), EP (owned / other session /
 * unknown id / settled-free task / closed), BVA (no pending occurrence: the empty import).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { sleep } from 'fishball-test-helpers/wait'
import { INPROC, coreModule } from './manager/inproc.mjs'

const GATE = Object.freeze({
  source: 'schedule-occurrences',
  sessionA: 'fbtest-gate-session-a',
  sessionB: 'fbtest-gate-session-b',
  quietMs: 300,
  pollMs: 10,
  settleMs: 5000,
  hourMs: 3_600_000,
  minuteMs: 60_000,
})

const load = () => coreModule(INPROC.modules.reminders)

/** A reminder task as the store holds it; `pending` adds a queued occurrence. */
function task(id, { sessionId = GATE.sessionA, dueInMs = -GATE.minuteMs, pending } = {}) {
  const stamp = new Date(Date.now() - GATE.hourMs).toISOString()
  const scheduledAt = new Date(Date.now() + dueInMs).toISOString()
  const record = { id, kind: 'after', title: 'fbtest-gate-' + id, prompt: 'FBTEST-GATE-' + id, scheduledAt, afterSeconds: 60 }
  return { sessionId, record, status: 'active', createdAt: stamp, updatedAt: stamp, ...(pending ? { pending: { messageId: pending.id, occurrenceAt: pending.at ?? scheduledAt } } : {}) }
}

/** A profile home with `tasks` stored (none: no store file) and an enqueueWake port that records every event. */
function world(t, tasks) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fbtest-reminders-gate-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  if (tasks !== undefined) {
    fs.mkdirSync(path.join(home, INPROC.store.dir), { recursive: true })
    fs.writeFileSync(path.join(home, INPROC.store.dir, INPROC.store.file), JSON.stringify({ version: 1, tasks }) + '\n')
  }
  const ctx = { get: (name) => (name === 'profileContext' ? { home } : undefined), on() {} }
  const enqueued = []
  const enqueueWake = async (event) => { enqueued.push(event) }
  const storeText = () => fs.readFileSync(path.join(home, INPROC.store.dir, INPROC.store.file), 'utf8')
  return { ctx, enqueued, enqueueWake, storeText }
}

async function open(t, w, options = {}) {
  const { createReminders } = await load()
  const reminders = createReminders(w.ctx, { enqueueWake: w.enqueueWake, ...options })
  t.after(() => reminders.close())
  await reminders.wakeSource.ready
  return reminders
}

/** A migration coordinator double with importSource's contract: a recorded source is never collected again; cleanup runs every time. */
function migration({ fail = 0 } = {}) {
  const calls = []
  const recorded = new Map()
  let failures = fail
  return {
    calls,
    async importSource({ name, collect, cleanup }) {
      calls.push(name)
      let entry = recorded.get(name)
      if (entry === undefined) {
        const { events } = await collect()
        if (failures > 0) {
          failures -= 1
          throw Object.assign(new Error('fbtest import failed'), { code: 'fbtest-import-failed' })
        }
        entry = { mapping: events.map(({ legacyId, event }) => ({ legacyId, source: event.source, key: event.key })), events }
        recorded.set(name, entry)
      }
      await cleanup(entry)
      return entry
    },
    imported: (name = GATE.source) => recorded.get(name)?.events ?? [],
  }
}

async function eventually(predicate) {
  const deadline = Date.now() + GATE.settleMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await sleep(GATE.pollMs)
  }
  return predicate()
}

const keysOf = (events) => events.map((event) => event.key)
const keyOf = (sessionId, occurrenceId) => sessionId + ':' + occurrenceId

test('GATE-DT-01 default (deferStart omitted): a pending occurrence is enqueued with no start(); start() then rejects and imports nothing', async (t) => {
  const w = world(t, [task('a', { pending: { id: 'fbr_a' } })])
  const reminders = await open(t, w)
  assert.ok(await eventually(() => w.enqueued.length === 1), 'the default producer did not dispatch on its own')
  assert.deepEqual(keysOf(w.enqueued), [keyOf(GATE.sessionA, 'fbr_a')])
  const m = migration()
  await assert.rejects(reminders.start(m))
  assert.deepEqual(m.calls, [], 'start() of a non-deferred producer reached the coordinator')
})

test('GATE-DT-02 deferStart must be a boolean', async (t) => {
  const { createReminders } = await load()
  const w = world(t)
  assert.throws(() => createReminders(w.ctx, { deferStart: 'yes' }), TypeError)
})

test('GATE-ST-01 deferStart: nothing is dispatched before start() — no enqueue, no pending occurrence recorded for a due task', async (t) => {
  const w = world(t, [task('due'), task('p', { pending: { id: 'fbr_p' } })])
  await open(t, w, { deferStart: true })
  await sleep(GATE.quietMs)
  assert.deepEqual(w.enqueued, [], 'a deferred producer enqueued before start()')
  const stored = JSON.parse(w.storeText()).tasks.find((entry) => entry.record.id === 'due')
  assert.equal(stored.pending, undefined, 'a deferred producer marked a due task pending before start()')
})

test('GATE-ST-02 start(): pending occurrences go through importSource oldest first, then the ordinary loop handles only the rest (never both)', async (t) => {
  const now = Date.now()
  const late = new Date(now - GATE.minuteMs).toISOString()
  const early = new Date(now - GATE.hourMs).toISOString()
  // Store order is late-then-early, so the import order is the occurrence order, not the store's.
  const w = world(t, [task('late', { pending: { id: 'fbr_late', at: late } }), task('early', { pending: { id: 'fbr_early', at: early } }), task('due')])
  const reminders = await open(t, w, { deferStart: true })
  const m = migration()
  await reminders.start(m)
  assert.deepEqual(m.calls, [GATE.source], 'importSource calls')
  const imported = m.imported()
  assert.deepEqual(imported.map((e) => e.legacyId), ['fbr_early', 'fbr_late'], 'import order')
  assert.deepEqual(keysOf(imported.map((e) => e.event)), [keyOf(GATE.sessionA, 'fbr_early'), keyOf(GATE.sessionA, 'fbr_late')])
  assert.ok(await eventually(() => w.enqueued.length === 1), 'the ordinary loop did not handle the due task after start()')
  await sleep(GATE.quietMs)
  assert.equal(w.enqueued.length, 1, 'ordinary enqueues')
  const dueId = JSON.parse(w.storeText()).tasks.find((entry) => entry.record.id === 'due').pending?.messageId
  assert.ok(dueId, 'the due task was not marked pending by the ordinary loop')
  assert.deepEqual(keysOf(w.enqueued), [keyOf(GATE.sessionA, dueId)], 'an imported occurrence also took the ordinary path')
})

test('GATE-ST-03 a task created between load and start() is ordinary work, not imported', async (t) => {
  const w = world(t)
  const reminders = await open(t, w, { deferStart: true, resolveAgent: async () => ({}) })
  const tools = []
  reminders.registerTools({ register: (definition) => { tools.push(definition); return () => {} } })
  const create = tools.find((definition) => definition.name === 'schedule_create')
  const exec = { agent: { session: { id: GATE.sessionA } } }
  const created = await create.execute({ title: 'fbtest-gate-new', prompt: 'FBTEST-GATE-NEW', after_seconds: 1 }, exec)
  assert.equal(created?.code, undefined, 'harness: the create was refused')
  await sleep(GATE.quietMs * 4)
  assert.deepEqual(w.enqueued, [], 'a task created before start() was dispatched')
  const m = migration()
  await reminders.start(m)
  assert.deepEqual(m.imported(), [], 'a task created before start() was imported')
  assert.ok(await eventually(() => w.enqueued.length === 1), 'the created task was not delivered by the ordinary loop')
})

test('GATE-BVA-01 the empty case: with no store and no pending occurrence start() still awaits importSource once, with no events', async (t) => {
  const w = world(t)
  const reminders = await open(t, w, { deferStart: true })
  const m = migration()
  await reminders.start(m)
  assert.deepEqual(m.calls, [GATE.source])
  assert.deepEqual(m.imported(), [])
})

test('GATE-ST-04 one-shot and idempotent: concurrent and later start() calls answer the same start and import once', async (t) => {
  const w = world(t, [task('p', { pending: { id: 'fbr_p' } })])
  const reminders = await open(t, w, { deferStart: true })
  const m = migration()
  const first = reminders.start(m)
  const second = reminders.start(m)
  assert.equal(first, second, 'a concurrent start() is not the same start')
  await first
  await reminders.start(m)
  await reminders.start(migration())
  assert.deepEqual(m.calls, [GATE.source], 'importSource calls')
  await sleep(GATE.quietMs)
  assert.deepEqual(w.enqueued, [], 'the imported occurrence was enqueued again')
})

test('GATE-ST-05 importSource rejects → start() rejects and the loop stays off; a retried start() imports once and opens the loop', async (t) => {
  const w = world(t, [task('due'), task('p', { pending: { id: 'fbr_p' } })])
  const reminders = await open(t, w, { deferStart: true })
  const m = migration({ fail: 1 })
  await assert.rejects(reminders.start(m), { code: 'fbtest-import-failed' })
  await sleep(GATE.quietMs)
  assert.deepEqual(w.enqueued, [], 'the loop ran after a rejected start()')
  assert.equal(JSON.parse(w.storeText()).tasks.find((entry) => entry.record.id === 'due').pending, undefined, 'the loop marked a due task after a rejected start()')
  await reminders.start(m)
  assert.deepEqual(m.imported().map((e) => e.legacyId), ['fbr_p'], 'the retry imports the pending occurrence once')
  assert.ok(await eventually(() => w.enqueued.length === 1), 'the loop did not open after the retried start()')
  await sleep(GATE.quietMs)
  assert.equal(w.enqueued.some((event) => event.key === keyOf(GATE.sessionA, 'fbr_p')), false, 'the imported occurrence was enqueued ordinarily too')
})

test('GATE-ST-06 start() without a coordinator, or after close(), rejects without dispatch', async (t) => {
  const w = world(t, [task('p', { pending: { id: 'fbr_p' } })])
  const reminders = await open(t, w, { deferStart: true })
  await assert.rejects(reminders.start(undefined), TypeError)
  reminders.close()
  const m = migration()
  await assert.rejects(reminders.start(m))
  assert.deepEqual(m.calls, [])
  await sleep(GATE.quietMs)
  assert.deepEqual(w.enqueued, [])
})

test('GATE-EP-01 ownsOccurrence(sessionId, id): true only for the session\'s pending occurrence; false otherwise and after close()', async (t) => {
  const w = world(t, [task('p', { pending: { id: 'fbr_p' } }), task('free', { dueInMs: GATE.hourMs }), task('b', { sessionId: GATE.sessionB, pending: { id: 'fbr_b' } })])
  const reminders = await open(t, w, { deferStart: true })
  const { ownsOccurrence } = reminders.wakeSource
  assert.equal(ownsOccurrence(GATE.sessionA, 'fbr_p'), true, 'own pending occurrence')
  assert.equal(ownsOccurrence(GATE.sessionB, 'fbr_b'), true, 'the other session\'s own pending occurrence')
  assert.equal(ownsOccurrence(GATE.sessionB, 'fbr_p'), false, 'another session\'s occurrence')
  assert.equal(ownsOccurrence(GATE.sessionA, 'fbr_unknown'), false, 'an unknown id')
  assert.equal(ownsOccurrence(GATE.sessionA, 'free'), false, 'a task id with no pending occurrence')
  reminders.close()
  assert.equal(ownsOccurrence(GATE.sessionA, 'fbr_p'), false, 'after close()')
})
test('GATE-ST-07 the real import coordinator accepts the producer\'s occurrences and records them once under the reminders source', async (t) => {
  const dir = path.resolve(import.meta.dirname, '../src/wake-queue')
  const { emptyQueueState, openWakeStore } = await coreModule(path.join(dir, 'store.js'))
  const { createWakeQueue } = await coreModule(path.join(dir, 'queue.js'))
  const { createMigration } = await coreModule(path.join(dir, 'migration.js'))
  const disk = { value: emptyQueueState() }
  const global = { get: () => structuredClone(disk.value), async set(next) { disk.value = structuredClone(next) } }
  const store = await openWakeStore({ storage: { domain: { open: async () => ({ global, close() {} }) } } }, { defineDomain: (spec) => spec })
  const queue = createWakeQueue({ store, delaySeconds: () => GATE.quietMs / 1000, now: () => Date.now() })
  t.after(() => queue.close())
  const w = world(t, [task('p', { pending: { id: 'fbr_p' } })])
  const reminders = await open(t, w, { deferStart: true })
  await reminders.start(createMigration({ queue }))
  const entry = disk.value.migration?.sources?.[GATE.source]
  assert.ok(entry, 'no migration record for the reminders source')
  assert.deepEqual(entry.mapping.map(({ legacyId, key }) => [legacyId, key]), [['fbr_p', keyOf(GATE.sessionA, 'fbr_p')]])
  await sleep(GATE.quietMs)
  assert.deepEqual(w.enqueued, [], 'the imported occurrence was enqueued ordinarily too')
})
