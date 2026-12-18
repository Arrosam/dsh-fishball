/**
 * A03's loopback endpoint (parent side, test data): one HTTP listener on 127.0.0.1 and a dynamic port that answers
 * every request with a new random value and keeps its own access log, in memory and as a JSON-lines file in a temp
 * workspace (independent of DSH: the oracle the task's outputs are compared with). It can be stopped and restored
 * on the same port, so a script that names the port meets a refused connection, then the endpoint again.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

export const ENDPOINT = Object.freeze({ host: '127.0.0.1', anyPort: 0, route: '/fbtest-a03/value', logFile: 'access.log', encoding: 'utf8', ok: 200, type: 'text/plain' })
const E = ENDPOINT

export class ValueEndpoint {
  #server = null
  #port = E.anyPort
  /** Every request answered, in order: {seq, method, url, value}. */
  requests = []
  /** @param {string} workspace - a temp folder the access log file is written in. */
  constructor(workspace) { this.logFile = path.join(workspace, E.logFile) }

  #answer = (req, res) => {
    const entry = { seq: this.requests.length + 1, method: req.method, url: req.url, value: randomUUID() }
    this.requests.push(entry)
    fs.appendFileSync(this.logFile, JSON.stringify(entry) + '\n')
    res.writeHead(E.ok, { 'content-type': E.type, connection: 'close' })
    res.end(entry.value)
  }

  get port() { return this.#port }
  get url() { return 'http://' + E.host + ':' + this.#port + E.route }
  get listening() { return this.#server !== null }

  /** Listen on `port` (a free one by default); answers the port. */
  async start(port = E.anyPort) {
    const server = http.createServer(this.#answer)
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, E.host, () => { server.off('error', reject); resolve() }) })
    this.#server = server
    this.#port = server.address().port
    return this.#port
  }
  /** Stop listening and end open connections (a later connect is refused). */
  async stop() {
    const server = this.#server
    if (!server) return
    this.#server = null
    server.closeAllConnections()
    await new Promise((resolve) => server.close(() => resolve()))
  }
  /** Listen again on the same port. */
  restore() { return this.start(this.#port) }
  /** The access log file's entries, in order. */
  logged() {
    if (!fs.existsSync(this.logFile)) return []
    return fs.readFileSync(this.logFile, E.encoding).split('\n').filter(Boolean).map((line) => JSON.parse(line))
  }
}
