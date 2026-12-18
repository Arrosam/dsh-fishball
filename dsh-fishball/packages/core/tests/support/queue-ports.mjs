import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'

const load = (name) => importBound(path.resolve(import.meta.dirname, '../../src/wake-queue', name + '.js'))

/**
 * Real queue and its sole driver, shared by in-process producer fixtures. `standing(target)` is the driver's Q04 lane
 * standing (main/index.js passes the recipients'); omitted, the driver's own default applies.
 */
export async function queuePorts({ ctx, storage, delaySeconds, timers, logger, activate, standing }) {
  const { openWakeStore } = await load('store')
  const { createWakeQueue } = await load('queue')
  const { createWakeDriver } = await load('driver')
  const { createDirectChannels } = await load('channels')
  const { createMigration } = await load('migration')
  const now = timers?.now ?? (() => Date.now())
  const queue = createWakeQueue({ store: await openWakeStore(ctx, storage), now, delaySeconds })
  const driver = createWakeDriver({ queue, now, timers, logger, activate, standing, isDirectInput: createDirectChannels().isDirect })
  const migration = createMigration({ queue })
  return { driver, queue, migration, async close() { driver.close(); await queue.close() } }
}
