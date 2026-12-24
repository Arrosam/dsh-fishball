// Which tool does the model pick? Same situations with the tool texts of 1.4.0 (base) and with change 5 (after5).
import { ask, asSent, book, fixture, flags, secs, settings } from './lib.mjs'
import { CASES, asText, kindOf, missing } from './cases.mjs'
const opt = flags(), RUNS = Number(opt.runs) || 5, STEPS = 6
const only = typeof opt.only === 'string' ? opt.only.split(',') : null
const variants = typeof opt.variant === 'string' ? [opt.variant] : ['base', 'after5']
const cases = CASES.filter((c) => !only || only.includes(c.id))
const roles = ['main', 'project', 'projectFind', 'task']
if (opt.plan) { console.log(`${cases.length} situations x ${variants.length} versions x ${RUNS} runs = ${cases.length * variants.length * RUNS} conversations of 1 to ${STEPS} requests, usually 1 to 3.`); process.exit() }
const cfg = settings(), log = book('choice', opt)
const packs = Object.fromEntries(variants.map((v) => [v, fixture('choice-' + v)]))
/** What Fishball would answer. Only look-ups come back here; the run ends at the first call that changes something. */
function answer(pack, role, name, a) {
  if (name === 'taskboard_read' && role === 'main') { let ids = a.taskIds; if (typeof ids === 'string') try { ids = JSON.parse(ids) } catch { ids = [ids] } return ids === undefined ? pack.mainRead : { ...pack.mainCards, tasks: pack.mainCards.tasks.filter((t) => ids.includes(t.id)) } }
  if (name === 'taskboard_read') return JSON.parse(JSON.stringify(pack[role].messages.at(-1).content).match(/(\{\\"project\\":.*\})\\n<\/system-reminder>/)[1].replaceAll('\\"', '"').replaceAll('\\\\', '\\'))
  if (name === 'taskboard_read_own') return pack.taskRead
  if (name === 'message_user') return { shown: true }
  if (kindOf(name, a) === 'ask') return { ok: true, cardId: 'card_1', status: 'waiting' }
  if (name === 'taskboard_procedure') return { ok: true, procedures: [] }
  if (name === 'own_schedule_list') return { ok: true, schedules: [], total: 0 }
  if (name === 'private_skill_list') return { ok: true, skills: [] }
  if (name === 'taskboard_project_search') return { ok: true, projects: pack.mainRead.projects, tasks: [] }
  if (name === 'bash') return '(no output)'
  return { ok: false, error: 'not-found' }
}
const verdictOf = (calls) => ['wrong', 'right', 'acceptable'].find((v) => calls.some((c) => c.verdict === v))
async function run(c, variant, r) {
  const pack = packs[variant], start = pack[c.role], known = new Set(start.tools.map((t) => t.name))
  const ids = { export: pack.mainRead.tasks[0].id, notes: pack.mainRead.tasks[1].id }
  const messages = JSON.parse(JSON.stringify(start.messages).replace('[[LINE]]', c.line ?? '')), from = messages.length
  const row = { key: `${variant}|${c.id}|${r}`, variant, id: c.id, role: c.role, run: r, verdict: null, calls: [], answers: [], asked: false, steps: 0, first: [], total: [], usage: [] }
  const bad = { missing: 0, asText: 0, unknown: 0, broken: 0 }
  for (; row.steps < STEPS && row.verdict === null; ) {
    const got = await ask(cfg, { system: start.system, tools: start.tools, messages }, 4096)
    row.steps++; row.first.push(got.first); row.total.push(got.total); row.usage.push(got.usage); row.stop = got.stop
    messages.push({ role: 'assistant', content: asSent(got.content) }); row.answers.push(got.content)
    const uses = got.content.filter((b) => b.type === 'tool_use'), calls = uses.map((u) => {
      const a = u.input ?? {}, kind = kindOf(u.name, a), call = { name: u.name, kind, args: a }
      if (!known.has(u.name)) { bad.unknown++; call.unknown = true } else if (u.broken) { bad.broken++; call.broken = true } else {
        bad.missing += missing(u.name, a).length; bad.asText += asText(a).length
        if (kind === 'ask') row.asked = true
        else if (u.name === c.goal) call.verdict = 'right'
        else if (kind === 'change') call.verdict = c.none ? 'wrong' : c.quiet?.includes(u.name) ? undefined : c.judge(u.name, a, ids)
      }
      return call
    })
    row.calls.push(...calls)
    row.verdict = verdictOf(calls) ?? null
    if (row.verdict === null && !uses.length) row.verdict = got.stop === 'max_tokens' ? 'cut' : row.asked ? 'asked' : c.none ? 'right' : 'none'
    if (row.verdict === null) messages.push({ role: 'user', content: uses.map((u, i) => { const x = calls[i].unknown ? { ok: false, error: 'unknown tool' } : calls[i].broken ? { ok: false, error: 'the arguments are not JSON' } : calls[i].kind === 'change' ? { ok: true } : answer(pack, c.role, u.name, u.input ?? {}); return { type: 'tool_result', tool_use_id: u.id, content: typeof x === 'string' ? x : JSON.stringify(x), is_error: x.ok === false } }) })
  }
  row.verdict ??= row.asked ? 'asked' : 'none'
  return { ...row, bad, conversation: messages.slice(from) }
}
const todo = variants.flatMap((variant) => roles.flatMap((role) => cases.filter((c) => c.role === role).flatMap((c) => Array.from({ length: RUNS }, (_, r) => ({ c, variant, r: r + 1 }))))).filter((x) => !log.has(`${x.variant}|${x.c.id}|${x.r}`))
console.log(`${todo.length} conversations to go, results in ${log.file}`)
let n = 0, failed = 0
for (const { c, variant, r } of todo) {
  log.late()
  try { const row = await run(c, variant, r); log.add(row); console.log(`${++n}/${todo.length} ${variant} ${c.id} #${r}: ${row.verdict} (${row.calls.map((x) => x.name).join(' > ') || 'words only'}) ${secs(row.total.reduce((a, b) => a + b, 0))} s`) } catch (e) { failed++; log.error(`${variant} ${c.id} #${r}`, e) }
}
if (failed) { console.log(`NOT COMPLETE: ${failed} to do again; start the same command once more.`); process.exit(4) }
console.log('ALL DONE')
