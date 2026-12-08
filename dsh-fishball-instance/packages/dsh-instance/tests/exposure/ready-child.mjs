/**
 * A real NativeRuntime (createNativeRuntime) on a scratch main home whose `spawn` returns the scripted
 * owned child (native-runtime/owned-child.mjs), plus a stand-in for the child's lifecycle server: it
 * speaks the documented lifecycle wire (auth handshake with the control secret, then `health`, `attach`
 * and `stop`) and reports a ready child whose web origin is on `reportedPort(requestedPort)`. A case
 * thereby sees what the runtime does with a ready child on the fixed port, and on another one.
 */
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { cleanups, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { until } from '@dsh-instance/test-helpers/wait'
import { fakeFishball, installAnchor, useFishballRepo } from '../placement/subject.mjs'
import { importInstance } from '../support/instance.mjs'
import { MODULE } from '../support/constants.mjs'
import { OWNED, ScriptedChild, psRun } from '../native-runtime/owned-child.mjs'

const FILES = Object.freeze({ active: 'active.json', secret: 'control.secret', endpoint: 'endpoint.json', launches: 'launches', tempPrefix: 'dshi-ready-child-' })

/**
 * @param options.childPort - `() => number | undefined`: the saved Fishball port, read at each start.
 * @param options.reportedPort - `(wanted) => number`: the port the ready child says it listens on (default: the wanted one).
 */
export async function readyChildWorld(t, sdk, { childPort, reportedPort = (wanted) => wanted } = {}) {
  const scope = cleanups(t)
  const root = tempRoot(scope, FILES.tempPrefix)
  useFishballRepo(scope, fakeFishball(root).repo)
  const mainHome = path.join(root, OWNED.homeDir)
  fs.mkdirSync(mainHome)
  const { createNativeRuntime } = await importInstance(sdk, MODULE.runtime)
  const constants = await importInstance(sdk, MODULE.constants)
  const { Wire, proof, sameProof } = await importInstance(sdk, 'src/native-runtime/wire.js')
  const { RUNTIME, LIFETIME, READY_CAPABILITIES, RUNTIME_LIMITS } = constants
  const limits = { ...RUNTIME_LIMITS, ...OWNED.limits, startupTimeoutMs: 8000 }
  const runtimeRoot = path.join(mainHome, 'fishball', 'runtime')
  const children = []
  const servers = new Set()
  let runtime

  /** The child's lifecycle server for the launch the runtime just recorded. */
  async function serve(child) {
    await until(() => fs.existsSync(path.join(runtimeRoot, FILES.secret)) && fs.existsSync(path.join(runtimeRoot, FILES.active)))
    const secret = fs.readFileSync(path.join(runtimeRoot, FILES.secret))
    const record = JSON.parse(fs.readFileSync(path.join(runtimeRoot, FILES.active), 'utf8'))
    const identity = { hostId: record.hostId, instanceId: record.instanceId }
    const wanted = child.wantedPort
    const server = net.createServer((socket) => {
      const wire = new Wire(socket, constants.runtimeLimits(limits))
      const nonce = randomUUID()
      wire.on('auth', (message) => {
        if (message.step !== 'hello' || message.nonce !== nonce || !sameProof(message.proof, proof(secret, 'main', identity, [nonce, message.challenge]))) return wire.close()
        wire.authenticated = true
        wire.send({ channel: 'auth', step: 'accepted', challenge: message.challenge, nonce, proof: proof(secret, 'child', identity, [nonce, message.challenge]) })
      })
      wire.on('request', (message) => {
        let payload
        if (message.operation === RUNTIME.operation.health) {
          payload = { state: RUNTIME.healthState.ready, ...identity, pid: child.pid, version: record.version, installAnchor: record.installAnchor, capabilities: [...READY_CAPABILITIES], origin: `http://127.0.0.1:${reportedPort(wanted)}` }
        } else if (message.operation === RUNTIME.operation.attach) payload = { ...identity, connectionId: randomUUID() }
        else if (message.operation === RUNTIME.operation.stop) { payload = { stopping: true }; setImmediate(() => child.exit(LIFETIME.gracefulSignal)) }
        wire.send({ channel: 'lifecycle', replyTo: message.id, payload })
      })
      wire.send({ channel: 'auth', step: 'challenge', nonce })
    })
    servers.add(server)
    await new Promise((resolve) => server.listen(0, RUNTIME.host, resolve))
    const directory = path.join(runtimeRoot, FILES.launches, record.instanceId)
    const endpoint = { kind: 'tcp', host: RUNTIME.host, port: server.address().port }
    fs.writeFileSync(path.join(directory, FILES.endpoint), JSON.stringify({ ...identity, endpoint }), { mode: RUNTIME.privateFileMode })
  }
  const spawn = (command, args) => {
    const last = children.at(-1)
    if (command === OWNED.ps) return psRun(last, args)
    const child = new ScriptedChild([OWNED.exitOn.pipeEof, LIFETIME.gracefulSignal, LIFETIME.forceSignal], LIFETIME.parentFd)
    child.wantedPort = Number(args[args.indexOf('--port') + 1])
    child.args = args
    children.push(child)
    void serve(child)
    return child
  }
  runtime = createNativeRuntime({ mainHome, installAnchor: installAnchor(sdk), limits, childPort }, { spawn })
  scope.defer(async () => {
    for (const child of children) if (child.alive) child.exit(LIFETIME.forceSignal)
    await runtime.shutdown().catch(() => {})
    for (const server of servers) server.close()
  })
  return { runtime, children, runtimeRoot, FILES, aliveChildren: () => children.filter((child) => child.alive) }
}
