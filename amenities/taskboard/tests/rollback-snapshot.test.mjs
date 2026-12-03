// Black-box rollback cases: v2 file present (populated, empty, corrupt) or absent (normal v1).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { APPROVE, CODE, DSH, FAKE_CORE, FIXTURE, MODEL, MS_PER_SECOND, OWNER, POST_MEMO_KEYS, POST_TASK_KEYS, ROUTE, STATUS, STORE, TARGET, WAIT } from './system/constants.mjs'
import { Taskboard, pick, worldOptions } from './system/world.mjs'

const SNAPSHOT = Object.freeze({
  domain: 'fishball_task_scopes_v2',
  unitVersion: 1,
  revision: 23,
  storedZone: 'UTC',
  staleId: FIXTURE.oldId(1),
  parentId: FIXTURE.oldId(2),
  childId: FIXTURE.oldId(3),
  reviewId: FIXTURE.oldId(4),
  wakeId: FIXTURE.oldId(5),
  doneId: FIXTURE.oldId(6),
  watchingId: FIXTURE.oldId(7),
  watchingStatus: 'watching',
  bindingId: 'b_fbtest-rollback',
  closedBindingId: 'b_fbtest-rollback-closed',
  expiredPeriod: 1,
  corrupt: '{ "unit":',
})
const tzQuery = '?' + new URLSearchParams({ [ROUTE.tzParam]: FIXTURE.tz })
const options = { timeout: WAIT.testMs }
const stamp = { createdAt: FIXTURE.stamp, updatedAt: FIXTURE.stamp }
const task = (id, title, extra = {}) => ({
  id, parentId: null, title, note: '', status: STATUS.todo, progress: FIXTURE.startProgress, version: 1, ...stamp, ...extra,
})
const legacyTask = task(SNAPSHOT.staleId, 'v1-only task')
const memo = { id: FIXTURE.oldMemoId, text: FIXTURE.oldMemo, ...stamp }
const doc = (extra = {}) => ({
  revision: FIXTURE.oldRevision, tasks: [], memos: [], bindings: [], routines: {}, wakes: {}, stops: null,
  heldStop: null, outbox: [], receipts: [], paused: null, updater: { model: null }, timeZone: SNAPSHOT.storedZone,
  imported: null, cutover: { state: 'empty', at: FIXTURE.stamp }, cutoverBlocked: null, activity: {}, ...extra,
})
const unit = (name, global) => JSON.stringify({ unit: { name, version: SNAPSHOT.unitVersion }, global, tables: {} }, null, 2) + '\n'
const sortedTasks = (tasks) => tasks.map((value) => pick(value, POST_TASK_KEYS)).sort((a, b) => a.id.localeCompare(b.id))
const sortedMemos = (memos) => memos.map((value) => pick(value, POST_MEMO_KEYS)).sort((a, b) => a.id.localeCompare(b.id))

function persisted(file) {
  const { ino, mtimeNs } = fs.statSync(file, { bigint: true })
  return { ino, mtimeNs, bytes: fs.readFileSync(file) }
}

async function boot(t, v2Bytes) {
  const label = 'tb-rollback'
  const home = newHome(label)
  let world
  t.after(async () => {
    try { await world?.stop() } finally { removeHome(home, label) }
  })
  const storages = path.join(home, DSH.storagesDir)
  fs.mkdirSync(storages)
  const v1File = path.join(storages, STORE.domain + DSH.json)
  const v2File = path.join(storages, SNAPSHOT.domain + DSH.json)
  const seeded = v2Bytes === undefined ? [] : [v1File, v2File]
  if (seeded.length) {
    fs.writeFileSync(v1File, unit(STORE.domain, doc({ tasks: [legacyTask] })))
    fs.writeFileSync(v2File, v2Bytes)
  }
  let before = seeded.map(persisted)
  const start = async () => {
    world = await bootWorld(home, worldOptions())
    const tb = new Taskboard(world)
    await tb.startManager()
    return tb
  }
  const restartWith = async (bytes) => {
    await world.stop()
    world = undefined
    fs.writeFileSync(v2File, bytes)
    before = seeded.map(persisted)
    return start()
  }
  return { tb: await start(), restartWith, v2File, assertUntouched: () => assert.deepEqual(seeded.map(persisted), before, 'no board rewrite since before boot') }
}

