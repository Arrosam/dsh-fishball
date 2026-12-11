/**
 * Fakes of the seams the phone modules are built against, each recording what it was asked so a case can show what
 * the module did and did not do (restored for token-first item 3 from the M3 fakes item 5 removed, with the quick
 * tunnel's ports):
 *
 * - `fakeTime()`: an injected clock and timers (`{now, timers: {setTimeout, clearTimeout}, advance}`);
 *   `advance(ms)` runs every due timer in time order, letting promise chains settle in between.
 * - `FakeProcesses`: `spawn(program, args, options)` → a child (an EventEmitter with a numeric pid, real
 *   PassThrough `stdout` / `stderr` and `kill(signal)` recording signals). A child exits only when the case says
 *   so (`child.exit`). A scripted spawn failure throws synchronously or returns a child without a pid that emits
 *   `error` then `close`, as Node does for ENOENT.
 * - `fakeHostExit()`: the `onHostExit(listener) → unhook` port, so no case touches `process`.
 * - `FakeFiles`: `{mkdtemp, writeFile, rm}` over memory, with scripted failures.
 * - `recordingLogger()`: every line of every level.
 * - `phoneDeps()`: createPhone's ports (tokens, isPaired, readSettings, tunnel, door, renderer, dshName, timers; R5).
 */
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { settle } from 'dsh-connector-test-helpers/wait'
import { FIXTURE, TOKEN_VALUE, TUNNEL_FIXTURE, TUNNEL_OFF } from './constants.mjs'

/** A generated-shape token value (`dsht_` + 32 random bytes). */
export const tokenValue = () => TOKEN_VALUE.generatedPrefix + randomBytes(TOKEN_VALUE.generatedBytes).toString('base64url')

/** A quick-tunnel plan ({program, service}). */
export const planOf = ({ program = TUNNEL_FIXTURE.program, service = TUNNEL_FIXTURE.service } = {}) => ({ program, service })

/** An injected clock and timer queue. */
export function fakeTime(start = FIXTURE.t0) {
  let now = start
  let seq = 0
  const queue = new Map()
  const setTimeout = (fn, ms = 0, ...args) => {
    seq += 1
    const handle = { id: seq, unref() { return handle }, ref() { return handle }, hasRef: () => false }
    queue.set(seq, { at: now + Math.max(0, Number(ms) || 0), fn, args, id: seq })
    return handle
  }
  const clearTimeout = (handle) => { if (handle !== undefined && handle !== null) queue.delete(typeof handle === 'object' ? handle.id : handle) }
  return {
    now: () => now,
    timers: { setTimeout, clearTimeout },
    /** Moves the clock by `ms`, running each timer due on the way at its own instant. */
    async advance(ms) {
      const end = now + ms
      for (;;) {
        await settle()
        const due = [...queue.values()].filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]
        if (due === undefined) break
        queue.delete(due.id)
        now = due.at
        due.fn(...due.args)
      }
      now = end
      await settle()
    },
    pending: () => queue.size,
  }
}

/** One fake child process. */
class FakeChild extends EventEmitter {
  constructor(owner, pid) {
    super()
    this.owner = owner
    this.pid = pid
    this.stdout = null
    this.stderr = new PassThrough()
    this.stdin = null
    this.signals = []
    this.exited = false
    this.exitCode = null
    this.signalCode = null
    this.killed = false
  }
  kill(signal) {
    this.signals.push(signal)
    this.killed = true
    return !this.exited
  }
  /** cloudflared writes `chunk` (text or bytes) to its stderr. */
  async say(chunk) {
    this.stderr.write(chunk)
    await settle()
  }
  /** The process ends (by itself or on a signal). */
  async exit(code = TUNNEL_FIXTURE.exitCode, signal = null) {
    if (this.exited) return
    this.exited = true
    this.owner.alive -= 1
    this.exitCode = code
    this.signalCode = signal
    this.stderr.end()
    this.emit('exit', code, signal)
    this.emit('close', code, signal)
    await settle()
  }
}

/** A scripted spawn failure: `throw` (spawn throws) or `emit` (an 'error' event on a child without a pid, then 'close'). */
export const SPAWN_FAILURE = Object.freeze({ throw: 'throw', emit: 'emit' })

/** `spawn` and every child it made. */
export class FakeProcesses {
  spawns = []
  alive = 0
  /** Failures for the next spawns, in order: `{how: SPAWN_FAILURE.*, code}`. */
  failures = []
  spawn = (program, args, options) => {
    const record = { program, args: [...(args ?? [])], options }
    this.spawns.push(record)
    const failure = this.failures.shift()
    const error = failure && Object.assign(new Error('fbtest: scripted spawn failure ' + failure.code), { code: failure.code, errno: TUNNEL_FIXTURE.spawnClose, syscall: 'spawn ' + program })
    if (failure?.how === SPAWN_FAILURE.throw) throw error
    // Node gives a child whose spawn failed no pid; a running one has a number.
    const child = new FakeChild(this, failure?.how === SPAWN_FAILURE.emit ? undefined : this.spawns.length)
    record.child = child
    if (failure?.how === SPAWN_FAILURE.emit) {
      child.exited = true
      setImmediate(() => {
        child.emit('error', error)
        child.emit('close', TUNNEL_FIXTURE.spawnClose, null)
      })
      return child
    }
    this.alive += 1
    return child
  }
  get last() { return this.spawns.at(-1)?.child }
  get count() { return this.spawns.length }
}

