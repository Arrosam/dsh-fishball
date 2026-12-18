/**
 * L03 (approval closes execution resources), core's half: the board-only fishballInstance.taskSessions.archive
 * member over the real DSH workspaceRegistry and scheduler. Black box, written from the lead's L03 requirements and
 * planned core contract only.
 *
 * Requirement facts restated:
 * - taskSessions.archive({taskId, sessionId}) is board-only: a non-board traced caller (and the detached/untraced
 *   reaches) is refused wake-invalid before any registry archive call; invalid arguments throw wake-invalid with no
 *   archive call.
 * - Success calls DSH workspaceRegistry.archiveSession(sessionId, {stopActivity:true}) and verifies
 *   workspaceRegistry.archivedSessionIds includes sessionId, resolving {ok:true, taskId, sessionId, archived:true}.
 *   It resolves {ok:false, code:'archive-unavailable'|'archive-failed'|'archive-unverified', taskId, sessionId} when
 *   the registry/archiveSession is unavailable, the archive call fails, or the archive cannot be verified.
 * - L03-3: archiving a task Session that owns an active schedule and a paused schedule (and an ended one) succeeds:
 *   DSH's native lifecycle removes the active matching schedule and leaves paused and ended schedules untouched;
 *   the board makes no manual schedule create/edit/run/delete call.
 * - L03-1: after the task Session is archived, suspended inbox work, queued board facts and native schedules start no
 *   turn (no executable pending work), while another task B still admits its own wake normally.
 *
 * Level: system, a booted DSH with core (./support/core-world.mjs), the real board disabled, and ./l03/world.mjs.
 * Task Sessions are created by the traced board producer's taskSessions.create; the stand-in board port is preset
 * prerequisite state (generation/open/closing) and the archive member is core's real one. Oracles: the real workspace
 * archive registry and an observing spy on its archiveSession, DSH's real schedule service/view, the scripted model's
 * per-Session request digests, the durable Session logs and the stand-in port. No archive/schedule behaviour is
 * faked in the success path; failure modes are injected at the registry boundary only.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { L03 } from './l03/names.mjs'

const OPTIONS = Object.freeze({ timeout: L03.budget.testMs })
const json = (value) => JSON.stringify(value)
const marker = (label) => 'l03:' + label + ':' + randomUUID()
const oneTime = (at) => L03.oneTime(at)
const dueAfter = (now, ms) => Math.ceil((now + ms) / 1000) * 1000
const carrying = (requests, mark) => requests.filter((r) => json(r).includes(mark))
const boardFact = (taskId, key, summary = 'L03 board fact ' + key) => ({ source: L03.board, key, wake: true, summary, payloadRef: { taskId } })

const H = {}
before(async () => {
  H.h = await bootCore(undefined, {
    extension: path.join(import.meta.dirname, 'l03', 'world.mjs'),
    overlay: [L03.boardOff],
    profileConfig: { wake: { quietWindowSeconds: 1 } },
  })
  H.M = (await H.h.call('ensure')).id
  assert.ok(H.M, 'harness: main is active')
  assert.deepEqual(await H.h.call('l03SpyInstall'), { present: true }, 'harness: real workspaceRegistry.archiveSession is present and spyable')
  assert.deepEqual(await H.h.call('l03ScheduleSpy'), { present: true }, 'harness: DSH schedule service is present and spyable')
})
after(async () => {
  await H.h?.call('l03RegistryMode', { mode: 'real' }).catch(() => {})
  await H.h?.stop()
})

const call = (op, args) => H.h.call(op, args)
const archive = (request, extra = {}) => call('l03Archive', { ...extra, request })
const archived = () => call('l00Archived')

/** Fresh task Sessions A and B through the board producer, idle after their brief. */
async function freshPair(label) {
  const taskA = 't_l03_' + label + '_A'
  const taskB = 't_l03_' + label + '_B'
  const { tasks } = await call('setup', { taskIds: [taskA, taskB] })
  assert.equal(typeof tasks[taskA], 'string', 'harness: task A Session')
  assert.equal(typeof tasks[taskB], 'string', 'harness: task B Session')
  return { taskA, taskB, A: tasks[taskA], B: tasks[taskB] }
}
async function freshOne(label) {
  const taskA = 't_l03_' + label + '_A'
  const { tasks } = await call('setup', { taskIds: [taskA] })
  assert.equal(typeof tasks[taskA], 'string', 'harness: task A Session')
  return { taskA, A: tasks[taskA] }
}
const observe = async (ids) => Object.fromEntries((await call('l00Observe', { sessionIds: ids })).map((o) => [o.sessionId, o]))
const requestsOf = (sessionId, from = 0) => call('requests', { sessionId, from })
const timelineOf = (sessionId, marks) => call('l00Timeline', { sessionId, marks })

