/**
 * The phone listener's address candidates (docs/design/connector-mcp-qr/zero-config-pairing.md §3.4):
 * every non-internal IPv4 address of every interface, in interface order, once each. The phone tries
 * them all at once, so a VPN or a virtual bridge among them costs nothing. Pure.
 */
import { PHONE_LISTENER } from './constants.js'

// Node 18.0–18.3 reported `family` as a number; both spellings are accepted.
const IPV4_NUMBER = 4
const isIpv4 = (family) => family === PHONE_LISTENER.family || family === IPV4_NUMBER

/** @param interfaces - node:os `networkInterfaces()`'s answer */
export function lanAddresses(interfaces) {
  const found = new Set()
  for (const list of Object.values(interfaces ?? {})) {
    for (const entry of list ?? []) if (!entry.internal && isIpv4(entry.family)) found.add(entry.address)
  }
  return Object.freeze([...found])
}
