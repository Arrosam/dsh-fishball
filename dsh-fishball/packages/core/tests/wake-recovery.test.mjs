import assert from 'node:assert/strict'
import { glob, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { WAKE_CLASS } from 'fishball-shared/wake-source'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { MAIL_WORLD as F } from './manager/mail-wake-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

const FIXTURE = Object.freeze({
  name: 'fbtest-wake-recovery', extension: path.join(import.meta.dirname, 'manager', 'wake-recovery-world.mjs'),
  parked: 'parked', step: 'next-step',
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

function legacy(id) {
  const source = { kind: F.noticeKind, form: 'plugin', pluginId: F.legacyId }
  const message = { id, role: 'user', content: [{ type: 'text', text: id }], source }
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
  // Model the pre-upgrade disk: retain the real session log, not the new queue's
  // one-time empty migration stamp created when the fixture first booted core.
  const files = await Array.fromAsync(glob(FIXTURE.storage, { cwd: home }))
  assert.equal(files.length, 1)
  const file = path.join(home, files[0])
  await rename(file, file + '.pre-upgrade')
  await writeFile(journal, rows.map((entry) => JSON.stringify(entry) + '\n').join(''))
  const restarted = await boot()
  assert.equal((await restarted.call('ensure')).id, sessionId)
  const readQueue = async () => JSON.parse(await readFile(file, 'utf8')).global
  const state = await readQueue()
  const { mapping, quarantined } = state.migration.sources['notice-journal']
  assert.deepEqual(quarantined, [])
  assert.deepEqual(mapping.map(({ legacyId }) => legacyId), ['interrupted'])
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
