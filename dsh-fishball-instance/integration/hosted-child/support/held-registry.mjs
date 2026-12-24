/**
 * loopbackRegistry behind a loopback server that can hold or refuse the tarball of one published
 * version, so two package runs on one profile certainly overlap. pnpm sees one registry: the
 * packument's tarball addresses follow the Host header, which is passed on unchanged.
 */
import http from 'node:http'
import path from 'node:path'
import { loopbackRegistry } from '@dsh-instance/test-helpers/folder-plugin'

/** What pnpm does not retry: a retried server error waits 10 s and more. */
const REFUSED = 404

export async function heldRegistry(packages) {
  const upstream = await loopbackRegistry(packages)
  const requested = []
  const gates = new Map()
  const tarballOf = (name, version) => {
    const { tarball } = packages.find(({ manifest }) => manifest.name === name && manifest.version === version)
    return '/-/' + path.basename(tarball)
  }
  const forward = (request, response) => {
    const { hostname, port } = new URL(upstream.url)
    const answer = http.request({ hostname, port, method: request.method, path: request.url, headers: request.headers, agent: false }, (from) => {
      response.writeHead(from.statusCode, from.headers)
      from.pipe(response)
    })
    answer.on('error', () => response.destroy())
    request.pipe(answer)
  }
  const server = http.createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, upstream.url).pathname)
    requested.push(pathname)
    const gate = gates.get(pathname)
    gate?.arrive()
    if (gate && !await gate.allowed) {
      response.writeHead(REFUSED, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: 'fbtest: refused' }))
    } else forward(request, response)
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/',
    /** How often the packument of `name`, or with `version` that tarball, was asked for. */
    asked: (name, version) => requested.filter((pathname) => pathname === (version ? tarballOf(name, version) : '/' + name)).length,
    /** Hold the tarball of `name`@`version`: `arrived` resolves at the first request; `answer(allowed)` serves or refuses it, then and later. */
    hold(name, version) {
      const gate = {}
      gate.arrived = new Promise((resolve) => { gate.arrive = resolve })
      gate.allowed = new Promise((resolve) => { gate.answer = resolve })
      gates.set(tarballOf(name, version), gate)
      return { arrived: gate.arrived, answer: gate.answer }
    },
    async close() {
      await new Promise((resolve) => { server.close(resolve); server.closeAllConnections() })
      await upstream.close()
    },
  }
}
