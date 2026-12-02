import { Buffer } from 'node:buffer'
import { LIMITS, MODE, SETTINGS, TIME, normalizeConfig } from './config-values.js'
import { prepareModelRoute } from './model.js'
import { EXTRA_FIELDS, recordWith, settingsFields, validSettingsFields } from './settings-fields.js'
import { settingsStatus } from './settings-status.js'

export const SETTINGS_ROUTE = '/api/fishball/mail-triage/settings'
export const RESUME_ROUTE = '/api/fishball/mail-triage/resume'
const FETCH = Object.freeze({
  get: 'GET', post: 'POST', buffered: 'buffered', streaming: 'streaming', maxBodyBytes: 4096,
  fetchSite: 'sec-fetch-site', sameOrigin: 'same-origin', direct: 'none', origin: 'origin', host: 'host',
  contentType: 'content-type', json: 'application/json',
  headers: Object.freeze({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }),
  ok: 200, invalid: 400, forbidden: 403, conflict: 409, unavailable: 503,
})
const CODE = Object.freeze({
  invalid: 'invalid-settings', forbidden: 'origin-denied', conflict: 'revision-conflict',
  unavailable: 'settings-unavailable', route: 'route-unavailable',
  excerpt: 'excerpt-consent-required', wake: 'wake-consent-required',
})
const CATALOG = Object.freeze({
  llm: 'llm', text: 'text', disclosure: 'external', ready: 'ready', partial: 'partial', empty: 'empty', error: 'error',
  listConcurrency: 8,
})
const INITIAL_REVISION = 0
const ROUTE_KEYS = Object.freeze(['provider', 'model'])
const SAVE_KEYS = Object.freeze(['revision', 'mode', 'route', 'excerptConsent', 'wakeConsent', 'pollIntervalSeconds', 'digestTime', 'timeZone'])
const FORM_KEYS = [...SAVE_KEYS, ...EXTRA_FIELDS]
const hasBinding = config => Boolean(config?.user && config?.credentialRef)
const routePart = value => typeof value === 'string' && value.length > 0 && value.length <= LIMITS.senderBytes &&
  value === value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value)
const sameRoute = (a, b) => a?.provider === b?.provider && a?.model === b?.model
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: FETCH.headers })
const refusal = (status, code) => json(status, { ok: false, code })

/** One authoritative saved snapshot. Config may supply defaults but never a route or consent. */
export function readOwnerSettings(config, state) {
  const saved = state?.ownerSettings
  const base = saved ?? {
    revision: INITIAL_REVISION, mode: config?.mode === MODE.off ? MODE.off : MODE.shadow,
    route: null, excerptConsent: false, wakeConsent: false,
    pollIntervalSeconds: config?.pollIntervalSeconds ?? SETTINGS.pollIntervalSeconds,
    digestTime: config?.digestTime ?? SETTINGS.digestTime, timeZone: config?.timeZone ?? null,
  }
  return { ...Object.fromEntries(SAVE_KEYS.map(key => [key, base[key]])), ...settingsFields(saved, config) }
}

function sameOrigin(connection, request) {
  const { headers } = request
  const site = headers.get(FETCH.fetchSite)
  if (!headers.get(FETCH.host)) return false
  if (request.method === FETCH.post) {
    if (!headers.get(FETCH.origin) || (site !== null && site !== FETCH.sameOrigin)) return false
  } else if (site !== null && site !== FETCH.sameOrigin && site !== FETCH.direct) return false
  // Use the native Host/Origin fence and admission check; the bridge rewrites Request.url to dsh.internal.
  return connection.requestRejection({ headers }) === undefined
}

async function readJson(request) {
  if (request.headers.get(FETCH.contentType)?.split(';')[0].trim().toLowerCase() !== FETCH.json) return
  if (!request.body) return
  const reader = request.body.getReader()
  const chunks = []
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > FETCH.maxBodyBytes) { void reader.cancel().catch(() => {}); return }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'))
  } catch { /* Intentionally omit body and parser diagnostics. */ }
  finally { reader.releaseLock() }
}

