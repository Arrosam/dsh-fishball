// System tests of 'login --no-browser': the printed authorization URL, PKCE S256 against the verifier
// the mock token endpoint receives, the callback state machine, the scope policy and what is stored.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { ACCOUNT, AUTH_PROMPT, EXIT, FORBIDDEN_TOOLS, KEYCHAIN_SKIP, LEAKABLE, LOGIN_ACCESS_TOKEN, REFUSED_SCOPES, SCOPE, SECRET, cliFixture, comboLabel, expectedTools,
  httpGet, installedClient, loginGrant, readComment, readItem, runLogin, s256, spawnCli, waitForAuthUrl, withParams, writeFile } from './helpers.mjs'

const FLAG_TABLE = [
  { flags: [], requested: [SCOPE.readonly] },
  { flags: ['--drafts'], requested: [SCOPE.readonly, SCOPE.drafts] },
  { flags: ['--organize'], requested: [SCOPE.readonly, SCOPE.organize] },
  { flags: ['--drafts', '--organize'], requested: [SCOPE.readonly, SCOPE.drafts, SCOPE.organize] },
]
const word = (name) => new RegExp('(?<![A-Za-z0-9_])' + name + '(?![A-Za-z0-9_])')
const scopeSet = (text) => new Set(text.split(' ').filter(Boolean))
const assertClean = (exit, extra = []) => {
  for (const secret of [...LEAKABLE, ...extra]) {
    assert.ok(!exit.stdout.includes(secret), 'stdout leaks a secret')
    assert.ok(!exit.stderr.includes(secret), 'stderr leaks a secret')
  }
}

