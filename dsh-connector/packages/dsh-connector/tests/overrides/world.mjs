/**
 * One connector for the override cases, built from the installed SDK's real cordis and
 * cordis-plugin-loader as the C-EXT world is (../contrib/world.mjs):
 * - the connector is a loader row (`cordis:` built-in) whose apply creates the override table, provides
 *   `dshConnectorToolOverrides` on its context and builds the real core tools over it, so disabling or
 *   restarting that row is a connector unload or reload;
 * - every contributor is a real package (package.json with name and version, an entry module) loaded
 *   as its own loader row, so its identity is its loader entry's package; it opens the service in an
 *   inject sub-scope and registers the definitions its case scripts, on every activation;
 * - the core tools are driven through a fake MCP server: `tools/list` and `tools/call` handlers as
 *   populate(server, caller) registers them.
 * Fakes, and only these, of the ports the core tools take: the pair store (`byPrincipal`, `setName`),
 * K1c ManagedState (../mcp-tools/subject.mjs FakeManaged), the session port's `start`, the workspace
 * list and C-EXT's `{list, call}`. They record every call; nothing in them imitates the overrides.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { importSdk } from 'dsh-connector-test-helpers/sdk'
import { until } from 'dsh-connector-test-helpers/wait'
import { FakeManaged } from '../mcp-tools/subject.mjs'
import { FIXTURE, K1, K2, METHOD, OVERRIDE, SUBJECT, WAIT } from './constants.mjs'
import { coreToolsModule, overridesModule } from './subject.mjs'

const SERVICE = OVERRIDE.api.service
const DSH = Object.freeze({ cordis: '@deepseek-ai/cordis', loader: '@deepseek-ai/cordis-plugin-loader', builtinPrefix: 'cordis:', allLevels: 3 })
const json = (value) => JSON.stringify(value)
const worlds = (globalThis[Symbol.for(FIXTURE.hookKey)] ??= new Map())
let worldCounter = 0

export const P = FIXTURE.pairs.p
export const Q = FIXTURE.pairs.q
/** session_start's arguments, a fresh copy. */
export const startArgs = (extra = {}) => ({ ...structuredClone(FIXTURE.start), ...extra })
/** The K1 Caller a full-scope principal's request carries. */
const callerOf = (pair) => ({ scope: K1.SCOPE.full, principalKey: pair.principalKey, generation: FIXTURE.generation, entryKey: pair.entryKey, clientId: pair.clientId })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The `tools/list` and `tools/call` handlers `populate` registers for `caller`. */
function handlersOf(populate, caller) {
  const handlers = new Map()
  populate({ server: { setRequestHandler: (method, handler) => handlers.set(method, handler) } }, caller)
  return handlers
}

/** A contributor package and its activations. */
class Contributor {
  /** One list of register outcomes per activation (`{dispose}` or `{code}`). */
  activationResults = []
  activations = 0
  svc = undefined
  live = false
  constructor(world, pkg, definitions) {
    Object.assign(this, { world, pkg, definitions })
    this.namespace = K2.namespaceOf(pkg)
    this.dir = path.join(world.root, FIXTURE.pluginsDir, String(world.contributors.size))
  }
  /** The override id of `tool` for this plugin (`<namespace>:<tool>`). */
  idOf(tool) { return this.namespace + OVERRIDE.idSeparator + tool }
  /** The outcomes of the latest activation's registrations. */
  get results() { return this.activationResults.at(-1) ?? [] }
  /** `svc.override(def)` → `{dispose}` or `{code}`; any throw other than a ToolContributionError fails the case. */
  override(def, svc = this.svc) {
    try {
      return { dispose: svc.override(def) }
    } catch (error) {
      assert.equal(error?.name, OVERRIDE.errorName, 'override threw something other than a ToolContributionError: ' + error)
      return { code: error.code }
    }
  }
  get fiber() { return this.world.loader.resolve(this.entryId).fiber }
}

/**
 * A world in a fresh temp root, closed and removed by `t`'s cleanup. Options: `timeoutMs` (the
 * per-hook timeout; WAIT.hookTimeoutMs), `contributions` (false: no C-EXT port).
 */
export async function overridesWorld(t, sdk, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), FIXTURE.tempPrefix))
  let world
  t.after(async () => {
    await world?.close()
    assert.ok(path.basename(root).startsWith(FIXTURE.tempPrefix), 'refusing to remove ' + root)
    await rm(root, { recursive: true, force: true })
  })
  world = await openWorld(sdk, root, options)
  return world
}

