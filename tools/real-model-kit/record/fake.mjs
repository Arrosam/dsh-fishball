// Scripted model, Anthropic Messages format (the format of the owner's server). Every request body is stored whole.
import http from 'node:http'
import fs from 'node:fs'
const [,, PORT, LOG] = process.argv
let n = 0
const text = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b?.text ?? (b?.type === 'tool_result' ? text(b.content) : '')).join('\n') : ''
const plans = new Map(); let auto = false
const marks = (t, role) => [...t.matchAll(/\[#(\w+)\]/g)].map((m) => plans.get(m[1])).filter((x) => x && (x.role ?? 'manager') === role)
function decide(body) {
  const names = (body.tools ?? []).map((t) => t.name)
  const role = names.includes('taskboard_read_own') ? 'task' : 'manager'
  const ms = body.messages ?? []
  if (names.includes('watch_result')) return { role: 'check', answer: ms.at(-1).role === 'user' && JSON.stringify(ms).includes('watch_result"') ? { text: 'done' } : { tool: 'watch_result', args: { status: 'found', text: 'Node 26.1.0 is out, released today: https://nodejs.org/en/blog/release/v26.1.0' } } }
  const task = /Fishball task (t_[0-9a-f-]+)/.exec(text(ms[0]?.content))?.[1]
  // What a session does by itself on what the board tells it, when the run asks for it.
  if (auto) {
    const at = ms.findLastIndex((m) => m.role === 'user' && /\(request ex_|Answer from your Project manager/.test(text(m.content)) && !(Array.isArray(m.content) && m.content[0]?.type === 'tool_result') && !text(m.content).includes('describes your current session'))
    if (at >= 0) {
      const t = text(ms[at].content), step = ms.slice(at + 1).filter((m) => m.role === 'assistant').length
      const calls = role === 'task' ? [{ tool: 'taskboard_report_own', args: { taskId: task, text: 'Part done: options in the order of the design, tests pass, screenshots are in the task folder.' } },
        { tool: 'taskboard_submit_own', args: { taskId: task, review: { whatToReview: 'The order of the options on the settings page.', howToVerify: 'Open the page on phone and desktop and compare it with the design.' } } }]
        : [...t.matchAll(/Task (t_[0-9a-f-]+) [^\n]*?\(request (ex_[0-9a-f-]+)/g)].map((m) => ({ tool: 'taskboard_task', args: { action: 'answer', taskId: m[1], requestId: m[2], text: 'Use the order of the approved design.' } }))
      if (calls[step]) return { role, step, answer: calls[step] }
      if (step >= calls.length) return { role, step, answer: { text: 'ok' } }
    }
  }
  let last = -1, calls
  ms.forEach((m, i) => { if (m.role === 'user') { const own = (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]).filter((b) => b.type === 'text').map((b) => b.text).join('\n'); const f = marks(own, role).at(-1); if (f) { last = i; calls = f.calls } } })
  if (last < 0) return { role, answer: { text: 'ok' } }
  const step = ms.slice(last + 1).filter((m) => m.role === 'assistant').length
  return { role, step, answer: JSON.parse(JSON.stringify(calls[step] ?? { text: 'Done, noted.' }).replaceAll('$TASK', task ?? '')) }
}
http.createServer(async (req, res) => {
  const parts = []; for await (const c of req) parts.push(c); const raw = Buffer.concat(parts).toString()
  if (req.url === '/plan') { const { key, ...p } = JSON.parse(raw); if (p.auto !== undefined) auto = p.auto; plans.set(key, p); return res.end('ok') }
  if (!req.url.includes('/messages')) { res.setHeader('content-type', 'application/json'); return res.end('{"data":[{"id":"live-model","type":"model"}]}') }
  const body = JSON.parse(raw), id = ++n, d = decide(body)
  fs.appendFileSync(LOG, JSON.stringify({ id, at: Date.now(), role: d.role, step: d.step, answer: d.answer, body }) + '\n')
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const ev = (type, o) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`)
  const a = d.answer
  ev('message_start', { message: { id: 'msg_' + id, type: 'message', role: 'assistant', model: 'live-model', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } })
  if (a.tool) {
    ev('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_' + id, name: a.tool, input: {} } })
    ev('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(a.args ?? {}) } })
  } else {
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: a.text } })
  }
  ev('content_block_stop', { index: 0 })
  ev('message_delta', { delta: { stop_reason: a.tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } })
  ev('message_stop', {}); res.end()
}).listen(Number(PORT), '127.0.0.1', () => console.log('up ' + PORT))