describe('oauth-mcp-proxy login', { skip: KEYCHAIN_SKIP, timeout: 180000 }, () => {
  let fx, clientFile
  before(async () => {
    fx = await cliFixture()
    clientFile = await writeFile(fx.scratch.dir, 'client_secret_desktop.json', installedClient())
  })
  after(async () => { await fx?.dispose() })
  const login = (options = {}) => runLogin(fx, { clientFile, ...options })
  const leaks = () => fx.leaks([clientFile])

  test('happy path: URL contract, PKCE S256, token request form, stored item, success page and output', async () => {
    const result = await login({ flags: ['--drafts'] })
    const { authUrl, redirect, page, exit, item } = result
    assert.equal(exit.code, EXIT.ok, exit.stderr)

    // Printed URL: the prompt line, then the URL on its own line, pointing at the configured auth endpoint.
    const lines = exit.stdout.split('\n')
    const at = lines.findIndex((l) => l.includes(AUTH_PROMPT))
    assert.ok(at >= 0)
    assert.equal(lines.slice(at + 1).find((l) => l.trim()).trim(), authUrl.href)
    assert.equal(authUrl.origin + authUrl.pathname, fx.oauth.authEndpoint)
    const q = authUrl.searchParams
    assert.equal(q.get('client_id'), SECRET.clientId)
    assert.equal(q.get('response_type'), 'code')
    assert.equal(q.get('code_challenge_method'), 'S256')
    assert.equal(q.get('access_type'), 'offline')
    assert.equal(q.get('prompt'), 'consent')
    assert.deepEqual(scopeSet(q.get('scope')), new Set([SCOPE.readonly, SCOPE.drafts]))
    assert.ok((q.get('state') ?? '').length >= 32, 'state is at least 32 characters')
    assert.match(q.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/)

    // redirect_uri: http://127.0.0.1:<port>/callback with an OS-assigned port.
    assert.equal(redirect.protocol, 'http:')
    assert.equal(redirect.hostname, '127.0.0.1')
    assert.equal(redirect.pathname, '/callback')
    assert.ok(Number(redirect.port) > 0)

    // Token request.
    assert.equal(fx.oauth.token.length, 1)
    const token = fx.oauth.token[0]
    assert.equal(token.method, 'POST')
    assert.match(token.headers['content-type'] ?? '', /application\/x-www-form-urlencoded/)
    assert.equal(token.form.grant_type, 'authorization_code')
    assert.equal(token.form.code, SECRET.code)
    assert.equal(token.form.redirect_uri, q.get('redirect_uri'))
    assert.equal(token.form.client_id, SECRET.clientId)
    assert.equal(token.form.client_secret, SECRET.clientSecret)
    assert.ok(token.form.code_verifier, 'code_verifier sent')
    assert.equal(s256(token.form.code_verifier), q.get('code_challenge'), 'code_challenge = base64url(SHA-256(verifier))')

    // Stored item (the login access token is not stored) and its scope comment.
    assert.deepEqual(item, { version: 1, clientId: SECRET.clientId, clientSecret: SECRET.clientSecret, refreshToken: SECRET.refreshToken, scopes: item.scopes })
    assert.deepEqual(new Set(item.scopes), new Set([SCOPE.readonly, SCOPE.drafts]))
    assert.ok(!JSON.stringify(item).includes(LOGIN_ACCESS_TOKEN))
    assert.deepEqual(scopeSet(await readComment(fx.keychain.file, result.service)), new Set(item.scopes))

    // Browser success page; stdout shows the granted scopes and allowed tools, never a secret.
    assert.equal(page.status, 200)
    assert.ok(page.body.length > 0)
    for (const scope of [SCOPE.readonly, SCOPE.drafts]) assert.ok(exit.stdout.includes(scope), scope)
    for (const name of expectedTools([SCOPE.readonly, SCOPE.drafts])) assert.ok(word(name).test(exit.stdout), name)
    for (const name of [...expectedTools([SCOPE.organize]), ...FORBIDDEN_TOOLS]) assert.ok(!word(name).test(exit.stdout), name)
    assertClean(exit, [token.form.code_verifier, LOGIN_ACCESS_TOKEN])
    assert.ok(!page.body.includes(SECRET.code) && !page.body.includes(SECRET.refreshToken))
    assert.deepEqual(await leaks(), [])
  })

  test('decision table: --drafts × --organize → requested scopes; granted = requested is stored', async (t) => {
    for (const row of FLAG_TABLE) {
      await t.test(row.flags.join(' ') || '(no flags)', async () => {
        const { authUrl, exit, item } = await login({ flags: row.flags })
        assert.equal(exit.code, EXIT.ok, exit.stderr)
        assert.deepEqual(scopeSet(authUrl.searchParams.get('scope')), new Set(row.requested))
        assert.deepEqual(new Set(item.scopes), new Set(row.requested))
      })
    }
  })

  test('each login uses a fresh state and a fresh verifier', async () => {
    const first = await login()
    const verifier1 = fx.oauth.token[0].form.code_verifier
    const second = await login()
    const verifier2 = fx.oauth.token[0].form.code_verifier
    assert.notEqual(first.authUrl.searchParams.get('state'), second.authUrl.searchParams.get('state'))
    assert.notEqual(verifier1, verifier2)
  })

  test('granted subset of the requested scopes is accepted and only the granted scopes are stored', async () => {
    const { exit, item } = await login({ flags: ['--drafts', '--organize'], token: loginGrant({ scope: SCOPE.readonly + ' ' + SCOPE.organize }) })
    assert.equal(exit.code, EXIT.ok, exit.stderr)
    assert.deepEqual(new Set(item.scopes), new Set([SCOPE.readonly, SCOPE.organize]))
    assert.ok(!word('create_draft').test(exit.stdout))
  })

  test('token response without a scope field → the requested scopes are assumed', async () => {
    const { exit, item } = await login({ flags: ['--organize'], token: loginGrant({ scope: null }) })
    assert.equal(exit.code, EXIT.ok, exit.stderr)
    assert.deepEqual(new Set(item.scopes), new Set([SCOPE.readonly, SCOPE.organize]))
  })

  test('scope policy: any scope outside the profile is refused, the refresh token revoked, nothing stored', async (t) => {
    for (const extra of REFUSED_SCOPES) {
      await t.test(extra, async () => {
        const { exit, item } = await login({ flags: ['--drafts'], token: loginGrant({ scope: SCOPE.readonly + ' ' + extra }) })
        assert.equal(exit.code, EXIT.failure)
        assert.equal(item, null)
        assert.ok((exit.stdout + exit.stderr).includes(extra), 'message names the refused scope')
        assert.equal(fx.oauth.revoke.length, 1)
        assert.match(fx.oauth.revoke[0].headers['content-type'] ?? '', /application\/x-www-form-urlencoded/)
        assert.equal(fx.oauth.revoke[0].form.token, SECRET.refreshToken)
        assertClean(exit)
      })
    }
  })

  test('scope policy: only refused scopes granted (no profile scope) → refused', async () => {
    const { exit, item } = await login({ token: loginGrant({ scope: REFUSED_SCOPES[0] }) })
    assert.equal(exit.code, EXIT.failure)
    assert.equal(item, null)
    assert.equal(fx.oauth.revoke.length, 1)
  })

  test('scope policy: empty granted scope string → refused (must be non-empty), nothing stored', async () => {
    const { exit, item } = await login({ token: loginGrant({ scope: '' }) })
    assert.equal(exit.code, EXIT.failure)
    assert.equal(item, null)
  })

  test('scope refusal: revoke failure is best effort (still exit 1, nothing stored)', async () => {
    let authUrl
    const service = fx.service('login-revoke-500')
    fx.oauth.reset((record) => loginGrant({ scope: SCOPE.readonly + ' ' + REFUSED_SCOPES[0] })(record, authUrl), { revokeStatus: 500 })
    const run = spawnCli(['login', '--client-file', clientFile, '--no-browser', '--no-read-prompt', ...fx.args(service)], fx.cli)
    run.child.stdin.end()
    authUrl = await waitForAuthUrl(run)
    await httpGet(withParams(authUrl.searchParams.get('redirect_uri'), { code: SECRET.code, state: authUrl.searchParams.get('state') }))
    const exit = await run.exited
    assert.equal(exit.code, EXIT.failure)
    assert.equal(fx.oauth.revoke.length, 1)
    assert.equal(await readItem(fx.keychain.file, service), null)
  })

  test('token response without refresh_token → exit 1, nothing stored', async () => {
    const { exit, item } = await login({ token: loginGrant({ refresh_token: null }) })
    assert.equal(exit.code, EXIT.failure)
    assert.equal(item, null)
    assertClean(exit)
  })

  test('token endpoint error → exit 1, nothing stored', async () => {
    const { exit, item } = await login({ token: () => ({ status: 400, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'invalid_grant' }) }) })
    assert.equal(exit.code, EXIT.failure)
    assert.equal(item, null)
  })

  test('callback state machine: error / wrong state / missing state / missing code → error page, exit 1, no token request, nothing stored', async (t) => {
    const cases = {
      'error=access_denied': (authUrl) => ({ error: 'access_denied', state: authUrl.searchParams.get('state') }),
      'error with a code': (authUrl) => ({ error: 'access_denied', code: SECRET.code, state: authUrl.searchParams.get('state') }),
      'state mismatch': (authUrl) => ({ code: SECRET.code, state: authUrl.searchParams.get('state').slice(0, -1) + 'X' }),
      'state with extra char': (authUrl) => ({ code: SECRET.code, state: authUrl.searchParams.get('state') + 'a' }),
      'state missing': () => ({ code: SECRET.code }),
      'state empty': () => ({ code: SECRET.code, state: '' }),
      'code missing': (authUrl) => ({ state: authUrl.searchParams.get('state') }),
      'code empty': (authUrl) => ({ code: '', state: authUrl.searchParams.get('state') }),
    }
    for (const [name, params] of Object.entries(cases)) {
      await t.test(name, async () => {
        const { exit, item, page } = await login({ callback: (redirect, authUrl) => httpGet(withParams(redirect, params(authUrl))) })
        assert.equal(exit.code, EXIT.failure)
        assert.equal(item, null)
        assert.equal(fx.oauth.token.length, 0, 'no token request')
        assert.ok(page.body.length > 0, 'browser gets an error page')
        assert.ok(!page.body.includes(SECRET.code))
      })
    }
  })

  test('other paths answer 404 and the listener keeps waiting for /callback', async () => {
    const { exit, item } = await login({
      callback: async (redirect, authUrl) => {
        for (const p of ['/', '/favicon.ico', '/callback/extra', '/CALLBACK']) {
          const res = await httpGet(withParams(new URL(p, redirect), { code: SECRET.code, state: authUrl.searchParams.get('state') }))
          assert.equal(res.status, 404, p)
        }
        assert.equal(fx.oauth.token.length, 0)
        return httpGet(withParams(redirect, { code: SECRET.code, state: authUrl.searchParams.get('state') }))
      },
    })
    assert.equal(exit.code, EXIT.ok, exit.stderr)
    assert.ok(item)
  })

  test('client file: a "web" client, missing fields or bad JSON → exit 1 mentioning "Desktop app", nothing stored, no listener URL', async (t) => {
    const installed = installedClient().installed
    const variants = {
      'web client': { web: installed },
      'installed without client_secret': { installed: { ...installed, client_secret: undefined } },
      'installed without client_id': { installed: { ...installed, client_id: undefined } },
      'installed is not an object': { installed: 'x' },
      'empty object': {},
      'JSON array': [installed],
      'not JSON': 'this is not json',
    }
    for (const [name, content] of Object.entries(variants)) {
      await t.test(name, async () => {
        const file = await writeFile(fx.scratch.dir, 'client-' + name.replace(/\W+/g, '-') + '.json', content)
        const service = fx.service('client')
        fx.oauth.reset()
        const exit = await fx.run(['login', '--client-file', file, '--no-browser', '--no-read-prompt', ...fx.args(service)])
        assert.equal(exit.code, EXIT.failure)
        if (name === 'web client') assert.match(exit.stdout + exit.stderr, /Desktop app/)
        assert.ok(!exit.stdout.includes(AUTH_PROMPT))
        assert.equal(fx.oauth.token.length, 0)
        assert.equal(await readItem(fx.keychain.file, service), null)
        assertClean(exit)
        await fs.rm(file)
      })
    }
  })

  test('client file that does not exist → exit 1', async () => {
    const exit = await fx.run(['login', '--client-file', path.join(fx.scratch.dir, 'missing.json'), '--no-browser', '--no-read-prompt', ...fx.args(fx.service())])
    assert.equal(exit.code, EXIT.failure)
  })

  test('login without --client-file → usage error (exit 2) or failure (exit 1), nothing stored', async () => {
    const service = fx.service()
    const exit = await fx.run(['login', '--no-browser', '--no-read-prompt', ...fx.args(service)])
    assert.ok([EXIT.failure, EXIT.usage].includes(exit.code), 'exit ' + exit.code)
    assert.equal(await readItem(fx.keychain.file, service), null)
  })

  test('login replaces a previous sign-in of the same service', async () => {
    const service = fx.service('relogin')
    await login({ service, flags: ['--drafts', '--organize'] })
    const { exit, item } = await login({ service })
    assert.equal(exit.code, EXIT.ok, exit.stderr)
    assert.deepEqual(item.scopes, [SCOPE.readonly])
  })

  test('login then status show the same scopes; account is gmail-self', async () => {
    const { service, exit } = await login({ flags: ['--organize'] })
    assert.equal(exit.code, EXIT.ok)
    assert.ok(await readItem(fx.keychain.file, service, ACCOUNT))
    const status = await fx.run(['status', ...fx.args(service)])
    assert.equal(status.code, EXIT.ok)
    for (const scope of [SCOPE.readonly, SCOPE.organize]) assert.ok(status.stdout.includes(scope), comboLabel([scope]))
    assert.ok(!status.stdout.includes(SCOPE.drafts))
  })

  test('nothing but the keychain holds a secret after all logins', async () => {
    assert.deepEqual(await leaks(), [])
  })
})
