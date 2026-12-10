/**
 * ZCP-MDNS: the mDNS re-discovery responder (design §3.5).
 *
 * - encodeName / serviceNames: Equivalence Partitioning (the three names of one instance).
 * - responsePacket: the records table of §3.5 read back by an independent DNS reader (zcp-dns.mjs); TTLs normal
 *   and the goodbye's 0 (Boundary Value on ttlOverride).
 * - questionsOf: Equivalence Partitioning over packets (plain query, upper-case name, compression pointer,
 *   response, truncated, pointer cycle — the cycle runs in a worker so a loop cannot hang the run).
 * - asksFor: Decision Table name × type.
 * - createMdnsResponder: State Transition off → on (announce) → answer → off (goodbye) and off → failed (bind).
 * - R5 (the lead, 2026-12-11; RFC 6762 §11): Boundary Value on the asker's address against each non-internal IPv4
 *   interface's subnet (first / last address, one outside either end, /32, /16), internal interfaces, IPv6 askers.
 * Level: unit with a fake dgram socket factory and the fake clock.
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { fakeTime, recordingLogger } from './fakes.mjs'
import { MDNS, ZCP_SUBJECT, ZF, ZWAIT } from './zcp-constants.mjs'
import { cycleQuery, nameBytes, pointerQuery, queryOf, readPacket, responseWithQuestion, truncatedQuery } from './zcp-dns.mjs'
import { FakeUdp, interfacesOf } from './zcp-fakes.mjs'
import { zcp } from './zcp-subject.mjs'

const ID = Object.freeze({ names: 'ZCP-MDNS-EP-01', packet: 'ZCP-MDNS-EP-02', ttl: 'ZCP-MDNS-BVA-01', questions: 'ZCP-MDNS-EP-03', asks: 'ZCP-MDNS-DT-01', responder: 'ZCP-MDNS-ST-01', link: 'ZCP-MDNS-BVA-02' })
/** The default interface list: one non-internal IPv4 interface the fake asker is on (R5), and loopback. */
const ON_LINK = Object.freeze({ en0: [[ZF.mdnsLink.address, 'IPv4', false, ZF.mdnsLink.netmask]], lo0: [['127.0.0.1', 'IPv4', true, '255.0.0.0']] })
const T = MDNS.type
const SERVICE = Object.freeze({ instanceId: ZF.instanceId, port: ZF.port, addresses: Object.freeze([ZF.lanA, ZF.lanB]) })
const ANNOUNCE_GAP_MS = 1000
/** A query is answered after a random 20–120 ms (RFC 6762 §6): the case waits past the longest. */
const ANSWER_DELAY_MAX_MS = 120
const byType = (records, type) => records.filter((r) => r.type === type)

/** Checks one response packet carries §3.5's records with the TTLs `ttl(type)`. */
function assertResponse(buffer, service, ttl) {
  const p = readPacket(buffer, T)
  assert.equal(p.flags, MDNS.responseFlags)
  const records = p.records
  const names = { service: MDNS.service, instance: MDNS.instance(service.instanceId), host: MDNS.host(service.instanceId) }
  assert.deepEqual(byType(records, T.PTR).map((r) => [r.name, r.data, r.ttl]), [[names.service, names.instance, ttl('PTR')]])
  assert.deepEqual(byType(records, T.SRV).map((r) => [r.name, r.data.port, r.data.target, r.ttl]), [[names.instance, service.port, names.host, ttl('SRV')]])
  assert.deepEqual(byType(records, T.TXT).map((r) => [r.name, r.data, r.ttl]), [[names.instance, [...MDNS.txt(service.instanceId)], ttl('TXT')]])
  assert.deepEqual(byType(records, T.A).map((r) => [r.name, r.data, r.ttl]), service.addresses.map((a) => [names.host, a, ttl('A')]))
}

