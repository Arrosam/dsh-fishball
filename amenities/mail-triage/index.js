import path from 'node:path'
import { followInstance, reportCoreMissing } from 'fishball-shared/instance-follower'
import { MODE, TIME, normalizeConfig } from './src/config-values.js'
import { createImap } from './src/imap.js'
import { createModel } from './src/model.js'
import { mountRules } from './src/rules.js'
import { mountSettings } from './src/settings.js'
import { createShadow } from './src/shadow.js'
import { openShadowStore } from './src/store.js'

export { Config } from './src/config.js'
export const name = 'fishball-mail-triage'
// Neither a missing nor an incompatible Fishball core may stop the child loading.
export const inject = []

const HOST = Object.freeze({
  service: 'fishballInstance', apiVersion: 2, serviceEvent: 'internal/service',
  appReady: 'appReady', profile: 'profileContext', child: 'nativeRuntime', credentials: 'credentials',
})
const LOG = Object.freeze({
  coreMissing: 'No compatible Fishball core: mail triage is inactive.',
  startFailed: 'Mail triage could not start.', tickFailed: 'Mail triage background work failed.',
  stopFailed: 'Mail triage did not shut down cleanly.',
})
const TIMER = Object.freeze({ minMs: TIME.secondMs, maxMs: TIME.dayMs })

const PORTS = Object.freeze({ createImap, createModel, openShadowStore, createShadow, now: Date.now, setTimeout, clearTimeout })

export function apply(ctx, value) {
  applyWith(ctx, value)
}

// Code-only seams for isolated hosts; config cannot substitute any of these dependencies.
export function applyWith(ctx, value, overrides) {
  // DSH projects the Shadow default before apply; an unbound row can be staged without a timezone.
  const config = normalizeConfig(value?.mode === MODE.shadow && (!value.user || !value.credentialRef) ? { ...value, mode: undefined } : value)
  const { host, port, user, mailbox, credentialRef, pollIntervalSeconds } = config
  const bound = Boolean(user && credentialRef)
  const identity = bound ? { host, port, user, mailbox } : 'unbound-settings'

  const logger = ctx.logger(name)
  const ports = { ...PORTS, ...overrides }
  const { now } = ports
  const retryMs = pollIntervalSeconds * TIME.secondMs
  let retiring = Promise.resolve()
  let stopCurrent
  let disposed = false
  // The follower can detach synchronously on service changes; a row unload must also
  // await the complete retirement so a reload can reacquire the same account lease.
  ctx.effect(() => () => { disposed = true; return stopCurrent?.() ?? retiring })
  const binding = followInstance(ctx, HOST, ({ manager }) => {
    const appReady = ctx.get(HOST.appReady)
    let starting
    let stopping
    let closing
    let stopped = false
    let store
    let mail
    let shadow
    let unregister
    let unmountSettings
    let unmountPolicy
    let offSettings
    let offStoreAbort
    let timeout
    const closePorts = () => closing ??= (async () => {
      try { await (shadow ? shadow.close() : mail?.close()) }
      finally { await store?.close() }
    })()

    function schedule(status) {
      if (stopped || disposed) return
      ports.clearTimeout(timeout)
      // The watcher combines active deadlines; a paused watcher may still report its last
      // poll deadline for status, which must not schedule a tick.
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
        schedule({ nextTickAt: now() + retryMs })
      }
    }

    function ready() {
      if (stopped || disposed || starting) return
      starting = retiring.then(async () => {
        if (stopped || disposed) return
        // A main/standalone profile can also provide a compatible Fishball core.
        // Only the instance's authenticated child lifecycle row supplies nativeRuntime.
        const child = ctx.get(HOST.child)
        if (!child?.hostId || !child?.instanceId) return
        const home = ctx.get(HOST.profile)?.home
        if (typeof home !== 'string' || !path.isAbsolute(home) || (bound &&
            (typeof ctx.get(HOST.credentials)?.resolve !== 'function' || typeof manager?.registerSetup !== 'function' ||
            typeof manager?.sessionId !== 'function'))) {
          logger.warn(LOG.startFailed)
          return
        }
        store = await ports.openShadowStore(path.join(home, name), identity)
        if (stopped || disposed) return
        // Do not carry a pre-binding route grant to a newly configured mailbox.
        if (!bound) { unmountSettings = mountSettings(ctx, { config, store, now, allowLive: false }); return }
        mail = ports.createImap({ config, resolvePassword: async () => (await ctx.get(HOST.credentials)?.resolve(credentialRef))?.value })
        const model = ports.createModel({ ctx, config, ownerSelection: () => stopped ? null : store.read().ownerSettings })
        const wake = typeof manager.notify === 'function' && typeof manager.registerMailWakePolicy === 'function'
          ? { submit: ({ dedupeKey, text }) => manager.notify({ pluginId: name, dedupeKey, text, wake: true }),
            status: manager.mailWakeStatus } : undefined
        shadow = ports.createShadow({ config, store, mail, model, now, wake })
        if (wake) unmountPolicy = manager.registerMailWakePolicy(request => !stopped && shadow.allowWake(request))
        unmountSettings = mountSettings(ctx, { config, store, now, allowLive: Boolean(wake) && config.mode !== MODE.off, effectiveMode: () => shadow.status().mode,
          resumeWake: wake && typeof manager.resumeMailWakeAfterOwnerStop === 'function'
            ? async () => { await manager.resumeMailWakeAfterOwnerStop(); if (!stopped) void tick() } : undefined,
          onChange() { if (!stopped) { if (!offSettings) refreshPolicy(); ports.clearTimeout(timeout); void tick() } } })
        function refreshPolicy() {
          manager.refreshMailWakePolicy?.()
          if (!store.signal?.aborted) shadow.settingsChanged()
        }
        offSettings = store.onSettingsChange?.(refreshPolicy)
        store.signal?.addEventListener('abort', refreshPolicy, { once: true })
        offStoreAbort = () => store.signal?.removeEventListener('abort', refreshPolicy)
        const activeManager = { sessionId: () => stopped ? undefined : manager.sessionId() }
        unregister = manager.registerSetup(name, (agentCtx, live) => {
          if (!stopped) mountRules(agentCtx, live, activeManager, shadow)
        })
        // No manager activation is needed to poll. This promise is owned by shadow.close().
        void tick()
      }).catch(async () => {
        if (!stopped) logger.warn(LOG.startFailed)
        try { await closePorts() } catch { logger.warn(LOG.stopFailed) }
      })
    }

    const cancelReady = typeof appReady?.onReady === 'function' ? appReady.onReady(ready) : undefined
    function stop() {
      if (stopped) return stopping
      stopped = true
      cancelReady?.()
      ports.clearTimeout(timeout)
      unregister?.()
      unmountSettings?.()
      offSettings?.()
      offStoreAbort?.()
      unmountPolicy?.()
      // If a tick is running, close it now; if we were opening the store, wait to
      // release the acquired lease. A new compatible instance waits on this promise.
      const closed = shadow ? closePorts() : Promise.resolve(starting).then(closePorts)
      retiring = stopping = Promise.all([retiring, closed]).then(() => {}).catch(() => { logger.warn(LOG.stopFailed) })
      return stopping
    }
    stopCurrent = stop
    return stop
  })
  reportCoreMissing(ctx, HOST, binding, () => logger.warn(LOG.coreMissing))
}
