/**
 * The phone listener's self-signed certificate (docs/design/connector-mcp-qr/zero-config-pairing.md
 * §3.2): a minimal DER writer over node:crypto, so pairing adds no dependency. Node can parse and
 * verify X.509 but not issue it. Only what a TLS server certificate needs is written: v3, a random
 * positive serial, ecdsa-with-SHA256, CN on both sides, a validity range and the key. The phone pins
 * the key's SHA-256 (`fingerprintOf`), so no extension, host name or CA matters. Pure but for the
 * random serial and the signature.
 */
import { createHash, randomBytes, sign } from 'node:crypto'
import { IDENTITY } from './constants.js'

/** DER tags and object identifiers (X.690, RFC 5280, RFC 5758). */
const DER = Object.freeze({
  integer: 0x02, bitString: 0x03, oid: 0x06, utf8String: 0x0c, utcTime: 0x17, generalizedTime: 0x18, sequence: 0x30, set: 0x31,
  explicitVersion: 0xa0, version3: 2, longLengthFlag: 0x80, shortLengthMax: 0x7f, byteBits: 8, byteMask: 0xff,
  signBit: 0x80, positiveMask: 0x7f, noUnusedBits: 0,
  /** A serial's first byte is set into 0x40–0x7f: positive and non-zero, so its INTEGER is minimal DER (strict parsers such as BoringSSL refuse a needless leading zero). */
  serialFirstBit: 0x40,
  oidEcdsaSha256: '2a8648ce3d040302',
  oidCommonName: '550403',
  hex: 'hex',
  /** YYYYMMDDHHMMSSZ: ISO without separators and fraction; UTCTime drops the century (RFC 5280 §4.1.2.5: UTCTime through 2049). */
  isoStrip: /[-:T]|\.\d+/g,
  centuryChars: 2,
  pemLabel: 'CERTIFICATE',
  pemLineChars: 64,
})

function lengthOf(n) {
  if (n <= DER.shortLengthMax) return Buffer.from([n])
  const bytes = []
  for (let rest = n; rest > 0; rest = Math.floor(rest / (DER.byteMask + 1))) bytes.unshift(rest & DER.byteMask)
  return Buffer.from([DER.longLengthFlag | bytes.length, ...bytes])
}
const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([Buffer.from([tag]), lengthOf(body.length), body])
}
const sequence = (...parts) => tlv(DER.sequence, ...parts)
const oid = (hex) => tlv(DER.oid, Buffer.from(hex, DER.hex))
/** A non-negative INTEGER: a leading zero byte when the top bit is set. */
const integer = (bytes) => tlv(DER.integer, bytes[0] & DER.signBit ? Buffer.concat([Buffer.alloc(1), bytes]) : bytes)
const name = (commonName) => sequence(tlv(DER.set, sequence(oid(DER.oidCommonName), tlv(DER.utf8String, Buffer.from(commonName)))))
const generalizedTime = (text) => tlv(DER.generalizedTime, Buffer.from(text))
const utcTime = (date) => tlv(DER.utcTime, Buffer.from(date.toISOString().replace(DER.isoStrip, '').slice(DER.centuryChars)))

/** PEM armour of a DER certificate (RFC 7468). */
function pemOf(der) {
  const body = der.toString('base64').match(new RegExp('.{1,' + DER.pemLineChars + '}', 'g')).join('\n')
  return '-----BEGIN ' + DER.pemLabel + '-----\n' + body + '\n-----END ' + DER.pemLabel + '-----\n'
}

/**
 * @param keys - `{privateKey, publicKey}` KeyObjects of an EC P-256 pair
 * @param now - the issue time (notBefore)
 * @returns the certificate as PEM
 */
export function selfSignedCertificate({ privateKey, publicKey }, now) {
  const serial = randomBytes(IDENTITY.serialBytes)
  serial[0] = (serial[0] & DER.positiveMask) | DER.serialFirstBit
  const algorithm = sequence(oid(DER.oidEcdsaSha256))
  const subject = name(IDENTITY.commonName)
  const tbs = sequence(
    tlv(DER.explicitVersion, integer(Buffer.from([DER.version3]))),
    integer(serial),
    algorithm,
    subject,
    // notBefore a day early, so a phone whose clock is behind still sees a valid range.
    sequence(utcTime(new Date(now.getTime() - IDENTITY.backdateMs)), generalizedTime(IDENTITY.notAfter)),
    subject,
    publicKey.export(IDENTITY.spkiExport),
  )
  const signature = sign(IDENTITY.signHash, tbs, privateKey)
  return pemOf(sequence(tbs, algorithm, tlv(DER.bitString, Buffer.from([DER.noUnusedBits]), signature)))
}

/**
 * The QR's `fp` (design §3.2): base64url SHA-256 of the DER SubjectPublicKeyInfo, which on Android is
 * `SHA-256(cert.publicKey.encoded)`.
 * @param publicKey - a KeyObject
 */
export const fingerprintOf = (publicKey) => createHash(IDENTITY.fingerprintHash).update(publicKey.export(IDENTITY.spkiExport)).digest(IDENTITY.fingerprintEncoding)
