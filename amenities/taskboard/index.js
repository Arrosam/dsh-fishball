/**
 * fishball-taskboard's row (docs/plugins/fishball-taskboard.md). The store and the owner's routes
 * exist with the row (503 without core); the tools, prompt, page topic, session observer, returns and
 * scheduler only while a compatible `fishballInstance` is bound. Its browser half is client.js.
 */
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import { decodeWakeSource, WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { followInstance, reportCoreMissing, sameInstance } from 'fishball-shared/instance-follower'
import { END_REASON } from './src/constants/closes.js'
import { HOST, NAMESPACE } from './src/constants/host.js'
import { LOG } from './src/constants/presentation.js'
import { BOARD_QUEUE, SCHEDULE } from './src/constants/scheduling.js'
import { CODE } from './src/constants/transitions.js'
import { openStore, resetRetiredBoards } from './src/store.js'
import { nonblank, refusal } from './src/input.js'
import { importBoardFacts, migrateBoard } from './src/migration.js'
import { boardLimits } from './src/limits.js'
import { taskSessionsEnabled } from './src/config.js'
import { createModelPort } from './src/model.js'
import { createSessions } from './src/sessions.js'
import { createSuggestions } from './src/suggestions.js'
import { createScheduler } from './src/scheduler.js'
import { createService } from './src/service.js'
import { newId, taskResumed, unpaused } from './src/board-context.js'
import { registerPanels } from './src/panels.js'
import { profileLanguage } from './src/language.js'
import { createTools } from './src/tools.js'
import { taskEntries } from './src/task-entries.js'
import { projectEntries, projectScopeOf } from './src/project-entries.js'
import { registerProjectPrompt } from './src/project-prompt.js'
import { ownerWordsOf } from './src/owner-words.js'
import { createReturns, returnRegistration } from './src/updater.js'
import { registerRoutes } from './src/routes.js'
import { registerWatchRoutes } from './src/watch-routes.js'
import { migrateWatchBoard, attachWatchCoordinator } from './src/watch/coordinator-hook.js'
import { retireScriptWatches } from './src/watch/retirement.js'
import { provideWatchHost } from './src/watch/host-port.js'
import { registerPrompt } from './src/prompt.js'
import { activeBindings, closeBindings } from './src/tasks.js'
import { claimOf, mainIconOf } from './src/projects.js'

/**
 * Close the active bindings `match` selects, as `reason`; a failed write leaves them for the next
 * inventory. A Project deletion's claimed bindings are left to that deletion's own close.
 */
const closeUnclaimed = (store, match, reason, at) => store.change((doc) => {
  const next = closeBindings(doc, (item) => !claimOf(doc)?.tasks.has(item.taskId) && match(item), reason, at)
  return next === doc ? {} : { doc: next }
}).catch(() => {})

/** Only the owner's admitted prompt or an admitted card answer lifts Stop, never a direct channel. */
function resumesBoard(message) {
  const items = decodeWakeSource(message)
  if (message?.source?.kind === HOST.humanSource) return items.some((item) => item.origin === WAKE_ORIGIN.owner)
  if (!Array.isArray(message?.content) || items.length !== message.source?.items?.length) return false
  return items.some(({ origin, blocks }) => origin === WAKE_ORIGIN.cardAnswer && blocks
    && blocks[0] < blocks[1] && blocks[1] <= message.content.length)
}

/** Calls `resume()` for each message admitted in `agent`'s own Session that lifts an owner's Stop (resumesBoard). */
const onResume = (agentCtx, agent, resume) => agentCtx.on(HOST.sessionEvent, (session, event) => {
  if (event.type === HOST.userMessage && session === agent.session && resumesBoard(event.data)) resume()
})

export const name = NAMESPACE
/** Additive page-frame fields for the Project conversation/UI (same vocabulary as core's asks frame viewer scope). */
const FRAME_FIELDS = Object.freeze({ projects: 'projects', projectSessions: 'projectSessions' })
export { Config } from './src/config.js'
// `fishballInstance` and `llm` are looked up, never injected, so the row loads without core (R-FB-06).
export const inject = ['storage', 'storageDomain', 'connection']

export async function apply(ctx, config) {
  const now = Date.now
  const logger = ctx.logger(NAMESPACE)
  // The owner's caps, read at each check: a settings change applies at the next write (src/config.js).
  const limits = () => boardLimits(config)
  // The service reads taskSessions live at each add/recovery; prompt and tool copy is built at agent setup,
  // so a runtime toggle reaches the service immediately and the copy on the next setup/remount.
  const taskSessions = () => taskSessionsEnabled(config)
  const store = await openStore(ctx, { defineDomain, limits })
  ctx.effect(() => () => store.close())
  let ready = false
  try {
    await resetRetiredBoards(ctx, store, now)
    // Then the board-preserving v3.2 → v4 migration (backup first); a failure leaves the board unavailable.
    await migrateBoard(ctx, store, now, newId)
    // Watch contract hook (slice A owns src/watch/coordinator-hook.js): v1 → v2 Watch migration, no-op until implemented.
    await migrateWatchBoard({ ctx, store, now, newId, logger })
    ready = true
  } catch (error) { logger.warn(LOG.resetFailed, error?.code ?? error?.message ?? error?.name) }
  const model = createModelPort(ctx)
  let models = { at: Number.NEGATIVE_INFINITY, list: Promise.resolve([]) }
  const modelList = () => {
    // The pickable list prepares one call per model: reuse it briefly.
    if (now() - models.at > HOST.modelsCacheMs) models = { at: now(), list: model.models().catch(() => []) }
    return models.list
  }
  let bound
  const changed = new Set()
  const onBoard = (fn) => { changed.add(fn); return () => changed.delete(fn) }
  const notifyChanged = () => { for (const fn of changed) { try { fn() } catch { /* a listener never fails another */ } } }
  ctx.effect(() => store.onChange(notifyChanged))
  ctx.effect(() => registerRoutes(ctx, { service: () => bound, models: modelList, onBoard }))
  ctx.effect(() => registerWatchRoutes(ctx, { service: () => bound, models: modelList, onBoard }))
  // Host watch service port hook (slice B owns src/watch/host-port.js): safe no-op until implemented.
  ctx.effect(() => provideWatchHost(ctx, { service: () => bound, store, now, logger }))
  // The owner's DSH language preference, which words the review cards (src/language.js).
  const language = profileLanguage(ctx)

  if (!ready) return
  const binding = followInstance(ctx, HOST, (instance) => {
    let disposed = false
    const current = () => (!disposed && sameInstance(ctx.get(HOST.service), instance) ? instance : undefined)
    const disposers = []
    const dispose = () => {
      disposed = true
      for (const release of disposers.splice(0).reverse()) { try { release() } catch { /* each disposer runs */ } }
    }
    // followInstance detaches synchronously, even while the journal or import is outstanding.
    void attach(instance, current, disposers).catch((error) => {
      if (!current()) return
      dispose()
      logger.warn(LOG.resetFailed, error?.code ?? error?.message ?? error?.name)
    })
    return dispose
  })
  reportCoreMissing(ctx, HOST, binding, () => logger.warn(LOG.coreMissing))

  async function attach(instance, current, disposers) {
    const { manager } = instance
    if (typeof manager?.enqueueWake !== 'function' || typeof manager.onTurnEnd !== 'function') throw refusal(CODE.unavailable)
    /** The setup of main's present Agent; a setup of an earlier one no longer speaks for main. */
    let mainScope
    const managerScope = () => current() && mainScope && manager.sessionId?.() === mainScope.agent.session.id ? mainScope : undefined
    const sessionsChanged = () => {
      if (!current()) return
      notifyChanged()
      void scheduler.evaluate()
    }
    const sessions = createSessions({
      instance: current, logger, onIdle: (...session) => current() && returns.awaitReturn(...session),
      onChange: sessionsChanged,
      onGone: (targetId, endpointEpoch, listed) => {
        if (!current()) return
        void closeUnclaimed(store, (item) => item.targetId === targetId && item.endpointEpoch === endpointEpoch && !listed.has(item.sessionId), END_REASON.released, now())
      },
    })
    const stateOf = (item) => sessions.stateOf(item.targetId, item.endpointEpoch, item.sessionId)
    // The registration barrier (audit M3): the return interceptor is registered here, synchronously on
    // attach, before the first await. Attach runs when core publishes its instance, and core runs its
    // connector recovery (events.recover) only at app ready, so a persisted task-session return is
    // re-offered to this plugin instead of being redirected to Fishball as an unavailable plugin's.
    // Its handler waits until the board's wake migration below is done and the returns exist; a
    // binding that ends first rejects that wait, so the held event falls back to Fishball once.
    const returnsReady = Promise.withResolvers()
    returnsReady.promise.catch(() => {})
    disposers.push(instance.events.intercept(returnRegistration(store), async (event, ctl) => (await returnsReady.promise).intercept(event, ctl)))
    disposers.push(() => returnsReady.reject(refusal(CODE.unavailable)))
    // No writers, publication or recovery before the old notices have durable queue identities.
    // Core authenticates this call as the board producer; the traced instance carries our context.
    const ports = await instance[BOARD_QUEUE.member]?.open?.()
    if (!current()) return
    if (!ports) throw refusal(CODE.unavailable)
    await importBoardFacts(store, { ...ports, stateOf })
    if (!current()) return
    // Before anything can be scheduled: a stored script watch is never run again. A failure leaves the board unbound.
    await retireScriptWatches({ ctx, store, now, logger })
    if (!current()) return

    const sourceChanged = (view) => instance[BOARD_QUEUE.member].setSource(view)
    const boardQueue = instance[BOARD_QUEUE.member]
    // Called on the traced member, so core authenticates this plugin as the board producer (split task L02).
    const enqueueForTask = (taskId, event) => boardQueue.enqueueForTask(taskId, event)
    // PS1: Project-lane manager facts and move withdrawal through core's board-only queue capability; an older
    // core without them still binds main/task behavior (the scheduler treats absent callbacks as unavailable).
    const enqueueForProject = typeof boardQueue.enqueueForProject === 'function'
      ? (projectId, events, taskId) => boardQueue.enqueueForProject(projectId, events, taskId) : undefined
    const withdrawProjectTask = typeof boardQueue.withdrawProjectTask === 'function'
      ? (projectId, taskId) => boardQueue.withdrawProjectTask(projectId, taskId) : undefined
    const scheduler = createScheduler({
      store, stateOf, manager, enqueueForTask, enqueueForProject, withdrawProjectTask, changed: sourceChanged, now, newId, logger,
      taskRecovery: typeof ports.taskRecoverable === 'function' ? (taskId) => ports.taskRecoverable(taskId) : undefined,
      // The wake-loop guard's owner question card is worded in the owner's language (FIX-WAKELOOP, src/stall.js).
      language,
    })
    disposers.push(() => sourceChanged(undefined), () => scheduler.dispose())
    disposers.push(manager.onTurnEnd((fact) => { if (current()) void scheduler.evaluate(fact) }))
    // Split task B05: each task Session's own turn ends (core's board-only member), for that task's follow-ups and Stop.
    // A core without the member gives neither: its tasks are told once per edge (B04) and never re-nudged.
    // Only a fact naming its task is a task's (board-context.js tells main's by the absent taskId).
    if (typeof boardQueue.onTaskTurnEnd === 'function') {
      disposers.push(boardQueue.onTaskTurnEnd((fact) => {
        if (current() && typeof fact?.taskId === 'string') void scheduler.evaluate(fact)
      }))
    }
    // PS1: each Project session's own turn ends tagged with its projectId, for that Project lane's follow-ups.
    if (typeof boardQueue.onProjectTurnEnd === 'function') {
      disposers.push(boardQueue.onProjectTurnEnd((fact) => {
        if (current() && typeof fact?.projectId === 'string') void scheduler.evaluate(fact)
      }))
    }
    /** One Stop latch lifted by `change` (a board write); a lifted latch lets the board re-derive at once. */
    const lift = (change) => void store.change(change).then(({ before, after }) => {
      if (before !== after) void scheduler.evaluate()
    }).catch((error) => logger.warn(SCHEDULE.factFailed, error?.code ?? error?.name))
    disposers.push(...registerPanels({ instance, current, store, onBoard, stateOf, now, logger, owner: () => bound, language }))
    // Next steps for an emptied board (src/suggestions.js), on the model main runs on now: its live Agent's own choice,
    // else the DSH default core opens main on. Read only; main's Session, log and prompt are never touched.
    const mainModel = () => {
      const { provider, model: id } = managerScope()?.agent.model?.current?.() ?? ctx.get(HOST.defaultModel)?.currentSelection?.() ?? {}
      return nonblank(provider) && nonblank(id) ? { provider, model: id } : undefined
    }
    const suggestions = createSuggestions({
      store, model, mainModel, managerSessionId: () => current()?.manager.sessionId?.(), language, logger,
      changed: notifyChanged, on: (event, fn) => ctx.on(event, fn),
    })
    disposers.push(suggestions.dispose)
    // C04: a task's own block on its question card asks core's task cards whether that question is still open.
    const service = createService({ store, sessions, stateOf, scheduler, instance: current, model, now, limits, cards: () => current()?.taskCards, taskSessions, notify: notifyChanged, logger, suggestions })
    // First on the close queue, before any route or tool can start a close over its journal.
    void service.recoverClose().catch(() => {})
    bound = service
    disposers.push(() => { if (bound === service) bound = undefined })
    // Main's identity icon (docs/project-icon.md): Default Project's self-drawn icon goes to core, which shows it in
    // Fishball's brand and offers it to connected DSHs. Sent at attach (the board persists it, so a restart sends it
    // again) and on every change of it; an older core without the member is skipped. Leaving the board clears it
    // (unversioned null: core and the connectors forget main's icon until the board attaches and sends it again).
    if (typeof instance.mainIcon?.set === 'function') {
      let sent
      const send = (value) => {
        const key = JSON.stringify(value)
        if (key === sent) return
        sent = key
        try { instance.mainIcon.set(value) } catch (error) {
          sent = undefined
          logger.warn(LOG.mainIconFailed, error?.code ?? error?.name)
        }
      }
      const publishMainIcon = () => { if (current()) send(mainIconOf(store.read())) }
      publishMainIcon()
      disposers.push(onBoard(publishMainIcon), () => { if (sent !== undefined) send(null) })
    }
    // Watch coordinator hook (slice A owns src/watch/coordinator-hook.js): safe no-op until implemented.
    const watch = attachWatchCoordinator({
      ctx, store, service, current, instance, scheduler, manager, now, newId, logger, notifyChanged,
      enqueueForTask, enqueueForProject, withdrawProjectTask,
    })
    if (watch) disposers.push(() => watch.dispose?.())
    // Required task start (core contracts index.d.ts `taskPort`): core refuses every guarded start
    // until the board's port is held, so it is registered once per binding, as soon as the service is
    // bound, and withdrawn on unbind. A core without the member still binds: it has no guard to serve.
    if (typeof instance.taskPort?.register === 'function') disposers.push(instance.taskPort.register(service.taskPort))
    // S04a: retry card handoffs a restart interrupted (board already committed, bound or briefed partially), in
    // item order per request; core decides every step from actual Session store and history evidence.
    // Finishes interrupted task-session starts only; a recorded failure is told to its manager, never retried here.
    void service.recoverHandoffs()
      .catch((error) => logger.warn(LOG.handoffRecoveryFailed, error?.code ?? error?.name ?? error))
      .then(() => { if (current()) return scheduler.evaluate() })
    // PS1: finish every Project handoff an interruption left open, from its committed record under the same reserved
    // id (reentrant ensure; concurrent coalescing makes the later deletion sweep's recovery call a no-op). A start
    // recorded as failed is never retried here (owner, 2026-12-22; project-service.js recoverProjects).
    void service.recoverProjects()
      .catch((error) => logger.warn(LOG.handoffRecoveryFailed, error?.code ?? error?.name ?? error))
      .then(() => { if (current()) return scheduler.evaluate() })

    /**
     * Re-read every connected target (so unassigned sessions are listed too). A binding closes as retired
     * only on proof (its target is connected on another epoch); a missing target or a failed list proves
     * nothing: its bindings stay, unknown.
     */
    async function refresh() {
      if (!current()) return
      const targets = sessions.targets()
      const retired = (item) => targets.some((each) => each.targetId === item.targetId && each.endpointEpoch !== item.endpointEpoch && each.state === HOST.targetConnected)
      await closeUnclaimed(store, retired, END_REASON.retired, now())
      if (current()) await sessions.refreshAll(sessions.targets().filter((target) => target.state === HOST.targetConnected))
    }
    // Polled only while something is attached: unattached sessions need no timer of their own.
    const poll = setInterval(() => { if (activeBindings(store.read()).length > 0) void refresh() }, SCHEDULE.pollMs)
    poll.unref?.()
    disposers.push(() => clearInterval(poll))
    // At startup and on target changes: refresh, then finish a Project deletion a restart interrupted.
    const refreshAndSweep = () => { void refresh().then(() => current() && service.recoverDeletion()).catch(() => {}) }
    // A disconnected target reads unknown and is no longer polled: recheck without waiting for inventory.
    const targetsChanged = () => { sessionsChanged(); refreshAndSweep() }
    disposers.push(instance.ui?.targets?.onChange?.(targetsChanged) ?? (() => {}))

    // Returns: attached sessions' turn-finished belong to the board (no competing core wake).
    const returns = createReturns({ store, sessions, scheduler, model, judgeStep: service.judged, instance: current, now, logger })
    returnsReady.resolve(returns)
    disposers.push(instance.events.observeTurnFinished((event) => returns.observe(event)))

    // Every frame names main's session, and the tab recognises main by it. Core names it once main is attached, after
    // the setup below has run, so a page opened first (any restart) holds a frame without it and refuses main until
    // this sends the next one. An older core without the member gives only the setup's own notice.
    if (typeof manager.onSessionChange === 'function') disposers.push(manager.onSessionChange(() => { if (current()) notifyChanged() }))

    // Board authority by role (split task B01, PS1): the role is the identity core initialised the Session with, never a
    // tool argument. Main gets the coordinator surface plus Default-pinned own-Project entries; a callback for any other
    // identity mounts nothing (Project has its own setup below; task has the guarded setup below that).
    disposers.push(manager.registerSetup(NAMESPACE, (agentCtx, agent, identity) => {
      // Fail closed: mounting is refused rather than guessed, and logged so an outdated core is visible.
      if (identity?.role !== HOST.role.main) return void logger.warn(LOG.roleSetupMissing)
      // Frames carry the manager session id (above); the board itself is instance-scoped.
      notifyChanged()
      const scope = { agent }
      mainScope = scope
      const isManager = (exec) => exec?.agent === agent && managerScope() === scope
      const ownerWords = (exec) => ownerWordsOf(manager, exec)
      // Main's coordinator tools (read index, Project create/start, project message, memos) plus its own-Project
      // entries pinned to Default Project p_default (the same guarded operations a Project session gets for its own
      // Project). No Project list/rename/delete tool: those are removed or owner routes.
      const splitTaskSessions = taskSessions()
      const caller = Object.freeze({ scope: projectScopeOf(identity), sessionId: agent.session?.id })
      for (const tool of createTools({ service, isManager, notManager: { ok: false, code: CODE.notManager }, ownerWords, caller })) agentCtx.tools.register(tool)
      for (const tool of projectEntries({ service, agent, identity, ownerWords, taskSessions: splitTaskSessions })) agentCtx.tools.register(tool)
      registerPrompt(agentCtx, agent, store, splitTaskSessions)
      onResume(agentCtx, agent, () => { if (managerScope() === scope) lift(unpaused) })
      watch?.onManagerSetup?.(agentCtx, { agent, identity })
      agentCtx.effect(() => () => {
        if (mainScope === scope) mainScope = undefined
        notifyChanged()
      })
    }))
    // A task Session gets only its own operations (task-entries.js), each registered through core's guarded
    // registration (S02), which requires and checks the caller's bound taskId. Without the guard no task entry is
    // registered, since a task entry is never registered unguarded; the board still binds for main.
    // Dynamic context is split by role too (split task B02): registerPrompt stays in main's setup only, because its
    // live board (every card's watch, dependencies and owner answers) and post-compaction memo reminder are
    // board-wide. A task gets no board context, so neither a request nor its first one after a compaction carries
    // another card; what it knows of the board is taskboard_read_own's answer about its own card.
    const { taskTools } = instance
    const guarded = typeof taskTools?.register === 'function'
    if (typeof manager.registerTaskSetup === 'function') {
      disposers.push(manager.registerTaskSetup(NAMESPACE, (agentCtx, agent, identity) => {
        if (identity?.role !== HOST.role.task) return
        if (guarded) for (const definition of taskEntries({ service, agent, identity })) taskTools.register(agentCtx.tools, definition)
        watch?.onTaskSetup?.(agentCtx, { agent, identity })
        // B05: the owner's own message or card answer admitted in this task's Session lifts that task's Stop latch only
        // (main's rule, per Session): nothing in main's Session or another task's lifts it, nor does this lift main's.
        onResume(agentCtx, agent, () => { if (current()) lift((doc) => taskResumed(doc, identity.taskId, identity.sessionId)) })
      }))
    }
    // PS1: a Project session gets its own-Project manager entries (the trusted identity.projectId pins every write)
    // and its filtered Project prompt/live context (no memos, no other Projects). Fail closed without a valid
    // Project identity: mounting is skipped and logged rather than guessed. Cards, message_user, persona and model
    // following are core's own Project role contributions.
    if (typeof manager.registerProjectSetup === 'function') {
      disposers.push(manager.registerProjectSetup(NAMESPACE, (agentCtx, agent, identity) => {
        const scope = projectScopeOf(identity)
        if (scope?.role !== HOST.role.project) return void logger.warn(LOG.roleSetupMissing)
        notifyChanged()
        const ownerWords = (exec) => ownerWordsOf(manager, exec)
        const splitTaskSessions = taskSessions()
        for (const tool of projectEntries({ service, agent, identity, ownerWords, taskSessions: splitTaskSessions })) agentCtx.tools.register(tool)
        registerProjectPrompt(agentCtx, service, scope, splitTaskSessions)
        watch?.onProjectSetup?.(agentCtx, { agent, identity })
        agentCtx.effect(() => () => notifyChanged())
      }))
    }

    // The board on core's one page stream; the page tells the owner's zone in its query.
    const topic = instance[HOST.pageMember]?.register?.(HOST.pageTopic, {
      frame: (url) => {
        const zone = url ? new URL(url, HOST.urlBase).searchParams.get(HOST.zoneParam) : null
        if (zone) service.setZone(zone)
        const board = service.view()
        const projectSessions = Object.fromEntries(board.projects
          .filter((project) => nonblank(project.projectSessionId))
          .map((project) => [project.projectSessionId, project.id]))
        return {
          managerSessionId: instance.manager.sessionId?.() ?? null, board,
          [FRAME_FIELDS.projects]: board.projects, [FRAME_FIELDS.projectSessions]: projectSessions,
        }
      },
      onChange: onBoard,
    })
    if (topic) disposers.push(topic)
    // Bootstrap never reconstructs turn ends. A slow target must not stall unrelated deadlines.
    void scheduler.evaluate()
    refreshAndSweep()
  }
}