async function parseSave(request, config, current) {
  const save = await readJson(request)
  const hasFields = recordWith(save, FORM_KEYS)
  if (!hasFields && !recordWith(save, SAVE_KEYS)) return
  try {
    const { revision, mode, route, excerptConsent, wakeConsent, pollIntervalSeconds, digestTime, timeZone } = save
    if (!Number.isSafeInteger(revision) || revision < INITIAL_REVISION || revision === Number.MAX_SAFE_INTEGER ||
        typeof excerptConsent !== 'boolean' || typeof wakeConsent !== 'boolean' ||
        (route === null ? excerptConsent : !recordWith(route, ROUTE_KEYS) || !ROUTE_KEYS.every(key => routePart(route[key]))) ||
        !Object.values(MODE).includes(mode) ||
        (timeZone === null ? mode === MODE.live || hasBinding(config) && mode === MODE.shadow : !routePart(timeZone))) return
    normalizeConfig({ mode: timeZone === null ? MODE.off : mode, pollIntervalSeconds, digestTime, timeZone: timeZone ?? undefined })
    const result = { ...settingsFields(current, config), ...save }
    if (!validSettingsFields(result)) return
    return result
  } catch { /* Only expose an invalid-settings refusal, not submitted text or validation details. */ }
}

function linkedDeadline(signal) {
  const deadline = AbortSignal.timeout(TIME.operationMs)
  return signal ? AbortSignal.any([signal, deadline]) : deadline
}

// listModels has no signal parameter on rc.3. Bound the owner request even if a metadata lookup stalls.
async function beforeAbort(signal, operation) {
  signal.throwIfAborted()
  let abort
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try { return await Promise.race([cancelled, operation()]) }
  finally { signal.removeEventListener('abort', abort) }
}

async function listedModels(llm, provider, signal) {
  const entries = await beforeAbort(signal, () => llm.listModels(provider))
  if (!Array.isArray(entries)) throw new TypeError(CODE.route)
  return entries.filter(entry => routePart(entry?.id) && (entry.provider === undefined || entry.provider === provider) &&
    (entry.inputModalities === undefined || (Array.isArray(entry.inputModalities) && entry.inputModalities.includes(CATALOG.text))))
}

async function pickable(llm, route, signal) {
  try { return Boolean(await beforeAbort(signal, () => prepareModelRoute(llm, route, signal))) }
  catch { return false }
}

async function readCatalog(llm, modelsFor, signal) {
  try {
    const entries = await beforeAbort(signal, () => llm.listProviders())
    if (!Array.isArray(entries)) return { status: CATALOG.error, providers: [] }
    const known = new Set()
    const providers = entries.filter(entry => routePart(entry?.id) && !known.has(entry.id) && known.add(entry.id))
    const groups = []
    let next = 0, completed = 0
    // Catalog membership is advisory. Bound discovery locally, retain groups that completed, and
    // reserve exact preparation for the single selected route rather than probing every listing.
    async function listProviders() {
      while (!signal.aborted && next < providers.length) {
        const index = next++
        const { id, name } = providers[index]
        let listed
        try { listed = await modelsFor(id) } catch { continue }
        const seen = new Set()
        const models = listed.filter(model => !seen.has(model.id) && seen.add(model.id)).map(model => ({
          id: model.id, name: routePart(model.name) ? model.name : model.id, disclosure: CATALOG.disclosure,
        }))
        if (models.length) groups[index] = { id, name: routePart(name) ? name : id, models }
        completed++
      }
    }
    await Promise.all(Array.from({ length: Math.min(CATALOG.listConcurrency, providers.length) }, listProviders))
    const visible = groups.filter(Boolean)
    const status = completed === providers.length ? (visible.length ? CATALOG.ready : CATALOG.empty) :
      (visible.length ? CATALOG.partial : CATALOG.error)
    return { status, providers: visible }
  } catch { return { status: CATALOG.error, providers: [] } }
}

async function routeIsAvailable(llm, route, signal, listing = listedModels(llm, route.provider, signal)) {
  try {
    const models = await listing
    return models.some(model => model.id === route.model) && await pickable(llm, route, signal)
  } catch { return false }
}

