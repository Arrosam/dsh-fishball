/**
 * CHAIN3 (independent rows, stage 5 testing, 2026-12-11): what the internet side can reach follows the cloudflared run.
 * createPhone over the real quick-tunnel supervisor and the real tunnel door (ARCH §3.5 rules 1–2, §3.6, §3.7);
 * cloudflared and the clock are fakes (fakes.mjs), the door is a real loopback server reached with raw HTTP. The rows
 * above each module test it alone over fakes of the others; these join them.
 *
 * State Transition (the door's answer to the tunnel Host as the run goes): starting (no hostname → 403) → ready at h
 * (h passes) → the child crashes (h → 403 at once) → restarted on the same door port, ready at h' (h → 403, h' passes);
 * last phone entry Off (cloudflared stopped, the door closed: no connection) → On (a new run on the reopened door);
 * a second phone entry and a token edit while ready (no restart, the hostname kept).
 * Level: integration of src/phone (createPhone, createTunnel, createTunnelDoor, createRequestMarks).
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { settle } from 'dsh-connector-test-helpers/wait'
import { DOOR, PATHS, QUICK_TUNNEL as Q, TUNNEL_FIXTURE as F, TUNNEL_STATE } from './constants.mjs'
import { FakePhoneTokens, tunnelDeps } from './fakes.mjs'
import { rawExchange } from './raw-http.mjs'
import { item3Module } from './subject.mjs'
import { LINE } from './tunnel-cases.mjs'

const ID = 'CHAIN3-ST-01'
/** Fixture: the stand-in MCP handler's answer and a caller's address. */
const HANDLER = Object.freeze({ status: 200, body: 'fbtest-chain-handler' })
const CALLER = '203.0.113.9'
const STATUS = Object.freeze({ forbidden: 403 })
const SERVICE_PORT = /:(\d+)$/

/** The door port a spawn's --url names (its last argument). */
const portOf = (spawn) => Number(SERVICE_PORT.exec(spawn.args.at(-1))?.[1])
/** One POST to the door's MCP path as cloudflared forwards it: Host = `host`, the edge's caller address. */
const ask = (port, host) => rawExchange(port, { target: PATHS.mcp, headers: [['Host', host], [DOOR.callerHeader, CALLER]] })
/** Whether a TCP connection to the door port is accepted. */
const accepts = (port) => new Promise((resolve) => {
  const socket = net.connect(port, DOOR.listenHost, () => { socket.destroy(); resolve(true) })
  socket.on('error', () => resolve(false))
})

/** createPhone with one enabled phone entry, the real supervisor (fake spawn, files, clock) and the real door. */
async function chainWorld(t, sdk) {
  const mod = await item3Module(sdk)
  const env = tunnelDeps()
  env.tokens = new FakePhoneTokens()
  env.tokens.add({ phone: true })
  const tunnel = mod.createTunnel(env.deps)
  let phone
  const routes = new Map([[PATHS.mcp, (req, res) => { res.writeHead(HANDLER.status); res.end(HANDLER.body) }]])
  env.door = mod.createTunnelDoor({ createServer: http.createServer, routes, marks: mod.createRequestMarks(), hostname: () => phone.hostname() })
  phone = mod.createPhone({
    tokens: env.tokens, isPaired: () => false, readSettings: () => ({ phone: { cloudflared: F.program } }), tunnel, door: env.door,
    renderer: async () => async () => F.svg, dshName: () => F.dshName, timers: env.time.timers,
  })
  env.phone = phone
  env.child = () => env.processes.last
  env.say = async (...chunks) => { for (const c of chunks) await env.child().say(c) }
  /** Every live fake child exits when signalled (the supervisor waits on it). */
  env.exitSignalled = async () => { for (const s of env.processes.spawns) if (s.child && !s.child.exited && s.child.signals.length > 0) await s.child.exit(null, s.child.signals.at(-1)) }
  t.after(async () => {
    const closing = phone.close()
    await settle()
    for (const s of env.processes.spawns) if (s.child && !s.child.exited && s.child.pid !== undefined) await s.child.exit(null, Q.signal.kill)
    await env.time.advance(Q.stopGraceMs)
    await closing
  })
  return env
}
/** sync() with the supervisor's stop of the running child answered, if it sends one. */
async function sync(env) {
  const syncing = env.phone.sync()
  await settle()
  await env.exitSignalled()
  await syncing
  await settle()
}
const setEntries = (env, change) => { env.tokens.entries = env.tokens.entries.map((e) => Object.freeze({ ...e, ...change })) }