// ================================================================= L03-CORE-1: archive success through the real DSH registry
test('L03-CORE-1 the board producer archives a task Session: archiveSession(sessionId, {stopActivity:true}) is called, archivedSessionIds lists it, and the result is {ok:true, taskId, sessionId, archived:true}', OPTIONS, async () => {
  const { taskA, taskB, A, B } = await freshPair('core1')
  await call('l03SpyReset')
  const out = await archive({ taskId: taskA, sessionId: A })
  assert.equal(out.error, undefined, 'the board archive call resolves: ' + json(out))
  assert.deepEqual(out.value, { ok: true, taskId: taskA, sessionId: A, archived: true }, 'success result shape and values: ' + json(out.value))
  assert.deepEqual(Object.keys(out.value).sort(), [...L03.okKeys], 'success result keys: ' + json(Object.keys(out.value)))
  const calls = await call('l03SpyCalls', { from: 0 })
  assert.equal(calls.length, 1, 'registry.archiveSession called once: ' + json(calls))
  assert.equal(calls[0].sessionId, A, 'archiveSession names the given Session')
  assert.deepEqual(calls[0].options, { stopActivity: true }, 'archiveSession is called with stopActivity:true: ' + json(calls[0].options))
  const list = await archived()
  assert.ok(list.includes(A), 'the real workspaceRegistry archivedSessionIds contains the Session: ' + json(list))
  assert.ok(!list.includes(B), 'another task Session is not archived')
})

// ================================================================= L03-CORE-2: invalid arguments
test('L03-CORE-2 board archive with invalid arguments (missing/non-object, missing/blank/non-string taskId or sessionId) throws wake-invalid before any registry archive call and archives nothing', OPTIONS, async () => {
  const { taskA, A } = await freshOne('core2')
  await call('l03SpyReset')
  const cases = [
    ['null request', null], ['array request', []], ['string request', 'fbtest'], ['number request', 42], ['boolean request', true],
    ['empty object', {}], ['only taskId', { taskId: taskA }], ['only sessionId', { sessionId: A }],
    ['blank taskId', { taskId: '', sessionId: A }], ['whitespace taskId', { taskId: '   ', sessionId: A }],
    ['blank sessionId', { taskId: taskA, sessionId: '' }], ['whitespace sessionId', { taskId: taskA, sessionId: '   ' }],
    ['non-string taskId', { taskId: 42, sessionId: A }], ['null taskId', { taskId: null, sessionId: A }],
    ['non-string sessionId', { taskId: taskA, sessionId: 42 }], ['null sessionId', { taskId: taskA, sessionId: null }],
  ]
  for (const [label, request] of cases) {
    const out = await archive(request)
    assert.equal(out.missing, undefined, label + ': the member exists: ' + json(out))
    assert.equal(out.value, undefined, label + ': no resolved value: ' + json(out))
    assert.equal(out.error?.code, L03.code.invalid, label + ': wake-invalid: ' + json(out.error))
    assert.deepEqual(await call('l03SpyCalls', { from: 0 }), [], label + ': no registry archive call')
    assert.ok(!(await archived()).includes(A), label + ': nothing archived')
  }
})

