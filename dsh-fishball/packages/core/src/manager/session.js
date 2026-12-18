/**
 * The one Fishball manager session (V3 F-WIRE; was the V2 child chat, src/slim/child/chat.js).
 *
 * This module owns that Session end to end; it serves no route and relays no event:
 * - one durable record under the profile's DSH home (`<home>/fishball/chat.json`) names the
 *   Session, so a restart resumes the same conversation instead of starting a second one;
 * - the Session is created read-only with approval policy "ask" (8.4, D8);
 * - every activation (create or resume) also tries to make the Session a member of the workspace
 *   over its own folder (user decision 7.A): native ui-conversation keeps a blank session's
 *   composer inert until its workspace resolves. Only the page path requires the attach
 *   (activateAttached); background activations (activate) log a failed attach and proceed;
 * - resolveAgent is the activation owner the question cards need: after a restart only this
 *   module can resume Fishball's Session;
 * - the model is core's own Fishball setting when it is routable in this DSH, else DSH's default
 *   (the user's decision "所有版本：先用DSH的默认模型"); nothing else chooses Fishball's model. An effort
 *   the chosen model does not support is dropped instead, so that model runs on its own default effort
 *   (S07). The same effective selection is what task Sessions follow (task-model.js).
 */
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { apply as installNativeRoot } from '../tool-registry.js'
import { applyPersona } from './persona.js'
import { installDirectReplies } from './direct-reply.js'
import { mcpSettled } from './mcp-ready.js'
import { emitIsolated, subscribe } from '../link/listeners.js'
import { NO_COMMIT_GATE } from './commit-gate.js'

const MANAGER_SESSION = Object.freeze({
  preset: 'fishball',
  /** The one sandbox and approval policy Fishball's session is hard-wired to (8.4, D8). */
  policy: Object.freeze({ sandbox: 'read-only', approval: 'ask' }),
  /** The legacy Fishball session-id prefix, kept so the log is recognisable beside older ones. */
  sessionPrefix: 'session-fishball-',
  /** The durable record and the session's own folder, both under `<home>/fishball/`. */
  record: Object.freeze({ directory: 'fishball', file: 'chat.json', cwd: 'assistant', tempSuffix: '.tmp', encoding: 'utf8', retiring: 'retiring' }),
  limits: Object.freeze({
    // A writer that still holds the log (a restart racing the old process) is waited for briefly,
    // as the legacy lifecycle does: 4 attempts 200 ms apart.
    resumeAttempts: 4,
    resumeRetryMs: 200,
    directoryMode: 0o700,
    recordFileMode: 0o600,
    // The record holds main's id and a short list of earlier main ids still to archive; anything larger is not ours.
    recordChars: 4096,
    // Bounds the unexpected-error detail a failed workspace attach or model apply logs.
    detailChars: 300,
  }),
  services: Object.freeze({
    agents: 'agents',
    profileContext: 'profileContext',
    defaultModel: 'agentDefaultModel',
    agentPresets: 'agentPresets',
    llm: 'llm',
    // dsh-workspace's registry, composed by the dsh-web-app bundle in both SDKs.
    workspaceRegistry: 'workspaceRegistry',
  }),
  agentCreated: 'agent/created',
  /** The workspace registry methods the manager calls (dsh-workspace). */
  registryCreate: 'create',
  registryArchive: 'archiveSession',
  /**
   * Clear (owner, 2026-12-10): the running turn is cancelled without keepInbox, as DSH's own archive
   * stop does (dsh-agent `workspace/session-stop`), so queued input is discarded rather than waking
   * the archived session later. The cause is a hook's, not the user's: a user cancel reads as the
   * owner's Stop (fishball-shared turnOutcomeOf), which a clear is not. Every earlier main session
   * is archived with DSH's stopActivity, which also stops that session's own jobs and subagents.
   */
  clear: Object.freeze({
    status: 'running',
    stop: Object.freeze({ kind: 'hook', reason: 'fishball-clear' }),
    archive: Object.freeze({ stopActivity: true }),
    /** dsh-workspace's refusal for an id with no live session and no log: nothing to archive. */
    unknownSession: 'WorkspaceUnknownSessionError',
  }),
  logger: 'fishball-manager-session',
  writerHeld: 'SessionAlreadyOwnedError',
  /** dsh-session-persistence's refusal for an id with no durable log (both SDKs). */
  logMissing: 'SessionPersistenceNotFoundError',
  missingFile: 'ENOENT',
  /** The durable model-selection event and request header DSH records for a Session. */
  modelEvent: Object.freeze({ selection: 'model/selection', header: 'request/header' }),
  /** Typed refusals of the activation entries; the session route maps any refusal to 503. */
  error: Object.freeze({ unavailable: 'chat-unavailable', session: 'chat-session' }),
  /** The one log code for a Fishball model setting this DSH cannot route (never the setting's text). */
  modelUnroutable: 'model-unavailable',
  /** The one log code for a setting whose effort its model does not support (S07: the model is kept). */
  effortDropped: 'effort-unsupported',
  unknownErrorName: 'Error',
  ellipsis: '…',
  /** Background log lines (printf format); never a setting's text, a token or a message. */
  log: Object.freeze({
    modelUnroutable: 'Fishball\'s model setting is not routable here; DSH\'s default is used (%s)',
    effortDropped: 'Fishball\'s model setting names an effort its model does not support; the model\'s default effort is used (%s)',
    settingUnreadable: 'Fishball\'s model setting could not be read (%s)',
    recordUnreadable: 'the manager session record could not be read (%s)',
    recordTooLarge: 'the manager session record is too large; it is ignored',
    recordNotJson: 'the manager session record is not JSON; it is ignored',
    recordNoSession: 'the manager session record names no session; it is ignored',
    resumeFailed: 'Fishball session %s could not be resumed (%s)',
    recreated: 'Fishball session %s has no log; it is created again under the same id',
    storedElsewhere: 'Fishball session %s is stored under another folder (moved home); it stays outside the current folder\'s workspace',
    workspaceFailed: 'Fishball session %s could not join its workspace (%s: %s)',
    modelFailed: 'Fishball session %s could not apply its model (%s: %s)',
    restartRequired: 'Fishball session %s needs a quiescent restart before changing its presentation',
    archiveFailed: 'Fishball session %s could not be archived (%s: %s); the next clear tries again',
    retiringUnsaved: 'the manager session record could not drop archived sessions (%s: %s); the next clear archives them again',
    retiringDropped: 'Fishball session %s will not be retried for archive after a restart: the record has no room for it',
  }),
  message: Object.freeze({
    prefix: 'fishball manager session: ',
    context: 'a Cordis context with get() is required',
    home: 'the profile home is required',
    options: 'setup, published and model functions are required',
    next: 'resolveAgent needs the delegation continuation',
    unavailable: 'Fishball\'s manager session is not available.',
    session: 'Fishball could not open its session.',
    // Log-only diagnostic.
    noWorkspaces: 'the workspace registry is not composed',
  }),
})

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A typed activation refusal; `code` is one of MANAGER_SESSION.error. */
export class ManagerSessionError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ManagerSessionError'
    this.code = code
  }
}

