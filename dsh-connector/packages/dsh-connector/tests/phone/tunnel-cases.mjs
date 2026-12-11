/**
 * TUN3: the quick-tunnel supervisor (token-first item 3, the lead's R1, 2026-12-11; ARCH §3.5, §3.7).
 * createTunnel({spawn, files, tmpdir, timers, now, logger, onHostExit}) → {configure(plan), status(), close()}.
 *
 * - State Transition (one row per transition): off → starting → ready (both lines, either order, split chunks);
 *   starting/ready → restarting/exited on an exit; starting → failed on each start failure, then starting again
 *   after the backoff keeping the previous reason; a different plan restarts; undefined stops; close() and the host
 *   exit kill.
 * - Boundary Value Analysis: the ready watchdog (29999 / 30000 ms), the backoff waits (each wait − 1 / wait, the
 *   doubling up to and past the 60 s cap), the 60 s stable reset (59999 / 60000 ms up), the 5 s stop grace, the
 *   63 / 64-character hostname label.
 * - Equivalence Partitioning on stderr URLs (a quick-tunnel host; other hosts; look-alike hosts) and on hostnameIn.
 * - Decision Table on the start failures: cause → reason (spawn error ENOENT; spawn throws ENOENT / other; mkdtemp or
 *   writeFile fails).
 * Level: unit over src/phone/index.js's createTunnel with fake spawn, files, timers and clock (fakes.mjs). Oracles:
 * status(), the spawns, their args and signals, the files written and removed.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { settle } from 'dsh-connector-test-helpers/wait'
import { QUICK_TUNNEL as Q, TUNNEL_FIXTURE as F, TUNNEL_OFF, TUNNEL_REASON, TUNNEL_STATE } from './constants.mjs'
import { SPAWN_FAILURE, planOf, tunnelDeps } from './fakes.mjs'
import { item3Module, tunnelModule } from './subject.mjs'

const ID = Object.freeze({
  st: 'TUN3-ST-01', host: 'TUN3-EP-01', ready: 'TUN3-BVA-01', backoff: 'TUN3-BVA-02', stable: 'TUN3-BVA-03', grace: 'TUN3-BVA-04', fail: 'TUN3-DT-01', plan: 'TUN3-ST-02',
  indep: 'TUN3-INDEP-01',
})
const B = Q.backoff
const S = Q.signal
/** The consecutive-failure waits up to and past the cap: 1, 2, 4 … 32 s, then 60 s twice. */
const WAITS = (() => {
  const out = []
  for (let w = B.firstMs; out.length < 8; w = Math.min(w * B.factor, B.maxMs)) out.push(w)
  return out
})()
/** cloudflared's stderr lines (fixture text around the parts the requirement names; also chain-cases.mjs's). */
export const LINE = Object.freeze({
  host: (h = F.hostname) => `2026-12-11T00:00:00Z INF |  https://${h}                     |\n`,
  ready: () => `2026-12-11T00:00:01Z INF ${Q.readyMarker} connIndex=0 connection=fbtest location=akl01 protocol=quic\n`,
  noise: () => '2026-12-11T00:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...\n',
})

/** A promise watched without awaiting it (configure / close may wait on the child). */
function track(promise) {
  const s = { done: false, error: undefined }
  s.promise = Promise.resolve(promise).then(() => { s.done = true }, (e) => { s.done = true; s.error = e })
  return s
}

