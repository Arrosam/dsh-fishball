// WATCH-FIX3 MINOR conversion-retry regression: adopting an ended or paused Host schedule whose
// definition drift patch is empty must not commit an active board Watch over an inactive Host schedule.
// Either the conversion reactivates the adopted schedule or it refuses safely leaving the legacy card.
// Expectations come from docs/design/watch-redesign/AUDIT-REAUDIT2.md (commit 046706e24), not the fix.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clone, failed, makeWatchInput, staleConversionFixture } from './watch-reaudit-fix-helpers.mjs'

const RETRY_INPUT = makeWatchInput({
  schedule: { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '21:00' }, timeZone: 'Pacific/Auckland' },
  waitFor: 'Watch for the identical retry reply',
  lookIn: { sources: ['gmail:personal'], guidance: 'Identical retry search guidance' },
  replyCriteria: 'Identical retry reply criteria',
  stop: { whenReplyReceived: true },
})
const RETRY_TITLE = 'Identical conversion retry title'
const RETRY_NOTE = 'identical conversion retry note'

for (const status of ['ended', 'paused']) {
  test('FIX3-B5 conversion retry over adopted ' + status + ' schedule with empty drift patch leaves Host active on success or refuses safely', async (t) => {
    const fixture = await staleConversionFixture(t, {
      oldWatch: clone(RETRY_INPUT), oldTitle: RETRY_TITLE, oldNote: RETRY_NOTE,
    })
    const { h, taskId, watchId, scheduleId } = fixture
    h.setRecord(scheduleId, { status })
    assert.equal(h.records.get(scheduleId).status, status, 'precondition: adopted marker Host schedule is ' + status)
    assert.equal(h.records.get(scheduleId).title, RETRY_TITLE, 'precondition: Host title matches retry definition')
    const beforeTask = clone(h.task(taskId))
    assert.equal(beforeTask.watch.schema, undefined, 'precondition: task is still legacy before retry')
    h.clearCalls()
    const out = await h.convert({
      id: taskId, title: RETRY_TITLE, note: RETRY_NOTE, watch: clone(RETRY_INPUT), expectedVersion: beforeTask.version,
    })
    if (out.ok) {
      const task = h.task(taskId)
      assert.equal(task.watch.schema, 2, 'successful retry converts the task to schema 2')
      assert.equal(task.watch.id, watchId, 'stable watchId reused from durable intent')
      assert.equal(task.watch.lifecycle.state, 'active', 'board Watch lifecycle is active after conversion')
      const hostId = task.watch.hostSchedule?.scheduleId
      assert.ok(hostId, 'board Watch binds a Host schedule')
      const host = h.records.get(hostId)
      assert.ok(host, 'bound Host schedule exists')
      assert.equal(host.status, 'active', 'Host schedule must be active after conversion retry, not ' + host.status)
      assert.equal(h.records.size, 1, 'exactly one Host schedule remains (no inactive leftover)')
      assert.equal(host.id, scheduleId, 'adopted marker schedule is the one reactivated')
      assert.equal(h.doc().watchConversions?.[watchId], undefined, 'conversion intent cleared')
    } else {
      failed(out, 'conversion over inactive adopted Host may refuse safely')
      assert.deepEqual(h.task(taskId), beforeTask, 'safe refusal leaves the legacy task untouched')
      assert.equal(h.task(taskId).watch.schema, undefined, 'board never becomes scheduled over inactive Host')
    }
  })
}