function assertSnapshot(board, stored) {
  assert.equal(board.readOnly, true)
  assert.equal(board.revision, stored.revision)
  assert.deepEqual(sortedTasks(board.tasks), sortedTasks(stored.tasks))
  assert.deepEqual(sortedMemos(board.memos), sortedMemos(stored.memos))
  for (const key of ['archivedRoutines', 'routines', 'outbox']) assert.ok(!Object.hasOwn(board, key), 'no board ' + key)
  for (const value of board.tasks) {
    for (const key of ['block', 'review', 'watching', 'work', 'actions', 'routine']) assert.ok(!Object.hasOwn(value, key), 'no task ' + key)
    const bindings = stored.bindings.filter((binding) => binding.taskId === value.id && binding.endedAt === null)
    const sessionKeys = ['bindingId', 'targetId', 'endpointEpoch', 'sessionId', 'title']
    assert.deepEqual(value.sessions.map((session) => pick(session, sessionKeys)), bindings.map((binding) => pick(binding, sessionKeys)))
    for (const session of value.sessions) assert.ok(!Object.hasOwn(session, 'work'), 'no binding work')
  }
}

function assertUnavailable(response) {
  assert.deepEqual([response.status, response.json?.code], [ROUTE.status.unavailable, CODE.unavailable], response.text)
}

test('rollback projects the complete v2 board without writes or actions', options, async (t) => {
  const work = { assignmentId: FAKE_CORE.assignment }
  const block = { id: 'b_fbtest-block', reason: 'await child', hook: { kind: 'task', taskId: SNAPSHOT.childId } }
  const review = { id: 'r_fbtest-review', createdAt: FIXTURE.stamp, resultSummary: 'result', whatToReview: 'review this', work }
  const binding = {
    bindingId: SNAPSHOT.bindingId, taskId: SNAPSHOT.childId, targetId: TARGET.a.targetId,
    endpointEpoch: TARGET.a.endpointEpoch, sessionId: FIXTURE.remoteSession(), title: FIXTURE.remoteTitle,
    attachedAt: FIXTURE.stamp, endedAt: null, endReason: null, work,
  }
  const expired = {
    maxWakesPerDay: null, minIntervalSeconds: null, durationSeconds: FIXTURE.routineSeconds,
    startAt: FIXTURE.stamp, expiresAt: FIXTURE.stamp + FIXTURE.routineSeconds * MS_PER_SECOND, period: SNAPSHOT.expiredPeriod,
  }
  const stored = doc({
    revision: SNAPSHOT.revision,
    tasks: [
      task(SNAPSHOT.parentId, 'v2 parent', { status: STATUS.blocked, progress: FIXTURE.progress, block }),
      task(SNAPSHOT.childId, 'v2 child', { parentId: SNAPSHOT.parentId, status: STATUS.inProgress, progress: FIXTURE.oldProgress, watching: true, note: FIXTURE.noteAppend }),
      task(SNAPSHOT.reviewId, 'v2 awaiting review', { status: STATUS.awaitingReview, progress: FIXTURE.otherProgress, review }),
      task(SNAPSHOT.wakeId, 'v2 wake candidate', { status: STATUS.inProgress }),
      task(SNAPSHOT.doneId, 'v2 completed', { status: STATUS.done, progress: FIXTURE.fullProgress }),
      task(SNAPSHOT.watchingId, 'v2 watching', { status: SNAPSHOT.watchingStatus, watching: true }),
    ],
    memos: [memo],
    bindings: [binding, { ...binding, bindingId: SNAPSHOT.closedBindingId, endedAt: FIXTURE.stamp, endReason: 'detached' }],
    routines: { [SNAPSHOT.wakeId]: expired }, archivedRoutines: { [SNAPSHOT.doneId]: expired },
    outbox: [{ noticeId: 'n_fbtest-rollback', taskIds: [SNAPSHOT.wakeId], text: 'do not replay', wake: true }],
    updater: { model: MODEL },
  })
  const { tb, assertUntouched } = await boot(t, unit(SNAPSHOT.domain, stored))
  const first = await tb.get(ROUTE.board)
  assert.equal(first.status, ROUTE.status.ok, first.text + '\n' + (await tb.rowProblems()).join('\n'))
  assertSnapshot(first.json, stored)
  assertUntouched()

  // A timezone GET writes on v1. The v2 snapshot must not, even when asked for a different zone.
  assertSnapshot(await tb.board(tzQuery), stored)
  const frame = await tb.call('coreFrame', { topic: FAKE_CORE.topic })
  assert.equal(frame?.managerSessionId, tb.manager)
  assertSnapshot(frame.board, stored)
  assertUntouched()

  const mutation = { taskId: SNAPSHOT.reviewId, expectedVersion: 1 }
  for (const [route, payload] of [
    [APPROVE.route, mutation], [ROUTE.drop, mutation], [ROUTE.settings, { resume: true }],
    [ROUTE.reopen, { ...mutation, taskId: SNAPSHOT.doneId, instruction: OWNER.instruction('rollback') }],
  ]) assertUnavailable(await tb.post(route, payload))

  await tb.sessions(TARGET.a, [{ sessionId: binding.sessionId, title: binding.title, running: false }])
  await tb.call('coreTurnFinished', {
    target: TARGET.a, sessionId: binding.sessionId, outcome: FAKE_CORE.outcome.completed,
    text: FIXTURE.prose, eventId: FIXTURE.eventId(), turnId: FIXTURE.turnId(), sequence: 1,
  })
  await tb.ownerTurn()
  assertSnapshot(await tb.board(), stored)
  assertUntouched()
  assert.deepEqual(await tb.notices(), [])
  assert.equal(await tb.call('updaterCallCount'), 0)
  assert.deepEqual((await tb.call('coreBridgeCalls')).filter(({ op }) => op !== FAKE_CORE.sessionsList), [])
})