export function registerChainCases(sdk, counter) {
  const row = (part, title, fn) => counter.caseTest(sdk, ID, part, title, (t) => fn(t))

  row('the door follows the run', 'starting: the tunnel Host → 403; ready at h → passes; the child crashes → h is 403 at once; restarted on the same door port and ready at h\' → h 403, h\' passes', async (t) => {
    const env = await chainWorld(t, sdk)
    await sync(env)
    assert.equal(env.processes.count, 1, 'harness: cloudflared not started')
    const port = portOf(env.processes.spawns[0])
    assert.equal(port, env.door.status().port, 'the --url does not name the door')
    assert.equal((await ask(port, F.hostname)).status, STATUS.forbidden, 'served before the tunnel had a hostname')
    await env.say(LINE.host(), LINE.ready())
    assert.equal(env.phone.state().tunnel.state, TUNNEL_STATE.ready)
    assert.deepEqual([(await ask(port, F.hostname)).status, (await ask(port, F.hostname)).text], [HANDLER.status, HANDLER.body])
    await env.child().exit()
    assert.equal(env.phone.hostname(), null)
    assert.equal((await ask(port, F.hostname)).status, STATUS.forbidden, 'the dead run\'s hostname is still served')
    await env.time.advance(Q.backoff.firstMs)
    assert.equal(env.processes.count, 2, 'harness: no restart')
    assert.equal(portOf(env.processes.spawns[1]), port, 'the door rebound while it stayed wanted')
    await env.say(LINE.host(F.otherHostname), LINE.ready())
    assert.equal((await ask(port, F.hostname)).status, STATUS.forbidden, 'the old hostname is served after the restart')
    assert.equal((await ask(port, F.otherHostname)).status, HANDLER.status)
  })
  row('Off closes, On reopens', 'ready at h → the last phone entry Off and synced: cloudflared stopped, state off, the door port refuses connections → On and synced: a new run whose --url names the reopened door, ready at h\' and served there', async (t) => {
    const env = await chainWorld(t, sdk)
    await sync(env)
    const port = portOf(env.processes.spawns[0])
    await env.say(LINE.host(), LINE.ready())
    setEntries(env, { enabled: false })
    await sync(env)
    assert.deepEqual(env.processes.spawns[0].child.signals, [Q.signal.stop])
    assert.equal(env.phone.state().tunnel.state, TUNNEL_STATE.off)
    assert.equal(await accepts(port), false, 'the door still accepts connections with no enabled phone entry')
    setEntries(env, { enabled: true })
    await sync(env)
    assert.equal(env.processes.count, 2, 'On started no new run')
    const reopened = portOf(env.processes.spawns[1])
    assert.equal(reopened, env.door.status().port)
    await env.say(LINE.host(F.otherHostname), LINE.ready())
    assert.equal((await ask(reopened, F.otherHostname)).status, HANDLER.status)
  })
  row('edits restart nothing', 'ready at h → a second phone entry, then a label edit, each synced: no signal to the child, still one run, ready at h with the same since', async (t) => {
    const env = await chainWorld(t, sdk)
    await sync(env)
    await env.say(LINE.host(), LINE.ready())
    const before = env.phone.state().tunnel
    env.tokens.add({ phone: true })
    await sync(env)
    setEntries(env, { label: 'fbtest renamed' })
    await sync(env)
    assert.deepEqual([env.processes.count, env.child().signals], [1, []])
    const after = env.phone.state().tunnel
    assert.deepEqual([after.state, after.hostname, after.since], [TUNNEL_STATE.ready, F.hostname, before.since])
  })
}
