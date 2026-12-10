/**
 * Fakes of the seams the M3 phone modules are built against (task brief A.5, A.6), each recording
 * what it was asked so a case can show what the module did and did not do:
 *
 * - `fakeTime()`: an injected clock and timers (`{now, timers: {setTimeout, clearTimeout}, advance}`);
 *   `advance(ms)` runs every due timer in time order, letting promise chains settle in between.
 * - `FakeProcesses`: `spawn(program, args, options)` → a child (an EventEmitter with a numeric pid, real
 *   PassThrough `stdout` / `stderr` and `kill(signal)` recording signals). A child exits only when the
 *   case says so (`child.exit`), as a process that ignores or honours its signal. A scripted spawn
 *   failure throws synchronously or returns a child without a pid that emits `error` then `close` (-2),
 *   as Node does for ENOENT.
 * - `fakeHostExit()`: the `onHostExit(listener) → unhook` port, so no case touches `process`.
 * - `FakeFiles`: `{readFile, mkdtemp, writeFile, rm}` over memory, with scripted failures.
 * - `recordingLogger()`: every line of every level.
 * - `phoneDeps()`: createPhone's ports (settings, tokens, host trust, listener, tunnel, DSH name).
 */
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { settle } from 'dsh-connector-test-helpers/wait'
import { FIXTURE, PAIRING, PHONE_PATH_LIST, TOKEN_VALUE, TUNNEL_OFF } from './constants.mjs'

/** One ingress rule of a tunnel plan (zero-config-pairing.md §6.2: {hostname, paths, service, tls}). */
export const ruleOf = ({ hostname = FIXTURE.hostname, paths = [...PHONE_PATH_LIST], service = FIXTURE.service, tls = false } = {}) => ({ hostname, paths: [...paths], service, tls })
/**
 * A one-rule tunnel plan ({credentialsFile, program, rules: [rule]}); `overrides` may name the plan's credentialsFile /
 * program and the rule's hostname / paths / service / tls, or give `rules` outright.
 */
export const planOf = ({ credentialsFile = FIXTURE.credentialsFile, program = FIXTURE.program, rules, ...rule } = {}) => ({ credentialsFile, program, rules: rules ?? [ruleOf(rule)] })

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
    this.stdout = new PassThrough()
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
  /** An 'error' event on a running child (a failed kill, as Node reports it). */
  async fail(code) {
    this.emit('error', Object.assign(new Error('fbtest: child error ' + code), { code }))
    await settle()
  }
  /** The process ends (by itself or on a signal). */
  async exit(code = FIXTURE.exitCode, signal = null) {
    if (this.exited) return
    this.exited = true
    this.owner.alive -= 1
    this.exitCode = code
    this.signalCode = signal
    this.stdout.end()
    this.stderr.end()
    this.emit('exit', code, signal)
    this.emit('close', code, signal)
    await settle()
  }
}

/** A scripted spawn failure: `throw` (spawn throws) or `emit` (an 'error' event, then 'close'). */
export const SPAWN_FAILURE = Object.freeze({ throw: 'throw', emit: 'emit' })

/** `spawn` and every child it made. */
export class FakeProcesses {
  spawns = []
  alive = 0
  maxAlive = 0
  /** Failures for the next spawns, in order: `{how: SPAWN_FAILURE.*, code}`. */
  failures = []
  spawn = (program, args, options) => {
    const record = { program, args: [...(args ?? [])], options }
    this.spawns.push(record)
    const failure = this.failures.shift()
    const error = failure && Object.assign(new Error('fbtest: scripted spawn failure ' + failure.code), { code: failure.code, errno: FIXTURE.errno.spawnClose, syscall: 'spawn ' + program })
    if (failure?.how === SPAWN_FAILURE.throw) throw error
    // Node gives a child whose spawn failed no pid; a running one has a number.
    const child = new FakeChild(this, failure?.how === SPAWN_FAILURE.emit ? undefined : this.spawns.length)
    record.child = child
    if (failure?.how === SPAWN_FAILURE.emit) {
      child.exited = true
      setImmediate(() => {
        child.emit('error', error)
        child.emit('close', FIXTURE.errno.spawnClose, null)
      })
      return child
    }
    this.alive += 1
    this.maxAlive = Math.max(this.maxAlive, this.alive)
    return child
  }
  get last() { return this.spawns.at(-1)?.child }
  get count() { return this.spawns.length }
}

const enoent = (p) => Object.assign(new Error('ENOENT: no such file ' + p), { code: FIXTURE.errno.missing, path: p })

