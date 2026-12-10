/**
 * The phone listener's self-signed certificate (docs/design/connector-mcp-qr/zero-config-pairing.md
 * §3.2): a minimal DER writer over node:crypto, so pairing adds no dependency. Node can parse and
 * verify X.509 but not issue it. Only what a TLS server certificate needs is written: v3, a random
 * positive serial, ecdsa-with-SHA256, CN on both sides, a validity range and the key. The phone pins
 * the key's SHA-256 (`fingerprintOf`), so no extension, host name or CA matters. Pure but for the
 * random serial and the signature.
 */
import { createHash, randomBytes, sign } from 'node:crypto'
import { DER, IDENTITY } from './constants.js'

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
/** A validity date in the type RFC 5280 §4.1.2.5 requires for its year. */
function validityTime(date) {
  const text = date.toISOString().replace(DER.isoStrip, '')
  return date.getUTCFullYear() <= DER.utcTimeLastYear ? tlv(DER.utcTime, Buffer.from(text.slice(DER.centuryChars))) : generalizedTime(text)
}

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
    sequence(validityTime(new Date(now.getTime() - IDENTITY.backdateMs)), generalizedTime(IDENTITY.notAfter)),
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
