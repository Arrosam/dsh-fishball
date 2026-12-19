// WATCH-FIX3 MINOR hung Host schedule edit/delete regression: bounded awaits via shared awaitCancellable
// instead of hanging forever on schedule.edit for update or delete.
// Expectations come from docs/design/watch-redesign/AUDIT-REAUDIT2.md (commit 046706e24), not the fix.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeWatch, clone, coordinatorHarness, failed, makeWatchInput, ok, withDeadline,
} from './watch-reaudit-fix-helpers.mjs'
import { markerLine } from './watch-reaudit-fix-helpers.mjs'

const HOST_TIMEOUT_MS = 80
const DEADLINE_MS = 2500
const never = () => new Promise(() => {})

test('FIX3-G hung schedule.edit update: bounded owner edit returns a refusal, leaves board unchanged, and serial queue continues', async (t) => {
  const h = await coordinatorHarness(t, { coordinatorOptions: { hostTimeoutMs: HOST_TIMEOUT_MS } })
  const a = await activeWatch(h)
  const beforeTask = clone(h.task(a.taskId))
  const originalEdit = h.schedule.edit.bind(h.schedule)
  let editAttempts = 0
  h.schedule.edit = (...args) => { editAttempts += 1; void args; return never() }
  const out = await withDeadline(
    h.update({ id: a.taskId, title: 'Hung Host edit title', note: 'Hung Host edit note' }),
    DEADLINE_MS, 'owner edit with hung schedule.edit',
  )
  failed(out, 'hung Host edit returns a bounded failure')
  assert.equal(typeof out.code, 'string', 'bounded edit refusal has a code: ' + JSON.stringify(out))
  assert.ok(out.code.length > 0, 'bounded edit refusal code non-empty')
  assert.equal(editAttempts, 1, 'Host edit was attempted once')
  assert.deepEqual(h.task(a.taskId), beforeTask, 'board unchanged after timed-out Host edit')
  h.schedule.edit = originalEdit
  const retry = await withDeadline(
    h.update({ id: a.taskId, title: 'Hung Host edit title', note: 'Hung Host edit note' }),
    DEADLINE_MS, 'owner edit after Host edit restored',
  )
  ok(retry, 'serial queue continues after timed-out Host edit')
  assert.equal(h.task(a.taskId).title, 'Hung Host edit title', 'retry commits after Host edit restored')
})

test('FIX3-G hung schedule.edit delete: bounded reconcile orphan-marker delete settles, keeps orphan until restored, then cleans up', async (t) => {
  const h = await coordinatorHarness(t, { coordinatorOptions: { hostTimeoutMs: HOST_TIMEOUT_MS } })
  const a = await activeWatch(h)
  const committed = clone(h.records.get(a.scheduleId))
  const orphanId = 'schedule-orphan-hung-delete'
  h.records.set(orphanId, {
    ...clone(committed),
    id: orphanId,
    updatedAt: 'u8',
    prompt: markerLine('w_hung-delete-orphan') + '\norphan marker body',
  })
  const originalEdit = h.schedule.edit.bind(h.schedule)
  const deleteAttempts = []
  h.schedule.edit = (request) => { deleteAttempts.push(clone(request)); return never() }
  h.clearCalls()
  const rc = await withDeadline(
    h.coordinator.reconcile(), DEADLINE_MS, 'reconcile with hung schedule.edit delete',
  )
  assert.ok(rc && typeof rc === 'object', 'reconcile settled with a result')
  if (rc.ok === false) {
    assert.equal(typeof rc.code, 'string', 'failure refusal has code')
    assert.ok(rc.code.length > 0, 'failure refusal code non-empty')
  }
  assert.equal(
    deleteAttempts.some((request) => request?.id === orphanId && request?.action === 'delete'),
    true, 'orphan marker delete was attempted: ' + JSON.stringify(deleteAttempts),
  )
  assert.equal(h.records.has(orphanId), true, 'hung delete leaves orphan in Host catalog, not falsely removed')
  assert.equal(h.records.has(a.scheduleId), true, 'committed marker untouched')
  h.schedule.edit = originalEdit
  const recovered = await withDeadline(
    h.coordinator.reconcile(), DEADLINE_MS, 'reconcile after schedule.edit delete restored',
  )
  ok(recovered, 'serial queue continues after timed-out Host delete')
  assert.equal(h.records.has(orphanId), false, 'orphan marker deleted once Host delete works again')
})
