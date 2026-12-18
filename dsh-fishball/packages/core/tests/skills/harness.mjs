/**
 * In-process Fishball child for the executable T-SK cases, on the current DSH.
 *
 * The composition uses the current DSH's real public services: Cordis, `SkillRegistry`,
 * `ToolsService`/`ToolRuntime`, `SystemPrompt`, and a `SandboxedFileSystem` in read-only mode as the
 * child's ordinary `ctx.fs`. It also has an approval service that only records requests. The manager
 * is one `createScope` generation keyed by its live agent object. The instance's public
 * `registerPrivateSkills(manager, { home, guard, taskArgument })` (core's src/manager/skills.js) is the only entry point:
 * the fake manager records the main setup (`registerSetup`) and the task setup (`registerTaskSetup`), and the harness
 * replays them, with S03's frozen identity (core's roles.js `sessionIdentity`) as the third argument, for each manager
 * generation and each task Session, which is how DSH/core call role setups (DESIGN §41.1 S03). `guard` is S02's real
 * `createTaskTools({port}).register` over a binding map this harness holds (sessionId -> taskId, the preset board state).
 * Workers are other scope keys. The global view is a lookup with no scope.
 *
 * Observation points are public only: tool results, the registry views per scope, tool
 * visibility per scope, the files under a temp fixture home, the stock native oracle, and
 * the fs trace. Nothing here reads or imitates the SK implementation.
 */
import assert from 'node:assert/strict'
import { chmod, lstat, mkdir, readdir, readFile, readlink } from 'node:fs/promises'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'
import { TASK_TOOL } from '../../contracts/constants.js'
import { CONTRACT, HARNESS, LAYOUT, SDK_PACKAGES } from './constants.mjs'
import { freshTempDir, removeTempDir } from './fixtures.mjs'
import { traced } from './fs-trace.mjs'

const TOOL_NAMES = Object.freeze(Object.values(CONTRACT.tool))
/** 0.2.2's ToolExecutor for prompt assembly only: declares each tool's schema, executes nothing. */
const SESSION_PLUGINS = ['dsh-session-data-persisted', 'dsh-session-projection']
/** Services an agent's scoped context can reach (the manager setup's needs plus the ordinary fs). */
const HOST_INJECT = Object.freeze(['skills', 'tools', 'systemPrompt', 'fs', 'sandboxPolicy', 'approval'])

/** The SK modules (bound to the current DSH) and the current DSH's services, imported once per process. */
let modules
export function skModules() {
  modules ??= (async () => {
    const [skills, store, taskTools, roles, cordis, scope, tools, systemPrompt, fsSandbox, registry] = await Promise.all([
      importBound(CONTRACT.modules.skills), importBound(CONTRACT.modules.store),
      importBound(CONTRACT.modules.taskTools), importBound(CONTRACT.modules.roles),
      importDsh(SDK_PACKAGES.cordis), importDsh(SDK_PACKAGES.scope), importDsh(SDK_PACKAGES.tools),
      importDsh(SDK_PACKAGES.systemPrompt), importDsh(SDK_PACKAGES.fsSandbox), importDsh(SDK_PACKAGES.registry),
    ])
    return { skills, store, taskTools, roles, cordis, scope, tools, systemPrompt, fsSandbox, registry }
  })()
  return modules
}

/** A read-only `ctx.sandboxPolicy`: the child's fixed policy (the Fishball child runs read-only). */
function readOnlyPolicy(workspaceRoot) {
  const policy = Object.freeze({ mode: CONTRACT.sandbox.readOnly, workspaceRoot })
  return { defaultMode: policy.mode, workspaceRoot, resolve: () => policy, sessionMode: () => undefined }
}

/**
 * A fixture base under the run's temp directory with `home/` (the child DSH home, `skills/` NOT created),
 * `outside/` and `main/`. Removed after the test; owner permissions are restored first so a chmod
 * fault cannot block the cleanup.
 */
export async function childBase(t) {
  const base = await freshTempDir()
  const dirs = {
    base,
    home: path.join(base, HARNESS.homeDirectory),
    outside: path.join(base, HARNESS.outsideDirectory),
    main: path.join(base, HARNESS.mainDirectory),
  }
  for (const dir of [dirs.home, dirs.outside, dirs.main]) await mkdir(dir)
  dirs.root = path.join(dirs.home, LAYOUT.root)
  t.after(async () => {
    await restoreModes(base)
    await removeTempDir(base)
  })
  return dirs
}

async function restoreModes(dir) {
  const stat = await lstat(dir).catch(() => undefined)
  if (!stat?.isDirectory()) return
  await chmod(dir, HARNESS.mode.owner)
  for (const entry of await readdir(dir)) await restoreModes(path.join(dir, entry))
}

