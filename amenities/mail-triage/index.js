import path from 'node:path'
import { FISHBALL_HOST, followCore } from 'fishball-shared/instance-follower'
import { TIME, hasBinding, normalizeConfig } from './src/config-values.js'
import { mailProducer } from './src/delivery.js'
import { createImap } from './src/imap.js'
import { createModel } from './src/model.js'
import { createRulesRepository, mountRules } from './src/rules.js'
import { mountSettings } from './src/settings.js'
import { createShadow } from './src/shadow.js'
import { openShadowStore } from './src/store.js'

export { Config } from './src/config.js'
export const name = mailProducer
// Neither a missing nor an incompatible Fishball core may stop the child loading.
export const inject = []

const HOST = Object.freeze({ ...FISHBALL_HOST, profile: 'profileContext', child: 'nativeRuntime', credentials: 'credentials' })
const LOG = Object.freeze({
  coreMissing: 'No compatible Fishball core: mail triage is inactive.',
  startFailed: 'Mail triage could not start.', tickFailed: 'Mail triage background work failed.',
  stopFailed: 'Mail triage did not shut down cleanly.',
})
const TIMER = Object.freeze({ minMs: TIME.secondMs, maxMs: TIME.dayMs })
/** The core manager methods a bound row needs; handing important mail to Fishball is the feature. */
const MANAGER_API = Object.freeze(['registerSetup', 'sessionId', 'enqueueWake', 'mailWakeStatus', 'registerMailWakePolicy', 'refreshMailWakePolicy'])
const ABORT = 'abort'

const PORTS = Object.freeze({ createImap, createModel, openShadowStore, createShadow, now: Date.now, setTimeout, clearTimeout })

/**
 * Everything one core binding acquired. Host registrations are withdrawn at once, newest first; the
 * ports (store lease, IMAP, watcher) close newest first only after every earlier withdrawal settled.
 * Releases chain, so a later call (a store whose open was still running) frees only what was
 * acquired since and never closes a port before an earlier route withdrawal finished.
 */
