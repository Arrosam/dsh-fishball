/**
 * A minimal mDNS / DNS-SD responder (RFC 6762, RFC 6763; docs/design/connector-mcp-qr/zero-config-pairing.md
 * §3.5) for the phone's re-discovery after a DHCP change (Android `NsdManager`). Written on
 * node:dgram rather than a package: it answers one service and parses only questions.
 *
 * Records of one service `{instanceId, port, addresses}`:
 * PTR `_fishball._tcp.local` → `fishball-<id>._fishball._tcp.local`; SRV (port, target
 * `fishball-<id>.local`); TXT `v=2`, `id=<id>`; an A record per address.
 *
 * `createMdnsResponder({createSocket, timers, logger})` → `{configure(service | undefined), status(), close()}`:
 * a new service sends goodbyes (TTL 0) for the old one, then answers and announces the new one
 * (MDNS.announceCount times, MDNS.announceGapMs apart); `undefined` stops. A socket that cannot be
 * opened is `failed` and changes nothing else: the QR's addresses still work.
 */
import { diagnosticOf } from '../errors.js'
import { sameJson } from '../same-json.js'
import { serialChain } from '../serial.js'
import { SILENT_LOGGER } from '../mcp/oauth/constants.js'
import { isOnLink } from './addresses.js'
import { LINK_STATE, LOG, MDNS, PHONE_LISTENER, QR } from './constants.js'

const { u16Bytes: U16, u32Bytes: U32 } = MDNS
const SOCKET_ERROR = PHONE_LISTENER.errorEvent

/** A DNS name as labels (no compression). */
export function encodeName(name) {
  const labels = name.split(MDNS.labelSeparator).filter((label) => label !== '').map((label) => {
    const bytes = Buffer.from(label)
    return Buffer.concat([Buffer.from([bytes.length]), bytes])
  })
  return Buffer.concat([...labels, Buffer.alloc(1)])
}

const u16 = (value) => { const b = Buffer.alloc(U16); b.writeUInt16BE(value); return b }
const u32 = (value) => { const b = Buffer.alloc(U32); b.writeUInt32BE(value); return b }

function resourceRecord(name, type, unique, ttl, data) {
  return Buffer.concat([encodeName(name), u16(type), u16(MDNS.classIn | (unique ? MDNS.cacheFlush : 0)), u32(ttl), u16(data.length), data])
}

/** The names of one service. */
export function serviceNames(instanceId) {
  const instance = MDNS.instancePrefix + instanceId
  return Object.freeze({
    service: MDNS.serviceType,
    instance: instance + MDNS.labelSeparator + MDNS.serviceType,
    host: instance + MDNS.localSuffix,
  })
}

/**
 * One response packet with every record of the service (RFC 6762 §6: answers, authoritative).
 * @param ttlOverride - MDNS.goodbyeTtlS for a goodbye; otherwise each record's own TTL
 */
export function responsePacket({ instanceId, port, addresses }, ttlOverride = undefined) {
  const T = MDNS.type
  const names = serviceNames(instanceId)
  const ttl = (own) => ttlOverride ?? own
  // TXT `v` is the pairing format's version on purpose: an app that knows QR v2 knows this service.
  const txt = Buffer.concat([[MDNS.txt.version, QR.version], [MDNS.txt.id, instanceId]].map(([key, value]) => {
    const entry = Buffer.from(key + MDNS.txtAssign + value)
    return Buffer.concat([Buffer.from([entry.length]), entry])
  }))
  const records = [
    resourceRecord(names.service, T.ptr, false, ttl(MDNS.otherTtlS), encodeName(names.instance)),
    resourceRecord(names.instance, T.srv, true, ttl(MDNS.hostTtlS), Buffer.concat([u16(MDNS.srvPriority), u16(MDNS.srvWeight), u16(port), encodeName(names.host)])),
    resourceRecord(names.instance, T.txt, true, ttl(MDNS.otherTtlS), txt),
    ...addresses.map((address) => resourceRecord(names.host, T.a, true, ttl(MDNS.hostTtlS), Buffer.from(address.split(MDNS.labelSeparator).map(Number)))),
  ]
  const header = Buffer.concat([u16(0), u16(MDNS.responseFlags), u16(0), u16(records.length), u16(0), u16(0)])
  return Buffer.concat([header, ...records])
}

/** A (possibly compressed) name at `offset`: `{name, next}`, or undefined when malformed. */
function readName(packet, offset) {
  const labels = []
  let at = offset
  let next
  for (let hops = 0; hops <= MDNS.maxPointerHops;) {
    if (at >= packet.length) return undefined
    const length = packet[at]
    if (length === 0) return { name: labels.join(MDNS.labelSeparator).toLowerCase(), next: next ?? at + 1 }
    if ((length & MDNS.pointerMask) === MDNS.pointerMask) {
      if (at + 1 >= packet.length) return undefined
      next ??= at + U16
      at = packet.readUInt16BE(at) & MDNS.pointerOffsetMask
      hops += 1
      continue
    }
    if (at + 1 + length > packet.length) return undefined
    labels.push(packet.toString(MDNS.textEncoding, at + 1, at + 1 + length))
    at += 1 + length
  }
  return undefined
}

