// System tests of the CLI surface other than login/serve: usage errors, the common URL policy,
// status and logout, all against a throwaway keychain, a scratch HOME and local mock endpoints.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { EXIT, FORBIDDEN_TOOLS, KEYCHAIN_SKIP, LEAKABLE, SCOPE, SCOPE_COMBOS, SECRET, closedPortUrl, comboLabel, deleteItem, expectedTools, cliFixture, readRawItem, seedItem, seedRaw, storedItem } from './helpers.mjs'

const URL_OPTIONS = ['--upstream', '--auth-endpoint', '--token-endpoint', '--revoke-endpoint']
const ACCEPTED_URLS = ['https://example.test/mcp', 'https://gmailmcp.googleapis.com/mcp/v1self', 'http://127.0.0.1:9/x', 'http://localhost:9/x', 'http://[::1]:9/x']
const REFUSED_URLS = ['http://example.test/mcp', 'http://127.0.0.2:9/x', 'http://localhost.example.test/x', 'http://10.0.0.1/x', 'http://0.0.0.0:9/x',
  'ftp://127.0.0.1/x', 'file:///tmp/x', 'not a url', '']
const word = (name) => new RegExp('(?<![A-Za-z0-9_])' + name + '(?![A-Za-z0-9_])')
const assertClean = (exit, where) => {
  for (const secret of LEAKABLE) {
    assert.ok(!exit.stdout.includes(secret), where + ' stdout leaks a secret')
    assert.ok(!exit.stderr.includes(secret), where + ' stderr leaks a secret')
  }
}

