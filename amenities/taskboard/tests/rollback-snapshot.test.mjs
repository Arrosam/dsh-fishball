// Black-box rollback migration on a throwaway DSH home using its default JSON backend.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { CODE, DSH, FAKE_CORE, FIXTURE, OWNER, POST_MEMO_KEYS, POST_TASK_KEYS, ROUTE, SESSION_STATE, STATUS, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { assertStopThenRelease, bodyOf, drop, dropAnswer, reopen, reopenBodyOf, sessionOps } from './system/owner.mjs'
import { BINDING, DESTINATION, EMPTY_SOURCE, MEMO, MIGRATION, SOURCE, TASK, unitBytes } from './system/rollback-fixture.mjs'
import { Taskboard, connected, failed, pick, worldOptions } from './system/world.mjs'

const FILE = Object.freeze({
  label: 'tb-rollback', backupPrefix: '.rollback-', dirReadOnly: 0o500, dirWritable: 0o700, probe: 'backup-permission-probe',
  backupSuffix: /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d\.\d{3}Z)-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.bak$/i,
})
const options = { timeout: WAIT.testMs }
const domains = [MIGRATION.v1, MIGRATION.v2]
const sourceBytes = unitBytes(MIGRATION.v2, SOURCE)
const destinationBytes = unitBytes(MIGRATION.v1, DESTINATION)
const sortedById = (values, keys) => values.map((value) => pick(value, keys)).sort((a, b) => a.id.localeCompare(b.id))
const bindingKeys = ['bindingId', 'targetId', 'endpointEpoch', 'sessionId', 'title']
const bindingRef = (item) => pick(item, bindingKeys)
const listed = (item, running = false) => ({ sessionId: item.sessionId, title: item.title, running })

function persisted(file) {
  const { ino, mtimeNs } = fs.statSync(file, { bigint: true })
  return { ino, mtimeNs, bytes: fs.readFileSync(file) }
}

function fixture(t, { v1 = destinationBytes, v2 = sourceBytes } = {}) {
  const home = newHome(FILE.label)
  const storages = path.join(home, DSH.storagesDir)
  const file = (domain) => path.join(storages, domain + DSH.json)
  const store = () => JSON.parse(fs.readFileSync(file(MIGRATION.v1), 'utf8')).global
  const backups = () => fs.readdirSync(storages).filter((entry) => domains.some((domain) => entry.startsWith(domain + DSH.json + FILE.backupPrefix))).sort()
  let world
  async function stop() { await world?.stop(); world = undefined }
  t.after(async () => {
    try { await stop() } finally { removeHome(home, FILE.label) }
  })
  fs.mkdirSync(storages)
  for (const [domain, bytes] of [[MIGRATION.v1, v1], [MIGRATION.v2, v2]]) {
    if (bytes !== null) fs.writeFileSync(file(domain), bytes)
  }
  const read = (domain) => fs.existsSync(file(domain)) ? persisted(file(domain)) : null
  const before = new Map(domains.map((domain) => [domain, read(domain)]))
  const assertUnchanged = (...expected) => {
    for (const domain of expected) assert.deepEqual(read(domain), before.get(domain), domain + ' has not been rewritten')
  }
  const assertBackups = (startedAt, finishedAt) => {
    const names = backups()
    assert.equal(names.length, [...before.values()].filter(Boolean).length)
    for (const [domain, original] of before) {
      const prefix = domain + DSH.json + FILE.backupPrefix
      const matches = names.filter((name) => name.startsWith(prefix))
      assert.equal(matches.length, original ? 1 : 0, domain + ' backup count')
      if (!original) continue
      const match = FILE.backupSuffix.exec(matches[0].slice(prefix.length))
      assert.ok(match, 'backup filename records an ISO timestamp and UUID: ' + matches[0])
      const at = Date.parse(match.slice(1).join(':'))
      assert.ok(startedAt <= at && at <= finishedAt, 'backup timestamp belongs to this startup: ' + matches[0])
      assert.deepEqual(fs.readFileSync(path.join(storages, matches[0])), original.bytes, domain + ' backup holds the input bytes')
    }
  }
  async function boot(manager) {
    world = await bootWorld(home, worldOptions({ env: manager ? { [FAKE_CORE.managerEnv]: manager } : {} }))
    return new Taskboard(world)
  }
  return { storages, file, store, backups, assertBackups, assertUnchanged, boot, stop }
}

