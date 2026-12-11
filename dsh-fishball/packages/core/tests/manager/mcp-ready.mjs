/**
 * Prompt-cache stability (3), the first-turn MCP gate, black box from the requirement only:
 * - src/manager/mcp-ready.js exports MCP_READY and mcpSettled(ctx, signal): a promise resolving once DSH's MCP manager
 *   (`ctx.get('mcpManager')`, `list()` → [{name, configured, status: {state, …}}]) lists no server in state
 *   'connecting'. It re-checks on every 'mcp-manager/status' event (`ctx.on(event, fn)` → disposer); resolves at once
 *   with no manager service, no connecting server or an already aborted signal; resolves when the signal aborts while
 *   waiting; never rejects; removes its listener once settled. Every other state does not hold it.
 * - createManagerSession's 'agent/created' hook for the manager's own session awaits that gate (lifetime + the hook's
 *   signal) before composing, so DSH admits no turn until every server finished connecting; close() aborts the wait;
 *   other sessions' agents are not held.
 * Level: unit over a fake ctx (MCP-READY-EP/DT/ST-01..03), then the in-process DSH of ./inproc.mjs with a fake
 * mcpManager service (MCP-READY-ST-04.., EP-05..). Techniques: EP (service present/absent, list empty), a decision
 * table of server states, state transitions (connecting → settled, abort while waiting, close while held).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { sleep, spin } from 'fishball-test-helpers/wait'
import { INPROC, coreModule, eventually, openInproc } from './inproc.mjs'

/** DSH's MCP manager surface as the requirement names it, and the fixture world of these rows. */
const MCP = Object.freeze({
  entry: path.join(import.meta.dirname, '..', '..', 'src', 'manager', 'mcp-ready.js'),
  service: INPROC.services.mcpManager,
  event: 'mcp-manager/status',
  connecting: 'connecting',
  /** Every state other than connecting (dsh-mcp-manager's McpManagedServerStatus and dsh-mcp-client's connection states). */
  notHolding: Object.freeze(['connected', 'reconnecting', 'failed', 'disabled', 'waiting-credentials', 'closed']),
  servers: Object.freeze({ a: 'fbtest-mcp-a', b: 'fbtest-mcp-b', c: 'fbtest-mcp-c' }),
  plainSession: 'fbtest-mcp-plain',
  plainDir: 'plain',
  listFailure: 'fbtest mcp list failure',
})
const PENDING = 'pending'
const RESOLVED = 'resolved'

/** The module, bound to the current DSH, with both relayed exports present. */
async function subject() {
  assert.ok(fs.existsSync(MCP.entry), MCP.entry + ' does not exist')
  const mod = await coreModule(MCP.entry)
  assert.equal(typeof mod.mcpSettled, 'function', 'mcp-ready.js exports no mcpSettled()')
  assert.ok(mod.MCP_READY !== undefined, 'mcp-ready.js exports no MCP_READY')
  return mod
}
/** Tracks a promise: `state()` is pending, resolved or 'rejected: …' (a rejection is recorded, never thrown). */
function track(promise) {
  let state = PENDING
  promise.then(() => { state = RESOLVED }, (e) => { state = 'rejected: ' + (e?.message ?? String(e)) })
  return { state: () => state }
}
/** The state after the event loop turned once (what "at once" means for these rows). */
async function stateSoon(tracked) {
  await spin()
  await spin()
  return tracked.state()
}
const server = (name, state) => ({ name, configured: true, status: { state, ...(state === MCP.connecting ? { attempt: 0 } : {}) } })

/**
 * A fake DSH MCP manager: `list()` answers copies of the servers; `set(name, state)` changes one and emits the status
 * event to every listener. `servers === undefined` composes no service. `ctx` is the minimal ctx mcpSettled reads.
 */
function fakeMcp(servers, { failList = false } = {}) {
  const current = servers?.map((s) => structuredClone(s))
  const listeners = new Set()
  const manager = { list: () => { if (failList) throw new Error(MCP.listFailure); return structuredClone(current) } }
  return {
    manager,
    ctx: {
      get: (name) => (name === MCP.service && current !== undefined ? manager : undefined),
      on: (event, fn) => { const entry = { event, fn }; listeners.add(entry); return () => { listeners.delete(entry) } },
    },
    /** Listeners still attached for the status event. */
    listening: () => [...listeners].filter((l) => l.event === MCP.event).length,
    /** One server changes state (or, with the same state, a repeated event), and the event is delivered. */
    async set(name, state) {
      const entry = current.find((s) => s.name === name)
      if (entry !== undefined) entry.status = server(name, state).status
      await Promise.all([...listeners].filter((l) => l.event === MCP.event).map((l) => l.fn(name, server(name, state).status)))
    },
  }
}

