/**
 * private_key_jwt: clientAuthOf(request Authorization header, form) parsing and method-mixing rules.
 *
 * Requirements:
 * - client_assertion_type and client_assertion are parsed from the form;
 * - when either is present and no Basic/secret method is used, method is CLIENT_AUTH.privateKeyJwt,
 *   carrying clientId (when form client_id is present), assertionType and assertion when present;
 * - mixing an assertion with Basic or client_secret, a differing Basic client_id, or Basic with a
 *   form client_secret is two methods; Basic plus the same form client_id stays Basic;
 * - public none, basic and post shapes are unchanged;
 * - malformed assertion text still parses as a private_key_jwt client (verifier refuses it later).
 */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { CLIENT_AUTH } from '../../mcp-schema/index.js'

const AUTH_FILE = fileURLToPath(new URL('../../src/mcp/oauth/client-auth.js', import.meta.url))
const ID = 'PKJWT-AUTH'
const CLIENT_ID = 'https://agent.example/cimd.json'
const TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
const ASSERTION = 'header.payload.signature'
const basic = (id, secret) => 'Basic ' + Buffer.from(id + ':' + secret).toString('base64')

export function registerPrivateKeyJwtClientAuthCases(version) {
  const row = (part, title, fn) => caseTest(version, ID, part, title, async () => {
    const { clientAuthOf } = await importBound(version, AUTH_FILE)
    assert.equal(typeof clientAuthOf, 'function')
    await fn(clientAuthOf)
  })

  // ---- Existing methods unchanged ----
  row('basic', 'Basic header alone returns the basic client {method, clientId, secret}', (clientAuthOf) => {
    assert.deepEqual(clientAuthOf(basic('agent-a', 'secret'), {}), {
      client: { method: CLIENT_AUTH.basic, clientId: 'agent-a', secret: 'secret' },
    })
  })
  row('basic (same form client_id)', 'Basic header plus a form client_id equal to the Basic id stays one Basic method', (clientAuthOf) => {
    assert.deepEqual(clientAuthOf(basic('agent-a', 'secret'), { client_id: 'agent-a' }), {
      client: { method: CLIENT_AUTH.basic, clientId: 'agent-a', secret: 'secret' },
    })
  })
  row('post', 'client_id and client_secret in the form return the post client', (clientAuthOf) => {
    assert.deepEqual(clientAuthOf(undefined, { client_id: 'agent-a', client_secret: 'secret' }), {
      client: { method: CLIENT_AUTH.post, clientId: 'agent-a', secret: 'secret' },
    })
  })
  row('none', 'client_id alone returns the public none client', (clientAuthOf) => {
    assert.deepEqual(clientAuthOf(undefined, { client_id: CLIENT_ID }), {
      client: { method: CLIENT_AUTH.none, clientId: CLIENT_ID },
    })
  })

  // ---- private_key_jwt parsing ----
  row('pkjwt full', 'client_assertion_type + client_assertion + client_id parse as private_key_jwt with all fields', (clientAuthOf) => {
    const result = clientAuthOf(undefined, { client_id: CLIENT_ID, client_assertion_type: TYPE, client_assertion: ASSERTION })
    assert.deepEqual(result, {
      client: { method: CLIENT_AUTH.privateKeyJwt, clientId: CLIENT_ID, assertionType: TYPE, assertion: ASSERTION },
    })
  })
  row('pkjwt no client_id', 'assertion fields without client_id still parse as private_key_jwt with clientId absent', (clientAuthOf) => {
    const result = clientAuthOf(undefined, { client_assertion_type: TYPE, client_assertion: ASSERTION })
    assert.equal(result.twoMethods, undefined)
    assert.equal(result.client.method, CLIENT_AUTH.privateKeyJwt)
    assert.equal(result.client.clientId, undefined)
    assert.equal(result.client.assertionType, TYPE)
    assert.equal(result.client.assertion, ASSERTION)
  })
  row('pkjwt type only', 'client_assertion_type alone (assertion missing) still parses as private_key_jwt; assertion absent', (clientAuthOf) => {
    const result = clientAuthOf(undefined, { client_id: CLIENT_ID, client_assertion_type: TYPE })
    assert.equal(result.twoMethods, undefined)
    assert.equal(result.client.method, CLIENT_AUTH.privateKeyJwt)
    assert.equal(result.client.clientId, CLIENT_ID)
    assert.equal(result.client.assertionType, TYPE)
    assert.equal(result.client.assertion, undefined)
  })
  row('pkjwt assertion only', 'client_assertion alone (type missing) still parses as private_key_jwt; assertionType absent', (clientAuthOf) => {
    const result = clientAuthOf(undefined, { client_id: CLIENT_ID, client_assertion: ASSERTION })
    assert.equal(result.twoMethods, undefined)
    assert.equal(result.client.method, CLIENT_AUTH.privateKeyJwt)
    assert.equal(result.client.clientId, CLIENT_ID)
    assert.equal(result.client.assertionType, undefined)
    assert.equal(result.client.assertion, ASSERTION)
  })
  row('pkjwt malformed text', 'a malformed assertion string is still carried as a private_key_jwt client (verification is later)', (clientAuthOf) => {
    const result = clientAuthOf(undefined, { client_assertion_type: TYPE, client_assertion: 'not-a-jwt' })
    assert.equal(result.twoMethods, undefined)
    assert.deepEqual(result.client, { method: CLIENT_AUTH.privateKeyJwt, assertionType: TYPE, assertion: 'not-a-jwt' })
  })
  row('pkjwt empty-ish assertion', 'an assertion that is not three parts is still parsed here; the verifier owns malformed-assertion', (clientAuthOf) => {
    const result = clientAuthOf(undefined, { client_assertion_type: TYPE, client_assertion: 'a.b' })
    assert.equal(result.client.method, CLIENT_AUTH.privateKeyJwt)
    assert.equal(result.client.assertion, 'a.b')
  })

  // ---- Two methods ----
  const mixed = [
    ['assertion + client_secret (post)', undefined, { client_id: CLIENT_ID, client_secret: 'secret', client_assertion_type: TYPE, client_assertion: ASSERTION }],
    ['assertion_type + client_secret without client_id', undefined, { client_secret: 'secret', client_assertion_type: TYPE }],
    ['assertion only + client_secret', undefined, { client_id: CLIENT_ID, client_secret: 'secret', client_assertion: ASSERTION }],
    ['assertion + Basic (same client id)', basic('agent-a', 'secret'), { client_id: 'agent-a', client_assertion_type: TYPE, client_assertion: ASSERTION }],
    ['assertion + Basic (different client id)', basic('agent-a', 'secret'), { client_id: 'https://other.example/cimd.json', client_assertion_type: TYPE, client_assertion: ASSERTION }],
    ['assertion without client_id + Basic', basic('agent-a', 'secret'), { client_assertion_type: TYPE, client_assertion: ASSERTION }],
    ['assertion_type only + Basic', basic('agent-a', 'secret'), { client_assertion_type: TYPE }],
    ['Basic + differing form client_id', basic('agent-a', 'secret'), { client_id: 'agent-b' }],
    ['Basic + differing URL form client_id', basic('agent-a', 'secret'), { client_id: 'https://other.example/cimd.json' }],
    ['Basic + form client_secret (same id)', basic('agent-a', 'secret'), { client_id: 'agent-a', client_secret: 'secret' }],
    ['Basic + form client_secret (no client_id)', basic('agent-a', 'secret'), { client_secret: 'secret' }],
  ]
  for (const [what, authorization, form] of mixed) {
    row('two methods (' + what + ')', what + ' -> {twoMethods:true}', (clientAuthOf) => {
      assert.deepEqual(clientAuthOf(authorization, form), { twoMethods: true })
    })
  }
}

forEachVersion(registerPrivateKeyJwtClientAuthCases)
