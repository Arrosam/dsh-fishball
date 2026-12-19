/**
 * Host-scope Watch service port (`ctx.provide('fishballWatch', port)`). It verifies the delivered
 * schedule receipt against DSH's history before delegating board validation/commit to slice A's
 * bound `service.watch`; when that coordinator is not bound it returns a clear unavailable refusal
 * instead of throwing. No model-supplied ids are used and nothing sensitive is logged.
 */
import { WATCH_HOST_PORT, WATCH_SERVICE_SURFACE } from './constants.js'
import { WATCH_FINISH_REFUSAL } from './finish-contract.js'
import { matchesWatchReceipt, watchRunIdentity } from './identity.js'
import { WATCH_ASYNC, awaitCancellable, sleep } from './async.js'
import { TRUSTED_ID } from './trusted-provider-ids.js'
import { isRecord } from '../input.js'

export const WATCH_HOST_REFUSAL = Object.freeze({ unavailable: 'unavailable' })
export const WATCH_HOST_PORT_LIMITS = Object.freeze({
  scheduleService: 'schedule',
  historyLimit: 20,
  historyTimeoutMs: WATCH_ASYNC.timeoutMs,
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

async function wait(ms, signal) {
  if (aborted(signal)) return
  try { await sleep(ms, signal) } catch { /* abort ends the bounded retry loop */ }
}

function normalizeProviderRecords(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (out.length >= TRUSTED_ID.maxRecords) break
    if (!isRecord(item) || typeof item.source !== 'string' || typeof item.id !== 'string') continue
    const source = item.source.trim()
    const id = item.id.trim()
    if (source === '' || id === '' || id.length > TRUSTED_ID.maxIdChars) continue
    const aliases = Array.isArray(item.aliases)
      ? [...new Set(item.aliases
          .filter((alias) => typeof alias === 'string')
          .map((alias) => alias.trim())
          .filter((alias) => alias !== '' && alias !== id && alias.length <= TRUSTED_ID.maxIdChars))]
        .slice(0, TRUSTED_ID.maxAliases)
      : []
    out.push({
      source, id,
      ...(aliases.length === 0 ? {} : { aliases }),
      ...(typeof item.subject === 'string' ? { subject: item.subject.slice(0, TRUSTED_ID.maxFieldChars) } : {}),
      ...(typeof item.sender === 'string' ? { sender: item.sender.slice(0, TRUSTED_ID.maxFieldChars) } : {}),
      ...(typeof item.date === 'string' ? { date: item.date.slice(0, TRUSTED_ID.maxFieldChars) } : {}),
      ...(typeof item.conversation === 'string' ? { conversation: item.conversation.slice(0, TRUSTED_ID.maxFieldChars) } : {}),
    })
  }
  return out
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
      providerRecords: normalizeProviderRecords(request.providerRecords),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    },
  }
}

/** Bounded, cancellable history wait for the receipt binding this session, message and occurrence. */
async function verifyReceipt(schedule, request) {
  const { identity, sessionId, messageId, signal } = request
  for (let attempt = 1; attempt <= WATCH_HOST_PORT_LIMITS.receiptAttempts; attempt += 1) {
    if (aborted(signal)) return { status: 'aborted' }
    let page
    try {
      page = await awaitCancellable(
        schedule.history({ id: identity.scheduleId, limit: WATCH_HOST_PORT_LIMITS.historyLimit }),
        { signal, timeoutMs: WATCH_HOST_PORT_LIMITS.historyTimeoutMs },
      )
    } catch (error) {
      if (aborted(signal) || error?.code === WATCH_ASYNC.aborted) return { status: 'aborted' }
      if (error?.code === WATCH_ASYNC.timeout) return { status: 'unavailable' }
      return { status: 'unavailable' }
    }
    if (aborted(signal)) return { status: 'aborted' }
    const records = Array.isArray(page?.records) ? page.records : []
    const receipt = records.find((item) => matchesWatchReceipt(item, { sessionId, messageId, occurrenceAt: identity.occurrenceAt }))
    if (receipt) return { status: 'matched', receipt, records }
    if (attempt < WATCH_HOST_PORT_LIMITS.receiptAttempts) {
      await wait(WATCH_HOST_PORT_LIMITS.receiptRetryMs, signal)
      if (aborted(signal)) return { status: 'aborted' }
    }
  }
  return { status: 'pending' }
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
      ...(typeof error.hint === 'string' ? { hint: error.hint } : {}),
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
      if (receipt.status === 'aborted' || receipt.status === 'pending') return receiptPending()
      if (receipt.status === 'unavailable') return unavailable()
      return delegate(service, methods.finish, {
        ...request,
        receiptVerified: true,
        verifiedReceipt: receipt.receipt,
        historyRecords: receipt.records,
      })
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
