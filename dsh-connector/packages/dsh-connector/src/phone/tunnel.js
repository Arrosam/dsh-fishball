/**
 * The supervised Cloudflare tunnel (docs/design/connector-mcp-qr §3.2; owner decision Q1,
 * 2026-12-09: the connector itself starts and supervises `cloudflared`).
 *
 * `configure(plan)` says what should run: a plan `{credentialsFile, program, rules}`, each rule
 * `{hostname, paths, service, tls}` (zero-config-pairing.md §6: the phone's WebSocket path to the
 * tunnel origin; M3's rule: its paths to DSH's listener), or `undefined` (nothing). The caller
 * (./index.js) decides when a tunnel is wanted; this module only runs it:
 * - a new plan stops the current run (if any) and starts one with the plan; the same plan again is a
 *   no-op, so the caller may call it on every settings change;
 * - a run reads the tunnel id from the credentials file, writes a private generated config (only
 *   each rule's paths on its host, everything else 404) and spawns
 *   `cloudflared tunnel --no-autoupdate --config <file> run <id>`;
 * - a run that ends while wanted (exit, spawn error, unreadable credentials) is restarted after
 *   TUNNEL.backoff (doubling, capped; reset after a stable run);
 * - stopping sends SIGTERM, then SIGKILL after TUNNEL.stopGraceMs, and removes the config.
 * Every step runs on one serial chain, so two quick changes never run two cloudflareds.
 *
 * Side effects are injected (`spawn`, `files`, `tmpdir`, `homedir`, `timers`, `now`) so the
 * supervisor can be exercised without a real cloudflared.
 */
import { join } from 'node:path'
import { diagnosticOf } from '../errors.js'
import { serialChain } from '../serial.js'
import { LOG, TUNNEL, TUNNEL_CONFIG, TUNNEL_REASON, TUNNEL_STATE } from './constants.js'

const SILENT_LOGGER = Object.freeze({ warn() {} })
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const quoted = (value) => JSON.stringify(value)
const field = (indent, key, value) => indent + key + TUNNEL_CONFIG.keySeparator + value

/** `^(p1|p2|…)$` over the exact paths, each escaped as a literal (cloudflared matches Go regexps). */
const pathPattern = (paths) => TUNNEL_CONFIG.pathOpen
  + paths.map((path) => path.replace(TUNNEL_CONFIG.regexSpecial, TUNNEL_CONFIG.regexEscape)).join(TUNNEL_CONFIG.pathJoin)
  + TUNNEL_CONFIG.pathClose

/** One ingress rule's lines: its paths on its host to its service (TLS origins unverified: loopback hop). */
function ruleLines(rule) {
  const K = TUNNEL_CONFIG
  return [
    field(K.itemIndent, K.hostname, quoted(rule.hostname)),
    field(K.fieldIndent, K.path, quoted(pathPattern(rule.paths))),
    field(K.fieldIndent, K.service, quoted(rule.service)),
    ...(rule.tls ? [K.fieldIndent + K.originRequest + K.keySeparator.trimEnd(), field(K.nestedIndent, K.noTLSVerify, K.trueValue)] : []),
  ]
}

/** The generated cloudflared config (TUNNEL_CONFIG): each rule's paths on its host, in order, the rest 404. */
export function configText(plan, tunnelId) {
  const K = TUNNEL_CONFIG
  return [
    field('', K.tunnel, quoted(tunnelId)),
    field('', K.credentialsFile, quoted(plan.credentialsFile)),
    K.ingress + K.keySeparator.trimEnd(),
    ...plan.rules.flatMap(ruleLines),
    field(K.itemIndent, K.service, quoted(K.notFoundService)),
  ].join(TUNNEL.lineSeparator) + TUNNEL.lineSeparator
}

