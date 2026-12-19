/**
 * Slice C owner routes for scheduled Watch checks: POST pause/resume on DSH's owner-only
 * `connection.fetch`. They only forward the validated JSON body to slice A's service owner
 * methods (`WATCH_SERVICE_SURFACE.owner`); auth, CSRF and owner admission stay the host's.
 */
import { ROUTE } from './constants/host.js'
import { CODE, canonicalProjectCode } from './constants/transitions.js'
import { isRecord, refusal, refusalValue } from './input.js'
import { WATCH_ROUTE, WATCH_SERVICE_SURFACE } from './watch/constants.js'

/** Clear refusal when a bound taskboard service predates the Watch owner methods. */
const WATCH_ROUTE_CODE = Object.freeze({ unavailable: 'watch-unavailable' })

const STATUS_OF = Object.freeze(Object.fromEntries([
  ...[[ROUTE.status.badRequest, [CODE.invalidInput, CODE.limitReached, CODE.defaultProject]],
    [ROUTE.status.notFound, [CODE.notFound, CODE.projectNotFound, CODE.procedureNotFound]],
    [ROUTE.status.unavailable, [CODE.unavailable, CODE.archiveIncomplete, CODE.reopenFailed, WATCH_ROUTE_CODE.unavailable]]]
    .flatMap(([status, codes]) => codes.map((code) => [code, status])),
]))
const statusOf = (code) => STATUS_OF[code] ?? ROUTE.status.conflict
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: ROUTE.json })

/** Thrown refusals use the board's envelope/status table; a typed core refusal keeps its conflict code. */
const refused = (error) => {
  const code = canonicalProjectCode(error?.code)
  if (!error?.transition && error?.projectRefusal === true && typeof code === 'string' && code !== '' && !Object.values(CODE).includes(code)) {
    return json(ROUTE.status.conflict, { ok: false, code, ...(error.field === undefined ? {} : { field: error.field }), ...(error.details ?? {}) })
  }
  if (!error?.transition && code === WATCH_ROUTE_CODE.unavailable) {
    return json(ROUTE.status.unavailable, { ok: false, code, ...(error.field === undefined ? {} : { field: error.field }), ...(error.details ?? {}) })
  }
  const value = refusalValue(code === error?.code ? error : { ...error, code })
  return json(statusOf(value.code), value)
}
const refusedValue = (value) => {
  const code = canonicalProjectCode(typeof value.code === 'string' ? value.code : '')
  if (!Object.values(CODE).includes(code) && code !== WATCH_ROUTE_CODE.unavailable) return json(ROUTE.status.unavailable, { ok: false, code: CODE.unavailable })
  return json(statusOf(code), { ...value, ok: false, code })
}
const bodyOf = async (request) => {
  try { const body = await request.json(); if (!isRecord(body)) throw new Error(); return body } catch { throw refusal(CODE.invalidInput) }
}

export function registerWatchRoutes(ctx, { service } = {}) {
  const bound = () => {
    const current = service()
    if (!current) throw refusal(CODE.unavailable)
    return current
  }
  const route = (methodName) => async (request) => {
    try {
      const current = bound()
      const body = await bodyOf(request)
      const method = current[methodName]
      if (typeof method !== 'function') throw refusal(WATCH_ROUTE_CODE.unavailable)
      const result = await method.call(current, body)
      if (isRecord(result) && result.ok === false) return refusedValue(result)
      return json(ROUTE.status.ok, { ...(isRecord(result) ? result : {}), ok: true })
    } catch (error) { return refused(error) }
  }
  const disposers = []
  try {
    for (const [path, methodName] of [
      [WATCH_ROUTE.pause, WATCH_SERVICE_SURFACE.owner.pause],
      [WATCH_ROUTE.resume, WATCH_SERVICE_SURFACE.owner.resume],
    ]) {
      disposers.push(ctx.connection.fetch.register({
        path, methods: [ROUTE.post], requestBody: ROUTE.requestBody, fetch: route(methodName),
      }))
    }
  } catch (error) {
    // Withdraw a partial registration so one failed route never leaves half the pair mounted.
    for (const withdraw of disposers.splice(0)) { try { withdraw?.() } catch { /* each disposer runs */ } }
    throw error
  }
  let disposed = false
  return async () => {
    if (disposed) return
    disposed = true
    await Promise.all(disposers.splice(0).map((withdraw) => Promise.resolve(withdraw?.()).catch(() => {})))
  }
}
