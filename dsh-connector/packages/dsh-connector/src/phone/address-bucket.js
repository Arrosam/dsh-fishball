/**
 * The tunnel door's per-caller bucket (docs/design/zero-config-pairing/ARCH.md §3.2 F5): an IPv4
 * address is its own bucket; an IPv6 address counts as its /64 (a host usually owns its whole /64,
 * so per-address counting would let one caller take many slots). An IPv6 text with a dotted IPv4
 * tail (`::ffff:a.b.c.d`) stays whole: its /64 would be one bucket shared by every IPv4 caller.
 */
import { isIP } from 'node:net'
import { TUNNEL_DOOR } from './constants.js'

export function addressBucketOf(address) {
  const V6 = TUNNEL_DOOR.ipv6
  if (isIP(address) !== V6.family || address.includes(V6.ipv4Tail)) return address
  const [head, tail] = address.split(V6.zoneSeparator)[0].split(V6.elision)
  const groupsOf = (part) => (part === undefined || part === '' ? [] : part.split(V6.groupSeparator))
  const left = groupsOf(head)
  const right = groupsOf(tail)
  // `::` (if any) stands for the zero groups the written ones leave out.
  const groups = tail === undefined ? left : [...left, ...Array(V6.groups - left.length - right.length).fill(V6.zeroGroup), ...right]
  const prefix = groups.slice(0, V6.prefixGroups).map((group) => Number.parseInt(group, V6.radix).toString(V6.radix))
  return prefix.join(V6.groupSeparator) + V6.prefixSuffix
}
