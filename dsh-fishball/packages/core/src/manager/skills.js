/**
 * Fishball's private Skills tool (SK; S1–S8; SK-SEAM decisions 1–4; final scope §4 SK row).
 * Lives in core's manager folder since V3 F-WIRE (the user's decision 2026-11-16), unchanged.
 *
 * The skills are Fishball's own lessons about the user's preferences and ways of working. Fishball
 * writes them on its own or when asked, with no approval, and only Fishball uses them.
 *
 * Composition, all through public SDK seams and only in Fishball's own Agent scopes (main's and,
 * since split task K01, each task's; DESIGN §41.3 "Tasks may list/read private skills; main alone
 * may mutate or reload them"):
 * - Each scope gets two native providers, each with one confined root, no defaults and no watcher.
 *   Only the private library has a writable store, and only main's tools ever write it.
 * - Main gets the six PRIVATE_SKILL_TOOL tools; each checks that the calling agent is this
 *   generation's live manager. A task gets only list and read, registered through the S02
 *   bound-task guard; each checks that the caller is that task's own live Agent. Write and reload
 *   are never declared in a task scope, so a task can reach them neither by name nor by its role:
 *   only main's definitions exist, and they refuse every Agent but the live manager before any
 *   write or invalidation. Writes go through the trusted store, never the agent's sandboxed
 *   `ctx.fs`, so ordinary write/edit/shell stay read-only.
 * - One prompt section in main's scope tells the model these tools are its single file exception
 *   (the persona otherwise forbids changing files) and that workers get text, not names (S2/S4).
 *   A task gets no section, because that text claims the writes a task does not have.
 * - After a committed write the tool invalidates the registration and reads the catalog back. A
 *   refresh affects later loads and the next model catalog only; text already delivered is not
 *   changed, and no native slash menu is claimed to refresh (decision 3).
 *
 * Every tool returns `{ok: true, ...}` or `{ok: false, code, committed, ...}`, never a thrown
 * error, so Fishball decides what to do about a failure itself. `committed` states the known
 * outcome: false means nothing was written; true with SKILL_RESULT.refreshFailed means the write is
 * on disk but the catalog could not be confirmed, and a later reload converges. The one exception
 * is a task's copies: S02's guard wraps them and throws its TaskToolRefusal for a missing or foreign
 * taskId before the tool runs (task-tools.js), as it does for every task tool.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { FileSystemSkillProvider } from '@deepseek-ai/dsh-skill-filesystem'
import { createSkillStore, assertSkillName, SkillError, SKILL_ERROR, FS_SERVICE } from './skills-store.js'
import { isStandardSkill, standardLibrary } from './standard-skills.js'
import { renderJson } from '../tool-output.js'
import { PRIVATE_SKILL_TOOL } from './skills-constants.js'
export { PRIVATE_SKILL_TOOL }

/** Composition names: the setup plugin id (both roles), the provider name in each Agent's skill layer, services. */
export const PRIVATE_SKILLS = Object.freeze({
  pluginId: 'fishball-private-skills',
  provider: 'fishball-private',
  logger: 'fishball-private-skills',
  skillsService: 'skills',
  promptService: 'systemPrompt',
  profileService: 'profileContext',
  /** The manager-scoped prompt section that states the one file exception (S4). */
  sectionName: 'fishball-private-skills',
  /**
   * Placed right after the persona prefix, whose role text says never to change a file "by any
   * means": S4 makes these six tools the single exception, so the model must read both together.
   */
  sectionAnchor: 'DEPLOYMENT_PERSONA_PREFIX',
  sectionOffset: 1,
})

/** Result codes beyond the store's SKILL_ERROR. */
export const SKILL_RESULT = Object.freeze({
  ...SKILL_ERROR,
  /** Committed on disk; the catalog read-back did not confirm it. Reload, then read back. */
  refreshFailed: 'refresh-failed',
  /** A discovery did not complete, so the catalog it saw is not authoritative. */
  catalogIncomplete: 'catalog-incomplete',
  invalidArguments: 'invalid-arguments',
  /** The caller is not this generation's live Fishball manager. */
  notManager: 'not-manager',
  /** The caller is not the live task Agent, or not the task, that this task scope's read tools serve. */
  notOwnScope: 'not-own-scope',
  failed: 'failed',
})