/**
 * Boot one in-process child over `dirs.home` and mount generation 1 of the manager.
 * @returns the child handle; `restart()` returns a new child over the same home.
 */
export async function bootChild(t, dirs) {
  const m = await skModules()
  const root = new m.cordis.Context()
  const fibers = []
  const approvals = []
  for (const name of SESSION_PLUGINS) fibers.push(await root.plugin((await importDsh(name)).default))
  fibers.push(await root.plugin(m.systemPrompt.SystemPrompt, {}))
  fibers.push(await root.plugin(m.registry.SkillRegistry))
  fibers.push(await root.plugin(m.tools.default))
  fibers.push(await root.plugin(await importDsh('dsh-tool-registry-native')))
  root.provide('approval')
  root.set('approval', { request: async (...request) => (approvals.push(request), 'rejected') })
  root.provide('sandboxPolicy')
  root.set('sandboxPolicy', readOnlyPolicy(dirs.home))
  fibers.push(await root.plugin(m.fsSandbox.default, {}))
  // A scope inherits the dependency API of the plugin that mints it, so the manager and worker
  // scopes are minted from a host plugin that injects what an agent composition has.
  let host
  fibers.push(await root.plugin({ name: 'fbtest-agent-host', inject: [...HOST_INJECT], apply: (ctx) => { host = ctx } }))

  const setups = []
  const taskSetups = []
  const releases = []
  const managerReads = []
  let current
  // The manager facade the instance sees. Every property read is recorded, so a case can show that a
  // mutation never reaches for a wake or turn (notify, ensureSession, …): those are absent here.
  const manager = new Proxy(Object.freeze({
    // X1: undefined until the generation's id is published (`published`), then that id.
    sessionId: () => (current?.published ? current.sessionId ?? current.live.id : undefined),
    registerSetup(pluginId, fn) {
      setups.push({ pluginId, fn })
      return () => releases.push(pluginId)
    },
    registerTaskSetup(pluginId, fn) {
      taskSetups.push({ pluginId, fn })
      return () => releases.push(pluginId)
    },
  }), { get: (target, key) => (managerReads.push(key), target[key]) })
  // The preset board binding (T03's pair) S02's guard reads on every call: task Session id -> task id.
  const bindings = new Map()
  const taskTools = m.taskTools.createTaskTools({ port: () => ({ taskIdForSession: (sessionId) => bindings.get(sessionId) ?? null }) })
  const unregister = m.skills.registerPrivateSkills(manager, { home: dirs.home, guard: taskTools.register, taskArgument: TASK_TOOL.argument })
  const registry = root.get('skills')
  const toolsService = root.get('tools')
  const generations = []
  const workers = []
  const tasks = []
  // Catalog invalidation observers (K01: a refused reload must not invalidate). The registry's own
  // invalidateCache is wrapped pass-through (it still runs), and its public skills/change notification counted.
  const invalidations = { calls: 0, changes: 0 }
  const invalidateCache = registry.invalidateCache
  registry.invalidateCache = function observedInvalidateCache(...args) {
    invalidations.calls += 1
    return invalidateCache.apply(this, args)
  }
  root.on(HARNESS.catalogChange, () => { invalidations.changes += 1 })

  /**
   * One manager generation: a new live agent object (same session id) and a new scope.
   * `parent` places it under a standing-preset scope key; `sessionId` makes the facade report a
   * different singleton session than this agent's id; `live` supplies the agent object itself.
   * `publish` (X1) is when `manager.sessionId()` starts reporting the id: 'before' the setup runs
   * (a resume of a known session), 'after' it (the production first create / cold resume, where the
   * agent factory publishes the agent only after setup), or 'never' (the caller publishes later
   * with `generation.publish()`).
   */
  async function mount({ id = HARNESS.sessionId, live = Object.freeze({ id }), parent, sessionId, publish = HARNESS.publish.before } = {}) {
    const scope = m.scope.createScope(host, live, parent === undefined ? undefined : { parent })
    const generation = {
      live, scope, sessionId, disposed: false, tools: {}, published: publish === HARNESS.publish.before,
      publish() { generation.published = true },
      async dispose() {
        if (generation.disposed) return
        generation.disposed = true
        await scope.dispose()
      },
    }
    current = generation
    generations.push(generation)
    for (const setup of setups) await setup.fn(scope.ctx, live, m.roles.sessionIdentity(live))
    generation.tools = Object.fromEntries(TOOL_NAMES.map((name) => [name, toolsService.get(name, live)]))
    if (publish === HARNESS.publish.after) generation.publish()
    return generation
  }

  /** A worker or side agent: a different scope key, optionally with its own skill provider roots. */
  function worker(id = HARNESS.workerIds.subagent, { parent } = {}) {
    const live = Object.freeze({ id })
    const scope = m.scope.createScope(host, live, parent === undefined ? undefined : { parent })
    workers.push(scope)
    return { live, scope }
  }

  /**
   * One task Session set up the S03 way: its own Agent scope (a new live agent object), the task setups replayed
   * with `{role: 'task', sessionId, taskId}`. `bind` (default) records the board binding first, as
   * taskSessions.create binds before its setup. `tools` holds the definitions the scope resolves after setup.
   */
  async function task(taskId, { id = HARNESS.taskSessionPrefix + taskId, bind = true } = {}) {
    const live = Object.freeze({ id })
    const scope = m.scope.createScope(host, live)
    const session = {
      live, scope, taskId, identity: m.roles.sessionIdentity(live, taskId), disposed: false, tools: {},
      async dispose() {
        if (session.disposed) return
        session.disposed = true
        await scope.dispose()
      },
    }
    tasks.push(session)
    if (bind) bindings.set(id, taskId)
    for (const setup of taskSetups) await setup.fn(scope.ctx, live, session.identity)
    session.tools = Object.fromEntries(TOOL_NAMES.map((name) => [name, toolsService.get(name, live)]).filter(([, definition]) => definition !== undefined))
    return session
  }

  const child = {
    dirs, root, registry, toolsService, approvals, setups, taskSetups, releases, managerReads, invalidations, bindings, modules: m, manager, closed: false,
    get current() { return current },
    mount,
    worker,
    task,
    /**
     * Execute one of a task Session's own definitions (default: as that task's Agent). `definition` substitutes a
     * held reference (e.g. another task's, or one captured before disposal); `agent` substitutes the exec's Agent.
     */
    async taskCall(session, op, args = {}, options = {}) {
      const agent = 'agent' in options ? options.agent : session.live
      const definition = options.definition ?? session.tools[CONTRACT.tool[op]]
      assert.ok(definition, `${CONTRACT.tool[op]} is not registered for task ${session.taskId}`)
      return definition.execute(args, { agent, signal: new AbortController().signal })
    },
    /** Execute one dedicated operation of `generation` (default: the current one). */
    async call(op, args = {}, options = {}) {
      const { generation = current, signal = new AbortController().signal, extra = {} } = options
      // `agent: undefined` is a real caller (no agent), so only an omitted key defaults to the manager.
      const agent = 'agent' in options ? options.agent : generation.live
      const definition = generation.tools[CONTRACT.tool[op]]
      assert.ok(definition, `${CONTRACT.tool[op]} is not registered for the manager`)
      return definition.execute(args, { agent, signal, ...extra })
    },
    /** The same call inside a filesystem trace window. */
    tracedCall(op, args, options) {
      return traced(() => child.call(op, args, options))
    },
    /** Registry view: the manager's (default), a worker's (`scope: key`) or the global (`scope: null`). */
    catalog(scope = current.live, options = {}) {
      return registry.snapshot(scope === null ? options : { ...options, scope })
    },
    load(name, scope = current.live, options = {}) {
      return registry.get(name, scope === null ? options : { ...options, scope })
    },
    /** The sections the real SystemPrompt assembles for a scope (`null` = the global view). */
    async promptSections(scope = current.live) {
      const assembly = await root.get('systemPrompt').assemble(scope === null ? {} : { scope })
      return assembly.sections
    },
    /** Tool names visible to a scope through the real tools service. */
    visibleTools(scope) {
      return TOOL_NAMES.filter((name) => toolsService.get(name, scope ?? undefined) !== undefined)
    },
    /** How many times each dedicated tool name occurs among a scope's schemas. */
    toolOccurrences(scope) {
      const names = toolsService.getAll(scope).map((schema) => schema.name)
      return Object.fromEntries(TOOL_NAMES.map((name) => [name, names.filter((each) => each === name).length]))
    },
    /**
     * A second provider in the manager's own layer whose discovery can fail on demand, so the
     * manager catalog becomes incomplete (refresh failure) without touching the private files.
     */
    installFault(generation = current) {
      const fault = { mode: HARNESS.faultMode.ok }
      generation.scope.ctx.get('skills').registerProvider(() => ({
        name: HARNESS.faultProvider,
        async list() {
          if (fault.mode === HARNESS.faultMode.throws) throw new Error(HARNESS.faultProvider)
          return fault.mode === HARNESS.faultMode.incomplete ? { candidates: [], complete: false } : []
        },
        get: async () => undefined,
      }))
      return fault
    },
    /** Dispose everything this child composed (generations, workers, services); idempotent. */
    async close() {
      if (child.closed) return
      child.closed = true
      for (const generation of generations) await generation.dispose()
      for (const scope of workers) await scope.dispose()
      for (const session of tasks) await session.dispose()
      unregister?.()
      for (const fiber of fibers.reverse()) await fiber.dispose()
    },
    /** A child restart: this child closes and a new one boots over the same home. */
    async restart() {
      await child.close()
      return bootChild(t, dirs)
    },
  }
  t.after(() => child.close())
  await mount()
  return child
}

