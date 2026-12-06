/**
 * The hosted Fishball's port and Exposed URL (EXPOSURE in constants.js; IMPLEMENTATION.md
 * "Instance", Decisions 1 and 2).
 * - The Fishball port is the instance's own setting (its row config `childPort`, the owner,
 *   2026-12-06): the host reads it at each launch (`childPortOf`), probes it and falls back to an
 *   automatic port when it is busy (`launchPort`).
 * - The Exposed URL is core's setting: the child-side row reads it and reports it, and asks for a
 *   restart, on the `child-exposure` channel (src/child/exposure-target.js); the host keeps it
 *   privately under the runtime root and trusts its host at the next launch. Here the child asks and
 *   the host answers, the reverse of the other channels, so the ends are named by role, not by side.
 * Both ends normalize with the same `normalizeExposure`; an invalid URL reads as null, so a report
 * is always accepted and the child never keeps a stale "sent" mark.
 */
import net from 'node:net'
import path from 'node:path'
import { EXPOSURE, LOOPBACK, REFUSAL, RUNTIME } from './constants.js'
import { jsonPrivate, writePrivate } from './files.js'
import { createChannelClient, createChannelReceiver, isRecord } from './channel-rpc.js'

const { op: OP } = EXPOSURE
/** No Exposed URL: no extra trusted host, as before. */
export const NO_EXPOSURE = Object.freeze({ exposedUrl: null })

/**
 * The instance's configured Fishball port (row config `childPort`): an integer within EXPOSURE.port,
 * else null (automatic). The schema enforces the bounds already; this read keeps a hand-edited or
 * old value from reaching `--port`.
 */
export const childPortOf = (value) => (Number.isInteger(value) && value >= EXPOSURE.port.min && value <= EXPOSURE.port.max ? value : null)
/** A URL core's rule accepts (EXPOSURE.url), as its href, else null (none: the local default). */
function validUrl(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text === '' || EXPOSURE.url.forbidden.some((mark) => text.includes(mark))) return null
  let url
  try { url = new URL(text) } catch { return null }
  const scheme = url.protocol === EXPOSURE.url.secure || (url.protocol === EXPOSURE.url.plain && EXPOSURE.url.loopbackHosts.includes(url.hostname))
  return scheme && !url.username && !url.password ? url.href : null
}
/**
 * `{exposedUrl}` from a report, a kept file or core's settings, an absent or invalid URL as null.
 * Other fields are dropped, among them the `port` an older child reported and an older file kept:
 * the port is the instance's own setting now.
 */
export function normalizeExposure(value) {
  return isRecord(value) ? Object.freeze({ exposedUrl: validUrl(value.exposedUrl) }) : NO_EXPOSURE
}

const exposureFile = (root) => path.join(root, EXPOSURE.file)
/**
 * The kept exposure, read at each launch. Absent, unreadable or invalid reads as NO_EXPOSURE: a start
 * never fails over it, and the child reports its settings again at every attach.
 */
export async function readExposure(root) {
  try {
    const kept = await jsonPrivate(exposureFile(root))
    return kept?.format === EXPOSURE.format ? normalizeExposure(kept) : NO_EXPOSURE
  } catch { return NO_EXPOSURE }
}
/** Keeps a normalized exposure for the next launch (private file, atomic replace). */
export const writeExposure = (root, exposure) => writePrivate(exposureFile(root), { format: EXPOSURE.format, exposedUrl: exposure.exposedUrl })

/**
 * Whether the loopback port is free: one listen, then close. Any listen failure counts as busy, so a
 * privileged port this user may not bind (EACCES) falls back to an automatic port with the busy warning.
 */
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
 * The child's `GET api/dsh-instance-child/launch` answer: the launch's requested port and the
 * authority it passed as `--trusted-host` (child-row config; null without one), the port it listens
 * on, and `busy` when a requested port could not be used. With `trustedHost` the page can tell a
 * saved Exposed URL whose host this launch does not trust yet (Restart needed).
 */
export function childLaunch(requestedPort, trustedHost, origin) {
  const port = originPort(origin)
  return { version: EXPOSURE.launchVersion, requestedPort, port, busy: requestedPort !== null && port !== requestedPort, trustedHost }
}

/** Core's Exposed URL setting, normalized as the host keeps it, from its `settings.describe()` row. */
export function exposureOf(descriptor) {
  const exposedUrl = EXPOSURE.urlPath.reduce((value, key) => (isRecord(value) ? value[key] : undefined), descriptor?.value)
  return normalizeExposure({ exposedUrl })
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
    report: (exposure) => ask({ op: OP.report, exposedUrl: exposure.exposedUrl }),
    /** Carries the current value: the host keeps it before restarting (createExposureReceiver). */
    restart: (exposure) => ask({ op: OP.restart, exposedUrl: exposure.exposedUrl }),
    close: () => rpc.close(),
  })
}

/**
 * The answering end (the host).
 * @param {{save(exposure): Promise<void>, restart(): {ok: boolean, code?: string}}} deps - `save`
 *   keeps a report; `restart` answers at once and restarts after the reply is sent.
 * @returns {{attach(transport): void, close(): void}}
 *
 * A restart frame carries the Exposed URL and it is saved before the restart: the receiver answers
 * frames concurrently (channel-rpc.js), so an earlier fire-and-forget report could still be saving
 * when a restart arrives, and the new launch would read the old file. Saves also run one after
 * another in arrival order, so a slow earlier report never overwrites the restart's newer value.
 * A failed save refuses the restart rather than launching on a stale value.
 */
export function createExposureReceiver({ save, restart }) {
  let saving = Promise.resolve()
  /** Saves after every earlier save settled; this save's own failure rejects only its caller. */
  const keep = (request) => {
    const mine = saving.then(() => save(normalizeExposure(request)))
    saving = mine.catch(() => {})
    return mine
  }
  async function answer(request) {
    if (request.op === OP.report) {
      await keep(request)
      return { ok: true }
    }
    if (request.op === OP.restart) {
      await keep(request)
      return restart()
    }
    return { ok: false, code: REFUSAL.invalid }
  }
  return createChannelReceiver(answer, () => ({ ok: false, code: REFUSAL.failed }))
}
