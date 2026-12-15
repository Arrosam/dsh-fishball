import { createWakeQueue } from '../src/wake-queue/queue.js'
import { emptyQueueState } from '../src/wake-queue/store.js'

// Reopen against a JSON round trip: neither the prior driver nor its handoff map survives.
export function durableQueue() {
  let saved = emptyQueueState()
  const store = {
    read: () => saved,
    async commit(reduce) {
      const { state, value } = reduce(saved)
      saved = JSON.parse(JSON.stringify(state))
      return value
    },
    close() {},
  }
  const now = () => 0
  const open = () => createWakeQueue({ store, now, delaySeconds: now })
  return { queue: open(), open, now, read: store.read }
}
