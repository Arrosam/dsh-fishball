/**
 * Blank ordinary task sessions (DESIGN §41.1, split task S01).
 *
 * Each board task, a watch included, owns one ordinary DSH Session: never a fork, a subagent or the
 * manager. This module only creates such a Session and runs the task role's setup it is given;
 * binding it to a card, its first input (S04) and recovery are the callers'. It deliberately shares
 * nothing with manager/session.js beyond DSH's own services: the manager's create path writes the manager's
 * durable record and replaces its one sessionId, and its setup mounts the persona, direct replies
 * and every manager contribution, so reusing it would make each task compete for the manager's
 * identity (task book S01 §2).
 *
 * Role setup (S03): after the preset, each Session runs the task role's setup the composition passes
 * in (the manager service's `setupTask`) with the task id its creator preset, so task extensions read
 * the role and the owning task from the host, never from model input. Main-only contributions (the
 * persona, direct replies, the message tool, heartbeat) are registered for the main role only.
 *
 * The composition mirrors DSH's own ordinary session creation (dsh-api-session-controller
 * `createAgent`/`composeAgent`, 0.3.0-rc.2): the project directory is ensured, the preset is
 * resolved once and recorded in the header (`meta.agentPreset`), and setup installs DSH's
 * model-switch notice before mounting the preset. The preset is always Fishball's task preset
 * (core's cordis.patch.yml `preset-fishball-task`): it mounts the task tool root
 * (fishball-core/task-tool-registry, F04a), the file tools `read`, `read_image` (T06, so the task can open
 * the files and images its brief carries) and `write`, DSH's command tool (A03) and DSH's built-in compaction,
 * and nothing else adds compaction here. The Session alone is switched to workspace-write here, so its writes
 * and commands are confined to its own folder. Fishball's keep-warm heartbeat and its cooling compaction
 * attach through the manager's setup only (fishball-heartbeat `manager.registerSetup`), so a task never gets
 * them.
 */
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { installModelSelection } from '@deepseek-ai/dsh-agent'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { isTaskId } from './roles.js'
import { TASK_BRIEF } from '../../contracts/constants.js'

export const TASK_SESSION = Object.freeze({
  /** Core's task preset (cordis.patch.yml); never the default, which stays main's `fishball`. */
  preset: 'fishball-task',
  /**
   * Recognisable beside the manager's `session-fishball-` logs. It extends that prefix, so neither
   * prefix classifies a Session: the manager is the id its record names (manager/session.js).
   */
  sessionPrefix: 'session-fishball-task-',
  /** The generation a card that never recorded one is in; a verified owner reopen advances it (Q04, L07/L08). */
  firstGeneration: 1,
  generationStep: 1,
  /**
   * The task Session's own DSH file-sandbox mode (A03, §41.3): the task writes and runs its check script in
   * its folder (the Session's cwd, DSH's workspace-write boundary). Recorded on this Session only, so the
   * deployment default and main (manager/session.js) stay read-only. The boundary is whatever `cwd` the
   * caller passes; it is the task's own folder because the one caller, task-handoff.js, passes
   * `<home>/fishball/tasks/<taskId>`. A new caller must keep the cwd per task.
   */
  sandbox: 'workspace-write',
  services: Object.freeze({ agents: 'agents', agentPresets: 'agentPresets', defaultModel: 'agentDefaultModel', fs: 'fs' }),
  /** The same code a handoff answers without a binding port (contracts TASK_BRIEF): one task-session refusal. */
  error: Object.freeze({ unavailable: TASK_BRIEF.refusal.unavailable }),
  message: Object.freeze({
    prefix: 'fishball task session: ',
    context: 'a Cordis context with get() is required',
    model: 'a model function is required',
    setup: 'a role setup function is required',
    published: 'published must be a function when given',
    cwd: 'an absolute working directory is required',
    taskId: 'a non-blank taskId is required',
    unavailable: 'Fishball cannot create a task session: DSH agents or agent presets are not available.',
    reservation: 'reserve requires a non-blank requestId and a non-negative integer position',
    sessionId: 'a reserved task session id must start with the task session prefix',
  }),
})

/** A typed creation refusal; `code` is one of TASK_SESSION.error. */
export class TaskSessionError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'TaskSessionError'
    this.code = code
  }
}

function usage(message) { return new TypeError(TASK_SESSION.message.prefix + message) }

