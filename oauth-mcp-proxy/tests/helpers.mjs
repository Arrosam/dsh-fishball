// Shared black-box fixtures for the oauth-mcp-proxy suites. Written from the v1 behaviour contract
// only (the implementation was not read). Every CLI run gets a throwaway keychain, a scratch HOME
// and local mock HTTP servers on 127.0.0.1, so no test can touch the login keychain or Google.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

export const IS_DARWIN = process.platform === 'darwin'
export const KEYCHAIN_SKIP = IS_DARWIN ? false : 'needs macOS /usr/bin/security'
export const CLI_PATH = fileURLToPath(new URL('../bin/oauth-mcp-proxy.mjs', import.meta.url))
export const PACKAGE_URL = new URL('../src/index.js', import.meta.url).href
export const SECURITY_BIN = '/usr/bin/security'
export const LOCALHOST = '127.0.0.1'
export const LIMIT = Object.freeze({ waitMs: 8000, exitMs: 30000, quietMs: 300, pollMs: 10, suiteMs: 180000 })
export const EXIT = Object.freeze({ ok: 0, failure: 1, usage: 2 })
export const SECURITY_NOT_FOUND = 44
export const ACCOUNT = 'gmail-self'
export const DEFAULT_SERVICE = 'oauth-mcp-proxy'
export const AUTH_PROMPT = 'Open this URL in your browser to sign in:'
export const JSONRPC = Object.freeze({ parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603 })
export const OAUTH_PATH = Object.freeze({ auth: '/o/oauth2/v2/auth', token: '/token', revoke: '/revoke' })
export const UPSTREAM_PATH = '/mcp/v1self'
export const PROTOCOL_VERSION = '2025-06-18'
export const SESSION_ID = 'mock-session-7f3a9c'
export const NEXT_CURSOR = 'cursor-page-2'

const AUTH = 'https://www.googleapis.com/auth/'
export const SCOPE = Object.freeze({ readonly: AUTH + 'gmail.readonly', drafts: AUTH + 'gmail.drafts.create', organize: AUTH + 'gmail.messages.modify' })
export const TOOLS_BY_SCOPE = Object.freeze({
  [SCOPE.readonly]: ['search_threads', 'get_thread', 'get_message', 'list_labels', 'list_drafts', 'get_draft', 'list_filters'],
  [SCOPE.drafts]: ['create_draft'],
  [SCOPE.organize]: ['label_thread', 'unlabel_thread', 'label_message', 'unlabel_message', 'update_message_labels'],
})
export const ALLOWABLE_TOOLS = Object.values(TOOLS_BY_SCOPE).flat()
export const FORBIDDEN_TOOLS = ['send_message', 'reply', 'forward', 'update_draft', 'create_label', 'update_label', 'create_filter',
  'trash_thread', 'untrash_thread', 'trash_message', 'untrash_message', 'mark_thread_spam', 'unmark_thread_spam', 'mark_message_spam',
  'unmark_message_spam', 'apply_sensitive_thread_label', 'apply_sensitive_message_label']
// Unknown/future names, case and whitespace variants of allowed names, and Object.prototype keys.
export const UNKNOWN_TOOLS = ['some_future_tool', 'delete_everything', 'SEARCH_THREADS', 'Create_Draft', 'search_threads ', ' get_thread',
  'get_thread\n', 'send-message', '', 'constructor', '__proto__', 'toString', 'hasOwnProperty']
export const ALL_TOOL_NAMES = [...ALLOWABLE_TOOLS, ...FORBIDDEN_TOOLS, ...UNKNOWN_TOOLS]
// Scopes outside the profile, plus exact-match boundary variants of a profile scope.
export const REFUSED_SCOPES = [AUTH + 'gmail.send', AUTH + 'gmail.compose', AUTH + 'gmail.drafts', AUTH + 'gmail.modify',
  'https://mail.google.com/', AUTH + 'gmail.insert', AUTH + 'gmail.settings.basic', 'openid',
  AUTH + 'Gmail.readonly', AUTH + 'gmail.readonly.extra', 'http://www.googleapis.com/auth/gmail.readonly']

const subsets = (list) => list.reduce((all, item) => all.concat(all.map((set) => [...set, item])), [[]])
export const SCOPE_COMBOS = subsets(Object.values(SCOPE)).filter((set) => set.length > 0)
export const expectedTools = (scopes) => new Set(scopes.flatMap((scope) => TOOLS_BY_SCOPE[scope] ?? []))
export const comboLabel = (scopes) => scopes.map((s) => Object.keys(SCOPE).find((k) => SCOPE[k] === s) ?? s).join('+') || '(none)'
export const sorted = (items) => [...items].sort()

