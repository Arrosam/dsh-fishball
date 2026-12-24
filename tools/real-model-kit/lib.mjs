// Shared: settings, one streamed request, saved results. Node only, no packages, no DSH.
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const fixture = (name) => JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', name + '.json'), 'utf8'))
const fail = (text) => { console.error(text); process.exit(2) }

/** `--name value` and `--name`. */
export function flags(argv = process.argv.slice(2)) {
  const out = {}
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[++i]
  return out
}

/** `file` or `file#dot.path` inside a JSON file: read only, never written back or shown. */
function secretFrom(spec) {
  const at = spec.lastIndexOf('#'), file = at < 0 ? spec : spec.slice(0, at)
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { fail('KIT_KEY_FILE cannot be read.') }
  if (at < 0) return text.trim()
  let value
  try { value = spec.slice(at + 1).split('.').reduce((o, k) => o?.[k], JSON.parse(text)) } catch { fail('KIT_KEY_FILE is not JSON.') }
  return typeof value === 'string' ? value : fail('KIT_KEY_FILE: nothing at that dot path.')
}

/** Everything comes from KIT_* only, so no other key on the machine is ever used by accident. */
export function settings() {
  const e = process.env
  if (!e.KIT_BASE_URL || !e.KIT_MODEL) fail('Set KIT_BASE_URL and KIT_MODEL (README.md).')
  let base
  try { base = new URL(e.KIT_BASE_URL) } catch { fail('KIT_BASE_URL is not an address.') }
  if (/(^|\.)(anthropic|claude|openai)\.com$/.test(base.hostname)) fail('This kit is for a local model only.')
  if (base.username || base.password || base.search) fail('KIT_BASE_URL must hold no key.')
  const p = base.pathname.replace(/\/+$/, '')
  base.pathname = p.endsWith('/v1') ? p + '/messages' : p.endsWith('/messages') ? p : p + '/v1/messages'
  const key = e.KIT_KEY || (e.KIT_KEY_FILE ? secretFrom(e.KIT_KEY_FILE) : '')
  let extra = {}
  if (e.KIT_EXTRA) try { extra = JSON.parse(e.KIT_EXTRA) } catch { fail('KIT_EXTRA is not JSON.') }
  return { url: base, model: e.KIT_MODEL, key, auth: e.KIT_AUTH === 'bearer' ? 'bearer' : 'x-api-key', extra, maxTokens: Number(e.KIT_MAX_TOKENS) || undefined, timeoutMs: (Number(e.KIT_TIMEOUT_S) || 900) * 1000 }
}

const mark = { cache_control: { type: 'ephemeral' } }
/** The same three cache marks as DSH: last system block, last tool, last block of the last user message. */
function marked({ system, tools, messages }) {
  const last = (list) => list.map((x, i) => (i === list.length - 1 ? { ...x, ...mark } : x))
  const at = messages.findLastIndex((m) => m.role === 'user')
  return { system: last(system), tools: last(tools), messages: messages.map((m, i) => (i === at && Array.isArray(m.content) ? { ...m, content: last(m.content) } : m)) }
}

