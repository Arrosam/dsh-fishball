/**
 * RV-C6 (the formal review of 2026-12-22, #12): the K1 permission descriptor may name the asking session's sandbox mode.
 * Core's copy of the schema declares it as an optional string beside the frozen required fields, so an older connector
 * without it stays valid. The connector's own copy is checked by its k1-mcp-schema tests. EP over the answerable types.
 */
import assert from 'node:assert/strict'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { caseTest } from 'fishball-test-helpers/cases'

export function registerSandboxModeCases() {
  caseTest('RV-C6-K1', 'permission', 'the permission payload declares sandboxMode, optional', () => {
    const schema = K1.EVENT_PAYLOAD_SCHEMA[K1.EVENT_TYPE.permission]
    assert.ok(schema.properties.sandboxMode, 'declared: ' + Object.keys(schema.properties))
    assert.equal(schema.properties.sandboxMode.type, 'string')
    assert.equal(schema.required.includes('sandboxMode'), false, 'optional')
  })
}