/** A supervisor over fresh fakes. Cleanup closes it, letting any live child exit. */
async function tunnelWorld(t, sdk) {
  const env = tunnelDeps()
  const tunnel = (await item3Module(sdk)).createTunnel(env.deps)
  env.tunnel = tunnel
  env.status = () => ({ ...tunnel.status() })
  env.configure = async (plan) => { const s = track(tunnel.configure(plan)); await settle(); return s }
  env.child = () => env.processes.last
  /** The folder and file of the nth config made (0-based). */
  env.configOf = (n = 0) => { const dir = env.files.made[n]?.dir; return { dir, file: dir === undefined ? undefined : path.join(dir, Q.configFile) } }
  t.after(async () => {
    const closing = track(tunnel.close())
    await settle()
    for (const s of env.processes.spawns) if (s.child && !s.child.exited && s.child.pid !== undefined) await s.child.exit(null, S.kill)
    await env.time.advance(Q.stopGraceMs)
    await closing.promise
  })
  return env
}
/** A world with planOf() configured and its child spawned (optionally ready). */
async function running(t, sdk, { ready = false } = {}) {
  const env = await tunnelWorld(t, sdk)
  const configured = await env.configure(planOf())
  assert.equal(env.processes.count, 1, 'harness: no spawn')
  if (ready) await say(env, LINE.host(), LINE.ready())
  env.configured = configured
  return env
}
async function say(env, ...chunks) { for (const c of chunks) await env.child().say(c) }
const assertStatus = (env, expected) => {
  const s = env.status()
  for (const [k, v] of Object.entries(expected)) assert.deepEqual(s[k], v, k + ': ' + JSON.stringify(s))
}
const assertReady = (env, hostname, since) => assertStatus(env, { state: TUNNEL_STATE.ready, reason: null, hostname, since })
/** Advances `wait − 1`: no new spawn; then 1 ms: exactly one more. */
async function assertRespawnAfter(env, wait, what) {
  const before = env.processes.count
  await env.time.advance(wait - 1)
  assert.equal(env.processes.count, before, `${what}: spawned before ${wait} ms`)
  await env.time.advance(1)
  assert.equal(env.processes.count, before + 1, `${what}: no spawn at ${wait} ms`)
}