export function registerMcpReadyCases() {
  registerUnit()
  registerSession()
}

// ================================================================== mcpSettled at unit level
function registerUnit() {
  const IMMEDIATE = [
    ['no mcpManager service', undefined],
    ['no server listed', []],
  ]
  for (const [row, servers] of IMMEDIATE) {
    caseTest('MCP-READY-EP-01', row, 'mcpSettled resolves at once and leaves no status listener behind', async () => {
      const { mcpSettled } = await subject()
      const mcp = fakeMcp(servers)
      assert.equal(await stateSoon(track(mcpSettled(mcp.ctx, new AbortController().signal))), RESOLVED)
      assert.equal(mcp.listening(), 0, 'a listener was left attached')
    })
  }

  // [row, server states, holds?]: only a server in 'connecting' holds the gate.
  const STATE_ROWS = [
    ...MCP.notHolding.map((state) => ['one ' + state, [state], false]),
    ['one connecting', [MCP.connecting], true],
    ['every other state at once', [...MCP.notHolding], false],
    ['connected, failed and one connecting', ['connected', 'failed', MCP.connecting], true],
  ]
  for (const [row, states, holds] of STATE_ROWS) {
    caseTest('MCP-READY-DT-01', row, holds ? 'a connecting server holds mcpSettled (pending); the abort then resolves it' : 'no server is connecting: mcpSettled resolves at once, no listener left', async () => {
      const { mcpSettled } = await subject()
      const mcp = fakeMcp(states.map((state, i) => server(MCP.servers.a + '-' + i, state)))
      const abort = new AbortController()
      const tracked = track(mcpSettled(mcp.ctx, abort.signal))
      assert.equal(await stateSoon(tracked), holds ? PENDING : RESOLVED)
      abort.abort()
      assert.equal(await stateSoon(tracked), RESOLVED)
      assert.equal(mcp.listening(), 0)
    })
  }

  caseTest('MCP-READY-ST-01', 'connecting → settled', 'two connecting servers: a repeated event and one server connecting leave it pending (each event re-checks the whole list); the second leaving connecting (failed) resolves it and removes its listener; later events are harmless', async () => {
    const { mcpSettled } = await subject()
    const mcp = fakeMcp([server(MCP.servers.a, MCP.connecting), server(MCP.servers.b, MCP.connecting), server(MCP.servers.c, 'connected')])
    const tracked = track(mcpSettled(mcp.ctx, new AbortController().signal))
    assert.equal(await stateSoon(tracked), PENDING)
    assert.equal(mcp.listening(), 1, 'mcpSettled does not listen for status events while waiting')
    await mcp.set(MCP.servers.c, 'connected')
    assert.equal(await stateSoon(tracked), PENDING, 'an event for a settled server resolved it while two still connect')
    await mcp.set(MCP.servers.a, 'connected')
    assert.equal(await stateSoon(tracked), PENDING, 'resolved while one server is still connecting')
    await mcp.set(MCP.servers.b, 'failed')
    assert.equal(await stateSoon(tracked), RESOLVED)
    assert.equal(mcp.listening(), 0, 'the listener was not removed once settled')
    await mcp.set(MCP.servers.a, MCP.connecting)
    assert.equal(tracked.state(), RESOLVED)
  })

  caseTest('MCP-READY-EP-02', 'signal already aborted', 'a server is connecting but the signal is already aborted: mcpSettled resolves at once, no listener left', async () => {
    const { mcpSettled } = await subject()
    const mcp = fakeMcp([server(MCP.servers.a, MCP.connecting)])
    assert.equal(await stateSoon(track(mcpSettled(mcp.ctx, AbortSignal.abort()))), RESOLVED)
    assert.equal(mcp.listening(), 0)
  })

  caseTest('MCP-READY-ST-02', 'abort while waiting', 'held by a connecting server, mcpSettled resolves (does not reject) when its signal aborts, and removes its listener; the server is still connecting', async () => {
    const { mcpSettled } = await subject()
    const mcp = fakeMcp([server(MCP.servers.a, MCP.connecting)])
    const abort = new AbortController()
    const tracked = track(mcpSettled(mcp.ctx, abort.signal))
    assert.equal(await stateSoon(tracked), PENDING)
    abort.abort(new Error('fbtest abort reason'))
    assert.equal(await stateSoon(tracked), RESOLVED)
    assert.equal(mcp.listening(), 0)
  })

  caseTest('MCP-READY-EP-03', 'never rejects', 'a manager whose list() throws never makes mcpSettled reject: it is resolved at the latest once the signal aborts', async () => {
    const { mcpSettled } = await subject()
    const mcp = fakeMcp([server(MCP.servers.a, MCP.connecting)], { failList: true })
    const abort = new AbortController()
    let tracked
    try { tracked = track(mcpSettled(mcp.ctx, abort.signal)) } catch (e) { assert.fail('mcpSettled threw: ' + e.message) }
    assert.ok([PENDING, RESOLVED].includes(await stateSoon(tracked)), 'rejected: ' + tracked.state())
    await mcp.set(MCP.servers.a, MCP.connecting)
    abort.abort()
    assert.equal(await stateSoon(tracked), RESOLVED)
  })
}