/**
 * Why a catalog could not be confirmed. The manager's catalog also holds the child's other skill
 * sources, and an incomplete discovery anywhere keeps the model catalog from being confirmed
 * (rc.5 publishes no incomplete pre-step catalog at all), so the strict rule stays; the cause
 * tells Fishball whether its own library or another source is the problem.
 */
export const CATALOG_CAUSE = Object.freeze({ privateLibrary: 'private-library', otherSource: 'other-skill-source' })

const ARG = Object.freeze({ name: 'name', document: 'document' })

const TEXT = Object.freeze({
  listDescription: 'List your own private skills: the lessons you keep about the user\'s preferences and ways of working. You can read and change them; task sessions can only list and read them.',
  readDescription: 'Read one of your private skills: its name, description and instruction body. To pass the experience to a task session, put the relevant text in its brief or instruction; never send only the skill name.',
  createDescription: 'Save a new private skill when you judge a pattern worth keeping, on your own or when the user asks. No approval is needed. The document is a complete SKILL.md: YAML front matter between --- lines with name (the same as the name argument) and a nonempty description, then a nonempty instruction body. An existing name is a conflict, never overwritten.',
  updateDescription: 'Replace one of your private skills with a complete new SKILL.md (same rules as create). Text you already sent or loaded is not changed; the next load returns the new version.',
  removeDescription: 'Remove one of your private skills so later loads no longer find it. Text already in a conversation stays there.',
  reloadDescription: 'Refresh your private skill catalog and read it back. Use it after a refresh-failed result, or whenever you need to confirm what is saved.',
  /** A task's read-only copies (K01): Fishball's main session keeps the skills and alone changes them. */
  taskListDescription: 'List Fishball\'s private skills: the lessons kept about the user\'s preferences and ways of working. You can list and read them; you cannot change them.',
  taskReadDescription: 'Read one of Fishball\'s private skills: its name, description and instruction body. Read only. To use the experience in your work, put the relevant text in the instructions to your work session; never pass only the skill name.',
  guardRequired: 'fishball-core private skills: the task-tool guard (taskTools.register) and the argument it adds are required',
  nameArg: 'The skill name: lowercase letters and digits in groups joined by single hyphens, for example preferred-test-cycle. A name, never a path.',
  documentArg: 'The complete SKILL.md text: front matter (name, description) between --- lines, then the body.',
  notManagerScope: 'private skills were not mounted: this agent is not the Fishball manager',
  noRegistry: 'private skills are unavailable: this composition has no skill registry',
  operationFailed: 'private skill operation failed (%s): %s',
  refreshFailed: 'The skill was saved, but the catalog could not be confirmed. Do not repeat the write: reload, then read it back.',
  section: '**Your private skills.** You keep your own skills: lessons about the user\'s preferences and ways of working. You can list, read, create, update, remove and reload them with the private_skill_* tools; task sessions can only list and read them, never change or reload them. These tools are the one exception to never changing a file: with them you create, update and remove your own skills, on your own judgement or when the user asks, with no approval. They write only your own skills folder; every other tool stays read-only. When a task session needs the experience, read the skill and put the relevant text in its brief or instruction; a skill name alone is not a handoff. If a call fails, its result says what happened and whether anything was saved; decide yourself whether to retry, revise, reload or leave it.',
})

const STRING = Object.freeze({ type: 'string' })
const JSON_OUTPUT = Object.freeze({
  schema: { type: 'json' },
  render: renderJson,
})

const failure = (code, extra = {}) => ({ ok: false, code, committed: false, ...extra })
const refused = (error) => failure(error.code, error.field === undefined ? {} : { field: error.field })
/**
 * Only the declared parameters, plus those a wrapping guard adds (`accepted`: a task's taskId): an input
 * carrying a root, path, command or extra file is refused, not ignored (EP-20-10).
 */
