/**
 * One connector for the name-shadowing cases, built from the installed SDK's real cordis and cordis-plugin-loader
 * as the C-EXT world is (../contrib/world.mjs):
 * - the connector is a loader row (`cordis:` built-in) whose apply creates the real contribution registry, provides
 *   `dshConnectorTools` (K2) and `dshConnectorToolOverrides` (v2) on its context and builds the real core tools over
 *   the registry, so disabling or restarting that row is a connector unload or reload;
 * - every contributor is a real package (package.json with name and version, an entry module) loaded as its own
 *   loader row, so its identity is its loader entry's package; it opens both services in an inject sub-scope and
 *   registers the shadows and K2 tools its case scripts, on every activation;
 * - the core tools are driven through a fake MCP server: the `tools/list` and `tools/call` handlers
 *   populate(server, caller) registers, for a full-power or a pair-only caller.
 * Fakes, and only these: the K1 mailbox and router (../contrib/world.mjs), the pair store (`byPrincipal`, `setName`),
 * K1c ManagedState (../mcp-tools/subject.mjs FakeManaged), the session port's `start` and the workspace list. They
 * record every call; nothing in them imitates the shadowing.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { UNKNOWN_TOOL_CODE } from 'dsh-connector-test-helpers/connector-world/constants'
import { importSdk } from 'dsh-connector-test-helpers/sdk'
import { until } from 'dsh-connector-test-helpers/wait'
import { FakeMailbox, FakeRouter } from '../contrib/world.mjs'
import { FakeManaged } from '../mcp-tools/subject.mjs'
import { FIXTURE, K1, K2, METHOD, SHADOWING, WAIT } from './constants.mjs'
import { factories } from './subject.mjs'

const DSH = Object.freeze({ cordis: '@deepseek-ai/cordis', loader: '@deepseek-ai/cordis-plugin-loader', builtinPrefix: 'cordis:', allLevels: 3 })
const SHADOW_SERVICE = SHADOWING.service
const TOOLS_SERVICE = K2.TOOLS_API.service
const json = (value) => JSON.stringify(value)
const worlds = (globalThis[Symbol.for(FIXTURE.hookKey)] ??= new Map())
let worldCounter = 0

export const P = FIXTURE.pairs.p
/** The caller scopes of the decision table (K1 SCOPE). */
export const SCOPE = K1.SCOPE
/** session_start's arguments, a fresh copy. */
export const startArgs = (extra = {}) => ({ ...structuredClone(FIXTURE.start), ...extra })
/** A K2 success result. */
export const ok = (data = {}) => ({ ok: true, data })
/** The answer a shadow of `c` gives by default: it names its package. */
export const servedBy = (c) => ({ [FIXTURE.served]: c.pkg, ok: true })

/** The `tools/list` and `tools/call` handlers `populate` registers for a caller of `scope`. */
function handlersOf(populate, scope, pair = P) {
  const handlers = new Map()
  const caller = { scope, principalKey: pair.principalKey, generation: FIXTURE.generation, entryKey: pair.entryKey, clientId: pair.clientId }
  populate({ server: { setRequestHandler: (method, handler) => handlers.set(method, handler) } }, caller)
  return handlers
}

/** `register(def)` on `svc` → `{dispose}` or `{code}`; any throw other than a ToolContributionError fails the case. */
function registered(svc, def) {
  try {
    return { dispose: svc.register(def) }
  } catch (error) {
    assert.equal(error?.name, SHADOWING.errorName, 'register threw something other than a ToolContributionError: ' + error)
    return { code: error.code }
  }
}

