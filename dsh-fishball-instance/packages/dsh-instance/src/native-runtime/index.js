import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn as nodeSpawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { RUNTIME, RUNTIME_LIMITS, READY_CAPABILITIES, LIFETIME, UNINSTALL, EXPOSURE, LIFECYCLE_CODE, NativeRuntimeError, fail, runtimeLimits, loopbackOrigin } from './constants.js'
import { childPortOf, launchPort, originPort, readExposure, trustedAuthority, writeExposure } from './exposure.js'
import { pathsFor, prepareLayout, existingLayout, removeRuntime, exists, jsonPrivate, writePrivate, privateDirectory, launchPath, removeLaunch, removeInterruptedLaunch, lifecycleLog, validId } from './files.js'
import { resolveInstallation, isolatedEnvironment, childExecArgv, initializeProfile, copyChildCode, mainPackageManager, runProbe } from './installation.js'
import { connectWire, ChannelPublisher } from './wire.js'
import { admissionKey, mintTicket } from './ticket.js'
import { launchOverlay } from './overlay.js'
import { captureChildStderr } from './stderr-log.js'
import { preflight as defaultPreflight } from '../native-preflight.js'

/** The `ps` question: the number and, unabridged (`-ww`), the command line of one process. */
const PROCESS_PROBE = Object.freeze({
  args: (pid) => ['-ww', '-p', String(pid), '-o', 'pid=', '-o', 'args='],
  /** Splits the answer after its first column only. */
  columns: /\s+(.*)/s,
})

// launchOverlay is public so a reader can compute a start's overlay operations from the same
// arguments the start uses (paths, record, childModule, limits, control, composed entries, the
// child-side row's `{targetUrl}` from `options.child()` at each start, and the start's port, from
// `options.childPort()`: the instance's configured Fishball port or null for automatic); the
// file each start writes (launches/<instanceId>/launch.patch.yml) holds exactly its result.
export { RUNTIME_LIMITS, NativeRuntimeError, launchOverlay }
export { composedProfile, COMPOSE_RECORD } from './compose.js'
export function createNativeRuntime(options, dependencies = {}) { return new NativeRuntime(options, dependencies) }

/**
 * The host's readiness rule for one health answer (I-READY): the child says `ready`, reports every
 * ready capability (READY_CAPABILITIES: the base services, admission and lifecycle; child.js
 * childReadiness), and names its own loopback web origin. The identity checks are authenticateReady's.
 * @param status - the child's `health` payload
 * @returns {string} the child's web origin
 * @throws {NativeRuntimeError} `NOT_READY`, `MISSING_CAPABILITY`, or `UNSAFE_CHILD_ORIGIN` (both fatal at startup)
 */
export function readyHealth(status) {
  if (status?.state !== RUNTIME.healthState.ready) fail('NOT_READY')
  const capabilities = Array.isArray(status.capabilities) ? status.capabilities : []
  if (!READY_CAPABILITIES.every((name) => capabilities.includes(name))) fail('MISSING_CAPABILITY')
  return loopbackOrigin(status.origin)
}

