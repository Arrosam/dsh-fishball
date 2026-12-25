// Seconds per turn: replays recorded conversations of a main and a Project session, before the board index (base) and with it (after12).
import { ask, book, fixture, flags, secs, settings } from './lib.mjs'
const opt = flags(), RUNS = Number(opt.runs) || 1
const pick = (name, all) => (typeof opt[name] === 'string' ? opt[name].split(',') : all)
const series = pick('cards', ['10', '30']).flatMap((cards) => pick('what', ['main', 'project']).flatMap((what) => pick('variant', ['base', 'after12']).map((variant) => ({ what, cards, variant }))))
const load = (s) => fixture(`speed-${s.what}-${s.variant}-${s.cards}`)
if (opt.plan) { const n = series.map((s) => load(s).turns.flatMap((t) => t.cuts).length + 1).reduce((a, b) => a + b, 0); console.log(`${series.length} conversations x ${RUNS} runs = ${n * RUNS} requests (${series.length * 2 * RUNS} of them cold).`); process.exit() }
const cfg = settings(), log = book('speed', opt), MAX = Number(opt.tokens) || 200
/** A new first word in the system text and in the first tool: no cache of an earlier run fits, whichever of the two the model's template puts first. */
const fresh = (f) => { const id = `[test ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}] `; return { system: f.system.map((b, i) => (i ? b : { ...b, text: id + b.text })), tools: f.tools.map((t, i) => (i ? t : { ...t, description: id + t.description })) } }
let n = 0, failed = 0
for (let run = 1; run <= RUNS; run++) for (const s of series) {
  const name = `${s.what} ${s.cards} cards ${s.variant} #${run}`, key = `${s.what}|${s.cards}|${s.variant}|${run}`
  if (log.has(key)) continue
  log.late()
  const f = load(s), requests = []
  const one = async (head, cut, kind, step, cold) => {
    const got = await ask(cfg, { ...head, messages: f.messages.slice(0, cut) }, MAX), u = got.usage
    requests.push({ kind, step, cold, first: got.first, total: got.total, input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), cached: u.cache_read_input_tokens ?? null, output: u.output_tokens ?? null })
    console.log(`${++n} ${name} ${kind}.${step}${cold ? ' cold' : ''}: first ${secs(got.first)} s, all ${secs(got.total)} s, ${requests.at(-1).input} in (${u.cache_read_input_tokens ?? '?'} cached), ${u.output_tokens ?? '?'} out`)
  }
  // A conversation is one piece: after an error it starts over with a new first word, so a cold number is really cold.
  try {
    const head = fresh(f)
    for (const [i, t] of f.turns.entries()) for (const [step, cut] of t.cuts.entries()) await one(head, cut, t.kind, step + 1, i === 0 && step === 0)
    await one(fresh(f), f.messages.length, 'whole', 1, true)
    log.add({ key, ...s, run, turns: f.turns.map((t) => ({ kind: t.kind, requests: t.cuts.length })), requests })
  } catch (e) { failed++; log.error(name, e) }
}
if (failed) { console.log(`NOT COMPLETE: ${failed} conversations to do again; start the same command once more.`); process.exit(4) }
console.log('ALL DONE, results in ' + log.file)