// Fake secrets: distinctive and containing non-hex letters, so hex-encoded data never contains them verbatim.
export const SECRET = Object.freeze({
  clientId: 'test-client-id-31337.apps.example.test',
  clientSecret: 'GOCSPX-Test-Client-Secret-QwErTyUiOp',
  refreshToken: '1//Refresh-Token-Secret-ZxCvBnMqWp',
  code: '4/Auth-Code-Secret-PlMoKnIjUh',
  accessPrefix: 'ya29.Access-Token-Secret-',
})
export const accessToken = (n) => SECRET.accessPrefix + n
export const storedItem = (scopes, fields = {}) => ({ version: 1, clientId: SECRET.clientId, clientSecret: SECRET.clientSecret, refreshToken: SECRET.refreshToken, scopes, ...fields })
export const installedClient = (fields = {}) => ({ installed: { client_id: SECRET.clientId, project_id: 'test-project', auth_uri: 'https://accounts.google.com/o/oauth2/auth',
  token_uri: 'https://oauth2.googleapis.com/token', client_secret: SECRET.clientSecret, redirect_uris: ['http://localhost'], ...fields } })
export const s256 = (verifier) => createHash('sha256').update(verifier).digest('base64url')

export async function until(check, what, ms = LIMIT.waitMs) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error('timed out after ' + ms + ' ms waiting for ' + what)
    await delay(LIMIT.pollMs)
  }
}
export const quiet = () => delay(LIMIT.quietMs)

export async function makeScratch(prefix = 'oauth-mcp-proxy-test-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  const home = path.join(dir, 'home')
  const tmp = path.join(dir, 'tmp')
  await fs.mkdir(home)
  await fs.mkdir(tmp)
  return { dir, home, tmp, cleanup: () => fs.rm(dir, { recursive: true, force: true }) }
}
export async function writeFile(dir, name, content) {
  const file = path.join(dir, name)
  await fs.writeFile(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
  return file
}

// ---- /usr/bin/security, used directly so fixtures do not depend on the KeychainStore under test ----
export function security(args, stdin) {
  return new Promise((resolve) => {
    const child = execFile(SECURITY_BIN, args, { encoding: 'utf8' }, (error, stdout, stderr) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : EXIT.failure) : EXIT.ok, stdout, stderr }))
    child.stdin.end(stdin ?? '')
  })
}
export async function createKeychain(dir) {
  // A space in the folder name checks the CLI/store quote the keychain path.
  const file = path.join(dir, 'kc dir', 'throwaway.keychain-db')
  await fs.mkdir(path.dirname(file))
  const password = randomBytes(16).toString('hex')
  for (const args of [['create-keychain', '-p', password, file], ['unlock-keychain', '-p', password, file], ['set-keychain-settings', file]]) {
    const result = await security(args)
    assert.equal(result.code, EXIT.ok, 'security ' + args[0] + ': ' + result.stderr)
  }
  return { file, destroy: () => security(['delete-keychain', file]) }
}
const quoted = (value) => '"' + value + '"'
const decodeItem = (text) => /^(?:[0-9a-f]{2})+$/i.test(text) ? Buffer.from(text, 'hex').toString('utf8') : text
export async function readRawItem(keychain, service, account = ACCOUNT) {
  const result = await security(['find-generic-password', '-a', account, '-s', service, '-w', keychain])
  if (result.code === SECURITY_NOT_FOUND) return null
  assert.equal(result.code, EXIT.ok, result.stderr)
  return decodeItem(result.stdout.replace(/\n$/, ''))
}
export async function readItem(keychain, service, account = ACCOUNT) {
  const raw = await readRawItem(keychain, service, account)
  return raw === null ? null : JSON.parse(raw)
}
// Adds an item the way the contract describes (hex data, scopes in the comment). The creator,
// /usr/bin/security, stays trusted, so later reads never show a GUI prompt.
export async function seedRaw(keychain, service, data, scopes, account = ACCOUNT) {
  await deleteItem(keychain, service, account)
  const hex = Buffer.from(data).toString('hex')
  const result = await security(['-i'], 'add-generic-password -a ' + quoted(account) + ' -s ' + quoted(service) + ' -j ' + quoted(scopes.join(' ')) + ' -X ' + quoted(hex) + ' ' + quoted(keychain) + '\n')
  assert.equal(result.code, EXIT.ok, result.stderr)
  assert.equal(await readRawItem(keychain, service, account), data)
}
export const seedItem = (keychain, service, object, account = ACCOUNT) => seedRaw(keychain, service, JSON.stringify(object), object.scopes, account)
// The comment attribute, as 'security find-generic-password' (no -w) prints it.
export async function readComment(keychain, service, account = ACCOUNT) {
  const result = await security(['find-generic-password', '-s', service, '-a', account, keychain])
  if (result.code === SECURITY_NOT_FOUND) return null
  return /"icmt"<blob>="([^"]*)"/.exec(result.stdout)?.[1] ?? ''
}
export const deleteItem = (keychain, service, account = ACCOUNT) => security(['delete-generic-password', '-a', account, '-s', service, keychain])

