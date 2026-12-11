/**
 * The supervised Cloudflare quick tunnel (docs/design/zero-config-pairing/ARCH.md §3.5, §3.7; owner
 * decision D2: the connector starts and supervises `cloudflared` as a Quick Tunnel to its door).
 *
 * `configure(plan)` says what should run: a plan `{program, service}` (`service` is the door,
 * `http://127.0.0.1:<port>`) or `undefined` (nothing). The caller (./index.js) decides when a tunnel
 * is wanted; this module only runs it:
 * - a new plan stops the current run (if any) and starts one; the same plan again is a no-op, so the
 *   caller may call it on every settings change (a token edit never restarts cloudflared, which would
 *   change the hostname);
 * - a run writes a private config (TUNNEL.configText: only there to keep `~/.cloudflared/config.yml`
 *   out) and spawns `cloudflared tunnel --no-autoupdate --grace-period 3s --config <file> --url <service>`;
 * - it is `ready` once stderr gave both the hostname (QUICK_TUNNEL.hostnamePattern, the first one of
 *   the run) and the connected marker; not ready within QUICK_TUNNEL.readyTimeoutMs, the child is
 *   killed (`no-hostname`) and retried;
 * - a run that ends while wanted (exit, spawn error, unwritable config, the watchdog) is restarted
 *   after TUNNEL.backoff (doubling, capped; reset after a stable run). The hostname dies with its
 *   process: it is cleared the moment the child ends, and every new run gets a new one;
 * - stopping sends SIGTERM, then SIGKILL after TUNNEL.stopGraceMs, and removes the config.
 * Every step runs on one serial chain, so two quick changes never run two cloudflareds.
 *
 * Lifetime (ARCH default; the owner may later choose another): cloudflared lives no longer than this
 * DSH process. `close()` (the connector's close) stops it, and `onHostExit` kills it when DSH exits
 * without unloading the connector. A different lifetime replaces only this supervisor behind the same
 * `{configure, status, close}` contract; ./index.js and the door do not change.
 *
 * Side effects are injected (`spawn`, `files`, `tmpdir`, `timers`, `now`, `onHostExit`) so the
 * supervisor can be exercised without a real cloudflared.
 */
import { join } from 'node:path'
import { diagnosticOf } from '../errors.js'
import { sameJson } from '../same-json.js'
import { serialChain } from '../serial.js'
import { LOG, NODE_EVENT, QUICK_TUNNEL, TUNNEL, TUNNEL_REASON, TUNNEL_STATE } from './constants.js'

const SILENT_LOGGER = Object.freeze({ warn() {} })

/** Hooks the host process's exit (Node's `process` 'exit' event); returns the unhook. */
const processExitHook = (listener) => {
  process.once(TUNNEL.processExitEvent, listener)
  return () => { process.off(TUNNEL.processExitEvent, listener) }
}

/** Why a spawn failed: the program missing, or anything else. */
const spawnReasonOf = (error) => (error?.code === TUNNEL.missingCode ? TUNNEL_REASON.missing : TUNNEL_REASON.spawnFailed)

/** The quick tunnel's hostname in one stderr line (lowercased), or undefined. */
export function hostnameIn(line) {
  const match = QUICK_TUNNEL.hostnamePattern.exec(line)
  return match === null ? undefined : match[QUICK_TUNNEL.hostnameGroup].toLowerCase()
}

