/**
 * PHONE3: the phone lifecycle (token-first item 3, the lead's R5, 2026-12-11; ARCH §3.6).
 * createPhone({tokens, isPaired, readSettings, tunnel, door, renderer, dshName}) → {sync(), qr(entryKey, value),
 * state(), close()}.
 *
 * - Decision Table for sync(): (some entry phone && enabled) → door.open() then tunnel.configure({program, service});
 *   otherwise tunnel.configure(undefined) then door.close(); door.open rejecting → configure(undefined) and the
 *   door-unavailable status, retried by the next sync and by itself (the lead's review, 2026-12-11: injected timers,
 *   1000 ms doubling to 60000 ms, reset by a successful open or when nothing is wanted; Boundary Value Analysis on
 *   each wait); after close() sync does nothing and qr answers off without exposing (State Transition);
 *   hostname() follows the tunnel.
 * - Equivalence Partitioning on phone.cloudflared: unset, empty, blank, not a string → 'cloudflared'; a padded path →
 *   trimmed; the same classes for state().cloudflaredSet.
 * - Decision Table for qr(): renderer fails → rejects, nothing exposed; expose refuses → not-exposable, no sync;
 *   exposed and the tunnel ready → the QR answer (payload spelled by the requirement); exposed and not ready → the
 *   waiting answer with the tunnel's state and reason.
 * Level: unit over src/phone/index.js with fake ports (fakes.mjs phoneDeps). Oracles: the ordered door/tunnel calls,
 * the answers, expose's calls, the payload drawn.
 */
import assert from 'node:assert/strict'
import { PATHS, PHONE_QR, QUICK_TUNNEL as Q, TUNNEL_FIXTURE as F, TUNNEL_OFF, TUNNEL_REASON, TUNNEL_STATE, payloadOf } from './constants.mjs'
import { phoneDeps, tokenValue } from './fakes.mjs'
import { item3Module } from './subject.mjs'

const ID = Object.freeze({ sync: 'PHONE3-DT-01', program: 'PHONE3-EP-01', door: 'PHONE3-ST-01', qr: 'PHONE3-DT-02', state: 'PHONE3-EP-02' })
const SERVICE = Q.serviceOf(F.doorPort)
const PLAN = Object.freeze({ program: Q.defaultProgram, service: SERVICE })
const WANTED = Object.freeze([['door.open'], ['configure', PLAN]])
const UNWANTED = Object.freeze([['configure', undefined], ['door.close']])
const READY = Object.freeze({ state: TUNNEL_STATE.ready, reason: null, hostname: F.hostname, since: F.doorPort * 1000, restarts: 0 })
const DOOR_UNAVAILABLE = Object.freeze({ state: TUNNEL_STATE.failed, reason: TUNNEL_REASON.doorUnavailable, hostname: null, since: null, restarts: 0 })
/** The door's automatic retry (the lead's review, 2026-12-11): 1000 ms, doubling, capped at 60000 ms. */
const RETRY = Object.freeze({ firstMs: 1000, factor: 2, maxMs: 60000 })
const RETRY_WAITS = (() => {
  const out = []
  for (let w = RETRY.firstMs; out.length < 8; w = Math.min(w * RETRY.factor, RETRY.maxMs)) out.push(w)
  return out
})()
/** A refusal word of expose (any answer other than 'exposed'). */
const NOT_EXPOSED = 'not-found'

/** The phone over fresh fakes (options as phoneDeps); cleanup closes it. */
async function phoneWorld(t, sdk, options) {
  const env = phoneDeps(options)
  env.phone = (await item3Module(sdk)).createPhone(env.deps)
  t.after(() => env.phone.close())
  return env
}