const undeclaredKey = (args, parameters, accepted) => Object.keys(args ?? {}).some((key) => !Object.hasOwn(parameters, key) && !accepted.includes(key))
/** defineTool's own argument error (ToolArgsError) carries the schema `violations`. */
const argumentFailure = (error) => failure(SKILL_RESULT.invalidArguments, Array.isArray(error?.violations) ? { violations: error.violations } : {})
const nameParameter = Object.freeze({ [ARG.name]: { ...STRING, required: true, description: TEXT.nameArg } })
const documentParameters = Object.freeze({ ...nameParameter, [ARG.document]: { ...STRING, required: true, description: TEXT.documentArg } })
/** Each role's descriptions of the two tools both roles get (K01): a task's do not claim main's writes. */
const READ_TEXT = Object.freeze({
  main: Object.freeze({ list: TEXT.listDescription, read: TEXT.readDescription }),
  task: Object.freeze({ list: TEXT.taskListDescription, read: TEXT.taskReadDescription }),
})

/**
 * One scope's catalog reads and shared tool boundary. `registry` is the scope's skill registry and
 * `lookup(signal)` its view of it; `caller(exec, args)` is the scope's identity check, refused with
 * `refusal`; `accepted` names arguments a wrapping guard adds.
 */
function toolkit({ registry, provider, lookup, caller, refusal, accepted, logger }) {
  /** Which source left the last observation incomplete. */
  const cause = () => (provider.complete ? CATALOG_CAUSE.otherSource : CATALOG_CAUSE.privateLibrary)

  /** The private entries of a fresh observation of the scope's catalog. */
  async function catalog(signal) {
    const snapshot = await registry.snapshot(lookup(signal))
    const skills = snapshot.skills.filter((skill) => skill.provider === PRIVATE_SKILLS.provider)
      .map(({ name, description }) => ({ name, description }))
    return snapshot.complete ? { ok: true, skills } : failure(SKILL_RESULT.catalogIncomplete, { skills, cause: cause() })
  }

  /** The private definition of `name` in the scope's catalog, or undefined. */
  async function load(name, signal) {
    const definition = await registry.get(name, lookup(signal))
    return definition?.provider === PRIVATE_SKILLS.provider ? definition : undefined
  }

  /**
   * A body's thrown error as a result. Typed refusals keep their code. A write I/O failure or an
   * unexpected error is also logged with its cause, which the model-facing result omits; a
   * cancellation is the caller's own doing and is not logged.
   */
  function outcome(error, signal) {
    if (error instanceof SkillError) {
      if (error.code === SKILL_RESULT.writeFailed) logger.warn(TEXT.operationFailed, error.code, error.cause)
      return refused(error)
    }
    if (signal?.aborted) return failure(SKILL_RESULT.cancelled)
    logger.warn(TEXT.operationFailed, SKILL_RESULT.failed, error)
    return failure(SKILL_RESULT.failed)
  }

  /** Shared boundary: exact argument keys, the scope's caller identity, typed refusals. */
  const tool = (name, description, parameters, body) => {
    const defined = defineTool({
      name,
      description,
      parameters,
      output: JSON_OUTPUT,
      async execute(args, exec) {
        if (undeclaredKey(args, parameters, accepted)) return failure(SKILL_RESULT.invalidArguments)
        if (!caller(exec, args)) return failure(refusal)
        try { return await body(args, exec.signal) } catch (error) { return outcome(error, exec.signal) }
      },
    })
    // defineTool rejects a missing or ill-typed argument before calling execute above. That
    // execute never throws, so this catch only sees the argument error.
    return { ...defined, execute: (args, exec) => defined.execute(args, exec).catch(argumentFailure) }
  }

  return { cause, catalog, load, tool }
}