/** Deterministic reserved ids (S04a): host request identity + batch position, hashed to fixed hex chars. */
const TASK_RESERVATION = Object.freeze({ sessionDigestChars: 32, separator: '\u0000' })

/**
 * The reserved Session id for one item of one host request (S04a): a pure function of the request identity and
 * the item's position in the batch. Persisted before the Session exists, so a retry in another process derives
 * the same id and can check the actual Session store instead of creating a second Session.
 * @param {string} requestId - the host-stable request identity.
 * @param {number} position - zero-based batch position.
 * @returns {string}
 */
export function reservedTaskSessionId(requestId, position) {
  if (typeof requestId !== 'string' || requestId.trim() === '' || !Number.isSafeInteger(position) || position < 0) {
    throw new TypeError(TASK_SESSION.message.prefix + TASK_SESSION.message.reservation)
  }
  const digest = createHash('sha256').update(requestId + TASK_RESERVATION.separator + String(position)).digest('hex').slice(0, TASK_RESERVATION.sessionDigestChars)
  return TASK_SESSION.sessionPrefix + digest
}

/**
 * Create the task-session factory over one row context.
 *
 * @param {object} ctx - the owning row's Cordis context. `agents` and `agentPresets` are read on
 *   each create, so a row that loads later is picked up; the created Agents are owned by this
 *   context (DSH binds an Agent's lifecycle to the context that calls `agents.create`).
 * @param {object} options
 * @param {() => ({provider: string, model: string, reasoningEffort?: string}|undefined)} options.model
 *   - main's current model (the manager session's `currentModel`). Undefined or null follows DSH's
 *   default, read from `agentDefaultModel`, which every DSH launcher provides as DSH's controller assumes.
 * @param {(agentCtx: object, agent: object, request: {taskId: string}) => Promise<void>} options.setup -
 *   the task role's setup (the manager service's `setupTask`), awaited inside DSH's creation setup after
 *   the preset, before the Session is published; a rejection rolls the creation back as DSH does.
 * @param {(agent: object) => void} [options.published] - told synchronously once DSH has published the new
 *   Session (`agents.create` resolved: setup done, its loop started), before `create` resolves. Work that may
 *   drive the Agent belongs here, never in setup: the wake recipients bind its lane here (wake-queue/recipients.js).
 *   It must not throw: the Session already exists, and `create` would reject without returning its handle.
 * @returns {Readonly<{create(request: {cwd: string, taskId: string}): Promise<{sessionId: string, handle: object}>}>}
 *   `create` makes one new Session per call and may be called concurrently. It resolves to the
 *   new id and DSH's AgentHandle (`handle.agent.id === sessionId`; `handle.dispose()` tears it
 *   down and releases its role setup). It rejects with a TypeError for a missing or relative `cwd`
 *   or a blank `taskId` (before any Session exists), with TaskSessionError
 *   (`task-session-unavailable`) when DSH's agents or preset registry is absent, and otherwise with
 *   DSH's own creation error. It never touches the manager's record or session id.
 */
