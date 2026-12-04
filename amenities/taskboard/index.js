/**
 * fishball-taskboard's row (docs/plugins/fishball-taskboard.md): Fishball's own task board, with
 * independent tasks in nested Projects (docs/design/taskboard-v3), managed sessions attached to tasks,
 * host-enforced statuses, per-task wakes, watches and a scoped auto-update.
 * - The store and the owner's routes exist with the row; the routes answer 503 without core.
 * - While a compatible `fishballInstance` is bound (fishball-shared's instance follower): the
 *   manager-only tools, guide and memo reminder (X2 `registerSetup`), the page-stream topic, the
 *   session observer, the returns interceptor and observer, and the wake scheduler.
 * Its browser half is client.js.
 */
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import { followInstance, reportCoreMissing } from 'fishball-shared/instance-follower'
import { END_REASON, HOST, LOG, NAMESPACE, PAUSE_REASON, SCHEDULE, CODE, TEXT } from './src/constants.js'
import { openStore } from './src/store.js'
import { resetRetiredBoards } from './src/reset.js'
import { createModelPort } from './src/model.js'
import { createSessions } from './src/sessions.js'
import { createScheduler } from './src/scheduler.js'
import { createService, newId } from './src/service.js'
import { watchStatusNotices } from './src/notices.js'
import { reviewProvider } from './src/reviews.js'
import { FEEDBACK_SOURCE, feedbackProvider } from './src/feedback.js'
import { createTools } from './src/tools.js'
import { createWatchAuthor } from './src/watch-author.js'
import { createWatchRunner } from './src/watch-runner.js'
import { createReturns } from './src/updater.js'
import { registerRoutes } from './src/routes.js'
import { registerGuide } from './src/guide.js'
import { registerReminder } from './src/reminder.js'
import { activeBindings, closeBindings } from './src/tasks.js'
import { claimOf } from './src/projects.js'

const INITIAL_CYCLE = 'initial'
/** Inventory cleanup leaves a Project deletion's claimed bindings to that deletion's own close. */
const unclaimed = (doc, binding) => !claimOf(doc)?.tasks.has(binding.taskId)
const canRepeatAfter = (event) => event?.data?.reason?.kind === undefined || event.data.reason.kind === HOST.outcomeCompleted

export const name = NAMESPACE
// `storage` + `storageDomain` for the board, `connection` for the routes; `fishballInstance` and
// `llm` are looked up, never injected, so the row loads without core (R-FB-06).
export const inject = ['storage', 'storageDomain', 'connection']

