/**
 * private_key_jwt: mcp-schema vocabulary/metadata and CIMD documentProblem decision table.
 *
 * Requirements (independent of implementation):
 * 1) CLIENT_AUTH.privateKeyJwt = 'private_key_jwt' and OAUTH_METADATA.authorizationServer.token_endpoint_auth_methods_supported
 *    lists basic, post, private_key_jwt and none.
 * 2) documentProblem allows token_endpoint_auth_method 'private_key_jwt' only with a valid jwks_uri
 *    (absolute https URL, no fragment, no userinfo); secret-bearing fields and every other non-none
 *    method are still secret-not-allowed; none/absent stays allowed and ignores any jwks_uri.
 */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { CLIENT_AUTH, OAUTH_METADATA } from '../../mcp-schema/index.js'

const RULES_FILE = fileURLToPath(new URL('../../src/mcp/oauth-web/client-rules.js', import.meta.url))
const ID = 'PKJWT-CIMD'
const CLIENT_ID = 'https://agent.example/cimd.json'
const JWKS_URI = 'https://agent.example/jwks.json'
const REDIRECT = 'http://127.0.0.1:7777/cb'
const AUTH_METHODS = 'token_endpoint_auth_methods_supported'

const baseDoc = (extra = {}) => ({
  client_id: CLIENT_ID, client_name: 'Agent W', redirect_uris: [REDIRECT],
  token_endpoint_auth_method: 'none', ...extra,
})
const without = (doc, key) => { const copy = { ...doc }; delete copy[key]; return copy }

