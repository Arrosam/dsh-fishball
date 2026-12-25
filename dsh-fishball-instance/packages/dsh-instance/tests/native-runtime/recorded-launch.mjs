/**
 * What a crash leaves (the uninstall, start and stop cases over a recorded child): the runtime tree with its
 * active record and that launch's own marker and pid.json; and a stand-in process whose real
 * command line a real /bin/ps reads.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { importInstance } from '../support/instance.mjs'
import { MODULE } from '../support/constants.mjs'

export const RECORDED = Object.freeze({
  active: 'active.json', pid: 'pid.json', launches: 'launches', overlay: 'launch.patch.yml', patchFlag: '--patch',
  format: 1, installAnchor: '/dshi/dsh/package.json', fileMode: 0o600, dirMode: 0o700,
  files: 'src/native-runtime/files.js',
  /** Runs until killed; echoes each message, so an answer proves it is the same live process. */
  echo: 'process.on("message", (m) => process.send(m))',
  ping: 'dshi-still-running',
})

/** The arguments every launch of `instanceId` carries: its overlay below the launch's own folder. */
export const launchArgs = (instanceId) => [RECORDED.patchFlag, path.join('/', RECORDED.launches, instanceId, RECORDED.overlay)]

const privateJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value) + '\n', { mode: RECORDED.fileMode, flag: 'wx' })

/**
 * The tree a launch leaves under `home`: the layout, then active.json naming one child and its
 * pid.json holding `pid(instanceId)` (`pid: undefined`: no pid.json). Answers the launch's instanceId.
 */
export async function recordLaunch(sdk, home, { pid } = {}) {
  const { prepareLayout } = await importInstance(sdk, RECORDED.files)
  const { RUNTIME } = await importInstance(sdk, MODULE.constants)
  const { paths, marker } = await prepareLayout(home)
  const instanceId = randomUUID()
  const record = { format: RECORDED.format, hostId: marker.hostId, instanceId, installAnchor: RECORDED.installAnchor }
  const launch = path.join(paths.root, RECORDED.launches, instanceId)
  fs.mkdirSync(launch, { recursive: true, mode: RECORDED.dirMode })
  privateJson(path.join(paths.root, RECORDED.active), record)
  privateJson(path.join(launch, RUNTIME.marker), record)
  if (pid) privateJson(path.join(launch, RECORDED.pid), { hostId: marker.hostId, instanceId, pid: await pid(instanceId) })
  return { instanceId, launch, active: path.join(paths.root, RECORDED.active) }
}

/** A real process started with `args` on its command line, ended by the scope's cleanup. */
export async function standIn(scope, args = []) {
  const child = spawn(process.execPath, ['-e', RECORDED.echo, '--', ...args], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  scope.defer(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, 'exit')
    child.kill('SIGKILL')
    await exited
  })
  await once(child, 'spawn')
  return {
    pid: child.pid,
    /** It still runs: it answers a message. A signalled one exits instead. */
    async assertUntouched() {
      assert.deepEqual([child.exitCode, child.signalCode], [null, null], 'the process ended')
      const answer = Promise.race([once(child, 'message').then(([m]) => m), once(child, 'exit').then(([, signal]) => 'exited: ' + signal)])
      child.send(RECORDED.ping)
      assert.equal(await answer, RECORDED.ping)
    },
  }
}