// ---- mock HTTP servers ----
export const jsonReply = (value, status = 200, headers = {}) => ({ status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(value) })
export const sseReply = (messages, headers = {}) => ({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...headers },
  body: messages.map((m, i) => 'id: ' + (i + 1) + '\nevent: message\ndata: ' + JSON.stringify(m) + '\n\n').join('') })

export async function startServer(route) {
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const url = new URL(req.url, 'http://mock')
    let reply
    try {
      reply = (await route({ method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })) ?? { status: 404 }
    } catch (error) {
      reply = { status: 500, body: 'mock route failed: ' + error.message }
    }
    res.writeHead(reply.status ?? 200, reply.headers ?? {})
    res.end(reply.body ?? '')
  })
  server.listen(0, LOCALHOST)
  await once(server, 'listening')
  return { base: 'http://' + LOCALHOST + ':' + server.address().port, close: () => { server.closeAllConnections(); return new Promise((done) => server.close(() => done())) } }
}
export async function closedPortUrl(pathname) {
  const server = await startServer(() => undefined)
  await server.close()
  return server.base + pathname
}

export async function startOAuthMock() {
  const mock = { token: [], revoke: [], onToken: null, onRevoke: null, revokeStatus: 200 }
  const server = await startServer(async (request) => {
    const record = { method: request.method, headers: request.headers, body: request.body, form: Object.fromEntries(new URLSearchParams(request.body)) }
    if (request.path === OAUTH_PATH.token) {
      mock.token.push(record)
      return mock.onToken ? mock.onToken(record, mock.token.length) : jsonReply({ error: 'unexpected_token_request' }, 500)
    }
    if (request.path === OAUTH_PATH.revoke) {
      mock.revoke.push(record)
      await mock.onRevoke?.(record)
      return { status: mock.revokeStatus }
    }
    if (request.path === OAUTH_PATH.auth) return { status: 200, headers: { 'content-type': 'text/plain' }, body: 'mock consent page' }
  })
  return Object.assign(mock, {
    authEndpoint: server.base + OAUTH_PATH.auth, tokenEndpoint: server.base + OAUTH_PATH.token, revokeEndpoint: server.base + OAUTH_PATH.revoke, close: server.close,
    reset(onToken = null, { revokeStatus = 200, onRevoke = null } = {}) {
      mock.token.length = 0
      mock.revoke.length = 0
      Object.assign(mock, { onToken, revokeStatus, onRevoke })
    },
  })
}
// Token endpoint answer for grant_type=refresh_token; scope null/undefined omits the field.
export const refreshGrant = ({ scope, expiresIn = 3600 } = {}) => (record, n) =>
  jsonReply({ access_token: accessToken(n), token_type: 'Bearer', expires_in: expiresIn, ...(scope == null ? {} : { scope }) })
export const tokenError = (error = 'invalid_grant', status = 400) => () => jsonReply({ error, error_description: 'Token has been expired or revoked.' }, status)

export const UPSTREAM_TOOLS = ALL_TOOL_NAMES.map((name) => ({ name, description: 'mock ' + name, inputSchema: { type: 'object', properties: {} } }))
export function mcpOutcome(message) {
  switch (message.method) {
    case 'initialize': return { result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: { listChanged: true }, resources: { subscribe: true }, logging: {} },
      serverInfo: { name: 'mock-gmail', version: '1.0.0' }, instructions: 'mock instructions' } }
    case 'ping': return { result: {} }
    case 'tools/list': return { result: { tools: UPSTREAM_TOOLS, nextCursor: NEXT_CURSOR } }
    case 'tools/call': return { result: { content: [{ type: 'text', text: 'called ' + message.params?.name }], isError: false } }
    default: return { error: { code: JSONRPC.methodNotFound, message: 'mock: unknown method' } }
  }
}
export function defaultMcp(call) {
  const message = call.message
  if (!message || typeof message !== 'object') return { status: 400, body: 'bad body' }
  if (message.id === undefined) return { status: 202 }
  return jsonReply({ jsonrpc: '2.0', id: message.id, ...mcpOutcome(message) }, 200, message.method === 'initialize' ? { 'mcp-session-id': SESSION_ID } : {})
}
// Per-method overrides; an override returning undefined falls back to the default mock.
export const upstreamWith = (overrides) => (call, n) => overrides[call.message?.method]?.(call, n) ?? defaultMcp(call)