function unavailable() { throw new ManagerSessionError(MANAGER_SESSION.error.unavailable, MANAGER_SESSION.message.unavailable) }
function sessionFailed() { throw new ManagerSessionError(MANAGER_SESSION.error.session, MANAGER_SESSION.message.session) }
function usage(message) { return new TypeError(MANAGER_SESSION.message.prefix + message) }

/** Clamp by code point so a surrogate pair is never cut in half. */
function clamp(value, max) {
  const characters = Array.from(value)
  return characters.length <= max ? value : characters.slice(0, max).join('') + MANAGER_SESSION.ellipsis
}

function effortsOf(info) {
  const efforts = info?.reasoning?.efforts
  if (!Array.isArray(efforts)) return []
  return efforts.filter((effort) => typeof effort?.id === 'string' && effort.id !== '')
}

function selectionOf(value) {
  if (!isRecord(value)) return undefined
  const { provider, model, reasoningEffort } = value
  if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return undefined
  return { provider, model, ...(typeof reasoningEffort === 'string' && reasoningEffort !== '' ? { reasoningEffort } : {}) }
}

function sameSelection(a, b) {
  return a?.provider === b?.provider && a?.model === b?.model && a?.reasoningEffort === b?.reasoningEffort
}

/**
 * The last model choice DSH recorded in this Session's log, or undefined. 0.2.1 has no
 * Agent-owned selector, so a restart restores the choice from the same durable events the 0.2.2
 * AgentModel reads through its projection.
 */
function recordedSelection(live) {
  let selection
  for (const event of live.session.snapshotEvents()) {
    if (event.type === MANAGER_SESSION.modelEvent.selection) selection = selectionOf(event.data)
    else if (event.type === MANAGER_SESSION.modelEvent.header) selection = selectionOf(event.data?.header?.config) ?? selection
  }
  return selection
}

/** The diagnosable part of an unexpected failure: name, code and message only, never request data. */
function failureDetail(error) {
  const name = typeof error?.name === 'string' && error.name !== '' ? error.name : MANAGER_SESSION.unknownErrorName
  const message = typeof error?.message === 'string' ? error.message : String(error)
  const code = typeof error?.code === 'string' && error.code !== '' ? error.code : undefined
  return { name, ...(code === undefined ? {} : { code }), message: clamp(message, MANAGER_SESSION.limits.detailChars) }
}

// The registry and persona live with the Agent, which can outlive a core-row reload.
// The replacement row rebinds its contributions, but must not register a second registry.
const agentPresentations = new WeakMap()

function composePresentation(agentCtx, live, logger, options) {
  let presentation = agentPresentations.get(live)
  if (presentation === undefined) {
    presentation = { ready: (async () => {
      const direct = await installDirectReplies(agentCtx, live, logger, options)
      // The Fishball preset already owns its root. A manager adopted without that
      // preset needs an Agent-local root, never a change to the deployment default.
      // Main keeps DSH's native ask-user (§41.2 Q1); only the task root denies it.
      const tools = agentCtx.tools
      const presets = agentCtx.get(MANAGER_SESSION.services.agentPresets)
      if (tools?.setRoot && presets?.composedPreset(agentCtx) !== MANAGER_SESSION.preset) {
        installNativeRoot(agentCtx)
      }
      applyPersona(agentCtx.systemPrompt, direct.welcome)
      return direct.cutover
    })() }
    agentPresentations.set(live, presentation)
    void presentation.ready.then((cutover) => { presentation.cutover = cutover }, () => {})
  }
  return presentation.ready
}

/**
 * Fishball's own folder under DSH's profile home, `<home>/fishball` (the manager's record and folder, and each task's
 * folder, task-handoff.js), or undefined while the profile has no absolute home.
 * @param {object} ctx - a Cordis context; `profileContext` is read now.
 */
export function fishballDirectoryOf(ctx) {
  const home = ctx.get(MANAGER_SESSION.services.profileContext)?.home
  return typeof home === 'string' && path.isAbsolute(home) ? path.join(home, MANAGER_SESSION.record.directory) : undefined
}

