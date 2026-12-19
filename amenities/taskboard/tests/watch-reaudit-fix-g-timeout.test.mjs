// Re-audit fix G: hung Host schedule.catalog/view calls time out boundedly, the serial queue keeps working,
// and an aborted finish short-circuits instead of hanging on readCatalog.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeWatch, clone, coordinatorHarness, failed, foundResult, legacyTaskHarness, makeWatchInput, ok, withDeadline,
} from './watch-reaudit-fix-helpers.mjs'

const DEADLINE_MS = 2000
const never = () => new Promise(() => {})

async function hangCatalog(t) {
  const h = await coordinatorHarness(t)
  const original = h.schedule.catalog.bind(h.schedule)
  h.schedule.catalog = never
  return { h, restore: () => { h.schedule.catalog = original } }
}

test('G1 hung schedule.catalog: reconcile returns watch-schedule-failed within bound; queue continues after catalog restored', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const originalCatalog = h.schedule.catalog.bind(h.schedule)
  h.schedule.catalog = never
  const restore = () => { h.schedule.catalog = originalCatalog }
  const beforeTask = clone(h.task(a.taskId))
  h.clearCalls()
  const rc = await withDeadline(h.coordinator.reconcile(), DEADLINE_MS, 'reconcile with hung catalog')
  failed(rc, 'reconcile with hung catalog')
  assert.equal(rc.code, 'watch-schedule-failed')
  assert.equal(h.callsOf('create').length, 0, 'hung catalog never creates a Host schedule')
  assert.deepEqual(h.task(a.taskId), beforeTask, 'board untouched by timed-out reconcile')

  restore()
  const after = await withDeadline(h.coordinator.reconcile(), DEADLINE_MS, 'subsequent reconcile after catalog restored')
  ok(after, 'serial queue continues after timed-out catalog call')
})

test('G2 hung schedule.catalog: convert refuses watch-schedule-failed within bound and leaves legacy task unchanged', async (t) => {
  const { h, taskId } = await legacyTaskHarness(t)
  const original = h.schedule.catalog.bind(h.schedule)
  const beforeTask = clone(h.task(taskId))
  h.schedule.catalog = never
  h.clearCalls()
  const out = await withDeadline(
    h.convert({ id: taskId, title: 'Hung catalog convert', watch: makeWatchInput() }),
    DEADLINE_MS, 'convert with hung catalog',
  )
  failed(out, 'convert with hung catalog')
  assert.equal(out.code, 'watch-schedule-failed')
  assert.equal(h.callsOf('create').length, 0, 'no Host schedule created while catalog hangs')
  assert.deepEqual(h.task(taskId), beforeTask, 'legacy task unchanged after refused convert')
  assert.equal(h.doc().watchConversions?.[beforeTask.watch?.id], undefined)
  h.schedule.catalog = original
  const queueAlive = await withDeadline(h.coordinator.reconcile(), DEADLINE_MS, 'reconcile after hung convert')
  ok(queueAlive, 'serial queue continues after timed-out convert')
})

test('G3 hung schedule.catalog: finish needing marker binding refuses watch-schedule-failed within bound and commits no run', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => (task.id === a.taskId
      ? { ...task, watch: { ...task.watch, hostSchedule: undefined, lifecycle: { state: 'starting', reason: 'created', changedAt: 1 } } }
      : task)),
  }))
  h.schedule.catalog = never
  const request = a.request(foundResult({ excerpt: 'Hung catalog finish' }))
  const result = await withDeadline(h.coordinator.finish(request), DEADLINE_MS, 'finish with hung catalog')
  failed(result, 'finish with hung catalog')
  assert.equal(result.code, 'watch-schedule-failed')
  assert.equal(h.watch(a.taskId).runs.length, 0, 'no run committed by timed-out finish')
  assert.equal(h.delivered.length, 0, 'no report delivered by timed-out finish')
})

test('G4 hung schedule.catalog: inspect by unbound scheduleId refuses watch-schedule-failed within bound', async (t) => {
  const { h } = await hangCatalog(t)
  const result = await withDeadline(
    h.coordinator.inspect({ scheduleId: 'schedule-unbound-hung' }),
    DEADLINE_MS, 'inspect with hung catalog',
  )
  failed(result, 'inspect with hung catalog')
  assert.equal(result.code, 'watch-schedule-failed')
})

async function hangView(h) {
  const original = h.schedule.view.bind(h.schedule)
  h.schedule.view = never
  return () => { h.schedule.view = original }
}

