/**
 * PHONE-SET: the phone settings token-first keeps declared until item 5 removes them (docs/design/zero-config-pairing/
 * ARCH.md §8 "Connection mode", "Named tunnel"; the lead, 2026-12-11): the row's Config (Schemastery, as DSH resolves
 * it). Equivalence Partitioning on phone.connection (each mode, missing → auto, an unknown word / a number refused) and
 * phone.tunnelHostname (a string kept as stored, read by nothing; missing → undefined; a number refused). The absence
 * of PATHS.pairExchange is pinned by ../contract/k1-mcp-schema amend-cases.mjs.
 * Level: unit over the plugin entry's Config (../wire/subject.mjs resolveConfig).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { resolveConfig } from '../wire/subject.mjs'
import { CONNECTION, PHONE_SETTINGS } from './constants.mjs'

const ID = Object.freeze({ mode: 'PHONE-SET-EP-01', host: 'PHONE-SET-EP-02' })
const MODES = Object.freeze([CONNECTION.auto, CONNECTION.lan, CONNECTION.internet])
const phoneOf = async (sdk, phone) => (await resolveConfig(sdk, phone === undefined ? {} : { [PHONE_SETTINGS.section]: phone }))[PHONE_SETTINGS.section]

export function registerPhoneSettingsCases(sdk) {
  for (const [part, stored, expected] of [['missing', undefined, CONNECTION.auto], ...MODES.map((m) => [m, m, m])]) {
    caseTest(sdk, ID.mode, part, `phone.connection ${JSON.stringify(stored)} resolves to ${expected}`, async () => {
      assert.equal((await phoneOf(sdk, stored === undefined ? {} : { [CONNECTION.field]: stored }))[CONNECTION.field], expected)
    })
  }
  caseTest(sdk, ID.mode, 'no phone section', 'no phone section at all: phone.connection resolves to auto, tunnelHostname undefined', async () => {
    const phone = await phoneOf(sdk, undefined)
    assert.deepEqual([phone[CONNECTION.field], phone[CONNECTION.tunnelHostname]], [CONNECTION.auto, undefined])
  })
  for (const [part, stored] of [['unknown word', 'bluetooth'], ['number', 1]]) {
    caseTest(sdk, ID.mode, 'refused ' + part, `phone.connection ${JSON.stringify(stored)} is refused by the schema`, async () => {
      await assert.rejects(phoneOf(sdk, { [CONNECTION.field]: stored }))
    })
  }
  for (const [part, stored, ok] of [['hostname', 'phone.example.org', true], ['any string', 'wss://x', true], ['missing', undefined, true], ['number', 42, false]]) {
    caseTest(sdk, ID.host, part, `phone.tunnelHostname ${JSON.stringify(stored)} → ${ok ? 'kept as stored' : 'refused'}`, async () => {
      const input = stored === undefined ? {} : { [CONNECTION.tunnelHostname]: stored }
      if (ok) assert.equal((await phoneOf(sdk, input))[CONNECTION.tunnelHostname], stored)
      else await assert.rejects(phoneOf(sdk, input))
    })
  }
}
