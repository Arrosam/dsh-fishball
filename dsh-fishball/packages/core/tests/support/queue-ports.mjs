import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'

const load = (name) => importBound(path.resolve(import.meta.dirname, '../../src/wake-queue', name + '.js'))

/** Real queue and its sole driver, shared by in-process producer fixtures. */
export async function queuePorts({ ctx, storage, delaySeconds, timers, logger, activate }) {
  const { openWakeStore } = await load('store')
  const { createWakeQueue } = await load('queue')
  const { createWakeDriver } = await load('driver')
  const { createDirectChannels } = await load('channels')
  const { createMigration } = await load('migration')
  const now = timers?.now ?? (() => Date.now())
  const queue = createWakeQueue({ store: await openWakeStore(ctx, storage), now, delaySeconds })
  const driver = createWakeDriver({ queue, now, timers, logger, activate, isDirectInput: createDirectChannels().isDirect })
  const migration = createMigration({ queue })
  return { driver, queue, migration, async close() { driver.close(); await queue.close() } }
}