function assertCommit(doc, startedAt, finishedAt, source, oldRevision) {
  assert.equal(doc.rollbackMigration?.sourceRevision, source.revision)
  const at = doc.rollbackMigration?.at
  assert.ok(Number.isSafeInteger(at) && startedAt <= at && at <= finishedAt, 'marker records when migration ran')
  assert.equal(doc.revision, Math.max(source.revision, oldRevision) + 1)
  assert.deepEqual(doc.tasks.map(({ id }) => id).sort(), source.tasks.map(({ id }) => id).sort(), 'marker and replacement board are both persisted')
}

function assertMapped(board) {
  const { parent, watching } = TASK
  const expectedTasks = SOURCE.tasks.map((task) => {
    if (task === parent) return { ...parent, note: parent.note + '\n\nTask Board v2 block: ' + MIGRATION.blockReason }
    if (task === watching) return { ...watching, status: STATUS.blocked, note: watching.note + '\n\nTask Board v2: Watching.' }
    return task
  })
  assert.notEqual(board.readOnly, true)
  assert.deepEqual(sortedById(board.tasks, POST_TASK_KEYS), sortedById(expectedTasks, POST_TASK_KEYS))
  assert.deepEqual(sortedById(board.memos, POST_MEMO_KEYS), sortedById([MEMO], POST_MEMO_KEYS))
}

async function assertAvailable(tb) {
  const response = await tb.get(ROUTE.board)
  assert.equal(response.status, ROUTE.status.ok, response.text + '\n' + (await tb.rowProblems()).join('\n'))
  return response.json
}

function assertUnavailable(response) {
  assert.deepEqual([response.status, response.json?.code], [ROUTE.status.unavailable, CODE.unavailable], response.text)
}

async function assertNotReplayed(tb) {
  assert.ok(!(await tb.notices()).some(({ text }) => text.includes(MIGRATION.oldWakeText)), 'the v2 outbox is not replayed')
  assert.equal(await tb.call('updaterCallCount'), 0)
  assert.deepEqual((await tb.call('coreBridgeCalls')).filter(({ op }) => op !== FAKE_CORE.sessionsList), [], 'migration makes no session mutations')
}

test('startup backs up both originals and atomically commits the converted editable board', options, async (t) => {
  const setup = fixture(t)
  // The old open descriptor must still read the original bytes, not the new document written in place.
  const fd = fs.openSync(setup.file(MIGRATION.v1), 'r')
  t.after(() => fs.closeSync(fd))
  const startedAt = Date.now()
  const tb = await setup.boot()
  const board = await assertAvailable(tb)
  const finishedAt = Date.now()
  const committed = setup.store()
  assertCommit(committed, startedAt, finishedAt, SOURCE, DESTINATION.revision)
  setup.assertBackups(startedAt, finishedAt)
  setup.assertUnchanged(MIGRATION.v2)
  assert.deepEqual(fs.readFileSync(fd), destinationBytes)
  assertMapped(board)
  assertMapped(committed)
  assert.deepEqual(committed.memos, [MEMO])
  assert.deepEqual(board.paused, MIGRATION.pause)
  assert.equal(board.tasks.find(({ id }) => id === TASK.todo.id).hold, true)
  for (const task of committed.tasks) {
    const original = SOURCE.tasks.find(({ id }) => id === task.id)
    const changed = [TASK.parent.id, TASK.watching.id].includes(task.id)
    assert.equal(task.createdAt, original.createdAt)
    assert.equal(task.version, original.version + Number(changed))
    assert.equal(task.updatedAt, changed ? committed.rollbackMigration.at : original.updatedAt)
  }
  assert.equal(Object.hasOwn(committed, 'routines'), false, 'obsolete routine state is not carried forward')
  assert.deepEqual(committed.wakes, {}, 'active wake receipts are reset')
  assert.deepEqual(committed.outbox, [])
  for (const key of ['archivedRoutines', 'reminders', 'watches']) assert.equal(Object.hasOwn(committed, key), false, key + ' not copied')
  for (const task of committed.tasks) {
    for (const key of ['block', 'review', 'watching']) assert.equal(Object.hasOwn(task, key), false, key + ' not copied')
  }
  assert.deepEqual(committed.bindings.map(({ bindingId }) => bindingId).sort(),
    [BINDING.managed, BINDING.missing, BINDING.oldEpoch, BINDING.disconnected].map(({ bindingId }) => bindingId).sort(),
    'invalid, ended, and closed-task bindings never enter v1')
  assert.ok(committed.bindings.every((binding) => !Object.hasOwn(binding, 'work')), 'v2 work is not copied')

  // Populate the synthetic inventory before naming the manager; an empty successful inventory is proof of staleness.
  await tb.sessions(TARGET.a, [listed(BINDING.managed, true), listed(BINDING.ended), listed(BINDING.closedTask)])
  await tb.startManager()
  await tb.call('coreTargets', { targets: [connected(TARGET.a), failed(TARGET.b)] })
  const child = await tb.taskWhen(TASK.child.id, (value) => value.sessions.length === 1 && value.sessions[0].state === SESSION_STATE.running,
    'only the currently managed session survives same-epoch listing and newer-epoch reconciliation')
  assert.deepEqual(child.sessions.map(bindingRef), [bindingRef(BINDING.managed)])
  const review = await tb.task(TASK.review.id)
  assert.deepEqual(review.sessions.map(bindingRef), [bindingRef(BINDING.disconnected)], 'a disconnected target is not proof of staleness')
  assert.equal(review.sessions[0].state, SESSION_STATE.unknown)
  await assertNotReplayed(tb)
  const mark = await tb.call('coreBridgeCount')
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, child.id)), child.id)
  assert.equal(outcomes.get(BINDING.managed.sessionId)?.outcome, OWNER.outcome.detached)
  assert.deepEqual(await sessionOps(tb, mark), [], 'inventory verification alone cannot authorize Stop or Release')
  assert.deepEqual((await tb.task(child.id)).sessions, [])
  setup.assertUnchanged(MIGRATION.v2)
})

