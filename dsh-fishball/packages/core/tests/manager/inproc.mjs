/**
 * An in-process DSH for the R-FIX-CORE manager rows (F05, F06, F07, F08, F15, F18): the current
 * DSH's real parts (cordis, session, projections, agent, system prompt, tools, llm, JSONL
 * persistence, checkpoint policy, agent loop, sandbox and approval policies, default model) in this
 * process, with core's manager session and reminders over it. No DSH process is started.
 *
 * Fakes, and only these:
 * - the model adapter (`fbtest-rfix` provider): answers text at once, records every request, can
 *   hold one turn open ("busy"), and can hold its next catalog read (`state.holdNext`) so a case
 *   orders two overlapping model validations;
 * - `profileContext` = `{home}` (the throwaway root), the one host fact the manager reads;
 * - `agents.create` / `agents.resume` may be wrapped by a case (`faults`) to fail one call, exactly
 *   as DSH would answer it (a thrown error of the SDK's own class).
 * Everything observed is public: the manager session's API, the durable session log, the model
 * requests and the reminder store file the reminders module documents.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { installLoader } from './traced-receiver.mjs'
import { queuePorts } from '../support/queue-ports.mjs'
import { importDsh } from 'fishball-test-helpers/dsh'
import { sleep, until } from 'fishball-test-helpers/wait'

/** fishball-core's own src/ folder (this file is packages/<core>/tests/manager/). */
const SRC = path.join(import.meta.dirname, '..', '..', 'src')

/** DSH's own package and service names (installed SDK), and the fixture world (test data). */
export const INPROC = Object.freeze({
  cordis: 'cordis',
  wake: Object.freeze({ json: 'dsh-storage-json', domain: 'dsh-storage-domain', backend: 'json', dir: 'wake', quietSeconds: 0 }),
  llm: 'dsh-llm',
  persistence: 'dsh-session-persistence-jsonl',
  sessionPersistence: 'dsh-session-persistence',
  checkpoint: 'dsh-session-checkpoint-policy',
  agentLoop: 'dsh-agent-loop',
  defaultModel: 'dsh-agent-default-model',
  /** 0.2.2's tools service runs calls through a separate executor (the events/bridge worlds load it the same way). */
  executor: 'dsh-tool-registry-native',
  plugins: Object.freeze([
    'dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-agent', 'dsh-system-prompt',
    'dsh-tools', 'dsh-llm', 'dsh-storage', 'dsh-sandbox-policy', 'dsh-user-approval',
  ]),
  services: Object.freeze({ agents: 'agents', profileContext: 'profileContext', workspaceRegistry: 'workspaceRegistry', mcpManager: 'mcpManager' }),
  provider: 'fbtest-rfix',
  models: Object.freeze({ dshDefault: 'fbtest-rfix-default', a: 'fbtest-rfix-a', b: 'fbtest-rfix-b', c: 'fbtest-rfix-c' }),
  modelText: 'fbtest rfix ok',
  tempPrefix: 'fbtest-rfix-mgr-',
  idle: 'idle',
  userMessage: 'user/message',
  turnEnd: 'turn/end',
  inboxSpliced: 'agent/inbox/spliced',
  userCancel: Object.freeze({ kind: 'user' }),
  disposedCancel: Object.freeze({ kind: 'disposed' }),
  preStep: 'agent/pre-step',
  agentStatus: 'agent/status',
  running: 'running',
  busyText: 'fbtest-rfix busy turn',
  userText: 'fbtest-rfix user turn',
  /** Core's manager modules (their public exports only; JSDoc names them). */
  modules: Object.freeze({
    session: path.join(SRC, 'manager', 'session.js'),
    reminders: path.join(SRC, 'manager', 'reminders.js'),
    service: path.join(SRC, 'manager', 'service.js'),
    schedule: path.join(SRC, 'manager', 'reminder-schedule.js'),
    persona: path.join(SRC, 'manager', 'persona.js'),
    personaText: path.join(SRC, 'persona.js'),
  }),
  /** The reminders module's documented store (`<profile home>/fishball/reminders.json`) and its bound. */
  store: Object.freeze({ dir: 'fishball', file: 'reminders.json', maxBytes: 4_194_304 }),
  wait: Object.freeze({ settleMs: 20000, pollMs: 25, quietMs: 600 }),
})

