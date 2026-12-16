/**
 * This package's extension of the fishball-test-helpers DSH world (child side): ops over the public
 * surfaces core and fishball-ui publish beside DSH's own, in three groups by what they touch: read-only
 * rows and status, the owner's profile (mutations), and model sessions.
 */
import fs from 'node:fs'
import path from 'node:path'
import { until } from 'fishball-test-helpers/wait'
import { NAMES } from './names.mjs'

const SESSION_ROW = 'fishball-core-session'
const SHAPE_DEPTH = 3
/** Cordis's fiber state for an active (running) plugin. */
const RUNNING_FIBER = 2
const WORLD_FILES = Object.freeze({ standinLog: 'standin.log', manifest: 'package.json', profilePatch: 'cordis.patch.yml' })
const CONTROLLER_TURN_TEXT = 'fbtest controller turn'
/** What the model sees of one request: DSH 0.3 sends required runtime context as a message, not in `system`. */
const promptOf = (request) => request === undefined ? null : [request.system, request.texts].join('\n')
const shape = (value, depth = 0) => value == null ? null : typeof value === 'function' ? 'function' : typeof value !== 'object' || depth > SHAPE_DEPTH ? typeof value : Object.fromEntries(Object.keys(value).map((k) => [k, shape(value[k], depth + 1)]))

/**
 * Ready once core's services are up, except in a world whose owner switched core off (FBTEST_CU_CORE_OFF set
 * by the case): there DSH's own app ready is the whole wait.
 */
export const ready = ({ ctx }) => process.env[NAMES.coreOffEnv] !== undefined || Boolean(ctx.get(NAMES.instance) && ctx.get(NAMES.status))

/** Read-only: core's services, DSH's loader rows, settings, presets, policy and bundle list. */
function statusOps({ ctx }) {
  const instance = () => ctx.get(NAMES.instance)
  return {
    shape: () => ({ apiVersion: instance()?.apiVersion ?? null, shape: shape(instance()) }),
    snapshot: () => ctx.get(NAMES.status)?.snapshot() ?? null,
    startedBundles: () => [...(ctx.get(NAMES.profileContext)?.startedBundles ?? [])],
    /** One row's namespace as DSH's settings service describes it, and whether `field` has a value. */
    rowConfig: ({ id, field }) => {
      const view = ctx.get(NAMES.settings)?.describe().find((d) => String(d.ns) === id)
      const value = view?.value
      return { described: view !== undefined, has: value !== null && typeof value === 'object' && value[field] !== undefined }
    },
    /** Loader entries by id with whether their fiber is active (a running row). */
    activeRows: ({ ids }) => ids.map((id) => { const e = [...ctx.loader.entries()].find((x) => x.options?.id === id); return { id, present: Boolean(e), disabled: Boolean(e?.disabled), active: e?.fiber?.state === RUNNING_FIBER } }),
    targets: () => instance()?.ui.targets.list() ?? null,
    async presets() { return { ids: (await ctx.agentPresets.list()).map((p) => p.id), defaultId: ctx.agentPresets.defaultId } },
    policy: () => ({ sandbox: ctx.get('sandboxPolicy')?.defaultMode, approval: ctx.get('approval')?.config?.policy, permissionPresets: [...(ctx.get('permissionPresets')?.names ?? [])], defaultPermissionPreset: ctx.get('permissionPresets')?.defaultPreset, defaultAgentPreset: ctx.get('agentPresets')?.defaultId }),
    async bundleList() { return (await ctx.pluginManager.listBundles()).map((b) => ({ name: b.name, enabled: b.enabled })) },
  }
}

/** The owner's profile (PLAT-DT-04, PLAT-UC-04): the manifest's bundle order, the profile patch, core on/off, a target. */
function profileOps({ ctx, world }) {
  const manifestFile = path.join(world.profileDir, WORLD_FILES.manifest)
  const readManifest = () => JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
  return {
    bundles: () => readManifest().dsh.profile.bundles,
    dependencies: () => Object.keys(readManifest().dependencies ?? {}),
    manifestStat: () => { const st = fs.statSync(manifestFile); return { mtimeMs: st.mtimeMs, text: fs.readFileSync(manifestFile, 'utf8') } },
    /** The owner moves a bundle in `dsh.profile.bundles` (a hand edit of the profile manifest). */
    moveBundle: ({ name, index }) => { const pkg = readManifest(); const rest = pkg.dsh.profile.bundles.filter((b) => b !== name); rest.splice(index, 0, name); pkg.dsh.profile.bundles = rest; fs.writeFileSync(manifestFile, JSON.stringify(pkg, null, 2)); return rest },
    standinStarts: () => { const f = path.join(world.home, WORLD_FILES.standinLog); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => { const [row, pid] = l.split(' '); return { row, pid: Number(pid) } }) : [] },
    writeProfilePatch: ({ text }) => { fs.writeFileSync(path.join(world.profileDir, WORLD_FILES.profilePatch), text); return true },
    async setCore({ enabled }) { await ctx.pluginManager.setBundleEnabled(NAMES.core, enabled); return enabled ? Boolean(await until(() => ctx.get(NAMES.instance)?.ui?.targets, NAMES.budget.readyMs, NAMES.budget.pollMs)) : true },
    async targetAction({ op, args }) { return ctx.get(NAMES.instance).ui.targets[op](...args) },
  }
}

/** Model sessions: the Fishball manager's offered tools and controller sessions on the Fishball preset. */
function sessionOps({ ctx, model, world }) {
  const manager = () => [...ctx.loader.entries()].find((entry) => entry.options?.id === SESSION_ROW).fiber.ctx.get(NAMES.instance).manager
  const sessionFacts = (agent) => ({ sandbox: ctx.sandboxPolicy.resolve({ session: agent.session }).mode, permission: ctx.permissionPresets.current(agent.session) })
  const turnTools = async (sessionId) => {
    const requests = await world.turn(sessionId, [], CONTROLLER_TURN_TEXT)
    return { answered: requests.length > 0, tools: [...new Set(requests.flatMap((r) => r.tools))], prompts: requests.map(promptOf) }
  }
  return {
    /** The manager's first model request of one turn: its offered tool names and what the model sees. */
    async managerTurn() {
      await manager().ensureSession()
      const id = manager().sessionId()
      const before = model.requests.length
      await world.turn(id)
      const request = model.requests.slice(before).find((r) => r.sessionId === id)
      return { tools: request?.tools.map((t) => t.name) ?? [], prompt: promptOf(request) }
    },
    async newSession() { const { sessionId } = await world.ops.create(); return { sessionId, ...(await turnTools(sessionId)), ...sessionFacts(await world.agentOf(sessionId)) } },
    async resumeSession({ sessionId }) { try { const agent = await world.agentOf(sessionId); return { resumed: true, ...(await turnTools(sessionId)), ...sessionFacts(agent) } } catch (e) { return { resumed: false, error: String(e?.message ?? e) } } },
  }
}

export const ops = (env) => ({ ...statusOps(env), ...profileOps(env), ...sessionOps(env) })