test('normal add, update, attach, drop and reopen survive a reload without replaying v2', options, async (t) => {
  const setup = fixture(t, { v2: unitBytes(MIGRATION.v2, { ...SOURCE, paused: null, bindings: [BINDING.managed] }) })
  const startedAt = Date.now()
  const tb = await setup.boot()
  await assertAvailable(tb)
  await tb.sessions(TARGET.a, [listed(BINDING.managed, true)])
  await tb.startManager()
  const title = 'Added under the migrated parent'
  const { created: [{ id }] } = await tb.ok(TOOL.add, { parentId: TASK.parent.id, tasks: [{ title }] })
  const note = 'Edited after startup migration'
  await tb.ok(TOOL.update, { id: TASK.child.id, progress: FIXTURE.otherProgress, note })
  const attachedId = TASK.child.id
  await tb.attach(attachedId, BINDING.managed.sessionId, TARGET.a.targetId)
  const attached = await tb.task(attachedId)
  assert.deepEqual(attached.sessions.map(bindingRef), [bindingRef(BINDING.managed)], 'reattach confirms without duplicating the binding')
  const mark = await tb.call('coreBridgeCount')
  const outcomes = dropAnswer(await drop(tb, await bodyOf(tb, attachedId)), attachedId)
  assert.equal(outcomes.get(BINDING.managed.sessionId)?.outcome, OWNER.outcome.released)
  assertStopThenRelease(await sessionOps(tb, mark), BINDING.managed.sessionId)
  const closed = await tb.task(attachedId)
  assert.deepEqual([closed.status, closed.sessions], [STATUS.dropped, []])
  const reopened = await reopen(tb, await reopenBodyOf(tb, attachedId))
  assert.equal(reopened.status, ROUTE.status.ok, reopened.text)
  const expected = await tb.task(attachedId)
  assert.deepEqual([expected.status, expected.sessions], [STATUS.todo, []])
  const before = setup.store()
  assert.equal(before.rollbackMigration?.sourceRevision, SOURCE.revision, 'ordinary writes retain the marker')
  const backupNames = setup.backups()
  const latest = await tb.board()
  await setup.stop()

  const reloaded = await setup.boot(tb.manager)
  await reloaded.startManager(tb.manager)
  const board = await assertAvailable(reloaded)
  assert.equal(board.revision, latest.revision)
  assert.deepEqual(pick(await reloaded.task(id), ['parentId', 'title', 'status']), { parentId: TASK.parent.id, title, status: STATUS.todo })
  const edited = await reloaded.task(attachedId)
  assert.deepEqual(edited, expected)
  assert.deepEqual(pick(edited, ['progress', 'note']), { progress: FIXTURE.otherProgress, note })
  assert.deepEqual(setup.store().rollbackMigration, before.rollbackMigration)
  assert.deepEqual(setup.backups(), backupNames, 'no second backup on reload')
  setup.assertBackups(startedAt, Date.now())
  setup.assertUnchanged(MIGRATION.v2)
})