test('rollback uses an authoritative empty v2 snapshot, then reads new data on restart', options, async (t) => {
  const empty = doc({ revision: SNAPSHOT.revision })
  const { tb, restartWith, assertUntouched } = await boot(t, unit(SNAPSHOT.domain, empty))
  assertSnapshot(await tb.board(), empty)
  assertUntouched()

  const next = doc({ revision: empty.revision + 1, tasks: [task(SNAPSHOT.childId, 'v2 task after restart')] })
  const restarted = await restartWith(unit(SNAPSHOT.domain, next))
  assertSnapshot(await restarted.board(), next)
  assertUntouched()
})

test('rollback does not fall back to a stale v1 board if v2 is corrupt', options, async (t) => {
  const { tb, assertUntouched } = await boot(t, SNAPSHOT.corrupt)
  assertUnavailable(await tb.get(ROUTE.board + tzQuery))
  assertUntouched()
})

test('without a v2 file the v1 board keeps its normal read and write behavior', options, async (t) => {
  const { tb, v2File } = await boot(t)
  const id = await tb.addOne(legacyTask.title)
  const expected = { ...legacyTask, id }
  const initial = await tb.board()
  assert.notEqual(initial.readOnly, true)
  assert.deepEqual(sortedTasks(initial.tasks), sortedTasks([expected]))
  const withZone = await tb.board(tzQuery)
  assert.deepEqual(sortedTasks(withZone.tasks), sortedTasks([expected]))
  assert.equal(withZone.timeZone, FIXTURE.tz)
  assert.equal((await tb.board()).timeZone, FIXTURE.tz)
  const dropped = await tb.post(ROUTE.drop, { taskId: id, expectedVersion: expected.version })
  assert.equal(dropped.status, ROUTE.status.ok, dropped.text)
  assert.deepEqual(sortedTasks((await tb.board()).tasks), sortedTasks([{ ...expected, status: STATUS.dropped }]))
  assert.equal(fs.existsSync(v2File), false)
})
