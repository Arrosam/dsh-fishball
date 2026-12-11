/**
 * The F-FACADE worlds, one class per level (each subclass adds only what its rows need):
 * - FacadeWorld: core's façade over the fake link (fakes.mjs, K1 shapes), mounted into a recording
 *   tools registry; for rows that drive the façade's own API (present, attention, X12, the count);
 * - AgentFacadeWorld: one Fishball DSH from the current DSH's real parts (cordis, session, tools, agent
 *   loop, storage, logger) whose model is a fake adapter that records every request (the tool schemas
 *   Fishball's model is offered and the messages it sees) and can be scripted to call one tool; the
 *   façade is mounted on its `ctx.tools`;
 * - EventsFacadeWorld: also core's real events module with the façade's `present` as Fishball's
 *   presenter, and interceptor plugins (real cordis plugins whose registration is an effect of their fiber).
 * Everything observed is public: the model requests, the link's calls, the façade's answers and DSH's tool results.
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { importDsh } from 'fishball-test-helpers/dsh'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { until } from 'fishball-test-helpers/wait'
import { dshParts } from '../support/events-dsh.mjs'
import { DSH, FIXTURE, TOOL, WAIT } from './constants.mjs'
import { FakeLink } from './fakes.mjs'
import { eventsModule, makeBridge } from './subject.mjs'
import { SOURCE } from '../support/targets-oracle.mjs'
import { WAKE_CONTRACT } from '../events/constants.mjs'

const json = (value) => JSON.stringify(value)
const textOf = (args) => args.map((a) => (typeof a === 'string' ? a : json(a))).join(' ')

/** The current DSH's parts of one Fishball DSH, imported once per process. */
let parts
const dshPartsOnce = () => (parts ??= dshParts([DSH.cordis, DSH.llm, DSH.storageDomain, DSH.storageJson, DSH.persistence, DSH.checkpoint, DSH.agentLoop, ...DSH.sdkPlugins]))

export class FacadeWorld {
  logs = []
  #closers = []

  /**
   * Opens a world of this class; `t.after` closes it.
   * @param {{tools: object[], status?: object, answers?: object}} linkOptions the fake link
   * @param {{gate?: object, imagesSupported?: boolean, attachments?: () => object}} options for the façade's
   *   factory (`imagesSupported` is a boolean here; subject.mjs passes it as `() => boolean`)
   */
  static async open(t, linkOptions, options = {}) {
    const world = new this()
    t.after(() => world.close())
    world.link = new FakeLink(linkOptions)
    await world.boot()
    world.bridge = await makeBridge({ tools: world.toolsService(), link: world.link, logger: world.logger(), ...options })
    world.onClose(() => world.bridge.close())
    await world.afterBridge()
    return world
  }

