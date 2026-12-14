import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { decodeWakeSource, WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { SUBJECT } from './constants.mjs'

const load = (name) => importBound(path.resolve(SUBJECT.dir, '../wake-queue', name + '.js'))
export const connectorRefs = (message) => decodeWakeSource(message).filter(({ origin }) => origin === WAKE_ORIGIN.connector).map(({ ref }) => ref)
export const eventIdsOf = (message) => connectorRefs(message).map(({ eventId }) => eventId)

/** Unit and DSH worlds use the same source view, publication and deadline clock. */
export async function connectorDriver({ agent, ctx, storage, delaySeconds, timers, logger, activate }) {
  const { openWakeStore } = await load('store')
  const { createWakeQueue } = await load('queue')
  const { createWakeDriver, connectorSourceView } = await load('driver')
  const { createDirectChannels } = await load('channels')
  const { createMigration } = await load('migration')
  const now = timers?.now ?? (() => Date.now())
  const queue = createWakeQueue({ store: await openWakeStore(ctx, storage), now, delaySeconds })
  const driver = createWakeDriver({ queue, now, timers, logger, isDirectInput: createDirectChannels().isDirect,
    activate: async () => { const live = await activate(); driver.bind(live); return live },
  })
  const migration = createMigration({ queue })
  return {
    enqueueWake: queue.enqueue, migration,
    async start(source, recover) {
      driver.registerSource(connectorSourceView(source))
      driver.prepare(agent)
      if (!activate) driver.bind(agent)
      await queue.replayOutcomes()
      await recover?.(migration)
      await driver.start()
    },
    async close() { driver.close(); await queue.close() },
  }
}