async function openWorld(sdk, root, { timeoutMs = WAIT.hookTimeoutMs, contributions = true } = {}) {
  const [{ Context }, { Loader }, overridesMod, coreMod] = await Promise.all([
    importSdk(sdk, DSH.cordis), importSdk(sdk, DSH.loader), overridesModule(sdk), coreToolsModule(sdk),
  ])
  const ctx = new Context()
  const logs = []
  ctx.logger.exporter({ levels: { default: DSH.allLevels }, export: (m) => logs.push({ name: m.name, type: m.type, text: m.args.map((a) => (typeof a === 'string' ? a : json(a) ?? String(a))).join(' ') }) })
  await ctx.plugin(Loader)
  const loader = ctx.loader
  const worldId = String(++worldCounter)
  const names = new Map(Object.values(FIXTURE.pairs).map((p) => [p.principalKey, p.name]))
  let sessionSeq = 0

  const ports = {
    /** Every setName(principalKey, name) the body made. */
    setNames: [],
    /** Every sessions.start: {sessionId, args}; then the session's first message once start went on. */
    starts: [],
    firstMessages: [],
    workspaceLists: 0,
    contributedCalls: [],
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
        ports.firstMessages.push(sessionId)
        return { sessionId, running: true }
      },
    },
    workspaces: { async list() { ports.workspaceLists++; return [{ ...FIXTURE.workspace }] } },
  }
  const contributedTool = { name: FIXTURE.contributed.name, description: FIXTURE.contributed.name, inputSchema: { type: 'object' } }
  const contributionsPort = contributions ? {
    list: () => [contributedTool],
    async call(name, args) {
      if (name !== FIXTURE.contributed.name) return undefined
      ports.contributedCalls.push(args)
      return K1.okResult({ value: FIXTURE.contributed.value })
    },
  } : undefined

  const world = {
    sdk, root, ctx, loader, logs, ports,
    contributors: new Map(),
    /** The live override table of the current connector life (undefined before the first). */
    overrides: undefined,
    populate: undefined,
    connectorActivations: 0,
    /** `disabledOverrides` as the owner set it; read by the table on every call. */
    disabledIds: [],
    /** What the scripted hooks did, in order: {hook, tag, …}. */
    journal: [],
    /** The journal as "hook:tag" strings. */
    trace: () => world.journal.map((e) => e.hook + ':' + e.tag),
    /** The override table's owner view. */
    list: () => world.overrides.list(),
    listed: (id) => world.list().find((row) => row.id === id),
    logsWith: (needle) => logs.filter((l) => l.text.includes(needle)),
    /** The session id the next session_start creates. */
    nextSessionId: () => FIXTURE.sessionPrefix + (sessionSeq + 1),
    /** One `tools/call` by `pair`'s principal: the CallToolResult. */
    call(name, args, { pair = P, signal = new AbortController().signal } = {}) {
      return handlersOf(world.populate, callerOf(pair)).get(METHOD.call)({ params: { name, arguments: args } }, { mcpReq: { signal } })
    },
    /** One `tools/call`'s structuredContent. */
    async answer(name, args, options) { return (await world.call(name, args, options)).structuredContent },
    /** `tools/list` for `pair`. */
    toolsList: (pair = P) => handlersOf(world.populate, callerOf(pair)).get(METHOD.list)({ params: {} }, {}),
    /** The same call answered by core tools built without an overrides port (the unchanged behaviour). */
    async plainAnswer(name, args) {
      const plain = coreMod[SUBJECT.coreToolsFactory]({ pairs, mailbox: {}, managed: new FakeManaged(), domain, contributions: contributionsPort, now: () => FIXTURE.epochMs, logger: ctx.logger(FIXTURE.connectorRow) })
      return (await handlersOf(plain, callerOf(P)).get(METHOD.call)({ params: { name, arguments: args } }, { mcpReq: { signal: new AbortController().signal } })).structuredContent
    },
    /** Adds a contributor package and loads its row; `definitions(c)` are registered on every activation. */
    async add(pkg, definitions = () => [], { version = FIXTURE.version } = {}) {
      const c = new Contributor(world, pkg, definitions)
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
    /** `override(def)` from a context with no loader entry (code evaluated outside any profile row). */
    async unidentified(def) {
      let outcome
      await ctx.plugin({
        inject: [SERVICE],
        apply(scope) {
          try { outcome = { dispose: scope[SERVICE].override(def) } } catch (error) { outcome = { code: error.code, name: error.name } }
        },
      })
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
    // The contributor's optional dependency: a sub-scope that activates while the service exists.
    cctx.inject([SERVICE], (scope) => {
      c.svc = scope[SERVICE]
      c.activations++
      c.live = true
      scope.effect(() => () => { c.live = false })
      c.activationResults.push(c.definitions(c).map((def) => c.override(def)))
    })
  })

  loader.builtins.connector = {
    name: FIXTURE.connectorRow,
    apply(cctx) {
      world.connectorActivations++
      const logger = cctx.logger(FIXTURE.connectorRow)
      const overrides = overridesMod[SUBJECT.overridesFactory]({ logger, disabled: () => world.disabledIds, timeoutMs })
      overrides.provide(cctx)
      world.overrides = overrides
      world.populate = coreMod[SUBJECT.coreToolsFactory]({
        pairs, mailbox: {}, managed: ports.managed, domain, contributions: contributionsPort, overrides, now: () => FIXTURE.epochMs, logger,
      })
    },
  }
  world.connectorId = await loader.create({ name: DSH.builtinPrefix + 'connector' })
  await loader.await()
  return world
}