/** Mount only on the hosted child. DSH's exact Fetch registry rejects non-owner peers before invoking this handler. */
export function mountSettings(ctx, { config, store, onChange, effectiveMode, resumeWake, allowLive = true, now = Date.now } = {}) {
  // Fetch is optional for headless child profiles; Cordis access must be explicit.
  const connection = ctx.get?.('connection') ?? Object.getOwnPropertyDescriptor(ctx, 'connection')?.value
  if (typeof connection?.fetch?.register !== 'function' || typeof connection.requestRejection !== 'function') return
  const lifetime = new AbortController()
  const llm = () => ctx.get(CATALOG.llm)
  const snapshot = () => readOwnerSettings(config, store?.read())

  async function get(signal) {
    const state = store?.read()
    const settings = readOwnerSettings(config, state)
    const service = llm()
    const listings = new Map()
    const modelsFor = provider => {
      if (!listings.has(provider)) listings.set(provider, listedModels(service, provider, signal))
      return listings.get(provider)
    }
    const [catalog, routeAvailable] = await Promise.all([
      readCatalog(service, modelsFor, signal),
      settings.route ? routeIsAvailable(service, settings.route, signal, modelsFor(settings.route.provider)) : false,
    ])
    const mode = effectiveMode?.(settings) ?? (!store || !hasBinding(config) ? MODE.off : settings.mode)
    return json(FETCH.ok, { ok: true, settings, effectiveMode: mode, routeAvailable, catalog, allowLive,
      status: settingsStatus(config, settings, state, now()) })
  }

  async function post(request, signal) {
    if (!store) return refusal(FETCH.unavailable, CODE.unavailable)
    const current = snapshot()
    const save = await parseSave(request, config, current)
    if (!save) return refusal(FETCH.invalid, CODE.invalid)
    if (current.revision !== save.revision) return refusal(FETCH.conflict, CODE.conflict)
    const changedRoute = !sameRoute(save.route, current.route)
    const enablingLive = save.mode === MODE.live && current.mode !== MODE.live
    const restoringWake = save.mode === MODE.live && save.wakeConsent && !current.wakeConsent
    if (enablingLive && !save.wakeConsent) return refusal(FETCH.invalid, CODE.wake)
    if (enablingLive && !allowLive) return refusal(FETCH.conflict, CODE.unavailable)
    if ((save.route && changedRoute || enablingLive || restoringWake) && !save.excerptConsent) return refusal(FETCH.invalid, CODE.excerpt)
    // A stale/missing route never blocks privacy revocation. Only a new grant or activation must probe.
    if ((save.excerptConsent && (changedRoute || !current.excerptConsent || enablingLive || restoringWake)) &&
        !await routeIsAvailable(llm(), save.route, signal)) return refusal(FETCH.conflict, CODE.route)
    const settings = await store.change(draft => {
      signal.throwIfAborted()
      if (readOwnerSettings(config, draft).revision !== save.revision) return undefined
      // Both clocks are reset even when the watcher is paused or running the other mode.
      if (save.digestEnabled !== current.digestEnabled) {
        draft.digestSchedule = null
        if (draft.livePlan) draft.livePlan.digestSchedule = null
      }
      // Route and checkbox share one revision, so no dispatch can combine a new route with old consent.
      draft.ownerSettings = { ...save, revision: save.revision + 1 }
      return draft.ownerSettings
    })
    if (!settings) return refusal(FETCH.conflict, CODE.conflict)
    // The commit already succeeded; an observer failure cannot turn it into a failed Save.
    try { void Promise.resolve(onChange?.()).catch(() => {}) } catch { /* Runtime can resnapshot on its own. */ }
    return json(FETCH.ok, { ok: true, settings })
  }

  async function resume(request, signal) {
    if (!recordWith(await readJson(request), [])) return refusal(FETCH.invalid, CODE.invalid)
    signal.throwIfAborted()
    // Clearing Stop is an explicit owner action, never a consequence of changing settings.
    await resumeWake()
    return json(FETCH.ok, { ok: true })
  }

  const withdraw = []
  const register = (path, methods, requestBody, run) => connection.fetch.register({
    path, methods, requestBody,
    async fetch(request) {
      if (lifetime.signal.aborted) return refusal(FETCH.unavailable, CODE.unavailable)
      try {
        if (!sameOrigin(connection, request)) return refusal(FETCH.forbidden, CODE.forbidden)
      } catch { return refusal(FETCH.forbidden, CODE.forbidden) }
      const signal = linkedDeadline(AbortSignal.any([lifetime.signal, request.signal]))
      try { return await run(request, signal) }
      catch { return refusal(FETCH.unavailable, CODE.unavailable) }
    },
  })
  try {
    // The rc.3 streaming bridge attaches a body even to GET; the Fetch constructor rejects that.
    withdraw.push(register(SETTINGS_ROUTE, [FETCH.get, FETCH.post], FETCH.buffered, (request, signal) =>
      request.method === FETCH.get ? get(signal) : post(request, signal)))
  } catch { return undefined }
  if (typeof resumeWake === 'function') {
    try { withdraw.push(register(RESUME_ROUTE, [FETCH.post], FETCH.streaming, resume)) }
    catch { /* A conflicting resume route leaves settings available and Stop intact. */ }
  }
  return () => {
    lifetime.abort()
    return Promise.all(withdraw.splice(0).map(async drop => drop?.()))
  }
}