/**
 * Create the Fishball manager session over one row context.
 *
 * @param {object} ctx - the owning row's Cordis context. `ctx.get` reads agents, profileContext,
 *   agentDefaultModel, llm and workspaceRegistry when used, so a row that loads later is picked up.
 * @param {object} options
 * @param {(agentCtx: object, live: object) => (void|Promise<void>)} options.setup - composition
 *   in the agent's own scope, after the persona, on create and on every resume.
 * @param {(live: object) => Promise<void>} options.published - awaited once the session is opened
 *   and composed; recovery that may drive the agent belongs here, never in setup.
 * @param {(live: object) => void} [options.prepareWake] - the wake queue driver's restored-input
 *   housekeeping (wake-queue/driver.js `prepare`), run in the agent-created hook before DSH releases
 *   queued input, so a composite copy an earlier process left is never admitted on its own.
 * @param {(live: object) => Promise<void>} [options.prepareRestored] - awaited in the same hook,
 *   after prepareWake and before DSH releases queued input: core's import of pre-queue notices still
 *   parked in the restored inbox (main/index.js), so DSH never admits such a copy on its own.
 * @param {(live: object) => void} [options.unpublished] - told synchronously that `live` stops being
 *   the manager, before a clear stops its turn and archives it and on close (the wake driver's
 *   `unbind`), so nothing is handed to a session that is being archived.
 * @param {{run(work: Function): Promise<any>}} [options.commitGate] - serializes this switch's durable main-id
 *   commit with a task card round's formal send (C05a; main/index.js passes one shared gate to both), so the
 *   main recorded at the send and the Clear that changes it have a decidable order; defaults to no gate.
 * @param {() => ({provider: string, model: string, reasoningEffort?: string}|undefined)} options.model
 *   - core's own Fishball model setting, or undefined when unset.
 * @param {object} [options.logger] - defaults to `ctx.logger(MANAGER_SESSION.logger)`.
 * @returns {Readonly<{start(): Promise<void>, close(): void, activate(): Promise<object>,
 *   activateAttached(): Promise<object>, clear(): Promise<object>, sessionId(): string|undefined,
 *   onChange(fn: (sessionId: string|undefined) => void): () => void,
 *   resolveAgent(id: string, next: Function): any, applyModel(): Promise<void>,
 *   effectiveModel(): Promise<{provider: string, model: string, reasoningEffort?: string}|undefined>,
 *   syncModel(live: object, selection: object|undefined): void}>}
 *   start reads the durable record (never creates a Session by itself); activate and
 *   activateAttached reject with ManagerSessionError. effectiveModel and syncModel are the shared
 *   selection rule and its apply step, for the task Sessions that follow main (task-model.js).
 */