function taskSessionFactory(ctx, options) {
  if (!ctx || typeof ctx.get !== 'function') throw usage(TASK_SESSION.message.context)
  const { model, setup, published } = options ?? {}
  if (typeof model !== 'function') throw usage(TASK_SESSION.message.model)
  if (typeof setup !== 'function') throw usage(TASK_SESSION.message.setup)
  if (published !== undefined && typeof published !== 'function') throw usage(TASK_SESSION.message.published)

  /**
   * Fails closed without the preset registry: a task composed without its preset would run on
   * whatever the deployment inherits, without the task tool root's denials (F04a).
   */
  function requireServices() {
    const agents = ctx.get(TASK_SESSION.services.agents)
    const presets = ctx.get(TASK_SESSION.services.agentPresets)
    if (agents === undefined || presets === undefined) {
      throw new TaskSessionError(TASK_SESSION.error.unavailable, TASK_SESSION.message.unavailable)
    }
    return { agents, presets }
  }

  /**
   * DSH's default model, followed live as DSH's controller does for an ordinary session
   * (`agentOptions`): `agents.create` itself applies no default. These accessors are read until the
   * Session records its first request or a selection. Core's task setup selects main's effective model
   * before the first input and follows later changes (S07, task-model.js), so these accessors only
   * cover a composition without that setup.
   */
  function followDefault() {
    const current = () => ctx.get(TASK_SESSION.services.defaultModel)?.currentSelection()
    return {
      get provider() { return current()?.provider },
      get model() { return current()?.model },
      get reasoningEffort() { return current()?.reasoningEffort },
    }
  }

  /**
   * Make the directory and return the spelling the header records, as DSH's controller does for an
   * ordinary session (`createAgent`/`canonical`): DSH groups Sessions by the canonical path, so a
   * symlinked or `..` spelling must not reach the header (dsh-session SessionHeader.cwd).
   */
  async function ensureDirectory(cwd) {
    await mkdir(cwd, { recursive: true })
    const fs = ctx.get(TASK_SESSION.services.fs)
    return fs === undefined ? cwd : fs.processPath(await fs.resolve(cwd))
  }

  async function create(request) {
    const cwd = request?.cwd
    const taskId = request?.taskId
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw usage(TASK_SESSION.message.cwd)
    if (!isTaskId(taskId)) throw usage(TASK_SESSION.message.taskId)
    const { agents, presets } = requireServices()
    // Read once, before any await, so the task starts on the model main runs at the request.
    const selection = model()
    // Resolved before the directory is made, as DSH's controller does: a missing preset leaves nothing.
    const presetId = (await presets.resolve(TASK_SESSION.preset)).id
    const recordedCwd = await ensureDirectory(cwd)
    const reserved = request?.sessionId
    if (reserved !== undefined && (typeof reserved !== 'string' || !reserved.startsWith(TASK_SESSION.sessionPrefix))) {
      throw usage(TASK_SESSION.message.sessionId)
    }
    const sessionId = reserved ?? TASK_SESSION.sessionPrefix + randomUUID()
    // Only the metadata this Session needs: no parentSession, seed or fork marker, so it starts
    // blank with no lineage to main or another task (§41.1).
    const handle = await agents.create({
      sessionId,
      meta: { cwd: recordedCwd, agentPreset: presetId },
      agentOptions: selection == null ? followDefault() : { ...selection },
      setup: async (agentCtx, agent) => {
        installModelSelection(agentCtx)
        // Logged once at creation, as the manager's own mode is: DSH folds the 'sandbox/mode' event from the log
        // on every resume, so a restarted task keeps it and nothing appends it again. It must precede
        // 'agent/created', where DSH's permission presets pin the deployment's read-only default into a Session
        // that has no mode yet.
        setSandboxMode(agent.session, TASK_SESSION.sandbox)
        await presets.mount(agentCtx, presetId)
        await setup(agentCtx, agent, { taskId })
      },
    })
    published?.(handle.agent)
    return { sessionId: handle.agent.id, handle }
  }

  /**
   * Resume the one persisted task Session `request.sessionId` with the same role composition as `create`,
   * without appending creation-only policy events (DSH folds the sandbox mode from the log on resume).
   * The caller has already checked the stored record and binding; this only composes and publishes the Agent.
   * @param {{sessionId: string, taskId: string, cwd?: string}} request
   * @returns {Promise<{sessionId: string, handle: object}>}
   */
  async function resume(request) {
    const sessionId = request?.sessionId
    const taskId = request?.taskId
    if (typeof sessionId !== 'string' || !sessionId.startsWith(TASK_SESSION.sessionPrefix)) throw usage(TASK_SESSION.message.sessionId)
    if (!isTaskId(taskId)) throw usage(TASK_SESSION.message.taskId)
    const { agents, presets } = requireServices()
    const selection = model()
    const presetId = (await presets.resolve(TASK_SESSION.preset)).id
    const handle = await agents.resume({
      resumeSessionId: sessionId,
      agentOptions: selection == null ? followDefault() : { ...selection },
      setup: async (agentCtx, agent) => {
        installModelSelection(agentCtx)
        await presets.mount(agentCtx, presetId)
        await setup(agentCtx, agent, { taskId })
      },
    })
    published?.(handle.agent)
    return { sessionId: handle.agent.id, handle }
  }

  return { create, resume }
}

/**
 * S01's public factory: exactly `{create}` (a frozen single-member capability). S04a's resume lives on its own
 * capability so existing callers and contracts keep their shape; the task board's handoff takes both.
 */
export function createTaskSessions(ctx, options) {
  const { create } = taskSessionFactory(ctx, options)
  return Object.freeze({ create })
}

/** S04a: resume an existing reserved task Session under the same role composition as `create`. */
export function createTaskSessionResumer(ctx, options) {
  const { resume } = taskSessionFactory(ctx, options)
  return Object.freeze({ resume })
}