/** A contributor package and its activations. */
class Contributor {
  /** Every execute call: {name, args, call}. */
  calls = []
  /** Scripted behaviour per tool name (shadow name or K2 local name); default: servedBy. */
  behaviour = {}
  /** One {shadows, tools} list of register outcomes per activation. */
  activationResults = []
  activations = 0
  live = false
  constructor(world, pkg, script) {
    Object.assign(this, { world, pkg, script })
    this.namespace = K2.namespaceOf(pkg)
    this.dir = path.join(world.root, FIXTURE.pluginsDir, String(world.contributors.size))
  }
  /** A definition named `name` whose execute records the call and runs the scripted behaviour. */
  definition(name, extra = {}) {
    const c = this
    return {
      name, description: FIXTURE.description, inputSchema: FIXTURE.inputSchema, codes: [FIXTURE.declaredCode],
      async execute(args, call) {
        c.calls.push({ name, args, call })
        return (c.behaviour[name] ?? (() => ok({ [FIXTURE.served]: c.pkg })))(args, call)
      },
      ...extra,
    }
  }
  /** The latest activation's outcomes. */
  get results() { return this.activationResults.at(-1) ?? { shadows: [], tools: [] } }
  /** The latest activation's shadow outcomes. */
  get shadows() { return this.results.shadows }
  shadow(def, svc = this.shadowSvc) { return registered(svc, def) }
  tool(def, svc = this.toolsSvc) { return registered(svc, def) }
  /** Execute calls of `name` so far. */
  callsOf(name) { return this.calls.filter((c) => c.name === name) }
  /** The public name of this package's K2 tool `local`. */
  publicName(local = FIXTURE.local) { return this.namespace + K2.NAMESPACE.separator + local }
  get fiber() { return this.world.loader.resolve(this.entryId).fiber }
}

/** A world in a fresh temp root, closed and removed by `t`'s cleanup. */
export async function shadowWorld(t, sdk) {
  const root = await mkdtemp(path.join(os.tmpdir(), FIXTURE.tempPrefix))
  let world
  t.after(async () => {
    await world?.close()
    assert.ok(path.basename(root).startsWith(FIXTURE.tempPrefix), 'refusing to remove ' + root)
    await rm(root, { recursive: true, force: true })
  })
  world = await openWorld(sdk, root)
  return world
}