// ================================================================== the manager session's first turn
function registerSession() {
  /** A world whose DSH lists `servers` through a fake mcpManager; `set` changes one server and emits the event on the world ctx. */
  async function worldWith(t, servers) {
    const current = servers.map((s) => structuredClone(s))
    const w = await openInproc(t, { mcpManager: { list: () => structuredClone(current) } })
    const set = async (name, state) => {
      const entry = current.find((s) => s.name === name)
      entry.status = server(name, state).status
      await w.ctx.parallel(MCP.event, name, entry.status)
    }
    return { w, set }
  }

  caseTest('MCP-READY-ST-04', 'manager first turn held until connected', 'while a server is connecting, activating the manager stays pending and no model request is made; once it connects (status event) the activation completes and the manager answers a turn', async (t) => {
    const { w, set } = await worldWith(t, [server(MCP.servers.a, MCP.connecting), server(MCP.servers.b, 'connected')])
    const tracked = track(w.activate())
    await sleep(INPROC.wait.quietMs)
    assert.equal(tracked.state(), PENDING, 'the manager\'s agent/created hook did not wait for the connecting server')
    assert.equal(w.state.requests.length, 0, 'the manager made a model request while a server was connecting')
    await set(MCP.servers.a, 'connected')
    assert.ok(await eventually(() => tracked.state() !== PENDING), 'the activation stayed held after the server connected')
    assert.equal(tracked.state(), RESOLVED)
    assert.equal(await w.nextModel() !== undefined, true, 'the released manager made no model request')
  })

  caseTest('MCP-READY-EP-04', 'no server connecting: not held', 'every listed server already settled (connected, failed, disabled): the manager activates and answers a turn without any status event', async (t) => {
    const { w } = await worldWith(t, [server(MCP.servers.a, 'connected'), server(MCP.servers.b, 'failed'), server(MCP.servers.c, 'disabled')])
    const tracked = track(w.activate())
    assert.ok(await eventually(() => tracked.state() !== PENDING), 'the activation was held with no server connecting')
    assert.equal(tracked.state(), RESOLVED)
    assert.equal(await w.nextModel() !== undefined, true)
  })

  caseTest('MCP-READY-ST-05', 'close while held', 'manager.close() while its first activation is held by a connecting server ends the wait: the activation settles (no hang) and no model request is made', async (t) => {
    const { w } = await worldWith(t, [server(MCP.servers.a, MCP.connecting)])
    const tracked = track(w.activate())
    await sleep(INPROC.wait.quietMs)
    assert.equal(tracked.state(), PENDING, 'harness: the activation was not held')
    w.manager.close()
    assert.ok(await eventually(() => tracked.state() !== PENDING), 'close() did not end the held wait')
    assert.equal(w.state.requests.length, 0)
  })

  caseTest('MCP-READY-EP-05', 'other sessions not held', 'while a server is connecting (the manager held), a plain agent of the same DSH is created and answers its turn', async (t) => {
    const { w } = await worldWith(t, [server(MCP.servers.a, MCP.connecting)])
    const held = track(w.activate())
    const cwd = path.join(w.root, MCP.plainDir)
    fs.mkdirSync(cwd, { recursive: true })
    const creation = w.ctx.agentLoop.createAgent(w.ctx, { sessionId: MCP.plainSession, agentOptions: { provider: INPROC.provider, model: INPROC.models.dshDefault }, meta: { cwd } })
    const created = track(creation)
    assert.ok(await eventually(() => created.state() !== PENDING), 'a plain agent\'s creation was held by the MCP gate')
    assert.equal(created.state(), RESOLVED)
    const plain = await creation
    w.defer(() => plain.dispose())
    const from = w.state.requests.length
    plain.agent.followup(w.p[INPROC.llm].freezeMessage({ id: MCP.plainSession + '-u', role: 'user', content: [{ type: 'text', text: INPROC.userText }], source: { kind: 'user' } }))
    assert.ok(await eventually(() => w.state.requests.length > from), 'the plain agent made no model request while a server was connecting')
    await plain.agent.whenIdle()
    assert.equal(held.state(), PENDING, 'harness: the manager was not held meanwhile')
  })
}