// ================================================================= L03-CORE-3: board-only gate
test('L03-CORE-3 taskSessions.archive is board-only: another plugin row, the detached member and the harness reach are wake-invalid before any archive call; the board producer then archives normally', OPTIONS, async () => {
  const { taskA, A } = await freshOne('core3')
  await call('l03SpyReset')
  for (const [label, extra] of [
    ['another plugin row', { caller: L03.other }],
    ['detached member', { how: 'detached' }],
    ['core service from the harness context', { how: 'root' }],
  ]) {
    const out = await archive({ taskId: taskA, sessionId: A }, extra)
    assert.equal(out.missing, undefined, label + ': the member exists: ' + json(out))
    assert.equal(out.value, undefined, label + ': refused, no value: ' + json(out))
    assert.equal(out.error?.code, L03.code.invalid, label + ': refused wake-invalid: ' + json(out.error))
    assert.deepEqual(await call('l03SpyCalls', { from: 0 }), [], label + ': refused before any archive call')
    assert.ok(!(await archived()).includes(A), label + ': nothing archived')
  }
  const ok = await archive({ taskId: taskA, sessionId: A })
  assert.equal(ok.error, undefined, 'control: the board producer archive resolves: ' + json(ok))
  assert.equal(ok.value?.ok, true, 'control: board archive ok: ' + json(ok.value))
  assert.ok((await archived()).includes(A), 'control: the board archive archived the Session')
})

// ================================================================= L03-CORE-4: archive failure partitions
test('L03-CORE-4 archive failures: an archiveSession that throws resolves archive-failed, one that resolves without verifying the archive set resolves archive-unverified, an unavailable archiveSession resolves archive-unavailable; none archives, and the registry restored archives normally', OPTIONS, async () => {
  const { taskA, A } = await freshOne('core4')
  const modes = [
    ['throw', L03.code.failed, 'archiveSession rejects'],
    ['noop', L03.code.unverified, 'archiveSession resolves but archivedSessionIds does not list the Session'],
    ['missing', L03.code.unavailable, 'archiveSession is unavailable'],
  ]
  try {
    for (const [mode, code, label] of modes) {
      await call('l03SpyReset')
      assert.equal((await call('l03RegistryMode', { mode })).present, true, label + ': registry present')
      const out = await archive({ taskId: taskA, sessionId: A })
      assert.equal(out.error, undefined, label + ': the member resolves its failure result: ' + json(out))
      assert.deepEqual(out.value, { ok: false, code, taskId: taskA, sessionId: A }, label + ': failure result: ' + json(out.value))
      assert.deepEqual(Object.keys(out.value).sort(), [...L03.failureKeys], label + ': failure result keys')
      assert.ok(!(await archived()).includes(A), label + ': the Session is not archived')
    }
  } finally {
    assert.equal((await call('l03RegistryMode', { mode: 'real' })).present, true, 'restore the real registry method')
  }
  await call('l03SpyReset')
  const out = await archive({ taskId: taskA, sessionId: A })
  assert.equal(out.value?.ok, true, 'after restoring the real registry the board archive succeeds: ' + json(out))
  assert.ok((await archived()).includes(A), 'the restored registry archives the Session')
})