export function registerLifecycleCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, fn)

  // ---------------------------------------------------------------- sync's rule
  const ENTRIES = Object.freeze([
    ['no entries', [], UNWANTED],
    ['a phone entry, enabled', [{ phone: true, enabled: true }], WANTED],
    ['a phone entry, Off', [{ phone: true, enabled: false }], UNWANTED],
    ['an ordinary entry, enabled', [{ phone: false, enabled: true }], UNWANTED],
    ['an Off phone entry and an enabled ordinary one', [{ phone: true, enabled: false }, { phone: false, enabled: true }], UNWANTED],
    ['one enabled phone entry among others', [{ phone: false, enabled: true }, { phone: true, enabled: false }, { phone: true, enabled: true }], WANTED],
  ])
  for (const [part, entries, calls] of ENTRIES) {
    row(ID.sync, part, calls === WANTED ? 'sync(): door.open(), then tunnel.configure({program: "cloudflared", service: http://127.0.0.1:<door port>})' : 'sync(): tunnel.configure(undefined), then door.close()', async (t) => {
      const env = await phoneWorld(t, sdk, { entries })
      await env.phone.sync()
      assert.deepEqual(env.log, calls)
    })
  }
  row(ID.sync, 'last phone entry Off', 'wanted, then the phone entry switched Off: the next sync stops the tunnel, then closes the door', async (t) => {
    const env = await phoneWorld(t, sdk, { entries: [{ phone: true, enabled: true }] })
    await env.phone.sync()
    env.tokens.entries = env.tokens.entries.map((e) => ({ ...e, enabled: false }))
    env.log.length = 0
    await env.phone.sync()
    assert.deepEqual(env.log, UNWANTED)
  })

  // ---------------------------------------------------------------- phone.cloudflared
  const PROGRAMS = Object.freeze([
    ['unset', {}, Q.defaultProgram, false],
    ['empty', { cloudflared: '' }, Q.defaultProgram, false],
    ['blank', { cloudflared: '   ' }, Q.defaultProgram, false],
    ['a number', { cloudflared: 42 }, Q.defaultProgram, false],
    ['null', { cloudflared: null }, Q.defaultProgram, false],
    ['a padded path', { cloudflared: '  /opt/o w/cloudflared ' }, '/opt/o w/cloudflared', true],
  ])
  for (const [part, phone, program, set] of PROGRAMS) {
    row(ID.program, part, `phone.cloudflared ${part}: the plan's program is ${JSON.stringify(program)}; state().cloudflaredSet is ${set}`, async (t) => {
      const env = await phoneWorld(t, sdk, { phone, entries: [{ phone: true, enabled: true }] })
      await env.phone.sync()
      assert.deepEqual(env.log, [['door.open'], ['configure', { program, service: SERVICE }]])
      assert.equal(env.phone.state().cloudflaredSet, set)
    })
  }

  // ---------------------------------------------------------------- the door cannot open
  row(ID.door, 'door unavailable', 'door.open rejects: tunnel.configure(undefined), and state().tunnel is failed / door-unavailable', async (t) => {
    const env = await phoneWorld(t, sdk, { entries: [{ phone: true, enabled: true }] })
    env.door.failOpen = true
    await env.phone.sync()
    assert.deepEqual(env.log, [['door.open'], ['configure', undefined]])
    assert.deepEqual({ ...env.phone.state().tunnel }, DOOR_UNAVAILABLE)
  })
  row(ID.door, 'door unavailable → retried', 'after a failed open, the next sync opens the door again and configures the tunnel; state().tunnel is the tunnel\'s status again', async (t) => {
    const env = await phoneWorld(t, sdk, { entries: [{ phone: true, enabled: true }] })
    env.door.failOpen = true
    await env.phone.sync()
    env.door.failOpen = false
    env.log.length = 0
    env.tunnel.current = READY
    await env.phone.sync()
    assert.deepEqual(env.log, WANTED)
    assert.deepEqual({ ...env.phone.state().tunnel }, READY)
  })

  // ---------------------------------------------------------------- the door's automatic retry (the lead's review, 2026-12-11)
  /** Advances `wait − 1`: no new door.open; then 1 ms: exactly one more. */
  const assertOpenAfter = async (env, wait, what) => {
    const before = env.door.opens
    await env.time.advance(wait - 1)
    assert.equal(env.door.opens, before, `${what}: door.open before ${wait} ms`)
    await env.time.advance(1)
    assert.equal(env.door.opens, before + 1, `${what}: no door.open at ${wait} ms`)
  }
  const failingWorld = async (t) => {
    const env = await phoneWorld(t, sdk, { entries: [{ phone: true, enabled: true }] })
    env.door.failOpen = true
    await env.phone.sync()
    assert.equal(env.door.opens, 1, 'harness: no first open')
    return env
  }
  row(ID.door, 'retried at 1000 ms', 'a failed door.open is retried by itself: none at 999 ms, one at 1000 ms; when that open succeeds the tunnel is configured and the status is the tunnel\'s', async (t) => {
    const env = await failingWorld(t)
    env.door.failOpen = false
    env.log.length = 0
    env.tunnel.current = READY
    await assertOpenAfter(env, RETRY.firstMs, 'first retry')
    assert.deepEqual(env.log, WANTED)
    assert.deepEqual({ ...env.phone.state().tunnel }, READY)
  })
  row(ID.door, 'retry doubling to the cap', `door.open failing on: the retries come after ${RETRY_WAITS.join(', ')} ms`, async (t) => {
    const env = await failingWorld(t)
    for (const [i, wait] of RETRY_WAITS.entries()) await assertOpenAfter(env, wait, 'retry ' + (i + 1))
  })
  row(ID.door, 'retry stops when unwanted', 'while retrying, the phone entry switched Off and synced: no more door.open; wanted again and failing: the first wait is 1000 ms again', async (t) => {
    const env = await failingWorld(t)
    await env.time.advance(RETRY.firstMs)
    assert.equal(env.door.opens, 2, 'harness: no first retry')
    env.tokens.entries = env.tokens.entries.map((e) => ({ ...e, enabled: false }))
    await env.phone.sync()
    await env.time.advance(RETRY.maxMs * 2)
    assert.equal(env.door.opens, 2, 'retried while no phone entry is wanted')
    env.tokens.entries = env.tokens.entries.map((e) => ({ ...e, enabled: true }))
    await env.phone.sync()
    assert.equal(env.door.opens, 3)
    await assertOpenAfter(env, RETRY.firstMs, 'after the reset')
  })
  row(ID.door, 'retry reset after an open', 'two failures (next wait 2000 ms), then a successful open; a later failed open waits 1000 ms again', async (t) => {
    const env = await failingWorld(t)
    await env.time.advance(RETRY.firstMs)
    env.door.failOpen = false
    await env.time.advance(RETRY.firstMs * RETRY.factor)
    assert.equal(env.door.opens, 3, 'harness: the second retry did not run')
    env.door.failOpen = true
    await env.phone.sync()
    assert.equal(env.door.opens, 4)
    await assertOpenAfter(env, RETRY.firstMs, 'after a successful open')
  })

  // ---------------------------------------------------------------- state(), hostname() and close()
  row(ID.state, 'hostname', 'hostname() is the tunnel\'s current hostname while ready, else null', async (t) => {
    const env = await phoneWorld(t, sdk)
    assert.equal(env.phone.hostname(), null)
    env.tunnel.current = READY
    assert.equal(env.phone.hostname(), F.hostname)
    env.tunnel.current = { ...READY, state: TUNNEL_STATE.restarting, reason: TUNNEL_REASON.exited, hostname: null, since: null }
    assert.equal(env.phone.hostname(), null)
  })
  row(ID.state, 'sync after close', 'after close(), sync() does nothing: no door.open, no configure', async (t) => {
    const env = await phoneWorld(t, sdk, { entries: [{ phone: true, enabled: true }] })
    await env.phone.close()
    env.log.length = 0
    await env.phone.sync()
    await env.time.advance(RETRY.maxMs)
    assert.deepEqual(env.log, [])
  })
  row(ID.state, 'qr after close', 'after close(), qr() answers {ok: true, ready: false, tunnel: {state: off, reason: null}} without exposing; no door or tunnel call', async (t) => {
    const env = await phoneWorld(t, sdk)
    const e = env.tokens.add({})
    env.tunnel.current = READY
    await env.phone.close()
    env.log.length = 0
    assert.deepEqual(await env.phone.qr(e.entryKey, tokenValue()), { ok: true, ready: false, tunnel: { state: TUNNEL_STATE.off, reason: null } })
    assert.deepEqual([env.tokens.exposes, env.log], [[], []])
  })
  row(ID.state, 'state', 'state() is {tunnel: tunnel.status(), cloudflaredSet} (no phone entry: the tunnel\'s off status)', async (t) => {
    const env = await phoneWorld(t, sdk, { phone: { cloudflared: F.program } })
    assert.deepEqual(JSON.parse(JSON.stringify(env.phone.state())), { tunnel: { ...TUNNEL_OFF }, cloudflaredSet: true })
    env.tunnel.current = READY
    assert.deepEqual({ ...env.phone.state().tunnel }, READY)
  })
  row(ID.state, 'close', 'close(): tunnel.close(), then door.close()', async (t) => {
    const env = await phoneWorld(t, sdk, { entries: [{ phone: true, enabled: true }] })
    await env.phone.close()
    assert.deepEqual(env.log, [['tunnel.close'], ['door.close']])
  })

  // ---------------------------------------------------------------- qr
  row(ID.qr, 'renderer fails', 'renderer() rejects: qr rejects; expose is not called; no door or tunnel call', async (t) => {
    const env = await phoneWorld(t, sdk)
    const e = env.tokens.add({})
    env.rendererFails = true
    await assert.rejects(env.phone.qr(e.entryKey, tokenValue()))
    assert.deepEqual([env.tokens.exposes, env.log], [[], []])
  })
  row(ID.qr, 'not exposable', `expose answers anything but exposed → {ok: false, code: ${PHONE_QR.notExposable}}; no sync (no door or tunnel call)`, async (t) => {
    const env = await phoneWorld(t, sdk)
    const e = env.tokens.add({})
    env.tokens.answer = NOT_EXPOSED
    const value = tokenValue()
    assert.deepEqual(await env.phone.qr(e.entryKey, value), { ok: false, code: PHONE_QR.notExposable })
    assert.equal(env.tokens.exposes.length, 1)
    assert.deepEqual(env.log, [])
    assert.deepEqual(env.renders, [])
  })
  row(ID.qr, 'exposed, ready', 'exposed and the tunnel ready → {ok, ready: true, svg, mcpUrl: https://<hostname>/api/agent/mcp, hostname, dshName}; the drawn payload is the v1 one; expose got (entryKey, value, isPaired); synced first', async (t) => {
    const env = await phoneWorld(t, sdk)
    const e = env.tokens.add({})
    env.tunnel.current = READY
    const value = tokenValue()
    const answer = await env.phone.qr(e.entryKey, value)
    const mcpUrl = 'https://' + F.hostname + PATHS.mcp
    assert.deepEqual(answer, { ok: true, ready: true, svg: F.svg, mcpUrl, hostname: F.hostname, dshName: F.dshName })
    assert.deepEqual(env.renders, [payloadOf({ mcpUrl, token: value, dshName: F.dshName })])
    assert.deepEqual(env.tokens.exposes.map((x) => [x.entryKey, x.value, x.isPaired]), [[e.entryKey, value, env.deps.isPaired]])
    assert.deepEqual(env.log, WANTED)
  })
  for (const [part, status] of [
    ['starting', { state: TUNNEL_STATE.starting, reason: null, hostname: null, since: null, restarts: 0 }],
    ['failed, cloudflared missing', { state: TUNNEL_STATE.failed, reason: TUNNEL_REASON.missing, hostname: null, since: null, restarts: 3 }],
  ]) {
    row(ID.qr, 'exposed, ' + part, `exposed, the tunnel ${part} → {ok: true, ready: false, tunnel: {state, reason}}; synced; nothing drawn`, async (t) => {
      const env = await phoneWorld(t, sdk)
      const e = env.tokens.add({})
      env.tunnel.current = status
      assert.deepEqual(await env.phone.qr(e.entryKey, tokenValue()), { ok: true, ready: false, tunnel: { state: status.state, reason: status.reason } })
      assert.deepEqual(env.log, WANTED)
      assert.deepEqual(env.renders, [])
    })
  }
}