class MailBindingLifetime {
  #withdrawals = []
  #ports = []
  #tail = Promise.resolve()
  register(dispose) { if (typeof dispose === 'function') this.#withdrawals.push(dispose) }
  own(port) { this.#ports.push(port); return port }
  release() {
    const withdrawn = Promise.allSettled(this.#withdrawals.splice(0).reverse().map(async dispose => dispose()))
    const released = this.#tail.then(async () => {
      let failure = (await withdrawn).find(result => result.status === 'rejected')
      for (const port of this.#ports.splice(0).reverse()) {
        try { await port.close() } catch (reason) { failure ??= { reason } }
      }
      if (failure) throw failure.reason
    })
    this.#tail = released.catch(() => {})
    return released
  }
}

export function apply(ctx, value) {
  applyWith(ctx, value)
}

// Code-only seams for isolated hosts; config cannot substitute any of these dependencies.
export function applyWith(ctx, value, overrides) {
  const config = normalizeConfig(value)
  const { host, port, user, mailbox, credentialRef } = config
  const bound = hasBinding(config)
  const identity = bound ? { host, port, user, mailbox } : 'unbound-settings'

  const logger = ctx.logger(name)
  const ports = { ...PORTS, ...overrides }
  const { now } = ports
  let retiring = Promise.resolve()
  let stopCurrent
  let disposed = false
  // The follower can detach synchronously on service changes; a row unload must also
  // await the complete retirement so a reload can reacquire the same account lease.
  ctx.effect(() => () => { disposed = true; return stopCurrent?.() ?? retiring })
  followCore(ctx, ({ manager }) => {
    const appReady = ctx.get(HOST.appReady)
    const lifetime = new MailBindingLifetime()
    let starting
    let stopping
    let stopped = false
    let shadow
    let timeout

    function schedule(status) {
      if (stopped || disposed) return
      ports.clearTimeout(timeout)
      // The watcher combines active deadlines; a paused watcher may still report its last
      // reconnect deadline for status, which must not schedule a tick.
      const dueAt = status.nextTickAt
      if (!Number.isFinite(dueAt)) return
      timeout = ports.setTimeout(() => { void tick() }, Math.min(TIMER.maxMs, Math.max(TIMER.minMs, dueAt - now())))
      timeout?.unref?.()
    }

    async function tick() {
      if (stopped) return
      try {
        await shadow.tick()
        if (!stopped) schedule(shadow.status())
      } catch {
        if (stopped) return
        logger.warn(LOG.tickFailed)
        schedule({ nextTickAt: now() + TIME.tickRetryMs })
      }
    }

    async function start() {
      if (stopped || disposed) return
      // A main/standalone profile can also provide a compatible Fishball core.
      // Only the instance's authenticated child lifecycle row supplies nativeRuntime.
      const child = ctx.get(HOST.child)
      if (!child?.hostId || !child?.instanceId) return
      const home = ctx.get(HOST.profile)?.home
      if (typeof home !== 'string' || !path.isAbsolute(home) || (bound &&
          (typeof ctx.get(HOST.credentials)?.resolve !== 'function' || MANAGER_API.some(method => typeof manager?.[method] !== 'function')))) {
        logger.warn(LOG.startFailed)
        return
      }
      const store = lifetime.own(await ports.openShadowStore(path.join(home, name), identity))
      if (stopped || disposed) return
      // Do not carry a pre-binding route grant to a newly configured mailbox.
      if (!bound) { lifetime.register(mountSettings(ctx, { config, store, now })); return }
      // The watcher closes its mailbox; until it exists the mailbox is closed directly.
      let mail
      lifetime.own({ close: () => (shadow ?? mail)?.close() })
      // Mail is read as the server announces it (or the connection drops), never on an interval.
      const mailChanged = () => { if (stopped || !shadow) return; shadow.mailChanged(); ports.clearTimeout(timeout); void tick() }
      mail = ports.createImap({ config, resolvePassword: async () => (await ctx.get(HOST.credentials)?.resolve(credentialRef))?.value, onChange: mailChanged })
      const model = ports.createModel({ ctx, config, ownerSelection: () => stopped ? null : store.read(state => state.ownerSettings) })
      // Core's owner-Stop latch, where this core exposes it (fishball-core mailWakeStopped); without it the status
      // says unknown and hand-offs are tried as before.
      // It throws while core could not load its durable queue (and so its Stop): that reads as unknown (null). The
      // hand-off then asks core, which refuses during a Stop anyway.
      const wakeStopped = typeof manager.mailWakeStopped !== 'function' ? undefined : () => {
        try { return manager.mailWakeStopped() === true } catch { return null }
      }
      const wake = {
        submit: ({ dedupeKey, text }) => manager.enqueueWake({ source: name, key: dedupeKey, wake: true, summary: text }),
        status: manager.mailWakeStatus, stopped: wakeStopped, refresh: () => manager.refreshMailWakePolicy(),
      }
      shadow = ports.createShadow({ config, store, mail, model, now, wake })
      lifetime.register(manager.registerMailWakePolicy(request => !stopped && shadow.allowWake(request)))
      function refreshPolicy() {
        if (store.signal?.aborted) wake.refresh()
        else shadow.settingsChanged()
      }
      const offSettings = store.onSettingsChange?.(refreshPolicy)
      lifetime.register(offSettings)
      store.signal?.addEventListener(ABORT, refreshPolicy, { once: true })
      lifetime.register(() => store.signal?.removeEventListener(ABORT, refreshPolicy))
      lifetime.register(mountSettings(ctx, { config, store, now, wakeStopped,
        resumeWake: typeof manager.resumeMailWakeAfterOwnerStop === 'function'
          ? async () => { await manager.resumeMailWakeAfterOwnerStop(); if (!stopped) void tick() } : undefined,
        onChange() { if (!stopped) { if (!offSettings) refreshPolicy(); ports.clearTimeout(timeout); void tick() } } }))
      const activeManager = { sessionId: () => stopped ? undefined : manager.sessionId() }
      const rules = createRulesRepository(store)
      lifetime.register(manager.registerSetup(name, (agentCtx, live) => {
        if (!stopped) mountRules(agentCtx, live, activeManager, rules)
      }))
      // No manager activation is needed to read the Inbox. This promise is owned by shadow.close().
      void tick()
    }

    function ready() {
      if (stopped || disposed || starting) return
      starting = retiring.then(start).catch(async () => {
        if (!stopped) logger.warn(LOG.startFailed)
        // A partial start withdraws what it registered now, not when the row is unloaded.
        try { await lifetime.release() } catch { logger.warn(LOG.stopFailed) }
      })
    }

    const cancelReady = typeof appReady?.onReady === 'function' ? appReady.onReady(ready) : undefined
    function stop() {
      if (stopped) return stopping
      stopped = true
      cancelReady?.()
      ports.clearTimeout(timeout)
      // Stop reading the Inbox now, as before the lifetime existed; release() reports a failed close.
      Promise.resolve(shadow?.close()).catch(() => {})
      // Withdraw now; a store still opening is released when its open settles, so a new
      // compatible instance (which waits on this promise) can reacquire the account lease.
      const released = Promise.all([lifetime.release(), Promise.resolve(starting).then(() => lifetime.release())])
      retiring = stopping = Promise.all([retiring, released]).then(() => {}).catch(() => { logger.warn(LOG.stopFailed) })
      return stopping
    }
    stopCurrent = stop
    return stop
  }, () => logger.warn(LOG.coreMissing), HOST)
}
