// Bind source imports to the selected installed DSH SDK without linking or installing dependencies.
// Registration-free: the in-process host and the ManagerHostWorld base the PTC and question suites extend.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'

const HOST = Object.freeze({
  scope: '@deepseek-ai/',
  mcp: '@modelcontextprotocol/',
  core: new URL('../../', import.meta.url).href,
  shared: import.meta.resolve('fishball-shared/package.json'),
  modules: 'node_modules',
  manifest: 'package.json',
  entry: 'lib/index.js',
  persistence: 'dsh-session-persistence-jsonl',
  backend: 'json',
  storage: 'storage',
  sessions: 'sessions',
  compression: 'none',
  defaults: Object.freeze([
    'dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-agent', 'dsh-system-prompt', 'dsh-tools',
    'dsh-llm', 'dsh-storage', 'dsh-sandbox-policy', 'dsh-user-approval', 'dsh-user-questions',
    'dsh-fs-local', 'dsh-subprocess-local', 'dsh-sandbox-local',
  ]),
  executor: Object.freeze({ native: 'dsh-tool-registry-native', ptc: 'dsh-tool-registry-ptc' }),
})

const modulesOf = (selected) => selected.endsWith('/' + HOST.modules) ? selected : join(selected, HOST.modules)
const entryOf = (root, name) => join(root, HOST.scope, name, HOST.entry)
const selectedSdk = DSH_RUNTIME

// The 0.2.1 SDK has a PTC runtime but not the executor this in-process fixture mounts.
// Keep invalid paths loud: only skip an installed SDK that predates the scoped executor.
export const sdkMissing = !selectedSdk
  ? 'Set FBTEST_DSH_RUNTIME to an installed DSH 0.2.2 node_modules directory'
  : existsSync(entryOf(modulesOf(resolve(selectedSdk)), HOST.defaults[0]))
    && !existsSync(entryOf(modulesOf(resolve(selectedSdk)), HOST.executor.ptc))
    && 'The installed DSH SDK does not provide the scoped PTC executor used by this fixture'

export async function openSdk(t) {
  const root = modulesOf(await realpath(resolve(selectedSdk)))
  const runtimeParent = pathToFileURL(join(root, '..', HOST.manifest)).href
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.startsWith(HOST.core)) {
        if (specifier.startsWith(HOST.scope) || specifier.startsWith(HOST.mcp)) {
          return nextResolve(specifier, { ...context, parentURL: runtimeParent })
        }
        if (specifier.startsWith('fishball-shared/')) {
          return nextResolve(specifier, { ...context, parentURL: HOST.shared })
        }
      }
      return nextResolve(specifier, context)
    },
  })
  t.after(() => hook.deregister())
  const host = (name) => import(pathToFileURL(entryOf(root, name)).href)
  const { Context } = await host('cordis')
  return { host, Context }
}

/** Real executors, PTC process/runtime, prompt service, agent loop and JSONL sessions. No model or web server. */
export async function openHost(sdk, home, { executor = 'native', scriptedRuntime, registerFetch = () => () => {} } = {}) {
  const ctx = new sdk.Context()
  let disposal
  const close = () => disposal ??= ctx.fiber.dispose()
  const mount = async (name, config, named = false) => {
    const mod = await sdk.host(name)
    await ctx.plugin(named ? mod : mod.default, config).await()
  }
  try {
    for (const name of HOST.defaults) await mount(name)
    if (scriptedRuntime === undefined) await mount('dsh-ptc-runtime-node')
    else {
      const { PtcRuntime } = await sdk.host('dsh-ptc-runtime')
      // Stub only the script evaluation carrier. The installed PtcExecutor dispatches the bindings.
      await ctx.plugin(class ScriptedRuntime extends PtcRuntime {
        language = 'typescript'
        programFormat = 'function-body'
        retainsState = false
        get sandboxMode() { return ctx.sandboxPolicy.defaultMode }
        resolve(request) { return { ...request, timeoutMs: null } }
        run(spec) { return scriptedRuntime(spec) }
        release() {}
      }).await()
    }
    await mount(HOST.executor[executor], {}, true)
    await mount('dsh-working-directory', { defaultDirectory: home })
    await mount(HOST.persistence, { root: join(home, HOST.sessions), compression: HOST.compression }, true)
    await mount('dsh-session-checkpoint-policy', {}, true)
    await mount('dsh-agent-loop', { agents: [] })
    await mount('dsh-storage-json', { root: join(home, HOST.storage) }, true)
    await mount('dsh-storage-domain', { backend: HOST.backend }, true)
    await mount('dsh-workspace')
    await mount('dsh-tool-ask-user', {}, true)
    ctx.provide('profileContext', { home })
    // Tests can drive registered Fetch handlers without binding a web listener.
    ctx.provide('settings', { describe: () => [] })
    ctx.provide('connection', { fetch: { register: registerFetch } })
    ctx.provide('authorization', {})
    ctx.provide('credentials', {})
    return { ctx, close }
  } catch (error) {
    await close()
    throw error
  }
}

