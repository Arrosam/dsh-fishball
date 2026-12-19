// Watch slice A coordinator lifecycle tests: create/activate, edit, pause/resume, drop and task_closed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clone, coordinatorHarness, makeWatchInput, NOW, SCHEDULED_AT } from './helpers.mjs'

const WATCH_SCHEMA = 2

test('create/activate: preset precheck, one-arg create request, target preset/cwd, prompt marker first line, active commit, no task session', async (t) => {
  const h = await coordinatorHarness(t)
  const input = makeWatchInput()
  const out = await h.addWatch(input, { title: 'Reply from Mia about the venue', note: 'Check the forwarded thread too.' })
  assert.equal(out.ok, true, JSON.stringify(out))
  const taskId = out.created[0].id
  const task = h.task(taskId)
  assert.equal(task.kind, 'watching')
  assert.equal(task.status, 'watching')
  assert.equal(task.title, 'Reply from Mia about the venue')
  assert.equal(task.note, 'Check the forwarded thread too.')
  assert.ok(!task.taskSessionId, 'scheduled Watch has no task session')
  assert.equal('procedure' in task, false, 'scheduled Watch has no procedure')
  assert.equal('brief' in task, false, 'scheduled Watch has no brief')
  const creates = h.callsOf('create')
  assert.equal(creates.length, 1, 'one Host schedule create')
  assert.equal(creates[0].length, 1, 'create gets one request argument, never actorSessionId')
  const request = creates[0][0]
  assert.equal(request.title, 'Reply from Mia about the venue')
  assert.equal(request.timing.kind, 'rrule')
  assert.equal(request.timing.rrule, 'DTSTART;TZID=Pacific/Auckland:20261224T090000\nRRULE:FREQ=DAILY;BYHOUR=9,10,11,12,13,14,15,16,17,18,19,20;BYMINUTE=0')
  assert.equal(request.target.kind, 'new')
  assert.equal(request.target.create.agentPreset, 'fishball-watch')
  assert.equal(typeof request.target.create.cwd, 'string')
  assert.ok(request.target.create.cwd.length > 0, 'target cwd present')
  assert.equal(request.prompt.split(/\r?\n/, 1)[0], '[fishball-watch] watch_id=' + task.watch.id, 'prompt marker is the first line')
  assert.ok(request.prompt.includes('Check the forwarded thread too.'), 'compiled prompt includes the owner note')
  assert.ok(request.prompt.includes(input.waitFor), 'compiled prompt includes waitFor')
  const resolves = h.callsOf('resolve')
  assert.ok(resolves.length >= 1 && resolves[0][0] === 'fishball-watch', 'preset resolved')
  const firstResolve = h.calls.findIndex((call) => call.method === 'resolve')
  const firstCreate = h.calls.findIndex((call) => call.method === 'create')
  assert.ok(firstResolve >= 0 && firstResolve < firstCreate, 'agentPresets.resolve happens before schedule.create')
  assert.equal(task.watch.schema, WATCH_SCHEMA)
  assert.equal(task.watch.schedule.frequency.everyMinutes, 60)
  assert.equal(task.watch.hostSchedule.scheduleId, h.records.keys().next().value)
  assert.deepEqual(task.watch.lifecycle, { state: 'active', reason: 'created', changedAt: NOW })
  assert.deepEqual(task.watch.runs, [])
  assert.deepEqual(task.watch.notified, [])
  assert.deepEqual(task.watch.pending, {})
})

test('create/activate: missing fishball-watch preset refuses before any board or Host write', async (t) => {
  const h = await coordinatorHarness(t, { presetMissing: true })
  const before = clone(h.doc())
  const out = await h.addWatch(makeWatchInput())
  assert.equal(out.ok, false)
  assert.equal(out.code, 'watch-preset-unavailable')
  assert.equal(out.field, 'watch')
  assert.deepEqual(h.doc().tasks, before.tasks)
  assert.equal(h.doc().revision, before.revision)
  assert.equal(h.callsOf('create').length, 0, 'no Host schedule created')
  assert.equal(h.callsOf('resolve').length >= 1, true, 'preset precheck attempted')
})