/** One request. Times in ms from sending: `first` = first content of any kind, `total` = end. Throws an Error with no key in it. */
export function ask(cfg, request, maxTokens) {
  const body = JSON.stringify({ model: cfg.model, max_tokens: cfg.maxTokens ?? maxTokens, stream: true, ...cfg.extra, ...marked(request) })
  const hide = (text) => { const t = String(text); return (cfg.key ? t.split(cfg.key).join('[key]') : t).slice(0, 500) }
  const auth = !cfg.key ? {} : cfg.auth === 'bearer' ? { authorization: 'Bearer ' + cfg.key } : { 'x-api-key': cfg.key }
  return new Promise((resolve, reject) => {
    const start = performance.now(), ms = () => Math.round(performance.now() - start)
    const out = { first: null, firstOpen: null, total: null, usage: {}, stop: null, content: [] }
    const bad = (why) => { clearTimeout(timer); req.destroy(); reject(new Error(hide(why))) }
    const req = (cfg.url.protocol === 'https:' ? https : http).request(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'anthropic-version': '2023-06-01', 'content-length': Buffer.byteLength(body), ...auth } }, (res) => {
      res.setEncoding('utf8')
      if (res.statusCode !== 200) { let text = ''; res.on('data', (d) => { text += d }); res.on('end', () => bad(`HTTP ${res.statusCode} ${text}`)); return }
      let rest = '', ended = false
      const event = (e) => {
        if (e.type === 'message_start') Object.assign(out.usage, e.message?.usage)
        else if (e.type === 'content_block_start') { out.firstOpen ??= ms(); out.content[e.index] = { ...e.content_block, ...(e.content_block.type === 'tool_use' ? { json: '' } : {}) } }
        else if (e.type === 'content_block_delta') {
          out.first ??= ms()
          const b = out.content[e.index], d = e.delta
          if (d.type === 'text_delta') b.text = (b.text ?? '') + d.text
          else if (d.type === 'thinking_delta') b.thinking = (b.thinking ?? '') + d.thinking
          else if (d.type === 'signature_delta') b.signature = (b.signature ?? '') + d.signature
          else if (d.type === 'input_json_delta') b.json += d.partial_json
        } else if (e.type === 'message_delta') { Object.assign(out.usage, e.usage); out.stop = e.delta?.stop_reason ?? out.stop }
        else if (e.type === 'message_stop') ended = true
        else if (e.type === 'error') bad('stream error ' + JSON.stringify(e.error))
      }
      res.on('data', (d) => {
        rest += d
        const lines = rest.split('\n'); rest = lines.pop()
        for (const line of lines) if (line.startsWith('data:')) { const t = line.slice(5).trim(); if (!t || t === '[DONE]') continue; try { event(JSON.parse(t)) } catch (e) { return bad('unreadable stream: ' + e.message) } }
      })
      res.on('error', (e) => bad(e.message))
      res.on('end', () => {
        clearTimeout(timer); out.total = ms(); out.first ??= out.firstOpen
        if (!ended && !out.stop) return bad('the stream ended early')
        out.content = out.content.filter(Boolean).map(({ json, ...b }) => { if (json === undefined) return b; let input = b.input ?? {}, broken; if (json) try { input = JSON.parse(json) } catch { broken = json; input = {} } return { ...b, input, ...(broken ? { broken } : {}) } })
        resolve(out)
      })
    })
    const timer = setTimeout(() => bad(`no answer in ${cfg.timeoutMs / 1000} s`), cfg.timeoutMs)
    req.on('error', (e) => bad(e.code ?? e.message))
    req.end(body)
  })
}

/** Appends one JSON line per finished piece; a second start skips what is there. Stops after 3 errors in a row or at --minutes. */
export function book(name, opt) {
  const dir = path.resolve(typeof opt.out === 'string' ? opt.out : process.env.KIT_OUT || 'results'), file = path.join(dir, name + '.jsonl')
  fs.mkdirSync(dir, { recursive: true })
  const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } }) : []
  // A line cut off by an ended process is left behind; the next one starts on its own line.
  if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').endsWith('\n')) fs.appendFileSync(file, '\n')
  const done = new Set(rows.map((r) => r.key)), until = opt.minutes ? Date.now() + Number(opt.minutes) * 60000 : Infinity
  let errors = 0
  return {
    file, rows, has: (key) => done.has(key),
    add: (row) => { errors = 0; rows.push(row); done.add(row.key); fs.appendFileSync(file, JSON.stringify(row) + '\n') },
    /** Errors are shown and never saved as results, so the piece is done again next time. */
    error: (key, e) => { console.log(`  ERROR ${key}: ${e.message}`); if (++errors >= 3) { console.log('Three errors in a row: stopped. Nothing was started, stopped or changed on the server.'); process.exit(1) } },
    /** Between two pieces: ends the run with exit code 3 when --minutes are over. */
    late: () => { if (Date.now() > until) { console.log('TIME IS UP: start the same command again to go on.'); process.exit(3) } },
  }
}
/** An answer as DSH sends it back in the next request: thinking without a signature goes back as plain text. */
export const asSent = (content) => content.flatMap(({ broken, ...b }) => (b.type !== 'thinking' || b.signature ? [b] : b.thinking?.trim() ? [{ type: 'text', text: b.thinking }] : [])).filter((b) => b.type !== 'text' || b.text)
export const secs = (ms) => (ms === null || ms === undefined ? '-' : (ms / 1000).toFixed(1))
