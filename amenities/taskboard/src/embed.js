/** Browser-facing Board routing only. A configured address never grants frame admission. */
const BOARD_HOST = Object.freeze({
  absolute: /^(https?):\/\/([^/]+)(\/.*)?$/iu,
  unsafe: /[\s\p{Cc}\\?#]/u,
  unsafeAuthority: /[@%]/u,
  safeSegment: /^[\p{L}\p{M}\p{N}._~\-]+$/u,
  dotSegments: Object.freeze(['.', '..']),
  loopback: Object.freeze(['localhost', '127.0.0.1', '[::1]']),
  http: 'http:',
  root: '/',
  services: Object.freeze({ app: 'webApp', startup: 'webStartup', listener: 'webServer', hostedRuntime: 'nativeRuntime' }),
})

function canonicalPath(path) {
  // Inspect the unparsed path: URL removes dot segments before the caller can reject them.
  const { root } = BOARD_HOST
  const segments = path.split(root).slice(1)
  if (segments.at(-1) === '') segments.pop()
  const encoded = []
  for (const raw of segments) {
    let segment
    try { segment = decodeURIComponent(raw) } catch { return undefined }
    if (!BOARD_HOST.safeSegment.test(segment) || BOARD_HOST.dotSegments.includes(segment)) return undefined
    encoded.push(encodeURIComponent(segment))
  }
  return ['', ...encoded, ''].join(root)
}

/** Canonical trailing-slash base URL, or undefined for invalid/unsafe input. No network access. */
export function canonicalBoardHost(value, { connectorOrigin } = {}) {
  if (typeof value !== 'string' || BOARD_HOST.unsafe.test(value)) return undefined
  const parts = BOARD_HOST.absolute.exec(value)
  if (!parts || BOARD_HOST.unsafeAuthority.test(parts[2])) return undefined
  const path = canonicalPath(parts[3] ?? BOARD_HOST.root)
  if (!path) return undefined
  const url = URL.parse(value)
  if (!url || url.origin === URL.parse(connectorOrigin)?.origin) return undefined
  if (url.protocol === BOARD_HOST.http) {
    // WHATWG accepts abbreviated and numeric IPv4 aliases; only exact loopback names are allowed.
    const authority = parts[2].toLowerCase()
    if (!BOARD_HOST.loopback.some((name) => authority === name || authority.startsWith(name + ':'))) return undefined
  }
  return url.origin + path
}

/** An exact browser origin, not a URL containing a route, credentials or wildcard. */
export function connectorOrigin(value) {
  if (typeof value !== 'string') return undefined
  const base = canonicalBoardHost(value)
  const parsed = URL.parse(value)
  return base && parsed && (value === parsed.origin || value === parsed.origin + '/') ? parsed.origin : undefined
}

function readAddress(service, method) {
  try { return service?.[method]?.() } catch { return undefined } // DSH throws before the listener starts.
}

/** Owner-only settings projection; effective is a routing hint, not capability or admission. */
export function boardHostSettings(ctx, configured, { connectorOrigin } = {}) {
  const validate = (value) => canonicalBoardHost(value, { connectorOrigin })
  const selected = canonicalBoardHost(configured) ?? null
  if (configured != null) return { configured: selected, effective: validate(selected) ?? null }

  const services = BOARD_HOST.services
  const startup = ctx.get(services.startup)?.publicUrl
  const advertised = readAddress(ctx.get(services.app), 'getAdvertisedUrl')
  const listener = readAddress(ctx.get(services.listener), 'getOrigin')
  // On rc.3 webApp advertises either the configured URL or its bind origin, without a flag.
  // Only use a distinct deployment advertisement if the listener origin is known. A bare listener
  // address is an Automatic default only inside the instance's authenticated native runtime.
  const explicit = listener && advertised && advertised !== listener && canonicalBoardHost(advertised) !== canonicalBoardHost(listener)
    ? advertised : startup
  if (explicit != null) return { configured: null, effective: validate(explicit) ?? null }
  const isHosted = ctx.get(services.hostedRuntime) != null
  const loopback = BOARD_HOST.loopback.includes(URL.parse(listener)?.hostname)
  return { configured: null, effective: isHosted && loopback ? validate(listener) ?? null : null }
}
