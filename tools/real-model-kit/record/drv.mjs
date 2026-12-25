import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
const WT = process.env.FBTEST_WT, LIVE = process.env.LIVE // set by run.sh
const { bootWorld, newHome } = await import(WT + '/dsh-fishball/packages/test-helpers/dsh-world.mjs')
const { corePackages, coreEnv } = await import(WT + '/dsh-fishball/packages/core/tests/support/core-world.mjs')
const W = WT
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(f, ms, label, step = 250) { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await f(); if (v) return v; await sleep(step) } throw new Error('timed out: ' + label) }
export const script = (calls, role) => '<<b64:' + Buffer.from(JSON.stringify({ role, calls })).toString('base64') + '>>'
export class Live {
  constructor(name, port) { this.name = name; this.port = port; this.dir = LIVE + '/out/' + name; fs.rmSync(this.dir, { recursive: true, force: true }); fs.mkdirSync(this.dir, { recursive: true }); this.modelLog = this.dir + '/model.jsonl'; fs.writeFileSync(this.modelLog, ''); this.t0 = Date.now(); this.u = 0 }
  say(...a) { const l = `[${((Date.now() - this.t0) / 1000).toFixed(1).padStart(6)}s] ` + a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); console.log(l); fs.appendFileSync(this.dir + '/run.log', l + '\n') }
  async model() { this.fake = spawn(process.execPath, [LIVE + '/fake.mjs', this.port, this.modelLog], { stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise((r) => this.fake.stdout.once('data', r)) }
  plan(word, p) { return fetch(`http://127.0.0.1:${this.port}/plan`, { method: 'POST', body: JSON.stringify({ word, ...p }) }) }
  async boot({ overlay = [], core = {}, packages, home } = {}) {
    this.home ??= home ?? newHome('live-' + this.name)
    const board = { dir: W + '/amenities/taskboard', name: 'fishball-taskboard', selected: false }
    this.h = await bootWorld(this.home, {
      packages: packages ?? corePackages([board]), extension: LIVE + '/ext.mjs',
      env: coreEnv({ profileConfig: { ...core } }),
      overlay: [
        { id: 'llm-pi-ai', disabled: false, config: { providers: { live: { api: 'anthropic-messages', baseURL: `http://127.0.0.1:${this.port}`, headers: { 'x-api-key': 'fake' }, models: [{ id: 'live-model', input: ['text'], contextWindow: 1000000, maxTokens: 4096 }] } } } },
        { id: 'agent-default-model', config: { provider: 'live', model: 'live-model' } }, ...overlay],
    })
    this.main = await this.h.call('ensure').then((x) => x.id ?? x)
    return this.h
  }
  async board() { return await until(async () => { const raw = await this.h.call('oaBoard'); return raw && (raw.global?.value ?? raw.global ?? raw.value ?? raw) }, 20000, 'board') }
  async task(id) { return (await this.board()).tasks.find((t) => t.id === id) }
  async view() { return (await this.h.request('/api/fishball-taskboard/board')).json }
  async card(id) { return (await this.view()).tasks.find((t) => t.id === id) }
  async post(route, body) { const r = await this.h.request('/api/fishball-taskboard/' + route, { method: 'POST', body }); return { status: r.status, ...r.json } }
  async tell(sessionId, calls, words = '', role) {
    const key = 'k' + (++this.u); await fetch(`http://127.0.0.1:${this.port}/plan`, { method: 'POST', body: JSON.stringify({ key, role, calls }) })
    const before = (await this.hist(sessionId)).started
    await this.h.call('oaOwnerSays', { sessionId, text: words + ' [#' + key + ']' })
    await until(async () => { const s = await this.hist(sessionId); return s.started > before && s.started === s.ended }, 60000, 'turn of ' + words, 60)
  }
  hist(sessionId) { return this.h.call('oaHistory', { sessionId }) }
  idle(sessionId) { return until(async () => { const s = await this.hist(sessionId); return s.started > 0 && s.started === s.ended && (s.live === null || s.live === 'idle') }, 60000, 'idle ' + sessionId) }
  /** New watch by the owner through the page's own route. */
  async watch(word, { everyMinutes = 1, project, prompt } = {}) {
    const before = new Set((await this.board()).tasks.map((t) => t.id))
    const r = await this.post('watch/save', { project: project ?? 'p_default', prompt: prompt ?? 'Look at ' + word, everyMinutes })
    if (r.status !== 200) throw new Error('watch/save ' + JSON.stringify(r))
    const t = (await this.board()).tasks.find((t) => !before.has(t.id)); return { word, id: t.id }
  }
  async project(name) {
    await this.tell(this.main, [{ tool: 'taskboard_project', args: { action: 'create', name, goal: 'g', criteria: 'c', background: 'b' } }])
    const p = await until(async () => (await this.board()).projects.find((p) => p.name === name && p.projectSessionStatus === 'active' && p.projectHandoff?.state === 'admitted'), 60000, 'project ' + name)
    await this.idle(p.projectSessionId); await this.idle(this.main); return { id: p.id, session: p.projectSessionId }
  }
  model_() { return fs.readFileSync(this.modelLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) }
  /** First request of each check of `word`. */
  checks(word) { return this.model_().filter((r) => r.ev === 'req' && r.kind === 'check' && r.step === 0 && (word === undefined || r.check.includes(word))) }
  told(id) { return this.model_() }
  async stop() { await this.h?.stop(); this.fake?.kill() }
  save(name, value) { fs.writeFileSync(this.dir + '/' + name, typeof value === 'string' ? value : JSON.stringify(value, null, 1)) }
}
export const rel = (t, zero) => ((t - zero) / 1000).toFixed(1)
