/**
 * One HTTP listener on a loopback address, shared by the fakes and the browser's origins: an async
 * handler whose rejection destroys its response (never an unhandled rejection), `listen(port)` that can
 * be called again after `close()` (the same port: a peer that drops and comes back), and a `close()`
 * that ends kept-alive sockets so it never waits for a client.
 */
import http from 'node:http'

export const LOOPBACK = Object.freeze({ ipv4: '127.0.0.1', ipv6: '::1', anyPort: 0 })

export class LoopbackListener {
  #sockets = new Set()
  #port
  #listening = Promise.resolve()

  /** @param {(req, res) => Promise<unknown> | unknown} handler @param {string} [host] */
  constructor(handler, host = LOOPBACK.ipv4) {
    this.host = host
    this.server = http.createServer((req, res) => {
      Promise.resolve().then(() => handler(req, res)).catch(() => { try { res.destroy() } catch { /* gone */ } })
    })
    this.server.on('connection', (socket) => { this.#sockets.add(socket); socket.on('close', () => this.#sockets.delete(socket)) })
  }

  /** The port of the last successful listen. */
  get port() { return this.#port }

  /** Listen on `requested` (any free port by default); answers the port. */
  listen(requested = LOOPBACK.anyPort) {
    const listening = new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(requested, this.host, () => { this.server.off('error', reject); this.#port = this.server.address().port; resolve(this.#port) })
    })
    this.#listening = listening.catch(() => {})
    return listening
  }

  /** Stop listening and end every open connection; safe when not listening, and waits for a listen in flight. */
  async close() {
    await this.#listening
    return new Promise((resolve) => {
      for (const socket of this.#sockets) socket.destroy()
      if (!this.server.listening) return resolve()
      this.server.close(() => resolve())
    })
  }
}
