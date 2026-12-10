/**
 * The phone link's one listen step, shared by the LAN bind (./link.js) and the tunnel origin
 * (./tunnel-origin.js): both need the port the OS bound and a listen error as a rejection.
 */
import { diagnosticOf } from '../errors.js'
import { SERVER_EVENT } from '../mcp/oauth-web/constants.js'
import { LOG } from './constants.js'

/** Servers that already carry their lasting 'error' listener (a server may listen again after a close). */
const guarded = new WeakSet()

/**
 * Listens `server` on `port` (0: the OS picks) at `host`. Once it listens, a later server error (an
 * accept failure such as EMFILE) is logged by code instead of escaping as an uncaught 'error' event
 * that would take DSH down (the approval listener's rule, R-OA-20, oauth-web/listener.js).
 * @param logger - `{warn}`
 * @returns the bound port; rejects with the listen error (the server is then not listening)
 */
export const listenOn = (server, port, host, logger) => new Promise((resolve, reject) => {
  const failed = (error) => { server.off(SERVER_EVENT.listening, bound); reject(error) }
  const bound = () => {
    server.off(SERVER_EVENT.error, failed)
    if (!guarded.has(server)) {
      guarded.add(server)
      server.on(SERVER_EVENT.error, (error) => logger.warn(LOG.format, LOG.serverFailed, diagnosticOf(error)))
    }
    resolve(server.address().port)
  }
  server.once(SERVER_EVENT.error, failed)
  server.once(SERVER_EVENT.listening, bound)
  server.listen(port, host)
})