/** List and read, the two tools every role gets; `text` is the role's READ_TEXT. */
function readTools({ catalog, load, tool }, text) {
  return [
    tool(PRIVATE_SKILL_TOOL.list, text.list, {}, (_args, signal) => catalog(signal)),
    tool(PRIVATE_SKILL_TOOL.read, text.read, nameParameter, async (args, signal) => {
      const definition = await load(assertSkillName(args.name), signal)
      if (definition === undefined) return failure(SKILL_RESULT.notFound)
      return { ok: true, name: definition.name, description: definition.description, body: definition.content }
    }),
  ]
}

/**
 * Create, update, remove and reload: main's alone (K01), the only tools that write the store or call
 * `invalidate`, the private provider registration's own control.
 */
function writeTools({ cause, catalog, load, tool }, { store, invalidate }) {
  /**
   * After a commit: invalidate, then confirm a complete catalog shows `name` present or absent.
   * Anything short of that is the distinct committed-not-refreshed outcome, never a write failure.
   */
  async function confirm(name, present, signal) {
    const refreshFailed = () => ({ ...failure(SKILL_RESULT.refreshFailed, { name, cause: cause(), note: TEXT.refreshFailed }), committed: true })
    try {
      invalidate()
      const listed = await catalog(signal)
      if (!listed.ok || listed.skills.some((skill) => skill.name === name) !== present) return refreshFailed()
      if (present && await load(name, signal) === undefined) return refreshFailed()
      return { ok: true, committed: true, name }
    } catch { return refreshFailed() }
  }

  /**
   * A mutation: the store commits (or throws a not-committed SkillError), then the catalog must
   * show the skill as present or absent.
   */
  const mutation = (commit, present) => async (args, signal) => {
    if (isStandardSkill(args.name)) return failure(SKILL_RESULT.conflict)
    await commit(args, signal)
    return confirm(args.name, present, signal)
  }

  return [
    tool(PRIVATE_SKILL_TOOL.create, TEXT.createDescription, documentParameters, mutation((args, signal) => store.create(args.name, args.document, signal), true)),
    tool(PRIVATE_SKILL_TOOL.update, TEXT.updateDescription, documentParameters, mutation((args, signal) => store.update(args.name, args.document, signal), true)),
    tool(PRIVATE_SKILL_TOOL.remove, TEXT.removeDescription, nameParameter, mutation((args, signal) => store.remove(args.name, signal), false)),
    tool(PRIVATE_SKILL_TOOL.reload, TEXT.reloadDescription, {}, (_args, signal) => {
      invalidate()
      return catalog(signal)
    }),
  ]
}

/**
 * Register both libraries in one Agent scope and return its toolkit and the private registration's
 * `invalidate`, which only main's write tools receive. ctx.get returns the service traced to this
 * scope (no inject needed in a setup callback), so the providers land in that Agent's own skill
 * layer: the registry files a registration by its caller's scope. A task's providers read the same
 * store as main's; DSH's registry invalidation clears every scope's catalog cache, so main's
 * invalidate after a write refreshes a task's view too.
 * @param {(args: object) => boolean} options.allowed - the role's own identity check beyond the live Agent.
 */
function mountLibraries(agentCtx, live, { store, logger, allowed, refusal, accepted }) {
  const registry = agentCtx.get(PRIVATE_SKILLS.skillsService)
  let active = true
  // Disposal of this scope (a resume, restart, row disable or task release) fences every stale call.
  agentCtx.effect(() => () => { active = false })
  registerLibrary(registry, logger, standardLibrary())
  const { provider, invalidate } = registerLibrary(registry, logger, { name: PRIVATE_SKILLS.provider, reader: store }, PrivateProvider)
  // The Agent's own view: its scope chain selects its private layer. No cwd: the private
  // provider has no project roots, and the child's other providers have default roots off.
  const lookup = (signal) => ({ signal, scope: live })
  // Identity comes from the live receiving agent, never from names or model arguments.
  const caller = (exec, args) => active && exec?.agent === live && allowed(args)
  return { invalidate, kit: toolkit({ registry, provider, lookup, caller, refusal, accepted, logger }) }
}

