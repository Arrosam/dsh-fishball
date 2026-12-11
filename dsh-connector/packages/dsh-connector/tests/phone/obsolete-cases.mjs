/**
 * TF-OBSOLETE: what token-first item 5 removes (R5.1, R5.2; ARCH §8 rows "Connection mode" and "Named tunnel /
 * Public MCP URL"), unit level.
 *
 * - Modules: src/phone/public-url.js is gone (src/phone/tunnel.js is back as item 3's quick-tunnel supervisor, the
 *   lead's R8); src/phone/index.js exports none of the Public MCP URL parser and the named tunnel's vocabulary
 *   (createTunnel, createPhone, TUNNEL_STATE and TUNNEL_REASON are item 3's again); src/phone/constants.js exports
 *   none of the removed constants that item 3 does not bring back.
 * - The row's Config (Schemastery, as DSH resolves it), Equivalence Partitioning: phone.cloudflared is an optional
 *   string with no default (unset, a path, a number refused); the four removed keys are no longer declared, so a
 *   stored profile carrying any of them — valid or not by the old rules — still resolves, cloudflared beside them kept.
 * Level: the source tree (file existence only), the phone modules as loaded, the plugin entry's Config
 * (../wire/subject.mjs resolveConfig).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { resolveConfig } from '../wire/subject.mjs'
import { LEGACY_PHONE, PHONE_SETTINGS, PHONE_SURFACE } from './constants.mjs'
import { phoneConstantsModule, phoneModule } from './subject.mjs'

const ID = Object.freeze({ files: 'TF-OBSOLETE-EP-01', exports: 'TF-OBSOLETE-EP-02', config: 'TF-OBSOLETE-EP-03', legacy: 'TF-OBSOLETE-EP-04' })
const GONE = PHONE_SURFACE.item5
const CLOUDFLARED = 'cloudflared'
/** Fixture: a cloudflared program path. */
const PROGRAM = '/opt/fbtest/bin/cloudflared'
/** The phone section `stored` resolves to (resolveConfig rejects what the schema refuses). */
const phoneOf = async (sdk, stored) => (await resolveConfig(sdk, stored === undefined ? {} : { [PHONE_SETTINGS.section]: stored }))[PHONE_SETTINGS.section]
/** Stored values of the removed keys, one class per row (valid by the old rules, and values the old schema refused). */
const LEGACY_ROWS = Object.freeze([
  ['publicMcpUrl', { publicMcpUrl: LEGACY_PHONE.publicMcpUrl }],
  ['tunnelCredentialsFile', { tunnelCredentialsFile: '/Users/owner/.cloudflared/fbtest.json' }],
  ['connection internet', { connection: LEGACY_PHONE.connection }],
  ['connection, an unknown word', { connection: 'bluetooth' }],
  ['connection, a number', { connection: 1 }],
  ['tunnelHostname', { tunnelHostname: LEGACY_PHONE.tunnelHostname }],
  ['tunnelHostname, a number', { tunnelHostname: 42 }],
  ['all four', { ...LEGACY_PHONE, tunnelCredentialsFile: '/Users/owner/.cloudflared/fbtest.json' }],
])

/** Registers the item 5 unit rows through `counter` (../support/case-count.mjs). */
export function registerObsoleteCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, fn)
  for (const file of GONE.removedFiles) {
    row(ID.files, file, `src/phone/${file} does not exist`, () => {
      assert.equal(fs.existsSync(path.join(PHONE_SURFACE.dir, file)), false, 'src/phone/' + file + ' still exists')
    })
  }
  row(ID.exports, 'phone module', `src/phone/index.js exports none of ${GONE.removedExports.join(', ')}`, async () => {
    const mod = await phoneModule(sdk)
    assert.deepEqual(GONE.removedExports.filter((n) => Object.hasOwn(mod, n)), [])
  })
  row(ID.exports, 'phone constants', `src/phone/constants.js exports none of ${GONE.removedConstants.join(', ')}`, async () => {
    const mod = await phoneConstantsModule(sdk)
    assert.deepEqual(GONE.removedConstants.filter((n) => Object.hasOwn(mod, n)), [])
  })

  // ---- phone.cloudflared: an optional string, no default ----
  row(ID.config, 'unset', 'nothing stored: phone.cloudflared is undefined and no removed key resolves to a value (no Connection default)', async () => {
    const phone = await phoneOf(sdk, undefined)
    assert.equal(phone?.[CLOUDFLARED], undefined)
    assert.deepEqual(PHONE_SETTINGS.removedFields.filter((k) => phone?.[k] !== undefined), [], JSON.stringify(phone))
  })
  row(ID.config, 'a path', 'phone.cloudflared stored as a path resolves to it', async () => {
    assert.equal((await phoneOf(sdk, { [CLOUDFLARED]: PROGRAM }))[CLOUDFLARED], PROGRAM)
  })
  row(ID.config, 'a number', 'phone.cloudflared stored as a number is refused by the schema (a string field)', async () => {
    await assert.rejects(phoneOf(sdk, { [CLOUDFLARED]: 42 }))
  })

  // ---- the removed keys in a stored profile ----
  for (const [part, legacy] of LEGACY_ROWS) {
    row(ID.legacy, part, `a stored phone section with ${JSON.stringify(legacy)} and cloudflared still resolves; cloudflared is kept`, async () => {
      const phone = await phoneOf(sdk, { ...legacy, [CLOUDFLARED]: PROGRAM })
      assert.equal(phone[CLOUDFLARED], PROGRAM)
    })
  }
}