/** Fixture base plus a booted child: the usual start of an executable case. */
export async function freshChild(t) {
  return bootChild(t, await childBase(t))
}

/** `<root>/<name>/SKILL.md` of a child. */
export function skillFile(child, name) {
  return path.join(child.dirs.root, name, LAYOUT.file)
}

/** Every entry below `dir`, not following links: { relative: content | '->target' | '<dir>' }. */
export async function tree(dir) {
  const out = {}
  async function walk(current, prefix) {
    let entries
    try {
      entries = await readdir(current)
    } catch (error) {
      if (error.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries.sort()) {
      const full = path.join(current, entry)
      const relative = prefix ? path.join(prefix, entry) : entry
      const stat = await lstat(full)
      if (stat.isSymbolicLink()) out[relative] = '->' + await readlink(full)
      else if (stat.isDirectory()) {
        out[relative] = '<dir>'
        await walk(full, relative)
      } else if (stat.isFile()) out[relative] = (await readFile(full)).toString('base64')
      else out[relative] = '<special>'
    }
  }
  await walk(dir, '')
  return out
}

/** True when `target` is `dir` or inside it (lexically; both are already canonical fixture paths). */
export function within(dir, target) {
  return target === dir || target.startsWith(dir + path.sep)
}

/** Ancestors of `dir` up to the filesystem root (a path walk may stat them). */
function ancestors(dir) {
  const out = []
  for (let next = path.dirname(dir); next !== dir && !out.includes(next); dir = next, next = path.dirname(dir)) out.push(next)
  return out
}

/**
 * Traced calls that touched a path outside the skills root (other than metadata of the root's own
 * ancestors, which any anchored path walk reads). Writes outside are always reported.
 */
export function escapingCalls(calls, root) {
  const parents = ancestors(root)
  return calls.filter((call) => [call.path, call.to].some((target) => target !== undefined &&
    !within(root, target) && (call.write || !parents.includes(target))))
}

/**
 * Successful traced content reads through `link` (readFile/readdir/streams), or a successful open
 * of the foreign inode itself. A refused attempt (e.g. a no-follow open that fails) is not a read.
 */
export function readsThrough(calls, link, foreignInodes) {
  const contentOps = ['readFile', 'readdir', 'opendir', 'createReadStream']
  return calls.filter((call) => call.ok && ((call.inode !== undefined && foreignInodes.includes(call.inode)) ||
    (contentOps.includes(call.op) && call.path !== undefined && within(link, call.path))))
}

/** The `name`s of a list/reload/snapshot result. */
export const names = (skills) => skills.map((skill) => skill.name).sort()

/** Private-provider entries of a registry snapshot. */
export const privateEntries = (snapshot) => snapshot.skills.filter((skill) => skill.provider === CONTRACT.provider)

/** Assert a failure result shape: `{ ok: false, code, committed }` (+ field when given). */
export function assertFailure(result, code, { committed = false, field } = {}) {
  assert.equal(result?.ok, false, 'expected a failure result, got ' + JSON.stringify(result))
  if (Array.isArray(code)) assert.ok(code.includes(result.code), `code ${result.code} not in ${code.join(', ')}`)
  else assert.equal(result.code, code, 'result ' + JSON.stringify(result))
  assert.equal(result.committed, committed, 'committed flag of ' + JSON.stringify(result))
  if (field !== undefined) assert.equal(result.field, field, 'field of ' + JSON.stringify(result))
}

/** Assert a committed mutation success naming the skill. */
export function assertCommitted(result, name) {
  assert.deepEqual({ ok: result?.ok, committed: result?.committed, name: result?.name }, { ok: true, committed: true, name }, JSON.stringify(result))
}

/** Every text the tool returned or would render to the model, for claim scans. */
export function resultText(child, op, args, result) {
  const definition = child.current.tools[CONTRACT.tool[op]]
  const rendered = definition.output.render(args, result)
  return JSON.stringify(result) + JSON.stringify(rendered)
}

export { TOOL_NAMES }