test('an authoritative empty v2 board replaces stale v1 and advances over its higher revision', options, async (t) => {
  const old = { ...DESTINATION, revision: SOURCE.revision + DESTINATION.revision }
  const setup = fixture(t, { v1: unitBytes(MIGRATION.v1, old), v2: unitBytes(MIGRATION.v2, EMPTY_SOURCE) })
  const startedAt = Date.now()
  const board = await assertAvailable(await setup.boot())
  const finishedAt = Date.now()
  assertCommit(setup.store(), startedAt, finishedAt, EMPTY_SOURCE, old.revision)
  assert.deepEqual([board.tasks, board.memos], [[], []])
  setup.assertBackups(startedAt, finishedAt)
  setup.assertUnchanged(MIGRATION.v2)
})

test('without an old v1 file rollback creates v1 and backs up only v2', options, async (t) => {
  const setup = fixture(t, { v1: null })
  const startedAt = Date.now()
  const board = await assertAvailable(await setup.boot())
  const finishedAt = Date.now()
  assertCommit(setup.store(), startedAt, finishedAt, SOURCE, 0)
  assertMapped(board)
  setup.assertBackups(startedAt, finishedAt)
  setup.assertUnchanged(MIGRATION.v2)
})

test('without a v2 file the existing v1 board stays editable and is not migrated', options, async (t) => {
  const setup = fixture(t, { v2: null })
  const tb = await setup.boot()
  const board = await assertAvailable(tb)
  assert.deepEqual(sortedById(board.tasks, POST_TASK_KEYS), sortedById([TASK.stale], POST_TASK_KEYS))
  assert.equal(setup.store().rollbackMigration ?? null, null)
  await tb.startManager()
  const id = await tb.addOne('Normal v1 edit')
  assert.equal((await tb.task(id)).status, STATUS.todo)
  assert.deepEqual(setup.backups(), [])
  setup.assertUnchanged(MIGRATION.v2)
})

const sourceWithParent = (parentId) => ({ ...SOURCE, tasks: SOURCE.tasks.map((task) => task === TASK.parent ? { ...task, parentId } : task) })
const invalidSources = [
  ['truncated JSON', Buffer.from('{ "unit":')],
  ['wrong DSH unit version', unitBytes(MIGRATION.v2, SOURCE, { name: MIGRATION.v2, version: MIGRATION.unitVersion + 1 })],
  ['malformed persisted board', unitBytes(MIGRATION.v2, { ...SOURCE, tasks: {} })],
  ['a dangling parent', unitBytes(MIGRATION.v2, sourceWithParent(TASK.stale.id))],
  ['a parent cycle', unitBytes(MIGRATION.v2, sourceWithParent(TASK.child.id))],
  ['a blocked cutover diagnostic', unitBytes(MIGRATION.v2, { ...EMPTY_SOURCE, cutoverBlocked: { why: 'unreadable', at: FIXTURE.stamp } })],
]
async function assertFailedClosed(setup) {
  const tb = await setup.boot()
  assertUnavailable(await tb.get(ROUTE.board))
  assertUnavailable(await drop(tb, { taskId: TASK.stale.id, expectedVersion: TASK.stale.version }))
  await setup.stop()
  setup.assertUnchanged(...domains)
}
for (const [description, bytes] of invalidSources) {
  test('a v2 source with ' + description + ' fails closed without changing either original', options, async (t) => {
    const setup = fixture(t, { v2: bytes })
    await assertFailedClosed(setup)
    assert.deepEqual(setup.backups(), [])
  })
}

test('failure to create a backup fails closed and does not commit v1', options, async (t) => {
  const setup = fixture(t)
  fs.chmodSync(setup.storages, FILE.dirReadOnly)
  try {
    // Probe below the same throwaway directory. Elevated users/filesystems may bypass mode bits.
    const probe = path.join(setup.storages, FILE.probe)
    try {
      fs.writeFileSync(probe, '')
      t.skip('test user can write to a read-only directory')
      return
    } catch (error) {
      assert.ok(['EACCES', 'EPERM'].includes(error.code), String(error))
    }
    await assertFailedClosed(setup)
    assert.deepEqual(setup.backups(), [])
  } finally {
    fs.chmodSync(setup.storages, FILE.dirWritable)
  }
})