test('G5 hung schedule.view: pause returns bounded failure and queue continues; resume returns bounded failure and leaves Host paused', async (t) => {
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h)
    const restore = await hangView(h)
    const out = await withDeadline(h.pause(a.taskId), DEADLINE_MS, 'pause with hung view')
    failed(out, 'pause with hung view')
    assert.equal(typeof out.code, 'string')
    assert.ok(out.code.length > 0)
    assert.equal(h.records.get(a.scheduleId).status, 'active', 'pause did not write Host while view hung')
    assert.equal(h.watch(a.taskId).lifecycle.state, 'active', 'pause did not commit paused lifecycle')
    restore()
    const retry = await withDeadline(h.pause(a.taskId), DEADLINE_MS, 'pause after view restored')
    ok(retry, 'serial queue continues after timed-out pause')
    assert.equal(h.records.get(a.scheduleId).status, 'paused')
  }
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h)
    const paused = await h.pause(a.taskId)
    ok(paused, 'precondition pause')
    assert.equal(h.records.get(a.scheduleId).status, 'paused')
    const restore = await hangView(h)
    const out = await withDeadline(h.resume(a.taskId), DEADLINE_MS, 'resume with hung view')
    failed(out, 'resume with hung view')
    assert.equal(typeof out.code, 'string')
    assert.ok(out.code.length > 0)
    assert.equal(h.records.get(a.scheduleId).status, 'paused', 'resume did not activate Host while view hung')
    assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'paused', reason: 'owner', changedAt: h.now() })
    restore()
  }
})

test('G6 hung schedule.view: inspect returns bounded unavailable/failure result without hanging', async (t) => {
  const base = await coordinatorHarness(t)
  const a = await activeWatch(base)
  // Fresh coordinator over the same board document has no cached Host snapshot, so a hung view leaves no live schedule info.
  const h = await coordinatorHarness(t, { doc: clone(base.doc()) })
  const restore = await hangView(h)
  const result = await withDeadline(h.coordinator.inspect({ taskId: a.taskId }), DEADLINE_MS, 'inspect with hung view')
  if (result.ok === false) {
    assert.equal(typeof result.code, 'string')
    assert.ok(result.code.length > 0)
  } else {
    assert.equal(result.ok, true, 'inspect result: ' + JSON.stringify(result))
    assert.ok(result.detail, 'detail present')
    assert.equal(result.detail.cadence?.nextCheckAt ?? null, null, 'unavailable Host view yields no nextCheckAt')
  }
  restore()
})

test('G7 hung schedule.view: reconcile returns bounded result (refusal or safe no-op) without hanging, then recovers', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h)
  const restore = await hangView(h)
  const result = await withDeadline(h.coordinator.reconcile(), DEADLINE_MS, 'reconcile with hung view')
  if (result.ok === false) {
    assert.equal(typeof result.code, 'string')
    assert.ok(result.code.length > 0)
  } else {
    assert.equal(result.ok, true, 'reconcile result: ' + JSON.stringify(result))
    assert.equal(typeof result.checked, 'number')
  }
  assert.equal(h.records.get(a.scheduleId).status, 'active', 'timed-out view does not corrupt Host record')
  assert.equal(h.watch(a.taskId).lifecycle.state, 'active', 'timed-out view does not corrupt board lifecycle')
  restore()
  const recovered = await withDeadline(h.coordinator.reconcile(), DEADLINE_MS, 'reconcile after view restored')
  ok(recovered, 'serial queue continues after timed-out reconcile view')
})

test('G8 abort via request.signal on finish/readCatalog short-circuits with refusal', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => (task.id === a.taskId
      ? { ...task, watch: { ...task.watch, hostSchedule: undefined, lifecycle: { state: 'starting', reason: 'created', changedAt: 1 } } }
      : task)),
  }))
  h.schedule.catalog = never
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('owner cancelled')), 30)
  try {
    const request = { ...a.request(foundResult()), signal: controller.signal }
    const result = await withDeadline(h.coordinator.finish(request), DEADLINE_MS, 'aborted finish with hung catalog')
    failed(result, 'aborted finish')
    assert.ok(['receipt-pending', 'watch-schedule-failed'].includes(result.code), 'abort refusal code: ' + JSON.stringify(result))
    if (result.code === 'receipt-pending') assert.equal(result.retryable, true)
    assert.equal(h.watch(a.taskId).runs.length, 0, 'aborted finish commits no run')
    assert.equal(h.delivered.length, 0, 'aborted finish delivers nothing')
  } finally {
    clearTimeout(timer)
  }
})
