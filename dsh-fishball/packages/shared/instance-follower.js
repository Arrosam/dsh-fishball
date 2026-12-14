/**
 * fishball-shared's instance follower: the one implementation of "bind to a compatible
 * fishballInstance, report its absence once" (extension points §1). It lives in the library because
 * the amenities (fishball-heartbeat, -taskboard, -consultant, -mail-triage) and fishball-ui's Node row
 * use it and are separate packages since the amenities split (the user, 2026-11-21). It reads only the
 * data-only ui-seam beside it, so each member that bundles the library has everything it needs.
 */
import { types } from 'node:util'
import { SEAM_PAGE_STREAM, UI_INSTANCE } from './ui-seam.js'

const TRACE = Object.freeze({
  tracker: Symbol.for('cordis.tracker'), original: Symbol.for('cordis.original'),
  missing: 'Tracked fishballInstance proxy has no Cordis original',
  untracked: 'fishballInstance is a proxy Cordis did not create',
  cyclic: 'fishballInstance proxy chain loops back on itself',
})

const isObject = (value) => value !== null && (typeof value === 'object' || typeof value === 'function')

/**
 * The verified raw identity behind `instance`. Cordis's original symbol names only the immediate
 * target of one traced proxy, and that target may itself be a traced proxy (a service reached
 * through another traced view), so the whole chain is followed until a value that is not a proxy.
 * Every proxy on the way must be one Cordis traced (it carries the tracker) and supply an object
 * original; a proxy without the tracker, a missing or non-object original, or a chain that comes back
 * to a proxy already seen is refused, so a proxy can never reach the identity comparison. A value
 * that is not a proxy (the provider's raw instance, also carrying the tracker; or none) is itself.
 * @throws {TypeError} for a chain that cannot be verified
 */
function rawIdentity(instance) {
  const seen = new Set()
  let current = instance
  while (types.isProxy(current)) {
    if (seen.has(current)) throw new TypeError(TRACE.cyclic)
    seen.add(current)
    if (!current[TRACE.tracker]) throw new TypeError(TRACE.untracked)
    const original = current[TRACE.original]
    if (!isObject(original) || original === current) throw new TypeError(TRACE.missing)
    current = original
  }
  return current
}

/** Cordis creates a new proxy on each get. Compare verified raw identities only; keep the caller's
 * traced instance for every service call so manager methods can identify the submitting plugin. */
export function sameInstance(left, right) {
  return rawIdentity(left) === rawIdentity(right)
}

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
 * Where followInstance reports a binding that failed on a service event when the row passes no
 * `onError`: one printf line, `ctx.logger(FOLLOWER_LOG.logger).error(FOLLOWER_LOG.bindFailed,
 * host.service, error)`, on the row's own context. The whole error is kept (not only its code):
 * an attach that throws is a bug, and its stack is what finds it. The line does not name the row; a
 * row that wants its own name in it passes its own `onError`. A host without `ctx.logger` (a bare
 * Cordis host, not a DSH profile) has nowhere to report, so there such a failure is only contained.
 */
export const FOLLOWER_LOG = Object.freeze({
  logger: 'fishball-shared',
  bindFailed: 'fishball-instance-bind-failed: binding to %s failed: %s',
})

/** FOLLOWER_LOG's reporter for one row and host: the default `onError` of followInstance. */
const logBindFailure = (ctx, host) => (error) => ctx.logger?.(FOLLOWER_LOG.logger)?.error?.(FOLLOWER_LOG.bindFailed, host.service, error)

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
 * A throwing `attach` (or a throwing dispose of the contribution it replaces) is handled by where it
 * ran. At load it is thrown on, so it fails the row's apply. On a service event it is contained and
 * reported to `onError` (default: FOLLOWER_LOG), never thrown: that event is emitted synchronously
 * by whoever provided the service, which is core's own `ctx.set` of its instance, and Cordis 4's
 * `emit` runs its listeners in one `map` with no per-listener catch. A throw there would fail
 * core's publication and stop every `internal/service` listener registered after this row (other
 * amenities, fishball-ui's page-stream topic) from hearing that the instance arrived.
 *
 * @param {object} ctx - the row's Cordis context (`get`, `on`, `effect`, optional `logger`).
 * @param {{service: string, apiVersion: number, serviceEvent: string}} host - the service contract.
 * @param {(instance: object) => (() => void)} attach - contributes to one instance; returns its dispose.
 * @param {(error: unknown) => void} [onError] - reports a binding that failed on a service event; it
 *   runs inside that event's emit, so it must not throw. Defaults to `ctx.logger` (FOLLOWER_LOG).
 * @returns {{attached: () => boolean}} whether a compatible instance is bound now.
 */
export function followInstance(ctx, host, attach, onError = logBindFailure(ctx, host)) {
  let bound
  let detach
  // The instance whose attach is running now. It is not `bound` until attach returns: one that
  // throws contributed nothing, so the row reads as unbound and the next service event for the
  // instance retries it. (At load the error fails the row's apply; on an event it goes to
  // `onError` and stops there, see above.)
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
    if (sameInstance(instance, attempt ?? bound)) return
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
  ctx.on(host.serviceEvent, (name) => {
    if (name !== host.service) return
    // sync has already released the failed attempt (its catch), so the row reads as unbound.
    try { sync() } catch (error) { onError(error) }
  })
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
 * @param {(error: unknown) => void} [onError] - as followInstance's.
 * @returns {{attached: () => boolean}} followInstance's binding.
 */
export function followCore(ctx, attach, warn, host = FISHBALL_HOST, onError) {
  const binding = followInstance(ctx, host, attach, onError)
  reportCoreMissing(ctx, host, binding, warn)
  return binding
}