  onClose(fn) { this.#closers.push(fn) }
  async close() { while (this.#closers.length > 0) await this.#closers.pop()() }
  /** Overridden by worlds that run a DSH. */
  async boot() {}
  async afterBridge() {}
  /** A recording tools registry: the façade's ToolDefinitions, while mounted, and how often it registered and withdrew one. */
  toolsService() {
    this.registered = new Set()
    this.churn = { registered: 0, withdrawn: 0 }
    return {
      register: (definition) => {
        this.registered.add(definition)
        this.churn.registered += 1
        return () => { this.churn.withdrawn += 1; this.registered.delete(definition) }
      },
    }
  }
  /** A logger recording every line of any level. */
  logger() {
    return new Proxy({}, { get: (_t, type) => (typeof type === 'symbol' ? undefined : (...args) => { this.logs.push({ type, text: textOf(args) }) }) })
  }
  logsWith(needle) { return this.logs.filter((l) => l.text.includes(needle)) }
}

export class AgentFacadeWorld extends FacadeWorld {
  requests = []
  #script = []
  #turnSeq = 0

  async boot() {
    const dirs = new TempDirsHelper()
    this.root = dirs.make(FIXTURE.tempPrefix)
    this.onClose(() => dirs.removeAll())
    const p = await dshPartsOnce()
    const ctx = this.ctx = new p[DSH.cordis].Context()
    this.onClose(() => ctx.fiber.dispose())
    ctx.logger.exporter({ levels: { default: DSH.allLevels }, export: (m) => this.logs.push({ name: m.name, type: m.type, text: textOf(m.args) }) })
    for (const n of DSH.sdkPlugins) await ctx.plugin(p[n].default).await()
    if (typeof ctx.tools.setExecutor === 'function') await ctx.plugin(await importDsh(DSH.executor)).await()
    await ctx.plugin(p[DSH.storageJson], { root: path.join(this.root, 'domain') }).await()
    await ctx.plugin(p[DSH.storageDomain], { backend: 'json', routes: {} }).await()
    await ctx.plugin(p[DSH.persistence], { root: path.join(this.root, 'sessions'), compression: 'none' }).await()
    await ctx.plugin(p[DSH.checkpoint]).await()
    ctx.llm.registerAdapter([FIXTURE.provider], this.#fakeModel(p[DSH.llm].LlmAdapter))
    this.freezeMessage = p[DSH.llm].freezeMessage
    await ctx.plugin(p[DSH.agentLoop].default, { agents: [], maxParallelToolCalls: 1 }).await()
    const cwd = path.join(this.root, FIXTURE.cwdName)
    fs.mkdirSync(cwd)
    const handle = await ctx.agentLoop.createAgent(ctx, { sessionId: FIXTURE.session, agentOptions: { provider: FIXTURE.provider, model: FIXTURE.model }, meta: { cwd } })
    this.onClose(() => handle.dispose())
    this.agent = handle.agent
  }
  toolsService() { return this.ctx.tools }
  logger() { return this.ctx.logger(FIXTURE.loggerName) }

  /** The fake model: one scripted tool call per `modelCalls`, otherwise a plain answer. */
  #fakeModel(LlmAdapter) {
    const { requests } = this
    const script = this.#script
    let callSeq = 0
    return new (class FakeModel extends LlmAdapter {
      async *stream(options) {
        requests.push({ tools: structuredClone(options.tools ?? []), messages: structuredClone(options.messages) })
        const call = options.messages.at(-1)?.role === DSH.toolRole ? undefined : script.shift()
        if (call !== undefined) {
          const block = { type: DSH.block.toolCall, id: FIXTURE.callId + ++callSeq, name: call.name, arguments: json(call.args) }
          yield { type: 'block-start', index: 0, blockType: DSH.block.toolCall }
          yield { type: 'block-end', index: 0, block }
          yield { type: 'finish', reason: { kind: DSH.finish.toolCalls } }
          return
        }
        yield { type: 'block-start', index: 0, blockType: DSH.block.text }
        yield { type: 'block-end', index: 0, block: { type: DSH.block.text, text: FIXTURE.modelText } }
        yield { type: 'finish', reason: { kind: DSH.finish.stop } }
      }
    })()
  }

  /** Waits (harness) until `started()` and Fishball is idle again. */
  async settle(started) {
    const ok = await until(async () => {
      if (!started()) return false
      await this.agent.whenIdle()
      return this.agent.status === DSH.idle
    }, WAIT.settleMs, WAIT.pollMs)
    assert.ok(ok, 'timed out waiting for Fishball\'s turn')
  }
  /** Starts one user turn and waits until Fishball is idle; returns the turn's model requests. */
  async turn(text = FIXTURE.userText) {
    const from = this.requests.length
    this.agent.followup(this.freezeMessage({ id: 'fbtest-u' + ++this.#turnSeq, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }))
    await this.settle(() => this.requests.length > from)
    return this.requests.slice(from)
  }
  /** The tool schemas of the turn's first model request: what Fishball's model is offered. */
  async offered() {
    const [first] = await this.turn()
    assert.ok(first, 'no model request in the turn')
    return first.tools
  }
  /** The model calls `name` with `args` once; returns the tool result message DSH gave it. */
  async modelCalls(name, args) {
    this.#script.push({ name, args })
    const turn = await this.turn()
    const result = turn.flatMap((r) => r.messages).findLast((m) => m.role === DSH.toolRole)
    assert.ok(result, `the model's call of ${name} got no tool result: ${json(turn.map((r) => r.messages.at(-1)))}`)
    return result
  }
  modelRequestsWith(needle) { return this.requests.filter((r) => json(r.messages).includes(needle)) }
}

export class EventsFacadeWorld extends AgentFacadeWorld {
  async afterBridge() {
    const [mod, storageDomain] = await Promise.all([eventsModule(), importDsh(DSH.storageDomain)])
    const ledger = await mod.openLedger(this.ctx, storageDomain)
    this.onClose(() => ledger.close())
    const { link, bridge } = this
    this.events = mod.createEvents({
      table: ledger.table,
      // MULTI-1 seam (relayed 2026-11-18): the world's one target is SOURCE.a.
      link: { ack: (receipts) => link.callTool(TOOL.inboxAck, { receipts }), live: (s) => s?.targetId === SOURCE.a.targetId && s?.endpointEpoch === SOURCE.a.endpointEpoch },
      fishball: { activate: async () => this.agent, present: (event) => bridge.present(event) },
      logger: this.logger(),
      // WAKE-BATCH: the F-FACADE rows expect a wake per event at once; a 0 s quiet window keeps
      // that timing (harness choice, as events/subject.mjs). Nothing passed before WAKE exists.
      ...(WAKE_CONTRACT.immediate === undefined ? {} : { batching: () => WAKE_CONTRACT.immediate }),
    })
    this.onClose(async () => { this.events.close() })
    await this.events.recover()
  }
  /** A plugin of the Fishball DSH registering `types`; `seen` records what its handler got. */
  async interceptor(pluginId, types) {
    const seen = []
    const { service } = this.events
    await this.ctx.plugin({
      name: pluginId,
      apply(pctx) { pctx.effect(() => service.intercept({ pluginId, types }, async (event, ctl) => { seen.push(event); await ctl.accept() })) },
    })
    return { seen }
  }
  /**
   * Hands one polled event to core. `wakes`: waits until Fishball's model is asked and Fishball is idle
   * again; otherwise (intake has already settled the event: intercepted, or a copy already taken) waits
   * a quiet spell for a wake that must not come.
   */
  async deliver(event, { wakes = true } = {}) {
    const from = this.requests.length
    await this.events.intake(event, SOURCE.a)
    if (wakes) await this.settle(() => this.requests.length > from)
    else await until(() => this.requests.length > from, WAIT.quietMs, WAIT.pollMs)
    await this.agent.whenIdle()
  }
}
