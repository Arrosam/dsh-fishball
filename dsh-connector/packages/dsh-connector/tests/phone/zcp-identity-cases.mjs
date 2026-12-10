/**
 * ZCP-CERT, ZCP-ID, ZCP-ADDR: the phone listener's identity (design §3.2) and its address candidates (§3.4).
 *
 * - cert.js: Equivalence Partitioning (one valid key pair → a self-signed X.509 v3 the node:crypto parser
 *   accepts), Boundary Value (notAfter is the last second of 9999; R8 notBefore = now - 1 day across the
 *   2049 / 2050 UTCTime / GeneralizedTime edge), the fingerprint against an independent hash.
 * - identity.js: State Transition (empty table → made → loaded again / by a new store; port null → saved → resaved).
 * - addresses.js: Equivalence Partitioning over family (IPv4 / 4 / IPv6 / 6) × internal, deduplication and order.
 * Level: unit over the modules with node:crypto and a memory table.
 */
import assert from 'node:assert/strict'
import { X509Certificate, createHash, createPrivateKey, generateKeyPairSync } from 'node:crypto'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { CERT, ZF } from './zcp-constants.mjs'
import { interfacesOf, memoryTable } from './zcp-fakes.mjs'
import { zcp } from './zcp-subject.mjs'

const ID = Object.freeze({ cert: 'ZCP-CERT-EP-01', certBva: 'ZCP-CERT-BVA-01', certDer: 'ZCP-CERT-BVA-02', fp: 'ZCP-CERT-EP-02', id: 'ZCP-ID-ST-01', addr: 'ZCP-ADDR-EP-01' })
const keyPair = () => generateKeyPairSync(CERT.keyType, { namedCurve: CERT.curve })
/** The design's fingerprint, computed here independently: base64url SHA-256 of the DER SPKI. */
export const spkiFingerprint = (publicKey) => createHash(CERT.hash).update(publicKey.export(CERT.spki)).digest('base64url')
const includes = (haystack, needle) => haystack.indexOf(needle) !== -1

