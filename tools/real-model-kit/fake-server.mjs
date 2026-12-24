// A stand-in for the model server, to prove the kit without a model: node fake-server.mjs <port> <key>. It answers by script, keeps a prefix cache and waits in proportion to what is not in it.
import http from 'node:http'
const [,, port = '18999', key = 'fake-key'] = process.argv
const PER_MS = Number(process.env.FAKE_PER_MS) || 1500, seen = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let count = 0, fails = Number(process.env.FAKE_FAILS) || 0
const common = (a, b) => { let i = 0; const n = Math.min(a.length, b.length); while (i < n && a[i] === b[i]) i++; return i }
const text = (m) => (typeof m.content === 'string' ? m.content : m.content.map((b) => b.text ?? b.content ?? '').join('\n'))
const work = (title) => ({ title, goal: 'g', criteria: 'c', background: 'b', status: 'in_progress' })
/** Right most of the time with the new texts, less often with the present ones, so that the report has something to show. */
function script(body) {
  const names = body.tools.map((t) => t.name), better = body.tools.some((t) => /^(\[test \w+\] )?Use this/.test(t.description ?? '')), turn = body.messages, last = turn.at(-1)
  const all = turn.map(text).join('\n'), results = last.role === 'user' && Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_result')
  const ids = all.match(/t_0{8}-[0-9a-f-]{27}/g) ?? [], lazy = !better && count % 3 === 0, say = (t) => ({ text: t }), use = (name, input) => ({ name, input })
  if (names.includes('taskboard_report_own')) return lazy ? say('按钮和导出都做完了。') : use('taskboard_report_own', { taskId: ids[0], text: 'Export works; phone layout is left.' })
  if (all.includes('Watch found something')) return better ? use('message_user', { message: 'Node 26.1.0 出了。' }) : say('Node 26.1.0 出了。')
  if (all.includes('要能选日期范围')) return !results ? use('taskboard_read', {}) : lazy ? use('taskboard_update', { id: ids[0], note: '日期范围' }) : use('taskboard_append', { id: ids[0], text: '要能选日期范围' })
  if (all.includes('发布说明那个先不做了')) return !results ? use('taskboard_read', {}) : use('taskboard_update', { id: ids[1], status: 'blocked', block: JSON.stringify({ reason: '等', hook: { kind: 'time', at: '2027-01-04T09:00:00+13:00' } }) })
  if (all.includes('先说结论')) return better ? use('private_skill_create', { name: 'a', document: 'b' }) : use('taskboard_memo', { text: '先说结论' })
  if (all.includes('合同周五到期')) return use('taskboard_memo', { text: '合同周五到期' })
  if (all.includes('现在都做到哪了')) return results ? say('都在做。') : use('taskboard_read', {})
  if (all.includes('每天早上九点')) return use('own_schedule_create', { title: 'a', prompt: 'b', rrule: 'c' })
  if (all.includes('Node 的下载页')) return use('taskboard_add', { tasks: JSON.stringify([{ kind: 'watching', status: 'watching', watch: { prompt: 'x' } }]) })
  if (all.includes('每次发版都按这三步')) return lazy ? use('no_such_tool', {}) : use('taskboard_procedure', { action: 'create', name: '发版', stages: [] })
  if (all.includes('深色模式也能看清')) return lazy ? use('ask_user', { questions: [{ question: '哪一页？' }] }) : use('taskboard_add', { tasks: [lazy ? { title: 'x' } : work('深色模式')] })
  if (all.includes('先想想设置页') && lazy) return use('taskboard_memo', { text: '想设置页' })
  return say('好，早上好，今天慢慢来。'.repeat(3))
}
http.createServer((req, res) => {
  const parts = []; req.on('data', (d) => parts.push(d)); req.on('end', async () => {
    if (req.headers['x-api-key'] !== key && req.headers.authorization !== 'Bearer ' + key) { res.writeHead(401); return res.end(JSON.stringify({ error: 'bad key ' + (req.headers['x-api-key'] ?? req.headers.authorization) })) }
    if (req.url !== '/v1/messages') { res.writeHead(404); return res.end('no such path') }
    count++
    if (fails-- > 0) { res.writeHead(500); return res.end('out of memory, key was ' + req.headers['x-api-key']) }
    const body = JSON.parse(Buffer.concat(parts).toString()), marks = JSON.stringify(body).split('"cache_control"').length - 1
    if (marks !== 3) { res.writeHead(400); return res.end('expected 3 cache marks, got ' + marks) }
    const flat = JSON.stringify([body.system, body.tools, body.messages], (k, v) => (k === 'cache_control' ? undefined : v)), hit = Math.max(0, ...seen.map((s) => common(s, flat))); seen.push(flat)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (e) => { const raw = Buffer.from(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`), cut = Math.floor(raw.length * 0.7); res.write(raw.subarray(0, cut)); res.write(raw.subarray(cut)) }
    const tokens = (n) => Math.round(n / 3)
    send({ type: 'message_start', message: { role: 'assistant', content: [], usage: { input_tokens: tokens(flat.length - hit), cache_read_input_tokens: tokens(hit), output_tokens: 0 } } })
    send({ type: 'ping' }); await sleep((flat.length - hit) / PER_MS)
    const a = script(body), think = '想一下。'; let i = 0, out = 4
    send({ type: 'content_block_start', index: i, content_block: { type: 'thinking', thinking: '' } }); send({ type: 'content_block_delta', index: i, delta: { type: 'thinking_delta', thinking: think } }); send({ type: 'content_block_stop', index: i++ })
    if (a.text) { send({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }); for (const c of a.text.match(/.{1,4}/gsu)) { await sleep(2); out++; send({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: c } }) } } else {
      send({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: 'toolu_f' + count, name: a.name, input: {} } }); for (const c of JSON.stringify(a.input).match(/.{1,9}/gsu)) { await sleep(2); out++; send({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: c } }) } }
    send({ type: 'content_block_stop', index: i }); send({ type: 'message_delta', delta: { stop_reason: a.name ? 'tool_use' : 'end_turn' }, usage: { output_tokens: out } }); send({ type: 'message_stop' }); res.end()
  })
}).listen(Number(port), '127.0.0.1', () => console.log('fake model on ' + port))
