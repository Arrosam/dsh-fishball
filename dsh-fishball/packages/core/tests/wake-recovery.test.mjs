import assert from 'node:assert/strict'
import { glob, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { MAIL_WORLD as F } from './manager/mail-wake-fixture.mjs'
import { bootCore, NATIVE_MANAGER } from './support/core-world.mjs'

const FIXTURE = Object.freeze({
  name: 'fbtest-wake-recovery', extension: path.join(import.meta.dirname, 'manager', 'wake-recovery-world.mjs'),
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

test('B3 cold start imports an interrupted claim but not cancellation or admission', async (t) => {
  const { home, boot, child } = await world(t)
  const { id: sessionId } = await child.call('ensure')
  const rows = FIXTURE.cases.map(legacy)
  const journal = await child.call('legacyHistory', { sessionId, messages: rows.map(({ message }) => message) })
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
  const state = JSON.parse(await readFile(file, 'utf8')).global
  const { mapping, quarantined } = state.migration.sources['notice-journal']
  assert.deepEqual(quarantined, [])
  assert.deepEqual(mapping.map(({ legacyId }) => legacyId), ['interrupted'])
})
