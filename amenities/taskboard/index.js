/**
 * fishball-taskboard's row (docs/plugins/fishball-taskboard.md). The store and the owner's routes
 * exist with the row (503 without core); the tools, prompt, page topic, session observer, returns and
 * scheduler only while a compatible `fishballInstance` is bound. Its browser half is client.js.
 */
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import { createIdleWake } from 'fishball-shared/idle-wake'
import { followInstance, reportCoreMissing } from 'fishball-shared/instance-follower'
import { END_REASON } from './src/constants/closes.js'
import { HOST, NAMESPACE } from './src/constants/host.js'
import { LOG, TEXT } from './src/constants/presentation.js'
import { PAUSE_REASON, SCHEDULE } from './src/constants/scheduling.js'
import { CODE } from './src/constants/transitions.js'
import { openStore, resetRetiredBoards } from './src/store.js'
import { migrateBoard } from './src/migration.js'
import { boardLimits } from './src/limits.js'
import { createModelPort } from './src/model.js'
import { createSessions } from './src/sessions.js'
import { createScheduler } from './src/scheduler.js'
import { createService } from './src/service.js'
import { newId, unpaused } from './src/board-context.js'
import { registerPanels } from './src/panels.js'
import { createTools } from './src/tools.js'
import { createWatchAuthor, createWatchRunner } from './src/watch-runner.js'
import { createReturns } from './src/updater.js'
import { registerRoutes } from './src/routes.js'
import { registerPrompt } from './src/prompt.js'
import { activeBindings, closeBindings } from './src/tasks.js'
import { claimOf } from './src/projects.js'

const INITIAL_CYCLE = 'initial'
/**
 * Close the active bindings `match` selects, as `reason`; a failed write leaves them for the next
 * inventory. A Project deletion's claimed bindings are left to that deletion's own close.
 */
const closeUnclaimed = (store, match, reason, at) => store.change((doc) => {
  const next = closeBindings(doc, (item) => !claimOf(doc)?.tasks.has(item.taskId) && match(item), reason, at)
  return next === doc ? {} : { doc: next }
}).catch(() => {})
const canRepeatAfter = (event) => event?.data?.reason?.kind === undefined || event.data.reason.kind === HOST.outcomeCompleted
/** A turn the host cut (restart, crash) settles the manager at setup like a completed one, keyed by its seq so a reload finds it spent. */
const cutByHost = (event) => event?.data?.reason?.kind === HOST.interrupted
  || (event?.data?.reason?.kind === HOST.aborted && event.data.reason.reason?.kind === HOST.hostCancel)

export const name = NAMESPACE
export { Config } from './src/config.js'
// `fishballInstance` and `llm` are looked up, never injected, so the row loads without core (R-FB-06).
export const inject = ['storage', 'storageDomain', 'connection']

