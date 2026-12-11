/**
 * TUNNEL-WIRE: token-first item 3 wired in a real DSH (connector-world; the lead's R7, 2026-12-11). cloudflared is
 * always a fake: a shell script in an own OS temp folder that records each start ("<pid> <args>") in a marker file and,
 * in the ready world, prints a quick-tunnel hostname line and the connected line to stderr and stays alive.
 *
 * Use Case, one flow per world and SDK (booting DSH is slow), observed by Equivalence Partitioning on its outcomes:
 * - ready world (phone.cloudflared = the fake): before any phone entry the state's phone block is off and nothing ran;
 *   POST phone/qr with a new token makes it a phone entry and starts the fake as a quick tunnel; the tunnel becomes
 *   ready with the fake's hostname and phone/qr answers the QR; the door (its port from the fake's --url) redeems the
 *   ticket with the tunnel Host and a cf-connecting-ip and pairs "Fishball Mobile"; DSH's own listener serves no
 *   ticket; the door refuses other paths and other Hosts; wrong values are not-exposable; bad bodies bad-body; and
 *   last, switching the phone entry Off stops the fake and the state goes off.
 * - missing world (phone.cloudflared = a path that does not exist): failed / cloudflared-missing, retried.
 * Rows of one world run in registration order on its one boot.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after } from 'node:test'
import { BUDGET, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { saveTokens, tokensOf } from 'dsh-connector-test-helpers/connector-world/steps'
import { rawRequest, scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { until } from 'dsh-connector-test-helpers/wait'
import { HTTP, PAIRING, PATHS, PHONE_QR, PHONE_SETTINGS, REDEEM, TUNNEL_OFF, TUNNEL_REASON, TUNNEL_STATE, WIRE } from './constants.mjs'
import { tokenValue } from './fakes.mjs'

const ID = Object.freeze({ ready: 'TUNNEL-WIRE-UC-01', missing: 'TUNNEL-WIRE-UC-02' })
const T = { timeout: BUDGET.testMs }
const CLOUDFLARED = 'cloudflared'
/**
 * Fixture: the fake cloudflared and what it prints; a caller's cf-connecting-ip; the door's request headers. The fake,
 * the boot and the request helpers are exported for tunnel-life-wire-cases.mjs (the independent rows, stage 5).
 */
export const FAKE = Object.freeze({
  prefix: 'fbtest-quick-tunnel-',
  program: 'cloudflared',
  marker: 'started.log',
  hostname: 'fbtest-x.trycloudflare.com',
  mode: 0o755,
  script: (marker, hostname) => '#!/bin/sh\n'
    + 'echo "$$ $*" >> "' + marker + '"\n'
    + 'echo "2026-12-11T00:00:00Z INF |  https://' + hostname + '  |" >&2\n'
    + 'echo "2026-12-11T00:00:01Z INF Registered tunnel connection connIndex=0 location=fbtest" >&2\n'
    + 'exec sleep 600\n',
})
export const CALLER_IP = '203.0.113.7'
const CF_HEADER = 'cf-connecting-ip'
export const ARG = Object.freeze({ url: '--url', config: '--config', run: 'run', service: /^http:\/\/127\.0\.0\.1:(\d+)$/ })
export const STATUS = Object.freeze({ ok: 200, badRequest: 400, forbidden: 403, notFound: 404 })
const SVG = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b/

const made = []
const pids = new Set()
after(() => {
  // Only processes this file's fake recorded, and only folders it made under the OS temp dir.
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }
  for (const dir of made) {
    if ((path.dirname(dir) === fs.realpathSync(os.tmpdir()) || path.dirname(dir) === os.tmpdir()) && path.basename(dir).startsWith(FAKE.prefix)) fs.rmSync(dir, { recursive: true, force: true })
  }
})