class NativeRuntime {
  constructor(options, dependencies) {
    if (process.platform === 'win32') fail('UNSUPPORTED_PLATFORM', 'Attached native lifecycle currently requires POSIX.')
    this.options = options
    this.spawn = dependencies.spawn ?? nodeSpawn
    // The process whose launch the child copies (D28): its execPath, execArgv, env and versions.
    this.host = dependencies.host ?? process
    this.limits = runtimeLimits(options.limits)
    // The attached wire's payload channels (wire.js), offered to the host row's parts.
    this.channels = Object.freeze({ providerSync: new ChannelPublisher(), credential: new ChannelPublisher(), childModel: new ChannelPublisher(), exposure: new ChannelPublisher() })
    // The last launch's port (exposure.js launchPort): `{requestedPort, busy}`, automatic until one
    // launched. `busy` is always false now (a busy fixed port fails the start) and stays for older readers.
    this.ports = { requestedPort: null, busy: false }
    this.pending = Promise.resolve()
    this.warnings = []
    this.paths = pathsFor(options.mainHome)
  }
  get hostId() { return this.marker?.hostId }
  /**
   * The provider-sync transport of the attached wire (T16). Its frames are authenticated by the
   * same mutual HMAC proof as every lifecycle request; the instance id is offered beside the
   * transport so the host's bridge can name the child a preview belongs to.
   */
  onProviderSyncTransport(listener) { return this.channels.providerSync.subscribe(listener) }
  /** The `mcp-credential` transport of the attached wire; same authentication as every channel. */
  onCredentialTransport(listener) { return this.channels.credential.subscribe(listener) }
  /** The `child-model` transport of the attached wire; same authentication as every channel. */
  onChildModelTransport(listener) { return this.channels.childModel.subscribe(listener) }
  /** The `child-exposure` transport of the attached wire, on which the child asks (exposure.js). */
  onExposureTransport(listener) { return this.channels.exposure.subscribe(listener) }
  /** The last launch's requested port and `busy` (always false, Decision 1 as revised), for the instance page. */
  launchPorts() { return { ...this.ports } }
  /**
   * Keeps the child's reported Quick access URL (already normalized, exposure.js) for the next
   * launch, in the runtime root proved as uninstall proves it (no link, private): a report only
   * comes from a running child, whose root exists.
   */
  async saveExposure(exposure) {
    const paths = await existingLayout(this.options.mainHome)
    if (!paths) fail('NOT_READY')
    await writeExposure(paths.root, exposure)
  }
  /**
   * The ready child's own web origin (`http://127.0.0.1:<port>`), from the attached generation's
   * health answer, or undefined. It is not a secret: the port alone admits nobody.
   */
  childOrigin() { return this.liveAttached()?.origin }
  /** The attached generation's id (new for every launch, the one its tickets are bound to), or undefined. Not a secret. */
  childGeneration() { return this.liveAttached()?.metadata.instanceId }
  /** The attached generation while its wire is open, else undefined. */
  liveAttached() { return this.attached && !this.attached.wire.closed ? this.attached : undefined }
  /**
   * A single-use admission ticket for the attached generation (design §4.1; ticket.js). Rejects
   * when no child is attached. The key is derived from the lifecycle secret, as the child does.
   */
  async mintTicket({ audience, view, lang }) {
    const attached = this.attached
    if (!attached || attached.wire.closed || this.secret === undefined) fail('NOT_READY')
    return mintTicket(admissionKey(this.secret), { generation: attached.metadata.instanceId, audience, view, lang })
  }
  serial(action) {
    const next = this.pending.then(action, action)
    this.pending = next.catch(() => {})
    return next
  }
  start() { return this.serial(this.beginStartup(signal => this.startInternal(signal))) }
  /** One start's abort signal; a later start, stop or parentExit aborts it. */
  beginStartup(action) {
    const startup = new AbortController()
    this.startup = startup
    return () => action(startup.signal)
  }
  stop() { this.startup?.abort(); return this.serial(() => this.stopInternal()) }
  // Synchronous process-exit hook can close a private pipe but cannot await.
  // EOF lets the child request graceful appExit and enforce its own deadline.
  parentExit() { this.startup?.abort(); this.parentPipe?.destroy() }
  forceOwned() {
    const identity = this.childIdentity
    const child = this.child
    if (!identity || !this.owns(identity, identity.pid) || child.exitCode !== null || child.signalCode !== null) return
    try { child.kill(LIFETIME.forceSignal) } catch { /* Retain ownership; never substitute a PID signal. */ }
  }
  shutdown() {
    this.startup?.abort()
    this.parentExit()
    const began = Date.now()
    let forceTimer, deadlineTimer
    const deadline = new Promise((_, reject) => {
      forceTimer = setTimeout(() => this.forceOwned(), LIFETIME.forceAfterMs)
      deadlineTimer = setTimeout(() => { this.forceOwned(); reject(new NativeRuntimeError('STOP_TIMEOUT')) }, LIFETIME.shutdownTimeoutMs)
    })
    const stopped = this.stop().catch(async error => {
      // Metadata/transport failure cannot cancel escalation or skip pipe grace.
      await delay(Math.max(0, LIFETIME.forceAfterMs - (Date.now() - began)))
      this.forceOwned()
      if (this.childIdentity && this.owns(this.childIdentity, this.childIdentity.pid)) {
        await this.waitOwnedDead()
      }
      throw error
    })
    return Promise.race([stopped, deadline]).finally(() => { clearTimeout(forceTimer); clearTimeout(deadlineTimer) })
  }
  restart() {
    this.startup?.abort()
    return this.serial(this.beginStartup(async signal => { await this.stopInternal(); return this.startInternal(signal) }))
  }
  detach() { return this.serial(async () => {
    this.dropAttached()
    this.child?.unref()
    if (this.marker) await this.log('DETACH')
  }) }
  health() { return this.serial(async () => {
    if (!await exists(path.join(this.paths.root, RUNTIME.marker))) return { state: 'stopped', warnings: [] }
    await this.prepare()
    const record = await this.active()
    if (!record) return this.stopped()
    try { return this.publicHealth(await this.authenticateReady(record)) } catch { return { state: 'unavailable', hostId: this.hostId, instanceId: record.instanceId, warnings: [...this.warnings] } }
  }) }
  /**
   * Delete this home's runtime tree, `<home>/fishball/runtime` (uninstall, design §0.10). Nothing
   * is created when the tree is absent. The tree must first be proven this home's: no symbolic
   * link in its path or its layout directories, and an owner marker naming this home
   * (existingLayout, then prepareLayout, which throws for a missing or foreign marker).
   *
   * The child must be stopped already. A recorded child that is alive is refused with
   * CHILD_RUNNING. One whose state is unknown (no pid record, `ps` unreadable) is refused with
   * CHILD_STATE_UNKNOWN. In both cases nothing is removed.
   * Quitting DSH stops it: the parent pipe closes and the child exits by itself
   * (parent-watch.js, LIFETIME.childExitTimeoutMs). The command does not stop the child itself:
   * a main DSH that still runs owns it and could start it again into the tree being deleted.
   * @returns {Promise<{removed: boolean, root: string}>}
   */
  uninstall() { return this.serial(async () => {
    if (!await existingLayout(this.options.mainHome)) return { removed: false, root: this.paths.root }
    await this.prepare()
    const record = await this.active()
    if (record) {
      const pid = await this.pid(record)
      if (pid === undefined) fail(UNINSTALL.childStateUnknown, UNINSTALL.stateUnknownCause.noPidRecord)
      const alive = await this.alive(pid, record.instanceId)
      if (alive === true) fail(UNINSTALL.childRunning)
      if (alive !== false) fail(UNINSTALL.childStateUnknown, UNINSTALL.stateUnknownCause.probeFailed)
    }
    await removeRuntime(this.paths)
    return { removed: true, root: this.paths.root }
  }) }
  async prepare() {
    const layout = await prepareLayout(this.options.mainHome)
    Object.assign(this, layout)
  }
  stopped() { return { state: 'stopped', hostId: this.hostId, warnings: [...this.warnings] } }
  log(code, reason) { return lifecycleLog(this.paths, code, this.limits.maxLogBytes, reason) }
  async active() {
    const file = path.join(this.paths.root, RUNTIME.active)
    if (!await exists(file)) return undefined
    const record = await jsonPrivate(file)
    if (record.format !== RUNTIME.format || record.hostId !== this.hostId || !validId(record.instanceId) || typeof record.installAnchor !== 'string') fail('INVALID_INSTANCE_RECORD')
    return record
  }
  async pid(record) {
    const file = path.join(launchPath(this.paths, record.instanceId), RUNTIME.pid)
    if (!await exists(file)) return undefined
    const info = await jsonPrivate(file)
    if (info.instanceId !== record.instanceId || info.hostId !== this.hostId || !Number.isSafeInteger(info.pid) || info.pid <= 0) fail('INVALID_PID_RECORD')
    return info.pid
  }
  /** The main process that writes this record: the injected host when it names one, else this process. */
  writerPid() { return Number.isSafeInteger(this.host.pid) ? this.host.pid : process.pid }
  /**
   * Whether the process is alive; undefined when that is unknown.
   * @param instanceId - given for a recorded child. The system hands a dead child's number to
   *   another program after a crash or restart, so a process whose command line does not name this
   *   launch counts as that child being dead: every child is started with `--patch <launch
   *   directory>/launch.patch.yml`. A line without a command proves nothing, so it stays alive.
   */
  async alive(pid, instanceId) {
    if (!pid) return undefined
    try {
      const result = await runProbe(this.spawn, '/bin/ps', PROCESS_PROBE.args(pid), { env: {}, cwd: this.paths.workspace }, this.limits.requestTimeoutMs, this.limits.maxMetadataBytes)
      const [listed, command] = result.output.trim().split(PROCESS_PROBE.columns)
      if (result.code === 0 && listed === String(pid)) return instanceId === undefined || !command || command.includes(instanceId)
      if (result.code === 1 && !result.output.trim()) return false
    } catch { /* Unknown is not dead. */ }
    return undefined
  }
  /**
   * Whether the main process named by `record` is provably gone. Only `false` (the probe answered
   * "dead") is proof; unknown keeps the old, safe refusal — an unowned live child must never be
   * taken over. A record without the field (written before it existed) is always unknown.
   */
  async writerGone(record) {
    const pid = record[RUNTIME.writerPid]
    if (!Number.isSafeInteger(pid) || pid <= 0) return undefined
    return (await this.alive(pid)) === false
  }
  async connect(record) {
    const directory = launchPath(this.paths, record.instanceId)
    const metadata = await jsonPrivate(path.join(directory, RUNTIME.endpoint))
    const endpoint = metadata.endpoint
    if (metadata.hostId !== this.hostId || metadata.instanceId !== record.instanceId) fail('ENDPOINT_IDENTITY_MISMATCH')
    if (endpoint.kind === 'unix') {
      if (endpoint.path !== path.join(directory, RUNTIME.socketName)) fail('INVALID_ENDPOINT')
    } else if (endpoint.kind !== 'tcp' || endpoint.host !== RUNTIME.host || !Number.isSafeInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535) fail('INVALID_ENDPOINT')
    return connectWire(endpoint, record, this.secret, this.limits)
  }
  async query(record, operation) {
    const wire = await this.connect(record)
    try { return await wire.request(operation) } finally { wire.close() }
  }
  publicHealth(status) {
    return { state: status.state, hostId: status.hostId, instanceId: status.instanceId, pid: status.pid, version: status.version, capabilities: [...status.capabilities], warnings: [...this.warnings] }
  }
  async authenticateReady(record) {
    const status = await this.query(record, RUNTIME.operation.health)
    if (status.hostId !== this.hostId || status.instanceId !== record.instanceId || status.pid !== await this.pid(record) || status.version !== record.version || status.installAnchor !== record.installAnchor) fail('CHILD_IDENTITY_MISMATCH')
    return { ...status, origin: readyHealth(status) }
  }
  dropAttached() {
    this.attached?.wire.close()
    this.attached = undefined
    for (const channel of Object.values(this.channels)) channel.drop()
  }
  /**
   * Attach the host's one connection to a ready child (operation `attach`): its payload channels
   * come up on that authenticated wire, and the generation's web origin is the one its health
   * answer named (`status` from authenticateReady, whose origin is already checked).
   */
  async attach(record, status) {
    if (this.attached && !this.attached.wire.closed && this.attached.metadata.instanceId === record.instanceId) return
    this.dropAttached()
    const wire = await this.connect(record)
    try {
      const metadata = await wire.request(RUNTIME.operation.attach)
      const providerSync = wire.providerSyncTransport()
      const credential = wire.credentialTransport()
      const childModel = wire.childModelTransport()
      const exposure = wire.exposureTransport()
      this.attached = { wire, metadata, origin: status.origin }
      wire.once('closed', () => { if (this.attached?.wire === wire) this.dropAttached() })
      const channelMetadata = { instanceId: metadata.instanceId }
      this.channels.providerSync.publish(wire, providerSync, channelMetadata)
      this.channels.credential.publish(wire, credential, channelMetadata)
      this.channels.childModel.publish(wire, childModel, channelMetadata)
      this.channels.exposure.publish(wire, exposure, channelMetadata)
    } catch (error) { wire.close(); throw error }
  }
  /**
   * One start: every failure after the layout proof is logged once as FAILED with its specific
   * code as the reason, including the refusals before the launch directory exists (OWNERSHIP_BUSY,
   * OWNERSHIP_UNCERTAIN, INVALID_INSTALLATION), which used to leave no line at all. A failed
   * layout proof (INVALID_MAIN_HOME, UNSAFE_DIRECTORY, UNOWNED_RUNTIME) means "do not write here",
   * so it is thrown before the logged region; the row still reports it (host.js). The message
   * is not logged: the row publishes it only through its own sanitizer.
   */
  async startInternal(signal) {
    if (signal?.aborted) fail('START_INTERRUPTED')
    await this.prepare()
    try { return await this.launch(signal) } catch (error) {
      const failure = error instanceof NativeRuntimeError ? error : new NativeRuntimeError(error?.code ?? RUNTIME.startFailedCode, String(error?.message ?? ''))
      await this.log('FAILED', failure.code).catch(() => {})
      throw failure
    }
  }
  async launch(signal) {
    this.installation = { ...await resolveInstallation(this.options.installAnchor), packageManager: this.options.packageManager }
    let record = await this.active()
    if (record) {
      let status
      try { status = await this.authenticateReady(record) } catch (error) {
        await this.retirePredecessor(record)
        record = undefined
      }
      if (record) {
        if (this.owns(record, this.childIdentity?.pid)) {
          await this.attach(record, status)
          return this.publicHealth(status)
        }
        // A previous parent owns any lifetime pipe. Authenticate, stop and confirm
        // exit before replacing it; never inherit a raw PID as signal authority.
        await this.stopInternal()
        record = undefined
      }
    }
    // Launched as the main DSH is (D28, HOST_LAUNCH): its own executable and exec arguments, so
    // there is nothing to look up or verify.
    const env = isolatedEnvironment(this.paths, this.host)
    const executable = this.host.execPath
    if (signal?.aborted) fail('START_INTERRUPTED')
    // writerPid travels with the record: active.json is written before the profile is initialized
    // and the child is spawned, and an app update can kill this process in that window. Without the
    // writer's identity such a record can never be proved dead, and every later start refused it
    // (OWNERSHIP_UNCERTAIN, 2026-11-23; see removeInterruptedLaunch in files.js).
    record = { format: RUNTIME.format, hostId: this.hostId, instanceId: randomUUID(), [RUNTIME.writerPid]: this.writerPid(), installAnchor: this.installation.installAnchor, installRoot: this.installation.installRoot, version: this.installation.version }
    try { await writePrivate(path.join(this.paths.root, RUNTIME.active), record, true) } catch (error) { if (error.code === 'EEXIST') fail('OWNERSHIP_BUSY'); throw error }
    const directory = launchPath(this.paths, record.instanceId)
    try {
      await privateDirectory(directory)
      await writePrivate(path.join(directory, RUNTIME.marker), record, true)
      const profile = await initializeProfile(this.paths, this.installation, this.options.preflight ?? defaultPreflight, this.options.mainWorkspaces ?? [], signal, this.options.fishballLiveRepo)
      this.warnings = profile.warnings
      const childModule = await copyChildCode(this.paths, record)
      // The instance's configured Fishball port, read live at each launch as `enabled` is
      // (options.childPort), and the kept Quick access URL (Decision 2): one port for the overlay's
      // webserver row and `--port`, and the URL's host on the /api trust fence. `--trusted-host`
      // reaches DSH's connection row through web-startup (dsh-web-app's patch), a row the overlay
      // leaves alone.
      const exposure = await readExposure(this.paths.root)
      // Recorded before the probe, so a start that fails on a busy port reports that port, not the last launch's.
      // The probe stays here, next to the spawn rather than before the profile work, to keep the window
      // in which another process can take the port as short as possible (the check after ready covers it).
      const requestedPort = childPortOf(this.options.childPort?.())
      this.ports = { requestedPort, busy: false }
      const ports = await launchPort(requestedPort)
      const trusted = trustedAuthority(exposure.exposedUrl)
      // fishball-core tells an instance-run child from a standalone one by this file's path (its
      // cordis.patch.yml, the `overlayPaths` test): change the path there and here together.
      const overlay = path.join(directory, 'launch.patch.yml')
      await writePrivate(overlay, launchOverlay(this.paths, record, childModule, this.limits, this.options.control ?? {}, profile.entries, this.options.child?.() ?? undefined, profile.hmrRoots, { ...ports, trustedHost: trusted ?? null }), true)
      await writePrivate(path.join(directory, RUNTIME.packageManager), await mainPackageManager(this.installation, env), true)
      const preload = pathToFileURL(path.join(path.dirname(childModule), 'src/native-runtime/parent-watch.js')).href
      const args = [...childExecArgv(this.host.execArgv), '--import', preload, this.installation.bin, '--profile', RUNTIME.profileName, '--patch', overlay, '--host', RUNTIME.host, '--port', String(ports.port), '--no-open', ...(trusted === undefined ? [] : ['--trusted-host', trusted])]
      if (signal?.aborted) fail('START_INTERRUPTED')
      // stderr is piped into a bounded, redacted private log (B6) so a row that fails to mount is
      // diagnosable; stdout stays ignored as before.
      const child = this.spawn(executable, args, { cwd: this.paths.workspace, env, detached: true, stdio: ['ignore', 'ignore', 'pipe', 'pipe'] })
      captureChildStderr(child.stderr, this.paths, this.limits.maxLogBytes)
      this.child = child
      this.parentPipe = child.stdio[LIFETIME.parentFd]
      this.parentPipe?.on('error', () => {})
      this.parentPipe?.unref()
      this.childIdentity = { hostId: record.hostId, instanceId: record.instanceId, pid: child.pid }
      let spawnFailed = false
      child.once('error', () => { spawnFailed = true })
      child.once('exit', () => {
        if (this.child === child) this.options.onExit?.()
      })
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', () => reject(new NativeRuntimeError('SPAWN_FAILED'))) })
      child.unref()
      await writePrivate(path.join(directory, RUNTIME.pid), { hostId: this.hostId, instanceId: record.instanceId, pid: child.pid })
      await this.log('START')
      const deadline = Date.now() + this.limits.startupTimeoutMs
      let status
      while (Date.now() < deadline) {
        if (signal?.aborted) fail('START_INTERRUPTED')
        if (spawnFailed || child.exitCode !== null || child.signalCode !== null) fail('CHILD_EXITED')
        try { status = await this.authenticateReady(record); break } catch (error) {
          if (RUNTIME.fatalStartupCodes.includes(error.code)) throw error
        }
        await delay(this.limits.pollIntervalMs)
      }
      if (!status) fail('STARTUP_TIMEOUT')
      // A fixed port must be the one the ready child listens on: should the port be taken between the
      // probe and the child's own listen and the child still come up elsewhere, that is the fallback
      // I-01 removed, so it fails as a busy port does (the catch below stops the child).
      if (ports.requestedPort !== null && originPort(status.origin) !== ports.requestedPort) fail(LIFECYCLE_CODE.portBusy, EXPOSURE.portBusyDetail(ports.requestedPort, RUNTIME.host))
      await this.attach(record, status)
      await this.log('READY')
      if (signal?.aborted) fail('START_INTERRUPTED')
      if (child.exitCode !== null || child.signalCode !== null) fail('CHILD_EXITED')
      return this.publicHealth(status)
    } catch (error) {
      if (this.owns(record, this.childIdentity?.pid) && Number.isSafeInteger(this.childIdentity?.pid)) await this.stopOwned(record).catch(() => {})
      else if (await exists(path.join(directory, RUNTIME.marker))) await removeLaunch(this.paths, record)
      throw error
    }
  }
  /**
   * Retire a recorded instance that is not a ready child, before this owner starts its own.
   *
   * Upgrade from the old native build reaches this every time: the previous main DSH exits without
   * stopping its child, and that child is still inside its parent-loss exit window
   * (parent-watch.js, at most LIFETIME.childExitTimeoutMs) when this main reaches appReady. It
   * answers the HMAC wire but never reports the current capabilities, so authenticateReady refuses it.
   * Refusing outright left Fishball failed on every upgrade start, so the authenticated stop that
   * stopInternal already sends to a ready predecessor is sent here too. Its exit is then confirmed
   * by passive polling only: no PID is ever signalled. The wait covers the exit window, which is
   * longer than the host's stop bound (that bound is for shutdown inside DSH's exit grace; startup
   * has its own, longer budget). A process that is still alive after it remains a refusal.
   */
  async retirePredecessor(record) {
    const pid = await this.pid(record)
    if (!pid) {
      // An interrupted launch: pid.json is written right after the spawn, so its absence means the
      // child never announced itself. Retire the record only when the main that wrote it is provably
      // dead (nothing can then be mid-launch); otherwise keep refusing, as the live-child rule asks.
      if (await this.writerGone(record) === true) {
        await removeInterruptedLaunch(this.paths, record)
        await this.log('RECOVER')
        return
      }
      fail('OWNERSHIP_UNCERTAIN', 'An interrupted launch has no process identity; refusing automatic takeover.')
    }
    if (await this.alive(pid, record.instanceId) !== false) {
      try { await this.query(record, RUNTIME.operation.stop) } catch { /* already closing its endpoint: wait below */ }
      try { await this.waitDead(record, Math.max(this.limits.stopTimeoutMs, LIFETIME.childExitTimeoutMs)) } catch {
        fail('CHILD_UNREACHABLE', 'An existing instance did not exit; refusing a duplicate writer.')
      }
    }
    await removeLaunch(this.paths, record)
    await this.log('RECOVER')
  }
  owns(record, pid) {
    return this.child && this.childIdentity?.hostId === record.hostId && this.childIdentity?.instanceId === record.instanceId && this.childIdentity?.pid === pid && this.child.pid === pid
  }
  async waitOwnedDead() {
    const child = this.child
    const deadline = Date.now() + this.limits.stopTimeoutMs
    do {
      if (child.exitCode !== null || child.signalCode !== null) return
      await delay(this.limits.pollIntervalMs)
    } while (Date.now() < deadline)
    fail('STOP_TIMEOUT')
  }
  async waitDead(record, timeoutMs = this.limits.stopTimeoutMs) {
    if (this.owns(record, this.childIdentity?.pid)) return this.waitOwnedDead()
    const deadline = Date.now() + timeoutMs
    const pid = await this.pid(record) ?? (this.owns(record, this.childIdentity?.pid) ? this.childIdentity.pid : undefined)
    do {
      if (this.owns(record, pid)) {
        if (this.child.exitCode !== null || this.child.signalCode !== null) return
      } else if (await this.alive(pid, record.instanceId) === false) return
      await delay(this.limits.pollIntervalMs)
    } while (Date.now() < deadline)
    fail('STOP_TIMEOUT', 'Private process exit is not confirmed; its ownership record is retained.')
  }
  async stopOwned(record) {
    const child = this.child
    if (!this.owns(record, this.childIdentity?.pid)) fail('CHILD_UNREACHABLE')
    // A closed lifetime pipe (parentExit, every shutdown) has already asked the child for DSH's
    // graceful appExit (parent-watch.js). DSH treats a SIGTERM that arrives during that exit as an
    // interrupt and exits at once (dsh profile-boot createProcessShutdown, 0.2.1-rc.5 to 0.2.2-rc.5),
    // which can cut a credential write between its lock file's creation and its PID record. The
    // empty .credentials.yaml.lock it leaves is never reclaimed, so every later start of the child
    // failed on it (2026-12-01). The child is then only waited for; the force signal stays the
    // escalation, and only a child whose graceful exit overruns it can still leave such a lock.
    if (!this.parentPipe?.destroyed && child.exitCode === null && child.signalCode === null) child.kill(LIFETIME.gracefulSignal)
    try { await this.waitDead(record) } catch {
      this.forceOwned()
      await this.waitDead(record)
    }
    await removeLaunch(this.paths, record)
    this.child = undefined
  }
  async stopInternal() {
    if (!await exists(path.join(this.paths.root, RUNTIME.marker))) return { state: 'stopped', warnings: [] }
    await this.prepare()
    const record = await this.active()
    this.dropAttached()
    if (!record) return this.stopped()
    // The stop path (Retry/restart) meets the same interrupted launch: clearing the proved-dead
    // record is the repair its Retry needs, instead of a CHILD_UNREACHABLE that leaves the row
    // failed for good (2026-11-23).
    if (!await this.pid(record) && await this.writerGone(record) === true) {
      await removeInterruptedLaunch(this.paths, record)
      this.child = undefined
      await this.log('RECOVER')
      return this.stopped()
    }
    try { await this.query(record, RUNTIME.operation.stop) } catch {
      if (this.owns(record, this.childIdentity?.pid)) {
        await this.stopOwned(record)
        await this.log('STOP')
        return this.stopped()
      }
      if (await this.alive(await this.pid(record), record.instanceId) !== false) fail('CHILD_UNREACHABLE', 'No authenticated stop endpoint or owned ChildProcess; refusing PID-only signals.')
    }
    try { await this.waitDead(record) } catch (error) {
      if (!this.owns(record, this.childIdentity?.pid)) throw error
      await this.stopOwned(record)
      await this.log('STOP')
      return this.stopped()
    }
    await removeLaunch(this.paths, record)
    this.child = undefined
    await this.log('STOP')
    return this.stopped()
  }
}
