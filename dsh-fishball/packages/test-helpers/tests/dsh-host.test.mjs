/**
 * fishball-test-helpers ./dsh-host: an in-process host with DSH's real credential store. EP over a
 * reference: unset (not configured), set (configured, stored in the host's own file, value never
 * described), unset again. The extra plugin option loads a caller-chosen DSH plugin.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { canonicalTmp, cleanups, openHost, tempRoot } from '../dsh-host.mjs'

const T = Object.freeze({ ref: 'FBTEST_HOST_TOKEN', value: 'fbtest-host-secret-value', prefix: 'fbtest-host-case-' })

async function host(t, options) {
  const scope = cleanups(t)
  const root = tempRoot(scope, T.prefix)
  const h = await openHost(root, options)
  scope.defer(() => h.close())
  return { h, root }
}

test('HLP-HOST-EP-01 credentials: describe → unconfigured; set → configured from the host\'s own file, value not described; unset → unconfigured', async (t) => {
  const { h, root } = await host(t)
  assert.equal(path.dirname(h.credentialsFile), root)
  assert.equal((await h.ctx.credentials.describe(T.ref)).configured, false)
  await h.ctx.credentials.set(T.ref, T.value)
  const described = await h.ctx.credentials.describe(T.ref)
  assert.equal(described.configured, true)
  assert.equal(described.writable, true)
  assert.ok(!JSON.stringify(described).includes(T.value), 'describe never carries the value')
  assert.equal((await h.ctx.credentials.resolve(T.ref)).value, T.value)
  assert.ok(fs.readFileSync(h.credentialsFile, 'utf8').includes(T.ref), 'the reference is stored in the host\'s file')
  await h.ctx.credentials.unset(T.ref)
  assert.equal((await h.ctx.credentials.describe(T.ref)).configured, false)
})

// Since DSH 0.3.0 dsh-system-prompt injects sessionProjections (dsh-session-projection), which injects
// sessionData (dsh-session-data): the caller names all three, in that order, so each plugin's
// dependency is already provided when the helper awaits it.
const ORDERED = Object.freeze([
  { name: 'dsh-session-data', export: 'SessionDataService', service: 'sessionData' },
  { name: 'dsh-session-projection', export: 'SessionProjectionRegistry', service: 'sessionProjections' },
  { name: 'dsh-system-prompt', export: 'SystemPrompt', service: 'systemPrompt' },
])
test('HLP-HOST-EP-02 the authorization service is provided, and caller-chosen DSH plugins load after it, in order', async (t) => {
  const { h } = await host(t, { plugins: ORDERED.map(({ name, export: part }) => ({ name, export: part })) })
  assert.ok(h.ctx.get('authorization'), 'dsh-authorization')
  for (const p of ORDERED) assert.ok(h.ctx.get(p.service), p.name)
  assert.equal(typeof h.credentialKey, 'function')
})

test('HLP-HOST-EP-03 tempRoot is a fresh folder under the canonical temp folder, removed by its cleanup', async (t) => {
  let seen
  await t.test('inner', (inner) => { seen = tempRoot(cleanups(inner), T.prefix); assert.equal(path.dirname(seen), canonicalTmp()) })
  assert.equal(fs.existsSync(seen), false)
})
