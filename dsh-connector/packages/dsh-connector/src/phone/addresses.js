/**
 * The phone listener's address candidates (docs/design/connector-mcp-qr/zero-config-pairing.md §3.4):
 * every non-internal IPv4 address of every interface, in interface order, once each. The phone tries
 * them all at once, so a VPN or a virtual bridge among them costs nothing. Also the on-link test of
 * an address against those interfaces (the mDNS responder's). Pure.
 */
import { isIP } from 'node:net'
import { PHONE_LISTENER } from './constants.js'

const isIpv4 = (family) => family === PHONE_LISTENER.family || family === PHONE_LISTENER.familyNumber

/** The non-internal IPv4 entries of node:os `networkInterfaces()`'s answer, in interface order. */
const lanEntries = (interfaces) => Object.values(interfaces ?? {}).flatMap((list) => (list ?? []).filter((entry) => !entry.internal && isIpv4(entry.family)))

/** @param interfaces - node:os `networkInterfaces()`'s answer */
export const lanAddresses = (interfaces) => Object.freeze([...new Set(lanEntries(interfaces).map((entry) => entry.address))])

/** A dotted IPv4 address as an unsigned 32-bit number, or undefined when it is not one. */
function ipv4Number(text) {
  if (typeof text !== 'string' || isIP(text) !== PHONE_LISTENER.familyNumber) return undefined
  return text.split(PHONE_LISTENER.ipv4Separator).reduce((sum, part) => sum * PHONE_LISTENER.ipv4OctetRange + Number(part), 0)
}

/**
 * Whether `address` is on the local link: inside the subnet (address AND netmask) of a non-internal
 * IPv4 interface (RFC 6762 §11's check for an mDNS query's source). Anything else, IPv6 included
 * (the responder is IPv4 only), is off-link.
 */
export function isOnLink(address, interfaces) {
  const asker = ipv4Number(address)
  if (asker === undefined) return false
  return lanEntries(interfaces).some((entry) => {
    const own = ipv4Number(entry.address)
    const mask = ipv4Number(entry.netmask)
    // `>>> 0` keeps the AND unsigned (JavaScript bitwise results are signed 32-bit).
    return own !== undefined && mask !== undefined && ((own & mask) >>> 0) === ((asker & mask) >>> 0)
  })
}
