import assert from 'node:assert/strict'
import test from 'node:test'
import { createMigration } from '../src/wake-queue/migration.js'
import { durableQueue } from './recon-queue.mjs'

test('a plugin revoked while the migration waits for its writer cannot commit or clean up', async () => {
  const { queue, read } = durableQueue()
  let live = true
  let cleaned = false
  const migration = createMigration({ queue: {
    update(reduce) {
      return queue.update((...args) => {
        live = false
        return reduce(...args)
      })
    },
  } })
  const source = {
    name: 'revoked',
    collect() { live = true; return { events: [] } },
    cleanup() { cleaned = true },
    assertLive() { if (!live) throw new Error('revoked') },
  }
  await assert.rejects(migration.importSource(source), /revoked/)
  assert.equal(read().migration, null)
  assert.equal(cleaned, false)
})