/** The credentials file's tunnel id, or undefined when the file cannot be read or names none. */
async function tunnelIdOf(files, credentialsFile) {
  try {
    const id = JSON.parse(await files.readFile(credentialsFile, TUNNEL.textEncoding))?.[TUNNEL.credentialsIdField]
    return typeof id === 'string' && id !== '' ? id : undefined
  } catch {
    return undefined
  }
}

/** Hooks the host process's exit (Node's `process` 'exit' event); returns the unhook. */
const processExitHook = (listener) => {
  process.once(TUNNEL.processExitEvent, listener)
  return () => { process.off(TUNNEL.processExitEvent, listener) }
}

/**
 * @param deps.spawn - node:child_process `spawn`
 * @param deps.files - `{readFile, mkdtemp, writeFile, rm}` of node:fs/promises
 * @param deps.tmpdir - `() => string` (node:os `tmpdir`)
 * @param deps.timers - `{setTimeout, clearTimeout}`
 * @param deps.now - clock in ms
 * @param deps.logger - `{warn}`; codes only
 * @param deps.onHostExit - `(listener) => unhook`: the host process's exit (default: Node's
 *   `process` 'exit'). A running cloudflared is killed there, synchronously, so a DSH that exits
 *   without unloading the connector leaves none behind. (A SIGKILLed DSH runs no code: then the
 *   orphan ends when cloudflared loses its origin or is killed by hand.)
 * @returns `{configure(plan), status(), close()}`; `configure` and `close` resolve once the change
 *   is done. After `close()` the tunnel is closed for good: a later `configure` does nothing.
 */
