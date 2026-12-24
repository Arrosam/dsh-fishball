/**
 * What the child's own Plugins page does, from outside: DSH's remote calls on the child's plugin manager
 * over HTTP, as the admitted browser sends them (dsh-client-connection's `client-request` envelope on
 * /api/<service>/<method>), and small folder plugins that each serve a route of their own.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { FOLDER_PLUGIN, rowOf, writeFolderPlugin } from '@dsh-instance/test-helpers/folder-plugin'
import { caseSignal, stage, testFetch } from './deadline.mjs'
import { HTTP, admitChild, show } from './hosted-child.mjs'

const RPC = Object.freeze({ type: 'client-request', path: (method) => '/api/' + method, manager: 'pluginManager/', json: 'application/json' })

/** POST without fetch's 300 s header limit; a pnpm run answers only when it ends. */
const post = (origin, pathname, cookie, body) => new Promise((resolve, reject) => {
  const payload = JSON.stringify(body)
  const request = http.request(new URL(pathname, origin), {
    method: 'POST', agent: false, signal: caseSignal(),
    headers: { cookie, origin, 'sec-fetch-site': 'same-origin', 'content-type': RPC.json, 'content-length': Buffer.byteLength(payload) },
  }, (response) => {
    let text = ''
    response.on('error', reject)
    response.setEncoding('utf8').on('data', (chunk) => { text += chunk }).on('end', () => resolve({ status: response.statusCode, text }))
  })
  request.on('error', reject)
  request.end(payload)
})

/** `call(method, args)` on the plugin manager of the DSH at `origin`, the child's or the main one, as its signed-in page calls it. */
export const managerCall = ({ origin, cookie }) => (name, args = {}) => stage('plugin manager ' + name, async () => {
  const method = RPC.manager + name
  const { status, text } = await post(origin, RPC.path(method), cookie, { type: RPC.type, rpcId: randomUUID(), method, payload: { args } })
  if (status !== HTTP.ok) throw new Error(method + ' answered ' + status + ': ' + text)
  const { result } = JSON.parse(text)
  if (result.ok !== true) throw new Error(method + ' failed: ' + show(result.error))
  return result.value
})

/** The admitted child page: `call(method, args)` on the child's plugin manager answers its value; `answer(name)` is what plugin `name` serves. */
export async function childPage(host) {
  const { origin, cookie } = await admitChild(host)
  return {
    origin, cookie,
    call: managerCall({ origin, cookie }),
    async answer(name) {
      const response = await testFetch(origin + routeOf(name))
      const text = await response.text()
      return response.status === HTTP.ok && response.headers.get('content-type') === RPC.json ? JSON.parse(text) : undefined
    },
  }
}

export const routeOf = (name) => '/' + rowOf(name)

/** writeFolderPlugin with the plugin's own route and command, so several can run in one child. */
export function writePlugin(folder, name, options = {}) {
  writeFolderPlugin(folder, name, { ...options, manifest: { bin: { [rowOf(name)]: './' + FOLDER_PLUGIN.bin } } })
  const source = path.join(folder, FOLDER_PLUGIN.source)
  fs.writeFileSync(source, fs.readFileSync(source, 'utf8').replace(JSON.stringify(FOLDER_PLUGIN.route), JSON.stringify(routeOf(name))))
  return folder
}
