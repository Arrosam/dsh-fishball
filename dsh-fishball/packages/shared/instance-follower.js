/**
 * fishball-shared's instance follower: the one implementation of "bind to a compatible
 * fishballInstance, report its absence once" (extension points §1). It lives in the library because
 * the amenities (fishball-heartbeat, -taskboard, -consultant, -mail-triage) and fishball-ui's Node row
 * use it and are separate packages since the amenities split (the user, 2026-11-21). It reads only the
 * data-only ui-seam beside it, so each member that bundles the library has everything it needs.
 */
import { SEAM_PAGE_STREAM, UI_INSTANCE } from './ui-seam.js'

/**
 * The host contract of core's current `fishballInstance` (MULTI-0, apiVersion 2): the one copy every
 * Fishball row binds through, so a row cannot drift to another version and silently never attach.
 * - `service`: core's service name (`UI_INSTANCE.service`);
 * - `apiVersion`: the version core's main row publishes. It is `SEAM_PAGE_STREAM.apiVersion` (the
 *   instance that carries the page member), never `UI_INSTANCE.apiVersion`, which still reads the
 *   pre-MULTI-0 1 for old readers;
 * - `serviceEvent`: Cordis' service-change event (both supported SDKs);
 * - `appReady`: DSH's app-ready service (reportCoreMissing).
 * A row that reads more host services extends it, `Object.freeze({...FISHBALL_HOST, profile: …})`;
 * a row bound to another version passes its own host to followInstance / reportCoreMissing.
 */
export const FISHBALL_HOST = Object.freeze({
  service: UI_INSTANCE.service,
  apiVersion: SEAM_PAGE_STREAM.apiVersion,
  serviceEvent: 'internal/service',
  appReady: 'appReady',
})

/**
 * Keep one contribution bound to the live, compatible `fishballInstance` (extension points §1).
 *
 * A missing service or another `apiVersion` is an "older instance": nothing is attached. The
 * service may arrive after this row (the app row publishes it after an asynchronous chat start),
 * be replaced, or disappear. Cordis emits `internal/service` for each of these in both supported
 * SDKs (`ReflectService.notify`, also on the provider's ACTIVE transition), so the binding follows
 * it without timers or a required inject, which would block activation on an older instance.
 *
 * The binding is released by a row effect, never by apply's return value: Cordis runs a
 * function-declaration `apply` as a constructor (`isConstructor`, then `new apply(ctx, config)`)
 * and discards what it returns, so a returned disposer would never run on disable.
 *
 * @param {object} ctx - the row's Cordis context (`get`, `on`, `effect`).
 * @param {{service: string, apiVersion: number, serviceEvent: string}} host - the service contract.
 * @param {(instance: object) => (() => void)} attach - contributes to one instance; returns its dispose.
 * @returns {{attached: () => boolean}} whether a compatible instance is bound now.
 */
export function followInstance(ctx, host, attach) {
  let bound
  let detach
  // The instance whose attach is running now. It is not `bound` until attach returns: one that
  // throws contributed nothing, so the row reads as unbound and the next service event for the
  // instance retries it. (At load the error fails the row's apply instead; on an event it reaches
  // whoever emitted `internal/service`, unchanged, so the failure stays visible.)
  let attempt
  // Also ends a running attempt, so a row disposed or a core replaced or removed while attach runs
  // makes that attempt give its contribution back instead of binding.
  const release = () => {
    const done = detach
    bound = detach = attempt = undefined
    done?.()
  }
  const sync = () => {
    // Strict get: a provider that is not ACTIVE (still loading or unloading) reads as absent.
    const instance = ctx.get(host.service)
    // While attach runs, only another instance (or none) is a change: attach may provide a service
    // and re-enter for the same one.
    if (instance === (attempt ?? bound)) return
    // Never keep contributions in a replaced or removed instance.
    release()
    if (instance?.apiVersion !== host.apiVersion) return
    attempt = instance
    let dispose
    try {
      dispose = attach(instance)
    } catch (error) {
      if (attempt === instance) attempt = undefined
      throw error
    }
    // Superseded while attach ran: give the contribution back at once, never touching a newer binding.
    if (attempt !== instance) return void dispose?.()
    attempt = undefined
    bound = instance
    detach = dispose
  }
  sync()
  ctx.on(host.serviceEvent, (name) => { if (name === host.service) sync() })
  ctx.effect(() => release)
  return { attached: () => bound !== undefined }
}

/**
 * R-FB-06: without fishball-core the row only logs one `fishball-core-missing` line, once per load.
 *
 * The check runs at the DSH's app ready, not at row load: core is the last bundle (design §8),
 * so this row normally loads before core's app row publishes the instance, and a load-time check
 * would report a core that is about to arrive. The app row publishes before boot settles, and app
 * ready commits only after it (dsh profile-boot, both SDKs), so a core that is present is bound by
 * then. `onReady` calls a late listener at once, which covers a row enabled after boot. A host
 * without `appReady` (a bare Cordis host, not a DSH profile) has no ready moment, so the check
 * runs at load there. An instance that arrives later is still attached by followInstance; the
 * line is not withdrawn, because it reports the state at ready. A core with another `apiVersion`
 * is an "older instance" (extension points §1) and also reads as missing.
 *
 * @param {object} ctx - the row's Cordis context (`get`, `effect`).
 * @param {{appReady: string}} host - the name of DSH's app-ready service.
 * @param {{attached: () => boolean}} binding - followInstance's result.
 * @param {() => void} warn - writes the one line.
 */
export function reportCoreMissing(ctx, host, binding, warn) {
  const check = () => { if (!binding.attached()) warn() }
  const appReady = ctx.get(host.appReady)
  if (typeof appReady?.onReady !== 'function') {
    check()
    return
  }
  // The disposer cancels a listener that has not fired when the row is disabled before ready.
  ctx.effect(() => appReady.onReady(check))
}

/**
 * An amenity row's whole core binding: followInstance, then reportCoreMissing, over one host.
 *
 * @param {object} ctx - the row's Cordis context (`get`, `on`, `effect`).
 * @param {(instance: object) => (() => void)} attach - as followInstance's.
 * @param {() => void} warn - writes the row's one missing-core line (reportCoreMissing).
 * @param {{service: string, apiVersion: number, serviceEvent: string, appReady: string}} [host]
 *   defaults to FISHBALL_HOST; pass an extension of it when the row reads more services.
 * @returns {{attached: () => boolean}} followInstance's binding.
 */
export function followCore(ctx, attach, warn, host = FISHBALL_HOST) {
  const binding = followInstance(ctx, host, attach)
  reportCoreMissing(ctx, host, binding, warn)
  return binding
}