let parts
/** The current DSH's parts, imported once (fishball-test-helpers/dsh importDsh, by name). */
function dshParts() {
  const names = [...new Set([INPROC.cordis, INPROC.llm, INPROC.persistence, INPROC.sessionPersistence, INPROC.checkpoint, INPROC.agentLoop, INPROC.defaultModel, ...INPROC.plugins])]
  parts ??= Promise.all(names.map((n) => importDsh(n))).then((mods) => Object.fromEntries(names.map((n, i) => [n, mods[i]])))
  return parts
}
/** One of core's manager modules bound to the current DSH (its `@deepseek-ai/*` imports resolve to it). */
export const coreModule = (file) => importBound(file)

/** A held promise: `wait()` resolves when `open()` is called. */
export function gate() {
  const opened = Promise.withResolvers()
  return { wait: () => opened.promise, open: () => opened.resolve() }
}

/**
 * The model adapter. `state.holdNext` (a promise), when set, is taken by the next catalog call
 * (`listModels`, `resolveModel` or a `prepareCall` that is not a conversation request) and that
 * call waits on it, so a case can make one model validation slow and leave the next one fast.
 */
function fakeModel(LlmAdapter, state) {
  const info = (id) => ({ provider: INPROC.provider, id, name: id, inputModalities: ['text'] })
  const takeHold = async () => {
    const hold = state.holdNext
    state.holdNext = undefined
    if (hold) await hold
  }
  return new (class extends LlmAdapter {
    providerInfo(id) { return { id, name: id } }
    async listModels() { await takeHold(); return Object.values(INPROC.models).map(info) }
    async resolveModel(_provider, id) { await takeHold(); return info(id) }
    async prepareCall(_provider, id) { return { model: info(id), stream: (options) => this.stream(options, id) } }
    async *stream(options, id) {
      state.requests.push({ model: id ?? options.model, messages: JSON.stringify(options.messages ?? []), system: [options.system ?? '', ...(options.messages ?? []).filter((m) => m.role === 'system').map((m) => JSON.stringify(m.content))].join('\n') })
      if (await state.onRequest?.(options) === 'aborted') return
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: INPROC.modelText } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })()
}

/**
 * Opens one world in `root` (a fresh one when omitted). Options:
 * - `model()`: core's own Fishball model setting (undefined = unset);
 * - `reminders`: also run core's reminders on the manager (its tools in the manager's scope);
 * - `faults.create(options, base)` / `faults.resume(options, base)`: wrap DSH's agents calls;
 * - `globalPrompt(ctx)`: registers global prompt entries before the manager (F18);
 * - `beforeManager(ctx)`: adjusts the composed DSH before core's manager session is created (F02: a host without a
 *   tool guard);
 * - `onRequest(options)`: acts inside a model request; returning `'aborted'` ends it with no answer;
 * - `workspaceRegistry`: provided as DSH's `workspaceRegistry` service (a fake of dsh-workspace's public API);
 *   omitted, the world composes none;
 * - `mcpManager`: provided as DSH's `mcpManager` service (a fake of dsh-mcp-manager's `list()`; its status events are
 *   the world ctx's own `mcp-manager/status`); omitted, the world composes none;
 * - `service`: also compose core's manager service around the session as core's main row does (its setup,
 *   setup, bind, start; F02: the service has no mail hooks to publish or prepare), marked ready after the session starts (`world.service`).
 * `world.close()` closes everything; `t.after` removes the root.
 */
