/**
 * The phone's side of a pinned TLS exchange (design §8 steps 3–5), as harness code: TLS with no CA and no host name
 * check, accepted only when the server key's fingerprint (base64url SHA-256 of its DER SPKI) is the expected one,
 * then one HTTP/1.1 request with `Host` exactly as given. Over TCP (`port`) or over a given Duplex (the relay
 * splice, `socket`).
 */
import { createHash } from 'node:crypto'
import http from 'node:http'
import tls from 'node:tls'
import { CERT, ZF, ZWAIT } from './zcp-constants.mjs'

const spkiHash = (key) => createHash(CERT.hash).update(key.export(CERT.spki)).digest('base64url')

/** One pinned request; answers {status, headers, text, json, fingerprint}. Rejects when the pin fails. */
export function pinnedRequest({ address = ZF.loopback, port, socket, fingerprint, hostHeader, method = 'POST', path, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    let seen
    const connect = () => {
      const s = tls.connect({ ...(socket ? { socket } : { host: address, port }), rejectUnauthorized: false })
      s.once('secureConnect', () => {
        seen = spkiHash(s.getPeerX509Certificate().publicKey)
        if (seen !== fingerprint) s.destroy(new Error('fbtest: pin mismatch ' + seen + ' != ' + fingerprint))
      })
      return s
    }
    // http over our own TLS socket: with no agent, ClientRequest uses createConnection (agent: false would ignore it).
    const req = http.request({ method, path, headers: { host: hostHeader, ...headers }, setHost: false, createConnection: connect, timeout: ZWAIT.socketMs }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json
        try { json = JSON.parse(text) } catch { json = undefined }
        resolve({ status: res.statusCode, headers: res.headers, text, json, fingerprint: seen })
      })
    })
    req.on('timeout', () => req.destroy(new Error('fbtest: request timed out')))
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

/** Whether a TCP+TLS connection to `port` on loopback is refused (the listener is closed). */
export function refused(port) {
  return new Promise((resolve) => {
    const s = tls.connect({ host: ZF.loopback, port, rejectUnauthorized: false })
    s.once('secureConnect', () => { s.destroy(); resolve(false) })
    s.once('error', () => resolve(true))
  })
}