export async function apply(ctx) {
  const now = Date.now
  const logger = ctx.logger(NAMESPACE)
  const store = await openStore(ctx, { defineDomain })
  ctx.effect(() => () => store.close())
  let ready = false
  try {
    await resetRetiredBoards(ctx, store, now)
    ready = true
  } catch (error) { logger.warn(LOG.resetFailed, error?.code ?? error?.name) }
  const model = createModelPort(ctx)
  let models = { at: Number.NEGATIVE_INFINITY, list: Promise.resolve([]) }
  const modelList = () => {
    // The pickable list prepares one call per model: reuse it briefly.
    if (now() - models.at > HOST.modelsCacheMs) models = { at: now(), list: model.models().catch(() => []) }
    return models.list
  }
  /** The service of the bound instance, for the routes (undefined without core). */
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
    let pendingStop
    let repeatProgress = true
    let settleTimer
    disposers.push(() => { disposed = true; clearTimeout(settleTimer) })
    // The turn-end event can precede the idle edge. Do not reserve against the previous stop then.
    const deliverable = (doc) => doc.paused === null && live?.status === HOST.idle && pendingStop === undefined
    const sessions = createSessions({
      instance: current, logger,
      onChange: () => { notifyChanged(); void scheduler.evaluate() },
      onGone: (targetId, endpointEpoch, listed) => void store.change((doc) => {
        const next = closeBindings(doc, (item) => unclaimed(doc, item) && item.targetId === targetId && item.endpointEpoch === endpointEpoch && !listed.has(item.sessionId), END_REASON.released, now())
        return next === doc ? {} : { doc: next }
      }).catch(() => {}),
    })
    const stateOf = (item) => sessions.stateOf(item.targetId, item.endpointEpoch, item.sessionId)
    // Review rows follow binding and session-state changes as well as task changes (onBoard hears both).
    const reviews = instance.waiting?.register(NAMESPACE, reviewProvider({ store, onBoard, stateOf }))
    if (reviews) disposers.push(reviews)
    const feedback = instance.waiting?.register(FEEDBACK_SOURCE, feedbackProvider(store, now))
    if (feedback) disposers.push(feedback)
    disposers.push(watchStatusNotices({ store, instance: current, logger, reviewsInPanel: Boolean(reviews) }))
    const scheduler = createScheduler({
      store, stateOf, deliverable, now, newId, logger,
      notify: (input) => instance.manager.notify(input),
      runPoll: createWatchRunner({ newId, context: () => !disposed && current() && live?.status === HOST.idle && pollContext
        && instance.manager.sessionId?.() === pollContext.agent.session.id ? pollContext : undefined }),
    })
    disposers.push(() => scheduler.dispose())
    const service = createService({ store, sessions, stateOf, scheduler, instance: current, model, now })
    bound = service
    disposers.push(() => { if (bound === service) bound = undefined })

    /** The target epochs that have an active attachment (the poll reads only these). */
    const epochs = () => {
      const seen = new Map()
      for (const item of activeBindings(store.read())) seen.set(TEXT.epochKey(item.targetId, item.endpointEpoch), item)
      return [...seen.values()]
    }
    /** Every connected target's current epoch: an on-demand read also lists the unassigned sessions. */
    const connectedEpochs = () => sessions.targets().filter((target) => target.state === HOST.targetConnected)
    /**
     * Re-read every connected target. A binding closes as retired only on proof: its target is
     * connected on another endpoint epoch. A target missing from the list, or a list that could not
     * be read (core rebinding, a transient failure), proves nothing: its bindings stay, unknown
     * (proposal "Lost link, failed inventory: keep binding").
     */
    async function refresh() {
      if (disposed) return
      const targets = sessions.targets()
      const retired = (item) => targets.some((each) => each.targetId === item.targetId && each.endpointEpoch !== item.endpointEpoch && each.state === HOST.targetConnected)
      await store.change((doc) => { const next = closeBindings(doc, (item) => unclaimed(doc, item) && retired(item), END_REASON.retired, now()); return next === doc ? {} : { doc: next } }).catch(() => {})
      await sessions.refreshAll(connectedEpochs())
    }
    // Polled only while something is attached: unattached sessions need no timer of their own.
    const poll = setInterval(() => { if (epochs().length > 0) void refresh() }, SCHEDULE.pollMs)
    poll.unref?.()
    disposers.push(() => clearInterval(poll))
    // At startup and on target changes: refresh reachable sessions, then finish a Project deletion a
    // restart interrupted (its stops and releases reconcile against the fresh inventory).
    const refreshAndSweep = () => { void refresh().then(service.recoverDeletion).catch(() => {}).then(() => scheduler.evaluate()) }
    disposers.push(instance.ui?.targets?.onChange?.(refreshAndSweep) ?? (() => {}))

    // Returns: attached sessions' turn-finished belong to the board (no competing core wake).
    const returns = createReturns({ store, sessions, scheduler, model, instance: current, now, logger })
    disposers.push(instance.events.intercept(returns.registration, (event, ctl) => returns.intercept(event, ctl)))
    disposers.push(instance.events.observeTurnFinished((event) => returns.observe(event)))

    /** An ordinary Fishball stop, evaluated once the manager reads idle (DSH ends the turn first). */
    async function stopped(stopKey) {
      if (disposed) return
      await refresh()
      if (pendingStop !== stopKey) return
      pendingStop = undefined
      await scheduler.evaluate(stopKey, { repeatProgress })
    }
    disposers.push(instance.manager.registerSetup(NAMESPACE, (agentCtx, agent) => {
      live = agent
      const pollLifetime = new AbortController()
      const pollScope = { ctx: agentCtx, agent, signal: pollLifetime.signal }
      pollContext = pollScope
      const isManager = (exec) => !disposed && current() && exec?.agent === agent && instance.manager.sessionId?.() === agent.session.id
      const writeWatchHook = createWatchAuthor({ ctx: agentCtx, store, now, newId, isManager })
      for (const tool of createTools({ service, isManager, notManager: { ok: false, code: CODE.notManager }, writeWatchHook })) agentCtx.tools.register(tool)
      registerGuide(agentCtx)
      registerReminder(agentCtx, agent, store)
      let boardOnly = false
      let receivedOtherInput = false
      agentCtx.on(HOST.sessionEvent, (session, event) => {
        if (session !== agent.session) return
        if (event.type === HOST.turnStart) { boardOnly = false; receivedOtherInput = false }
        if (event.type === HOST.userMessage) {
          const source = event.data?.source
          if (source?.kind === HOST.noticeSource && source.pluginId === NAMESPACE) boardOnly = true
          else if (source?.kind === HOST.humanSource || source?.kind === HOST.noticeSource) receivedOtherInput = true
        }
        if (event.type === HOST.userMessage && event.data?.source?.kind === HOST.humanSource) {
          // The owner's own next message lifts the Stop latch.
          void store.change((doc) => (doc.paused ? { doc: { ...doc, paused: null } } : {})).catch(() => {})
          return
        }
        if (event.type !== HOST.turnEnd) return
        const reason = event.data?.reason
        if (reason?.kind === HOST.aborted && reason.reason?.kind === HOST.humanCancel) {
          // The owner's Stop of Fishball pauses automatic delivery until they speak or resume.
          // A stop held before it is dropped: the owner's Stop is not a stop that continues work.
          pendingStop = undefined
          clearTimeout(settleTimer)
          void store.change((doc) => ({ doc: { ...doc, heldStop: null, paused: { reason: PAUSE_REASON.ownerStop, at: now() } } })).catch(() => {})
          return
        }
        // A notice-only turn is not a new reason to remind about unchanged in-progress work.
        // Unlocked blocked reminders are different: repeat them until Fishball changes the status.
        repeatProgress = !boardOnly || receivedOtherInput
        if (!canRepeatAfter(event)) { repeatProgress = false; return }
        pendingStop = agent.session.id + TEXT.keySeparator + event.seq
        const key = pendingStop
        // The agent may still read running right after turn/end; the idle edge (or this delay) evaluates it.
        clearTimeout(settleTimer)
        settleTimer = setTimeout(() => { if (pendingStop === key && agent.status === HOST.idle) void stopped(key) }, SCHEDULE.settleMs)
        settleTimer.unref?.()
      })
      agentCtx.on(HOST.agentStatus, ({ agent: subject, status }) => {
        if (subject !== agent || status !== HOST.idle) return
        const key = pendingStop
        void (key === undefined ? scheduler.evaluate() : stopped(key))
      })
      agentCtx.effect(() => () => {
        pollLifetime.abort()
        if (pollContext === pollScope) pollContext = undefined
        if (live === agent) live = undefined
      })
      const history = agent.session.snapshotEvents?.() ?? []
      const end = history.findLastIndex((event) => event.type === HOST.turnEnd)
      const lastStop = history[end]
      const start = history.slice(0, end).findLastIndex((event) => event.type === HOST.turnStart)
      const sources = history.slice(start + 1, end).filter((event) => event.type === HOST.userMessage).map((event) => event.data?.source)
      const ownNotice = sources.some((source) => source?.kind === HOST.noticeSource && source.pluginId === NAMESPACE)
      const otherInput = sources.some((source) => source?.kind === HOST.humanSource || (source?.kind === HOST.noticeSource && source.pluginId !== NAMESPACE))
      const bootstrap = canRepeatAfter(lastStop) ? agent.session.id + TEXT.keySeparator + (lastStop?.seq ?? INITIAL_CYCLE) : undefined
      void refresh().then(() => {
        if (!disposed && pendingStop === undefined) return scheduler.evaluate(bootstrap, { repeatProgress: !ownNotice || otherInput })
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