/**
 * Compose the private library into one manager generation's scope (attachPrivateSkills has
 * already checked that the composition has a skill registry).
 */
function mountPrivateSkills(agentCtx, live, { manager, store }) {
  // Singleton identity before anything is exposed (SK-SEAM §4.1, decision 2): a generation whose
  // agent is not THE manager gets neither the provider nor the tools. X1 publishes the manager id
  // only after the factory publishes the agent, so during the first create (and a cold resume) it
  // is still undefined. Setup callbacks are reached only from the chat's own manager composition
  // (extensions.setup is called solely by chat.js composePersona), so that case is the manager
  // being composed. The tools re-check the published id strictly on every call.
  const logger = agentCtx.logger(PRIVATE_SKILLS.logger)
  const managerId = manager.sessionId()
  if (managerId !== undefined && managerId !== live?.id) {
    logger.warn(TEXT.notManagerScope)
    return
  }
  const { kit, invalidate } = mountLibraries(agentCtx, live, {
    store, logger, refusal: SKILL_RESULT.notManager, accepted: [], allowed: () => manager.sessionId() === live.id,
  })
  for (const definition of [...readTools(kit, READ_TEXT.main), ...writeTools(kit, { store, invalidate })]) {
    agentCtx.tools.register(definition)
  }
  const prompt = agentCtx.get(PRIVATE_SKILLS.promptService)
  prompt.section({ name: PRIVATE_SKILLS.sectionName, order: prompt.getSectionOrder(PRIVATE_SKILLS.sectionAnchor) + PRIVATE_SKILLS.sectionOffset, text: TEXT.section })
}

/**
 * Compose the read-only private library into one task Agent's scope (K01): list and read through
 * the S02 guard, and nothing that writes the store, invalidates the catalog or claims either.
 * The role is fixed by the task setup that runs this, never by model input.
 */
function mountTaskSkills(agentCtx, live, identity, { store, guard, taskArgument }) {
  const { kit } = mountLibraries(agentCtx, live, {
    store, logger: agentCtx.logger(PRIVATE_SKILLS.logger), refusal: SKILL_RESULT.notOwnScope, accepted: [taskArgument],
    // The guard has matched taskId to the caller's board binding; this also ties the call to the
    // task this scope was set up for, so another task's Agent holding these definitions gets nothing.
    allowed: (args) => args?.[taskArgument] === identity.taskId,
  })
  for (const definition of readTools(kit, READ_TEXT.task)) guard(agentCtx.tools, definition)
}

// DSH invokes the factory synchronously and owns disposal through control.signal.
function registerLibrary(registry, logger, { name, reader }, Provider = StandardProvider) {
  let registration
  registry.registerProvider((control) => {
    const provider = new Provider(name, reader, logger, control)
    registration = { provider, invalidate: control.invalidate }
    return provider
  })
  return registration
}