test('create/activate: Host create failure leaves the card in lifecycle error schedule_create_failed and no hostSchedule', async (t) => {
  const h = await coordinatorHarness(t, { createFail: true })
  const out = await h.addWatch(makeWatchInput())
  assert.equal(out.ok, true, 'card creation still returns its created card: ' + JSON.stringify(out))
  const task = h.task(out.created[0].id)
  assert.equal(task.status, 'watching')
  assert.equal(task.watch.schema, 2)
  assert.deepEqual(task.watch.lifecycle, { state: 'error', reason: 'schedule_create_failed', changedAt: NOW })
  assert.equal(task.watch.hostSchedule, undefined)
  assert.equal(h.callsOf('create').length, 1)
  assert.equal(h.records.size, 0)
})

test('edit: title/note-only patch has prompt/title and no timing, pinned expectedUpdatedAt, one-arg edit', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput(), { title: 'Old title' })
  const id = out.created[0].id
  const watchBefore = clone(h.watch(id))
  h.clearCalls()
  const upd = await h.update({ id, title: 'Mia venue answer', note: 'new owner note' })
  assert.equal(upd.ok, true, JSON.stringify(upd))
  const edits = h.callsOf('edit')
  assert.equal(edits.length, 1)
  assert.equal(edits[0].length, 1, 'edit gets one request argument, no actorSessionId')
  const request = edits[0][0]
  assert.equal(request.id, watchBefore.hostSchedule.scheduleId)
  assert.equal(request.action, 'update')
  assert.equal(request.expectedUpdatedAt, 'u1')
  assert.equal(request.patch.title, 'Mia venue answer')
  assert.equal(typeof request.patch.prompt, 'string')
  assert.ok(request.patch.prompt.includes('new owner note'))
  assert.equal(request.patch.prompt.split(/\r?\n/, 1)[0], '[fishball-watch] watch_id=' + watchBefore.id)
  assert.equal('timing' in request.patch, false, 'title/note-only edit keeps committed timing')
  assert.equal('active' in request.patch, false)
  assert.equal(h.task(id).title, 'Mia venue answer')
  assert.equal(h.task(id).note, 'new owner note')
  assert.deepEqual(h.watch(id).schedule, watchBefore.schedule)
  assert.equal(h.watch(id).lifecycle.state, 'active')
})

test('edit: cadence/date change patches new rrule timing with pinned revision', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } } }))
  const id = out.created[0].id
  h.clearCalls()
  const changed = makeWatchInput({
    schedule: { frequency: { everyMinutes: 30 }, window: { start: '09:00', end: '11:00' }, timeZone: 'Pacific/Auckland' },
    stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } },
  })
  const upd = await h.update({ id, watch: changed })
  assert.equal(upd.ok, true, JSON.stringify(upd))
  const request = h.callsOf('edit')[0][0]
  assert.equal(request.expectedUpdatedAt, 'u1')
  assert.equal(request.patch.timing.kind, 'rrule')
  assert.equal(request.patch.timing.rrule, 'DTSTART;TZID=Pacific/Auckland:20261224T090000\nRRULE:FREQ=DAILY;BYHOUR=9,10;BYMINUTE=0,30;UNTIL=20261231T105959Z')
  assert.equal(h.watch(id).schedule.frequency.everyMinutes, 30)
  assert.deepEqual(h.watch(id).schedule.window, { start: '09:00', end: '11:00' })
  assert.deepEqual(h.watch(id).stop, { whenReplyReceived: true, notAfter: { date: '2026-12-31' } })
})

