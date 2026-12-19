// Watch slice A legacy Watch conversion: success shape and rollback on Host failure.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clone, coordinatorHarness, makeWatchInput, NOW } from './helpers.mjs'

async function legacyDocWithTwoWatches(t) {
  const base = await coordinatorHarness(t)
  const firstId = await base.addWork('Legacy watch one')
  const secondId = await base.addWork('Legacy watch two')
  const doc = clone(base.doc())
  const first = doc.tasks.find((task) => task.id === firstId)
  const second = doc.tasks.find((task) => task.id === secondId)
  Object.assign(first, {
    kind: 'watching', status: 'watching', title: 'Legacy watch one', note: 'keep my note',
    watch: { id: 'wa_1', hookId: 'wh_1', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: NOW + 60_000 },
  })
  Object.assign(second, {
    kind: 'watching', status: 'watching', title: 'Legacy watch two', note: '',
    watch: { id: 'wa_2', hookId: 'wh_2', title: 'Other timer', kind: 'timer', state: 'armed', dueAt: NOW + 120_000 },
  })
  doc.watchHooks = [
    { id: 'wh_1', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 },
    { id: 'wh_2', title: 'Other timer', kind: 'timer', delayMs: 120_000 },
  ]
  return { doc, firstId, secondId }
}

test('convert succeeds: creates Host schedule, stores v2 Watch, clears old arm and unused hook, preserves task identity/note/status', async (t) => {
  const { doc, firstId, secondId } = await legacyDocWithTwoWatches(t)
  const h = await coordinatorHarness(t, { doc })
  const before = clone(h.task(firstId))
  const beforeSecond = clone(h.task(secondId))
  const input = makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } } })
  const out = await h.convert({ id: firstId, watch: input })
  assert.equal(out.ok, true, JSON.stringify(out))
  const task = h.task(firstId)
  assert.equal(task.id, firstId)
  assert.equal(task.kind, 'watching')
  assert.equal(task.status, 'watching')
  assert.equal(task.project_id, before.project_id)
  assert.equal(task.title, before.title)
  assert.equal(task.note, 'keep my note', 'nonblank owner note is preserved')
  assert.deepEqual(task.activity ?? [], before.activity ?? [], 'activity is kept/preserved')
  assert.equal(task.watch.schema, 2)
  assert.equal(task.watch.id.startsWith('w_'), true)
  assert.deepEqual(task.watch.lifecycle, { state: 'active', reason: 'created', changedAt: NOW })
  assert.equal(task.watch.hostSchedule.scheduleId, h.records.keys().next().value)
  assert.equal('hookId' in task.watch || 'state' in task.watch, false, 'legacy arm fields are gone')
  assert.deepEqual(h.doc().watchHooks.map((hook) => hook.id), ['wh_2'], 'only the converted task\'s unused hook is cleared')
  assert.deepEqual(h.task(secondId), beforeSecond, 'the other legacy watch and its hook reference stay untouched')
  const creates = h.callsOf('create')
  assert.equal(creates.length, 1)
  assert.equal(creates[0].length, 1, 'create receives one request argument, no actorSessionId')
  assert.equal(creates[0][0].target.create.agentPreset, 'fishball-watch')
  assert.equal(creates[0][0].prompt.split('\n')[0], '[fishball-watch] watch_id=' + task.watch.id)
})

test('convert failure rolls back: legacy task, arm, note and watchHooks stay untouched', async (t) => {
  const { doc, firstId, secondId } = await legacyDocWithTwoWatches(t)
  const h = await coordinatorHarness(t, { doc, createFail: true })
  const beforeTask = clone(h.task(firstId))
  const beforeHooks = clone(h.doc().watchHooks)
  const out = await h.convert({ id: firstId, watch: makeWatchInput() })
  assert.equal(out.ok, false)
  assert.equal(out.code, 'watch-schedule-failed')
  assert.equal(out.field, 'watch')
  assert.deepEqual(h.task(firstId), beforeTask, 'legacy task and arm unchanged')
  assert.deepEqual(h.doc().watchHooks, beforeHooks, 'saved hooks unchanged')
  assert.deepEqual(h.task(secondId).watch, beforeTask === null ? null : doc.tasks.find((task) => task.id === secondId).watch)
  assert.equal(h.records.size, 0, 'no Host schedule record committed')
  assert.equal(h.callsOf('create').length, 1, 'one Host create attempted')
})

test('taskboard_update with a v2 watch payload also explicitly converts a legacy watching task', async (t) => {
  const { doc, firstId } = await legacyDocWithTwoWatches(t)
  const h = await coordinatorHarness(t, { doc })
  const out = await h.update({ id: firstId, watch: makeWatchInput(), note: 'updated by convert' })
  assert.equal(out.ok, true, JSON.stringify(out))
  const task = h.task(firstId)
  assert.equal(task.watch.schema, 2)
  assert.equal(task.note, 'updated by convert')
  assert.equal(task.watch.hostSchedule.scheduleId, h.records.keys().next().value)
  assert.equal('hookId' in task.watch, false)
  assert.deepEqual(h.doc().watchHooks.map((hook) => hook.id), ['wh_2'])
})