/** Registration is synchronous, but resolving a confined root requires async I/O. */
class LazyRootProvider {
  #ctx
  #control
  #root
  #native
  constructor(name, { root, fileSystem }, logger, control) {
    this.name = name
    this.#root = root
    this.#ctx = Object.freeze({ inject() {}, get: (service) => (service === FS_SERVICE ? fileSystem : undefined), logger })
    this.#control = control
  }
  /** A home that cannot be canonicalized fails this lookup (an incomplete catalog) and is retried next time. */
  async #provider() {
    const root = await this.#root()
    // Assigned after the await, so concurrent first lookups share one provider. dshHome and
    // agentsHome stay at their defaults: with includeDefaultRoots false they are never read.
    this.#native ??= new FileSystemSkillProvider(this.#ctx, this.#control, {
      providerName: this.name, includeDefaultRoots: false, customSkillDirs: [root], watch: false,
    })
    return this.#native
  }
  async list(options) { return (await this.#provider()).list(options) }
  async get(candidate, options) { return (await this.#provider()).get(candidate, options) }
}

// DSH invalidates all providers together. Private reloads must not rescan the immutable
// package. Cache only successful discovery for this generation, never instruction loads.
class StandardProvider extends LazyRootProvider {
  #catalog
  async list(options) {
    if (this.#catalog) return this.#catalog
    const listed = await super.list(options)
    if (Array.isArray(listed) || listed.complete) this.#catalog = listed
    return listed
  }
}

// Filter parsed names on every discovery, before DSH resolves duplicates by rank and order.
// A colliding document stays on disk but can never become the fallback for a shipped skill.
class PrivateProvider extends LazyRootProvider {
  /**
   * Whether this provider's own latest discovery completed (CATALOG_CAUSE attribution). One flag
   * for all lookups: overlapping lookups may attribute each other's cause. That affects only the
   * informational `cause`, never `ok` or `committed`.
   */
  complete = true
  async list(options) {
    try {
      const listed = await super.list(options)
      const { candidates, complete } = Array.isArray(listed) ? { candidates: listed, complete: true } : listed
      this.complete = complete
      return { candidates: candidates.filter(({ name }) => !isStandardSkill(name)), complete }
    } catch (error) {
      this.complete = false
      throw error
    }
  }
}

/**
 * Register the private library for this child: all six tools for every manager generation, list
 * and read (behind `guard`) for every task Agent.
 * @param {{registerSetup(pluginId: string, fn: Function): () => unknown, registerTaskSetup(pluginId: string, fn: Function): () => unknown, sessionId(): string|undefined}} manager
 * @param {{home: string, guard: (tools: object, definition: object) => () => void, taskArgument: string}} options -
 *   the child's own DSH home; the S02 task-tool registration (`taskTools.register`) and the argument it adds (TASK_TOOL.argument).
 * @returns {() => Promise<unknown>} disposer of both registrations.
 * @throws {TypeError} before registering anything when `guard` is not a function or `taskArgument` not a string: a
 *   task's tools must not exist unguarded.
 */
export function registerPrivateSkills(manager, { home, guard, taskArgument }) {
  if (typeof guard !== 'function' || typeof taskArgument !== 'string') throw new TypeError(TEXT.guardRequired)
  const store = createSkillStore({ home })
  const disposeMain = manager.registerSetup(PRIVATE_SKILLS.pluginId, (agentCtx, live) => { mountPrivateSkills(agentCtx, live, { manager, store }) })
  let disposeTask
  try {
    disposeTask = manager.registerTaskSetup(PRIVATE_SKILLS.pluginId, (agentCtx, live, identity) => { mountTaskSkills(agentCtx, live, identity, { store, guard, taskArgument }) })
  } catch (error) {
    // Its own rejection is not this caller's error; the registration error is.
    Promise.try(disposeMain).catch(() => {})
    throw error
  }
  return () => Promise.all([disposeMain(), disposeTask()])
}

/**
 * The app row's entry: check the composition once, then register. Without a skill registry (DSH
 * composes one in dsh-base) there is nothing to register into, so private skills stay off with one
 * boot warning instead of a failing setup callback on every manager generation.
 * @param ctx - the app row's context (profileContext and the skill registry).
 * @param manager - the private core setup port.
 * @param {{guard: Function, taskArgument: string}} options - the task role's guard and its argument, as registerPrivateSkills.
 * @returns {() => unknown} disposer (registerPrivateSkills' own, or a no-op without a registry).
 */
export function attachPrivateSkills(ctx, manager, { guard, taskArgument }) {
  // Relies on dsh-base composing the skill registry as a core host service, provided before any
  // profile row applies (both SDKs). If that ever changed, private skills would stay off for this
  // child's life with this warning; the app row deliberately does not inject 'skills' so a
  // composition without it still serves the chat.
  if (typeof ctx.get(PRIVATE_SKILLS.skillsService)?.registerProvider !== 'function') {
    ctx.logger(PRIVATE_SKILLS.logger).warn(TEXT.noRegistry)
    return () => {}
  }
  return registerPrivateSkills(manager, { home: ctx.get(PRIVATE_SKILLS.profileService).home, guard, taskArgument })
}