export function registerMdnsCases(sdk) {
  caseTest(sdk, ID.names, 'serviceNames', 'serviceNames(id) → {service: _fishball._tcp.local, instance: fishball-<id>._fishball._tcp.local, host: fishball-<id>.local}', async () => {
    assert.deepEqual({ ...(await zcp(sdk, 'mdns')).serviceNames(ZF.instanceId) }, { service: MDNS.service, instance: MDNS.instance(ZF.instanceId), host: MDNS.host(ZF.instanceId) })
  })
  caseTest(sdk, ID.names, 'encodeName', 'encodeName → length-prefixed labels ending in a zero byte', async () => {
    const { encodeName } = await zcp(sdk, 'mdns')
    for (const name of [MDNS.service, MDNS.host(ZF.instanceId)]) assert.deepEqual(Buffer.from(encodeName(name)), nameBytes(name))
  })
  caseTest(sdk, ID.packet, 'records', 'responsePacket → flags 0x8400; PTR service → instance (4500 s), SRV port + host (120 s), TXT v=2, id=<id> (4500 s), one A per address (120 s)', async () => {
    assertResponse((await zcp(sdk, 'mdns')).responsePacket(SERVICE), SERVICE, (type) => MDNS.ttl[type])
  })
  caseTest(sdk, ID.packet, 'one address', 'one address → exactly one A record', async () => {
    const one = { ...SERVICE, addresses: [ZF.lanA] }
    assertResponse((await zcp(sdk, 'mdns')).responsePacket(one), one, (type) => MDNS.ttl[type])
  })
  caseTest(sdk, ID.ttl, 'goodbye', 'responsePacket(service, 0) → every TTL is 0 (the goodbye)', async () => {
    assertResponse((await zcp(sdk, 'mdns')).responsePacket(SERVICE, 0), SERVICE, () => 0)
  })

  const QUESTION_TABLE = Object.freeze([
    ['plain query', () => queryOf([[MDNS.service, T.PTR]]), [{ name: MDNS.service, type: T.PTR }]],
    ['two questions', () => queryOf([[MDNS.service, T.PTR], [MDNS.host(ZF.instanceId), T.A]]), [{ name: MDNS.service, type: T.PTR }, { name: MDNS.host(ZF.instanceId), type: T.A }]],
    ['upper-case name', () => queryOf([[MDNS.service.toUpperCase(), T.PTR]]), [{ name: MDNS.service, type: T.PTR }]],
    ['compression pointer', () => pointerQuery(MDNS.service, T.PTR), [{ name: MDNS.service, type: T.PTR }, { name: MDNS.service, type: T.PTR }]],
    ['a response', () => responseWithQuestion(MDNS.service, T.PTR, MDNS.responseFlags), []],
    ['truncated', () => truncatedQuery(MDNS.service, T.PTR), []],
    ['too short for a header', () => Buffer.from([0, 0, 0]), []],
  ])
  for (const [part, make, expected] of QUESTION_TABLE) {
    caseTest(sdk, ID.questions, part, `questionsOf → ${JSON.stringify(expected)}`, async () => {
      assert.deepEqual((await zcp(sdk, 'mdns')).questionsOf(make()).map((q) => ({ name: q.name, type: q.type })), expected)
    })
  }
  caseTest(sdk, ID.questions, 'pointer cycle', 'a name that points to itself: questionsOf returns (no endless loop) with no question of that name resolved', async () => {
    // Run in a worker: a loop would block this thread forever; the worker is terminated after a deadline.
    const code = `import { parentPort, workerData } from 'node:worker_threads'
      const mod = await import(workerData.url)
      let answer
      try { answer = mod.questionsOf(Buffer.from(workerData.packet)).length } catch { answer = 'threw' }
      parentPort.postMessage(answer)`
    const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(code)), { workerData: { url: pathToFileURL(ZCP_SUBJECT.mdns.file).href, packet: [...cycleQuery(T.PTR)] } })
    const timer = setTimeout(() => worker.terminate(), ZWAIT.socketMs)
    const result = await Promise.race([once(worker, 'message').then(([m]) => m), once(worker, 'exit').then(() => 'hung'), once(worker, 'error').then(([e]) => 'worker error: ' + e?.message)])
    clearTimeout(timer)
    await worker.terminate()
    assert.notEqual(result, 'hung', 'questionsOf did not return on a pointer cycle')
    assert.ok(!String(result).startsWith('worker error'), String(result))
  })

  const id = ZF.instanceId
  const ASKS_TABLE = Object.freeze([
    ['PTR on the service', MDNS.service, T.PTR, true],
    ['SRV on the instance', MDNS.instance(id), T.SRV, true],
    ['TXT on the instance', MDNS.instance(id), T.TXT, true],
    ['A on the host', MDNS.host(id), T.A, true],
    ['ANY on the service', MDNS.service, T.ANY, true],
    ['ANY on the instance', MDNS.instance(id), T.ANY, true],
    ['ANY on the host', MDNS.host(id), T.ANY, true],
    ['A on the service', MDNS.service, T.A, false],
    ['PTR on the host', MDNS.host(id), T.PTR, false],
    ['SRV on the host', MDNS.host(id), T.SRV, false],
    ['AAAA on the host', MDNS.host(id), T.AAAA, false],
    ['another instance', MDNS.instance(ZF.otherInstanceId), T.SRV, false],
    ['another host', MDNS.host(ZF.otherInstanceId), T.A, false],
    ['another service', '_http._tcp.local', T.PTR, false],
  ])
  for (const [part, name, type, expected] of ASKS_TABLE) {
    caseTest(sdk, ID.asks, part, `asksFor({${name}, ${type}}) → ${expected}`, async () => {
      assert.equal((await zcp(sdk, 'mdns')).asksFor({ name, type }, id), expected)
    })
  }

  // ---------------------------------------------------------------- createMdnsResponder
  async function responder(interfaces = ON_LINK) {
    const udp = new FakeUdp()
    const time = fakeTime(ZF.t0)
    const r = (await zcp(sdk, 'mdns')).createMdnsResponder({ createSocket: udp.createSocket, interfaces: () => interfacesOf(interfaces), timers: time.timers, logger: recordingLogger() })
    return { udp, time, r }
  }
  const toGroup = (sent) => sent.filter((s) => s.port === MDNS.port && s.address === MDNS.group)
  caseTest(sdk, ID.responder, 'off', 'a new responder is off and has no socket', async () => {
    const { udp, r } = await responder()
    assert.equal(r.status(), MDNS.state.off)
    assert.equal(udp.sockets.length, 0)
  })
  caseTest(sdk, ID.responder, 'off → on → announce', 'configure(service): one UDP socket bound to 5353, the group joined, status on; the response is announced to 224.0.0.251:5353 at once and again 1 s later', async () => {
    const { udp, time, r } = await responder()
    await r.configure(SERVICE)
    await time.advance(0)
    assert.equal(r.status(), MDNS.state.on)
    assert.equal(udp.sockets.length, 1)
    assert.equal(udp.last.bound, MDNS.port)
    assert.ok(udp.last.memberships.some(([group]) => group === MDNS.group), 'the multicast group was not joined')
    const first = toGroup(udp.sent()).length
    assert.ok(first > 0, 'nothing announced')
    for (const s of toGroup(udp.sent())) assertResponse(s.buffer, SERVICE, (type) => MDNS.ttl[type])
    await time.advance(ANNOUNCE_GAP_MS)
    assert.ok(toGroup(udp.sent()).length > first, 'no second announcement')
  })
  caseTest(sdk, ID.responder, 'answer', 'on: a query for the service is answered with the response; a query for another service is not', async () => {
    const { udp, time, r } = await responder()
    await r.configure(SERVICE)
    await time.advance(ANNOUNCE_GAP_MS * 10)
    let before = udp.sent().length
    await udp.last.receive(queryOf([['_http._tcp.local', T.PTR]]))
    await time.advance(ANSWER_DELAY_MAX_MS)
    assert.equal(udp.sent().length, before, 'a foreign query was answered')
    await udp.last.receive(queryOf([[MDNS.service, T.PTR]]))
    await time.advance(ANSWER_DELAY_MAX_MS)
    const answers = udp.sent().slice(before)
    assert.ok(answers.length > 0, 'the service query was not answered')
    for (const s of answers) assertResponse(s.buffer, SERVICE, (type) => MDNS.ttl[type])
    before = udp.sent().length
    await udp.last.receive(queryOf([[MDNS.host(ZF.instanceId), T.A]]))
    await time.advance(ANSWER_DELAY_MAX_MS)
    assert.ok(udp.sent().length > before, 'the host query was not answered')
  })
  // ---------------------------------------------------------------- R5: only on-link askers are answered
  const v4 = (address, netmask, internal = false) => [address, 'IPv4', internal, netmask]
  const LAN24 = Object.freeze({ en0: [v4('192.168.1.20', '255.255.255.0')] })
  /** [row, interfaces, asker address, family, answered] */
  const LINK_TABLE = Object.freeze([
    ['first address of the subnet', LAN24, '192.168.1.0', 'IPv4', true],
    ['last address of the subnet', LAN24, '192.168.1.255', 'IPv4', true],
    ['the interface address itself', LAN24, '192.168.1.20', 'IPv4', true],
    ['one below the subnet', LAN24, '192.168.0.255', 'IPv4', false],
    ['one above the subnet', LAN24, '192.168.2.0', 'IPv4', false],
    ['another network', LAN24, '10.0.0.7', 'IPv4', false],
    ['/32: the address itself', { en0: [v4('10.0.0.7', '255.255.255.255')] }, '10.0.0.7', 'IPv4', true],
    ['/32: the next address', { en0: [v4('10.0.0.7', '255.255.255.255')] }, '10.0.0.8', 'IPv4', false],
    ['/32: the address before', { en0: [v4('10.0.0.7', '255.255.255.255')] }, '10.0.0.6', 'IPv4', false],
    ['/16: last address', { en0: [v4('10.4.0.7', '255.255.0.0')] }, '10.4.255.255', 'IPv4', true],
    ['/16: one above', { en0: [v4('10.4.0.7', '255.255.0.0')] }, '10.5.0.0', 'IPv4', false],
    ['second interface', { en0: [v4('192.168.1.20', '255.255.255.0')], en1: [v4('172.16.5.1', '255.255.255.0')] }, '172.16.5.200', 'IPv4', true],
    ['internal interface only matches', { lo0: [v4('127.0.0.1', '255.0.0.0', true)], en0: [v4('192.168.1.20', '255.255.255.0')] }, '127.0.0.5', 'IPv4', false],
    ['no interfaces', {}, '192.168.1.21', 'IPv4', false],
    ['IPv6 asker', { en0: [v4('192.168.1.20', '255.255.255.0'), ['fe80::1', 'IPv6', false, 'ffff:ffff:ffff:ffff::']] }, 'fe80::2', 'IPv6', false],
  ])
  for (const [part, interfaces, address, family, answered] of LINK_TABLE) {
    caseTest(sdk, ID.link, part, `a query for the service from ${address} → ${answered ? 'answered' : 'no answer at all (no unicast, no multicast)'}`, async () => {
      const { udp, time, r } = await responder(interfaces)
      await r.configure(SERVICE)
      await time.advance(ANNOUNCE_GAP_MS * 10)
      const before = udp.sent().length
      await udp.last.receive(queryOf([[MDNS.service, T.PTR]]), { address, port: MDNS.port, family, size: 0 })
      await time.advance(ANSWER_DELAY_MAX_MS)
      const answers = udp.sent().slice(before)
      if (answered) {
        assert.ok(answers.length > 0, 'an on-link asker was not answered')
        for (const s of answers) assertResponse(s.buffer, SERVICE, (type) => MDNS.ttl[type])
      } else assert.deepEqual(answers.map((s) => [s.address, s.port]), [], 'an off-link asker was answered')
    })
  }

  caseTest(sdk, ID.responder, 'on → off (goodbye)', 'configure(undefined): a goodbye (every TTL 0) is sent, the socket closed, status off', async () => {
    const { udp, time, r } = await responder()
    await r.configure(SERVICE)
    await time.advance(ANNOUNCE_GAP_MS * 10)
    const before = udp.sent().length
    await r.configure(undefined)
    await time.advance(0)
    const goodbyes = toGroup(udp.sent().slice(before))
    assert.ok(goodbyes.length > 0, 'no goodbye')
    for (const s of goodbyes) assertResponse(s.buffer, SERVICE, () => 0)
    assert.equal(udp.last.closed, true)
    assert.equal(r.status(), MDNS.state.off)
  })
  caseTest(sdk, ID.responder, 'same service', 'configure(the same service) again: no second socket', async () => {
    const { udp, time, r } = await responder()
    await r.configure(SERVICE)
    await r.configure({ ...SERVICE, addresses: [...SERVICE.addresses] })
    await time.advance(0)
    assert.equal(udp.sockets.length, 1)
    assert.equal(r.status(), MDNS.state.on)
  })
  caseTest(sdk, ID.responder, 'off → failed', 'port 5353 unavailable (bind error): status failed, configure does not throw', async () => {
    const { udp, time, r } = await responder()
    udp.failBind = true
    await r.configure(SERVICE)
    await time.advance(0)
    assert.equal(r.status(), MDNS.state.failed)
  })
  caseTest(sdk, ID.responder, 'close', 'close() while on: the socket is closed and status off', async () => {
    const { udp, time, r } = await responder()
    await r.configure(SERVICE)
    await time.advance(0)
    await r.close()
    assert.equal(udp.last.closed, true)
    assert.equal(r.status(), MDNS.state.off)
  })
}