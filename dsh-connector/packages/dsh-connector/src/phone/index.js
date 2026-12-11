/**
 * Phone pairing, the connector side, token first (docs/design/zero-config-pairing/ARCH.md): the
 * phone redemption (./redeem.js), the tunnel door (./door.js) and its route map (./routes.js), the
 * quick tunnel (./tunnel.js), the request marks and tunnel gate (./gate.js) and the QR (v1, ./qr.js).
 *
 * `createPhone({tokens, isPaired, readSettings, tunnel, door, renderer, dshName, timers})` owns one
 * rule (ARCH §3.6): **the door and cloudflared run while an enabled token entry with `phone: true`
 * exists.**
 * - `sync()`: on one serial chain: wanted → `door.open()`, then `tunnel.configure({program,
 *   service})`; not wanted → `tunnel.configure(undefined)`, then `door.close()`. A door that cannot
 *   bind leaves the tunnel unconfigured and reports `door-unavailable`, and is tried again after
 *   TUNNEL.backoff (as cloudflared is; the panel says it retries by itself), or at the next `sync()`.
 *   C-WIRE calls it after every settings change (every token list change included);
 * - `qr(entryKey, value)`: the reveal panel's "隧道" (the owner exposes the token they were just
 *   shown): exposes the entry, syncs, and answers the QR once the tunnel is ready (ARCH §2, §3.8);
 * - `state()`: the settings page's `phone` block; `hostname()`: the tunnel's hostname now, or null
 *   (the door's Host rule and the tunnel gate read it per request);
 * - `close()`: stops cloudflared, then closes the door; closed for good (a later `sync` or `qr`, such as
 *   a phone/qr request still in flight, opens nothing).
 */
import { oauthUrls } from '../../mcp-schema/index.js'
import { EXPOSE } from '../tokens/constants.js'
import { serialChain } from '../serial.js'
import { PHONE_ROUTE_REFUSAL, TUNNEL, TUNNEL_DOOR, TUNNEL_REASON, TUNNEL_STATE, UNSET_TEXT } from './constants.js'
import { loadQrRenderer, pairingPayload } from './qr.js'

export { createPhoneRedemption } from './redeem.js'
export { doorRoutes } from './routes.js'
export { pairingPayload, qrSvg, loadQrRenderer } from './qr.js'
export { createTunnel } from './tunnel.js'
export { createTunnelDoor } from './door.js'
export { createRequestMarks, tunnelAwareGate, tunnelGateFor } from './gate.js'
export { PHONE_ROUTE_REFUSAL, TUNNEL_REASON, TUNNEL_STATE } from './constants.js'

/** A setting's text, trimmed, or undefined when it is absent, not a string or blank. */
const settingText = (value) => (typeof value === 'string' && value.trim() !== UNSET_TEXT ? value.trim() : undefined)

/** The door as cloudflared's `--url` names it. */
const serviceOf = (port) => TUNNEL_DOOR.serviceScheme + TUNNEL_DOOR.bindHost + TUNNEL_DOOR.portSeparator + port

const DOOR_UNAVAILABLE = Object.freeze({ state: TUNNEL_STATE.failed, reason: TUNNEL_REASON.doorUnavailable, hostname: null, since: null, restarts: 0 })

/**
 * @param deps.tokens - the token registry (`list`, `expose`)
 * @param deps.isPaired - `(entryKey) => boolean` (the pair store's `pairOf`)
 * @param deps.readSettings - `() => {phone: {cloudflared}}` (src/settings `read`)
 * @param deps.tunnel - ./tunnel.js `createTunnel(...)`
 * @param deps.door - ./door.js `createTunnelDoor(...)`
 * @param deps.renderer - `() => Promise<(payload) => Promise<svg>>` (default ./qr.js `loadQrRenderer`)
 * @param deps.dshName - `() => string`: the DSH base name the QR's `n` carries
 * @param deps.timers - `{setTimeout, clearTimeout}` (the door's retry)
 */
export function createPhone({ tokens, isPaired, readSettings, tunnel, door, renderer = loadQrRenderer, dshName, timers = globalThis }) {
  const chain = serialChain()
  let doorFailed = false
  let closed = false
  let retryTimer
  let retryMs = TUNNEL.backoff.firstMs

  const wanted = () => tokens.list().some((entry) => entry.phone === true && entry.enabled)
  const program = () => settingText(readSettings().phone?.cloudflared) ?? TUNNEL.program

  /** A door that could not bind is tried again after the tunnel's backoff, doubling up to its cap. */
  function retryDoor() {
    timers.clearTimeout(retryTimer)
    const delay = retryMs
    retryMs = Math.min(retryMs * TUNNEL.backoff.factor, TUNNEL.backoff.maxMs)
    retryTimer = timers.setTimeout(() => { retryTimer = undefined; void sync().catch(() => {}) }, delay)
  }
  function doorSettled() {
    doorFailed = false
    retryMs = TUNNEL.backoff.firstMs
    timers.clearTimeout(retryTimer)
    retryTimer = undefined
  }

  const sync = () => chain(async () => {
    if (closed) return
    if (!wanted()) {
      doorSettled()
      await tunnel.configure(undefined)
      await door.close()
      return
    }
    let port
    try { port = await door.open() } catch {
      doorFailed = true
      await tunnel.configure(undefined)
      retryDoor()
      return
    }
    doorSettled()
    await tunnel.configure(Object.freeze({ program: program(), service: serviceOf(port) }))
  })

  /** The tunnel's status as the page shows it: a door that could not bind is the tunnel's failure. */
  const tunnelStatus = () => (doorFailed ? DOOR_UNAVAILABLE : tunnel.status())

  /**
   * @returns `{ok: true, ready: true, svg, mcpUrl, hostname, dshName}` once the tunnel is ready,
   *   `{ok: true, ready: false, tunnel: {state, reason}}` before, or `{ok: false, code: 'not-exposable'}`.
   *   Rejects when `qrcode` cannot be loaded (checked before anything is recorded) or the registry
   *   write failed.
   */
  async function qr(entryKey, value) {
    const render = await renderer()
    if (closed) return Object.freeze({ ok: true, ready: false, tunnel: Object.freeze({ state: TUNNEL_STATE.off, reason: null }) })
    if (await tokens.expose(entryKey, value, isPaired) !== EXPOSE.exposed) return Object.freeze({ ok: false, code: PHONE_ROUTE_REFUSAL.notExposable })
    await sync()
    const now = tunnelStatus()
    if (now.state !== TUNNEL_STATE.ready) return Object.freeze({ ok: true, ready: false, tunnel: Object.freeze({ state: now.state, reason: now.reason }) })
    // The same function the redemption answers `mcp_url` with, so the app's equality check cannot drift.
    const mcpUrl = oauthUrls(TUNNEL_DOOR.publicScheme + now.hostname).resource
    const name = dshName()
    const svg = await render(pairingPayload({ mcpUrl, token: value, dshName: name }))
    return Object.freeze({ ok: true, ready: true, svg, mcpUrl, hostname: now.hostname, dshName: name })
  }

  return Object.freeze({
    sync,
    qr,
    /** `{tunnel: {state, reason, hostname, since, restarts}, cloudflaredSet}` (ARCH §7.2). */
    state: () => Object.freeze({ tunnel: tunnelStatus(), cloudflaredSet: settingText(readSettings().phone?.cloudflared) !== undefined }),
    hostname: () => tunnelStatus().hostname,
    close() {
      closed = true
      doorSettled()
      return chain(async () => {
        await tunnel.close()
        await door.close()
      })
    },
  })
}