/**
 * @param deps.spawn - node:child_process `spawn`
 * @param deps.files - `{mkdtemp, writeFile, rm}` of node:fs/promises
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
  /** The current run: `{plan, stopped, child?, dir?, removing?, timer?, watchdog?, delayMs, startedAt?, exited?, unhook?}`. */
  let run
  const OFF = Object.freeze({ state: TUNNEL_STATE.off, reason: null, hostname: null, since: null, restarts: 0 })
  let status = OFF
  const setStatus = (state, { reason = null, hostname = null, since = null, restarts = status.restarts } = {}) => {
    status = Object.freeze({ state, reason, hostname, since, restarts })
  }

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
    setStatus(reason === TUNNEL_REASON.exited ? TUNNEL_STATE.restarting : TUNNEL_STATE.failed, { reason, restarts: status.restarts + 1 })
    logger.warn(LOG.format, LOG.tunnelDown, reason)
    current.timer = timers.setTimeout(() => { current.timer = undefined; void launch(current) }, delay)
  }

  /**
   * Follows one child: its end (exit, a spawn error, or the watchdog: once), and on stderr the
   * hostname and the connected marker, which together make the run ready.
   */
  function follow(current, child) {
    let ended = false
    let pending = ''
    let hostname
    let connected = false
    const end = (reason) => {
      if (ended) return
      ended = true
      timers.clearTimeout(current.watchdog)
      current.child = undefined
      current.unhook?.()
      void removeDir(current)
      current.exited?.()
      retry(current, reason)
    }
    // Not ready in time: the child is killed and its end is reported as `no-hostname` (its own
    // later 'exit' is then ignored, `end` runs once).
    current.watchdog = timers.setTimeout(() => {
      if (ended || current.stopped || status.state === TUNNEL_STATE.ready) return
      child.kill(TUNNEL.signal.kill)
      end(TUNNEL_REASON.noHostname)
    }, QUICK_TUNNEL.readyTimeoutMs)
    // 'error' is also emitted for a failed kill of a live child: only a child that never got a pid
    // (the spawn itself failed) has ended. A listener stays, so a later 'error' never throws.
    child.on(NODE_EVENT.error, (error) => {
      if (child.pid === undefined) end(spawnReasonOf(error))
    })
    child.once(NODE_EVENT.exit, () => end(TUNNEL_REASON.exited))
    child.stderr?.setEncoding?.(TUNNEL.textEncoding)
    child.stderr?.on(NODE_EVENT.data, (chunk) => {
      const lines = (pending + chunk).split(TUNNEL.lineSeparator)
      // Only the unfinished last line is kept, and only its tail: no line of interest is longer.
      pending = lines.pop().slice(-TUNNEL.maxPendingChars)
      if (ended || current.stopped) return
      for (const line of lines) {
        // Only the first hostname of a run counts.
        hostname ??= hostnameIn(line)
        connected ||= line.includes(TUNNEL.connectedMarker)
      }
      if (hostname !== undefined && connected && status.state !== TUNNEL_STATE.ready) {
        timers.clearTimeout(current.watchdog)
        setStatus(TUNNEL_STATE.ready, { hostname, since: now() })
      }
    })
    current.unhook = onHostExit(() => { if (!ended) child.kill(TUNNEL.signal.kill) })
  }

  async function launch(current) {
    if (current.stopped) return
    setStatus(TUNNEL_STATE.starting, { reason: status.reason })
    let configFile
    try {
      current.dir = await files.mkdtemp(join(tmpdir(), TUNNEL.tempPrefix))
      configFile = join(current.dir, TUNNEL.configFile)
      await files.writeFile(configFile, TUNNEL.configText, { mode: TUNNEL.configMode })
    } catch {
      await removeDir(current)
      return retry(current, TUNNEL_REASON.config)
    }
    if (current.stopped) return removeDir(current)
    let child
    try {
      child = spawn(current.plan.program, TUNNEL.args(configFile, current.plan.service), { stdio: TUNNEL.stdio })
    } catch (error) {
      await removeDir(current)
      return retry(current, spawnReasonOf(error))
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
    timers.clearTimeout(current.watchdog)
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
    status = OFF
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
      setStatus(TUNNEL_STATE.starting, { restarts: 0 })
      void launch(run)
    })
  }

  return Object.freeze({
    configure,
    /**
     * `{state, reason, hostname, since, restarts}`: TUNNEL_STATE; TUNNEL_REASON or null (a `starting`
     * after a failure keeps the failure's reason); `hostname` and `since` (when it became ready, ms)
     * only while `ready`; `restarts` counts the runs since the plan began.
     */
    status: () => status,
    close() {
      const done = configure(undefined)
      closed = true
      return done
    },
  })
}