describe('oauth-mcp-proxy CLI: usage, status, logout', { skip: KEYCHAIN_SKIP, timeout: 180000 }, () => {
  let fx
  before(async () => { fx = await cliFixture() })
  after(async () => { await fx?.dispose() })

  test('unknown command → exit 2 with usage on stderr', async () => {
    const exit = await fx.run(['frobnicate', ...fx.args(fx.service())])
    assert.equal(exit.code, EXIT.usage)
    assert.ok(exit.stderr.trim().length > 0)
  })

  test('unknown option → exit 2 with usage on stderr, for every command', async (t) => {
    for (const command of ['status', 'logout', 'serve', 'login']) {
      await t.test(command, async () => {
        const exit = await fx.run([command, '--definitely-not-an-option', ...fx.args(fx.service())])
        assert.equal(exit.code, EXIT.usage)
        assert.ok(exit.stderr.trim().length > 0)
        assert.equal(fx.oauth.token.length + fx.upstream.calls.length, 0)
      })
    }
  })

  test('--profile: gmail-self accepted; unknown profile → exit 2', async (t) => {
    await t.test('gmail-self', async () => assert.equal((await fx.run(['status', '--profile', 'gmail-self', ...fx.args(fx.service())])).code, EXIT.ok))
    for (const profile of ['gmail', 'GMAIL-SELF', 'unknown', '']) {
      await t.test(JSON.stringify(profile), async () => assert.equal((await fx.run(['status', '--profile', profile, ...fx.args(fx.service())])).code, EXIT.usage))
    }
  })

  test('endpoint/upstream URL policy: https anywhere, http only on 127.0.0.1, ::1 and localhost', async (t) => {
    for (const option of URL_OPTIONS) {
      for (const url of ACCEPTED_URLS) {
        await t.test(option + ' ' + url + ' accepted', async () => assert.equal((await fx.run(['status', ...fx.args(fx.service(), { [option]: url })])).code, EXIT.ok))
      }
      for (const url of REFUSED_URLS) {
        await t.test(option + ' ' + JSON.stringify(url) + ' refused', async () => assert.equal((await fx.run(['status', ...fx.args(fx.service(), { [option]: url })])).code, EXIT.usage))
      }
    }
  })

  test('status, not signed in → exit 0, no scopes or tools', async () => {
    const exit = await fx.run(['status', ...fx.args(fx.service('status-none'))])
    assert.equal(exit.code, EXIT.ok)
    assert.ok(!exit.stdout.includes(SCOPE.readonly))
    assert.ok(!word('search_threads').test(exit.stdout))
  })

  test('status, signed in: prints the stored scopes and exactly the allowed tools (every scope combination)', async (t) => {
    for (const combo of SCOPE_COMBOS) {
      await t.test(comboLabel(combo), async () => {
        const service = fx.service('status')
        await seedItem(fx.keychain.file, service, storedItem(combo))
        const exit = await fx.run(['status', ...fx.args(service)])
        assert.equal(exit.code, EXIT.ok, exit.stderr)
        const allowed = expectedTools(combo)
        for (const scope of Object.values(SCOPE)) assert.equal(exit.stdout.includes(scope), combo.includes(scope), scope)
        for (const name of Object.values(SCOPE).flatMap((s) => [...expectedTools([s])])) assert.equal(word(name).test(exit.stdout), allowed.has(name), name)
        for (const name of FORBIDDEN_TOOLS) assert.ok(!word(name).test(exit.stdout), name)
        assertClean(exit, 'status')
        await deleteItem(fx.keychain.file, service)
      })
    }
  })

  test('status reads only the item attributes, never the secret (unparseable data still reports the scopes)', async () => {
    const service = fx.service('status-attrs')
    await seedRaw(fx.keychain.file, service, 'not-json ' + SECRET.refreshToken, [SCOPE.readonly, SCOPE.organize])
    const exit = await fx.run(['status', ...fx.args(service)])
    assert.equal(exit.code, EXIT.ok, exit.stderr)
    assert.ok(exit.stdout.includes(SCOPE.organize))
    assert.ok(word('label_thread').test(exit.stdout))
    assertClean(exit, 'status')
    await deleteItem(fx.keychain.file, service)
  })

  test('status with the default --service uses the oauth-mcp-proxy item of the given keychain', async () => {
    await seedItem(fx.keychain.file, 'oauth-mcp-proxy', storedItem([SCOPE.drafts]))
    const exit = await fx.run(['status', ...fx.args(null)])
    assert.equal(exit.code, EXIT.ok, exit.stderr)
    assert.ok(word('create_draft').test(exit.stdout))
    await deleteItem(fx.keychain.file, 'oauth-mcp-proxy')
  })

  test('logout, not signed in → exit 0, no revoke, nothing changed', async () => {
    fx.oauth.reset()
    const exit = await fx.run(['logout', ...fx.args(fx.service('logout-none'))])
    assert.equal(exit.code, EXIT.ok, exit.stderr)
    assert.equal(fx.oauth.revoke.length, 0)
    assert.ok((exit.stdout + exit.stderr).trim().length > 0, 'says there is nothing to remove')
  })

  test('logout, signed in → revokes the refresh token (form encoded) and deletes the item; second logout is a no-op', async () => {
    const service = fx.service('logout')
    await seedItem(fx.keychain.file, service, storedItem([SCOPE.readonly]))
    fx.oauth.reset()
    const exit = await fx.run(['logout', ...fx.args(service)])
    assert.equal(exit.code, EXIT.ok, exit.stderr)
    assert.equal(fx.oauth.revoke.length, 1)
    assert.equal(fx.oauth.revoke[0].method, 'POST')
    assert.match(fx.oauth.revoke[0].headers['content-type'] ?? '', /application\/x-www-form-urlencoded/)
    assert.equal(fx.oauth.revoke[0].form.token, SECRET.refreshToken)
    assert.equal(await readRawItem(fx.keychain.file, service), null)
    assertClean(exit, 'logout')
    fx.oauth.reset()
    const again = await fx.run(['logout', ...fx.args(service)])
    assert.equal(again.code, EXIT.ok)
    assert.equal(fx.oauth.revoke.length, 0)
  })

  test('logout: revoke is best effort (error status or unreachable endpoint) and the item is still deleted', async (t) => {
    for (const variant of ['http 500', 'http 400', 'unreachable']) {
      await t.test(variant, async () => {
        const service = fx.service('logout-be')
        await seedItem(fx.keychain.file, service, storedItem([SCOPE.readonly]))
        fx.oauth.reset(null, { revokeStatus: variant === 'http 400' ? 400 : 500 })
        const overrides = variant === 'unreachable' ? { '--revoke-endpoint': await closedPortUrl('/revoke') } : {}
        const exit = await fx.run(['logout', ...fx.args(service, overrides)])
        assert.equal(exit.code, EXIT.ok, exit.stderr)
        assert.equal(await readRawItem(fx.keychain.file, service), null)
        assertClean(exit, 'logout')
      })
    }
  })

  test('no secret was written to any file under the run temp dir/HOME', async () => {
    assert.deepEqual(await fx.leaks(), [])
  })
})