/** The file system ports over memory. */
export class FakeFiles {
  contents = new Map()
  dirs = new Set()
  made = []
  writes = []
  removed = []
  reads = []
  failMkdtemp = false
  failWrite = false
  /** When set (a promise), rm waits for it before removing. */
  holdRm = undefined
  #seq = 0
  /** The credentials file cloudflared's `tunnel create` wrote. */
  credentials(file, tunnelId) { this.contents.set(file, JSON.stringify({ AccountTag: 'fbtest-account', TunnelSecret: 'fbtest-secret', TunnelID: tunnelId })) }
  api = {
    readFile: async (p, options) => {
      this.reads.push(String(p))
      if (!this.contents.has(String(p))) throw enoent(p)
      const text = this.contents.get(String(p))
      return options === undefined || options === null ? Buffer.from(text) : text
    },
    mkdtemp: async (prefix) => {
      if (this.failMkdtemp) throw Object.assign(new Error(FIXTURE.failedWrite), { code: 'EACCES' })
      this.#seq += 1
      const dir = String(prefix) + String(this.#seq).padStart(6, '0')
      this.dirs.add(dir)
      this.made.push({ prefix: String(prefix), dir })
      return dir
    },
    writeFile: async (p, data, options) => {
      if (this.failWrite) throw Object.assign(new Error(FIXTURE.failedWrite), { code: 'EACCES' })
      const mode = typeof options === 'object' && options !== null ? options.mode : undefined
      this.writes.push({ path: String(p), data: String(data), mode })
      this.contents.set(String(p), String(data))
    },
    rm: async (p, options) => {
      if (this.holdRm !== undefined) await this.holdRm
      this.removed.push({ path: String(p), options })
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
    added: 0,
    port(listener) {
      hooks.add(listener)
      this.added += 1
      return () => hooks.delete(listener)
    },
    exit() { for (const listener of [...hooks]) listener() },
  }
}

/** Everything createTunnel takes, over fresh fakes. */
export function tunnelDeps() {
  const time = fakeTime()
  const processes = new FakeProcesses()
  const files = new FakeFiles()
  const logger = recordingLogger()
  const hostExit = fakeHostExit()
  return {
    time, processes, files, logger, hostExit,
    deps: { spawn: processes.spawn, files: files.api, tmpdir: () => FIXTURE.tmpdir, timers: time.timers, now: time.now, logger, onHostExit: (listener) => hostExit.port(listener) },
  }
}

/** A generated-shape token value (`dsht_` + 32 random bytes). */
export const tokenValue = () => TOKEN_VALUE.generatedPrefix + randomBytes(TOKEN_VALUE.generatedBytes).toString('base64url')

/** The token registry's phone side, faked (task brief B): `list()` and `createPhone()`. */
export class FakePhoneTokens {
  entries = []
  made = []
  createCalls = 0
  failCreate = false
  #seq = 0
  add(entry) { this.entries.push(Object.freeze({ entryKey: 'fbtest-entry-' + (this.entries.length + 1), label: 'fbtest', enabled: true, hosted: false, phone: false, ...entry })) }
  list() { return this.entries }
  async createPhone() {
    this.createCalls += 1
    if (this.failCreate) throw Object.assign(new Error('fbtest: create failed'), { code: PAIRING.operationFailed })
    this.#seq += 1
    const made = { entryKey: 'fbtest-phone-' + this.#seq, label: PAIRING.label, value: tokenValue() }
    this.made.push(made)
    this.add({ entryKey: made.entryKey, label: made.label, phone: true })
    return made
  }
}

/** A tunnel port that records every configure (the supervisor is tested on its own). */
export function fakeTunnel(status = TUNNEL_OFF) {
  const tunnel = {
    configures: [],
    closes: 0,
    status: () => status,
    configure: async (plan) => { tunnel.configures.push(plan === undefined ? undefined : structuredClone(plan)) },
    close: async () => { tunnel.closes += 1 },
  }
  return tunnel
}

/**
 * createPhone's ports: `phone` is the settings' phone section, `entries` the token entries,
 * `trusted` the answer of hostTrust (every call is recorded), `listener` DSH's listener facts.
 */
export function phoneDeps({ phone = {}, entries = [], trusted = true, listener = FIXTURE.listener, status = TUNNEL_OFF, dshName = FIXTURE.dshName } = {}) {
  const tokens = new FakePhoneTokens()
  for (const e of entries) tokens.add(e)
  const trustCalls = []
  const tunnel = fakeTunnel(status)
  const settings = { phone: { ...phone } }
  return {
    settings, tokens, trustCalls, tunnel,
    deps: {
      readSettings: () => structuredClone(settings),
      tokens,
      hostTrust: (authority) => { trustCalls.push(authority); return trusted },
      listener: () => ({ ...listener }),
      tunnel,
      dshName: () => dshName,
    },
  }
}