test('edit: schedule conflict or missing preset leaves the committed board definition unchanged', async (t) => {
  for (const [label, expectedCode] of [
    ['schedule conflict', 'watch-schedule-failed'],
    ['missing preset', 'watch-preset-unavailable'],
  ]) {
    const h = await coordinatorHarness(t, label === 'schedule conflict' ? { editFail: true } : {})
    const out = await h.addWatch(makeWatchInput(), { title: 'Before conflict' })
    const id = out.created[0].id
    const beforeTask = clone(h.task(id))
    if (label === 'missing preset') {
      h.agentPresets.resolve = async () => { throw Object.assign(new Error('agent preset not found'), { code: 'agent-preset/not-found' }) }
    }
    h.clearCalls()
    const upd = await h.update({ id, title: 'Should not stick', note: 'nope' })
    assert.equal(upd.ok, false, label)
    assert.equal(upd.code, expectedCode, label + ': ' + JSON.stringify(upd))
    if (label === 'schedule conflict') {
      assert.equal(upd.field, 'watch')
      assert.equal(h.callsOf('edit').length, 1)
      assert.equal(h.callsOf('edit')[0][0].expectedUpdatedAt, 'u1')
    } else {
      assert.equal(h.callsOf('edit').length, 0, 'preset precheck refuses before Host edit')
    }
    assert.deepEqual(h.task(id), beforeTask, label + ': board definition unchanged')
  }
})

test('pause/resume: pinned active:false/active:true edits, owner lifecycle, one-arg silent calls and conflict', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput())
  const id = out.created[0].id
  const scheduleId = h.watch(id).hostSchedule.scheduleId
  h.clearCalls()
  const paused = await h.pause(id)
  assert.equal(paused.ok, true, JSON.stringify(paused))
  const pauseEdits = h.callsOf('edit')
  assert.equal(pauseEdits.length, 1)
  assert.equal(pauseEdits[0].length, 1, 'pause edit has one argument, no actorSessionId')
  assert.deepEqual(pauseEdits[0][0], { id: scheduleId, action: 'update', patch: { active: false }, expectedUpdatedAt: 'u1' })
  assert.deepEqual(h.watch(id).lifecycle, { state: 'paused', reason: 'owner', changedAt: NOW })
  assert.equal(h.task(id).status, 'watching')
  assert.equal(h.callsOf('edit')[0][0].actorSessionId, undefined)
  h.clearCalls()
  const resumed = await h.resume(id)
  assert.equal(resumed.ok, true, JSON.stringify(resumed))
  const resumeEdits = h.callsOf('edit')
  assert.equal(resumeEdits.length, 1)
  assert.equal(resumeEdits[0].length, 1)
  assert.deepEqual(resumeEdits[0][0], { id: scheduleId, action: 'update', patch: { active: true }, expectedUpdatedAt: 'u2' })
  assert.deepEqual(h.watch(id).lifecycle, { state: 'active', reason: 'owner', changedAt: NOW })

  const conflict = await coordinatorHarness(t, { editFail: true })
  const cOut = await conflict.addWatch(makeWatchInput())
  const cId = cOut.created[0].id
  const cBefore = clone(conflict.task(cId))
  conflict.clearCalls()
  const refused = await conflict.pause(cId)
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'watch-schedule-failed')
  assert.equal(refused.field, 'watch')
  assert.equal(conflict.callsOf('edit').length, 1)
  assert.deepEqual(conflict.task(cId), cBefore, 'pause conflict leaves lifecycle active/board unchanged')
})