// ================================================================= L03-CORE-5: native schedule lifecycle on forced archive (L03-3)
test('L03-CORE-5 L03-3 archiving a task Session with active, paused and ended schedules succeeds: DSH native lifecycle removes the active matching schedule, leaves the paused and ended schedules untouched, and the board makes no manual schedule create/edit/run/delete call', OPTIONS, async (t) => {
  const { taskA, A } = await freshOne('core5')
  const created = async (label, rrule) => {
    const out = await call('l00OwnCreate', {
      sessionId: A,
      args: { [L03.taskArgument]: taskA, title: 'L03 ' + label, prompt: 'L03 reminder ' + label + ' ' + marker(label), rrule },
    })
    assert.equal(out.isError, false, 'precondition: task own_schedule_create ' + label + ' succeeds: ' + json(out))
    assert.equal(typeof out.value?.id, 'string', 'precondition: schedule id for ' + label + ': ' + json(out.value))
    return out.value.id
  }
  const activeId = await created('active', L03.rrule.active)
  const pausedId = await created('paused', L03.rrule.paused)
  const pausedEdit = await call('l03OwnCall', {
    sessionId: A, name: L03.ownTool.edit, args: { [L03.taskArgument]: taskA, id: pausedId, action: 'update', active: false },
  })
  assert.equal(pausedEdit.isError, false, 'precondition: the paused schedule is paused natively: ' + json(pausedEdit))
  assert.equal((await call('l03ScheduleView', { id: pausedId }))?.status, L03.scheduleStatus.paused, 'precondition: paused status')
  assert.equal((await call('l03ScheduleView', { id: activeId }))?.status, L03.scheduleStatus.active, 'precondition: active status')

  // An ended one-time schedule: let its single occurrence fire on DSH's timer, then wait for the task turn to settle.
  const due = dueAfter(Date.now(), 3_000)
  const endedId = await created('ended', oneTime(due))
  const ended = await until(async () => (await call('l03ScheduleView', { id: endedId }))?.status === L03.scheduleStatus.ended, L03.budget.untilMs, L03.budget.pollMs)
  assert.ok(ended, 'precondition: the one-time schedule ended after firing: ' + json(await call('l03ScheduleView', { id: endedId })))
  assert.ok(await until(async () => (await observe([A]))[A].status === 'idle', L03.budget.untilMs, L03.budget.pollMs), 'precondition: the task turn caused by the ended schedule settled')

  const beforeActive = JSON.parse(json(await call('l03ScheduleView', { id: activeId })))
  const beforePaused = JSON.parse(json(await call('l03ScheduleView', { id: pausedId })))
  const beforeEnded = JSON.parse(json(await call('l03ScheduleView', { id: endedId })))
  await call('l03SpyReset')
  const scheduleMark = await call('l03ScheduleCallCount')

  const out = await archive({ taskId: taskA, sessionId: A })
  assert.equal(out.error, undefined, 'the archive call resolves: ' + json(out))
  assert.deepEqual(out.value, { ok: true, taskId: taskA, sessionId: A, archived: true }, 'forced archive succeeds: ' + json(out.value))
  assert.ok((await archived()).includes(A), 'the real registry lists the archived task Session')

  const activeAfter = await call('l03ScheduleView', { id: activeId })
  assert.deepEqual(activeAfter, { id: activeId, code: L03.scheduleNotFound }, 'the active schedule is removed by DSH native lifecycle: ' + json(activeAfter))
  const pausedAfter = JSON.parse(json(await call('l03ScheduleView', { id: pausedId })))
  assert.deepEqual(pausedAfter, beforePaused, 'the paused schedule is untouched: ' + json({ before: beforePaused, after: pausedAfter }))
  assert.equal(pausedAfter.status, L03.scheduleStatus.paused, 'the paused schedule keeps its status')
  const endedAfter = JSON.parse(json(await call('l03ScheduleView', { id: endedId })))
  assert.deepEqual(endedAfter, beforeEnded, 'the ended schedule is untouched: ' + json({ before: beforeEnded, after: endedAfter }))
  assert.equal(endedAfter.status, L03.scheduleStatus.ended, 'the ended schedule keeps its status')
  const spyCalls = await call('l03SpyCalls', { from: 0 })
  assert.equal(spyCalls.length, 1, 'archiveSession called once: ' + json(spyCalls))
  assert.equal(spyCalls[0].sessionId, A, 'archiveSession names the task Session')
  assert.deepEqual(spyCalls[0].options, { stopActivity: true }, 'archiveSession called with stopActivity:true')
  assert.equal(spyCalls[0].argCount, 2, 'archiveSession(sessionId, options): ' + json(spyCalls[0]))
  assert.deepEqual(await call('l03ScheduleCalls', { from: scheduleMark }), [], 'the board made no manual schedule create/edit/run/delete call during archive')
  t.diagnostic('L03-CORE-5 native schedule views after archive: ' + json({ active: activeAfter, paused: pausedAfter.status, ended: endedAfter.status }))
})

