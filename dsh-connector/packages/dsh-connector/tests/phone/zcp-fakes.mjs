/**
 * Fakes of the seams the zero-config pairing modules are built against (the lead's relay of the ports,
 * 2026-12-10), each recording what it was asked:
 *
 * - `memoryTable()`: the storage-domain table {get(key), put(key, value)} over a Map (puts are recorded).
 * - `FakeUdp`: `createSocket(options)` → a dgram-like socket (bind, on/once/off, addMembership,
 *   setMulticastTTL, setMulticastInterface, send, close); `failBind` makes bind emit 'error'.
 * - `FakeWebSocket`: a WHATWG-like WebSocket class (addEventListener, send, close) whose instances a case
 *   drives (`open()`, `receive(data)`, `drop()`); every instance is kept in `FakeWebSocket.made`.
 * - `interfacesOf(map)`: an os.networkInterfaces()-like answer.
 */
import { EventEmitter } from 'node:events'
import { settle } from 'dsh-connector-test-helpers/wait'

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

/** A WHATWG-like WebSocket the case drives. */
export class FakeWebSocket {
  static made = []
  static reset() { FakeWebSocket.made = [] }
  constructor(url) {
    this.url = String(url)
    this.sent = []
    this.closed = false
    this.readyState = 0
    this.binaryType = 'blob'
    this.bufferedAmount = 0
    this.listeners = new Map()
    FakeWebSocket.made.push(this)
  }
  addEventListener(type, fn, options) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push({ fn, once: options?.once === true }) }
  removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l.fn !== fn)) }
  #emit(type, event) {
    for (const l of [...(this.listeners.get(type) ?? [])]) {
      if (l.once) this.removeEventListener(type, l.fn)
      l.fn(event)
    }
    this['on' + type]?.(event)
  }
  send(data) { this.sent.push(data) }
  close() {
    if (this.closed) return
    this.closed = true
    this.readyState = 3
    this.#emit('close', { code: 1000, reason: '' })
  }
  async open() { this.readyState = 1; this.#emit('open', {}); await settle() }
  async receive(data) { this.#emit('message', { data }); await settle() }
  /** The far side drops the socket. */
  async drop() { if (this.closed) return; this.closed = true; this.readyState = 3; this.#emit('close', { code: 1006, reason: '' }); await settle() }
  /** The sent text messages, parsed. */
  json() { return this.sent.filter((m) => typeof m === 'string').map((m) => JSON.parse(m)) }
}

/** `promise`, or a rejection naming `label` after `ms` (a harness bound, so a stuck case fails instead of hanging). */
export function within(promise, ms, label) {
  let timer
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('fbtest: ' + label + ' did not happen within ' + ms + ' ms')), ms) })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

/** An os.networkInterfaces()-like answer: {name: [[address, family, internal], ...]}. */
export const interfacesOf = (map) => Object.fromEntries(Object.entries(map).map(([name, rows]) => [name, rows.map(([address, family, internal = false]) => ({ address, family, internal, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null }))]))

/**
 * A fake phone link (createPhoneLink's shape): records configure(plan) / close(); `endpoints` while open,
 * `identity` and `status` as given. `failConfigure` makes configure(plan) reject.
 */
export function fakeLink({ endpoints = [], identity = { instanceId: '', fingerprint: '' }, status = { open: false } } = {}) {
  const link = { plans: [], closes: 0, endpointList: endpoints, failConfigure: false }
  link.configure = async (plan) => {
    link.plans.push(plan === undefined ? undefined : { ...plan })
    if (plan !== undefined && link.failConfigure) throw new Error('fbtest: listen failed')
  }
  link.endpoints = () => (link.open() ? link.endpointList : [])
  link.identity = () => identity
  link.gate = () => undefined
  link.status = () => status
  link.close = async () => { link.closes += 1; link.plans.push(undefined) }
  /** Open: the last call configured a plan. */
  link.open = () => link.plans.length > 0 && link.plans.at(-1) !== undefined
  return link
}

/** A pairing-codes port with nothing pending (for cases about other parts of the phone module). */
export function idleCodes() {
  return { issue: () => { throw new Error('fbtest: no code expected') }, take: () => undefined, paired() {}, restore() {}, drop() {}, list: () => [], pending: () => false, close() {} }
}