test('pause/resume: resume refuses met reply, closed task and passed date with watch-stop-met reason', async (t) => {
  // date reached
  {
    const h = await coordinatorHarness(t)
    const out = await h.addWatch(makeWatchInput({ stop: { notAfter: { date: '2026-12-24' } } }))
    const id = out.created[0].id
    assert.equal((await h.pause(id)).ok, true)
    h.setClock(Date.parse('2026-12-24T12:00:00Z')) // next local day in Auckland
    h.clearCalls()
    const res = await h.resume(id)
    assert.equal(res.ok, false)
    assert.equal(res.code, 'watch-stop-met')
    assert.equal(res.field, 'id')
    assert.equal(res.reason, 'date_reached')
    assert.equal(h.callsOf('edit').length, 0, 'refused resume never edits the Host schedule')
    assert.equal(h.watch(id).lifecycle.state, 'paused')
  }
  // task closed
  {
    const h = await coordinatorHarness(t)
    const workId = await h.addWork('Work named by stop')
    const out = await h.addWatch(makeWatchInput({ stop: { whenTaskClosed: workId } }))
    const id = out.created[0].id
    assert.equal((await h.pause(id)).ok, true)
    await h.seedDocChange((doc) => ({ ...doc, tasks: doc.tasks.map((task) => (task.id === workId ? { ...task, status: 'done' } : task)) }))
    const res = await h.resume(id)
    assert.equal(res.ok, false)
    assert.equal(res.code, 'watch-stop-met')
    assert.equal(res.reason, 'task_closed')
  }
  // reply received (paused watch with firstReplyAt already recorded)
  {
    const h = await coordinatorHarness(t)
    const out = await h.addWatch(makeWatchInput({ stop: { whenReplyReceived: true } }))
    const id = out.created[0].id
    assert.equal((await h.pause(id)).ok, true)
    await h.seedDocChange((doc) => ({ ...doc, tasks: doc.tasks.map((task) => (task.id === id ? { ...task, watch: { ...task.watch, firstReplyAt: NOW } } : task)) }))
    const res = await h.resume(id)
    assert.equal(res.ok, false)
    assert.equal(res.code, 'watch-stop-met')
    assert.equal(res.reason, 'reply_received')
  }
})

test('drop and task_closed stop paths pause the Host schedule silently; resume after reopen', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput())
  const id = out.created[0].id
  const scheduleId = h.watch(id).hostSchedule.scheduleId
  h.clearCalls()
  const dropped = await h.update({ id, status: 'dropped' })
  assert.equal(dropped.ok, true, JSON.stringify(dropped))
  assert.equal(h.task(id).status, 'dropped')
  assert.deepEqual(h.watch(id).lifecycle, { state: 'stopped', reason: 'dropped', changedAt: NOW })
  assert.deepEqual(h.callsOf('edit')[0][0], { id: scheduleId, action: 'update', patch: { active: false }, expectedUpdatedAt: 'u1' })
  assert.equal(h.delivered.length, 0, 'drop is silent (no chat wake)')
  const refused = await h.resume(id)
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'TASK_CLOSED')
  assert.equal(refused.field, 'id')
  const state = h.task(id)
  const reopened = await h.service.reopen({ taskId: id, expectedVersion: state.version, instruction: 'resume the watch' }).catch((error) => ({ thrown: error.code }))
  assert.ok(reopened.ok === true, 'reopen with instruction succeeds: ' + JSON.stringify(reopened))
  assert.equal(h.task(id).status, 'watching')
  assert.equal(h.watch(id).lifecycle.state, 'stopped', 'reopen preserves the stopped v2 definition until explicit resume')
  h.clearCalls()
  const resumed = await h.resume(id)
  assert.equal(resumed.ok, true, JSON.stringify(resumed))
  assert.equal(h.watch(id).lifecycle.state, 'active')
  assert.equal(h.watch(id).lifecycle.reason, 'owner')
  assert.deepEqual(h.callsOf('edit')[0][0].patch, { active: true })
})

test('task_closed stop: closing the named work task pauses the Host schedule silently', async (t) => {
  const h = await coordinatorHarness(t)
  const workId = await h.addWork('Work watched by stop')
  const out = await h.addWatch(makeWatchInput({ stop: { whenTaskClosed: workId } }), { title: 'Watch work' })
  const id = out.created[0].id
  const scheduleId = h.watch(id).hostSchedule.scheduleId
  h.clearCalls()
  const closed = await h.update({ id: workId, status: 'done' })
  assert.equal(closed.ok, true, JSON.stringify(closed))
  assert.deepEqual(h.watch(id).lifecycle, { state: 'stopped', reason: 'task_closed', changedAt: NOW })
  const edits = h.callsOf('edit')
  assert.equal(edits.length, 1)
  assert.deepEqual(edits[0][0], { id: scheduleId, action: 'update', patch: { active: false }, expectedUpdatedAt: 'u1' })
  assert.equal(h.delivered.length, 0, 'task_closed stop sends no chat notification')
})
