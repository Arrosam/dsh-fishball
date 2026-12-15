import assert from 'node:assert/strict'
import test from 'node:test'
import { format } from 'node:util'
import { createMigration } from '../src/wake-queue/migration.js'
import { durableQueue } from './recon-queue.mjs'

const name = 'notice-journal'
const reason = 'pending-request-key-unowned'
const legacyId = 'notification-1'
const key = 'fishball-core-pending-requests:other-session:7'
const source = (quarantined) => ({ name, collect: () => ({ events: [], quarantined }), cleanup() {} })
function diagnostics(queue, legacyKey) {
  const lines = []
  const logger = { warn: (...args) => lines.push(format(...args)) }
  return { lines, ...createMigration({ queue, logger, legacyKey }) }
}

test('operator sees a quarantined key, ID and reason once, without notice content or unrelated records', async () => {
  const { queue, read } = durableQueue()
  const { lines, importSource } = diagnostics(queue)
  const journal = source([{ legacyId, reason, key, summary: 'private summary' },
    { legacyId: 'private ID', reason: 'wake-invalid', key: 'private key' }])
  await importSource(journal)
  await importSource(journal)
  assert.deepEqual(read().migration.sources[name].quarantined[0], { legacyId, reason, key })
  assert.equal(lines.length, 1)
  for (const field of [legacyId, key, reason]) assert.ok(lines[0].includes(field))
  assert.doesNotMatch(lines[0], /private/)
  assert.deepEqual(queue.pending(), [])
})

for (const available of [true, false]) test('previously recorded quarantine: no recollection or drain, journal key available = ' + available, async () => {
  const { queue, open, read } = durableQueue()
  await createMigration({ queue }).importSource(source([{ legacyId, reason }]))
  const before = read()
  const { lines, importSource } = diagnostics(open(), (id) => id === legacyId && available ? key : undefined)
  await importSource({ name, collect: assert.fail, cleanup() {} })
  assert.equal(lines.length, 1)
  assert.ok(lines[0].includes(legacyId))
  assert.ok(lines[0].includes(reason))
  assert.equal(lines[0].includes(key), available)
  assert.deepEqual(read(), before)
})
