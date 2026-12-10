/**
 * The phone's identity (docs/design/connector-mcp-qr/zero-config-pairing.md §3.2): the instance id,
 * the TLS key pair, its self-signed certificate and the listener port, made on first use and kept in
 * the connector's own storage domain, so a paired phone keeps its pin and finds the same port after
 * a restart.
 *
 * `openPhoneIdentity(ctx, storageDomain)` → `{load(), savePort(port), close()}`:
 * - `load()`: the identity (made and stored the first time; later calls answer the same one):
 *   `{instanceId, key, cert, publicKey, fingerprint, port}` (`port` null until first bound);
 * - `savePort(port)`: keeps the port the listener got.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto'
import { fingerprintOf, selfSignedCertificate } from './cert.js'
import { IDENTITY } from './constants.js'

// Local, not mailbox/draft.js's: that module loads DSH's tool packages, which this one never needs.
const isNonEmptyString = (value) => typeof value === 'string' && value !== ''
const isPort = (value) => value === null || (Number.isInteger(value) && value > 0)

/** One identity record `{instanceId, key, cert, port}` (PEM texts). A plain validator, as the hosted store's. */
const identityRecord = Object.freeze({
  parse(value) {
    const valid = value !== null && typeof value === 'object' && isNonEmptyString(value.instanceId)
      && isNonEmptyString(value.key) && isNonEmptyString(value.cert) && isPort(value.port)
    if (!valid) throw new TypeError(IDENTITY.domain)
    return value
  },
})

/** A new identity record (no port yet). */
export function newIdentityRecord(now = new Date()) {
  const keys = generateKeyPairSync(IDENTITY.keyType, { namedCurve: IDENTITY.curve })
  return Object.freeze({
    instanceId: randomUUID(),
    key: keys.privateKey.export(IDENTITY.privateExport),
    cert: selfSignedCertificate(keys, now),
    port: null,
  })
}

/** The identity as its users see it: the record with its public key and fingerprint. */
export function identityView(record) {
  const publicKey = createPublicKey(createPrivateKey(record.key))
  return Object.freeze({ ...record, publicKey, fingerprint: fingerprintOf(publicKey) })
}

/**
 * Over any table with `get(key)` and `put(key, value)` (the storage domain's).
 * @returns `{load, savePort}`
 */
export function createIdentityStore(table) {
  let loading
  async function load() {
    loading ??= (async () => {
      const stored = table.get(IDENTITY.recordKey)
      if (stored !== undefined) return identityView(stored)
      const record = newIdentityRecord()
      await table.put(IDENTITY.recordKey, record)
      return identityView(record)
    })().catch((error) => { loading = undefined; throw error })
    return loading
  }
  async function savePort(port) {
    const stored = table.get(IDENTITY.recordKey)
    if (stored === undefined || stored.port === port) return
    const record = Object.freeze({ ...stored, port })
    await table.put(IDENTITY.recordKey, record)
    loading = Promise.resolve(identityView(record))
  }
  return Object.freeze({ load, savePort })
}

/**
 * @param ctx - a Cordis context with `ctx.storageDomain`
 * @param storageDomain - `{defineDomain, domainTable}` passed in by the connector row
 */
export async function openPhoneIdentity(ctx, { defineDomain, domainTable }) {
  const domain = await ctx.storageDomain.open(defineDomain({
    name: IDENTITY.domain,
    version: IDENTITY.version,
    layout: IDENTITY.layout,
    tables: { [IDENTITY.table]: domainTable(identityRecord) },
  }))
  return Object.freeze({ ...createIdentityStore(domain.table(IDENTITY.table)), close: () => domain.close() })
}
