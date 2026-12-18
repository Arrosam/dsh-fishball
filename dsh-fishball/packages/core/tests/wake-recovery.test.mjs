import assert from 'node:assert/strict'
import { glob, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { WAKE_CLASS, WAKE_SOURCE } from 'fishball-shared/wake-source'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { NOTICE_WORLD as F } from './manager/notice-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

const FIXTURE = Object.freeze({
  name: 'fbtest-wake-recovery', extension: path.join(import.meta.dirname, 'manager', 'wake-recovery-world.mjs'),
  parked: 'parked', step: 'next-step',
  pastDefaultQuietWindowMs: 10_500,
  storage: '**/fishball_core_wake_queue.json', cases: ['canceled', 'admitted', 'interrupted'],
})

async function world(t) {
  const home = newHome(FIXTURE.name)
  let child
  t.after(async () => { try { await child?.stop() } finally { removeHome(home, FIXTURE.name) } })
  const boot = async () => (child = await bootCore(home, { extension: FIXTURE.extension, profileConfig: NATIVE_MANAGER }))
  return { home, boot, child: await boot() }
}

test('B2/M1 published core accepts loader-backed board and adapter rows', async (t) => {
  const { child } = await world(t)
  assert.deepEqual(await child.call('publishedCapabilities'), { open: true, setSource: true, registerAdapter: true })
})

// No shared manager has durable exclusive-origin evidence, even after seeing
// just one channel. Use fresh sessions, not four views of a mixed history.
for (const [label, registration, history] of [
  ['wrong kind', 'x', ['qq']],
  ['missing origin', 'qq', []],
  ['mixed channels', 'qq', ['matrix', 'qq']],
  ['owner', 'qq', [null]],
  ['matching history alone', 'qq', ['qq']],
]) test('CLR-AUTH real shared manager refuses adapter reset: ' + label, async (t) => {
  const { child } = await world(t)
  const { id: sessionId } = await child.call('ensure')
  assert.equal(await child.call('refusedReset', { sessionId, registration, history }), true)
})

async function preQueueDisk(home) {
  // Model the pre-upgrade disk: retain the real session log, not the new queue's
  // one-time empty migration stamp created when the fixture first booted core.
  const files = await Array.fromAsync(glob(FIXTURE.storage, { cwd: home }))
  assert.equal(files.length, 1)
  const file = path.join(home, files[0])
  await rename(file, file + '.pre-upgrade')
  return file
}

function input(id, source) {
  return { id, role: 'user', content: [{ type: 'text', text: id }], source }
}

test('F01 cold recovery retires only privately marked pending reminders in the DSH inbox', async (t) => {
  const { home, boot, child } = await world(t)
  const { id: sessionId } = await child.call('ensure')
  const L = WAKE_SOURCE.legacy
  const schedule = { kind: L.schedule }
  const stamped = (id, kind = schedule.kind) => input(id, { kind, [L.occurrenceField]: id })
  const admitted = stamped('fbr_history')
  const retiredStep = stamped('fbr_step')
  const retiredTurn = stamped('fbr_turn')
  const step = [input('fbr_owner', { kind: L.user }), input('fbr_native', schedule)]
  const turn = [stamped('fbr_wrong_kind', L.user), stamped('xfbr_other'), input('fbr_mismatch', retiredTurn.source)]
  await child.call('parkInbox', { sessionId, admitted, step: [...step, retiredStep], turn: [retiredTurn, ...turn] })
  await child.kill()
  await preQueueDisk(home)
  const restarted = await boot()
  assert.equal((await restarted.call('ensure')).id, sessionId)
  await sleep(FIXTURE.pastDefaultQuietWindowMs)
  const recovered = await restarted.call('restoredInbox', { sessionId })
  await restarted.call('managerTurn')
  const { history } = await restarted.call('restoredInbox', { sessionId })
  for (const expected of [admitted, ...step, ...turn]) {
    assert.deepEqual(history.filter(({ id }) => id === expected.id), [expected])
  }
  assert.deepEqual(history.filter(({ id }) => id === retiredStep.id || id === retiredTurn.id), [])
  assert.deepEqual(recovered, { step, turn, starts: 0, history: [admitted] })
})

// F02 (DESIGN §41.3): mail traces an earlier version left in the journal. Start-up ignores them: the ordinary
// pre-queue import below is unchanged, and none of them is imported, quarantined or queued.
const MAIL_KEY = F.mail.pluginId + ':fbtest-recovery-'
function mailTraces(sessionId) {
  const row = (suffix, fields) => ({ pluginId: F.mail.pluginId, dedupeKey: MAIL_KEY + suffix, text: MAIL_KEY + suffix, wake: true, ...fields })
  const message = (suffix) => ({ id: MAIL_KEY + suffix + '-id', role: 'user', content: [{ type: 'text', text: MAIL_KEY + suffix }], source: { kind: F.noticeKind, form: F.noticeForm, pluginId: F.mail.pluginId } })
  return [
    row('pending', { state: F.state.pending }),
    row('pre-queue', { state: F.state.pending, message: message('pre-queue') }),
    row('accepted', { state: F.state.accepted, message: message('accepted'), textHash: 'a'.repeat(64), sessionId }),
    { kind: F.mail.stopKind, sessionId, seq: 1, locked: true },
  ]
}

function legacy(id) {
  const source = { kind: F.noticeKind, form: 'plugin', pluginId: F.legacyId }
  const message = input(id, source)
  return { message, notificationId: id, dedupeKey: id, text: id, pluginId: F.legacyId, wake: true, state: F.state.accepted }
}

async function cutover(t, wake) {
  const { home, boot, child } = await world(t)
  const { id: sessionId } = await child.call('ensure')
  const rows = FIXTURE.cases.map(legacy)
  if (!wake) {
    rows.push(legacy(FIXTURE.parked))
    for (const row of rows) Object.assign(row, { holding: false, wake })
  }
  const journal = await child.call('legacyHistory', { sessionId, messages: rows.map(({ message }) => message),
    target: wake ? F.inbox : FIXTURE.step })
  await child.kill()
  const file = await preQueueDisk(home)
  await writeFile(journal, [...rows, ...mailTraces(sessionId)].map((entry) => JSON.stringify(entry) + '\n').join(''))
  const restarted = await boot()
  assert.equal((await restarted.call('ensure')).id, sessionId)
  const readQueue = async () => JSON.parse(await readFile(file, 'utf8')).global
  const state = await readQueue()
  const { mapping, quarantined } = state.migration.sources['notice-journal']
  assert.deepEqual(quarantined, [])
  assert.deepEqual(mapping.map(({ legacyId }) => legacyId), ['interrupted'])
  assert.equal(JSON.stringify(state).includes(MAIL_KEY), false, 'a mail journal trace was imported, quarantined or queued')
  return { boot, restarted, state, readQueue }
}

test('B3 cold start imports an interrupted claim but not cancellation or admission', async (t) => {
  await cutover(t, true)
})

test('B3 injected context: recover only the interrupted step, leave parked input to DSH, never arm a wake', async (t) => {
  const { boot, restarted, state, readQueue } = await cutover(t, false)
  assert.deepEqual(state.pending.map(({ key, class: kind, dueAtMs }) => [key, kind, dueAtMs]),
    [['interrupted', WAKE_CLASS.context, undefined]])
  await restarted.kill()
  await (await boot()).call('ensure')
  const again = await readQueue()
  assert.deepEqual(again.pending, state.pending)
  assert.deepEqual(again.migration, state.migration)
})
