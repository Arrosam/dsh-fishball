import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { decodeWakeSource, WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { queuePorts } from '../support/queue-ports.mjs'

export const connectorRefs = (message) => decodeWakeSource(message).filter(({ origin }) => origin === WAKE_ORIGIN.connector).map(({ ref }) => ref)
export const eventIdsOf = (message) => connectorRefs(message).map(({ eventId }) => eventId)

/** Unit and DSH worlds use the same source view, publication and deadline clock. */
export async function connectorDriver({ agent, ctx, storage, delaySeconds, timers, logger, activate }) {
  const { connectorSourceView } = await importBound(path.resolve(import.meta.dirname, '../../src/wake-queue/driver.js'))
  const { queue, driver, migration, close } = await queuePorts({ ctx, storage, delaySeconds, timers, logger,
    activate: async () => { const live = await activate(); driver.bind(live) },
  })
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
    close,
  }
}
