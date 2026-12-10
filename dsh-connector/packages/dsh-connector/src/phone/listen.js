/**
 * The phone link's one listen step, shared by the LAN bind (./link.js) and the tunnel origin
 * (./tunnel-origin.js): both need the port the OS bound and a listen error as a rejection.
 */
import { SERVER_EVENT } from '../mcp/oauth-web/constants.js'

/**
 * Listens `server` on `port` (0: the OS picks) at `host`.
 * @returns the bound port; rejects with the listen error (the server is then not listening)
 */
export const listenOn = (server, port, host) => new Promise((resolve, reject) => {
  const failed = (error) => { server.off(SERVER_EVENT.listening, bound); reject(error) }
  const bound = () => { server.off(SERVER_EVENT.error, failed); resolve(server.address().port) }
  server.once(SERVER_EVENT.error, failed)
  server.once(SERVER_EVENT.listening, bound)
  server.listen(port, host)
})