/** Registers the supervisor rows through `counter` (../support/case-count.mjs). */
export function registerTunnelCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, (t) => fn(t))

  // ---------------------------------------------------------------- start and ready
  row(ID.st, 'initial', 'a new supervisor is {off, null, null, null, 0} and has spawned and written nothing', async (t) => {
    const env = await tunnelWorld(t, sdk)
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
    assert.deepEqual([env.processes.count, env.files.made.length, env.files.writes.length], [0, 0, 0])
  })
  row(ID.st, 'off → starting', 'configure(plan): mkdtemp(join(tmpdir(), "dsh-connector-tunnel-")), <dir>/config.yml = "no-autoupdate: true\\n" mode 0600, spawn(program, the quick-tunnel args, stdio [ignore, ignore, pipe]); starting, reason null, restarts 0; configure resolves', async (t) => {
    const env = await tunnelWorld(t, sdk)
    const configuring = await env.configure(planOf())
    assert.deepEqual(env.files.made.map((m) => m.prefix), [path.join(F.tmpdir, Q.tempPrefix)])
    const { file } = env.configOf()
    assert.deepEqual(env.files.writes, [{ path: file, data: Q.configText, mode: Q.configMode }])
    assert.equal(env.processes.count, 1)
    const [spawned] = env.processes.spawns
    assert.equal(spawned.program, F.program)
    assert.deepEqual(spawned.args, Q.args(file, F.service))
    assert.deepEqual(spawned.options?.stdio, [...Q.stdio])
    assert.deepEqual(env.status(), { state: TUNNEL_STATE.starting, reason: null, hostname: null, since: null, restarts: 0 })
    await configuring.promise
    assert.equal(configuring.error, undefined)
  })
  row(ID.st, 'starting → ready', 'the hostname line, then the Registered tunnel connection line → ready with that hostname, since = now() at the second line', async (t) => {
    const env = await running(t, sdk)
    await say(env, LINE.noise(), LINE.host())
    assertStatus(env, { state: TUNNEL_STATE.starting, hostname: null, since: null })
    await env.time.advance(1234)
    await say(env, LINE.ready())
    assertReady(env, F.hostname, env.time.now())
    assert.equal(env.status().restarts, 0)
  })
  row(ID.st, 'starting → ready (marker first)', 'the connected line first, then the hostname line → ready; since = now() at the hostname line', async (t) => {
    const env = await running(t, sdk)
    await say(env, LINE.ready())
    assertStatus(env, { state: TUNNEL_STATE.starting, hostname: null })
    await env.time.advance(777)
    await say(env, LINE.host())
    assertReady(env, F.hostname, env.time.now())
  })
  row(ID.st, 'starting → ready (split chunks)', 'both lines split across chunks (inside the URL and inside the marker) → ready with the whole hostname', async (t) => {
    const env = await running(t, sdk)
    const text = LINE.host() + LINE.ready()
    const cuts = [text.indexOf('trycloud'), text.indexOf(Q.readyMarker) + 5]
    await say(env, text.slice(0, cuts[0]), text.slice(cuts[0], cuts[1]), text.slice(cuts[1]))
    assertReady(env, F.hostname, env.time.now())
  })
  row(ID.st, 'starting (one line only)', 'only the hostname line, or only the connected line, leaves it starting with hostname and since null', async (t) => {
    const a = await running(t, sdk)
    await say(a, LINE.host())
    assertStatus(a, { state: TUNNEL_STATE.starting, hostname: null, since: null })
    const b = await running(t, sdk)
    await say(b, LINE.ready(), LINE.noise())
    assertStatus(b, { state: TUNNEL_STATE.starting, hostname: null, since: null })
  })
  row(ID.st, 'first hostname of a run', 'two hostname lines in one run, then the connected line → ready with the first', async (t) => {
    const env = await running(t, sdk)
    await say(env, LINE.host(F.hostname), LINE.host(F.otherHostname), LINE.ready())
    assertReady(env, F.hostname, env.time.now())
  })
  row(ID.host, 'lowercased', 'a hostname printed in upper case is answered lowercased', async (t) => {
    const env = await running(t, sdk)
    await say(env, LINE.host(F.hostname.toUpperCase()), LINE.ready())
    assertReady(env, F.hostname, env.time.now())
  })
  row(ID.host, '63-character label', 'a label of 63 characters [a-z0-9-] is a hostname', async (t) => {
    const env = await running(t, sdk)
    const h = 'a'.repeat(62) + '9' + Q.hostSuffix
    await say(env, LINE.host(h), LINE.ready())
    assertReady(env, h, env.time.now())
  })
  /** URLs that never count as the tunnel's hostname (one class per row), each followed by the connected line. */
  const NOT_HOSTS = Object.freeze([
    ['another host', 'https://www.cloudflare.com/website-terms/'],
    ['look-alike suffix', 'https://x.trycloudflare.com.evil.com'],
    ['64-character label', 'https://' + 'a'.repeat(64) + Q.hostSuffix],
    ['two labels', 'https://a.b' + Q.hostSuffix],
    ['plain http', 'http://x' + Q.hostSuffix],
    // The lead, 2026-12-11 (review): the host must be followed by whitespace, '|' or the end of the line.
    ['with a path', 'https://api' + Q.hostSuffix + '/tunnel'],
    ['with a port', 'https://x' + Q.hostSuffix + ':443'],
  ])
  for (const [part, url] of NOT_HOSTS) {
    row(ID.host, part, `stderr naming ${url} and the connected line: still starting, hostname null`, async (t) => {
      const env = await running(t, sdk)
      await say(env, `INF see ${url} for details\n`, LINE.ready())
      assertStatus(env, { state: TUNNEL_STATE.starting, hostname: null, since: null })
    })
  }
  for (const [part, line] of [['before |', `INF |https://${F.hostname}|\n`], ['at the line end', `INF https://${F.hostname}\n`], ['before a tab', `INF https://${F.hostname}\tok\n`]]) {
    row(ID.host, 'hostname ' + part, `the quick-tunnel URL ${part} is the hostname`, async (t) => {
      const env = await running(t, sdk)
      await say(env, line, LINE.ready())
      assertReady(env, F.hostname, env.time.now())
    })
  }
  row(ID.host, 'not hostnames, then one', 'a look-alike URL first, then a quick-tunnel URL, then the connected line → ready with the quick-tunnel host', async (t) => {
    const env = await running(t, sdk)
    await say(env, 'INF https://x.trycloudflare.com.evil.com\n', LINE.host(), LINE.ready())
    assertReady(env, F.hostname, env.time.now())
  })
  row(ID.host, 'hostnameIn', 'tunnel.js hostnameIn(line): the quick-tunnel host of a line, lowercased; nothing for other hosts or a line without a URL', async () => {
    const { hostnameIn } = await tunnelModule(sdk)
    assert.equal(hostnameIn(LINE.host(F.hostname.toUpperCase())), F.hostname)
    for (const [, url] of NOT_HOSTS) assert.ok(!hostnameIn('INF ' + url), url)
    assert.ok(!hostnameIn(LINE.ready()))
  })

  // ---------------------------------------------------------------- the ready watchdog
  row(ID.ready, 'ready at 29999 ms', 'both lines 29999 ms after the spawn → ready, and it is never killed by the watchdog afterwards', async (t) => {
    const env = await running(t, sdk)
    await env.time.advance(Q.readyTimeoutMs - 1)
    await say(env, LINE.host(), LINE.ready())
    await env.time.advance(Q.readyTimeoutMs * 2)
    assertReady(env, F.hostname, env.time.now() - Q.readyTimeoutMs * 2)
    assert.deepEqual(env.child().signals, [])
    assert.equal(env.processes.count, 1)
  })
  row(ID.ready, 'not ready at 30000 ms', 'nothing at 29999 ms: alive and starting; at 30000 ms: SIGKILL, failed / no-hostname; after the exit and 1000 ms a new run', async (t) => {
    const env = await running(t, sdk)
    await env.time.advance(Q.readyTimeoutMs - 1)
    assert.deepEqual(env.child().signals, [])
    assertStatus(env, { state: TUNNEL_STATE.starting })
    await env.time.advance(1)
    assert.deepEqual(env.child().signals, [S.kill])
    assertStatus(env, { state: TUNNEL_STATE.failed, reason: TUNNEL_REASON.noHostname, hostname: null, since: null })
    await env.child().exit(null, S.kill)
    await assertRespawnAfter(env, B.firstMs, 'retry after the watchdog')
  })
  row(ID.ready, 'hostname but no marker', 'only the hostname line by 30000 ms → SIGKILL, failed / no-hostname', async (t) => {
    const env = await running(t, sdk)
    await say(env, LINE.host())
    await env.time.advance(Q.readyTimeoutMs)
    assert.deepEqual(env.child().signals, [S.kill])
    assertStatus(env, { state: TUNNEL_STATE.failed, reason: TUNNEL_REASON.noHostname, hostname: null })
  })

  // ---------------------------------------------------------------- exits and backoff
  row(ID.st, 'ready → restarting', 'the child exits while ready → restarting / exited, hostname and since cleared at once; a new run 1000 ms later is starting with reason exited and restarts 1', async (t) => {
    const env = await running(t, sdk, { ready: true })
    await env.child().exit()
    assertStatus(env, { state: TUNNEL_STATE.restarting, reason: TUNNEL_REASON.exited, hostname: null, since: null })
    await assertRespawnAfter(env, B.firstMs, 'first restart')
    assertStatus(env, { state: TUNNEL_STATE.starting, reason: TUNNEL_REASON.exited, hostname: null, restarts: 1 })
  })
  row(ID.st, 'starting → restarting', 'the child exits before it is ready → restarting / exited', async (t) => {
    const env = await running(t, sdk)
    await env.child().exit()
    assertStatus(env, { state: TUNNEL_STATE.restarting, reason: TUNNEL_REASON.exited, hostname: null })
  })
  row(ID.st, 'new run, new hostname', 'after a restart the new run\'s own first hostname counts; since is the new ready time', async (t) => {
    const env = await running(t, sdk, { ready: true })
    await env.child().exit()
    await env.time.advance(B.firstMs)
    assert.equal(env.processes.count, 2)
    await say(env, LINE.host(F.otherHostname), LINE.ready())
    assertReady(env, F.otherHostname, env.time.now())
  })
  row(ID.st, 'run ends → folder removed', 'each run\'s config folder is removed (rm recursive force) when its child exits; a new run writes a new folder', async (t) => {
    const env = await running(t, sdk)
    const { dir } = env.configOf(0)
    await env.child().exit()
    await settle()
    assert.deepEqual(env.files.removed.filter((r) => r.path === dir), [{ path: dir, options: { ...Q.rmOptions } }])
    await env.time.advance(B.firstMs)
    assert.equal(env.files.made.length, 2)
    assert.deepEqual(env.files.live(), [env.configOf(1).dir])
  })
  row(ID.backoff, 'doubling to the cap', `consecutive exits: the waits are ${WAITS.join(', ')} ms (each wait − 1 spawns nothing); restarts counts 1..${WAITS.length}`, async (t) => {
    const env = await running(t, sdk)
    for (const [i, wait] of WAITS.entries()) {
      await env.child().exit()
      await assertRespawnAfter(env, wait, 'restart ' + (i + 1))
      assert.equal(env.status().restarts, i + 1)
    }
  })
  row(ID.stable, 'up 60000 ms resets', 'after a failure, a run up (ready) for 60000 ms then exiting waits 1000 ms again, not 2000', async (t) => {
    const env = await running(t, sdk)
    await env.child().exit()
    await env.time.advance(B.firstMs)
    await say(env, LINE.host(), LINE.ready())
    await env.time.advance(B.stableMs)
    await env.child().exit()
    await assertRespawnAfter(env, B.firstMs, 'after a stable run')
  })
  row(ID.stable, 'up 59999 ms keeps doubling', 'after a failure, a run up (ready) for 59999 ms then exiting waits 2000 ms', async (t) => {
    const env = await running(t, sdk)
    await env.child().exit()
    await env.time.advance(B.firstMs)
    await say(env, LINE.host(), LINE.ready())
    await env.time.advance(B.stableMs - 1)
    await env.child().exit()
    await assertRespawnAfter(env, B.firstMs * B.factor, 'after a short run')
  })

  // ---------------------------------------------------------------- start failures
  const FAILURES = Object.freeze([
    ['spawn error ENOENT', (env) => { env.processes.failures.push({ how: SPAWN_FAILURE.emit, code: Q.missing }) }, TUNNEL_REASON.missing],
    ['spawn throws ENOENT', (env) => { env.processes.failures.push({ how: SPAWN_FAILURE.throw, code: Q.missing }) }, TUNNEL_REASON.missing],
    ['spawn throws EACCES', (env) => { env.processes.failures.push({ how: SPAWN_FAILURE.throw, code: 'EACCES' }) }, TUNNEL_REASON.spawnFailed],
    ['mkdtemp fails', (env) => { env.files.failMkdtemp = true }, TUNNEL_REASON.config],
    ['writeFile fails', (env) => { env.files.failWrite = true }, TUNNEL_REASON.config],
  ])
  for (const [part, script, reason] of FAILURES) {
    row(ID.fail, part, `${part} → failed / ${reason}; retried 1000 ms later (its starting status keeps ${reason}, restarts 1)`, async (t) => {
      const env = await tunnelWorld(t, sdk)
      script(env)
      await env.configure(planOf())
      await settle()
      assertStatus(env, { state: TUNNEL_STATE.failed, reason, hostname: null, since: null })
      const tried = { spawns: env.processes.count, writes: env.files.writes.length }
      env.files.failMkdtemp = false
      env.files.failWrite = false
      await env.time.advance(B.firstMs - 1)
      assert.equal(env.processes.count, tried.spawns, 'retried before 1000 ms')
      await env.time.advance(1)
      assert.equal(env.processes.spawns.filter((s) => s.child?.pid !== undefined).length, 1, 'no running retry at 1000 ms')
      assertStatus(env, { state: TUNNEL_STATE.starting, reason, restarts: 1 })
    })
  }
  row(ID.fail, 'folder removed after a spawn failure', 'spawn throws after the config was written: the run ends and its folder is removed', async (t) => {
    const env = await tunnelWorld(t, sdk)
    env.processes.failures.push({ how: SPAWN_FAILURE.throw, code: 'EACCES' })
    await env.configure(planOf())
    await settle()
    assert.equal(env.files.made.length, 1)
    assert.deepEqual(env.files.live(), [])
  })

  // ---------------------------------------------------------------- plans
  row(ID.plan, 'same plan', 'configure with a deep-equal plan (a new object) while ready: no restart, no signal, still ready', async (t) => {
    const env = await running(t, sdk, { ready: true })
    const since = env.status().since
    const again = await env.configure(planOf())
    await again.promise
    assert.deepEqual([env.processes.count, env.child().signals], [1, []])
    assertReady(env, F.hostname, since)
  })
  for (const [part, next] of [['another service', { service: F.otherService }], ['another program', { program: F.otherProgram }]]) {
    row(ID.plan, part, 'a different plan: SIGTERM to the running child; after it exits a new spawn with the new plan; starting, reason null, restarts 0', async (t) => {
      const env = await running(t, sdk, { ready: true })
      const old = env.child()
      const configuring = await env.configure(planOf(next))
      assert.deepEqual(old.signals, [S.stop])
      await old.exit(null, S.stop)
      await configuring.promise
      assert.equal(env.processes.count, 2)
      const spawned = env.processes.spawns[1]
      assert.equal(spawned.program, planOf(next).program)
      assert.deepEqual(spawned.args, Q.args(env.configOf(1).file, planOf(next).service))
      assertStatus(env, { state: TUNNEL_STATE.starting, reason: null, hostname: null, since: null, restarts: 0 })
    })
  }
  row(ID.plan, 'new plan resets restarts', 'after two failures (restarts 2) a different plan starts with restarts 0 and reason null', async (t) => {
    const env = await running(t, sdk)
    await env.child().exit()
    await env.time.advance(B.firstMs)
    await env.child().exit()
    await env.time.advance(B.firstMs * B.factor)
    assert.equal(env.status().restarts, 2, 'harness: two restarts')
    const old = env.child()
    const configuring = await env.configure(planOf({ service: F.otherService }))
    await old.exit(null, S.stop)
    await configuring.promise
    assertStatus(env, { state: TUNNEL_STATE.starting, reason: null, restarts: 0 })
  })
  row(ID.plan, 'stop', 'configure(undefined): SIGTERM; when the child exits: off, restarts 0, the folder removed, configure resolves; no restart follows', async (t) => {
    const env = await running(t, sdk, { ready: true })
    const stopping = await env.configure(undefined)
    assert.deepEqual(env.child().signals, [S.stop])
    await env.child().exit(null, S.stop)
    await stopping.promise
    assert.equal(stopping.error, undefined)
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
    assert.deepEqual(env.files.live(), [])
    await env.time.advance(B.maxMs * 2)
    assert.equal(env.processes.count, 1)
  })
  row(ID.plan, 'stop while retrying', 'configure(undefined) while a retry is pending: off, restarts 0, and the retry never spawns', async (t) => {
    const env = await running(t, sdk)
    await env.child().exit()
    const stopping = await env.configure(undefined)
    await stopping.promise
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
    await env.time.advance(B.maxMs * 2)
    assert.equal(env.processes.count, 1)
  })
  row(ID.grace, 'SIGKILL after 5000 ms', 'a child that ignores SIGTERM: no SIGKILL at 4999 ms, SIGKILL at 5000 ms', async (t) => {
    const env = await running(t, sdk, { ready: true })
    await env.configure(undefined)
    await env.time.advance(Q.stopGraceMs - 1)
    assert.deepEqual(env.child().signals, [S.stop])
    await env.time.advance(1)
    assert.deepEqual(env.child().signals, [S.stop, S.kill])
    await env.child().exit(null, S.kill)
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
  })
  row(ID.plan, 'close', 'close() kills the running child; afterwards configure(plan) spawns nothing and the status stays off', async (t) => {
    const env = await running(t, sdk, { ready: true })
    const closing = track(env.tunnel.close())
    await settle()
    assert.ok(env.child().signals.length > 0, 'close sent no signal')
    await env.child().exit(null, env.child().signals.at(-1))
    await env.time.advance(Q.stopGraceMs)
    await closing.promise
    const later = await env.configure(planOf({ service: F.otherService }))
    await env.time.advance(B.maxMs)
    await later.promise
    assert.equal(env.processes.count, 1)
    assert.equal(env.status().state, TUNNEL_STATE.off)
  })
  row(ID.plan, 'host exit', 'the onHostExit listener kills the running child', async (t) => {
    const env = await running(t, sdk, { ready: true })
    assert.ok(env.hostExit.hooks.size > 0, 'no host-exit listener was registered')
    env.hostExit.exit()
    assert.ok(env.child().signals.length > 0, 'the host exit sent no signal')
  })

  // ---------------------------------------------------------------- independent rows (stage 5 testing, 2026-12-11)
  // ARCH §3.5 / §3.7 edges the rows above leave open: one host-exit listener per live child (restarts must not pile
  // them up on DSH's process), a stopping child's late stderr (its hostname died with the stop), and a child that
  // ignores SIGKILL too (given up one more grace later, so it never blocks the next plan).
  row(ID.indep, 'host-exit listener per live child', 'one listener while a child runs; none after it exits; one again for the restarted child; none after a stop', async (t) => {
    const env = await running(t, sdk, { ready: true })
    assert.equal(env.hostExit.hooks.size, 1, 'listeners while the first child runs')
    for (const [i, wait] of WAITS.slice(0, 2).entries()) {
      await env.child().exit()
      assert.equal(env.hostExit.hooks.size, 0, 'listeners left after exit ' + (i + 1))
      await env.time.advance(wait)
      assert.equal(env.processes.count, i + 2, 'harness: no restart')
      assert.equal(env.hostExit.hooks.size, 1, 'listeners while restarted child ' + (i + 1) + ' runs')
    }
    const stopping = await env.configure(undefined)
    await env.child().exit(null, S.stop)
    await stopping.promise
    assert.equal(env.hostExit.hooks.size, 0, 'listeners left after the stop')
  })
  row(ID.indep, 'a stopping child\'s late lines', 'a new plan while starting: SIGTERM to the old child, which then prints a hostname and the connected line before it exits → never ready, no hostname; after it exits the new run starts with no hostname', async (t) => {
    const env = await running(t, sdk)
    const old = env.child()
    const changing = await env.configure(planOf({ service: F.otherService }))
    assert.deepEqual(old.signals, [S.stop])
    await old.say(LINE.host())
    await old.say(LINE.ready())
    assert.notEqual(env.status().state, TUNNEL_STATE.ready, 'ready from a stopping child: ' + JSON.stringify(env.status()))
    assert.equal(env.status().hostname, null)
    await old.exit(null, S.stop)
    await changing.promise
    await settle()
    assert.equal(env.processes.count, 2)
    assertStatus(env, { state: TUNNEL_STATE.starting, hostname: null, since: null })
  })
  row(ID.indep, 'a child that ignores SIGKILL', `configure(undefined) on a child that never exits: SIGKILL at ${Q.stopGraceMs} ms; still pending at ${2 * Q.stopGraceMs - 1} ms; resolved, off, at ${2 * Q.stopGraceMs} ms; the next plan spawns`, async (t) => {
    const env = await running(t, sdk, { ready: true })
    const stopping = await env.configure(undefined)
    await env.time.advance(Q.stopGraceMs)
    assert.deepEqual(env.child().signals, [S.stop, S.kill])
    await env.time.advance(Q.stopGraceMs - 1)
    assert.equal(stopping.done, false, 'given up before the second grace ended')
    await env.time.advance(1)
    await settle()
    assert.equal(stopping.done, true, 'configure(undefined) still waits on a stuck child')
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
    const next = await env.configure(planOf({ service: F.otherService }))
    await next.promise
    await settle()
    assert.equal(env.processes.count, 2)
    assert.deepEqual(env.processes.spawns[1].args, Q.args(env.configOf(1).file, F.otherService))
  })
}