/** The file system ports over memory. */
export class FakeFiles {
  contents = new Map()
  dirs = new Set()
  made = []
  writes = []
  removed = []
  failMkdtemp = false
  failWrite = false
  #seq = 0
  api = {
    mkdtemp: async (prefix) => {
      if (this.failMkdtemp) throw Object.assign(new Error(TUNNEL_FIXTURE.failedWrite), { code: 'EACCES' })
      this.#seq += 1
      const dir = String(prefix) + String(this.#seq).padStart(6, '0')
      this.dirs.add(dir)
      this.made.push({ prefix: String(prefix), dir })
      return dir
    },
    writeFile: async (p, data, options) => {
      if (this.failWrite) throw Object.assign(new Error(TUNNEL_FIXTURE.failedWrite), { code: 'EACCES' })
      const mode = typeof options === 'object' && options !== null ? options.mode : undefined
      this.writes.push({ path: String(p), data: String(data), mode })
      this.contents.set(String(p), String(data))
    },
    rm: async (p, options) => {
      this.removed.push({ path: String(p), options: options === undefined ? undefined : { ...options } })
      this.dirs.delete(String(p))
      for (const key of [...this.contents.keys()]) if (key.startsWith(String(p) + '/')) this.contents.delete(key)
    },
  }
  /** Temp folders made and not removed. */
  live() { return [...this.dirs] }
}

/** A cordis-like logger that keeps every line. */
export function recordingLogger() {
  const lines = []
  const at = (level) => (...args) => { lines.push({ level, text: args.map((a) => (typeof a === 'string' ? a : (a instanceof Error ? a.stack ?? a.message : JSON.stringify(a)))).join(' ') }) }
  return { lines, debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error'), success: at('success') }
}

/** The host-exit hook port: `hooks` are the live listeners; `exit()` runs them as the host process ending would. */
export function fakeHostExit() {
  const hooks = new Set()
  return {
    hooks,
    port(listener) {
      hooks.add(listener)
      return () => hooks.delete(listener)
    },
    exit() { for (const listener of [...hooks]) listener() },
  }
}

/** Everything createTunnel takes (R1), over fresh fakes. */
export function tunnelDeps() {
  const time = fakeTime()
  const processes = new FakeProcesses()
  const files = new FakeFiles()
  const logger = recordingLogger()
  const hostExit = fakeHostExit()
  return {
    time, processes, files, logger, hostExit,
    deps: { spawn: processes.spawn, files: files.api, tmpdir: () => TUNNEL_FIXTURE.tmpdir, timers: time.timers, now: time.now, logger, onHostExit: (listener) => hostExit.port(listener) },
  }
}

/** The token registry's phone side, faked (R5): `list()` and `expose(entryKey, value, isPaired)` (answer scripted). */
export class FakePhoneTokens {
  entries = []
  exposes = []
  /** What expose answers ('exposed', or another word for a refusal). */
  answer = 'exposed'
  /** When expose answers 'exposed', the entry becomes an enabled phone entry (as the registry marks it). */
  add(entry) {
    const made = Object.freeze({ entryKey: 'fbtest-entry-' + (this.entries.length + 1), label: 'fbtest', enabled: true, hosted: false, phone: false, ...entry })
    this.entries.push(made)
    return made
  }
  list() { return this.entries }
  async expose(entryKey, value, isPaired) {
    this.exposes.push({ entryKey, value, isPaired })
    if (this.answer === 'exposed') this.entries = this.entries.map((e) => (e.entryKey === entryKey ? Object.freeze({ ...e, phone: true }) : e))
    return this.answer
  }
}

/** A tunnel port that records every call into `log` (the supervisor is tested on its own). */
export function fakeTunnel(log, status = TUNNEL_OFF) {
  const tunnel = {
    current: status,
    configures: [],
    closes: 0,
    status: () => tunnel.current,
    configure: async (plan) => { log.push(['configure', plan === undefined ? undefined : structuredClone(plan)]); tunnel.configures.push(plan === undefined ? undefined : structuredClone(plan)) },
    close: async () => { log.push(['tunnel.close']); tunnel.closes += 1 },
  }
  return tunnel
}

/** A door port that records every call into `log`; `failOpen` makes open reject. */
export function fakeDoor(log, port = TUNNEL_FIXTURE.doorPort) {
  const door = {
    failOpen: false,
    opens: 0,
    closes: 0,
    open: async () => {
      log.push(['door.open'])
      door.opens += 1
      if (door.failOpen) throw Object.assign(new Error('fbtest: listen EADDRINUSE'), { code: 'EADDRINUSE' })
      return port
    },
    close: async () => { log.push(['door.close']); door.closes += 1 },
    status: () => ({ state: 'closed', port: null }),
  }
  return door
}

/**
 * createPhone's ports (R5): `phone` is the settings' phone section, `entries` the token entries. `log` records the
 * door and tunnel calls in order; `renders` every payload drawn; `rendererFails` makes renderer() reject.
 */
export function phoneDeps({ phone = {}, entries = [], status = TUNNEL_OFF, dshName = TUNNEL_FIXTURE.dshName } = {}) {
  const log = []
  const time = fakeTime()
  const tokens = new FakePhoneTokens()
  for (const e of entries) tokens.add(e)
  const tunnel = fakeTunnel(log, status)
  const door = fakeDoor(log)
  const settings = { phone: { ...phone } }
  const renders = []
  const env = {
    log, time, tokens, tunnel, door, settings, renders, rendererFails: false, rendererLoads: 0,
    isPaired: () => false,
  }
  env.deps = {
    tokens,
    isPaired: (...args) => env.isPaired(...args),
    readSettings: () => structuredClone(settings),
    tunnel,
    door,
    renderer: async () => {
      env.rendererLoads += 1
      if (env.rendererFails) throw new Error('fbtest: qrcode is not installed')
      return async (payload) => { renders.push(payload); return TUNNEL_FIXTURE.svg }
    },
    dshName: () => dshName,
    timers: time.timers,
  }
  return env
}
