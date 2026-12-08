/**
 * The hosted Fishball's port and public URL (EXPOSURE in constants.js; IMPLEMENTATION.md
 * "Instance", Decisions 1 and 2; the URL is core's Quick access URL, docs/design/single-sidebar-url).
 * - The Fishball port is the instance's own setting (its row config `childPort`, the owner,
 *   2026-12-06): the host reads it at each launch (`childPortOf`), probes it, and fails the start
 *   (`LIFECYCLE_CODE.portBusy`) when it is busy (`launchPort`).
 * - The URL is core's setting: the child-side row reads it and reports it, and asks for a
 *   restart, on the `child-exposure` channel (src/child/exposure-target.js); the host keeps it
 *   privately under the runtime root and trusts its host at the next launch. Here the child asks and
 *   the host answers, the reverse of the other channels, so the ends are named by role, not by side.
 * Both ends normalize with the same `normalizeExposure`; an invalid URL reads as null, so a report
 * is always accepted and the child never keeps a stale "sent" mark.
 */
import net from 'node:net'
import path from 'node:path'
import { EXPOSURE, LIFECYCLE_CODE, LOOPBACK, REFUSAL, RUNTIME, fail } from './constants.js'
import { jsonPrivate, writePrivate } from './files.js'
import { createChannelClient, createChannelReceiver, isRecord } from './channel-rpc.js'

const { op: OP } = EXPOSURE
/** No URL: no extra trusted host, as before. */
export const NO_EXPOSURE = Object.freeze({ exposedUrl: null })

/**
 * The instance's configured Fishball port (row config `childPort`): an integer within EXPOSURE.port,
 * else null (automatic). The schema enforces the bounds already; this read keeps a hand-edited or
 * old value from reaching `--port`.
 */
export const childPortOf = (value) => (Number.isInteger(value) && value >= EXPOSURE.port.min && value <= EXPOSURE.port.max ? value : null)
/** A URL core's rule accepts (EXPOSURE.url), as its href, else null (none: the local default). */
function validUrl(value) {
  let url
  try { url = new URL(typeof value === 'string' ? value.trim() : undefined) } catch { return null }
  return EXPOSURE.url.schemes.includes(url.protocol) && !url.username && !url.password ? url.href : null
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
 * privileged port this user may not bind (EACCES) fails the start as a taken one does.
 */
export function portFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.listen({ host: RUNTIME.host, port, exclusive: true }, () => probe.close(() => resolve(true)))
  })
}

/**
 * One launch's port (Decision 1, revised by the owner on 2026-12-08 after security finding I-01):
 * the automatic port without a fixed one, the fixed port when it is free, and otherwise a failed
 * start (LIFECYCLE_CODE.portBusy). It never moves to another port: the owner points a tunnel at the
 * fixed port and frames the Quick access URL (which may carry `?token=`) through it, so whatever
 * process holds that port would be published, and receive the token, while Fishball ran elsewhere.
 * A port taken between the probe and the child's own listen fails that start, as any other listen
 * failure does. `busy` stays in the answer, always false, for its older readers.
 * @returns {Promise<{requestedPort: number|null, port: number, busy: false}>}
 * @throws {NativeRuntimeError} LIFECYCLE_CODE.portBusy when the fixed port is busy
 */
export async function launchPort(requestedPort) {
  if (requestedPort === null) return { requestedPort, port: RUNTIME.automaticPort, busy: false }
  if (!await portFree(requestedPort)) fail(LIFECYCLE_CODE.portBusy, EXPOSURE.portBusyDetail(requestedPort, RUNTIME.host))
  return { requestedPort, port: requestedPort, busy: false }
}

/**
 * The URL's authority for the child's `--trusted-host`, or undefined without a URL or for a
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
 * on, and `busy`. With `trustedHost` the page can tell a saved URL whose host this launch does not
 * trust yet (Restart needed). `busy` is always false since a busy fixed port fails the start
 * (launchPort); it stays in the answer, at version 1, so older readers of this route keep working.
 */
export function childLaunch(requestedPort, trustedHost, origin) {
  return { version: EXPOSURE.launchVersion, requestedPort, port: originPort(origin), busy: false, trustedHost }
}

/** Core's Quick access URL setting, normalized as the host keeps it, from its `settings.describe()` row. */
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
 * A restart frame carries the URL and it is saved before the restart: the receiver answers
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
