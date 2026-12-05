/**
 * The SessionControl interface of a close: the connector's tree stop and release of one attached
 * session (fishball-core contracts MCP), on the session's target epoch through core's per-target
 * bridge (the same public X12 path the session reads use).
 */
import { HOST, NAMESPACE } from './constants/host.js'

/** @param instance() - the bound core, or undefined. */
export function createSessionControl(instance) {
  /** Never throws: a call that fails or cannot be made answers false. */
  async function call(binding, name, reason) {
    try {
      const client = instance()?.bridge(NAMESPACE, [HOST.sessionStop, HOST.sessionRelease], { targetId: binding.targetId, endpointEpoch: binding.endpointEpoch })
      return (await client?.call(name, { sessionId: binding.sessionId, reason }))?.ok === true
    } catch { return false }
  }
  return Object.freeze({
    stop: (binding, reason) => call(binding, HOST.sessionStop, reason),
    release: (binding, reason) => call(binding, HOST.sessionRelease, reason),
  })
}
