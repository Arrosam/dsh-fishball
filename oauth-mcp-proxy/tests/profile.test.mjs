// PROFILES.gmailSelf data and allowedTools(profile, grantedScopes): equivalence partitions of scope
// strings, the full decision table of the three profile scopes, and boundary/exact-match variants.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ALL_TOOL_NAMES, FORBIDDEN_TOOLS, PACKAGE_URL, REFUSED_SCOPES, SCOPE, SCOPE_COMBOS, TOOLS_BY_SCOPE, UNKNOWN_TOOLS, comboLabel, expectedTools, sorted } from './helpers.mjs'

const { PROFILES, allowedTools } = await import(PACKAGE_URL)
const profile = PROFILES.gmailSelf

test('package exports PROFILES, allowedTools and KeychainStore', async () => {
  const api = await import(PACKAGE_URL)
  assert.equal(typeof api.allowedTools, 'function')
  assert.equal(typeof api.KeychainStore, 'function')
  assert.equal(typeof api.PROFILES, 'object')
})

test('the package also resolves by its bare name', async (t) => {
  let api
  try { api = await import('oauth-mcp-proxy') } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') return t.skip('bare name not linked into node_modules')
    throw error
  }
  assert.equal(api.PROFILES.gmailSelf.id, 'gmail-self')
})

test('gmailSelf: identity, upstream and OAuth endpoints', () => {
  assert.equal(profile.id, 'gmail-self')
  assert.equal(profile.upstream, 'https://gmailmcp.googleapis.com/mcp/v1self')
  assert.equal(profile.authEndpoint, 'https://accounts.google.com/o/oauth2/v2/auth')
  assert.equal(profile.tokenEndpoint, 'https://oauth2.googleapis.com/token')
  assert.equal(profile.revokeEndpoint, 'https://oauth2.googleapis.com/revoke')
})

test('gmailSelf: scopes are exactly readonly, drafts.create and messages.modify', () => {
  assert.deepEqual({ ...profile.scopes }, { ...SCOPE })
})

test('gmailSelf: tools map each scope URL to exactly its tool names', () => {
  assert.deepEqual(sorted(Object.keys(profile.tools)), sorted(Object.values(SCOPE)))
  for (const [scope, names] of Object.entries(TOOLS_BY_SCOPE)) assert.deepEqual(sorted(profile.tools[scope]), sorted(names), scope)
})

test('gmailSelf: no never-allowed or unknown tool name is listed under any scope', () => {
  const listed = new Set(Object.values(profile.tools).flat())
  for (const name of [...FORBIDDEN_TOOLS, ...UNKNOWN_TOOLS]) assert.ok(!listed.has(name), name)
})

test('gmailSelf: anonymousMethods are exactly initialize, notifications/initialized, ping, tools/list (frozen)', () => {
  assert.deepEqual(sorted(profile.anonymousMethods), sorted(['initialize', 'notifications/initialized', 'ping', 'tools/list']))
  assert.ok(!profile.anonymousMethods.includes('tools/call'))
  assert.ok(Object.isFrozen(profile.anonymousMethods))
})

test('gmailSelf: the profile object is frozen and cannot be widened', () => {
  assert.ok(Object.isFrozen(profile))
  assert.throws(() => { 'use strict'; profile.upstream = 'https://evil.example/mcp' })
  assert.equal(profile.upstream, 'https://gmailmcp.googleapis.com/mcp/v1self')
})

test('allowedTools: decision table over every combination of the three scopes', async (t) => {
  for (const combo of [[], ...SCOPE_COMBOS]) {
    await t.test(comboLabel(combo), () => {
      const result = allowedTools(profile, combo)
      assert.ok(result instanceof Set)
      assert.deepEqual(sorted(result), sorted(expectedTools(combo)))
      for (const name of [...FORBIDDEN_TOOLS, ...UNKNOWN_TOOLS]) assert.ok(!result.has(name), name)
    })
  }
})

test('allowedTools: empty list gives an empty set', () => {
  assert.equal(allowedTools(profile, []).size, 0)
})

test('allowedTools: order of granted scopes does not matter', () => {
  const all = Object.values(SCOPE)
  assert.deepEqual(sorted(allowedTools(profile, [...all].reverse())), sorted(allowedTools(profile, all)))
})

test('allowedTools: duplicates are harmless', () => {
  const result = allowedTools(profile, [SCOPE.drafts, SCOPE.drafts, SCOPE.readonly, SCOPE.drafts])
  assert.deepEqual(sorted(result), sorted(expectedTools([SCOPE.readonly, SCOPE.drafts])))
})

test('allowedTools: unknown and near-miss scopes add nothing (exact string match)', async (t) => {
  const unknown = [...REFUSED_SCOPES, '', ' ', SCOPE.readonly + ' ', ' ' + SCOPE.readonly, SCOPE.readonly.toUpperCase(),
    SCOPE.readonly + ' ' + SCOPE.drafts, 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']
  for (const scope of unknown) {
    await t.test(JSON.stringify(scope), () => {
      assert.equal(allowedTools(profile, [scope]).size, 0)
      assert.deepEqual(sorted(allowedTools(profile, [scope, SCOPE.organize])), sorted(expectedTools([SCOPE.organize])))
    })
  }
})

test('allowedTools: the result is a fresh set; mutating it does not widen later results', () => {
  const first = allowedTools(profile, [SCOPE.readonly])
  first.add('send_message')
  assert.ok(!allowedTools(profile, [SCOPE.readonly]).has('send_message'))
  assert.ok(ALL_TOOL_NAMES.includes('send_message'))
})