/** One model tool call through DSH's batch executor (the shape both 0.2.2 executors take): `{id, result}`. */
export async function executeTool(agent, name, args, budgetMs) {
  const id = randomUUID()
  const { results } = await agent.ctx.tools.execute({ agent, signal: AbortSignal.timeout(budgetMs), calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }] })
  assert.equal(results[0]?.callId, id)
  return { id, result: results[0].result }
}

/**
 * A scripted provider route made DSH's default model: `respond(request)` is the stream (an async iterable of
 * DSH stream parts). Only the provider is scripted; DSH prepares every request and persists its events.
 */
export async function mountModel({ ctx, sdk }, route, respond) {
  const { LlmAdapter } = await sdk.host('dsh-llm')
  const { default: DefaultModel } = await sdk.host('dsh-agent-default-model')
  const model = { provider: route.provider, id: route.model, name: route.model, inputModalities: ['text'] }
  ctx.llm.registerAdapter([route.provider], new (class extends LlmAdapter {
    providerInfo(id) { return { id, name: id } }
    async listModels() { return [model] }
    async resolveModel() { return model }
    async prepareCall() { return { model, stream: (request) => respond(request) } }
  })())
  await ctx.plugin(DefaultModel, route).await()
}

/** The stream parts of one reply block. */
export async function* replyOf(block) {
  yield { type: 'block-start', index: 0, blockType: block.type }
  yield { type: 'block-end', index: 0, block }
  yield { type: 'finish', reason: { kind: block.type === 'tool-call' ? 'tool-calls' : 'stop' } }
}

/**
 * One throwaway home over the installed SDK, booted as often as a case needs (a boot is a DSH start:
 * openHost, core mounted, the case's body, close). Subclasses set the temp prefix and call budget and
 * mount core their own way (`mount`, `unmount`, `hostOptions`); `api()` is what a case body receives.
 */
export class ManagerHostWorld {
  static tempPrefix = 'fishball-manager-host-'
  static callBudgetMs = 30_000

  /** Opens a world for `t` and runs `scenario(world.api())`. */
  static async run(t, scenario) {
    const world = new this(t)
    await world.open()
    return scenario(world.api())
  }

  constructor(t) { this.t = t }

  async open() {
    this.sdk = await openSdk(this.t)
    const dirs = new TempDirsHelper()
    this.home = dirs.make(this.constructor.tempPrefix)
    this.t.after(() => dirs.removeAll())
    this.main = await import('../../src/main/index.js')
    this.assembleContextFor = (await this.sdk.host('dsh-agent')).assembleContextFor
  }

  api() { return { sdk: this.sdk, home: this.home, boot: (run, options) => this.boot(run, options), inspect: (agent) => this.inspect(agent) } }

  /** The assembled prompt (tools, sections) of the agent's next model request. */
  inspect(agent) { return agent.ctx.systemPrompt.assemble(this.assembleContextFor(agent)) }

  call(agent, name, args) { return executeTool(agent, name, args, this.constructor.callBudgetMs) }

  async boot(run, options = {}) {
    const scope = {}
    const host = await openHost(this.sdk, this.home, this.hostOptions(options, scope))
    try { return await run(await this.mount(host, options, scope)) } finally {
      await this.unmount(scope)
      await host.close()
    }
  }

  hostOptions({ executor, scriptedRuntime } = {}) { return { executor, scriptedRuntime } }
  /** Mounts core in `host`; answers the case body's boot argument. */
  async mount() { throw new Error('ManagerHostWorld.mount is abstract') }
  async unmount() {}
}