export async function apply(ctx, config) {
  const now = Date.now
  const logger = ctx.logger(NAMESPACE)
  // The owner's caps, read at each check: a settings change applies at the next write (src/config.js).
  const limits = () => boardLimits(config)
  const store = await openStore(ctx, { defineDomain, limits })
  ctx.effect(() => () => store.close())
  let ready = false
  try {
    await resetRetiredBoards(ctx, store, now)
    // Then the board-preserving v3.2 → v4 migration (backup first); a failure leaves the board unavailable.
    await migrateBoard(ctx, store, now, newId)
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

  // Never mount writers, reconciliation or schedulers before the earlier boards are retired.
  if (!ready) return
  const binding = followInstance(ctx, HOST, (instance) => {
    const current = () => (ctx.get(HOST.service) === instance ? instance : undefined)
    const disposers = []
    let disposed = false
    let live
    let pollContext
    /** Raised by every manager turn start: a setup's refresh begun before it is void. */
    let turnGeneration = 0
    /**
     * Each completed turn's stop reaches the scheduler only through fishball-shared's idle wake, the one
     * timer every persistent wake uses (the owner, 2026-12-09; docs/design/wake-unified): once Fishball
     * has been idle for SCHEDULE.wakeGapMs since its latest turn ended, never counted from the last wake.
     */
    const idleWake = createIdleWake({ gapMs: SCHEDULE.wakeGapMs, now, isIdle: () => live?.status === HOST.idle, onDue: (due) => void stopped(due).catch((error) => logger.warn(LOG.notifyFailed, error?.code ?? error?.message)) })
    disposers.push(() => { disposed = true; idleWake.dispose() })
    const deliverable = (doc) => doc.paused === null && live?.status === HOST.idle
    const sessions = createSessions({
      instance: current, logger, onIdle: (...session) => returns.awaitReturn(...session),
      onChange: () => { notifyChanged(); void scheduler.evaluate() },
      onGone: (targetId, endpointEpoch, listed) => void closeUnclaimed(store, (item) => item.targetId === targetId && item.endpointEpoch === endpointEpoch && !listed.has(item.sessionId), END_REASON.released, now()),
    })
    const stateOf = (item) => sessions.stateOf(item.targetId, item.endpointEpoch, item.sessionId)
    disposers.push(...registerPanels({ instance, current, store, onBoard, stateOf, now, logger }))
    const scheduler = createScheduler({
      store, stateOf, deliverable, now, newId, logger, settled: () => idleWake.quiet(),
      notify: async (input) => {
        const receipt = await instance.manager.notify(input)
        // A wake core accepted starts a Fishball turn: until it ends Fishball is not idle, so an earlier stop is
        // superseded (that turn's end brings its own), as a turn start does; also before its turn/start arrives.
        if (input.wake) { idleWake.turnStarted(); idleWake.cancel() }
        return receipt
      },
      runPoll: createWatchRunner({ newId, context: () => !disposed && current() && live?.status === HOST.idle && pollContext
        && instance.manager.sessionId?.() === pollContext.agent.session.id ? pollContext : undefined }),
    })
    disposers.push(() => scheduler.dispose())
    const service = createService({ store, sessions, stateOf, scheduler, instance: current, model, now, limits })
    // First on the close queue, before any route or tool can start a close over its journal.
    void service.recoverClose().catch(() => {})
    bound = service
    disposers.push(() => { if (bound === service) bound = undefined })

    /**
     * Re-read every connected target (so unassigned sessions are listed too). A binding closes as retired
     * only on proof (its target is connected on another epoch); a missing target or a failed list proves
     * nothing: its bindings stay, unknown.
     */
    async function refresh() {
      if (disposed) return
      const targets = sessions.targets()
      const retired = (item) => targets.some((each) => each.targetId === item.targetId && each.endpointEpoch !== item.endpointEpoch && each.state === HOST.targetConnected)
      await closeUnclaimed(store, retired, END_REASON.retired, now())
      await sessions.refreshAll(sessions.targets().filter((target) => target.state === HOST.targetConnected))
    }
    // Polled only while something is attached: unattached sessions need no timer of their own.
    const poll = setInterval(() => { if (activeBindings(store.read()).length > 0) void refresh() }, SCHEDULE.pollMs)
    poll.unref?.()
    disposers.push(() => clearInterval(poll))
    // At startup and on target changes: refresh, then finish a Project deletion a restart interrupted.
    const refreshAndSweep = () => { void refresh().then(service.recoverDeletion).catch(() => {}).then(() => scheduler.evaluate()) }
    // A target's connection is part of each of its sessions' observed state (sessions.js: not connected reads
    // unknown), and a target that went away is not read again: republish the board and review rows now. They
    // used to ride on the scheduler's rewrite of an unchanged board, which no longer happens (review 2026-12-08 F3).
    const targetsChanged = () => { notifyChanged(); refreshAndSweep() }
    disposers.push(instance.ui?.targets?.onChange?.(targetsChanged) ?? (() => {}))

    // Returns: attached sessions' turn-finished belong to the board (no competing core wake).
    const returns = createReturns({ store, sessions, scheduler, model, judgeStep: service.judged, instance: current, now, logger })
    disposers.push(instance.events.intercept(returns.registration, (event, ctl) => returns.intercept(event, ctl)))
    disposers.push(instance.events.observeTurnFinished((event) => returns.observe(event)))

    /**
     * Fishball is truly idle after a turn: evaluate its stop (`payload`; undefined after a failed turn, which is
     * no stop but may still hand off a wake reserved before it). Not idle any more after the refresh: ask again,
     * unless a turn start withdrew it.
     */
    async function stopped({ payload: stopKey, still, again }) {
      if (disposed) return
      await refresh()
      if (!still()) return again()
      await scheduler.evaluate(stopKey)
    }
    disposers.push(instance.manager.registerSetup(NAMESPACE, (agentCtx, agent) => {
      live = agent
      // Frames carry the manager's session id; nothing on the board changes with it (no scheduler rewrite since F3).
      notifyChanged()
      const pollLifetime = new AbortController()
      const pollScope = { ctx: agentCtx, agent, signal: pollLifetime.signal }
      pollContext = pollScope
      const isManager = (exec) => !disposed && current() && exec?.agent === agent && instance.manager.sessionId?.() === agent.session.id
      const writeWatchHook = createWatchAuthor({ ctx: agentCtx, board: service, isManager })
      for (const tool of createTools({ service, isManager, notManager: { ok: false, code: CODE.notManager }, writeWatchHook })) agentCtx.tools.register(tool)
      registerPrompt(agentCtx, agent, store)
      agentCtx.on(HOST.sessionEvent, (session, event) => {
        if (session !== agent.session) return
        if (event.type === HOST.userMessage && event.data?.source?.kind === HOST.humanSource) {
          // The owner's own next message lifts the Stop latch.
          void store.change(unpaused).catch(() => {})
          return
        }
        // A new turn supersedes any stop held so far: only this turn's own end may wake Fishball next,
        // so a failed turn is still no stop.
        if (event.type === HOST.turnStart) {
          turnGeneration += 1
          idleWake.turnStarted()
          idleWake.cancel()
          void scheduler.evaluate(null)
          return
        }
        if (event.type !== HOST.turnEnd) return
        // Every turn end measures the gap again, a failed or stopped one too.
        idleWake.turnEnded(event.time)
        const reason = event.data?.reason
        if (reason?.kind === HOST.aborted && reason.reason?.kind === HOST.humanCancel) {
          // The owner's Stop pauses automatic delivery until they speak or resume, and is no stop that continues work.
          void store.change((doc) => ({ doc: { ...doc, heldStop: null, paused: { reason: PAUSE_REASON.ownerStop, at: now() } } })).catch(() => {})
          return
        }
        // Every completed turn is a stop (a notice-only one too); a failed turn is not (the owner, 2026-12-05), but its
        // gap still ends in an evaluation, so a wake reserved before it is handed off (mayHandOff, scheduler.js).
        idleWake.request(canRepeatAfter(event) ? agent.session.id + TEXT.keySeparator + event.seq : undefined)
      })
      agentCtx.on(HOST.agentStatus, ({ agent: subject, status }) => {
        if (subject !== agent || status !== HOST.idle) return
        // The agent may still read running right after turn/end: a stop already due goes on this idle edge.
        idleWake.poke()
        void scheduler.evaluate()
      })
      agentCtx.effect(() => () => {
        // A stop belongs to the agent whose turn ended: the next manager agent starts from its own.
        idleWake.cancel()
        pollLifetime.abort()
        if (pollContext === pollScope) pollContext = undefined
        if (live === agent) live = undefined
        notifyChanged()
      })
      // A restart cuts the running turn; dropping that end left an idle Fishball unwoken after the restart.
      const lastStop = agent.session.snapshotEvents?.().findLast((event) => event.type === HOST.turnEnd)
      const bootstrap = canRepeatAfter(lastStop) || cutByHost(lastStop) ? agent.session.id + TEXT.keySeparator + (lastStop?.seq ?? INITIAL_CYCLE) : undefined
      const generation = turnGeneration
      void refresh().then(() => {
        // A turn running at setup settles by its own end; one started during this refresh superseded the setup's stop.
        if (disposed || generation !== turnGeneration) return
        if (agent.status === HOST.idle) {
          // The gap runs from the last turn's end, as after any turn: a long-idle Fishball is woken at once.
          idleWake.turnEnded(lastStop?.time ?? now())
          idleWake.request(bootstrap)
        }
        return scheduler.evaluate(null)
      })
    }))

    // The board on core's one page stream; the page tells the owner's zone in its query.
    const topic = instance[HOST.pageMember]?.register?.(HOST.pageTopic, {
      frame: (url) => {
        const zone = url ? new URL(url, HOST.urlBase).searchParams.get(HOST.zoneParam) : null
        if (zone) service.setZone(zone)
        return { managerSessionId: instance.manager.sessionId?.() ?? null, board: service.view() }
      },
      onChange: onBoard,
    })
    if (topic) disposers.push(topic)
    refreshAndSweep()
    return () => { for (const dispose of disposers.splice(0).reverse()) { try { dispose?.() } catch { /* each disposer runs */ } } }
  })
  reportCoreMissing(ctx, HOST, binding, () => logger.warn(LOG.coreMissing))
}
