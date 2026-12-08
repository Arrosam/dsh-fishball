/**
 * PHONE-TUN: the cloudflared supervisor (design §3.2 "Lifecycle"; task brief A.5). State Transition
 * (one test per transition row), Boundary Value Analysis on the restart backoff (first wait, each
 * doubling, the 60 s cap, the 60 s stable reset) and the 5 s stop grace, Decision Table on the
 * start failures (cause → reason). Level: unit over src/phone/tunnel.js with fake spawn, files,
 * timers and clock (fakes.mjs). Oracles: the status, the spawns and their signals, the files.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { settle } from 'dsh-connector-test-helpers/wait'
import { deferred } from 'dsh-test-support/wait'
import { FIXTURE, TUNNEL, TUNNEL_OFF, TUNNEL_REASON, TUNNEL_STATE } from './constants.mjs'
import { SPAWN_FAILURE, planOf, tunnelDeps } from './fakes.mjs'
import { makeTunnel, tunnelModule } from './subject.mjs'

const ID = Object.freeze({
  st: 'PHONE-TUN-ST-01', backoff: 'PHONE-TUN-BVA-01', grace: 'PHONE-TUN-BVA-02', fail: 'PHONE-TUN-DT-01', log: 'PHONE-TUN-EP-01',
})
const B = TUNNEL.backoff
const S = TUNNEL.signal
/** The consecutive-failure waits up to and past the cap: 1, 2, 4 … 32 s, then 60 s twice (never above maxMs). */
const WAITS = (() => {
  const out = []
  for (let w = B.firstMs; out.length < 8; w = Math.min(w * B.factor, B.maxMs)) out.push(w)
  return out
})()
/** A stderr line carrying the connected marker. */
const connectedLine = () => `INF ${TUNNEL.connectedMarker} connIndex=0 location=fbtest\n`

/** A promise watched without awaiting it (configure / close may wait on the child). */
function track(promise) {
  const s = { done: false, error: undefined }
  s.promise = Promise.resolve(promise).then(() => { s.done = true }, (e) => { s.done = true; s.error = e })
  return s
}

/**
 * A supervisor over fresh fakes, with `plan`'s credentials file present. `env.configure(plan)`
 * starts a configure and lets it settle. Cleanup closes it, letting any live child exit.
 */
async function tunnelWorld(t, sdk, { credentials = true } = {}) {
  const env = tunnelDeps()
  if (credentials) env.files.credentials(FIXTURE.credentialsFile, FIXTURE.tunnelId)
  const tunnel = await makeTunnel(sdk, env.deps)
  env.tunnel = tunnel
  env.status = () => ({ ...tunnel.status() })
  env.configure = async (plan) => { const s = track(tunnel.configure(plan)); await settle(); return s }
  env.child = () => env.processes.last
  /** The folder and file of the nth config made (0-based). */
  env.configOf = (n = 0) => { const dir = env.files.made[n]?.dir; return { dir, file: dir === undefined ? undefined : path.join(dir, TUNNEL.configFile) } }
  t.after(async () => {
    const closing = track(tunnel.close())
    await settle()
    for (const s of env.processes.spawns) if (s.child && !s.child.exited) await s.child.exit(null, S.stop)
    await env.time.advance(TUNNEL.stopGraceMs)
    await closing.promise
  })
  return env
}
/** A world with `planOf()` configured and its child spawned (optionally connected). */
async function running(t, sdk, { connected = false } = {}) {
  const env = await tunnelWorld(t, sdk)
  await env.configure(planOf())
  assert.equal(env.processes.count, 1, 'harness: no spawn')
  if (connected) await env.child().say(connectedLine())
  return env
}
const assertStatus = (env, state, reason, restarts) => {
  const s = env.status()
  assert.equal(s.state, state, 'state: ' + JSON.stringify(s))
  if (reason !== undefined) assert.equal(s.reason, reason, 'reason: ' + JSON.stringify(s))
  if (restarts !== undefined) assert.equal(s.restarts, restarts, 'restarts: ' + JSON.stringify(s))
}
/** Advances `wait − 1`: no new spawn; then 1 ms: exactly one more (the boundary of a restart wait). */
async function assertRespawnAfter(env, wait, what) {
  const before = env.processes.count
  await env.time.advance(wait - 1)
  assert.equal(env.processes.count, before, `${what}: spawned before ${wait} ms`)
  await env.time.advance(1)
  assert.equal(env.processes.count, before + 1, `${what}: no spawn at ${wait} ms`)
}