// ================================================================= L03-CORE-6: no executable pending work after archive
test('L03-CORE-6 after the task Session is archived under a closing standing, a suspended parked inbox item and a queued board fact start no turn or model request and leave no inbox work; another task B still admits its own wake once', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('core6')
  const baseA = (await observe([A]))[A]
  const parked = marker('c6-parked')
  const injected = await call('l00Inject', { sessionId: A, marker: parked, sourceKind: 'schedule' })
  assert.deepEqual([injected.live, injected.injected], [true, true], 'precondition: a parked inbox item exists: ' + json(injected))
  assert.ok([...((await observe([A]))[A].nextTurn), ...((await observe([A]))[A].nextStep)].some((m) => m.text.includes(parked)), 'precondition: the parked item sits in the inbox')

  const closing = await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
  assert.deepEqual([closing.open, closing.closing], [false, true], 'preset: the task is closing (board state)')
  const withdrawn = await call('l00WithdrawInput', { taskId: taskA })
  assert.ok(!withdrawn.missing && withdrawn.error === undefined && withdrawn.value >= 1, 'the close suspends the parked inbox item: ' + json(withdrawn))
  assert.ok(![...((await observe([A]))[A].nextTurn), ...((await observe([A]))[A].nextStep)].some((m) => m.text.includes(parked)), 'the suspended item left the inbox')

  const fact = marker('c6-fact')
  assert.deepEqual(await call('l00Enqueue', { taskId: taskA, events: boardFact(taskA, fact, 'stale fact ' + fact) }), { ok: true }, 'a stale queued board fact is recorded for the closing task')

  const out = await archive({ taskId: taskA, sessionId: A })
  assert.deepEqual(out.value, { ok: true, taskId: taskA, sessionId: A, archived: true }, 'the task Session is archived: ' + json(out.value))
  assert.ok((await archived()).includes(A), 'the real archivedSessionIds lists A')

  // B positive control: the queue/driver still works for an open task.
  const bMark = marker('c6-b-wake')
  assert.deepEqual(await call('l00Enqueue', { taskId: taskB, events: boardFact(taskB, bMark, 'B wake ' + bMark) }), { ok: true }, 'B wake enqueued')
  const bRan = await until(async () => {
    const timeline = await timelineOf(B, [bMark])
    return timeline.filter((e) => e.type === 'user/message' && e.marks.includes(bMark)).length > 0 && carrying(await requestsOf(B), bMark).length > 0
  }, L03.budget.untilMs, L03.budget.pollMs)
  assert.ok(bRan, 'B admits and requests its own wake')
  assert.equal(carrying(await requestsOf(B), bMark).length, 1, 'B wake requested once')
  assert.equal(json(await requestsOf(A)).includes(parked), false, 'A never requests the parked marker')
  assert.equal(json(await requestsOf(A)).includes(fact), false, 'A never requests the stale fact')
  assert.equal((await requestsOf(A)).length, baseA.requests, 'A made no model request at all: ' + json({ before: baseA.requests, after: (await observe([A]))[A].requests }))
  await sleep(L03.budget.settleMs)
  const after = (await observe([A]))[A]
  assert.equal(after.requests, baseA.requests, 'still no A model request after settling')
  assert.equal(after.status === null || after.status === 'idle', true, 'A is idle or cold: ' + json(after.status))
  assert.ok(![...after.nextTurn, ...after.nextStep].some((m) => m.text.includes(parked) || m.text.includes(fact)), "no parked or stale item remains executable in A's inbox: " + json(after))
  const timeline = await timelineOf(A, [parked, fact])
  assert.equal(timeline.filter((e) => e.type === 'user/message' && e.marks.length > 0).length, 0, 'A admitted neither the parked item nor the stale fact: ' + json(timeline))
  t.diagnostic('L03-CORE-6 archived=' + (await archived()).includes(A) + ' A requests=' + after.requests + ' B ran=' + bRan)
})
