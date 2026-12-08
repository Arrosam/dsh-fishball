/** Loopback ports for the exposure cases: a free one, and ones another listener holds (or the OS refuses). */
import net from 'node:net'
import { once } from 'node:events'
import { LAUNCH_ARGS, PORT } from './constants.mjs'
import { scopeOf } from './world.mjs'

/** A bind the OS refuses: the port is in use, or a low port this user may not bind. */
export const REFUSED_BINDS = Object.freeze(['EADDRINUSE', 'EACCES'])

export const listen = (port, host = LAUNCH_ARGS.loopback) => {
  const server = net.createServer().listen(port, host)
  return Promise.race([once(server, 'listening').then(() => server), once(server, 'error').then(([error]) => { throw error })])
}
/** A loopback port nothing listens on: the OS picks one, then it is released. */
export async function freePort() {
  const server = await listen(PORT.zero)
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}
/**
 * A listener on `port` (default: one the OS picks), held until `release()` or the case ends. `refused`
 * is the OS's refusal when the bind itself is refused (EACCES for a low port), `release` then does nothing.
 */
export async function holdPort(t, port = PORT.zero) {
  let server
  try { server = await listen(port) } catch (error) {
    if (!REFUSED_BINDS.includes(error.code)) throw error
    return { port, refused: error.code, release: async () => {} }
  }
  let closed = false
  const release = async () => { if (!closed) { closed = true; await new Promise((resolve) => server.close(resolve)) } }
  scopeOf(t).defer(release)
  return { port: server.address().port, refused: null, release }
}
