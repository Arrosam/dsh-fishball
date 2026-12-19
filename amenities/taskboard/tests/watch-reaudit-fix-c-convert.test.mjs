// Re-audit fix C: conversion retry with a stale adopted Host marker schedule, and Host edit failure/conflict during adoption.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clone, failed, makeWatchInput, markerLine, ok, scheduleOracle, staleConversionFixture,
} from './watch-reaudit-fix-helpers.mjs'

const NEW_TITLE = 'New scheduled title'
const NEW_NOTE = 'new scheduled note'
const NEW_INPUT = () => makeWatchInput({
  schedule: { frequency: { everyMinutes: 30 }, window: { start: '09:00', end: '17:00' }, timeZone: 'Pacific/Auckland' },
  waitFor: 'NEW waitFor: a reply from Sam about the new contract',
  lookIn: { sources: ['gmail:personal'], guidance: 'NEW search guidance for the new definition' },
  replyCriteria: 'NEW reply criteria for the new definition',
  stop: { whenReplyReceived: true },
})

function expectedPromptFor(oracle, targetWatchId) {
  assert.equal(oracle.entry.prompt.split('\n')[0], markerLine(oracle.watchId))
  return oracle.entry.prompt.replace(markerLine(oracle.watchId), markerLine(targetWatchId))
}

test('C1 conversion retry over stale adopted marker: either updates Host title/prompt/rrule to the new committed definition before success, or fails safely leaving durable cleanup', async (t) => {
  const fixture = await staleConversionFixture(t)
  const { h, taskId, watchId, scheduleId } = fixture
  const newInput = NEW_INPUT()
  const oracle = await scheduleOracle(t, { title: NEW_TITLE, note: NEW_NOTE, input: newInput })
  const expectedPrompt = expectedPromptFor(oracle, watchId)
  const beforeTask = clone(h.task(taskId))
  assert.equal(beforeTask.watch.schema, undefined, 'precondition: legacy task before retry')
  h.clearCalls()
  const out = await h.convert({
    id: taskId, title: NEW_TITLE, note: NEW_NOTE, watch: newInput, expectedVersion: beforeTask.version,
  })
  if (out.ok) {
    const task = h.task(taskId)
    assert.equal(task.watch.schema, 2, 'converted task is scheduled schema 2')
    assert.equal(task.watch.id, watchId, 'stable watchId reused from intent')
    assert.equal(task.title, NEW_TITLE, 'new title committed')
    assert.equal(task.note, NEW_NOTE, 'new note committed')
    assert.equal(task.watch.waitFor, newInput.waitFor, 'new waitFor committed')
    assert.deepEqual(task.watch.schedule, newInput.schedule, 'new cadence committed')
    assert.equal(task.watch.hostSchedule?.scheduleId, scheduleId, 'adopted Host marker is the committed schedule')
    assert.equal(h.records.size, 1, 'exactly one Host schedule remains (no orphaned old marker)')
    const entry = h.records.get(scheduleId)
    assert.ok(entry, 'adopted Host entry exists')
    assert.equal(entry.title, NEW_TITLE, 'Host title matches new committed task title')
    assert.equal(entry.title, task.title)
    assert.equal(entry.prompt, expectedPrompt, 'Host prompt matches the new committed definition (title/note/waitFor/cadence)')
    assert.equal(entry.rrule, oracle.entry.rrule, 'Host rrule matches the new committed cadence definition')
    assert.ok(String(entry.prompt).includes('NEW waitFor'), 'Host prompt carries new waitFor')
    assert.equal(String(entry.prompt).includes('OLD waitFor'), false, 'Host prompt no longer carries old waitFor')
    assert.equal(h.doc().watchConversions?.[watchId], undefined, 'conversion intent cleared after successful adoption')
  } else {
    failed(out, 'conversion over stale adopted marker may fail safely')
    assert.deepEqual(h.task(taskId), beforeTask, 'safe failure commits no mismatched board definition')
    const markerStill = h.records.has(scheduleId)
    const intentStill = h.doc().watchConversions?.[watchId] !== undefined
    assert.ok(!markerStill || intentStill, 'if the old marker remains, the durable intent is kept for cleanup')
    const rc = await h.coordinator.reconcile()
    ok(rc, 'reconcile after safe failure')
    assert.equal(h.records.has(scheduleId), false, 'cleanup removes the old marker schedule')
    assert.equal(h.doc().watchConversions?.[watchId], undefined, 'cleanup clears the durable intent')
    assert.deepEqual(h.task(taskId), beforeTask, 'legacy task remains untouched after cleanup')
  }
})

for (const variant of [
  { label: 'throwing schedule_conflict', conflict: 'throw' },
  { label: 'returning schedule_conflict', conflict: 'return' },
]) {
  test('C2 Host edit ' + variant.label + ' during stale adoption: convert does not commit board with stale Host; legacy task remains; cleanup removes marker', async (t) => {
    const fixture = await staleConversionFixture(t)
    const { h, taskId, watchId, scheduleId } = fixture
    const originalEdit = h.schedule.edit.bind(h.schedule)
    let adoptionEdits = 0
    h.schedule.edit = async (request) => {
      if (request?.id === scheduleId && request?.action === 'update') {
        adoptionEdits += 1
        if (variant.conflict === 'throw') {
          throw Object.assign(new Error('schedule conflict'), { code: 'schedule_conflict' })
        }
        return { id: scheduleId, code: 'schedule_conflict' }
      }
      return originalEdit(request)
    }
    const beforeTask = clone(h.task(taskId))
    const newInput = NEW_INPUT()
    h.clearCalls()
    const out = await h.convert({
      id: taskId, title: NEW_TITLE, note: NEW_NOTE, watch: newInput, expectedVersion: beforeTask.version,
    })
    failed(out, variant.label + ': convert refuses instead of committing stale Host')
    assert.ok(adoptionEdits >= 1, 'Host edit was attempted during adoption')
    assert.deepEqual(h.task(taskId), beforeTask, 'board remains the untouched legacy task, not a mismatched scheduled definition')
    const markerStill = h.records.has(scheduleId)
    const intentStill = h.doc().watchConversions?.[watchId] !== undefined
    assert.ok(!markerStill || intentStill, 'old marker is removed immediately or durable intent remains for reconcile cleanup')
    const rc = await h.coordinator.reconcile()
    ok(rc, 'reconcile cleanup after failed adoption')
    assert.equal(h.records.has(scheduleId), false, 'old marker schedule cleaned up')
    assert.equal(h.doc().watchConversions?.[watchId], undefined, 'durable intent cleaned up after marker removal')
    assert.deepEqual(h.task(taskId), beforeTask, 'reconcile cleanup never converts or mutates the legacy task')
  })
}