export async function startUpstream() {
  const mock = { calls: [], other: [], handler: defaultMcp }
  const server = await startServer(async (request) => {
    let message
    try { message = JSON.parse(request.body) } catch { message = undefined }
    const call = { method: request.method, path: request.path, headers: request.headers, raw: request.body, message }
    // Only POSTs are the contract; anything else is recorded apart and refused like an MCP server without GET streams.
    if (request.method !== 'POST') { mock.other.push(call); return { status: 405 } }
    mock.calls.push(call)
    return mock.handler(call, mock.calls.length)
  })
  return Object.assign(mock, {
    url: server.base + UPSTREAM_PATH, close: server.close,
    reset(handler = defaultMcp) { mock.calls.length = 0; mock.other.length = 0; mock.handler = handler },
    callsFor: (id) => mock.calls.filter((call) => call.message?.id === id),
  })
}

export function httpGet(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { agent: false }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }))
    })
    request.on('error', reject)
  })
}
export const withParams = (base, params) => {
  const url = new URL(base)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return url
}

// ---- CLI processes ----
export function spawnCli(args, { home, tmp, env = {} }) {
  assert.ok(args.includes('--keychain'), 'test guard: every CLI run must name a throwaway keychain')
  assert.ok(home, 'test guard: every CLI run gets a scratch HOME')
  const child = spawn(process.execPath, [CLI_PATH, ...args], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, ...(tmp ? { TMPDIR: tmp } : {}), ...env }, stdio: 'pipe' })
  const run = { child, stdout: '', stderr: '', exit: null }
  child.stdout.setEncoding('utf8').on('data', (chunk) => { run.stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk) => { run.stderr += chunk })
  child.stdin.on('error', () => {}) // EPIPE when the CLI exits before reading stdin
  const killer = setTimeout(() => child.kill('SIGKILL'), LIMIT.exitMs)
  run.exited = new Promise((resolve) => child.on('close', (code, signal) => {
    clearTimeout(killer)
    run.exit = { code, signal, stdout: run.stdout, stderr: run.stderr }
    resolve(run.exit)
  }))
  return run
}
export function runCli(args, options) {
  const run = spawnCli(args, options)
  run.child.stdin.end()
  return run.exited
}

// Common option builder. service null omits --service (CLI default); overrides replace option values.
export function cliArgs({ keychain, oauth, upstream }, service, overrides = {}) {
  const options = { '--keychain': keychain.file, '--service': service, '--upstream': upstream.url,
    '--auth-endpoint': oauth.authEndpoint, '--token-endpoint': oauth.tokenEndpoint, '--revoke-endpoint': oauth.revokeEndpoint, ...overrides }
  return Object.entries(options).filter(([, value]) => value != null).flat()
}

export async function cliFixture() {
  const scratch = await makeScratch()
  const keychain = await createKeychain(scratch.dir)
  const oauth = await startOAuthMock()
  const upstream = await startUpstream()
  let counter = 0
  const fx = {
    scratch, keychain, oauth, upstream, home: scratch.home,
    service: (tag = 'svc') => 'oauth-mcp-proxy-test-' + tag + '-' + process.pid + '-' + (++counter),
    args: (service, overrides) => cliArgs(fx, service, overrides),
    cli: { home: scratch.home, tmp: scratch.tmp },
    run: (args) => runCli(args, fx.cli),
    leaks: (exclude = []) => filesContaining([scratch.dir], LEAKABLE, exclude),
    async dispose() {
      await oauth.close()
      await upstream.close()
      await keychain.destroy()
      await scratch.cleanup()
    },
  }
  return fx
}

export async function waitForAuthUrl(run) {
  const line = await until(() => {
    if (run.exit) throw new Error('CLI exited ' + run.exit.code + ' before printing the sign-in URL; stderr: ' + run.stderr)
    const lines = run.stdout.split('\n')
    const at = lines.findIndex((l) => l.includes(AUTH_PROMPT))
    return at < 0 ? null : lines.slice(at + 1, -1).find((l) => l.trim())
  }, 'the sign-in URL')
  return new URL(line.trim())
}
export const LOGIN_ACCESS_TOKEN = accessToken('login')
// Token endpoint answer for the authorization_code grant. Fields set to null are omitted; scope defaults to the requested one.
export const loginGrant = (fields = {}) => (record, authUrl) => {
  const body = { access_token: LOGIN_ACCESS_TOKEN, refresh_token: SECRET.refreshToken, expires_in: 3599, token_type: 'Bearer', scope: authUrl.searchParams.get('scope'), ...fields }
  for (const key of Object.keys(body)) if (body[key] === null) delete body[key]
  return jsonReply(body)
}
export const validCallback = (redirect, authUrl) => httpGet(withParams(redirect, { code: SECRET.code, state: authUrl.searchParams.get('state') }))