export function registerPrivateKeyJwtDocumentCases(version) {
  const caseRow = (row, title, fn) => caseTest(version, ID, row, title, async () => {
    const { documentProblem, authMethodOf, authMethodsOf, supportsPrivateKeyJwt } = await importBound(version, RULES_FILE)
    const { CIMD_REFUSAL } = await importBound(version, fileURLToPath(new URL('../../src/mcp/oauth-web/constants.js', import.meta.url)))
    await fn({ documentProblem, CIMD_REFUSAL, authMethodOf, authMethodsOf, supportsPrivateKeyJwt })
  })

  // ---- Requirement 1: mcp-schema vocabulary and metadata ----
  caseTest(version, 'PKJWT-SCHEMA', 1, 'CLIENT_AUTH.privateKeyJwt is private_key_jwt alongside basic, post and none', () => {
    assert.deepEqual(CLIENT_AUTH, {
      basic: 'client_secret_basic', post: 'client_secret_post', privateKeyJwt: 'private_key_jwt', none: 'none',
    })
  })
  caseTest(version, 'PKJWT-SCHEMA', 2, 'authorization server metadata lists private_key_jwt in token_endpoint_auth_methods_supported in addition to basic, post and none', () => {
    const methods = OAUTH_METADATA.authorizationServer.token_endpoint_auth_methods_supported
    assert.ok(Array.isArray(methods))
    for (const method of ['client_secret_basic', 'client_secret_post', 'private_key_jwt', 'none']) {
      assert.ok(methods.includes(method), 'missing ' + method + ': ' + JSON.stringify(methods))
    }
    assert.equal(new Set(methods).size, methods.length, 'duplicate entry: ' + JSON.stringify(methods))
    assert.equal(methods.length, 4)
  })

  // ---- Requirement 2: decision table for token_endpoint_auth_method x jwks_uri ----
  caseRow(1, 'private_key_jwt with an absolute https jwks_uri (no fragment/userinfo) is allowed', ({ documentProblem }) => {
    assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: 'private_key_jwt', jwks_uri: JWKS_URI }), CLIENT_ID), undefined)
  })
  for (const uri of ['https://agent.example:8443/jwks.json', 'https://agent.example/keys/jwks.json?kid=1', 'https://keys.example/jwks.json']) {
    caseRow('1 (valid jwks_uri partition)', 'private_key_jwt with valid jwks_uri ' + uri + ' is allowed', ({ documentProblem }) => {
      assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: 'private_key_jwt', jwks_uri: uri }), CLIENT_ID), undefined)
    })
  }
  caseRow(2, 'private_key_jwt without jwks_uri is refused jwks-uri-invalid', ({ documentProblem, CIMD_REFUSAL }) => {
    assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: 'private_key_jwt' }), CLIENT_ID), CIMD_REFUSAL.jwksUriInvalid)
    assert.equal(CIMD_REFUSAL.jwksUriInvalid, 'jwks-uri-invalid')
  })
  for (const uri of ['http://agent.example/jwks.json', '/jwks.json', 'jwks.json', 'https://agent.example/jwks.json#frag', 'https://user@agent.example/jwks.json', 'https://user:pass@agent.example/jwks.json', '', 'not a url', 'ftp://agent.example/jwks.json', 'https://', 'https://agent.example/jwks.json#', 123, null, {}, []]) {
    caseRow('2 (invalid jwks_uri)', 'private_key_jwt with invalid jwks_uri ' + JSON.stringify(uri) + ' is refused jwks-uri-invalid', ({ documentProblem, CIMD_REFUSAL }) => {
      assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: 'private_key_jwt', jwks_uri: uri }), CLIENT_ID), CIMD_REFUSAL.jwksUriInvalid)
    })
  }
  for (const [field, value] of [['client_secret', 's3cr3t'], ['client_secret_expires_at', 0]]) {
    caseRow('3 (none + secret)', 'method none with ' + field + ' is refused secret-not-allowed', ({ documentProblem, CIMD_REFUSAL }) => {
      assert.equal(documentProblem(baseDoc({ [field]: value }), CLIENT_ID), CIMD_REFUSAL.secretNotAllowed)
    })
    caseRow('3 (private_key_jwt + secret)', 'private_key_jwt with a valid jwks_uri but ' + field + ' is refused secret-not-allowed', ({ documentProblem, CIMD_REFUSAL }) => {
      assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: 'private_key_jwt', jwks_uri: JWKS_URI, [field]: value }), CLIENT_ID), CIMD_REFUSAL.secretNotAllowed)
    })
  }
  caseRow('3 (both secret fields)', 'private_key_jwt with both secret-bearing fields is refused secret-not-allowed', ({ documentProblem, CIMD_REFUSAL }) => {
    assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: 'private_key_jwt', jwks_uri: JWKS_URI, client_secret: 's', client_secret_expires_at: 1 }), CLIENT_ID), CIMD_REFUSAL.secretNotAllowed)
  })
  for (const method of ['client_secret_basic', 'client_secret_post', 'client_secret_jwt', 'PRIVATE_KEY_JWT', 'private_key_jwt ', 'private_key_jwt_extra', 'none ', '']) {
    caseRow('4 (other method)', 'token_endpoint_auth_method ' + JSON.stringify(method) + ' is refused secret-not-allowed', ({ documentProblem, CIMD_REFUSAL }) => {
      assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: method }), CLIENT_ID), CIMD_REFUSAL.secretNotAllowed)
      assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: method, jwks_uri: JWKS_URI }), CLIENT_ID), CIMD_REFUSAL.secretNotAllowed)
    })
  }
  caseRow(5, 'method none stays allowed without a jwks_uri', ({ documentProblem }) => {
    assert.equal(documentProblem(baseDoc({ token_endpoint_auth_method: 'none' }), CLIENT_ID), undefined)
  })
  caseRow('5 (absent)', 'absent token_endpoint_auth_method stays allowed without a jwks_uri', ({ documentProblem }) => {
    assert.equal(documentProblem(without(baseDoc(), 'token_endpoint_auth_method'), CLIENT_ID), undefined)
  })
  for (const [method, extra] of [['none', { jwks_uri: 'http://agent.example/jwks.json#x' }], [undefined, { jwks_uri: 'not a url' }], ['none', { jwks_uri: 42 }], [undefined, { jwks_uri: '/relative' }]]) {
    caseRow('5 (jwks_uri irrelevant)', 'malformed jwks_uri is irrelevant when method is ' + String(method), ({ documentProblem }) => {
      const doc = method === undefined ? without(baseDoc(extra), 'token_endpoint_auth_method') : baseDoc({ token_endpoint_auth_method: method, ...extra })
      assert.equal(documentProblem(doc, CLIENT_ID), undefined)
    })
  }
  // Other document checks still apply to a private_key_jwt document.
  caseRow('6 (client_id)', 'private_key_jwt with a valid jwks_uri still refuses a mismatched client_id', ({ documentProblem, CIMD_REFUSAL }) => {
    assert.equal(documentProblem(baseDoc({ client_id: 'https://agent.example/other.json', token_endpoint_auth_method: 'private_key_jwt', jwks_uri: JWKS_URI }), CLIENT_ID), CIMD_REFUSAL.clientIdMismatch)
  })
  caseRow('6 (client_name)', 'private_key_jwt with a valid jwks_uri still refuses a missing client_name', ({ documentProblem, CIMD_REFUSAL }) => {
    assert.equal(documentProblem(without(baseDoc({ token_endpoint_auth_method: 'private_key_jwt', jwks_uri: JWKS_URI }), 'client_name'), CLIENT_ID), CIMD_REFUSAL.clientNameMissing)
  })
  for (const redirects of [undefined, [], ['http://agent.example/cb'], [REDIRECT, 'not-a-url']]) {
    caseRow('6 (redirect_uris)', 'private_key_jwt with a valid jwks_uri still refuses invalid redirect_uris ' + JSON.stringify(redirects), ({ documentProblem, CIMD_REFUSAL }) => {
      const doc = baseDoc({ token_endpoint_auth_method: 'private_key_jwt', jwks_uri: JWKS_URI, redirect_uris: redirects })
      if (redirects === undefined) delete doc.redirect_uris
      assert.equal(documentProblem(doc, CLIENT_ID), CIMD_REFUSAL.redirectUrisInvalid)
    })
  }
  for (const doc of [null, undefined, [], 'doc']) {
    caseRow('6 (document)', 'non-object document ' + JSON.stringify(doc) + ' is refused document-invalid', ({ documentProblem, CIMD_REFUSAL }) => {
      assert.equal(documentProblem(doc, CLIENT_ID), CIMD_REFUSAL.documentInvalid)
    })
  }
  caseRow('7 (frozen)', 'CIMD_REFUSAL exports jwksUriInvalid and is frozen', async () => {
    const { CIMD_REFUSAL } = await importBound(version, fileURLToPath(new URL('../../src/mcp/oauth-web/constants.js', import.meta.url)))
    assert.equal(CIMD_REFUSAL.jwksUriInvalid, 'jwks-uri-invalid')
    assert.equal(Object.isFrozen(CIMD_REFUSAL), true)
  })

  // ---- Requirement 3: token_endpoint_auth_methods_supported and the auth-method helpers ----
  const authMethodRows = [
    ['ChatGPT-shaped (singular private_key_jwt, plural none + private_key_jwt)',
      baseDoc({ token_endpoint_auth_method: CLIENT_AUTH.privateKeyJwt, [AUTH_METHODS]: [CLIENT_AUTH.none, CLIENT_AUTH.privateKeyJwt], jwks_uri: JWKS_URI }),
      { methods: [CLIENT_AUTH.none, CLIENT_AUTH.privateKeyJwt], method: CLIENT_AUTH.none, supports: true }],
    ['private_key_jwt-only (no plural)',
      baseDoc({ token_endpoint_auth_method: CLIENT_AUTH.privateKeyJwt, jwks_uri: JWKS_URI }),
      { methods: [CLIENT_AUTH.privateKeyJwt], method: CLIENT_AUTH.privateKeyJwt, supports: true }],
    ['private_key_jwt-only (plural overrides singular none)',
      baseDoc({ token_endpoint_auth_method: CLIENT_AUTH.none, [AUTH_METHODS]: [CLIENT_AUTH.privateKeyJwt], jwks_uri: JWKS_URI }),
      { methods: [CLIENT_AUTH.privateKeyJwt], method: CLIENT_AUTH.privateKeyJwt, supports: true }],
    ['none-only',
      baseDoc({ token_endpoint_auth_method: CLIENT_AUTH.none }),
      { methods: [CLIENT_AUTH.none], method: CLIENT_AUTH.none, supports: false }],
    ['absent singular and plural',
      without(baseDoc(), 'token_endpoint_auth_method'),
      { methods: [CLIENT_AUTH.none], method: CLIENT_AUTH.none, supports: false }],
    ['plural none overrides singular private_key_jwt',
      baseDoc({ token_endpoint_auth_method: CLIENT_AUTH.privateKeyJwt, [AUTH_METHODS]: [CLIENT_AUTH.none], jwks_uri: JWKS_URI }),
      { methods: [CLIENT_AUTH.none], method: CLIENT_AUTH.none, supports: false }],
    ['non-array plural falls back to singular',
      baseDoc({ token_endpoint_auth_method: CLIENT_AUTH.privateKeyJwt, [AUTH_METHODS]: CLIENT_AUTH.privateKeyJwt, jwks_uri: JWKS_URI }),
      { methods: [CLIENT_AUTH.privateKeyJwt], method: CLIENT_AUTH.privateKeyJwt, supports: true }],
  ]
  for (const [label, doc, expected] of authMethodRows) {
    caseRow('8 (auth methods)', label + ': authMethodsOf, authMethodOf and supportsPrivateKeyJwt', ({ authMethodsOf, authMethodOf, supportsPrivateKeyJwt }) => {
      assert.deepEqual(authMethodsOf(doc), expected.methods)
      assert.equal(authMethodOf(doc), expected.method)
      assert.equal(supportsPrivateKeyJwt(doc), expected.supports)
    })
  }
  caseRow(9, 'a ChatGPT-shaped document with a valid jwks_uri is allowed by documentProblem', ({ documentProblem }) => {
    const doc = baseDoc({ token_endpoint_auth_method: CLIENT_AUTH.privateKeyJwt, [AUTH_METHODS]: [CLIENT_AUTH.none, CLIENT_AUTH.privateKeyJwt], jwks_uri: JWKS_URI })
    assert.equal(documentProblem(doc, CLIENT_ID), undefined)
  })
}

forEachVersion(registerPrivateKeyJwtDocumentCases)