export function createTunnel({ spawn, files, tmpdir, timers = globalThis, now = Date.now, logger = SILENT_LOGGER, onHostExit = processExitHook }) {
  const chain = serialChain()
  /** The plan last asked for (undefined: none). */
  let wanted
  let closed = false
  /** The current run: `{plan, stopped, child?, dir?, removing?, timer?, delayMs, startedAt?, exited?, unhook?}`. */
  let run
  let status = Object.freeze({ state: TUNNEL_STATE.off, reason: null, restarts: 0 })
  const setStatus = (state, reason = null, restarts = status.restarts) => { status = Object.freeze({ state, reason, restarts }) }

  /** Removes the run's config folder once; every caller awaits the same removal. */
  function removeDir(current) {
    const dir = current.dir
    current.dir = undefined
    if (dir !== undefined) {
      current.removing = files.rm(dir, { recursive: true, force: true })
        .catch((error) => logger.warn(LOG.format, LOG.cleanupFailed, diagnosticOf(error)))
    }
    return current.removing ?? Promise.resolve()
  }

  /** Schedules the next launch of a run that ended (or never started) while still wanted. */
  function retry(current, reason) {
    if (current.stopped) return
    const stable = current.startedAt !== undefined && now() - current.startedAt >= TUNNEL.backoff.stableMs
    const delay = stable ? TUNNEL.backoff.firstMs : current.delayMs
    current.delayMs = Math.min(delay * TUNNEL.backoff.factor, TUNNEL.backoff.maxMs)
    current.startedAt = undefined
    setStatus(reason === TUNNEL_REASON.exited ? TUNNEL_STATE.restarting : TUNNEL_STATE.failed, reason, status.restarts + 1)
    logger.warn(LOG.format, LOG.tunnelDown, reason)
    current.timer = timers.setTimeout(() => { current.timer = undefined; void launch(current) }, delay)
  }

  /** Follows one child: its end (exit, or a spawn error: once) and the connected line on stderr. */
  function follow(current, child) {
    let ended = false
    let pending = ''
    const end = (reason) => {
      if (ended) return
      ended = true
      current.child = undefined
      current.unhook?.()
      void removeDir(current)
      current.exited?.()
      retry(current, reason)
    }
    // 'error' is also emitted for a failed kill of a live child: only a child that never got a pid
    // (the spawn itself failed) has ended. A listener stays, so a later 'error' never throws.
    child.on('error', (error) => {
      if (child.pid === undefined) end(error?.code === TUNNEL.missingCode ? TUNNEL_REASON.missing : TUNNEL_REASON.spawnFailed)
    })
    child.once('exit', () => end(TUNNEL_REASON.exited))
    child.stderr?.setEncoding?.(TUNNEL.textEncoding)
    child.stderr?.on('data', (chunk) => {
      const lines = (pending + chunk).split(TUNNEL.lineSeparator)
      // Only the unfinished last line is kept, and only its tail: no line of interest is longer.
      pending = lines.pop().slice(-TUNNEL.maxPendingChars)
      if (!ended && !current.stopped && lines.some((line) => line.includes(TUNNEL.connectedMarker))) setStatus(TUNNEL_STATE.connected)
    })
    current.unhook = onHostExit(() => { if (!ended) child.kill(TUNNEL.signal.kill) })
  }

  async function launch(current) {
    if (current.stopped) return
    const tunnelId = await tunnelIdOf(files, current.plan.credentialsFile)
    if (current.stopped) return
    if (tunnelId === undefined) return retry(current, TUNNEL_REASON.credentials)
    let configFile
    try {
      current.dir = await files.mkdtemp(join(tmpdir(), TUNNEL.tempPrefix))
      configFile = join(current.dir, TUNNEL.configFile)
      await files.writeFile(configFile, configText(current.plan, tunnelId), { mode: TUNNEL.configMode })
    } catch {
      await removeDir(current)
      return retry(current, TUNNEL_REASON.config)
    }
    if (current.stopped) return removeDir(current)
    let child
    try {
      child = spawn(current.plan.program, TUNNEL.args(configFile, tunnelId), { stdio: TUNNEL.stdio })
    } catch (error) {
      await removeDir(current)
      return retry(current, error?.code === TUNNEL.missingCode ? TUNNEL_REASON.missing : TUNNEL_REASON.spawnFailed)
    }
    current.child = child
    current.startedAt = now()
    follow(current, child)
  }

  /**
   * Ends the current run: no restart, SIGTERM, SIGKILL after TUNNEL.stopGraceMs, and the config
   * removed. A child that still reports no exit another stopGraceMs after SIGKILL is given up on,
   * so one stuck process never blocks every later change.
   */
  async function stopRun() {
    const current = run
    run = undefined
    if (current === undefined) return
    current.stopped = true
    timers.clearTimeout(current.timer)
    const child = current.child
    if (child !== undefined) {
      await new Promise((resolve) => {
        let giveUp
        const force = timers.setTimeout(() => {
          child.kill(TUNNEL.signal.kill)
          giveUp = timers.setTimeout(resolve, TUNNEL.stopGraceMs)
        }, TUNNEL.stopGraceMs)
        current.exited = () => { timers.clearTimeout(force); timers.clearTimeout(giveUp); resolve() }
        child.kill(TUNNEL.signal.stop)
      })
      current.unhook?.()
    }
    await removeDir(current)
    setStatus(TUNNEL_STATE.off, null, 0)
  }

  function configure(plan) {
    if (closed || sameJson(plan, wanted)) return chain(async () => {})
    wanted = plan
    return chain(async () => {
      // The latest plan, which a later configure may have replaced while this step waited: a run
      // already on it is kept (A then B quickly starts B once, not B, stop, B).
      if (run !== undefined && sameJson(run.plan, wanted)) return
      await stopRun()
      if (wanted === undefined) return
      run = { plan: wanted, stopped: false, delayMs: TUNNEL.backoff.firstMs }
      setStatus(TUNNEL_STATE.starting, null, 0)
      void launch(run)
    })
  }

  return Object.freeze({
    configure,
    /** `{state, reason, restarts}` (TUNNEL_STATE, TUNNEL_REASON or null, restarts since the run began). */
    status: () => status,
    close() {
      const done = configure(undefined)
      closed = true
      return done
    },
  })
}
