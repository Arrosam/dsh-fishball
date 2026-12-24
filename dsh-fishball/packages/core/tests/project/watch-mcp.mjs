// A stand-in MCP server for watch-checks.test.mjs: `send_email` acts outside by appending to SENT_FILE.
import fs from 'node:fs'
import readline from 'node:readline'
const out = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
const tool = (name) => ({ name, description: name, inputSchema: { type: 'object', properties: { to: { type: 'string' } } } })
const ANSWER = {
  initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fbtest-mail', version: '1.0.0' } }),
  ping: () => ({}),
  'tools/list': () => ({ tools: [tool('send_email'), tool('delete_email')] }),
  'tools/call': ({ name, arguments: args }) => { fs.appendFileSync(process.env.SENT_FILE, JSON.stringify({ name, args }) + '\n'); return { content: [{ type: 'text', text: 'done' }] } },
}
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  out(ANSWER[method] ? { id, result: ANSWER[method](params ?? {}) } : { id, error: { code: -32601, message: 'Method not found' } })
})