export function registerTunnelCases(sdk) {
  const row = (id, part, title, fn) => caseTest(sdk, id, part, title, (t) => fn(t))

  // ---------------------------------------------------------------- start
  row(ID.st, 'initial', 'a new supervisor is {off, null, 0} and has spawned and read nothing', async (t) => {
    const env = await tunnelWorld(t, sdk)
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
    assert.deepEqual([env.processes.count, env.files.reads.length, env.files.made.length], [0, 0, 0])
  })
  row(ID.st, 'off → starting', 'configure(plan): reads the credentials\' TunnelID, writes configText(plan, id) as config.yml (0600) in a fresh temp folder under tmpdir(), spawns plan.program with the run args; state starting', async (t) => {
    const env = await tunnelWorld(t, sdk)
    const plan = planOf()
    const configuring = await env.configure(plan)
    assert.deepEqual(env.files.reads, [FIXTURE.credentialsFile])
    assert.equal(env.files.made.length, 1)
    assert.ok(env.files.made[0].prefix.startsWith(FIXTURE.tmpdir + path.sep), 'the temp folder is not under tmpdir(): ' + env.files.made[0].prefix)
    const { file } = env.configOf()
    assert.equal(env.files.writes.length, 1)
    const [write] = env.files.writes
    assert.equal(write.path, file)
    assert.equal(write.mode, TUNNEL.configMode, 'config mode')
    assert.equal(write.data, (await tunnelModule(sdk)).configText(plan, FIXTURE.tunnelId))
    assert.equal(env.processes.count, 1)
    const [spawned] = env.processes.spawns
    assert.equal(spawned.program, FIXTURE.program)
    assert.deepEqual(spawned.args, TUNNEL.args(file, FIXTURE.tunnelId))
    assertStatus(env, TUNNEL_STATE.starting, null, 0)
    await configuring.promise
    assert.equal(configuring.error, undefined)
  })
  row(ID.st, 'starting → connected', 'a stderr line with the connected marker → connected', async (t) => {
    const env = await running(t, sdk)
    await env.child().say(connectedLine())
    assertStatus(env, TUNNEL_STATE.connected, null, 0)
  })
  row(ID.st, 'starting → connected (split)', 'the marker split across two stderr chunks still → connected', async (t) => {
    const env = await running(t, sdk)
    const line = connectedLine()
    const cut = line.indexOf(TUNNEL.connectedMarker) + Math.floor(TUNNEL.connectedMarker.length / 2)
    await env.child().say(line.slice(0, cut))
    await env.child().say(line.slice(cut))
    assertStatus(env, TUNNEL_STATE.connected)
  })
  row(ID.st, 'starting → connected (long line)', `an unfinished line of exactly maxPendingChars (${TUNNEL.maxPendingChars}) starting with the marker, ended later → connected`, async (t) => {
    const env = await running(t, sdk)
    await env.child().say(TUNNEL.connectedMarker + 'x'.repeat(TUNNEL.maxPendingChars - TUNNEL.connectedMarker.length))
    await env.child().say('\n')
    assertStatus(env, TUNNEL_STATE.connected)
  })
  row(ID.st, 'starting → connected (after noise)', 'a long unfinished line of noise, then the marker line → connected', async (t) => {
    const env = await running(t, sdk)
    await env.child().say('n'.repeat(TUNNEL.maxPendingChars * 3))
    await env.child().say('\n' + connectedLine())
    assertStatus(env, TUNNEL_STATE.connected)
  })
  row(ID.st, 'starting → connected (UTF-8 split)', 'a multi-byte character split across two byte chunks before the marker still → connected', async (t) => {
    const env = await running(t, sdk)
    const bytes = Buffer.from('é ' + connectedLine(), 'utf8')
    await env.child().say(bytes.subarray(0, 1))
    await env.child().say(bytes.subarray(1))
    assertStatus(env, TUNNEL_STATE.connected)
  })
  row(ID.st, 'starting (other output)', 'stderr lines without the marker leave it starting', async (t) => {
    const env = await running(t, sdk)
    await env.child().say(`INF Starting tunnel ${FIXTURE.stderrSecret}\nWRN Retrying connection\n`)
    assertStatus(env, TUNNEL_STATE.starting)
  })
  row(ID.st, 'same plan', 'configure with a deep-equal plan again: no new spawn, no signal, still connected', async (t) => {
    const env = await running(t, sdk, { connected: true })
    await (await env.configure(planOf())).promise
    assert.equal(env.processes.count, 1)
    assert.deepEqual(env.child().signals, [])
    assertStatus(env, TUNNEL_STATE.connected)
  })
  row(ID.st, 'other plan', 'configure with another plan: SIGTERM to the old child; the new one spawns only after it exited; at most one alive', async (t) => {
    const env = await running(t, sdk, { connected: true })
    env.files.credentials(FIXTURE.otherCredentialsFile, FIXTURE.otherTunnelId)
    const old = env.child()
    const next = planOf({ hostname: FIXTURE.otherHostname, credentialsFile: FIXTURE.otherCredentialsFile })
    await env.configure(next)
    assert.deepEqual(old.signals, [S.stop])
    assert.equal(env.processes.count, 1, 'spawned while the old child was alive')
    await old.exit(null, S.stop)
    await settle()
    assert.equal(env.processes.count, 2, 'no new spawn after the old child exited')
    const { dir: oldDir } = env.configOf(0)
    assert.ok(env.files.removed.some((r) => r.path === oldDir), 'the old config folder was not removed')
    const { file } = env.configOf(1)
    assert.deepEqual(env.processes.spawns[1].args, TUNNEL.args(file, FIXTURE.otherTunnelId))
    assert.equal(env.files.contents.get(file), (await tunnelModule(sdk)).configText(next, FIXTURE.otherTunnelId))
    assert.ok(env.processes.maxAlive <= 1, 'two children alive at once')
  })
  row(ID.st, 'other plan (ignores SIGTERM)', 'the old child ignores SIGTERM: SIGKILL after the grace, then the new one spawns', async (t) => {
    const env = await running(t, sdk)
    const old = env.child()
    await env.configure(planOf({ hostname: FIXTURE.otherHostname }))
    await env.time.advance(TUNNEL.stopGraceMs)
    assert.deepEqual(old.signals, [S.stop, S.kill])
    assert.equal(env.processes.count, 1)
    await old.exit(null, S.kill)
    await settle()
    assert.equal(env.processes.count, 2)
    assert.ok(env.processes.maxAlive <= 1)
  })

  // ---------------------------------------------------------------- crash and backoff
  row(ID.st, 'running → restarting', 'the child exits while wanted: restarting, exited, restarts 1, the config folder removed; respawn at firstMs, not before; it connects again', async (t) => {
    const env = await running(t, sdk, { connected: true })
    await env.child().exit()
    assertStatus(env, TUNNEL_STATE.restarting, TUNNEL_REASON.exited, 1)
    assert.ok(env.files.removed.some((r) => r.path === env.configOf(0).dir), 'the config folder was not removed')
    await assertRespawnAfter(env, B.firstMs, 'first restart')
    // Which state shows between the respawn and the connection is not specified (README ambiguity); the connection is.
    await env.child().say(connectedLine())
    assertStatus(env, TUNNEL_STATE.connected)
    assert.deepEqual(env.processes.spawns[1].args, TUNNEL.args(env.configOf(1).file, FIXTURE.tunnelId))
  })
  row(ID.backoff, 'sequence', `consecutive failures wait ${WAITS.join(', ')} ms: each boundary exact, never above maxMs; restarts counts each exit`, async (t) => {
    const env = await running(t, sdk)
    for (const [i, wait] of WAITS.entries()) {
      await env.child().exit()
      assertStatus(env, TUNNEL_STATE.restarting, TUNNEL_REASON.exited, i + 1)
      await assertRespawnAfter(env, wait, `failure ${i + 1}`)
    }
    assert.ok(env.processes.maxAlive <= 1)
  })
  for (const [part, upMs, nextWait] of [['stableMs − 1', B.stableMs - 1, B.firstMs * B.factor ** 2], ['stableMs', B.stableMs, B.firstMs]]) {
    row(ID.backoff, `stable reset (${part})`, `after two quick failures, a run up ${upMs} ms then exiting waits ${nextWait} ms`, async (t) => {
      const env = await running(t, sdk)
      for (const wait of WAITS.slice(0, 2)) {
        await env.child().exit()
        await assertRespawnAfter(env, wait, 'quick failure')
      }
      await env.child().say(connectedLine())
      await env.time.advance(upMs)
      await env.child().exit()
      await assertRespawnAfter(env, nextWait, 'after a run of ' + upMs + ' ms')
    })
  }

  // ---------------------------------------------------------------- failed starts
  for (const [part, content] of [['missing file', undefined], ['not JSON', FIXTURE.notJson], ['no TunnelID', FIXTURE.noIdJson]]) {
    row(ID.fail, `credentials (${part})`, 'credentials unreadable → failed, credentials-unreadable, nothing spawned or written; re-read on the backoff schedule; a fixed file then starts', async (t) => {
      const env = await tunnelWorld(t, sdk, { credentials: false })
      if (content !== undefined) env.files.contents.set(FIXTURE.credentialsFile, content)
      await env.configure(planOf())
      assertStatus(env, TUNNEL_STATE.failed, TUNNEL_REASON.credentials)
      assert.deepEqual([env.processes.count, env.files.made.length, env.files.writes.length], [0, 0, 0])
      const reads = env.files.reads.length
      await env.time.advance(B.firstMs - 1)
      assert.equal(env.files.reads.length, reads, 're-read before firstMs')
      await env.time.advance(1)
      assert.equal(env.files.reads.length, reads + 1, 'not re-read at firstMs')
      assertStatus(env, TUNNEL_STATE.failed, TUNNEL_REASON.credentials)
      env.files.credentials(FIXTURE.credentialsFile, FIXTURE.tunnelId)
      await env.time.advance(B.firstMs * B.factor - 1)
      assert.equal(env.processes.count, 0, 'retried before the doubled wait')
      await env.time.advance(1)
      assert.equal(env.processes.count, 1, 'the fixed credentials did not start the tunnel')
      await env.child().say(connectedLine())
      assertStatus(env, TUNNEL_STATE.connected)
    })
  }
  for (const [part, how, code, reason] of [
    ['spawn error ENOENT', SPAWN_FAILURE.emit, FIXTURE.errno.missing, TUNNEL_REASON.missing],
    ['spawn error EACCES', SPAWN_FAILURE.emit, FIXTURE.errno.denied, TUNNEL_REASON.spawnFailed],
    ['spawn throws ENOENT', SPAWN_FAILURE.throw, FIXTURE.errno.missing, TUNNEL_REASON.missing],
    ['spawn throws EACCES', SPAWN_FAILURE.throw, FIXTURE.errno.denied, TUNNEL_REASON.spawnFailed],
  ]) {
    row(ID.fail, part, `→ failed, ${reason} (also after Node's 'close'); retried at firstMs`, async (t) => {
      const env = await tunnelWorld(t, sdk)
      env.processes.failures.push({ how, code })
      await env.configure(planOf())
      await settle()
      assertStatus(env, TUNNEL_STATE.failed, reason)
      await assertRespawnAfter(env, B.firstMs, 'retry')
      assert.ok(env.processes.maxAlive <= 1)
    })
  }
  for (const [part, fail] of [['mkdtemp fails', 'failMkdtemp'], ['writeFile fails', 'failWrite']]) {
    row(ID.fail, part, '→ failed, config-unwritable, nothing spawned; retried at firstMs and starts once writable', async (t) => {
      const env = await tunnelWorld(t, sdk)
      env.files[fail] = true
      await env.configure(planOf())
      assertStatus(env, TUNNEL_STATE.failed, TUNNEL_REASON.config)
      assert.equal(env.processes.count, 0)
      env.files[fail] = false
      await assertRespawnAfter(env, B.firstMs, 'retry once writable')
    })
  }

  // ---------------------------------------------------------------- stop
  for (const [part, stop] of [['configure(undefined)', (env) => env.tunnel.configure(undefined)], ['close()', (env) => env.tunnel.close()]]) {
    row(ID.grace, `${part}, child ignores SIGTERM`, 'SIGTERM at once; no SIGKILL at stopGraceMs − 1; SIGKILL at stopGraceMs; resolves only after the exit; folder removed; {off, null, 0}', async (t) => {
      const env = await running(t, sdk, { connected: true })
      const child = env.child()
      const stopping = track(stop(env))
      await settle()
      assert.deepEqual(child.signals, [S.stop])
      await env.time.advance(TUNNEL.stopGraceMs - 1)
      assert.deepEqual(child.signals, [S.stop], 'SIGKILL before the grace ended')
      assert.equal(stopping.done, false, 'resolved before the child exited')
      await env.time.advance(1)
      assert.deepEqual(child.signals, [S.stop, S.kill])
      assert.equal(stopping.done, false, 'resolved before the child exited')
      await child.exit(null, S.kill)
      await stopping.promise
      assert.equal(stopping.error, undefined)
      assert.ok(env.files.removed.some((r) => r.path === env.configOf(0).dir), 'the config folder was not removed')
      assert.deepEqual(env.status(), { ...TUNNEL_OFF })
      await env.time.advance(B.maxMs * B.factor)
      assert.equal(env.processes.count, 1, 'restarted after a stop')
    })
    row(ID.grace, `${part}, child honours SIGTERM`, 'the child exits on SIGTERM: resolved, never SIGKILL, {off, null, 0}, no restart', async (t) => {
      const env = await running(t, sdk)
      const child = env.child()
      const stopping = track(stop(env))
      await settle()
      await child.exit(null, S.stop)
      await stopping.promise
      await env.time.advance(TUNNEL.stopGraceMs * B.factor)
      assert.deepEqual(child.signals, [S.stop])
      assert.deepEqual(env.status(), { ...TUNNEL_OFF })
      assert.equal(env.processes.count, 1)
    })
    row(ID.st, `restarting → off (${part})`, 'a pending restart is cancelled: no spawn later; {off, null, 0} although restarts was 1', async (t) => {
      const env = await running(t, sdk)
      await env.child().exit()
      assertStatus(env, TUNNEL_STATE.restarting, TUNNEL_REASON.exited, 1)
      await track(stop(env)).promise
      assert.deepEqual(env.status(), { ...TUNNEL_OFF })
      await env.time.advance(B.maxMs * B.factor)
      assert.equal(env.processes.count, 1, 'a cancelled restart spawned')
    })
    row(ID.st, `failed → off (${part})`, 'a failed start is not retried after the stop', async (t) => {
      const env = await tunnelWorld(t, sdk, { credentials: false })
      await env.configure(planOf())
      assertStatus(env, TUNNEL_STATE.failed, TUNNEL_REASON.credentials)
      await track(stop(env)).promise
      const reads = env.files.reads.length
      await env.time.advance(B.maxMs * B.factor)
      assert.equal(env.files.reads.length, reads, 'retried after the stop')
      assert.deepEqual(env.status(), { ...TUNNEL_OFF })
    })
  }
  row(ID.grace, 'never exits', 'a child that survives SIGKILL: the stop still resolves stopGraceMs after the SIGKILL (not before), {off, null, 0}', async (t) => {
    const env = await running(t, sdk)
    const child = env.child()
    const stopping = track(env.tunnel.configure(undefined))
    await env.time.advance(TUNNEL.stopGraceMs)
    assert.deepEqual(child.signals, [S.stop, S.kill])
    await env.time.advance(TUNNEL.stopGraceMs - 1)
    assert.equal(stopping.done, false, 'resolved before the second grace ended')
    await env.time.advance(1)
    await settle()
    assert.equal(stopping.done, true, 'never resolved')
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
  })
  row(ID.grace, 'folder removal awaited', 'close() resolves only after the config folder removal settled', async (t) => {
    const env = await running(t, sdk)
    const hold = deferred()
    env.files.holdRm = hold.promise
    const closing = track(env.tunnel.close())
    await settle()
    await env.child().exit(null, S.stop)
    await settle()
    assert.equal(closing.done, false, 'close resolved before the folder was removed')
    hold.resolve()
    await closing.promise
    assert.ok(env.files.removed.some((r) => r.path === env.configOf(0).dir))
  })
  row(ID.st, 'closed → configure(plan)', 'close() is terminal: a later configure(plan) spawns nothing', async (t) => {
    const env = await tunnelWorld(t, sdk)
    await track(env.tunnel.close()).promise
    await (await env.configure(planOf())).promise
    await env.time.advance(B.maxMs)
    assert.equal(env.processes.count, 0)
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
  })
  row(ID.st, 'A then B at once', 'configure(A) and configure(B) back to back: B is spawned exactly once and is the one left running', async (t) => {
    const env = await tunnelWorld(t, sdk)
    env.files.credentials(FIXTURE.otherCredentialsFile, FIXTURE.otherTunnelId)
    const next = planOf({ hostname: FIXTURE.otherHostname, credentialsFile: FIXTURE.otherCredentialsFile })
    const a = track(env.tunnel.configure(planOf()))
    const b = track(env.tunnel.configure(next))
    await settle()
    for (const s of env.processes.spawns) if (s.child?.signals.length && !s.child.exited) await s.child.exit(null, S.stop)
    await env.time.advance(TUNNEL.stopGraceMs)
    await Promise.all([a.promise, b.promise])
    const ofB = env.processes.spawns.filter((s) => s.args.includes(FIXTURE.otherTunnelId))
    assert.equal(ofB.length, 1, 'B spawned ' + ofB.length + ' times')
    assert.equal(ofB[0].child.exited, false, 'B is not the child left running')
    assert.deepEqual(ofB[0].child.signals, [])
    assert.ok(env.processes.maxAlive <= 1)
  })
  row(ID.st, 'error on a running child', 'an error event on a running child (it has a pid) changes nothing, twice in a row', async (t) => {
    const env = await running(t, sdk, { connected: true })
    await env.child().fail(FIXTURE.errno.denied)
    await env.child().fail(FIXTURE.errno.denied)
    assertStatus(env, TUNNEL_STATE.connected, null, 0)
    await env.time.advance(B.maxMs)
    assert.equal(env.processes.count, 1)
    assert.deepEqual(env.child().signals, [])
  })
  row(ID.st, 'host exit', 'while a child runs one host-exit hook is set, and the host ending SIGKILLs the child; the hook is gone once the child ended, and after a stop', async (t) => {
    const env = await tunnelWorld(t, sdk)
    assert.equal(env.hostExit.hooks.size, 0, 'a hook while nothing runs')
    await env.configure(planOf())
    assert.equal(env.hostExit.hooks.size, 1)
    env.hostExit.exit()
    assert.ok(env.child().signals.includes(S.kill), 'the host exit did not SIGKILL the child: ' + JSON.stringify(env.child().signals))
    await env.child().exit(null, S.kill)
    assert.equal(env.hostExit.hooks.size, 0, 'the hook outlived its child')
    await env.time.advance(B.firstMs)
    assert.equal(env.hostExit.hooks.size, 1, 'the restarted child has no hook')
    const stopping = track(env.tunnel.close())
    await settle()
    await env.child().exit(null, S.stop)
    await stopping.promise
    assert.equal(env.hostExit.hooks.size, 0, 'the hook outlived the stop')
  })
  row(ID.st, 'off → configure(undefined)', 'stopping an idle supervisor resolves and does nothing', async (t) => {
    const env = await tunnelWorld(t, sdk)
    await (await env.configure(undefined)).promise
    assert.deepEqual(env.status(), { ...TUNNEL_OFF })
    assert.deepEqual([env.processes.count, env.files.reads.length], [0, 0])
  })
  row(ID.st, 'off → starting again', 'after a stop, configure(plan) starts a new child with a fresh config folder', async (t) => {
    const env = await running(t, sdk)
    const stopping = await env.configure(undefined)
    await env.child().exit(null, S.stop)
    await stopping.promise
    await env.configure(planOf())
    assert.equal(env.processes.count, 2)
    assert.equal(env.files.made.length, 2)
    assertStatus(env, TUNNEL_STATE.starting)
  })

  // ---------------------------------------------------------------- logs
  row(ID.log, 'no secrets', 'across a crash, a failed start, a stop and noisy stderr, no warning names the credentials path or the hostname, and no log line carries cloudflared\'s stderr', async (t) => {
    const env = await running(t, sdk)
    await env.child().say(`ERR ${FIXTURE.stderrSecret} ${FIXTURE.credentialsFile}\n`)
    await env.child().exit()
    env.processes.failures.push({ how: SPAWN_FAILURE.emit, code: FIXTURE.errno.missing })
    await env.time.advance(B.firstMs)
    env.files.contents.delete(FIXTURE.credentialsFile)
    await env.time.advance(B.firstMs * B.factor)
    const stopping = track(env.tunnel.close())
    await settle()
    await stopping.promise
    const warns = env.logger.lines.filter((l) => l.level === 'warn').map((l) => l.text)
    for (const secret of [FIXTURE.credentialsFile, FIXTURE.hostname, FIXTURE.stderrSecret]) assert.deepEqual(warns.filter((w) => w.includes(secret)), [], 'a warning carries ' + secret)
    assert.deepEqual(env.logger.lines.filter((l) => l.text.includes(FIXTURE.stderrSecret)), [], 'cloudflared\'s stderr was logged')
  })
}
