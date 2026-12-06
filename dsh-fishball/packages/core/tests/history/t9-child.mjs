/**
 * The T9 child process (t9-fixtures.mjs spawnChild): mode lease holds the write lease of `sessionId` until released
 * (HT-INT-05); mode rotate holds the coordinator at a faults-port barrier and reports it, for SIGKILL (HT-KILL).
 */
import { T9, T9Home, T9Process, barrier, pointOf } from './t9-fixtures.mjs'

const spec = JSON.parse(process.env[T9.child.env])
const M = T9.child.message
const send = (msg) => process.send(msg)
process.on('disconnect', () => process.exit(1))

try {
  const home = T9Home.create(spec.root)
  if (spec.mode === T9.child.mode.lease) {
    const p = await T9Process.open(home, { coordinator: 'none' })
    const lease = await p.store.lease(spec.sessionId)
    process.on('message', async (msg) => {
      if (msg?.type !== M.release) return
      await lease.release()
      await p.close()
      send({ type: M.released })
      process.exit(0)
    })
    send({ type: M.held })
  } else {
    const match = spec.prefix ? pointOf(spec.point) : spec.point
    const hold = barrier(match, spec.phase, { occurrence: spec.occurrence ?? 1, onReach: async (arg) => send({ type: M.reached, arg, journal: await home.latest(), pointer: await home.pointer() }) })
    const p = await T9Process.open(home, { coordinator: 'rotation', faults: hold.faults })
    await p.ready()
  }
} catch (error) {
  send({ type: M.failed, error: String(error?.stack ?? error) })
  process.exit(1)
}