export function createManagerSession(ctx, options) {
  if (!ctx || typeof ctx.get !== 'function') throw usage(MANAGER_SESSION.message.context)
  const { setup, published, prepareRestored, prepareWake, unpublished, model, commitGate = NO_COMMIT_GATE } = options ?? {}
  if (typeof setup !== 'function' || typeof published !== 'function' || typeof model !== 'function') {
    throw usage(MANAGER_SESSION.message.options)
  }
  const directory = fishballDirectoryOf(ctx)
  if (directory === undefined) throw usage(MANAGER_SESSION.message.home)
  const logger = options.logger ?? (typeof ctx.logger === 'function' ? ctx.logger(MANAGER_SESSION.logger) : undefined)
  const { limits, services } = MANAGER_SESSION
  const recordPath = path.join(directory, MANAGER_SESSION.record.file)
  const cwd = path.join(directory, MANAGER_SESSION.record.cwd)
  const listeners = new Set()
  // Distinct unroutable settings (and settings whose effort was dropped) already logged, so a setting is reported
  // once, not per activation or per following task.
  const reported = new Set()
  let sessionId
  // The live agent this module composed and published. Publication does not wait for the workspace
  // attach: notices refuse an unpublished manager (manager-not-ready), and background work must
  // not stop on a workspace problem (Fishball's decision, 2026-11-11).
  let agent
  // Native opens need only preparation; a requested activation also owns attachment.
  let attached
  let preparation
  let activation
  // The sessionId() value listeners last heard, so they hear each change exactly once.
  let announced
  // The newest read of the model setting, `{read, promise}`: a validation overtaken by a newer read
  // never applies its older choice (R-FIX F06: last write wins).
  let modelReads = 0
  let latestRead
  let started = false
  let closed = false
  let stopWatchingAgents
  // Aborted by close(): a first-turn gate still waiting (mcp-ready.js) never outlives this module.
  const lifetime = new AbortController()
  // The switch of a clear in flight: activations wait for it, so none opens the old Session.
  let switching
  // The whole clear in flight, its open included: a second request joins it.
  let clearing
  // The id a clear recorded and no Session has yet: its open creates rather than resumes, so a
  // fresh session is not reported as a lost log (resumeSession's `recreated`).
  let unborn
  // Earlier main ids whose archive is not yet confirmed (S06): each clear's old id until its archive
  // succeeds. The record is the one proof that a Session is main's (no id prefix classifies one,
  // task-session.js), so these are the only ids a clear stops, archives or retries; a task Session
  // in the same workspace is never among them. Durable in the record, so a crash before the archive
  // or a failed archive is retried by the next clear, after a restart too.
  let retiring = []

  /**
   * X1 (manager.sessionId(), GET api/fishball/session) names the manager only once it is
   * published and attached. The page opens with GET and POSTs only on null, so a manager that a
   * background activation left unattached must read as absent: that is what makes the page's
   * next open (or Retry) POST and retry the attach. Consequence: manager tools that authenticate
   * against X1 refuse during a turn queued while the attach is failing.
   */
  function managerId() {
    return !closed && agent !== undefined && attached === agent && liveAgent() === agent ? agent.id : undefined
  }

  /** Every assignment of `agent` or `attached` ends here: listeners hear a changed managerId() once. */
  function announce() {
    const id = managerId()
    if (id === announced) return
    announced = id
    emitIsolated(listeners, id)
  }

  function requireAgents() {
    const agents = ctx.get(services.agents)
    if (agents === undefined) unavailable()
    return agents
  }

  function defaultSelection() {
    return selectionOf(ctx.get(services.defaultModel)?.currentSelection?.())
  }

  /**
   * Whether this DSH routes `selection` exactly: provider listed, model listed, effort advertised
   * when given, and the prepared call is the same route (an adapter that silently substitutes its
   * default would change Fishball's model without the setting). Any failure reads as not routable.
   */
  async function routable(selection) {
    const llm = ctx.get(services.llm)
    if (llm === undefined) return false
    try {
      if (!llm.listProviders().some((route) => route.id === selection.provider)) return false
      if (!(await llm.listModels(selection.provider)).some((entry) => entry.id === selection.model)) return false
      if (selection.reasoningEffort !== undefined) {
        let info
        try { info = await llm.resolveModelInfo(selection.provider, selection.model) } catch { info = undefined }
        if (!effortsOf(info).some((effort) => effort.id === selection.reasoningEffort)) return false
      }
      const prepared = await llm.resolveCallConfig({ ...selection })
      return prepared?.provider === selection.provider && prepared?.model === selection.model
        && (selection.reasoningEffort === undefined || prepared.reasoningEffort === selection.reasoningEffort)
    } catch {
      return false
    }
  }

  /** Log `code` (with its `line`) once per distinct setting; never the setting's text. */
  function reportOnce(selection, line, code) {
    const key = JSON.stringify([code, selection.provider, selection.model, selection.reasoningEffort ?? null])
    if (reported.has(key)) return
    reported.add(key)
    logger?.warn(line, code)
  }

  /**
   * The form of `selection` this DSH routes, or `undefined` when its provider or model is not routable.
   * Only an unsupported effort is not a reason to leave the chosen model (S07, task book step 1): the
   * effort is dropped and the model's route checked again without it, so the model runs on its own
   * default effort, as a session that chose none does. No effort level is assumed here; the model's
   * catalog entry and DSH's prepared call decide. `routable` reads any failure as not routable, so a
   * failed effort lookup (resolveModelInfo) also keeps the model without the effort, while a failed
   * provider or model lookup still answers `undefined` on the second check.
   */
  async function routeOf(selection) {
    if (await routable(selection)) return selection
    if (selection.reasoningEffort === undefined) return undefined
    const route = { provider: selection.provider, model: selection.model }
    if (!await routable(route)) return undefined
    reportOnce(selection, MANAGER_SESSION.log.effortDropped, MANAGER_SESSION.effortDropped)
    return route
  }

  /**
   * Core's setting in the form this DSH routes (routeOf), else `undefined`: DSH's own default then
   * applies, as it does for any session that selects nothing, and follows a later change of that
   * default. An unset or unreadable setting is not an error.
   */
  async function chosenSelection() {
    let chosen
    // A failing settings read must not block the session either: it reads as unset.
    try { chosen = selectionOf(model()) } catch (error) { logger?.warn(MANAGER_SESSION.log.settingUnreadable, failureDetail(error).name) }
    if (chosen === undefined) return undefined
    const route = await routeOf(chosen)
    if (route === undefined) reportOnce(chosen, MANAGER_SESSION.log.modelUnroutable, MANAGER_SESSION.modelUnroutable)
    return route
  }

  /**
   * The routable setting (`chosen`) and the selection the live manager should run on (`selection`:
   * `chosen`, or DSH's current default when the setting is unset or unroutable; a session that once
   * ran on the setting goes back to the default when the setting is cleared; `undefined` when DSH
   * reports no default), for the newest setting. Routability is asynchronous, so the setting may
   * change while it is checked: an answer overtaken by a newer read is not used, and that newer
   * read's own promise is awaited instead. No caller starts another read for being overtaken, so
   * overlapping callers never leapfrog each other: each read is started by one caller only.
   * @param {Promise<object>} [start] a read already begun (`readSelection`); by default a new one
   */
  async function latestSelection(start = readSelection()) {
    let answer = await start
    while (answer.read !== latestRead.read) answer = await latestRead.promise
    return answer
  }

  /** Begins one read of the setting and its routability; it becomes the newest read. */
  function readSelection() {
    const read = ++modelReads
    const promise = chosenSelection().then((chosen) => ({ read, chosen, selection: chosen ?? defaultSelection() }))
    latestRead = { read, promise }
    return promise
  }

  /**
   * The effective selection for the newest setting (latestSelection's `selection`): what main runs on
   * and what task Sessions follow (task-model.js), so both share one rule and one read order. Starts one
   * read; a read overtaken meanwhile resolves to the newer read's answer.
   */
  async function effectiveModel() {
    return (await latestSelection()).selection
  }

  function agentOptions(selection) {
    return selection === undefined ? {} : { ...selection }
  }

  /**
   * Write the record before the Session exists, as the legacy lifecycle does: a crash between
   * the two must not make the next start create a second Session.
   */
  async function record(id, retired = []) {
    await mkdir(directory, { recursive: true, mode: limits.directoryMode })
    const temp = recordPath + MANAGER_SESSION.record.tempSuffix
    await writeFile(temp, recordText(id, retired), { mode: limits.recordFileMode })
    await rename(temp, recordPath)
  }

  /**
   * The record's text: the main id, plus the earlier main ids still to archive when there are any
   * (the record keeps its legacy `{sessionId}` shape otherwise). readRecord ignores a record over
   * limits.recordChars, which would lose the main id itself, so the oldest retiring ids are dropped,
   * logged, until it fits: losing a retry is recoverable by hand, losing the main id is not.
   */
  function recordText(id, retired) {
    for (let kept = retired; ; kept = kept.slice(1)) {
      const text = JSON.stringify(kept.length === 0 ? { sessionId: id } : { sessionId: id, [MANAGER_SESSION.record.retiring]: kept }) + '\n'
      if (kept.length === 0 || text.length <= limits.recordChars) return text
      logger?.warn(MANAGER_SESSION.log.retiringDropped, kept[0])
    }
  }

  async function readRecord() {
    let raw
    try {
      raw = await readFile(recordPath, MANAGER_SESSION.record.encoding)
    } catch (error) {
      if (error?.code === MANAGER_SESSION.missingFile) return
      logger?.warn(MANAGER_SESSION.log.recordUnreadable, String(error?.code ?? error))
      return
    }
    if (raw.length > limits.recordChars) {
      logger?.warn(MANAGER_SESSION.log.recordTooLarge)
      return
    }
    let parsed
    try { parsed = JSON.parse(raw) } catch { logger?.warn(MANAGER_SESSION.log.recordNotJson); return }
    if (!isRecord(parsed) || typeof parsed.sessionId !== 'string' || parsed.sessionId === '') {
      logger?.warn(MANAGER_SESSION.log.recordNoSession)
      return
    }
    // A legacy record has no retiring list; a malformed one only loses its retries, never the main id.
    const listed = parsed[MANAGER_SESSION.record.retiring]
    const retired = Array.isArray(listed) ? listed.filter((id) => typeof id === 'string' && id !== '' && id !== parsed.sessionId) : []
    return { sessionId: parsed.sessionId, retiring: [...new Set(retired)] }
  }

  /**
   * The manager's composition, on create and on every resume: core's own agent preset first (the
   * registry's default, `fishball`, which core's patch sets: its tools are the manager's read-only
   * ones, R-FB-02, R-FB-13), mounted the way DSH's own session controller mounts a session's preset
   * (dsh-api-session-controller `composeAgent`, both SDKs); then the persona; then the contributions.
   * A DSH without the preset registry composes no preset, as DSH's controller does.
   */
  async function composePersona(agentCtx, live) {
    await ctx.get(services.agentPresets)?.mount(agentCtx, presetId)
    await composeOwn(agentCtx, live)
  }

  /**
   * Add Fishball's registry, persona and contributions without remounting the preset of an Agent
   * another owner, such as DSH's controller, has already composed.
   */
  let candidate
  let composing
  let setupStarted = Promise.withResolvers()
  async function contribute(agentCtx, live) {
    if (closed || live.id !== sessionId) unavailable()
    candidate = live
    composing = live
    setupStarted.resolve()
    try { await setup(agentCtx, live) }
    finally {
      composing = undefined
      setupStarted = Promise.withResolvers()
    }
    if (closed || live.id !== sessionId) unavailable()
  }
  const compositions = new WeakMap()
  function composeOwn(agentCtx, live, options) {
    let composition = compositions.get(live)
    if (composition === undefined) {
      composition = composePresentation(agentCtx, live, logger, options).then(() => contribute(agentCtx, live))
      compositions.set(live, composition)
      composition.catch(() => {
        if (compositions.get(live) === composition) compositions.delete(live)
      })
    }
    return composition
  }

  /**
   * The preset the manager runs on: the registry's default (core's patch makes it `fishball`),
   * resolved once per activation as DSH's controller does, so the create records it in the
   * Session's header (`meta.agentPreset`) and DSH reports it (`presetForSession`) like any session's.
   */
  let presetId
  async function resolvePreset() {
    presetId = (await ctx.get(services.agentPresets)?.resolve())?.id
  }

  /**
   * Compose a new Session's world before publication (8.4): read-only and approval "ask", then
   * its persona. A resume uses composePersona only, because the persisted session already holds
   * both policies; appending them again on every restart would grow the log.
   */
  function configure(agentCtx, live) {
    setSandboxMode(live.session, MANAGER_SESSION.policy.sandbox)
    setApprovalPolicy(live.session, MANAGER_SESSION.policy.approval)
    return composePersona(agentCtx, live)
  }

  function ensureFolder() {
    return mkdir(cwd, { recursive: true, mode: limits.directoryMode })
  }

  /** A new manager session id, prefixed so the log is recognisable beside older ones. */
  const newSessionId = () => MANAGER_SESSION.sessionPrefix + randomUUID()

  async function createSession(agents, selection) {
    const id = newSessionId()
    await record(id)
    sessionId = id
    return createWithId(agents, id, selection)
  }

  /** Create the Session the record names (the record is written already). */
  async function createWithId(agents, id, selection) {
    await ensureFolder()
    const handle = await agents.create({
      sessionId: id, meta: { cwd, ...(presetId === undefined ? {} : { agentPreset: presetId }) }, agentOptions: agentOptions(selection), setup: configure,
    })
    return handle.agent
  }

  async function resumeSession(agents, id, selection) {
    for (let attempt = 1; ; attempt++) {
      try {
        return (await agents.resume({ resumeSessionId: id, agentOptions: agentOptions(selection), setup: composePersona })).agent
      } catch (error) {
        const live = agents.get(id)
        if (live !== undefined) return live
        // The record names a Session with no log: its first create failed before DSH made it, or
        // the log was removed. It is created under the same id, as DSH's own restore-or-create
        // does (dsh-agent-loop, both SDKs), so the manager is not unavailable for good (R-FIX F05,
        // the user's decision 2026-11-18). Only that refusal creates: it proves there is no log.
        if (error?.name === MANAGER_SESSION.logMissing) {
          logger?.warn(MANAGER_SESSION.log.recreated, id)
          return createWithId(agents, id, selection)
        }
        // A start while another writer still holds the log waits briefly, exactly as the legacy
        // lifecycle does; every other refusal is reported, never replaced by a silently created
        // second Session.
        const held = error?.name === MANAGER_SESSION.writerHeld
        if (!held || attempt >= limits.resumeAttempts) {
          logger?.warn(MANAGER_SESSION.log.resumeFailed, id, String(error?.code ?? error?.name ?? error))
          sessionFailed()
        }
        await new Promise((resolve) => setTimeout(resolve, limits.resumeRetryMs))
      }
    }
  }

  /**
   * Whether the Session is stored under another folder than the current
   * `<home>/fishball/assistant`: a moved or renamed home leaves its header naming the old path,
   * which may no longer resolve. DSH has no public call that changes a Session's cwd (the header
   * is frozen creation metadata; resume takes no cwd), and dsh-workspace's attachSession refuses
   * a cwd that does not resolve to the workspace path, so such a Session can never become a
   * member of the current folder's workspace. A stored folder that does not resolve for any
   * reason (missing, untraversable, no longer a directory) is elsewhere: it cannot be the current
   * folder, which ensureFolder has just made resolvable, and attachSession would refuse it on
   * every attempt. A header without a cwd is not a relocation; attachSession reports it.
   */
  async function storedElsewhere(live) {
    const stored = live.session?.header?.cwd
    if (typeof stored !== 'string' || stored === '') return false
    let resolved
    try {
      resolved = await realpath(stored)
    } catch {
      return true
    }
    return resolved !== await realpath(cwd)
  }

  /**
   * Make the manager's Session a member of the workspace over its own folder (user decision
   * 7.A: the page opens straight into a blank, typable session). Native ui-conversation keeps
   * the empty-session composer inert until the session's workspace resolves a title, and
   * dsh-workspace adds members only through attachSession: its path-grouped bootstrap runs
   * once, at the profile's first boot, before this Session exists. Both public calls are
   * idempotent (create reuses the workspace of the same canonical path, attachSession resolves
   * without writing for an accounted id), so an existing manager that was never attached is
   * attached too. The folder is recreated first because both calls refuse a missing directory.
   * A moved home (storedElsewhere) still gets the workspace for the current folder, but no
   * membership: attachSession would refuse it on every attempt, which would turn a relocation
   * into a permanent page failure. It is logged and counts as done.
   * Rejects with the underlying error; the caller decides whether that blocks.
   */
  async function attachWorkspace(live) {
    const workspace = await managerWorkspace(requireRegistry())
    if (await storedElsewhere(live)) {
      logger?.warn(MANAGER_SESSION.log.storedElsewhere, live.id)
    } else {
      await workspace.attachSession(live.id)
    }
    requireCurrent(live)
    attached = live
    announce()
  }

  /** The workspace registry; `members` names the methods the caller needs besides create. */
  function requireRegistry(...members) {
    const registry = ctx.get(services.workspaceRegistry)
    if (![MANAGER_SESSION.registryCreate, ...members].every((member) => typeof registry?.[member] === 'function')) {
      throw new TypeError(MANAGER_SESSION.message.noWorkspaces)
    }
    return registry
  }

  /** The workspace over the manager's folder; the folder is made first because create refuses a missing one. */
  async function managerWorkspace(registry) {
    await ensureFolder()
    return registry.create(cwd)
  }

  function requireCurrent(live) {
    if (closed || liveAgent() !== live) unavailable()
  }

  function attachFailed(live, error) {
    const detail = failureDetail(error)
    logger?.warn(MANAGER_SESSION.log.workspaceFailed, live.id, detail.name, detail.message)
  }

  /** The composed agent while DSH still holds it live, else undefined. */
  function liveAgent() {
    if (agent === undefined || sessionId === undefined) return undefined
    return ctx.get(services.agents)?.get?.(sessionId) === agent ? agent : undefined
  }

  /**
   * One current/select port over the Agent's real model API. 0.2.1 has no Agent.model; its
   * selection seam is installModelSelection over the Agent's scoped context. Keeping both
   * behind this port means callers never branch on the DSH version.
   */
  const legacyModels = new WeakMap()
  function modelPortOf(live) {
    if (typeof live.model?.select === 'function' && typeof live.model?.current === 'function') return live.model
    const installed = legacyModels.get(live)
    if (installed !== undefined) return installed
    const ref = { current: recordedSelection(live) ?? defaultSelection(), assembled: undefined }
    installModelSelection(live.ctx, ref)
    const port = {
      current: () => ref.current,
      select(selection) {
        live.session.append(MANAGER_SESSION.modelEvent.selection, selection)
        ref.current = selection
      },
    }
    legacyModels.set(live, port)
    return port
  }

  /**
   * Apply `selection` (the effective one) to `live`. Only a change is selected: on 0.2.1 every
   * select appends a model/selection event, so selecting an unchanged choice on each activation
   * would grow the log. Never rejects: a model problem is logged and must not block the session.
   */
  function syncModel(live, selection) {
    if (selection === undefined) return
    try {
      const port = modelPortOf(live)
      if (!sameSelection(selectionOf(port.current()), selection)) port.select(selection)
    } catch (error) {
      const detail = failureDetail(error)
      logger?.warn(MANAGER_SESSION.log.modelFailed, live.id, detail.name, detail.message)
    }
  }

  /**
   * Create or resume the Session, compose, apply the model and publish it. The model is applied
   * here too, not only through agentOptions: a resumed Session's log may record an older choice,
   * and it must run on the current setting before recovery can drive a turn. Publication does not
   * wait for the workspace attach (the activation entries below own it).
   */
  async function open() {
    if (closed) unavailable()
    const agents = requireAgents()
    // Read once per open: routability lists providers and models, and the resume retries and the
    // apply below must all use the same choice. Create and resume get the setting alone (none when
    // unset, so DSH applies its own default as for any session); the sync below then moves a session
    // that still runs on an earlier setting back to the default, and selects nothing when it already
    // runs on it (on 0.2.1 every select appends a log event).
    let read = await latestSelection()
    const { chosen } = read
    await resolvePreset()
    if (closed) unavailable()
    const existing = sessionId === undefined ? undefined : agents.get(sessionId)
    const live = existing ?? await (sessionId === undefined ? createSession(agents, chosen)
      : sessionId === unborn ? createWithId(agents, sessionId, chosen) : resumeSession(agents, sessionId, chosen))
    if (live.id === unborn) unborn = undefined
    if (closed) unavailable()
    // A live Agent missed by this generation's creation hook may carry old presentation. Only
    // adopt an idle restore with an already-durable cutoff and no turns since that live restore.
    if (!agentPresentations.has(live)) {
      try {
        await live.runMaintenance(() => composeOwn(live.ctx, live, { existingOnly: true }))
      } catch {
        logger?.warn(MANAGER_SESSION.log.restartRequired, live.id)
        sessionFailed()
      }
    }
    await composeOwn(live.ctx, live)
    if (closed) unavailable()
    // A read of the setting made while the Session opened (`applyModel`) is newer: the latest is
    // applied, never the choice this open started with.
    if (read.read !== latestRead.read) read = await latestSelection(latestRead.promise)
    if (closed || live.id !== sessionId) unavailable()
    syncModel(live, read.selection)
    agent = live
    announce()
    // The factory has now published the fully configured scope. Recovery may drive
    // the agent, so it must never run inside the composition-only setup callback.
    await published(live)
    return live
  }

  /** Tells `unpublished` that the published agent stops being the manager. */
  function unpublish() {
    const outgoing = candidate ?? agent
    candidate = agent = attached = undefined
    if (outgoing) unpublished?.(outgoing)
  }

  /** One preparation owner: concurrent activations share it. */
  function prepare() {
    if (switching !== undefined) return switching.then(prepare, prepare)
    const live = liveAgent()
    if (preparation) return preparation
    if (live !== undefined) return Promise.resolve(live)
    preparation ??= open().finally(() => { preparation = undefined })
    return preparation
  }

  /** Claim both steps before yielding, even when the agent is already prepared.
   * A caller arriving during clear must not join the outgoing activation. */
  function joinWorkspace() {
    if (switching !== undefined) return switching.then(joinWorkspace, joinWorkspace)
    activation ??= prepare().then(async (live) => {
      const joined = await tryAttach(live)
      requireCurrent(live)
      return { live, joined }
    }).finally(() => { activation = undefined })
    return activation
  }

  /**
   * One workspace attach attempt, unless the manager is already attached; a failure is logged
   * and reported as false. A session closed during the attach reports itself unavailable, as
   * every other activation step does: the registry going away with it is not a workspace failure.
   */
  async function tryAttach(live) {
    let joined = true
    try {
      if (attached !== live) await attachWorkspace(live)
    } catch (error) {
      requireCurrent(live)
      attachFailed(live, error)
      joined = false
    }
    return joined
  }

  /**
   * The background activation (notices and their recovery): the Session is prepared
   * and one attach attempt is made, but a failed attach never stops the work (Fishball's
   * decision, 2026-11-11). The manager stays unattached, so X1 keeps reading absent and the
   * page's next open retries through activateAttached.
   */
  async function activate() {
    return (await joinWorkspace()).live
  }

  /**
   * The page activation (manager.ensureSession, POST api/fishball/session): the attach is
   * required, so a failure is the route's 503 and the page's Retry, and the next call tries
   * again. The manager is published either way, so notices and their recovery keep working
   * after a failed page open. Kept as its own entry rather than a flag on activate: the two
   * callers differ in failure policy only, and the steps are shared through tryAttach.
   */
  async function activateAttached() {
    const { live, joined } = await joinWorkspace()
    if (!joined) sessionFailed()
    return live
  }

  /**
   * Stop the running turn of the Session `id`, if DSH holds it live, and wait until it is idle, so
   * the archive below finds no turn to stop again with a user cause. Unbounded, like the owner's own
   * stop: DSH's cancel aborts the turn's model call and tool signals.
   */
  async function stopTurn(id) {
    const live = id === undefined ? undefined : ctx.get(services.agents)?.get?.(id)
    if (live?.status !== MANAGER_SESSION.clear.status) return
    live.cancel(MANAGER_SESSION.clear.stop)
    await live.whenIdle()
  }

  /**
   * Archive `id` with DSH's own archive (meow-memory's dream sweep and DSH's schedules skip
   * archived sessions, so nothing wakes it again) and report whether it is done. An id DSH never
   * stored is done: the record can name a Session whose first create failed. Any other failure is
   * logged and does not undo the clear; the id stays retiring, so the next clear tries it again.
   * DSH resolves an id already archived without writing or stopping anything, so a retry is safe.
   */
  async function archive(registry, id) {
    try {
      await registry[MANAGER_SESSION.registryArchive](id, MANAGER_SESSION.clear.archive)
    } catch (error) {
      if (error?.name === MANAGER_SESSION.clear.unknownSession) return true
      const detail = failureDetail(error)
      logger?.warn(MANAGER_SESSION.log.archiveFailed, id, detail.name, detail.message)
      return false
    }
    return true
  }

  /**
   * Stop and await idle, commit the new id, fence the outgoing composition, then archive.
   * The record moves before the archive: a crash in between leaves the record on the new id and the
   * old Session unarchived but still listed as retiring (the next clear archives it), never a record
   * that names an archived Session. Only main's identity rotates (S06): the turn stopped, the
   * publication withdrawn and the Sessions archived are the old main id and earlier main ids still
   * retiring, never another member of the manager's workspace. That workspace can hold Sessions
   * Fishball cannot prove are main's (a task's, or one the owner opened there), and archiving one
   * would stop a task that must go on running. The new Session does not exist yet, so it is never
   * among them.
   */
  async function switchSession() {
    const registry = requireRegistry(MANAGER_SESSION.registryArchive)
    const old = sessionId
    if (closed) unavailable()
    await stopTurn(old)
    if (closed || old !== sessionId) unavailable()
    // I0: no mutation of the old publication or ledger until rename succeeds.
    const next = newSessionId()
    const retired = [...new Set([...retiring, old])].filter((id) => id !== undefined)
    let writeFailure
    // C05a: the record rename and the in-memory id change are the switch's commit point. Holding the shared gate
    // across them keeps a task round's formal send from deciding its main while this switch is half committed:
    // whichever durable commit runs first is the earlier one for the copies' ownership.
    await commitGate.run(async () => {
      if (closed || old !== sessionId) unavailable()
      try { await record(next, retired) } catch (error) {
        // A lost rename acknowledgement is still a commit. Only a confirmed
        // new id permits retirement; preserve the reported error for the caller.
        if ((await readRecord())?.sessionId !== next) throw error
        writeFailure = error
      }
      sessionId = unborn = next
      unpublish()
      announce()
    })
    const failed = []
    for (const id of retired) {
      if (!await archive(registry, id)) failed.push(id)
    }
    retiring = failed
    // Shrink the durable list to what is still unarchived, so a settled clear leaves the plain
    // `{sessionId}` record. A failed rewrite only keeps archived ids listed: DSH resolves their
    // repeated archive without stopping anything, unless the owner unarchived one meanwhile.
    if (failed.length < retired.length) {
      try {
        await record(next, failed)
      } catch (error) {
        const detail = failureDetail(error)
        logger?.warn(MANAGER_SESSION.log.retiringUnsaved, detail.name, detail.message)
      }
    }
    if (writeFailure) throw writeFailure
  }

  /**
   * Clear (owner, 2026-12-10): Fishball starts over in a fresh Session, opened the way the page
   * opens it (activateAttached), and resolves to it. `switching` is claimed at once, so no
   * activation starts on the old Session; an existing attach finishes first, but setup is cancellable.
   * The service wraps the switch to pause wake dispatch. The old binding is fenced at commit;
   * new notices queue independently. A clear in flight, open included, is
   * joined rather than repeated: requests at once give one fresh Session.
   * @param {{around?: (work: () => Promise<void>) => Promise<void>}} [options]
   */
  async function clear({ around = (work) => work() } = {}) {
    if (closed) unavailable()
    // Simultaneous resets share one switch. Once the replacement enters caller
    // setup it too must be interruptible; a later reset can supersede its open.
    if (clearing && (switching || !composing)) return clearing
    const request = (async () => {
      switching = (async () => {
        while (!composing && (activation || preparation)) {
          await Promise.race([activation ?? preparation, setupStarted.promise]).catch(() => {})
        }
        // The wrapper receives a single-use writer for this reset generation only.
        let writable = true
        try {
          await around(async () => {
            if (!writable) unavailable()
            writable = false
            await switchSession()
          })
        } finally { writable = false }
        await (activation ?? preparation)?.catch(() => {})
      })().finally(() => { switching = undefined })
      await switching
      return activateAttached()
    })().finally(() => { if (clearing === request) clearing = undefined })
    clearing = request
    return request
  }

  /**
   * Re-read the effective selection and apply it to the live agent, if one exists. Never
   * activates the Session: one not yet open gets the setting when it opens. Never rejects.
   */
  async function applyModel() {
    if (liveAgent() === undefined) {
      // No live manager to apply to. An open in flight read the setting before this change: a
      // newer read makes it apply the newest setting (`open`). Without one nothing is read.
      if (preparation !== undefined) await latestSelection()
      return
    }
    const selection = await effectiveModel()
    // The agent may have closed or been replaced while the catalog was read.
    const live = liveAgent()
    if (live !== undefined) syncModel(live, selection)
  }

  /**
   * The live manager's model as it runs now, or `undefined` with no live manager (it activates
   * nothing). The bridge façade's image gate reads it per call (the model can change between turns).
   */
  function currentModel() {
    const live = liveAgent()
    if (live === undefined) return undefined
    try { return selectionOf(modelPortOf(live).current()) } catch { return undefined }
  }

  /**
   * The question cards' activation owner. A Session this module does not own is
   * delegated to next(); Fishball's own is returned live or resumed here.
   */
  function resolveAgent(id, next) {
    if (typeof next !== 'function') throw usage(MANAGER_SESSION.message.next)
    if (sessionId === undefined || id !== sessionId) return next()
    return activate()
  }

  async function start() {
    if (started) return
    const saved = await readRecord()
    if (closed || started) return
    if (saved !== undefined) ({ sessionId, retiring } = saved)
    // DSH releases queued work after this hook, so mount every Fishball contribution here, not
    // just the persona. Recovery can wake the agent and must stay outside factory maintenance.
    stopWatchingAgents = ctx.on?.(MANAGER_SESSION.agentCreated, async ({ agent: live, signal }) => {
      if (closed || live.id !== sessionId) return
      // Remove restored composite wake copies (their members are still queued) before DSH releases them.
      prepareWake?.(live)
      // Import restored pre-queue notices before DSH can admit queued work, including native opens.
      await prepareRestored?.(live)
      // DSH admits no queued input until this hook settles, whatever wakes the manager (page, notice, reminder,
      // native resume), so the first turn is held here until every MCP server has finished connecting and its
      // tools are in the first request (mcp-ready.js).
      await mcpSettled(ctx, AbortSignal.any([lifetime.signal, signal].filter(Boolean)))
      if (closed || signal?.aborted) return
      if (compositions.has(live)) return
      await composeOwn(live.ctx, live)
      void live.whenIdle().then(() => { if (!closed && ctx.get(services.agents)?.get(live.id) === live) return prepare() })
        .catch((error) => logger?.warn(MANAGER_SESSION.log.resumeFailed, live.id, String(error?.code ?? error?.name ?? error)))
    })
    started = true
  }

  function close() {
    if (closed) return
    closed = true
    unpublish()
    lifetime.abort()
    stopWatchingAgents?.()
    listeners.clear()
  }

  return Object.freeze({
    start,
    close,
    activate,
    activateAttached,
    clear,
    sessionId: managerId,
    recordedId: () => sessionId,
    directReply: () => managerId() === undefined ? undefined : agentPresentations.get(agent)?.cutover,
    ownsSession: (id) => !closed && id !== undefined && id === sessionId,
    /** Calls `fn(sessionId)` after each change of sessionId(). Returns its disposer. A throwing listener affects no other. */
    onChange: (fn) => subscribe(listeners, fn),
    resolveAgent,
    applyModel,
    currentModel,
    effectiveModel,
    syncModel,
  })
}
