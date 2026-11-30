// System tests of 'serve': a spawned CLI speaking newline-delimited JSON-RPC on stdio to a mock
// upstream MCP server and a mock token endpoint. Covers local error handling, the allowlist decision
// table (scope combinations × tool names), anonymous methods, the token state machine
// (none → cached → expired → refreshed; 401 → refresh → retry), SSE/JSON replies and secret hygiene.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { ALLOWABLE_TOOLS, ALL_TOOL_NAMES, EXIT, FORBIDDEN_TOOLS, JSONRPC, KEYCHAIN_SKIP, LEAKABLE, NEXT_CURSOR, PROTOCOL_VERSION, REFUSED_SCOPES, SCOPE, SCOPE_COMBOS, SECRET, SESSION_ID,
  StdioClient, UNKNOWN_TOOLS, accessToken, callTool, cliFixture, comboLabel, defaultMcp, expectedTools, initializeRequest, isResponse, jsonReply, mcpOutcome, nextId, notification,
  quiet, refreshGrant, rpc, seedItem, sorted, sseReply, storedItem, tokenError, until, upstreamWith } from './helpers.mjs'

const ALL_SCOPES = Object.values(SCOPE)
const bearer = (n) => 'Bearer ' + accessToken(n)
const listedNames = (response) => response.result.tools.map((tool) => tool.name)
const unauthorized = () => ({ status: 401, headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer error="invalid_token"' }, body: JSON.stringify({ error: 'unauthorized' }) })
const UPSTREAM_BODY_MARKER = 'upstream-private-body-marker-91c2'

describe('oauth-mcp-proxy serve', { skip: KEYCHAIN_SKIP, timeout: 240000 }, () => {
  let fx
  const clients = []
  before(async () => { fx = await cliFixture() })
  after(async () => {
    for (const client of clients) if (!client.run.exit) client.run.child.kill('SIGKILL')
    await fx?.dispose()
  })

  // Seeds a signed-in item, resets both mocks and starts 'serve'.
  async function serve({ scopes = ALL_SCOPES, item = storedItem(scopes), token, upstream = defaultMcp, seed = true } = {}) {
    const service = fx.service('serve')
    if (seed) await seedItem(fx.keychain.file, service, item)
    fx.oauth.reset(token ?? refreshGrant({ scope: scopes.join(' ') }))
    fx.upstream.reset(upstream)
    const client = new StdioClient(fx.args(service), fx.cli)
    clients.push(client)
    return client
  }
  async function finish(client) {
    const exit = await client.close()
    assert.equal(exit.code, EXIT.ok, 'serve exits 0 when stdin ends; stderr: ' + exit.stderr)
    assert.deepEqual(client.junk, [], 'stdout carries only JSON-RPC messages')
    for (const secret of LEAKABLE) {
      assert.ok(!exit.stdout.includes(secret), 'stdout leaks a secret')
      assert.ok(!exit.stderr.includes(secret), 'stderr leaks a secret')
    }
    return exit
  }
  const assertError = (response, code, id = response.id) => {
    assert.ok(response.error, 'error response expected: ' + JSON.stringify(response))
    assert.equal(response.error.code, code)
    assert.equal(response.id, id)
    assert.equal(response.jsonrpc, '2.0')
  }
  const assertNotAllowed = (response) => {
    assertError(response, JSONRPC.invalidParams)
    assert.match(response.error.message, /not allowed/)
  }

  test('not signed in → message on stderr, exit 1, nothing upstream, no token request', async () => {
    const client = await serve({ seed: false })
    const exit = await client.run.exited
    assert.equal(exit.code, EXIT.failure)
    assert.ok(exit.stderr.trim().length > 0)
    assert.equal(exit.stdout.trim(), '')
    assert.equal(fx.upstream.calls.length + fx.oauth.token.length, 0)
  })

  test('stdin ends right away → exit 0, nothing upstream', async () => {
    const client = await serve()
    await finish(client)
    assert.equal(fx.upstream.calls.length + fx.oauth.token.length, 0)
  })

  test('local errors: parse error, batch, invalid ids, unknown methods, client responses — nothing upstream, no token', async () => {
    const client = await serve()
    const nullId = (m) => isResponse(m) && m.id === null
    for (const line of ['{not json', 'null "x"', '{"jsonrpc":"2.0","id":1,"method":"ping"']) {
      assertError(await client.exchange(line, nullId, 'parse error'), JSONRPC.parse, null)
    }
    assertError(await client.exchange(JSON.stringify([rpc('ping'), rpc('tools/list')]), nullId, 'batch error'), JSONRPC.invalidRequest, null)
    assertError(await client.exchange('[]', nullId, 'empty batch error'), JSONRPC.invalidRequest, null)
    for (const id of [null, { a: 1 }, [1], true, false]) {
      assertError(await client.exchange(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'search_threads' } }), nullId, 'invalid id ' + JSON.stringify(id)), JSONRPC.invalidRequest, null)
    }
    for (const method of ['server/discover', 'resources/list', 'resources/read', 'prompts/list', 'completion/complete', 'logging/setLevel', 'sampling/createMessage', 'tools/List', 'Ping', '']) {
      assertError(await client.request(rpc(method, {})), JSONRPC.methodNotFound)
    }
    // Ids of both legal types round-trip unchanged.
    assertError(await client.request(rpc('server/discover', {}, 'string-id-1')), JSONRPC.methodNotFound, 'string-id-1')
    assertError(await client.request(rpc('server/discover', {}, 0)), JSONRPC.methodNotFound, 0)
    // Client responses (no method) are dropped silently.
    const before = client.messages.length
    client.send({ jsonrpc: '2.0', id: 'srv-1', result: {} })
    client.send({ jsonrpc: '2.0', id: 'srv-2', error: { code: -1, message: 'x' } })
    await quiet()
    assert.equal(client.messages.length, before)
    assert.equal(fx.upstream.calls.length, 0, 'nothing upstream')
    assert.equal(fx.oauth.token.length, 0, 'no token request')
    await finish(client)
  })

  test('initialize: anonymous, capabilities replaced by { tools }, session id and protocol version carried afterwards', async () => {
    const client = await serve()
    const init = initializeRequest()
    const response = await client.request(init)
    assert.equal(response.result.protocolVersion, PROTOCOL_VERSION)
    assert.deepEqual(response.result.capabilities, { tools: { listChanged: true } })
    assert.deepEqual(response.result.serverInfo, mcpOutcome(init).result.serverInfo)
    const [first] = fx.upstream.callsFor(init.id)
    assert.equal(first.method, 'POST')
    assert.equal(first.headers.authorization, undefined, 'initialize is sent without Authorization')
    assert.match(first.headers['content-type'], /^application\/json/)
    assert.match(first.headers.accept, /application\/json/)
    assert.match(first.headers.accept, /text\/event-stream/)
    assert.equal(first.headers['mcp-session-id'], undefined)
    assert.deepEqual(first.message, init)

    client.send(notification('notifications/initialized'))
    const sent = await until(() => fx.upstream.calls.find((c) => c.message?.method === 'notifications/initialized'), 'initialized notification upstream')
    assert.equal(sent.headers.authorization, undefined)
    assert.equal(sent.headers['mcp-protocol-version'], PROTOCOL_VERSION)
    assert.equal(sent.headers['mcp-session-id'], SESSION_ID)

    const ping = rpc('ping')
    assert.deepEqual((await client.request(ping)).result, {})
    const [pingCall] = fx.upstream.callsFor(ping.id)
    assert.equal(pingCall.headers.authorization, undefined)
    assert.equal(pingCall.headers['mcp-protocol-version'], PROTOCOL_VERSION)
    assert.equal(pingCall.headers['mcp-session-id'], SESSION_ID)
    await quiet()
    assert.ok(!client.messages.some((m) => m.id === undefined && m.method === 'notifications/initialized'), 'no reply to a notification')
    assert.equal(fx.oauth.token.length, 0, 'no token for anonymous methods')
    await finish(client)
  })

  test('before initialize no MCP-Protocol-Version header is sent', async () => {
    const client = await serve()
    const list = rpc('tools/list')
    await client.request(list)
    assert.equal(fx.upstream.callsFor(list.id)[0].headers['mcp-protocol-version'], undefined)
    await finish(client)
  })

  test('initialize: upstream without capabilities.tools → capabilities { tools: {} }', async () => {
    const client = await serve({ upstream: upstreamWith({ initialize: (call) => jsonReply({ jsonrpc: '2.0', id: call.message.id, result: { protocolVersion: PROTOCOL_VERSION, capabilities: { resources: {} }, serverInfo: { name: 'm', version: '1' } } }) }) })
    assert.deepEqual((await client.request(initializeRequest())).result.capabilities, { tools: {} })
    await finish(client)
  })

  test('tools/list decision table: filtered by the stored scopes before any token, nextCursor kept, anonymous', async (t) => {
    for (const combo of SCOPE_COMBOS) {
      await t.test(comboLabel(combo), async () => {
        const client = await serve({ scopes: combo })
        const list = rpc('tools/list', {})
        const response = await client.request(list)
        assert.deepEqual(sorted(listedNames(response)), sorted(expectedTools(combo)))
        assert.equal(response.result.nextCursor, NEXT_CURSOR)
        for (const name of [...FORBIDDEN_TOOLS, ...UNKNOWN_TOOLS]) assert.ok(!listedNames(response).includes(name), name)
        assert.equal(fx.upstream.callsFor(list.id)[0].headers.authorization, undefined)
        assert.equal(fx.oauth.token.length, 0)
        await finish(client)
      })
    }
  })

  test('tools/list: an upstream result without a tools array gets tools: []', async () => {
    const client = await serve({ upstream: upstreamWith({ 'tools/list': (call) => jsonReply({ jsonrpc: '2.0', id: call.message.id, result: { nextCursor: NEXT_CURSOR } }) }) })
    const response = await client.request(rpc('tools/list'))
    assert.deepEqual(response.result.tools, [])
    assert.equal(response.result.nextCursor, NEXT_CURSOR)
    await finish(client)
  })

  test('tools/call decision table: every scope combination × every tool name', async (t) => {
    for (const combo of SCOPE_COMBOS) {
      await t.test(comboLabel(combo), async () => {
        const client = await serve({ scopes: combo })
        const allowed = expectedTools(combo)
        for (const name of ALL_TOOL_NAMES) {
          const call = callTool(name)
          const response = await client.request(call)
          if (allowed.has(name)) {
            assert.deepEqual(response.result, mcpOutcome(call).result, name)
            const [sent] = fx.upstream.callsFor(call.id)
            assert.deepEqual(sent.message, call, 'forwarded unchanged')
            assert.equal(sent.headers.authorization, bearer(1), 'tools/call carries the Bearer token')
          } else {
            assertNotAllowed(response)
          }
        }
        await quiet()
        for (const name of ALL_TOOL_NAMES.filter((n) => !allowed.has(n))) {
          assert.equal(fx.upstream.calls.filter((c) => c.message?.params?.name === name).length, 0, name + ' never reaches upstream')
        }
        assert.equal(fx.oauth.token.length, 1, 'one refresh, then the cached token')
        await finish(client)
      })
    }
  })

  test('tools/call: refused names need no token and never reach upstream', async () => {
    const client = await serve()
    for (const name of [...FORBIDDEN_TOOLS, ...UNKNOWN_TOOLS]) assertNotAllowed(await client.request(callTool(name)))
    await quiet()
    assert.equal(fx.upstream.calls.length, 0)
    assert.equal(fx.oauth.token.length, 0)
    await finish(client)
  })

  test('tools/call: params.name missing or not a string → -32602, nothing upstream', async () => {
    const client = await serve()
    for (const params of [undefined, {}, { name: null }, { name: 42 }, { name: ['search_threads'] }, { name: true }, { name: { name: 'search_threads' } }]) {
      assertNotAllowed(await client.request(rpc('tools/call', params)))
    }
    await quiet()
    assert.equal(fx.upstream.calls.length + fx.oauth.token.length, 0)
    await finish(client)
  })

  test('tools/call: params.name an object that cannot be turned into a string still gets -32602 and serve keeps working', async () => {
    const client = await serve()
    assertNotAllowed(await client.request(rpc('tools/call', { name: { toString: 'search_threads' } })))
    assert.ok((await client.request(rpc('ping'))).result, 'serve still answers afterwards')
    await finish(client)
  })

  test('token: refresh request form, then cached while expires_in > 60 s', async () => {
    const client = await serve({ token: refreshGrant({ scope: ALL_SCOPES.join(' '), expiresIn: 3600 }) })
    for (let i = 0; i < 3; i += 1) assert.ok((await client.request(callTool('search_threads'))).result)
    assert.equal(fx.oauth.token.length, 1)
    const refresh = fx.oauth.token[0]
    assert.equal(refresh.method, 'POST')
    assert.match(refresh.headers['content-type'] ?? '', /application\/x-www-form-urlencoded/)
    assert.deepEqual({ ...refresh.form }, { grant_type: 'refresh_token', client_id: SECRET.clientId, client_secret: SECRET.clientSecret, refresh_token: SECRET.refreshToken })
    assert.ok(fx.upstream.calls.every((c) => c.headers.authorization === bearer(1)))
    await finish(client)
  })

  test('token expiry boundary: expires_in 3600 and 120 are cached; 60 and 0 are refreshed on every call', async (t) => {
    for (const [expiresIn, refreshes] of [[3600, 1], [120, 1], [60, 3], [0, 3]]) {
      await t.test('expires_in ' + expiresIn, async () => {
        const client = await serve({ token: refreshGrant({ scope: ALL_SCOPES.join(' '), expiresIn }) })
        const calls = [callTool('get_thread'), callTool('get_message'), callTool('list_labels')]
        for (const call of calls) assert.ok((await client.request(call)).result)
        assert.equal(fx.oauth.token.length, refreshes)
        calls.forEach((call, i) => assert.equal(fx.upstream.callsFor(call.id)[0].headers.authorization, bearer(refreshes === 1 ? 1 : i + 1)))
        await finish(client)
      })
    }
  })

  test('refresh narrows the scopes: allowed set = stored ∩ latest token response', async () => {
    const client = await serve({ scopes: ALL_SCOPES, token: refreshGrant({ scope: SCOPE.readonly }) })
    assert.deepEqual(sorted(listedNames(await client.request(rpc('tools/list')))), sorted(expectedTools(ALL_SCOPES)), 'before any token: stored scopes')
    assert.ok((await client.request(callTool('search_threads'))).result)
    for (const name of ['create_draft', 'label_thread', 'update_message_labels']) assertNotAllowed(await client.request(callTool(name)))
    assert.deepEqual(sorted(listedNames(await client.request(rpc('tools/list')))), sorted(expectedTools([SCOPE.readonly])))
    await quiet()
    assert.equal(fx.upstream.calls.filter((c) => c.message?.method === 'tools/call').length, 1)
    await finish(client)
  })

  test('refresh cannot widen the stored scopes', async () => {
    const client = await serve({ scopes: [SCOPE.readonly], token: refreshGrant({ scope: ALL_SCOPES.join(' ') }) })
    assert.ok((await client.request(callTool('search_threads'))).result)
    for (const name of ['create_draft', 'label_message']) assertNotAllowed(await client.request(callTool(name)))
    assert.deepEqual(sorted(listedNames(await client.request(rpc('tools/list')))), sorted(expectedTools([SCOPE.readonly])))
    await finish(client)
  })

  test('refresh response without scope → the scopes of the Keychain record are assumed', async () => {
    const client = await serve({ scopes: [SCOPE.readonly, SCOPE.drafts], token: refreshGrant({ scope: null }) })
    assert.ok((await client.request(callTool('search_threads'))).result)
    assert.ok((await client.request(callTool('create_draft'))).result)
    assertNotAllowed(await client.request(callTool('label_thread')))
    await finish(client)
  })

  test('refresh error (invalid_grant, server error, bad JSON) → -32603 and nothing upstream', async (t) => {
    const variants = { invalid_grant: tokenError('invalid_grant'), 'http 500': tokenError('server_error', 500), 'not json': () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: '{oops' }),
      'no access_token': () => jsonReply({ token_type: 'Bearer', expires_in: 3600, scope: ALL_SCOPES.join(' ') }) }
    for (const [name, token] of Object.entries(variants)) {
      await t.test(name, async () => {
        const client = await serve({ token })
        const call = callTool('search_threads')
        assertError(await client.request(call), JSONRPC.internal)
        await quiet()
        assert.equal(fx.upstream.callsFor(call.id).length, 0)
        await finish(client)
      })
    }
  })

  test('refresh violating the scope policy → token revoked, -32603, nothing upstream, allowed set empty', async (t) => {
    for (const extra of [REFUSED_SCOPES[0], 'https://mail.google.com/', 'openid']) {
      await t.test(extra, async () => {
        const client = await serve({ token: refreshGrant({ scope: SCOPE.readonly + ' ' + extra }) })
        const call = callTool('search_threads')
        assertError(await client.request(call), JSONRPC.internal)
        await until(() => fx.oauth.revoke.length >= 1, 'revoke request')
        assert.equal(fx.oauth.revoke[0].form.token, SECRET.refreshToken)
        assert.match(fx.oauth.revoke[0].headers['content-type'] ?? '', /application\/x-www-form-urlencoded/)
        assertNotAllowed(await client.request(callTool('get_thread')))
        assert.deepEqual((await client.request(rpc('tools/list'))).result.tools, [])
        assert.equal(fx.upstream.calls.filter((c) => c.message?.method === 'tools/call').length, 0)
        await finish(client)
      })
    }
  })

  test('401 on tools/call → forced refresh and one retry with the new token', async () => {
    const client = await serve({ upstream: upstreamWith({ 'tools/call': (call, n) => (call.headers.authorization === bearer(1) ? unauthorized() : undefined) }) })
    const call = callTool('search_threads')
    assert.deepEqual((await client.request(call)).result, mcpOutcome(call).result)
    assert.deepEqual(fx.upstream.callsFor(call.id).map((c) => c.headers.authorization), [bearer(1), bearer(2)])
    assert.equal(fx.oauth.token.length, 2)
    await finish(client)
  })

  test('401 twice on tools/call → -32603 after exactly one retry', async () => {
    const client = await serve({ upstream: upstreamWith({ 'tools/call': () => unauthorized() }) })
    const call = callTool('search_threads')
    assertError(await client.request(call), JSONRPC.internal)
    await quiet()
    assert.equal(fx.upstream.callsFor(call.id).length, 2)
    assert.equal(fx.oauth.token.length, 2)
    await finish(client)
  })

  test('after the 401 forced refresh the tool is re-checked against the narrowed scopes', async () => {
    const grants = [ALL_SCOPES.join(' '), SCOPE.readonly]
    const client = await serve({ token: (record, n) => refreshGrant({ scope: grants[Math.min(n, 2) - 1] })(record, n), upstream: upstreamWith({ 'tools/call': (call) => (call.headers.authorization === bearer(1) ? unauthorized() : undefined) }) })
    const call = callTool('create_draft')
    assertNotAllowed(await client.request(call))
    await quiet()
    assert.equal(fx.upstream.callsFor(call.id).length, 1, 'no retry upstream')
    await finish(client)
  })

  test('401 on an anonymous method → token obtained, one retry with Bearer', async (t) => {
    for (const method of ['tools/list', 'ping', 'initialize']) {
      await t.test(method, async () => {
        const client = await serve({ upstream: (call, n) => (call.headers.authorization ? defaultMcp(call) : unauthorized()) })
        const request = method === 'initialize' ? initializeRequest() : rpc(method)
        const response = await client.request(request)
        assert.ok(response.result, JSON.stringify(response))
        assert.deepEqual(fx.upstream.callsFor(request.id).map((c) => c.headers.authorization), [undefined, bearer(1)])
        assert.equal(fx.oauth.token.length, 1)
        if (method === 'tools/list') assert.deepEqual(sorted(listedNames(response)), sorted(ALLOWABLE_TOOLS))
        await finish(client)
      })
    }
  })

  test('401 on an anonymous method, still 401 with the token → -32603', async () => {
    const client = await serve({ upstream: () => unauthorized() })
    const list = rpc('tools/list')
    assertError(await client.request(list), JSONRPC.internal)
    await quiet()
    assert.ok(fx.upstream.callsFor(list.id).length <= 3)
    await finish(client)
  })

  test('other upstream HTTP errors → -32603 naming the status, upstream body not echoed', async (t) => {
    for (const status of [400, 403, 404, 500, 503]) {
      await t.test(String(status), async () => {
        const client = await serve({ upstream: () => ({ status, headers: { 'content-type': 'text/plain' }, body: UPSTREAM_BODY_MARKER }) })
        for (const request of [callTool('search_threads'), rpc('tools/list')]) {
          const response = await client.request(request)
          assertError(response, JSONRPC.internal)
          assert.ok(response.error.message.includes(String(status)), response.error.message)
          assert.ok(!JSON.stringify(response).includes(UPSTREAM_BODY_MARKER))
        }
        const exit = await finish(client)
        assert.ok(!exit.stdout.includes(UPSTREAM_BODY_MARKER))
        assert.equal(fx.oauth.token.length, 1, 'no refresh for non-401 errors')
      })
    }
  })

  test('upstream 404 while a session is held → -32603 and the session id is dropped', async () => {
    let expire = false
    const client = await serve({ upstream: (call) => (expire && call.headers['mcp-session-id'] ? { status: 404 } : defaultMcp(call)) })
    await client.request(initializeRequest())
    const ping = rpc('ping')
    await client.request(ping)
    assert.equal(fx.upstream.callsFor(ping.id)[0].headers['mcp-session-id'], SESSION_ID)
    expire = true
    assertError(await client.request(rpc('ping')), JSONRPC.internal)
    const after = rpc('ping')
    assert.ok((await client.request(after)).result)
    assert.equal(fx.upstream.callsFor(after.id)[0].headers['mcp-session-id'], undefined)
    await finish(client)
  })

  test('202 answer: to a request → -32603; to a notification → nothing', async () => {
    const client = await serve({ upstream: () => ({ status: 202 }) })
    assertError(await client.request(rpc('ping')), JSONRPC.internal)
    const before = client.messages.length
    client.send(notification('notifications/cancelled', { requestId: 1, reason: 'test' }))
    await until(() => fx.upstream.calls.find((c) => c.message?.method === 'notifications/cancelled'), 'notification upstream')
    await quiet()
    assert.equal(client.messages.length, before)
    await finish(client)
  })

  test('SSE reply: responses and notifications pass, server→client requests are dropped', async () => {
    const progress = notification('notifications/progress', { progressToken: 'p', progress: 1 })
    const serverRequest = { jsonrpc: '2.0', id: 'srv-req-1', method: 'sampling/createMessage', params: {} }
    const client = await serve({ upstream: upstreamWith({ 'tools/call': (call) => sseReply([progress, serverRequest, { jsonrpc: '2.0', id: call.message.id, ...mcpOutcome(call.message) }]) }) })
    const call = callTool('get_thread')
    assert.deepEqual((await client.request(call)).result, mcpOutcome(call).result)
    await quiet()
    assert.ok(client.messages.some((m) => m.method === 'notifications/progress'))
    assert.ok(!client.messages.some((m) => m.method === 'sampling/createMessage'))
    await finish(client)
  })

  test('SSE reply to tools/list is filtered too', async () => {
    const client = await serve({ scopes: [SCOPE.drafts], upstream: upstreamWith({ 'tools/list': (call) => sseReply([{ jsonrpc: '2.0', id: call.message.id, ...mcpOutcome(call.message) }]) }) })
    assert.deepEqual(listedNames(await client.request(rpc('tools/list'))), ['create_draft'])
    await finish(client)
  })

  test('tools/list filtering follows the request method even if the upstream echoes another id', async () => {
    const client = await serve({ scopes: [SCOPE.readonly], upstream: upstreamWith({ 'tools/list': () => jsonReply({ jsonrpc: '2.0', id: 'other-id', ...mcpOutcome({ method: 'tools/list' }) }) }) })
    client.send(rpc('tools/list'))
    const response = await until(() => client.messages.find((m) => isResponse(m) && m.result?.tools), 'tools/list result')
    assert.deepEqual(sorted(listedNames(response)), sorted(expectedTools([SCOPE.readonly])))
    await finish(client)
  })

  test('SSE line endings (LF, CRLF, CR) and "data" with or without a space after the colon', async (t) => {
    const encodings = {
      CRLF: (json) => 'event: message\r\ndata: ' + json + '\r\n\r\n',
      CR: (json) => 'event: message\rdata: ' + json + '\r\r',
      'no space': (json) => 'data:' + json + '\n\n',
      'comment and id lines': (json) => ': keep-alive\nid: 7\ndata: ' + json + '\n\n',
    }
    for (const [name, encode] of Object.entries(encodings)) {
      await t.test(name, async () => {
        const client = await serve({ upstream: upstreamWith({ ping: (call) => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: encode(JSON.stringify({ jsonrpc: '2.0', id: call.message.id, result: { ok: name } })) }) }) })
        assert.deepEqual((await client.request(rpc('ping'))).result, { ok: name })
        await finish(client)
      })
    }
  })

  test('notifications from the client are forwarded and never answered', async () => {
    const client = await serve()
    const before = client.messages.length
    for (const method of ['notifications/initialized', 'notifications/cancelled', 'notifications/roots/list_changed']) client.send(notification(method, {}))
    await until(() => fx.upstream.calls.length >= 3, 'three notifications upstream')
    await quiet()
    assert.equal(client.messages.length, before)
    assert.deepEqual(fx.upstream.calls.map((c) => c.message.method), ['notifications/initialized', 'notifications/cancelled', 'notifications/roots/list_changed'])
    await finish(client)
  })

  test('a long session with mixed traffic keeps stdout pure JSON-RPC and never leaks a secret', async () => {
    const client = await serve({ scopes: [SCOPE.readonly, SCOPE.organize] })
    await client.request(initializeRequest())
    client.send(notification('notifications/initialized'))
    await client.request(rpc('tools/list'))
    for (const name of ['search_threads', 'send_message', 'label_thread', 'create_draft', 'trash_thread']) await client.request(callTool(name, { id: nextId() }))
    await finish(client)
    assert.deepEqual(await fx.leaks(), [])
  })
})