/** One case row, named as every connector suite names them, with the suite's time budget. */
export const overrideCase = (sdk, id, part, title, fn) => test(caseName(sdk, id, part, title), { timeout: WAIT.testMs }, fn)

/** A one-plugin world: `pkg` registers `definitions(c, world)`; answers {world, c}. */
export async function withPlugin(t, sdk, pkg, definitions, options) {
  const world = await overridesWorld(t, sdk, options)
  const c = await world.add(pkg, (contributor) => definitions(contributor, world))
  return { world, c }
}

/** The answer is K1's `operation-failed` refusal. */
export const assertOperationFailed = (answer, label) => assert.deepEqual([answer.ok, answer.code], [false, K1.REFUSAL.operationFailed], (label ?? '') + ' ' + json(answer))

/** Every registration of `c`'s latest activation was accepted. */
export const assertAccepted = (c) => { for (const r of c.results) assert.equal(typeof r.dispose, 'function', 'refused: ' + json(r)) }

/** Waits for `predicate` (a harness wait, not an oracle) and fails with `what`. */
export async function eventually(predicate, what) {
  assert.ok(await until(predicate, WAIT.settleMs, WAIT.pollMs), 'timed out: ' + what)
}

// ------------------------------------------------------------------------------------------------
// Scripted hooks. Each records itself in world.journal; set_name's hooks append a mark and their tag
// to the name, so an answer shows which hooks ran and in what order.

const { mark } = FIXTURE

/** set_name's name after `tags`' before hooks (outer → inner). */
export const beforeName = (name, ...tags) => name + tags.map((tag) => mark.before + tag).join('')
/** `name` after `tags`' after hooks, in the order given. */
export const afterName = (name, ...tags) => name + tags.map((tag) => mark.after + tag).join('')

/** A `before` that appends `>tag` to set_name's name. */
export const tagBefore = (world, tag) => (args, call) => {
  world.journal.push({ hook: 'before', tag, args: structuredClone(args), call })
  return { ...args, name: args.name + mark.before + tag }
}
/** An `after` that appends `<tag` to the answer's name. */
export const tagAfter = (world, tag) => (answer, call) => {
  world.journal.push({ hook: 'after', tag, answer: structuredClone(answer), call })
  return { ...answer, name: answer.name + mark.after + tag }
}
/** A wrap of set_name with both tagging hooks; `extra` replaces or adds fields. */
export const wrapping = (world, tag, extra = {}) => ({ tool: FIXTURE.tool.named, before: tagBefore(world, tag), after: tagAfter(world, tag), ...extra })
/**
 * A replacement of set_name: with `next` it runs the built-in (on its arguments) and appends
 * `#tag`; without, it answers `{name: tag}` and the built-in never runs.
 */
export const replacing = (world, tag, { next = true, extra = {} } = {}) => ({
  tool: FIXTURE.tool.named,
  async replace(args, call, inner) {
    world.journal.push({ hook: 'replace', tag, args: structuredClone(args), call })
    if (!next) return { ok: true, name: tag }
    const answer = await inner()
    return { ...answer, name: answer.name + mark.replaced + tag }
  },
  ...extra,
})
/** A session_start override with an `afterManaged` stage that records what it saw. */
export const staging = (world, tag, { hold = 0, fail, extra = {} } = {}) => ({
  tool: FIXTURE.tool.start,
  stages: {
    async [OVERRIDE.stage.afterManaged](input, call) {
      world.journal.push({
        hook: OVERRIDE.stage.afterManaged, tag, input: { ...input }, call,
        manager: world.ports.managed.managerOf(input.sessionId) ?? null,
        firstMessageSent: world.ports.firstMessages.includes(input.sessionId),
      })
      if (hold > 0) await sleep(hold)
      if (fail !== undefined) return fail()
    },
  },
  ...extra,
})

/** How a scripted hook fails (the design note's failure kinds). */
export const FAILURE_KIND = Object.freeze({ throws: 'throws', rejects: 'rejects', hangs: 'hangs', invalid: 'invalid' })
/**
 * A hook that records itself under `tag` and fails as `kind`; `invalid` returns `invalidValue`.
 * The thrown text is FIXTURE.secret, which must never reach a log line.
 */
export const failing = (world, hook, tag, kind, invalidValue) => (...args) => {
  world.journal.push({ hook, tag })
  if (kind === FAILURE_KIND.throws) throw new Error(FIXTURE.secret)
  if (kind === FAILURE_KIND.rejects) return Promise.reject(new Error(FIXTURE.secret))
  if (kind === FAILURE_KIND.hangs) return new Promise(() => {})
  return invalidValue
}

/** A gate: `hold` resolves when `release`d; `reached` once something waits on it. */
export function gate() {
  const reached = Promise.withResolvers()
  const released = Promise.withResolvers()
  return { reached: reached.promise, release: () => released.resolve(), hold: () => { reached.resolve(); return released.promise } }
}

export { sleep }
