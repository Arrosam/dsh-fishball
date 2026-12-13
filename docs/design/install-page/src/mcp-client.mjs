// C6 demo client (docs/design/install-page/ASSETS.md): OAuth client_credentials + MCP Streamable HTTP (protocol 2026-07-28).
// Usage: DSH_ORIGIN=http://127.0.0.1:<port> DSH_TOKEN=<dsht_ token> MCP_META='<per-request _meta JSON>' node mcp-client.mjs <command>
// Lab demo only; the token comes from the environment and is never printed.
// Minimal MCP client used for the lab screenshot: client_credentials + Streamable HTTP.
import http from 'node:http'
// Plain node:http (undici's fetch adds sec-fetch-* headers, which DSH treats as a browser request).
function fetch(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : String(body)
    if (body instanceof URLSearchParams) headers = { ...headers, 'content-type': 'application/x-www-form-urlencoded' }
    const req = http.request(url, { method, headers }, (res) => { let buf = ''; res.setEncoding('utf8'); res.on('data', (c) => { buf += c }); res.on('end', () => resolve({ ok: res.statusCode < 300, status: res.statusCode, headers: { get: (k) => res.headers[k.toLowerCase()] ?? null }, text: async () => buf, json: async () => JSON.parse(buf) })) })
    req.on('error', reject); if (data !== undefined) req.write(data); req.end()
  })
}
const origin = process.env.DSH_ORIGIN, secret = process.env.DSH_TOKEN, agent = process.env.AGENT_ID || 'claude-code'
const mcpUrl = origin + '/api/agent/mcp'
async function token() {
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: agent, client_secret: secret, resource: mcpUrl })
  const r = await fetch(origin + '/api/agent/oauth/token', { method: 'POST', body })
  const j = await r.json(); if (!r.ok) throw new Error('token ' + r.status + ' ' + JSON.stringify(j)); return j
}
// Per-request envelope of protocol 2026-07-28 (stateless: no initialize).
const META = JSON.parse(process.env.MCP_META || '{}')
let sid, id = 0, bearer
async function rpc(method, params, notify) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + bearer, 'mcp-protocol-version': '2026-07-28' }
  headers['mcp-method'] = method
  if (method === 'tools/call') headers['mcp-name'] = params.name
  if (sid) headers['mcp-session-id'] = sid
  const msg = notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++id, method, params: { ...params, _meta: { ...META, ...(params?._meta || {}) } } }
  const r = await fetch(mcpUrl, { method: 'POST', headers, body: JSON.stringify(msg) })
  sid = r.headers.get('mcp-session-id') || sid
  const text = await r.text(); if (notify) return null
  if (!r.ok || !text) throw new Error(method + ' HTTP ' + r.status + ' ' + text.slice(0, 300) + ' ' + r.headers.get('www-authenticate'))
  const data = text.trim().startsWith('{') ? text : text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)).pop()
  const j = JSON.parse(data); if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error)); return j.result
}
async function connect() { const t = await token(); bearer = t.access_token; sid = undefined
  return t.scope }
const call = (name, args) => rpc('tools/call', { name, arguments: args || {} })
// A small demo CLI: pair | tools | sessions | start <title> <message> | read <sessionId>. Prints no host paths.
const [cmd, ...args] = process.argv.slice(2)
const short = (id) => id.replace(/^(session-[0-9a-f]{8}).*$/, '$1')
const flag = (name) => { const i = args.indexOf('--' + name); return i < 0 ? undefined : args[i + 1] }
await connect()
const sc = async (name, a) => (await call(name, a)).structuredContent
if (cmd === 'pair') { const r = await sc('pair', { name: flag('name') }); console.log(r.ok ? '✓ paired: id ' + r.id + ', name "' + r.name + '"' : '✗ ' + r.code + ': ' + r.message) }
if (cmd === 'tools') { const t = (await rpc('tools/list', {})).tools.map(x => x.name); console.log(t.length + ' tools: ' + t.filter(n => !n.includes('.')).slice(0, 12).join(', ') + ', …') }
if (cmd === 'sessions') { const r = await sc('sessions_list', { limit: 10 }); if (!r.sessions.length) console.log('(none)'); else { console.log('SESSION            TITLE                        RUNNING   WAITING FOR AN ANSWER'); for (const s of r.sessions) console.log(short(s.sessionId).padEnd(19) + s.title.padEnd(29) + (s.running ? 'yes' : 'no').padEnd(10) + (s.pendingInteraction ? 'yes' : 'no')) } }
if (cmd === 'start') { const ws = (await sc('workspaces_list', {})).workspaces[0]; const r = await sc('session_start', { folder: ws.path, title: flag('title'), message: flag('message'), attachments: [] }); console.log(r.ok ? '✓ ' + short(r.sessionId) + '  managed: ' + (r.managed ? 'yes' : 'no') + '  supervised by Watchdog: ' + (r.supervised ? 'yes' : 'no') + '  running: ' + (r.running ? 'yes' : 'no') : '✗ ' + r.code) }
if (cmd === 'read') { const list = (await sc('sessions_list', { limit: 10 })).sessions; const s = list.find(x => short(x.sessionId) === args[0]); const r = await sc('session_read', { sessionId: s.sessionId, maxMessages: 12, maxBytes: 12000 }); const last = r.messages.filter(m => m.role === 'assistant').pop(); console.log('assistant › ' + last.text.replace(/\]\([^)]*\)/g, ']').replace(/\*\*/g, '').replace(/\[([^\]]+)\]/g, '$1').split('\n').filter(Boolean).join('\n            ')) }