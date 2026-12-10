/**
 * ZCP-SET: the zero-config settings and contract additions (design §5, §6.3, §6.4).
 *
 * - The row's Config (Schemastery, as DSH resolves it): Equivalence Partitioning on phone.connection (each mode,
 *   missing → auto, an unknown word / a number refused) and phone.tunnelHostname (a string kept as stored,
 *   validated at use; missing → undefined; a number refused).
 * - mcp-schema (K1): PATHS.pairExchange and its POST-only token-surface route.
 * Level: unit over the plugin entry's Config (../wire/subject.mjs resolveConfig) and mcp-schema.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { resolveConfig } from '../wire/subject.mjs'
import { PHONE_SETTINGS } from './constants.mjs'
import { MODE, PATHS, REQUEST_GATE, ZCP_SETTINGS, ZF } from './zcp-constants.mjs'

const ID = Object.freeze({ mode: 'ZCP-SET-EP-01', relay: 'ZCP-SET-EP-02', k1: 'ZCP-SET-EP-03' })
const EXCHANGE_PATH = '/api/agent/oauth/pair'
const phoneOf = async (sdk, phone) => (await resolveConfig(sdk, phone === undefined ? {} : { [PHONE_SETTINGS.section]: phone }))[PHONE_SETTINGS.section]

export function registerZcpSettingsCases(sdk) {
  const MODES = Object.freeze([['missing', undefined, MODE.auto], ...Object.values(MODE).map((m) => [m, m, m])])
  for (const [part, stored, expected] of MODES) {
    caseTest(sdk, ID.mode, part, `phone.connection ${JSON.stringify(stored)} resolves to ${expected}`, async () => {
      assert.equal((await phoneOf(sdk, stored === undefined ? {} : { [ZCP_SETTINGS.connection]: stored }))[ZCP_SETTINGS.connection], expected)
    })
  }
  caseTest(sdk, ID.mode, 'no phone section', 'no phone section at all: phone.connection resolves to auto, tunnelHostname undefined', async () => {
    const phone = await phoneOf(sdk, undefined)
    assert.deepEqual([phone[ZCP_SETTINGS.connection], phone[ZCP_SETTINGS.tunnelHostname]], [ZCP_SETTINGS.defaultConnection, undefined])
  })
  for (const [part, stored] of [['unknown word', 'bluetooth'], ['number', 1]]) {
    caseTest(sdk, ID.mode, 'refused ' + part, `phone.connection ${JSON.stringify(stored)} is refused by the schema`, async () => {
      await assert.rejects(phoneOf(sdk, { [ZCP_SETTINGS.connection]: stored }))
    })
  }
  for (const [part, stored, ok] of [['hostname', ZF.tunnelHost, true], ['any string (validated at use)', 'wss://x', true], ['missing', undefined, true], ['number', 42, false]]) {
    caseTest(sdk, ID.relay, part, `phone.tunnelHostname ${JSON.stringify(stored)} → ${ok ? 'kept as stored' : 'refused'}`, async () => {
      const input = stored === undefined ? {} : { [ZCP_SETTINGS.tunnelHostname]: stored }
      if (ok) assert.equal((await phoneOf(sdk, input))[ZCP_SETTINGS.tunnelHostname], stored)
      else await assert.rejects(phoneOf(sdk, input))
    })
  }
  caseTest(sdk, ID.k1, 'path', `PATHS.pairExchange is ${EXCHANGE_PATH}; REQUEST_GATE.routes.token lists it POST only`, () => {
    assert.equal(PATHS.pairExchange, EXCHANGE_PATH)
    assert.deepEqual([...REQUEST_GATE.routes.token[PATHS.pairExchange]], ['POST'])
  })
}
