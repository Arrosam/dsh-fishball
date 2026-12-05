import { addAbortListener } from 'node:events'

/**
 * Settle with work() or reject with the signal's reason, whichever comes first. A stalled SDK or socket
 * call cannot outlive its deadline this way. onAbort runs on abort (a transport drops its connection);
 * work starts only after the listener is in place and the signal is re-checked.
 */
export async function abortRace(signal, work, onAbort) {
  signal.throwIfAborted()
  let listener
  try {
    return await new Promise((resolve, reject) => {
      listener = addAbortListener(signal, () => {
        onAbort?.()
        reject(signal.reason)
      })
      Promise.resolve().then(() => {
        signal.throwIfAborted()
        return work()
      }).then(resolve, reject)
    })
  } finally {
    listener?.[Symbol.dispose]()
  }
}
