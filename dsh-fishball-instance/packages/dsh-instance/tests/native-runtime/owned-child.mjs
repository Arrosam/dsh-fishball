/**
 * A real NativeRuntime (createNativeRuntime, src/native-runtime/index.js) on a scratch main home whose
 * `spawn` dependency returns a scripted owned child instead of a process. Only the documented
 * surface is used: the launch spawns the child with its lifetime pipe on stdio fd 3
 * (LIFETIME.parentFd), logs START once it is spawned, then polls the child's health, which never
 * answers here, so the start stays pending until a stop, shutdown or parentExit ends it.
 * The fake child records every kill() and exits as its script says; it never signals a real PID.
 */
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { cleanups, tempRoot } from '@dsh-instance/test-helpers/scratch'
import { until } from '@dsh-instance/test-helpers/wait'
import { fakeFishball, installAnchor, useFishballRepo } from '../placement/subject.mjs'
import { importInstance } from '../support/instance.mjs'
import { MODULE } from '../support/constants.mjs'

export const OWNED = Object.freeze({
  tempPrefix: 'dshi-owned-stop-',
  homeDir: 'main',
  /** A pid no real process has (above every platform's pid range): only the fakes ever see it. */
  pid: 0x7ffffff0,
  ps: '/bin/ps',
  /** What /bin/ps -ww -p <pid> -o pid= -o args= answers for a listed (alive) and an absent (dead) process. */
  psAlive: Object.freeze({ code: 0, output: (child) => '  ' + [child.pid, ...child.args].join(' ') + '\n' }),
  psDead: Object.freeze({ code: 1, output: () => '' }),
  /** lifecycle.log and the line the launch writes once the child is spawned. */
  log: Object.freeze({ file: 'lifecycle.log', started: 'START', dirs: Object.freeze(['fishball', 'runtime']) }),
  /** How long a "graceful" child takes to exit after its lifetime pipe closes. */
  gracefulExitMs: 200,
  /** Fast health polls; a start long enough never to time out before the case stops it. */
  limits: Object.freeze({ pollIntervalMs: 20, startupTimeoutMs: 120000 }),
  /** What makes the scripted child exit: its pipe closing (EOF), or one of these signals. */
  exitOn: Object.freeze({ pipeEof: 'pipe-eof' }),
})

/** The private lifetime pipe the host holds (child stdio fd 3): destroy() closes it once. */
class LifetimePipe extends EventEmitter {
  destroyed = false
  unref() { return this }
  destroy() {
    if (this.destroyed) return this
    this.destroyed = true
    this.emit('close')
    return this
  }
}

/**
 * The owned child. `exitOn` lists what ends it: OWNED.exitOn.pipeEof (after OWNED.gracefulExitMs,
 * as DSH's graceful exit) and/or signal names. Every kill() is recorded, in order.
 */
export class ScriptedChild extends EventEmitter {
  pid = OWNED.pid
  exitCode = null
  signalCode = null
  kills = []
  /** The launch's arguments, as ps lists them. */
  args = []
  stderr = new PassThrough()
  pipe = new LifetimePipe()
  constructor(exitOn, parentFd) {
    super()
    this.exitOn = exitOn
    this.stdio = Object.assign([null, null, this.stderr], { [parentFd]: this.pipe })
    this.pipe.once('close', () => { if (exitOn.includes(OWNED.exitOn.pipeEof)) setTimeout(() => this.exit(null), OWNED.gracefulExitMs) })
    setImmediate(() => this.emit('spawn'))
  }
  get alive() { return this.exitCode === null && this.signalCode === null }
  unref() { return this }
  ref() { return this }
  kill(signal) {
    this.kills.push(signal)
    if (this.alive && this.exitOn.includes(signal)) setImmediate(() => this.exit(signal))
    return true
  }
  exit(signal) {
    if (!this.alive) return
    if (signal) this.signalCode = signal; else this.exitCode = 0
    this.exitedAt = Date.now()
    this.stderr.end()
    this.emit('exit', this.exitCode, this.signalCode)
    this.emit('close', this.exitCode, this.signalCode)
  }
}

/** A /bin/ps run answering from the scripted child's state (a probe of any other pid finds nothing). */
export function psRun(child, args) {
  const run = new EventEmitter()
  run.stdout = new EventEmitter()
  run.kill = () => true
  const answer = child?.alive && args.includes(String(child.pid)) ? OWNED.psAlive : OWNED.psDead
  setImmediate(() => {
    const output = answer.output(child)
    if (output) run.stdout.emit('data', Buffer.from(output))
    run.emit('close', answer.code)
  })
  return run
}

/**
 * One runtime with a pending start whose owned child is spawned (START logged). `exitOn(LIFETIME)`
 * scripts the child: what ends it, named from the package's own LIFETIME signals. Returns the runtime, the child and the pending start (already caught: a stopped start
 * rejects by design). Options: `before(mainHome)` runs ahead of the start, `limits` adds to
 * OWNED.limits, and `ps` runs /bin/ps in place of the scripted answer.
 */
export async function ownedChildWorld(t, sdk, exitOn, { before = async () => {}, limits = {}, ps } = {}) {
  const scope = cleanups(t)
  const root = tempRoot(scope, OWNED.tempPrefix)
  useFishballRepo(scope, fakeFishball(root).repo)
  const mainHome = path.join(root, OWNED.homeDir)
  fs.mkdirSync(mainHome)
  await before(mainHome)
  const { createNativeRuntime } = await importInstance(sdk, MODULE.runtime)
  const { LIFETIME, RUNTIME_LIMITS } = await importInstance(sdk, MODULE.constants)
  let child
  const spawn = (command, args, options) => {
    if (command === OWNED.ps) return ps ? ps(command, args, options) : psRun(child, args)
    child = new ScriptedChild(exitOn(LIFETIME), LIFETIME.parentFd)
    child.args = args
    return child
  }
  const runtime = createNativeRuntime({ mainHome, installAnchor: installAnchor(sdk), limits: { ...RUNTIME_LIMITS, ...OWNED.limits, ...limits } }, { spawn })
  const start = runtime.start().then((value) => ({ value }), (error) => ({ error }))
  // Whatever a case leaves running is forced down, so no poll outlives the case.
  scope.defer(async () => { if (child?.alive) child.exit(LIFETIME.forceSignal); await start })
  const log = path.join(mainHome, ...OWNED.log.dirs, OWNED.log.file)
  const started = () => fs.existsSync(log) && fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).some((line) => JSON.parse(line).code === OWNED.log.started)
  await until(async () => started() || (await Promise.race([start, Promise.resolve(undefined)])) !== undefined)
  if (!started()) throw new Error('the start ended before its child was spawned: ' + JSON.stringify((await start).error?.code ?? (await start).value))
  return { runtime, child, start, LIFETIME }
}
