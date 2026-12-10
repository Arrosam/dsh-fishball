/**
 * Fakes of the seams the zero-config pairing modules are built against (the lead's relay of the ports,
 * 2026-12-10), each recording what it was asked:
 *
 * - `memoryTable()`: the storage-domain table {get(key), put(key, value)} over a Map (puts are recorded).
 * - `FakeUdp`: `createSocket(options)` → a dgram-like socket (bind, on/once/off, addMembership,
 *   setMulticastTTL, setMulticastInterface, send, close); `failBind` makes bind emit 'error'.
 * - `fakeOrigins()`: the phone link's `createOrigin` port, recording every tunnel origin it made.
 * - `interfacesOf(map)`: an os.networkInterfaces()-like answer.
 */
import { EventEmitter } from 'node:events'
import { settle } from 'dsh-connector-test-helpers/wait'
import { ZF } from './zcp-constants.mjs'

/** The storage-domain table, over memory. */
export function memoryTable() {
  const data = new Map()
  const puts = []
  return {
    data, puts,
    get: (key) => (data.has(key) ? structuredClone(data.get(key)) : undefined),
    put: async (key, value) => { puts.push(key); data.set(key, structuredClone(value)) },
  }
}

/** One fake UDP socket. */
class FakeSocket extends EventEmitter {
  constructor(owner, options) {
    super()
    this.owner = owner
    this.options = options
    this.sent = []
    this.memberships = []
    this.bound = undefined
    this.closed = false
    this.interface = undefined
  }
  bind(...args) {
    const cb = args.find((a) => typeof a === 'function')
    const port = typeof args[0] === 'object' ? args[0].port : args[0]
    setImmediate(() => {
      if (this.owner.failBind) { this.emit('error', Object.assign(new Error('fbtest: EADDRINUSE'), { code: 'EADDRINUSE' })); return }
      this.bound = port
      this.emit('listening')
      cb?.()
    })
    return this
  }
  setMulticastTTL() {}
  setMulticastLoopback() {}
  setMulticastInterface(address) { this.interface = address }
  addMembership(group, address) { this.memberships.push([group, address]) }
  dropMembership() {}
  send(buffer, ...args) {
    const cb = args.find((a) => typeof a === 'function')
    const [port, address] = args.filter((a) => typeof a !== 'function')
    this.sent.push({ buffer: Buffer.from(buffer), port, address, via: this.interface })
    if (cb) setImmediate(() => cb(null))
  }
  close(cb) { this.closed = true; this.emit('close'); cb?.() }
  unref() { return this }
  ref() { return this }
  address() { return { address: '0.0.0.0', port: this.bound } }
  /** A packet arrives from `from`. */
  async receive(packet, from = { address: '192.0.2.99', port: 5353, family: 'IPv4', size: packet.length }) {
    this.emit('message', packet, from)
    await settle()
  }
}

/** The dgram createSocket port. */
export class FakeUdp {
  sockets = []
  failBind = false
  createSocket = (options) => {
    const s = new FakeSocket(this, options)
    this.sockets.push(s)
    return s
  }
  get last() { return this.sockets.at(-1) }
  /** Every packet sent by every socket. */
  sent() { return this.sockets.flatMap((s) => s.sent) }
}

/** `promise`, or a rejection naming `label` after `ms` (a harness bound, so a stuck case fails instead of hanging). */
export function within(promise, ms, label) {
  let timer
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('fbtest: ' + label + ' did not happen within ' + ms + ' ms')), ms) })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

/** R3: a server error after listening (an accept failure) with `code`. */
export const serverError = (code = ZF.acceptErrorCode) => Object.assign(new Error('fbtest: accept failed'), { code })
/** A {warn} logger recording each call's arguments. */
export function warnRecorder() {
  const warns = []
  return { warns, warn: (...args) => { warns.push(args) } }
}

/** An os.networkInterfaces()-like answer: {name: [[address, family, internal, netmask], ...]} (netmask default /24). */
export const interfacesOf = (map) => Object.fromEntries(Object.entries(map).map(([name, rows]) => [name, rows.map(([address, family, internal = false, netmask = '255.255.255.0']) => ({ address, family, internal, netmask, mac: '00:00:00:00:00:00', cidr: null }))]))

/**
 * A fake phone link (createPhoneLink's shape): records configure(plan) / close(); `endpoints` while open,
 * `identity`, `status` and `origin()` (`originValue`, {service, host} or undefined) as given. `failConfigure` makes
 * configure(plan) reject. `calls` (when given) receives 'link' at each configure, to show the order against the tunnel.
 */
export function fakeLink({ endpoints = [], identity = { instanceId: '', fingerprint: '' }, status = { open: false }, origin, calls } = {}) {
  const link = { plans: [], closes: 0, endpointList: endpoints, failConfigure: false, originValue: origin, statusValue: status }
  link.configure = async (plan) => {
    calls?.push('link')
    link.plans.push(plan === undefined ? undefined : { ...plan })
    if (plan !== undefined && link.failConfigure) throw new Error('fbtest: listen failed')
  }
  link.origin = () => link.originValue
  link.endpoints = () => (link.open() ? link.endpointList : [])
  link.identity = () => identity
  link.gate = () => undefined
  link.status = () => link.statusValue
  link.close = async () => { link.closes += 1; link.plans.push(undefined) }
  /** Open: the last call configured a plan. */
  link.open = () => link.plans.length > 0 && link.plans.at(-1) !== undefined
  return link
}

/** A pairing-codes port with nothing pending (for cases about other parts of the phone module). */
export function idleCodes() {
  return { issue: () => { throw new Error('fbtest: no code expected') }, take: () => undefined, paired() {}, restore() {}, drop() {}, list: () => [], pending: () => false, close() {} }
}
/**
 * The link's createOrigin port: each origin it makes records its options ({instanceId, accept}), listen() calls and
 * close(); listen() answers `port` (or rejects when `failListen`), and port() / service() follow it.
 */
export function fakeOrigins({ port, service, failListen = false }) {
  const origins = { made: [], failListen }
  origins.create = (options) => {
    const o = { options, listens: 0, closes: 0, bound: null }
    o.listen = async () => {
      o.listens += 1
      if (origins.failListen) throw Object.assign(new Error('fbtest: EADDRNOTAVAIL'), { code: 'EADDRNOTAVAIL' })
      o.bound = port
      return port
    }
    o.port = () => o.bound
    o.service = () => (o.bound === null ? null : service(o.bound))
    o.close = async () => { o.closes += 1; o.bound = null }
    origins.made.push(o)
    return o
  }
  /** The origins made and not closed since their last listen. */
  origins.live = () => origins.made.filter((o) => o.bound !== null)
  return origins
}