async function openWorld(sdk, root) {
  const [{ Context }, { Loader }, made] = await Promise.all([importSdk(sdk, DSH.cordis), importSdk(sdk, DSH.loader), factories(sdk)])
  const ctx = new Context()
  const logs = []
  ctx.logger.exporter({ levels: { default: DSH.allLevels }, export: (m) => logs.push({ name: m.name, type: m.type, text: m.args.map((a) => (typeof a === 'string' ? a : json(a) ?? String(a))).join(' ') }) })
  await ctx.plugin(Loader)
  const loader = ctx.loader
  const worldId = String(++worldCounter)
  const names = new Map(Object.values(FIXTURE.pairs).map((p) => [p.principalKey, p.name]))
  let sessionSeq = 0

  const ports = {
    /** Every setName(principalKey, name) the built-in set_name made. */
    setNames: [],
    /** Every sessions.start the built-in session_start made. */
    starts: [],
    managed: new FakeManaged(),
  }
  const pairs = {
    byPrincipal: (key) => (names.has(key) ? { principalKey: key, name: names.get(key) } : undefined),
    async setName(principalKey, name) { ports.setNames.push({ principalKey, name }); return { ok: true, name } },
  }
  const domain = {
    sessions: {
      async start(args, { onCreated }) {
        const sessionId = FIXTURE.sessionPrefix + ++sessionSeq
        ports.starts.push({ sessionId, args: structuredClone(args) })
        await onCreated(sessionId)
        return { sessionId, running: true }
      },
    },
    workspaces: { async list() { return [{ ...FIXTURE.workspace }] } },
  }
  const coreTools = (contributions, logger) => made.createCoreTools({
    pairs, mailbox: {}, managed: ports.managed, domain, contributions, now: () => FIXTURE.epochMs, logger,
  })

  const world = {
    sdk, root, ctx, loader, logs, ports,
    contributors: new Map(),
    connectorActivations: 0,
    /** notifications/tools/list_changed the registry asked for (onToolsChanged). */
    listChanges: 0,
    overrides: undefined,
    populate: undefined,
    /** The owner view (settings state `overrides`). */
    rows: () => world.overrides.list(),
    /** `tools/list` for a caller of `scope`. */
    async toolsList(scope = SCOPE.full) { return (await handlersOf(world.populate, scope).get(METHOD.list)({ params: {} }, {})).tools },
    async names(scope) { return (await world.toolsList(scope)).map((tool) => tool.name) },
    /** The entry `tools/list` gives a full-power caller for `name`. */
    async entry(name) { return (await world.toolsList()).find((tool) => tool.name === name) },
    /** One `tools/call`: `{result}` (a CallToolResult) or `{unknown: true}` (JSON-RPC Invalid params). */
    async reply(name, args, { scope = SCOPE.full, signal = new AbortController().signal } = {}) {
      try {
        return { result: await handlersOf(world.populate, scope).get(METHOD.call)({ params: { name, arguments: args } }, { mcpReq: { signal } }) }
      } catch (error) {
        assert.equal(error?.code, UNKNOWN_TOOL_CODE, 'tools/call threw something other than "unknown tool": ' + error)
        return { unknown: true }
      }
    },
    /** One `tools/call`'s structuredContent. */
    async answer(name, args, options) {
      const reply = await world.reply(name, args, options)
      assert.ok(reply.result, name + ' is an unknown tool')
      return reply.result.structuredContent
    },
    /** The built-in's answer to the same call: core tools built with no contributions at all. */
    async builtInAnswer(name, args) {
      const plain = coreTools(undefined, ctx.logger(FIXTURE.connectorRow))
      return (await handlersOf(plain, SCOPE.full).get(METHOD.call)({ params: { name, arguments: args } }, { mcpReq: { signal: new AbortController().signal } })).structuredContent
    },
    /** Waits until the registry asked for a list_changed after `before`. */
    listChangedSince: (before) => until(() => world.listChanges > before, WAIT.settleMs, WAIT.pollMs),
    /**
     * Adds a contributor package and loads its row. On every activation it registers `shadows(c)` through
     * dshConnectorToolOverrides and `tools(c)` through dshConnectorTools, in that order.
     */
    async add(pkg, { shadows = () => [], tools = () => [], version = FIXTURE.version } = {}) {
      const c = new Contributor(world, pkg, { shadows, tools })
      world.contributors.set(c.dir, c)
      fs.mkdirSync(c.dir, { recursive: true })
      fs.writeFileSync(path.join(c.dir, 'package.json'), json({ name: pkg, version, type: 'module', main: 'index.mjs' }))
      fs.writeFileSync(path.join(c.dir, 'index.mjs'), `export function apply(ctx, config) { return globalThis[Symbol.for(${json(FIXTURE.hookKey)})].get(config.world)(ctx, config) }\n`)
      c.entryId = await loader.create({ name: pathToFileURL(path.join(c.dir, 'index.mjs')).href, config: { world: worldId, contributor: c.dir } })
      await loader.await()
      return c
    },
    async disable(c) { await loader.update(c.entryId, { disabled: true }); await loader.await() },
    async enable(c) { await loader.update(c.entryId, { disabled: null }); await loader.await() },
    async restart(c) { await c.fiber.restart(); await loader.await() },
    async uninstall(c) { loader.remove(c.entryId); await loader.await() },
    async disableConnector() { await loader.update(world.connectorId, { disabled: true }); await loader.await() },
    async restartConnector() { await loader.resolve(world.connectorId).fiber.restart(); await loader.await() },
    /** `register(def)` on the shadow service from a context with no loader entry (code outside any profile row). */
    async unidentified(def) {
      let outcome
      await ctx.plugin({ inject: [SHADOW_SERVICE], apply(scope) { outcome = registered(scope[SHADOW_SERVICE], def) } })
      assert.ok(outcome, 'harness: the service was not reachable from the root context')
      return outcome
    },
    async close() {
      worlds.delete(worldId)
      await ctx.fiber.dispose()
    },
  }

  worlds.set(worldId, (cctx, config) => {
    const c = world.contributors.get(config.contributor)
    // The contributor's optional dependency: a sub-scope that activates while both services exist.
    cctx.inject([SHADOW_SERVICE, TOOLS_SERVICE], (scope) => {
      c.shadowSvc = scope[SHADOW_SERVICE]
      c.toolsSvc = scope[TOOLS_SERVICE]
      c.activations++
      c.live = true
      scope.effect(() => () => { c.live = false })
      c.activationResults.push({ shadows: c.script.shadows(c).map((def) => c.shadow(def)), tools: c.script.tools(c).map((def) => c.tool(def)) })
    })
  })

  loader.builtins.connector = {
    name: FIXTURE.connectorRow,
    apply(cctx) {
      world.connectorActivations++
      const logger = cctx.logger(FIXTURE.connectorRow)
      const contributions = made.createContributions({
        mailbox: new FakeMailbox(), router: new FakeRouter(), sessionExists: () => false, onToolsChanged: () => { world.listChanges++ }, logger, now: () => FIXTURE.epochMs,
      })
      contributions.provide(cctx)
      world.overrides = made.createToolOverrides({ contributions })
      world.overrides.provide(cctx)
      world.populate = coreTools(contributions, logger)
    },
  }
  world.connectorId = await loader.create({ name: DSH.builtinPrefix + 'connector' })
  await loader.await()
  return world
}