/** The fake's starts: [{pid, args}] (none before the first start). */
export function startsOf(marker) {
  if (!fs.existsSync(marker)) return []
  return fs.readFileSync(marker, 'utf8').trim().split('\n').filter(Boolean).map((line) => {
    const [pid, ...args] = line.split(' ')
    pids.add(Number(pid))
    return { pid: Number(pid), args }
  })
}
export const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const stateOf = async (w) => (await w.owner(HTTP.get, SURFACE.route.state)).json
export const phoneOf = async (w) => (await stateOf(w))?.[PHONE_SETTINGS.stateKey]
export const qr = (w, body) => w.owner(HTTP.post, PHONE_QR.path, body)
export const eventually = (predicate) => until(predicate, BUDGET.readyMs, BUDGET.pollMs)
export const entryOf = async (w, key) => (await stateOf(w)).entries.find((e) => e.key === key)
/** A token made with the owner's New token. */
export async function created(w, label) {
  const r = await w.owner(HTTP.post, SURFACE.route.create, { label })
  assert.equal(r.json?.ok, true, 'harness: no token was created: ' + r.text)
  return r.json
}
/** One request to the door on `port`: Host and cf-connecting-ip as given. */
export const door = (port, { path: target, host = FAKE.hostname, headers = {}, body }) => rawRequest({ port, host, method: HTTP.post, path: target, headers: { [CF_HEADER]: CALLER_IP, ...headers }, body })
export const ticketForm = (clientId, secret) => new URLSearchParams({ [REDEEM.clientId]: clientId, [REDEEM.clientSecret]: secret }).toString()

const worlds = new Map()
/** Boots `label` with phone.cloudflared = `program(dir)`, once per SDK. */
export function boot(sdk, label, program) {
  const key = sdk + '/' + label
  if (!worlds.has(key)) {
    worlds.set(key, (async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), FAKE.prefix))
      made.push(dir)
      const marker = path.join(dir, FAKE.marker)
      const w = await scenario(sdk, label, { rowConfig: () => ({ approval: { port: 0 }, [PHONE_SETTINGS.section]: { [CLOUDFLARED]: program(dir, marker) } }) })
      return { w, dir, marker }
    })())
  }
  return worlds.get(key)
}

const readySetups = new Map()
/** The ready world's flow up to a ready tunnel: state before, a token, phone/qr until the QR. */
function readyFlow(sdk) {
  if (!readySetups.has(sdk)) {
    readySetups.set(sdk, (async () => {
      const { w, marker } = await boot(sdk, 'tunnel-ready', (dir, m) => {
        const program = path.join(dir, FAKE.program)
        fs.writeFileSync(program, FAKE.script(m, FAKE.hostname), { mode: FAKE.mode })
        return program
      })
      await new Promise((resolve) => setTimeout(resolve, BUDGET.quietMs))
      const before = { phone: await phoneOf(w), starts: startsOf(marker) }
      const token = await created(w, 'fbtest phone')
      const first = await qr(w, { entryKey: token.entryKey, value: token.value })
      const ready = await eventually(async () => (await phoneOf(w))?.tunnel?.state === TUNNEL_STATE.ready)
      assert.ok(ready, 'harness: the tunnel never became ready: ' + JSON.stringify(await phoneOf(w)) + ' starts ' + JSON.stringify(startsOf(marker)))
      const readyPhone = await phoneOf(w)
      const second = await qr(w, { entryKey: token.entryKey, value: token.value })
      const [start] = startsOf(marker)
      const service = start?.args[start.args.indexOf(ARG.url) + 1]
      const port = Number(ARG.service.exec(service ?? '')?.[1])
      return { w, marker, before, token, first, readyPhone, second, start, port }
    })())
  }
  return readySetups.get(sdk)
}

