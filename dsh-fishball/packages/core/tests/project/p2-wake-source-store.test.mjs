/**
 * P2 wake-source, store and queue addressing tests, written from the requirements only.
 * Covers the project-message origin rule, project targets, delivery-stamp validation on enqueue
 * and on opening corrupt stored state, and projectMessageIdOf determinism/refusals.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WAKE_ORIGIN, WAKE_ORIGIN_RULE, decodeWakeSource, wakeClassOf, wakeSource } from 'fishball-shared/wake-source'
import { storeModule, queueModule, openWakeStore, createWakeQueue, openWorld, MAIN_TARGET, WAKE_STORE, taskTarget } from './p2-wake-world.mjs'

const projectTarget = storeModule.projectTarget
const projectMessageIdOf = storeModule.projectMessageIdOf ?? queueModule.projectMessageIdOf
const { emptyQueueState } = storeModule
const invalid = (error) => error?.name === WAKE_STORE.errorName && error.code === 'wake-invalid'

function fakeCtx(disk) {
  return { storage: { domain: { open: async () => ({ global: {
    get: () => structuredClone(disk.value),
    async set(next) { disk.value = structuredClone(next) },
  }, close() {} }) } } }
}
function fakeStorage() {
  const disk = { value: emptyQueueState() }
  return { disk, ctx: fakeCtx(disk) }
}
async function openQueue(t, ctx) {
  const store = await openWakeStore(ctx, { defineDomain: (spec) => spec })
  const queue = createWakeQueue({ store, now: () => 1_000_000, delaySeconds: () => 0 })
  t.after(() => queue.close())
  return { store, queue }
}
const record = (target, key, overrides = {}) => ({
  origin: WAKE_ORIGIN.plugin, source: 'fbtest-p2', key, wake: true, summary: 'summary ' + key, payloadRef: { key }, target, ...overrides,
})

test('P2-shared: project-message origin and rule are wake immediate, work never, rendered, not extension; composite decode unchanged', () => {
  assert.equal(WAKE_ORIGIN.projectMessage, 'project-message')
  const rule = WAKE_ORIGIN_RULE[WAKE_ORIGIN.projectMessage]
  assert.ok(rule, 'WAKE_ORIGIN_RULE has project-message')
  assert.equal(wakeClassOf(WAKE_ORIGIN.projectMessage, true), 'immediate')
  assert.equal(rule.classes.wake, 'immediate')
  assert.equal(rule.classes.context, undefined)
  assert.equal(rule.work, 'never')
  assert.equal(rule.rendered, true)
  assert.equal(rule.extension, false)
  const item = { seq: 1, origin: WAKE_ORIGIN.projectMessage, class: 'immediate', legacy: false, source: 'fishball-core', key: 'caller-1', ref: { projectId: 'proj-A' }, blocks: [0, 1] }
  const source = JSON.parse(JSON.stringify(wakeSource([item])))
  assert.deepEqual(decodeWakeSource({ role: 'user', source }), [item])
})

test('P2-store EP/BVA: projectTarget accepts non-blank ids and returns a frozen project target; malformed ids are wake-invalid', () => {
  assert.equal(typeof projectTarget, 'function')
  for (const sessionId of ['s', 'session-fishball-project-A', ' padded ', 'x'.repeat(512)]) {
    const target = projectTarget(sessionId)
    assert.deepEqual(target, { kind: 'project', sessionId })
    assert.ok(Object.isFrozen(target))
    assert.notEqual(target, MAIN_TARGET)
  }
  const malformed = [undefined, null, '', ' ', '\t\n', 0, 1, true, false, {}, [], [ 's' ], { sessionId: 's' }, Symbol('s'), () => 's']
  for (const value of malformed) {
    assert.throws(() => projectTarget(value), invalid, 'projectTarget(' + String(typeof value === 'symbol' ? 'symbol' : JSON.stringify(value)) + ')')
  }
})

test('P2-store wakeTarget: project target object with extra keys or malformed fields is wake-invalid; valid project target addresses its own lane', async (t) => {
  const { ctx } = fakeStorage()
  const { queue, store } = await openQueue(t, ctx)
  const valid = { kind: 'project', sessionId: 'session-p' }
  const port = queue.forTarget(valid)
  await queue.enqueue([record(valid, 'k1')])
  assert.deepEqual(port.pending().map(({ key }) => key), ['k1'])
  for (const target of [
    { kind: 'project' }, { kind: 'project', sessionId: '' }, { kind: 'project', sessionId: '   ' },
    { kind: 'project', sessionId: 7 }, { kind: 'project', sessionId: null }, { kind: 'project', sessionId: 's', extra: true },
  ]) {
    assert.throws(() => queue.forTarget(target), invalid, 'forTarget ' + JSON.stringify(target))
    await assert.rejects(queue.enqueue([record(target, 'bad')]), invalid, 'enqueue ' + JSON.stringify(target))
  }
  assert.deepEqual(store.read().pending.map(({ key }) => key), ['k1'])
})

test('P2-store DT delivery stamps: project and main deliveries validate their exact shape; task delivery stays opaque', async (t) => {
  const { ctx, disk } = fakeStorage()
  const { queue, store } = await openQueue(t, ctx)
  const project = projectTarget('session-p')
  await queue.enqueue([
    record(project, 'p-null', { delivery: { projectId: 'proj-A', taskId: null } }),
    record(project, 'p-task', { delivery: { projectId: 'proj-A', taskId: 'task-1' } }),
    record(MAIN_TARGET, 'm-unstamped'),
    record(MAIN_TARGET, 'm-null', { delivery: { projectId: 'p_default', taskId: null } }),
    record(MAIN_TARGET, 'm-task', { delivery: { projectId: 'p_default', taskId: 'task-2' } }),
    record(taskTarget('session-t'), 't-opaque', { delivery: { taskId: 'task-3', generation: 7, extra: 'opaque' } }),
  ])
  const pending = store.read().pending
  const byKey = new Map(pending.map((r) => [r.key, r]))
  assert.deepEqual({ ...byKey.get('p-null').delivery }, { projectId: 'proj-A', taskId: null })
  assert.deepEqual({ ...byKey.get('p-task').delivery }, { projectId: 'proj-A', taskId: 'task-1' })
  assert.equal(byKey.get('m-unstamped').delivery, undefined)
  assert.deepEqual({ ...byKey.get('m-null').delivery }, { projectId: 'p_default', taskId: null })
  assert.deepEqual({ ...byKey.get('m-task').delivery }, { projectId: 'p_default', taskId: 'task-2' })
  assert.deepEqual({ ...byKey.get('t-opaque').delivery }, { taskId: 'task-3', generation: 7, extra: 'opaque' })
  for (const key of ['p-null', 'p-task', 'm-null', 'm-task', 't-opaque']) {
    assert.ok(disk.value.pending.some((r) => r.key === key), key + ' durable')
  }

  const projectInvalid = [
    null, [], 'project', 7, {}, { projectId: '', taskId: null }, { projectId: '   ', taskId: null },
    { projectId: 42, taskId: null }, { projectId: null, taskId: null }, { projectId: 'proj-A' },
    { projectId: 'proj-A', taskId: '' }, { projectId: 'proj-A', taskId: '   ' }, { projectId: 'proj-A', taskId: undefined },
    { projectId: 'proj-A', taskId: 7 }, { projectId: 'proj-A', taskId: false }, { projectId: 'proj-A', taskId: ['task-1'] },
    { projectId: 'proj-A', taskId: null, extra: 1 },
  ]
  for (const delivery of projectInvalid) {
    const key = 'bad-project-' + crypto.randomUUID()
    await assert.rejects(queue.enqueue([record(project, key, { delivery })]), invalid, 'project delivery ' + JSON.stringify(delivery))
    assert.ok(!store.read().pending.some((r) => r.key === key), 'nothing recorded for ' + JSON.stringify(delivery))
  }
  const mainInvalid = [
    null, [], 'main', 7, { projectId: 'proj-A', taskId: null }, { projectId: 'p_default', taskId: '' },
    { projectId: 'p_default', taskId: '   ' }, { projectId: 'p_default', taskId: 5 }, { projectId: 'p_default' },
    { projectId: 'p_default', taskId: null, extra: true }, { projectId: '', taskId: null },
  ]
  for (const delivery of mainInvalid) {
    const key = 'bad-main-' + crypto.randomUUID()
    await assert.rejects(queue.enqueue([record(MAIN_TARGET, key, { delivery })]), invalid, 'main delivery ' + JSON.stringify(delivery))
    assert.ok(!store.read().pending.some((r) => r.key === key), 'nothing recorded for main delivery ' + JSON.stringify(delivery))
  }
  // All-or-none: a valid prefix and an invalid delivery record no prefix.
  const keys = ['batch-ok', 'batch-bad']
  await assert.rejects(queue.enqueue([record(project, keys[0], { delivery: { projectId: 'proj-A', taskId: null } }), record(project, keys[1], { delivery: { projectId: '', taskId: null } })]), invalid)
  for (const key of keys) assert.ok(!store.read().pending.some((r) => r.key === key), 'no prefix ' + key)
})

test('P2-store corrupt stored state: real queue.enqueue refuses invalid project/main deliveries and store.commit refuses corrupting pending state with wake-unavailable', async (t) => {
  const w = await openWorld(t)
  const project = projectTarget('session-p')
  await w.queue.enqueue([
    record(project, 'p', { delivery: { projectId: 'proj-A', taskId: null } }),
    record(MAIN_TARGET, 'm', { delivery: { projectId: 'p_default', taskId: null } }),
  ])
  // Real queue.enqueue refuses invalid delivery stamps before committing anything.
  for (const [label, target, delivery] of [
    ['project blank taskId', project, { projectId: 'proj-A', taskId: '' }],
    ['project missing taskId', project, { projectId: 'proj-A' }],
    ['project null delivery', project, null],
    ['main wrong projectId', MAIN_TARGET, { projectId: 'proj-A', taskId: null }],
    ['main blank taskId', MAIN_TARGET, { projectId: 'p_default', taskId: '   ' }],
  ]) {
    const key = 'bad-real-' + crypto.randomUUID()
    await assert.rejects(w.queue.enqueue([record(target, key, { delivery })]), invalid, label + ': queue.enqueue wake-invalid')
    assert.ok(!w.store.read().pending.some((r) => r.key === key), label + ': nothing recorded')
  }
  const original = structuredClone(w.store.read())
  assert.equal(original.pending.length, 2)
  const corruptions = [
    ['project blank taskId', (state) => { state.pending[0].delivery = { projectId: 'proj-A', taskId: '' } }],
    ['project missing taskId', (state) => { state.pending[0].delivery = { projectId: 'proj-A' } }],
    ['project null delivery', (state) => { state.pending[0].delivery = null }],
    ['main wrong projectId', (state) => { state.pending[1].delivery = { projectId: 'proj-A', taskId: null } }],
    ['main blank taskId', (state) => { state.pending[1].delivery = { projectId: 'p_default', taskId: '   ' } }],
  ]
  for (const [label, corruption] of corruptions) {
    let submitted = false
    await assert.rejects(async () => w.store.commit((current) => {
      const state = structuredClone(current)
      corruption(state)
      submitted = true
      return { state, value: null }
    }), (error) => {
      assert.equal(error?.name, WAKE_STORE.errorName, label + ': WakeRefusal')
      assert.equal(error?.code, 'wake-unavailable', label + ': wake-unavailable on commit validation')
      return true
    }, label + ': corrupt state refused')
    assert.equal(submitted, true, label + ': corruption submitted')
    assert.deepEqual(w.store.read(), original, label + ': refused commit changed nothing')
  }
})

test('P2-store/queue projectMessageIdOf: deterministic target-prefixed id with a 24-hex caller digest; blank callers are wake-invalid', () => {
  assert.equal(typeof projectMessageIdOf, 'function')
  if (storeModule.projectMessageIdOf && queueModule.projectMessageIdOf) {
    assert.equal(storeModule.projectMessageIdOf(projectTarget('session-p'), 'caller-1'), queueModule.projectMessageIdOf(projectTarget('session-p'), 'caller-1'))
  }
  const target = projectTarget('session-fishball-project-A')
  const other = projectTarget('session-fishball-project-B')
  const first = projectMessageIdOf(target, 'caller-message-1')
  assert.equal(typeof first, 'string')
  assert.match(first, /[0-9a-f]{24}$/)
  assert.equal(first, projectMessageIdOf(target, 'caller-message-1'), 'deterministic')
  const second = projectMessageIdOf(target, 'caller-message-2')
  assert.notEqual(first, second, 'caller id is part of the digest')
  assert.equal(first.slice(0, -24), second.slice(0, -24), 'same target prefix')
  assert.equal(first.slice(-24).length, 24)
  const otherId = projectMessageIdOf(other, 'caller-message-1')
  assert.notEqual(first, otherId, 'target changes the id')
  const matchesTarget = storeModule.matchesTarget ?? queueModule.matchesTarget
  assert.equal(typeof matchesTarget, 'function')
  assert.equal(matchesTarget(target, first), true, 'the id satisfies matchesTarget for its target')
  assert.equal(matchesTarget(other, first), false, 'not matched by another target')
  assert.equal(matchesTarget(target, otherId), false, 'another target\'s id is not matched')
  for (const bad of [undefined, null, '', '   ', '\t\n', 0, 42, true, false, {}, [], ['c']]) {
    assert.throws(() => projectMessageIdOf(target, bad), invalid, 'caller ' + JSON.stringify(bad))
  }
})