export async function openInproc(t, options = {}) {
  const tmp = await realpath(os.tmpdir())
  const root = options.root ?? await mkdtemp(path.join(tmp, INPROC.tempPrefix))
  // Teardown: this world closes first, then (when it made the root) the root is removed. One hook,
  // so the order does not depend on node:test's order of `t.after` hooks.
  const cleanups = []
  t.after(async () => {
    for (const fn of cleanups.reverse()) await fn()
    if (options.root !== undefined) return
    assert.ok(path.dirname(root) === tmp && path.basename(root).startsWith(INPROC.tempPrefix), 'refusing to remove ' + root)
    await rm(root, { recursive: true, force: true })
  })
  const p = await dshParts()
  const ctx = new p[INPROC.cordis].Context()
  const logs = []
  ctx.logger.exporter({ levels: { default: 3 }, export: (m) => logs.push({ name: m.name, type: m.type, text: m.args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ') }) })
  for (const n of INPROC.plugins) await ctx.plugin(p[n].default).await()
  if (typeof ctx.tools.setRoot === 'function') await ctx.plugin(await importDsh(INPROC.executor)).await()
  await ctx.plugin(p[INPROC.defaultModel].default, { provider: INPROC.provider, model: INPROC.models.dshDefault }).await()
  await ctx.plugin(p[INPROC.persistence], { root: path.join(root, 'sessions'), compression: 'none' }).await()
  await ctx.plugin(p[INPROC.checkpoint]).await()
  const state = { requests: [], holdNext: undefined, onRequest: options.onRequest }
  ctx.llm.registerAdapter([INPROC.provider], fakeModel(p[INPROC.llm].LlmAdapter, state))
  await ctx.plugin(p[INPROC.agentLoop].default, { agents: [], maxParallelToolCalls: 1 }).await()
  ctx.provide(INPROC.services.profileContext, { home: root })
  if (options.workspaceRegistry !== undefined) ctx.provide(INPROC.services.workspaceRegistry, options.workspaceRegistry)
  if (options.mcpManager !== undefined) ctx.provide(INPROC.services.mcpManager, options.mcpManager)
  options.globalPrompt?.(ctx)
  options.beforeManager?.(ctx)

  // DSH's agent service, as the manager reads it (`ctx.get('agents')`), with the case's faults.
  const agents = ctx.get(INPROC.services.agents)
  const calls = { create: [], resume: [] }
  for (const op of ['create', 'resume']) {
    const base = agents[op].bind(agents)
    agents[op] = async (o) => { calls[op].push(o.sessionId ?? o.resumeSessionId); return options.faults?.[op] ? options.faults[op](o, base) : base(o) }
  }

  const sessionMod = await coreModule(INPROC.modules.session)
  if (options.service) await installLoader(ctx)
  let reminders, wake
  if (options.service || options.reminders) {
    const config = INPROC.wake
    const storage = await importDsh(config.domain)
    await ctx.plugin(await importDsh(config.json), { root: path.join(root, config.dir) }).await()
    await ctx.plugin(storage, { backend: config.backend, routes: {} }).await()
    wake = await queuePorts({ ctx, storage, delaySeconds: () => config.quietSeconds, activate: () => manager.activate() })
  }
  const service = options.service ? (await coreModule(INPROC.modules.service)).createManagerService(ctx, { ...wake, turns: wake?.driver }) : undefined
  const setupScopes = []
  const manager = sessionMod.createManagerSession(ctx, {
    setup: async (agentCtx, live) => { setupScopes.push(agentCtx); reminders?.registerTools(agentCtx.tools); await service?.setup(agentCtx, live) },
    published: async (live) => { wake?.driver.bind(live) },
    unpublished(live) {
      service?.unpublished(live)
      options.onUnpublished?.()
      wake?.driver.unbind(live)
    },
    model: options.model ?? (() => undefined),
  })
  if (service) {
    service.bind(manager)
    await service.start()
  }
  // The order of core's main row (main/index.js): the record is read (`start()`) before the
  // reminders are created, so their startup delivery can resolve the manager.
  await manager.start()
  service?.markReady()
  if (options.reminders) {
    const remindersMod = await coreModule(INPROC.modules.reminders)
    const { driver, queue, migration } = wake
    reminders = remindersMod.createReminders(ctx, { resolveAgent: manager.resolveAgent, deferStart: true, enqueueWake: queue.enqueue })
    await reminders.wakeSource.ready
    driver.registerSource(reminders.wakeSource)
    await queue.replayOutcomes()
    await reminders.start(migration)
  }
  await wake?.driver.start()

  let closed = false
  const world = {
    root, ctx, p, manager, service, reminders, logs, calls, state, setupScopes,
    /** The manager's live agent (activating it). */
    activate: () => manager.activate(),
    /** One manager tool run on behalf of the live agent; returns `{isError, json}` of the model-facing text. */
    async tool(name, args) {
      const agent = await manager.activate()
      const callId = 'fbtest-rfix-' + Math.random().toString(36).slice(2)
      const signal = new AbortController().signal
      // 0.2.1's tools service runs one call ({callId, name, arguments}); 0.2.2's runs a batch of
      // model tool-call blocks through its executor ({calls, signal} → {results: [{callId, result}]}).
      const result = typeof agent.ctx.tools.setRoot === 'function'
        ? (await agent.ctx.tools.execute({ calls: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }], signal, agent })).results[0].result
        : await agent.ctx.tools.execute({ callId, name, arguments: args, agent, signal })
      const text = result.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
      let json
      try { json = JSON.parse(text) } catch { json = undefined }
      return { isError: result.isError, text, json }
    },
    storeFile: () => path.join(root, INPROC.store.dir, INPROC.store.file),
    /** The durable session log of the manager (its own JSONL persistence, read through DSH's API). */
    sessionsDir: () => path.join(root, 'sessions'),
    async sessionLog() {
      // The agent's own id: `manager.sessionId()` names the manager only once it joined its
      // workspace, and this world composes no workspace registry.
      const agent = await manager.activate()
      await ctx.sessions.flush(agent.session)
      const reader = await ctx.sessionPersistence.open(agent.id, 'read')
      try { return (await reader.read()).events } finally { await reader.close() }
    },
    /** Admissions (`user/message`) of the manager session carrying `needle`. */
    async admissions(needle) { return (await world.sessionLog()).filter((e) => e.type === INPROC.userMessage && JSON.stringify(e.data).includes(needle)) },
    /** The model of the manager's next request: one user turn, then the model that request used. */
    async nextModel() {
      const agent = await manager.activate()
      const from = state.requests.length
      agent.followup(p[INPROC.llm].freezeMessage({ id: 'fbtest-rfix-u' + from, role: 'user', content: [{ type: 'text', text: INPROC.userText }], source: { kind: 'user' } }))
      await until(() => state.requests.length > from, INPROC.wait.settleMs, INPROC.wait.pollMs)
      await agent.whenIdle()
      return state.requests[from]?.model
    },
    async close() {
      if (closed) return
      closed = true
      await wake?.close()
      reminders?.close()
      service?.close()
      manager.close()
      await ctx.fiber.dispose()
    },
  }
  cleanups.push(() => world.close())
  /** Registers `fn` to run at teardown before this world closes (last registered first). */
  world.defer = (fn) => cleanups.push(fn)
  return world
}

/** Waits for `predicate` (a harness wait, not an oracle). */
export const eventually = (predicate, timeoutMs = INPROC.wait.settleMs) => until(predicate, timeoutMs, INPROC.wait.pollMs)

const CRON_CLOCK = Object.freeze({ minuteMs: 60_000, leadMs: 2_000, api: 'Date' })

/** Freeze calendar time during setup, leaving real reminder and SDK timers running. */
export async function reminderClock(t, world, leadMs, startAt = (now) => now) {
  await world.activate()
  t.mock.timers.enable({ apis: [CRON_CLOCK.api], now: startAt(Date.now()) })
  // Close the reminder before restoring Date so its next queued turn cannot jump clocks.
  world.defer(async () => {
    try { await world.close() } finally { t.mock.timers.reset() }
  })
  return {
    // Advance calendar time only; the dispatcher is still woken by its real timer.
    makeDue: () => t.mock.timers.tick(leadMs),
    async eventually(predicate, timeoutMs = INPROC.wait.settleMs) {
      const deadline = performance.now() + timeoutMs
      for (;;) {
        const value = await predicate()
        if (value || performance.now() >= deadline) return value
        await sleep(INPROC.wait.pollMs)
      }
    },
  }
}

/** Place the first cron occurrence one lead interval away, not the next minute by chance. */
export function recurringClock(t, world) {
  return reminderClock(t, world, CRON_CLOCK.leadMs, (now) => {
    const due = Math.ceil((now + CRON_CLOCK.leadMs) / CRON_CLOCK.minuteMs) * CRON_CLOCK.minuteMs
    return due - CRON_CLOCK.leadMs
  })
}