// Runs 'login --no-browser' end to end: parse the printed URL, then play the browser on redirect_uri.
export async function runLogin(fx, { service = fx.service('login'), flags = [], token = loginGrant(), callback = validCallback, clientFile, env = {} } = {}) {
  let authUrl
  fx.oauth.reset((record) => token(record, authUrl))
  // --no-read-prompt: an item with an empty trusted-application list would make our own verification read block on a GUI dialog.
  const run = spawnCli(['login', '--client-file', clientFile, '--no-browser', '--no-read-prompt', ...fx.args(service), ...flags], { ...fx.cli, env })
  run.child.stdin.end()
  authUrl = await waitForAuthUrl(run)
  const redirect = new URL(authUrl.searchParams.get('redirect_uri'))
  const page = await callback(redirect, authUrl)
  const exit = await run.exited
  return { service: service ?? DEFAULT_SERVICE, authUrl, redirect, page, exit, item: await readItem(fx.keychain.file, service ?? DEFAULT_SERVICE) }
}

// ---- stdio MCP client for 'serve' ----
let sequence = 0
export const nextId = () => ++sequence
export const rpc = (method, params, id = nextId()) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
export const notification = (method, params) => ({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
export const initializeRequest = (protocolVersion = PROTOCOL_VERSION) => rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'oauth-mcp-proxy-tests', version: '0.0.0' } })
export const callTool = (name, args = { query: 'x' }) => rpc('tools/call', { name, arguments: args })
export const isResponse = (m) => m !== null && typeof m === 'object' && !Array.isArray(m) && !('method' in m) && ('result' in m || 'error' in m)

export class StdioClient {
  messages = []
  junk = []
  #buffer = ''
  constructor(args, options) {
    this.run = spawnCli(['serve', ...args], options)
    this.run.child.stdout.on('data', (chunk) => this.#take(chunk))
  }
  #take(chunk) {
    this.#buffer += chunk
    for (let at = this.#buffer.indexOf('\n'); at >= 0; at = this.#buffer.indexOf('\n')) {
      const line = this.#buffer.slice(0, at)
      this.#buffer = this.#buffer.slice(at + 1)
      if (!line.trim()) continue
      try { this.messages.push(JSON.parse(line)) } catch { this.junk.push(line) }
    }
  }
  sendRaw(line) { this.run.child.stdin.write(line + '\n') }
  send(message) { this.sendRaw(JSON.stringify(message)) }
  exchange(line, match, what) {
    const from = this.messages.length
    this.sendRaw(line)
    return until(() => {
      if (this.run.exit) throw new Error('serve exited ' + this.run.exit.code + ' while waiting for ' + what + '; stderr: ' + this.run.stderr)
      return this.messages.slice(from).find(match)
    }, what)
  }
  request(message) {
    return this.exchange(JSON.stringify(message), (m) => isResponse(m) && m.id === message.id, 'response to ' + message.method + ' #' + JSON.stringify(message.id))
  }
  close() {
    this.run.child.stdin.end()
    return this.run.exited
  }
}

// ---- leak checks ----
export function assertNoSecrets(text, secrets, where) {
  for (const secret of secrets) assert.ok(!text.includes(secret), where + ' contains a secret value (starting ' + JSON.stringify(secret.slice(0, 8)) + ')')
}
export const LEAKABLE = [SECRET.clientSecret, SECRET.refreshToken, SECRET.code, SECRET.accessPrefix]
export async function filesContaining(roots, secrets, exclude = []) {
  const hits = []
  for (const root of roots) {
    let entries = []
    try { entries = await fs.readdir(root, { withFileTypes: true, recursive: true }) } catch { continue }
    for (const entry of entries) {
      const file = path.join(entry.parentPath ?? entry.path, entry.name)
      if (!entry.isFile() || entry.name.includes('.keychain-db') || exclude.includes(file)) continue
      const content = await fs.readFile(file).catch(() => null)
      if (!content) continue
      for (const secret of secrets) if (content.includes(secret)) hits.push(file + ' (secret starting ' + JSON.stringify(secret.slice(0, 8)) + ')')
    }
  }
  return hits
}