/** One case row, named as every connector suite names them, with the suite's time budget. */
export const shadowCase = (sdk, id, part, title, fn, options = {}) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs, ...options }, fn)

/** A world where each `[pkg, names]` registers a default shadow of every name in `names`, in that order; answers {world, cs}. */
export async function withShadows(t, sdk, ...plugins) {
  const world = await shadowWorld(t, sdk)
  const cs = []
  for (const [pkg, names, options] of plugins) cs.push(await world.add(pkg, { shadows: (c) => names.map((name) => c.definition(name)), ...options }))
  for (const c of cs) assertAccepted(c)
  return { world, cs }
}

/** Every registration of `c`'s latest activation was accepted. */
export function assertAccepted(c) {
  for (const r of [...c.results.shadows, ...c.results.tools]) assert.equal(typeof r.dispose, 'function', c.pkg + ' refused: ' + json(r))
}

/** `name` is served by `c`'s shadow (null: by the built-in): tools/list's entry, the owner view and a call agree. */
export async function assertExposed(world, name, c, args = name === FIXTURE.tool.start ? startArgs() : { name: FIXTURE.name }, label = '') {
  const entry = await world.entry(name)
  const meta = entry?._meta?.[K2.CONTRIBUTOR_META_KEY]
  if (c === null) {
    assert.deepEqual(entry, K1.toolDefinition(name), label + ' tools/list does not hold the built-in ' + name)
    assert.deepEqual(await world.answer(name, args), await world.builtInAnswer(name, args), label + ' a call did not reach the built-in')
    return
  }
  assert.equal(meta?.plugin, c.pkg, label + ' tools/list does not name ' + c.pkg + ': ' + json(entry?._meta))
  const before = c.callsOf(name).length
  assert.deepEqual(await world.answer(name, args), servedBy(c), label + ' a call did not reach ' + c.pkg)
  assert.equal(c.callsOf(name).length, before + 1, label + ' ' + c.pkg + "'s execute did not run once")
}

/** The owner view's group of `tool` as [plugin | 'built-in', state] pairs, newest first. */
export const groupOf = (world, tool) => world.rows().find((group) => group.tool === tool)?.rows.map((row) => [row.builtIn ? BUILT_IN : row.plugin, row.state])
export const BUILT_IN = 'built-in'

/** Waits for `predicate` (a harness wait, not an oracle) and fails with `what`. */
export async function eventually(predicate, what) {
  assert.ok(await until(predicate, WAIT.settleMs, WAIT.pollMs), 'timed out: ' + what)
}

/**
 * A held execute: resolves with what `release` gives, or (unless `settleOnAbort` is false) with a success once its
 * signal fires, so an aborted call never hangs the case; `reached` resolves with the call once one waits on it.
 */
export function gate({ settleOnAbort = true } = {}) {
  const reached = Promise.withResolvers()
  const released = Promise.withResolvers()
  return {
    reached: reached.promise,
    release: (result) => released.resolve(result),
    behaviour: (_args, call) => {
      reached.resolve(call)
      if (!settleOnAbort) return released.promise
      return Promise.race([released.promise, new Promise((resolve) => call.signal.addEventListener('abort', () => resolve(ok()), { once: true }))])
    },
  }
}