/** The questions of a query packet `[{name, type, unicast}]` (`unicast`: the QU bit); a response or a malformed packet has none. */
export function questionsOf(packet) {
  if (packet.length < MDNS.headerBytes || (packet.readUInt16BE(U16) & MDNS.queryFlagMask) !== 0) return []
  const count = packet.readUInt16BE(U16 * 2)
  const questions = []
  let at = MDNS.headerBytes
  for (let index = 0; index < count; index += 1) {
    const read = readName(packet, at)
    if (read === undefined || read.next + U16 * 2 > packet.length) return []
    questions.push({ name: read.name, type: packet.readUInt16BE(read.next), unicast: (packet.readUInt16BE(read.next + U16) & MDNS.unicastResponse) !== 0 })
    at = read.next + U16 * 2
  }
  return questions
}

/** Whether a question asks for this service (by its type, instance or host name). */
export function asksFor(question, instanceId) {
  const T = MDNS.type
  const names = serviceNames(instanceId)
  const wanted = new Map([[names.service.toLowerCase(), [T.ptr]], [names.instance.toLowerCase(), [T.srv, T.txt]], [names.host.toLowerCase(), [T.a]]])
  const types = wanted.get(question.name)
  return types !== undefined && (question.type === T.any || types.includes(question.type))
}

/**
 * @param deps.createSocket - node:dgram `createSocket`
 * @param deps.interfaces - node:os `networkInterfaces` (read per query: the on-link check)
 * @param deps.timers - `{setTimeout, clearTimeout}`
 * @param deps.logger - `{warn}`
 */
export function createMdnsResponder({ createSocket, interfaces, timers = globalThis, logger = SILENT_LOGGER }) {
  const warn = (error) => logger.warn(LOG.format, LOG.mdnsFailed, diagnosticOf(error))
  const chain = serialChain()
  let service
  let socket
  let announcing = []
  let state = LINK_STATE.off

  /** Sends one packet on every service interface, one after another (the interface is socket-wide). */
  async function send(packet, addresses) {
    for (const address of addresses) {
      try {
        socket.setMulticastInterface(address)
        await new Promise((resolve, reject) => socket.send(packet, MDNS.port, MDNS.group, (error) => (error ? reject(error) : resolve())))
      } catch (error) { warn(error) }
    }
  }

  async function open(next) {
    const opened = createSocket({ type: MDNS.socketType, reuseAddr: true })
    // RFC 6762: a QU question (or a query from a port other than 5353) is answered to the asker
    // directly; others on the group. The shared PTR answer waits a random 20–120 ms (§6), so many
    // responders do not answer in the same instant. Only a query from the local link is answered
    // (RFC 6762 §11): a unicast query from elsewhere would make this a reflector and hand the
    // instance id and every LAN address to an off-link asker.
    opened.on(MDNS.messageEvent, (packet, from) => {
      const current = service
      if (current === undefined || socket !== opened || !isOnLink(from?.address, interfaces())) return
      const asked = questionsOf(packet).filter((question) => asksFor(question, current.instanceId))
      if (asked.length === 0) return
      const unicast = from?.port !== MDNS.port || asked.some((question) => question.unicast)
      const delayMs = MDNS.answerDelayMs.min + Math.floor(Math.random() * (MDNS.answerDelayMs.max - MDNS.answerDelayMs.min))
      timers.setTimeout(() => {
        if (service !== current) return
        if (unicast) opened.send(responsePacket(current), from.port, from.address, (error) => { if (error) warn(error) })
        else void send(responsePacket(current), current.addresses)
      }, delayMs)
    })
    await new Promise((resolve, reject) => {
      opened.once(SOCKET_ERROR, reject)
      opened.bind(MDNS.port, () => { opened.off(SOCKET_ERROR, reject); resolve() })
    })
    // Errors after the bind (an interface gone) are logged, never thrown into the host.
    opened.on(SOCKET_ERROR, (error) => warn(error))
    opened.setMulticastTTL(MDNS.multicastTtl)
    for (const address of next.addresses) {
      try { opened.addMembership(MDNS.group, address) } catch (error) { warn(error) }
    }
    socket = opened
  }

  async function stop() {
    for (const timer of announcing) timers.clearTimeout(timer)
    announcing = []
    if (socket !== undefined && service !== undefined) await send(responsePacket(service, MDNS.goodbyeTtlS), service.addresses)
    try { socket?.close() } catch { /* already closed */ }
    socket = undefined
    service = undefined
    state = LINK_STATE.off
  }

  function announce() {
    const current = service
    for (let index = 0; index < MDNS.announceCount; index += 1) {
      announcing.push(timers.setTimeout(() => { if (service === current) void send(responsePacket(current), current.addresses) }, index * MDNS.announceGapMs))
    }
  }

  function configure(next) {
    return chain(async () => {
      if (sameJson(next, service)) return
      await stop()
      if (next === undefined || next.addresses.length === 0) return
      try {
        await open(next)
      } catch (error) {
        warn(error)
        state = LINK_STATE.failed
        return
      }
      service = next
      state = LINK_STATE.on
      announce()
    })
  }

  return Object.freeze({ configure, status: () => state, close: () => configure(undefined) })
}