export function registerTunnelWireCases(sdk, counter) {
  const row = (part, title, fn) => counter.test(sdk, ID.ready, part, title, T, async () => fn(await readyFlow(sdk)))
  row('off before a phone entry', 'before any phone entry: GET state has phone {tunnel: off, cloudflaredSet: true} and the fake never ran', async ({ before }) => {
    assert.deepEqual(before.phone, { tunnel: { ...TUNNEL_OFF }, cloudflaredSet: true })
    assert.deepEqual(before.starts, [])
  })
  row('phone/qr exposes', 'POST phone/qr with a new token\'s {entryKey, value} → 200 ok; the entry now reads phone: true', async ({ w, first, token }) => {
    assert.equal(first.status, STATUS.ok, first.text)
    assert.equal(first.json?.ok, true, first.text)
    assert.equal((await entryOf(w, token.entryKey))?.[PHONE_SETTINGS.entryKey], true)
  })
  row('quick tunnel', 'the fake is started once with --url http://127.0.0.1:<port> and --config <file>, and without run', async ({ marker, start, port }) => {
    assert.equal(startsOf(marker).length, 1, 'starts: ' + JSON.stringify(startsOf(marker)))
    assert.ok(Number.isInteger(port) && port > 0, 'no --url http://127.0.0.1:<port>: ' + start.args.join(' '))
    const config = start.args[start.args.indexOf(ARG.config) + 1]
    assert.ok(start.args.includes(ARG.config) && typeof config === 'string' && path.isAbsolute(config), 'no --config <file>: ' + start.args.join(' '))
    assert.equal(start.args.includes(ARG.run), false)
  })
  row('ready', 'the fake\'s two stderr lines make the tunnel ready with its hostname: {ready, null, fbtest-x.trycloudflare.com, since, restarts}', async ({ readyPhone }) => {
    const t = readyPhone.tunnel
    assert.deepEqual([t.state, t.reason, t.hostname, typeof t.since, Number.isInteger(t.restarts)], [TUNNEL_STATE.ready, null, FAKE.hostname, 'number', true], JSON.stringify(t))
    assert.equal(readyPhone.cloudflaredSet, true)
  })
  row('phone/qr ready', 'phone/qr once ready → 200 {ok, ready: true, svg, mcpUrl: https://fbtest-x.trycloudflare.com/api/agent/mcp, hostname, dshName}', async ({ second }) => {
    assert.equal(second.status, STATUS.ok, second.text)
    const a = second.json
    assert.deepEqual([a?.ok, a?.ready, a?.mcpUrl, a?.hostname, typeof a?.dshName], [true, true, 'https://' + FAKE.hostname + PATHS.mcp, FAKE.hostname, 'string'], second.text.slice(0, 300))
    assert.match(a.svg, SVG)
  })
  row('ticket on the door', 'the door redeems the ticket (Host = tunnel host, cf-connecting-ip, fbm- id, the value) → 200 with mcp_url https://fbtest-x.trycloudflare.com/api/agent/mcp; the entry is paired as Fishball Mobile', async ({ w, port, token }) => {
    const appId = 'fbm-' + randomBytes(8).toString('hex')
    const res = await door(port, { path: PATHS.ticket, headers: { [HTTP.contentType]: HTTP.form }, body: ticketForm(appId, token.value) })
    assert.equal(res.status, STATUS.ok, res.text)
    assert.deepEqual([res.json?.client_id, res.json?.mcp_url], [appId, 'https://' + FAKE.hostname + PATHS.mcp])
    const entry = await entryOf(w, token.entryKey)
    assert.deepEqual([entry?.id, entry?.name], [appId, PAIRING.label], JSON.stringify(entry))
  })
  row('no ticket on DSH', 'the same ticket request on DSH\'s own listener answers as an unregistered path (no token answer)', async ({ w, token }) => {
    const form = { [HTTP.contentType]: HTTP.form }
    const body = ticketForm('fbm-' + randomBytes(8).toString('hex'), token.value)
    const ticket = await w.raw(HTTP.post, PATHS.ticket, { headers: form, body })
    const control = await w.raw(HTTP.post, WIRE.unregisteredPath, { headers: form, body })
    assert.deepEqual([ticket.status, ticket.json?.access_token, ticket.json?.mcp_url], [control.status, undefined, undefined], ticket.status + ' ' + ticket.text)
    assert.notEqual(ticket.status, STATUS.ok)
  })
  row('door refusals', 'the door: any other path → 404 (the settings state route among them); the ticket path with another Host → 403', async ({ port }) => {
    for (const p of [SURFACE.route.state, PHONE_QR.path, '/api/agent/oauth/authorize']) assert.equal((await door(port, { path: p, body: '' })).status, STATUS.notFound, p)
    assert.equal((await door(port, { path: PATHS.ticket, host: 'evil.example', headers: { [HTTP.contentType]: HTTP.form }, body: '' })).status, STATUS.forbidden)
  })
  row('not exposable', 'phone/qr with another entry\'s value, or with a wrong value → 409 {ok: false, code: not-exposable}', async ({ w, token }) => {
    const other = await created(w, 'fbtest ordinary')
    for (const body of [{ entryKey: token.entryKey, value: other.value }, { entryKey: other.entryKey, value: tokenValue() }]) {
      const res = await qr(w, body)
      assert.deepEqual([res.status, res.json], [PHONE_QR.conflict, { ok: false, code: PHONE_QR.notExposable }], res.text)
    }
  })
  row('bad bodies', 'phone/qr with a body that is not exactly {entryKey, value} of strings → 400 bad-body', async ({ w, token }) => {
    for (const body of ['{', JSON.stringify([token.entryKey, token.value]), JSON.stringify({ entryKey: token.entryKey }), JSON.stringify({ entryKey: token.entryKey, value: token.value, x: 1 }), JSON.stringify({ entryKey: 1, value: token.value })]) {
      const res = await qr(w, body)
      assert.deepEqual([res.status, res.json], [STATUS.badRequest, { ok: false, code: 'bad-body' }], body + ' → ' + res.text)
    }
  })
  // Last on purpose: it ends the tunnel this world's other rows use.
  row('Off stops it', 'switching the phone entry Off (a token-list write) stops the fake cloudflared and the state\'s tunnel goes off', async ({ w, marker, token }) => {
    const [start] = startsOf(marker)
    assert.ok(alive(start.pid), 'harness: the fake is not running before the switch')
    const list = await tokensOf(w)
    assert.equal((await saveTokens(w, list.map((i) => (i.key === token.entryKey ? { ...i, enabled: false } : i)))).ok, true)
    assert.ok(await eventually(async () => (await phoneOf(w))?.tunnel?.state === TUNNEL_STATE.off), 'not off: ' + JSON.stringify(await phoneOf(w)))
    assert.ok(await eventually(() => !alive(start.pid)), 'the fake cloudflared still runs')
  })

  // ---------------------------------------------------------------- cloudflared missing
  const missing = () => boot(sdk, 'tunnel-missing', (dir) => path.join(dir, 'fbtest-no-such-folder', FAKE.program))
  const missingFlow = new Map()
  const flow = () => {
    if (!missingFlow.has(sdk)) {
      missingFlow.set(sdk, (async () => {
        const { w } = await missing()
        const token = await created(w, 'fbtest phone missing')
        const answer = await qr(w, { entryKey: token.entryKey, value: token.value })
        return { w, answer }
      })())
    }
    return missingFlow.get(sdk)
  }
  counter.test(sdk, ID.missing, 'failed', 'phone.cloudflared names a program that does not exist: phone/qr → 200 ok, not ready; the tunnel becomes failed / cloudflared-missing', T, async () => {
    const { w, answer } = await flow()
    assert.deepEqual([answer.status, answer.json?.ok, answer.json?.ready], [STATUS.ok, true, false], answer.text)
    const seen = await until(async () => { const t = (await phoneOf(w))?.tunnel; return t?.state === TUNNEL_STATE.failed && t.reason === TUNNEL_REASON.missing ? t : undefined }, BUDGET.readyMs, BUDGET.pollMs / 2)
    assert.ok(seen, 'never failed / cloudflared-missing: ' + JSON.stringify(await phoneOf(w)))
    assert.deepEqual([seen.hostname, seen.since], [null, null])
  })
  counter.test(sdk, ID.missing, 'keeps retrying', 'with the program still missing, restarts keeps growing and the reason stays cloudflared-missing', T, async () => {
    const { w } = await flow()
    const first = (await phoneOf(w)).tunnel.restarts
    const grown = await eventually(async () => { const t = (await phoneOf(w)).tunnel; return t.restarts > first ? t : undefined })
    assert.ok(grown, 'restarts stayed ' + first)
    assert.equal(grown.reason, TUNNEL_REASON.missing)
  })
}