export function registerIdentityCases(sdk) {
  // ---------------------------------------------------------------- cert.js
  caseTest(sdk, ID.cert, 'valid', 'selfSignedCertificate → one PEM certificate: X.509 v3, CN fishball, self-signed (verifies with its own key, issued by itself), ecdsa-with-SHA256, its key is the given key', async () => {
    const { selfSignedCertificate } = await zcp(sdk, 'cert')
    const keys = keyPair()
    const pem = selfSignedCertificate(keys, new Date(ZF.t0))
    assert.equal(typeof pem, 'string')
    assert.ok(pem.startsWith(CERT.pemHeader), pem.slice(0, 40))
    const cert = new X509Certificate(pem)
    assert.equal(cert.subject, CERT.subject)
    assert.equal(cert.issuer, CERT.subject)
    assert.equal(cert.verify(keys.publicKey), true, 'the certificate does not verify with its own public key')
    assert.equal(cert.checkIssued(cert), true)
    assert.equal(cert.checkPrivateKey(keys.privateKey), true, 'the certificate carries another key')
    assert.ok(includes(cert.raw, CERT.v3Version), 'not an X.509 v3 certificate')
    assert.ok(includes(cert.raw, CERT.ecdsaSha256Oid), 'not signed with ecdsa-with-SHA256')
    assert.equal(spkiFingerprint(cert.publicKey), spkiFingerprint(keys.publicKey))
  })
  caseTest(sdk, ID.certBva, 'dates', 'notAfter is exactly 9999-12-31T23:59:59Z; notBefore is not after the given now', async () => {
    const { selfSignedCertificate } = await zcp(sdk, 'cert')
    const cert = new X509Certificate(selfSignedCertificate(keyPair(), new Date(ZF.t0)))
    assert.equal(new Date(cert.validTo).toISOString(), CERT.notAfterIso)
    assert.ok(new Date(cert.validFrom).getTime() <= ZF.t0, 'notBefore ' + cert.validFrom + ' is after now')
  })
  // R8 (the lead, 2026-12-11): notBefore = now - 1 day; UTCTime (YYMMDDHHMMSSZ) through 2049, GeneralizedTime from 2050.
  /** The DER of a time value: tag, length, ASCII. */
  const timeDer = (date) => {
    const iso = date.toISOString()
    const digits = iso.slice(0, 4) + iso.slice(5, 7) + iso.slice(8, 10) + iso.slice(11, 13) + iso.slice(14, 16) + iso.slice(17, 19) + 'Z'
    const utc = date.getUTCFullYear() <= CERT.lastUtcTimeYear
    const text = Buffer.from(utc ? digits.slice(2) : digits, 'latin1')
    return { utc, der: Buffer.concat([Buffer.from([utc ? CERT.utcTimeTag : CERT.generalizedTimeTag, text.length]), text]) }
  }
  const NOT_BEFORE_TABLE = Object.freeze([
    ['fixture now (2026)', ZF.t0, true],
    ['notBefore 2049-12-31T23:59:59Z', Date.UTC(2049, 11, 31, 23, 59, 59) + CERT.backdateMs, true],
    ['notBefore 2050-01-01T00:00:00Z', Date.UTC(2050, 0, 1, 0, 0, 0) + CERT.backdateMs, false],
    ['notBefore 2050-01-01T00:00:01Z', Date.UTC(2050, 0, 1, 0, 0, 1) + CERT.backdateMs, false],
    ['notBefore 2049-01-01T00:00:00Z', Date.UTC(2049, 0, 1, 0, 0, 0) + CERT.backdateMs, true],
  ])
  for (const [part, nowMs, utc] of NOT_BEFORE_TABLE) {
    caseTest(sdk, ID.certBva, part, `now ${new Date(nowMs).toISOString()} → notBefore = now - 1 day as ${utc ? 'UTCTime (0x17)' : 'GeneralizedTime (0x18)'}; node:crypto parses it and validFrom is that instant`, async () => {
      const { selfSignedCertificate } = await zcp(sdk, 'cert')
      const keys = keyPair()
      const notBefore = new Date(nowMs - CERT.backdateMs)
      const cert = new X509Certificate(selfSignedCertificate(keys, new Date(nowMs)))
      assert.equal(new Date(cert.validFrom).toISOString(), notBefore.toISOString())
      const want = timeDer(notBefore)
      assert.equal(want.utc, utc, 'harness: the row and the year rule disagree')
      assert.ok(includes(cert.raw, want.der), 'notBefore is not encoded as ' + want.der.toString('hex'))
      assert.equal(new Date(cert.validTo).toISOString(), CERT.notAfterIso)
      assert.equal(cert.verify(keys.publicKey), true)
    })
  }

  caseTest(sdk, ID.certDer, 'many keys', 'every certificate is valid DER: ' + CERT.sampleSize + ' fresh key pairs all give a certificate node:crypto parses (random serials and signatures cover the INTEGER edge cases: a leading 0x00 or high-bit byte)', async () => {
    const { selfSignedCertificate } = await zcp(sdk, 'cert')
    const refused = []
    for (let i = 0; i < CERT.sampleSize; i += 1) {
      const pem = selfSignedCertificate(keyPair(), new Date(ZF.t0))
      try { new X509Certificate(pem) } catch (error) { refused.push(error.message + ' ' + Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64').subarray(0, 32).toString('hex')) }
    }
    assert.deepEqual(refused, [], refused.length + ' of ' + CERT.sampleSize + ' certificates are not valid DER')
  })
  caseTest(sdk, ID.cert, 'two keys', 'two key pairs → two certificates, each verifying only with its own key', async () => {
    const { selfSignedCertificate } = await zcp(sdk, 'cert')
    const [a, b] = [keyPair(), keyPair()]
    const [ca, cb] = [a, b].map((k) => new X509Certificate(selfSignedCertificate(k, new Date(ZF.t0))))
    assert.deepEqual([ca.verify(a.publicKey), ca.verify(b.publicKey), cb.verify(b.publicKey), cb.verify(a.publicKey)], [true, false, true, false])
  })
  caseTest(sdk, ID.fp, 'fingerprint', 'fingerprintOf(publicKey) = base64url (no padding) SHA-256 of the DER SPKI: 43 characters, equal to an independent hash; another key differs', async () => {
    const { fingerprintOf } = await zcp(sdk, 'cert')
    const [a, b] = [keyPair(), keyPair()]
    const fp = fingerprintOf(a.publicKey)
    assert.match(fp, CERT.fingerprintPattern)
    assert.equal(fp, spkiFingerprint(a.publicKey))
    assert.notEqual(fingerprintOf(b.publicKey), fp)
  })

  // ---------------------------------------------------------------- identity.js
  /** Checks one loaded identity is coherent: UUID, PKCS8 key, a cert of that key, the key's fingerprint. */
  const assertCoherent = (identity) => {
    assert.match(identity.instanceId, CERT.uuidPattern)
    assert.ok(String(identity.key).startsWith(CERT.keyPemHeader), 'the key is not a PKCS8 PEM')
    const cert = new X509Certificate(identity.cert)
    assert.equal(cert.subject, CERT.subject)
    assert.equal(cert.checkPrivateKey(createPrivateKey(identity.key)), true, 'the certificate is not of the stored key')
    assert.equal(identity.fingerprint, spkiFingerprint(cert.publicKey))
    assert.equal(spkiFingerprint(identity.publicKey), identity.fingerprint, 'publicKey is not the certificate key')
  }
  const stable = (identity) => [identity.instanceId, identity.key, identity.cert, identity.fingerprint]
  caseTest(sdk, ID.id, 'made', 'an empty table: load() makes one identity {instanceId UUID, key PKCS8, cert, port null, publicKey, fingerprint} and stores it', async () => {
    const { createIdentityStore } = await zcp(sdk, 'identity')
    const table = memoryTable()
    const identity = await createIdentityStore(table).load()
    assertCoherent(identity)
    assert.equal(identity.port, null)
    assert.ok(table.puts.length > 0, 'nothing was stored')
  })
  caseTest(sdk, ID.id, 'stable', 'load() twice, concurrently, and through a new store over the same table: the same identity each time', async () => {
    const { createIdentityStore } = await zcp(sdk, 'identity')
    const table = memoryTable()
    const store = createIdentityStore(table)
    const [a, b] = await Promise.all([store.load(), store.load()])
    const c = await store.load()
    const d = await createIdentityStore(table).load()
    for (const other of [b, c, d]) assert.deepEqual(stable(other), stable(a))
    assertCoherent(d)
  })
  caseTest(sdk, ID.id, 'two tables', 'two empty tables → two different identities', async () => {
    const { createIdentityStore } = await zcp(sdk, 'identity')
    const [a, b] = await Promise.all([createIdentityStore(memoryTable()).load(), createIdentityStore(memoryTable()).load()])
    assert.notEqual(a.instanceId, b.instanceId)
    assert.notEqual(a.fingerprint, b.fingerprint)
  })
  caseTest(sdk, ID.id, 'port', 'port: null → savePort(p) → p (this store and a new one) → savePort(p2) → p2; the rest of the identity unchanged', async () => {
    const { createIdentityStore } = await zcp(sdk, 'identity')
    const table = memoryTable()
    const store = createIdentityStore(table)
    const first = await store.load()
    assert.equal(first.port, null)
    await store.savePort(ZF.port)
    assert.equal((await store.load()).port, ZF.port)
    assert.equal((await createIdentityStore(table).load()).port, ZF.port)
    await store.savePort(ZF.otherPort)
    const last = await createIdentityStore(table).load()
    assert.equal(last.port, ZF.otherPort)
    assert.deepEqual(stable(last), stable(first))
  })

  // ---------------------------------------------------------------- addresses.js
  const ADDR_TABLE = Object.freeze([
    ['empty', {}, []],
    ['IPv4 non-internal', { en0: [[ZF.lanA, 'IPv4']] }, [ZF.lanA]],
    ['family 4 (number)', { en0: [[ZF.lanA, 4]] }, [ZF.lanA]],
    ['internal IPv4 (loopback)', { lo0: [['127.0.0.1', 'IPv4', true]] }, []],
    ['IPv6 non-internal', { en0: [['fe80::1', 'IPv6']] }, []],
    ['family 6 (number)', { en0: [['2001:db8::1', 6]] }, []],
    ['mixed interface', { lo0: [['127.0.0.1', 'IPv4', true], ['::1', 'IPv6', true]], en0: [['fe80::1', 'IPv6'], [ZF.lanA, 'IPv4']] }, [ZF.lanA]],
    ['interface order', { en0: [[ZF.lanA, 'IPv4']], utun3: [[ZF.lanB, 'IPv4']] }, [ZF.lanA, ZF.lanB]],
    ['interface order (reversed)', { utun3: [[ZF.lanB, 'IPv4']], en0: [[ZF.lanA, 'IPv4']] }, [ZF.lanB, ZF.lanA]],
    ['duplicate across interfaces', { en0: [[ZF.lanA, 'IPv4']], bridge0: [[ZF.lanA, 'IPv4'], [ZF.lanB, 4]] }, [ZF.lanA, ZF.lanB]],
  ])
  for (const [part, input, expected] of ADDR_TABLE) {
    caseTest(sdk, ID.addr, part, `lanAddresses → ${JSON.stringify(expected)} (non-internal IPv4, deduplicated, interface order), frozen`, async () => {
      const { lanAddresses } = await zcp(sdk, 'addresses')
      const answer = lanAddresses(interfacesOf(input))
      assert.deepEqual([...answer], expected)
      assert.ok(Object.isFrozen(answer), 'the list is not frozen')
    })
  }
}
