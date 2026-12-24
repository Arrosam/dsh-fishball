// pack.mjs <folder with rec-*/out.json> <fixtures folder>: recorded requests -> small fixtures with stable ids and no paths of this machine.
import fs from 'node:fs'
import path from 'node:path'
const [,, from, to] = process.argv
fs.mkdirSync(to, { recursive: true })
function clean(text) {
  const ids = new Map()
  const hex = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  return text
    .replace(/ \[#\w+\]/g, '')
    .replace(/\/tmp\/live-[^"\\ ]*?\/fishball\//g, '/fishball-test/fishball/')
    .replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://127.0.0.1:3000')
    .replace(/\b(t_|p_|b_|ps_|m_|ex_|block:|wake:|exchange:|session-fishball-(?:task-|project-|check-)?)([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g, (all, kind) => { if (!ids.has(all)) ids.set(all, kind + hex(ids.size + 1)); return ids.get(all) })
}
const strip = (o) => Array.isArray(o) ? o.map(strip) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'cache_control').map(([k, v]) => [k, strip(v)])) : o
const head = ({ system, tools }) => ({ system, tools })
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const isContext = (m) => m.role === 'user' && JSON.stringify(m.content).includes('describes your current session')
for (const dir of fs.readdirSync(from).filter((d) => d.startsWith('rec-') && fs.existsSync(path.join(from, d, 'out.json')))) {
  const out = strip(JSON.parse(clean(fs.readFileSync(path.join(from, dir, 'out.json'), 'utf8'))))
  if (out.turns) {
    const all = out.turns.flatMap((t) => t.bodies), end = all.at(-1)
    for (const b of all) if (!same(head(b), head(all[0])) || !same(b.messages, end.messages.slice(0, b.messages.length))) throw new Error(dir + ': a request is not a prefix of the last one')
    const series = { ...head(end), messages: end.messages, turns: out.turns.map((t) => ({ kind: t.kind, cuts: t.bodies.map((b) => b.messages.length) })) }
    fs.writeFileSync(path.join(to, dir.replace('rec-', '') + '.json'), JSON.stringify(series))
  } else {
    /** Without what the seeding left behind, which would show the model examples of tool calls: the first brief, if any, the newest context and the last message. */
    const short = (b, brief) => { const ms = b.messages, context = ms.findLast(isContext), last = ms.findLast((m) => !isContext(m)); return { ...head(b), messages: [...(brief && ms[0] !== last ? [ms[0], { role: 'assistant', content: [{ type: 'text', text: 'ok' }] }] : []), last, context] } }
    const pf = short(out.projectFind, true)
    // The owner's own request for the watch, in words only, so the find makes sense without showing a tool call.
    pf.messages.splice(2, 0, { role: 'user', content: [{ type: 'text', text: 'Node 26 正式版出了告诉我' }] }, { role: 'assistant', content: [{ type: 'text', text: '好，出了就告诉你。' }] })
    const pack = { main: short(out.main), project: short(out.project, true), projectFind: pf, task: { ...head(out.task), messages: out.task.messages }, mainRead: out.mainRead, mainCards: out.mainCards, taskRead: out.taskRead }
    fs.writeFileSync(path.join(to, dir.replace('rec-', '').replace(/-0$/, '') + '.json'), JSON.stringify(pack))
  }
}
console.log(fs.readdirSync(to).map((f) => f + ' ' + fs.statSync(path.join(to, f)).size).join('\n'))
