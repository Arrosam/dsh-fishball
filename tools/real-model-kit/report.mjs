// report.mjs [--out results]: the two result files as tables, before and after side by side.
import fs from 'node:fs'
import path from 'node:path'
import { flags, secs } from './lib.mjs'
import { CASES } from './cases.mjs'
const opt = flags(), dir = path.resolve(typeof opt.out === 'string' ? opt.out : process.env.KIT_OUT || 'results'), out = []
const rows = (name) => { const f = path.join(dir, name + '.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } }) : [] }
const say = (...x) => out.push(...x), table = (head, body) => say('| ' + head.join(' | ') + ' |', '|' + head.map(() => '---').join('|') + '|', ...body.map((r) => '| ' + r.join(' | ') + ' |'), '')
const sum = (l) => l.reduce((a, b) => a + b, 0), mid = (l) => { const s = l.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null }
const choice = rows('choice'), speed = rows('speed'), V = ['base', 'after5']
if (choice.length) {
  const cell = (id, v) => { const r = choice.filter((x) => x.id === id && x.variant === v); if (!r.length) return '-'; const c = {}; for (const x of r) c[x.verdict] = (c[x.verdict] ?? 0) + 1; return `${c.right ?? 0}/${r.length} right` + ['acceptable', 'asked', 'none', 'wrong', 'cut'].filter((k) => c[k]).map((k) => `, ${c[k]} ${k}`).join('') }
  const firsts = (id, v) => { const c = {}; for (const x of choice.filter((r) => r.id === id && r.variant === v && r.verdict !== 'right')) { const last = x.calls.findLast((k) => k.verdict)?.name ?? (x.asked ? 'asked' : 'words only'); c[last] = (c[last] ?? 0) + 1 } return Object.entries(c).map(([k, n]) => `${k} x${n}`).join(', ') || '-' }
  say('## Tool choice', '')
  table(['situation', 'wanted', '1.4.0', 'change 5', 'not right: what it did (1.4.0 / change 5)'], CASES.map((c) => [c.id, c.none ? 'no change to anything' : c.want, cell(c.id, 'base'), cell(c.id, 'after5'), firsts(c.id, 'base') + ' / ' + firsts(c.id, 'after5')]))
  const total = (none, v, ok) => { const r = choice.filter((x) => x.variant === v && !!CASES.find((c) => c.id === x.id)?.none === none); return r.length ? `${r.filter((x) => ok.includes(x.verdict)).length}/${r.length}` : '-' }
  table(['all', '1.4.0', 'change 5'], [['a tool was needed: right', ...V.map((v) => total(false, v, ['right']))], ['a tool was needed: right or acceptable', ...V.map((v) => total(false, v, ['right', 'acceptable']))], ['no tool was needed: right', ...V.map((v) => total(true, v, ['right']))],
    ...[['required fields missing', 'missing'], ['lists sent as text', 'asText'], ['tools that do not exist', 'unknown'], ['unreadable arguments', 'broken']].map(([t, k]) => [t, ...V.map((v) => sum(choice.filter((x) => x.variant === v).map((x) => x.bad[k])))]),
    ['requests per conversation, mean', ...V.map((v) => { const r = choice.filter((x) => x.variant === v); return r.length ? (sum(r.map((x) => x.steps)) / r.length).toFixed(1) : '-' })]])
}
if (speed.length) {
  const S = ['base', 'after12'], label = { main: 'main', project: 'Project' }
  // A turn = its requests one after the other; the first turn holds the cold request and is listed by itself.
  const turns = (what, cards, v) => speed.filter((r) => r.what === what && r.cards === cards && r.variant === v).flatMap((r) => { let at = 0; return r.turns.map((t) => { const q = r.requests.slice(at, at += t.requests); return { kind: q[0].cold ? 'first' : t.kind, first: q[0].first, total: sum(q.map((x) => x.total)), wait: sum(q.map((x) => x.first)) } }) })
  const whole = (what, cards, v) => speed.filter((r) => r.what === what && r.cards === cards && r.variant === v).map((r) => r.requests.at(-1))
  const groups = [...new Set(speed.map((r) => r.what + '|' + r.cards))].map((g) => g.split('|'))
  say('## Seconds per turn (middle value; before = d37b47ae, whole cards in every board read; after = 1.4.0, the board read is an index)', '')
  table(['session', 'open cards', 'turn', 'first token, before', 'after', 'reading in the whole turn, before', 'after', 'whole turn, before', 'after'], groups.flatMap(([w, c]) => ['chat', 'update', 'read'].map((k) => { const x = S.map((v) => turns(w, c, v).filter((t) => t.kind === k)); return [label[w], c, k, ...x.map((l) => secs(mid(l.map((t) => t.first)))), ...x.map((l) => secs(mid(l.map((t) => t.wait)))), ...x.map((l) => secs(mid(l.map((t) => t.total))))] })))
  say('Nothing in the cache (first message after a restart, or the cache was dropped):', '')
  table(['session', 'open cards', 'short conversation, before', 'after', 'end of the conversation, before', 'after', 'tokens then, before', 'after'], groups.map(([w, c]) => [label[w], c, ...S.map((v) => secs(mid(turns(w, c, v).filter((t) => t.kind === 'first').map((t) => t.first)))), ...S.map((v) => secs(mid(whole(w, c, v).map((q) => q.first)))), ...S.map((v) => mid(whole(w, c, v).map((q) => q.input)) ?? '-')]))
  const q = speed.flatMap((r) => r.requests), rate = (l) => { const x = l.filter((r) => r.total > r.first && r.output > 1); return x.length ? (sum(x.map((r) => r.output)) / sum(x.map((r) => r.total - r.first)) * 1000).toFixed(0) : '-' }
  const cold = q.filter((r) => r.cold && r.input && r.first)
  say(`Reading without cache: ${cold.length ? Math.round(sum(cold.map((r) => r.input)) / sum(cold.map((r) => r.first)) * 1000) : '-'} tokens per second. Writing: ${rate(q)} tokens per second. ${q.some((r) => r.cached) ? 'The server reports cached tokens.' : 'The server reports no cached tokens; warm and cold differ only in the seconds.'}`, '')
}
if (!out.length) { console.log('No results in ' + dir); process.exit(1) }
fs.writeFileSync(path.join(dir, 'report.md'), out.join('\n')); console.log(out.join('\n'))
