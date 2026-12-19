/**
 * Host-scope Watch service port (`ctx.provide('fishballWatch', port)`). It verifies the delivered
 * schedule receipt against DSH's history before delegating board validation/commit to slice A's
 * bound `service.watch`; when that coordinator is not bound it returns a clear unavailable refusal
 * instead of throwing. No model-supplied ids are used and nothing sensitive is logged.
 */
import { WATCH_HOST_PORT, WATCH_SERVICE_SURFACE } from './constants.js'
import { WATCH_FINISH_REFUSAL } from './finish-contract.js'
import { matchesWatchReceipt, watchRunIdentity } from './identity.js'
import { isRecord } from '../input.js'

export const WATCH_HOST_REFUSAL = Object.freeze({ unavailable: 'unavailable' })
export const WATCH_HOST_PORT_LIMITS = Object.freeze({
  scheduleService: 'schedule',
  historyLimit: 20,
  receiptAttempts: 4,
  receiptRetryMs: 50,
})

const unavailable = () => ({ ok: false, code: WATCH_HOST_REFUSAL.unavailable, retryable: true })
const receiptPending = () => ({ ok: false, code: WATCH_FINISH_REFUSAL.receiptPending, retryable: true })
const invalid = (field) => ({ ok: false, code: WATCH_FINISH_REFUSAL.invalid, ...(field === undefined ? {} : { field }) })

function lookup(ctx, serviceName) {
  try {
    if (typeof ctx?.get === 'function') {
      const found = ctx.get(serviceName)
      if (found !== undefined) return found
    }
  } catch { /* an absent service lookup is unavailable, not a crash */ }
  return ctx?.[serviceName]
}

function aborted(signal) { return signal?.aborted === true }

function wait(ms, signal) {
  return new Promise((resolve) => {
    if (aborted(signal)) { resolve(); return }
    let timer
    const done = () => {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener?.('abort', done)
      resolve()
    }
    timer = setTimeout(done, ms)
    signal?.addEventListener?.('abort', done, { once: true })
  })
}

function normalizeRequest(request) {
  if (!isRecord(request)) return { error: invalid() }
  if (!isRecord(request.identity)) return { error: invalid('identity') }
  let identity
  try {
    identity = watchRunIdentity({
      scheduleId: request.identity.scheduleId,
      occurrenceAt: request.identity.occurrenceAt,
    })
  } catch (error) {
    return { error: invalid(error?.field ?? 'identity') }
  }
  if (typeof request.sessionId !== 'string' || request.sessionId.trim() === '') return { error: invalid('sessionId') }
  if (typeof request.messageId !== 'string' || request.messageId.trim() === '') return { error: invalid('messageId') }
  if (!isRecord(request.result)) return { error: invalid('result') }
  return {
    request: {
      identity,
      sessionId: request.sessionId,
      messageId: request.messageId,
      result: request.result,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    },
  }
}

/** Bounded history wait for the receipt binding this session, message and canonical occurrence. */
async function verifyReceipt(schedule, request) {
  const { identity, sessionId, messageId, signal } = request
  for (let attempt = 1; attempt <= WATCH_HOST_PORT_LIMITS.receiptAttempts; attempt += 1) {
    if (aborted(signal)) return 'aborted'
    let page
    try {
      page = await schedule.history({ id: identity.scheduleId, limit: WATCH_HOST_PORT_LIMITS.historyLimit })
    } catch { return 'unavailable' }
    if (aborted(signal)) return 'aborted'
    const records = Array.isArray(page?.records) ? page.records : []
    if (records.some((receipt) => matchesWatchReceipt(receipt, { sessionId, messageId, occurrenceAt: identity.occurrenceAt }))) {
      return 'matched'
    }
    if (attempt < WATCH_HOST_PORT_LIMITS.receiptAttempts) {
      await wait(WATCH_HOST_PORT_LIMITS.receiptRetryMs, signal)
      if (aborted(signal)) return 'aborted'
    }
  }
  return 'pending'
}

function currentCoordinator(service) {
  try {
    const current = typeof service === 'function' ? service() : service
    const coordinator = current?.[WATCH_SERVICE_SURFACE.coordinator]
    return isRecord(coordinator) ? coordinator : undefined
  } catch { return undefined }
}

export function watchRefusalFromError(error) {
  if (typeof error?.code === 'string' && error.code !== '') {
    return {
      ok: false,
      code: error.code,
      ...(typeof error.field === 'string' ? { field: error.field } : {}),
      ...(typeof error.retryable === 'boolean' ? { retryable: error.retryable } : {}),
    }
  }
  return unavailable()
}

async function delegate(service, method, argument) {
  const coordinator = currentCoordinator(service)
  if (coordinator === undefined || typeof coordinator[method] !== 'function') return unavailable()
  try {
    const result = await coordinator[method](argument)
    return isRecord(result) && typeof result.ok === 'boolean' ? result : unavailable()
  } catch (error) { return watchRefusalFromError(error) }
}

/** Build one Host port; reads the current binding and Host schedule service on every call. */
export function createWatchHostPort(ctx, { service } = {}) {
  const methods = WATCH_SERVICE_SURFACE.methods
  return Object.freeze({
    async finish(rawRequest) {
      const parsed = normalizeRequest(rawRequest)
      if (parsed.error !== undefined) return parsed.error
      const request = parsed.request
      if (aborted(request.signal)) return receiptPending()
      const schedule = lookup(ctx, WATCH_HOST_PORT_LIMITS.scheduleService)
      if (typeof schedule?.history !== 'function') return unavailable()
      const receipt = await verifyReceipt(schedule, request)
      if (receipt === 'aborted' || receipt === 'pending') return receiptPending()
      if (receipt === 'unavailable') return unavailable()
      return delegate(service, methods.finish, request)
    },
    inspect(query) {
      return delegate(service, methods.inspect, query)
    },
    reconcile(request) {
      return delegate(service, methods.reconcile, request)
    },
  })
}

/** Provide the Host port once per taskboard row apply; the returned disposer withdraws it. */
export function provideWatchHost(ctx, { service } = {}) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.provide !== 'function') return undefined
  return ctx.provide(WATCH_HOST_PORT.service, createWatchHostPort(ctx, { service }))
}
