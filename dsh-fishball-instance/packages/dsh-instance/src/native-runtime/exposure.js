/**
 * The hosted Fishball's own port and Exposed URL (EXPOSURE in constants.js; IMPLEMENTATION.md
 * "Instance", Decisions 1 and 2): the rules both ends share.
 * - the host validates a report, keeps it privately under the runtime root, and at each launch
 *   probes the fixed port and trusts the Exposed URL's host (index.js launch);
 * - the child-side row reads core's two settings and reports them, and asks for a restart, on the
 *   `child-exposure` channel (src/child/exposure-target.js). Here the child asks and the host
 *   answers, the reverse of the other channels, so the ends are named by role, not by side.
 */
import net from 'node:net'
import path from 'node:path'
import { EXPOSURE, LOOPBACK, REFUSAL, RUNTIME } from './constants.js'
import { jsonPrivate, writePrivate } from './files.js'
import { createChannelClient, createChannelReceiver, isRecord } from './channel-rpc.js'

const { op: OP } = EXPOSURE
/** Neither a fixed port nor an Exposed URL: an automatic port and no extra trusted host, as before. */
export const NO_EXPOSURE = Object.freeze({ port: null, exposedUrl: null })

/** An integer within EXPOSURE.port, or null (automatic); undefined when invalid. */
function validPort(value) {
  if (value === null) return null
  return Number.isInteger(value) && value >= EXPOSURE.port.min && value <= EXPOSURE.port.max ? value : undefined
}
/** An absolute http(s) URL without user or password, as its href, or null (none); undefined when invalid. */
function validUrl(value) {
  if (value === null) return null
  if (typeof value !== 'string') return undefined
  let url
  try { url = new URL(value) } catch { return undefined }
  return EXPOSURE.protocols.includes(url.protocol) && !url.username && !url.password ? url.href : undefined
}
/**
 * The host's check of a report: `{port, exposedUrl}` with absent values as null, or undefined when
 * either is invalid (then nothing is kept). Other fields are dropped.
 */
export function normalizeExposure(value) {
  if (!isRecord(value)) return undefined
  const port = validPort(value.port ?? null)
  const exposedUrl = validUrl(value.exposedUrl ?? null)
  return port === undefined || exposedUrl === undefined ? undefined : Object.freeze({ port, exposedUrl })
}

const exposureFile = (root) => path.join(root, EXPOSURE.file)
/**
 * The kept exposure, read at each launch. Absent, unreadable or invalid reads as NO_EXPOSURE: a start
 * never fails over it, and the child reports its settings again at every attach.
 */
export async function readExposure(root) {
  try {
    const kept = await jsonPrivate(exposureFile(root))
    return (kept?.format === EXPOSURE.format && normalizeExposure(kept)) || NO_EXPOSURE
  } catch { return NO_EXPOSURE }
}
/** Keeps a normalized exposure for the next launch (private file, atomic replace). */
export const writeExposure = (root, exposure) => writePrivate(exposureFile(root), { format: EXPOSURE.format, port: exposure.port, exposedUrl: exposure.exposedUrl })

/** Whether the loopback port is free: one listen, then close. Any listen failure counts as busy. */
export function portFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.listen({ host: RUNTIME.host, port, exclusive: true }, () => probe.close(() => resolve(true)))
  })
}

/**
 * One launch's port (Decision 1, an assumption the owner may revise): the fixed port when it is
 * free, else the automatic port, recorded as busy. A port taken between the probe and the child's
 * own listen fails that start, as any other listen failure does.
 * @returns {Promise<{requestedPort: number|null, port: number, busy: boolean}>}
 */
export async function launchPort(requestedPort) {
  if (requestedPort === null) return { requestedPort, port: RUNTIME.automaticPort, busy: false }
  const free = await portFree(requestedPort)
  return { requestedPort, port: free ? requestedPort : RUNTIME.automaticPort, busy: !free }
}

/**
 * The Exposed URL's authority for the child's `--trusted-host`, or undefined without a URL or for a
 * loopback name, which DSH's /api fence accepts already. WHATWG's `host` is the canonical
 * `host[:port]` DSH's trusted-host check requires (no default port, punycode, bracketed IPv6).
 */
export function trustedAuthority(exposedUrl) {
  if (exposedUrl === null) return undefined
  const url = new URL(exposedUrl)
  return LOOPBACK.all.includes(url.hostname) ? undefined : url.host
}

/** The port of a child web origin, or null without one (no ready child). */
export const originPort = (origin) => (typeof origin === 'string' ? Number(new URL(origin).port) : null)

/**
 * The child's `GET api/dsh-instance-child/launch` answer: the launch's requested port (child-row
 * config), the port it listens on, and `busy` when a requested port could not be used.
 */
export function childLaunch(requestedPort, origin) {
  const port = originPort(origin)
  return { version: EXPOSURE.launchVersion, requestedPort, port, busy: requestedPort !== null && port !== requestedPort }
}

/** Core's two settings, as reported, from its `settings.describe()` row: '' and absent are null. */
export function exposureOf(descriptor) {
  const read = (keys) => keys.reduce((value, key) => (isRecord(value) ? value[key] : undefined), descriptor?.value)
  const url = read(EXPOSURE.urlPath)
  return { port: read(EXPOSURE.portPath) ?? null, exposedUrl: url === '' ? null : url ?? null }
}

/**
 * The asking end (the child): `report(exposure)` and `restart()`, each `{ok: true}` or
 * `{ok: false, code}`; rejects with EXPOSURE.code.unavailable when the wire cannot answer.
 */
export function createExposureClient(transport, { timeoutMs }) {
  const rpc = createChannelClient(transport, EXPOSURE.code.unavailable)
  const ask = async (frame) => {
    const reply = await rpc.request(frame, timeoutMs)
    return reply.ok === true ? { ok: true } : { ok: false, code: typeof reply.code === 'string' ? reply.code : REFUSAL.failed }
  }
  return Object.freeze({
    report: (exposure) => ask({ op: OP.report, port: exposure.port, exposedUrl: exposure.exposedUrl }),
    restart: () => ask({ op: OP.restart }),
    close: () => rpc.close(),
  })
}

/**
 * The answering end (the host).
 * @param {{save(exposure): Promise<void>, restart(): {ok: boolean, code?: string}}} deps - `save`
 *   keeps a valid report; `restart` answers at once and restarts after the reply is sent.
 * @returns {{attach(transport): void, close(): void}}
 */
export function createExposureReceiver({ save, restart }) {
  async function answer(request) {
    if (request.op === OP.report) {
      const exposure = normalizeExposure(request)
      if (exposure === undefined) return { ok: false, code: REFUSAL.invalid }
      await save(exposure)
      return { ok: true }
    }
    if (request.op === OP.restart) return restart()
    return { ok: false, code: REFUSAL.invalid }
  }
  return createChannelReceiver(answer, () => ({ ok: false, code: REFUSAL.failed }))
}
