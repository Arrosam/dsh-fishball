/**
 * fishball-taskboard's row (docs/plugins/fishball-taskboard.md): Fishball's own task board, with
 * managed sessions attached to tasks, host-enforced statuses, per-task wakes, routines and a scoped
 * auto-update (the approved task-scope proposal, docs/proposals/task-scopes/). It replaces the
 * general per-session board, its turn-end judge and its /goal takeover.
 * - The store and the owner's routes exist with the row; the routes answer 503 without core.
 * - While a compatible `fishballInstance` is bound (fishball-shared's instance follower): the
 *   manager-only tools, guide and memo reminder (X2 `registerSetup`), the page-stream topic, the
 *   session observer, the returns interceptor and observer, and the wake scheduler.
 * Its browser half is client.js.
 */
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import { followInstance, reportCoreMissing } from 'fishball-shared/instance-follower'
import { END_REASON, HOST, LOG, NAMESPACE, PAUSE_REASON, SCHEDULE, CODE, STATUS, TEXT } from './src/constants.js'
import { openStore } from './src/store.js'
import { cutover } from './src/migration.js'
import { boardHostSettings } from './src/embed.js'
import { createEmbedAdmission } from './src/embed-admission.js'
import { createBoardEmbed } from './src/embed-routes.js'
import { createModelPort } from './src/model.js'
import { createSessions } from './src/sessions.js'
import { createScheduler } from './src/scheduler.js'
import { createService, newId } from './src/service.js'
import { watchStatusNotices } from './src/notices.js'
import { createTools } from './src/tools.js'
import { WORK, foldWork } from './src/work-hooks.js'
import { createReturns } from './src/updater.js'
import { registerRoutes } from './src/routes.js'
import { registerGuide } from './src/guide.js'
import { registerReminder } from './src/reminder.js'
import { activeBindings, closeBindings } from './src/tasks.js'

export const name = NAMESPACE
// `storage` + `storageDomain` for the board, `connection` for the routes; `fishballInstance` and
// `llm` are looked up, never injected, so the row loads without core (R-FB-06).
export const inject = ['storage', 'storageDomain', 'connection']

export async function apply(ctx) {
  const now = Date.now
  const logger = ctx.logger(NAMESPACE)
  const store = await openStore(ctx, { defineDomain })
  ctx.effect(() => () => store.close())
  const migrated = await cutover(ctx, store, { defineDomain, now })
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

  if (!migrated) return

  const binding = followInstance(ctx, HOST, (instance) => {
    const current = () => (ctx.get(HOST.service) === instance ? instance : undefined)
    const disposers = []
    const web = ctx.get('webServer')
    if (web && instance.boardEmbed) {
      const admission = createEmbedAdmission({ instance: current, settings: () => store.read().boardOrigins,
        base: () => boardHostSettings(ctx, store.read().boardHost).effective })
      const frame = createBoardEmbed({ service: () => bound, admission, now })
      disposers.push(admission.close, frame.close)
      for (const route of frame.routes) disposers.push(web.register(route))
      disposers.push(instance.ui.targets.onChange(admission.sync))
      disposers.push(store.onChange((after, before) => {
        if (after.boardHost !== before.boardHost || after.boardOrigins !== before.boardOrigins) void admission.sync()
      }))
      void admission.sync()
    }
    let disposed = false
    let live
    let pendingStop
    let settleTimer
    disposers.push(() => { disposed = true; clearTimeout(settleTimer) })
    // Migration has settled, but startup reconciliation has not begun: only new commits count.
    // Project the committed review, not a second card store. Never expose its worker fence.
    const reviews = instance.waiting?.register(NAMESPACE, {
      list: () => store.read().tasks.flatMap(({ id: taskId, status, title, version, review }) => {
        if (status !== STATUS.awaitingReview || !review?.id) return []
        const { id, whatToReview, resultSummary, legacy, approvalBlocked } = review
        return [{ id, taskId, title, version, review: { id, whatToReview, resultSummary, legacy, approvalBlocked } }]
      }),
      onChange: (fn) => store.onChange((after, before) => { if (after.tasks !== before.tasks) fn() }),
    })
    if (reviews) disposers.push(reviews)
    disposers.push(watchStatusNotices({ store, instance: current, logger, reviewsInPanel: Boolean(reviews) }))
    // Fishball may be told only while it is idle and not stopped by its owner. Core has no permission
    // cards any more (the user, 2026-11-30: only Fishball asks the user), so no card holds a wake.
    const deliverable = (doc) => doc.paused === null && live?.status === HOST.idle
    const sessions = createSessions({
      instance: current, logger,
      onChange: () => { notifyChanged(); void scheduler.evaluate() },
      onGone: (targetId, endpointEpoch, listed) => void store.change((doc) => {
        const next = closeBindings(doc, (item) => item.targetId === targetId && item.endpointEpoch === endpointEpoch && !listed.has(item.sessionId), END_REASON.released, now())
        return next === doc ? {} : { doc: next }
      }).catch(() => {}),
    })
    const stateOf = (item) => sessions.stateOf(item.targetId, item.endpointEpoch, item.sessionId)
    const scheduler = createScheduler({
      timing: instance.reminderTiming, guarded: typeof instance.manager.registerNoticeGuard === 'function',
      store, stateOf, deliverable, now, newId, logger,
      notify: (input) => instance.manager.notify(input),
    })
    disposers.push(() => scheduler.dispose())
    if (instance.manager.registerNoticeGuard) disposers.push(instance.manager.registerNoticeGuard(NAMESPACE, scheduler.guard))
    const service = createService({ store, sessions, stateOf, scheduler, instance: current, model, boardHostSettings: (value) => boardHostSettings(ctx, value), now })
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
      await store.change((doc) => { const next = closeBindings(doc, retired, END_REASON.retired, now()); return next === doc ? {} : { doc: next } }).catch(() => {})
      await sessions.refreshAll(connectedEpochs())
    }
    // Polled only while something is attached: unattached sessions need no timer of their own.
    const poll = setInterval(() => { if (epochs().length > 0) void refresh() }, SCHEDULE.pollMs)
    poll.unref?.()
    disposers.push(() => clearInterval(poll))
    // At startup and on target changes, sweep closed tasks after refreshing reachable sessions.
    const refreshAndSweep = () => { void refresh().then(service.refreshWork).then(service.recoverCloses).then(service.sweepClosed).then(() => scheduler.evaluate()).catch((error) => logger.warn(LOG.inventoryFailed, NAMESPACE, error?.name)) }
    disposers.push(instance.ui?.targets?.onChange?.(refreshAndSweep) ?? (() => {}))

    // Returns: attached sessions' turn-finished belong to the board (no competing core wake).
    const returns = createReturns({ store, sessions, scheduler, model, instance: current, now, logger })
    disposers.push(instance.events.intercept(returns.registration, (event, ctl) => returns.intercept(event, ctl)))
    disposers.push(instance.events.observeTurnFinished((event) => returns.observe(event)))
    disposers.push(instance.events.intercept({ pluginId: NAMESPACE, types: WORK.events }, async (event, ctl) => {
      if (!await ctl.accept()) return
      const { result } = await store.change((doc) => foldWork(doc, event, now(), stateOf))
      if (result.binding && result.kind === WORK.selectors[0]) {
        const { targetId, endpointEpoch, sessionId } = result.binding
        sessions.stopped(targetId, endpointEpoch, sessionId)
        if (event.payload.outcome !== undefined) await returns.observeTree(event, result.binding.bindingId)
      }
      void scheduler.evaluate()
    }))

    /** An ordinary Fishball stop, evaluated once the manager reads idle (DSH ends the turn first). */
    async function stopped(stopKey) {
      if (disposed) return
      await refresh()
      await scheduler.evaluate(stopKey)
    }
    disposers.push(instance.manager.registerSetup(NAMESPACE, (agentCtx, agent) => {
      live = agent
      const isManager = (exec) => exec?.agent === agent && instance.manager.sessionId?.() === agent.session.id
      for (const tool of createTools({ service, isManager, notManager: { ok: false, code: CODE.notManager } })) agentCtx.tools.register(tool)
      registerGuide(agentCtx)
      registerReminder(agentCtx, agent, store)
      agentCtx.on(HOST.sessionEvent, (session, event) => {
        if (session !== agent.session) return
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
          void store.change((doc) => ({ doc: { ...doc, heldStop: null, paused: { reason: PAUSE_REASON.ownerStop, at: now() } } })).catch(() => {})
          return
        }
        pendingStop = agent.session.id + TEXT.keySeparator + event.seq
        const key = pendingStop
        // The agent may still read running right after turn/end; the idle edge (or this delay) evaluates it.
        clearTimeout(settleTimer)
        settleTimer = setTimeout(() => { if (pendingStop === key && agent.status !== HOST.running) { pendingStop = undefined; void stopped(key) } }, SCHEDULE.settleMs)
        settleTimer.unref?.()
      })
      agentCtx.on(HOST.agentStatus, ({ agent: subject, status }) => {
        if (subject !== agent || status !== HOST.idle) return
        const key = pendingStop
        pendingStop = undefined
        void (key === undefined ? scheduler.evaluate() : stopped(key))
      })
      agentCtx.effect(() => () => { if (live === agent) live = undefined })
      const lastStop = agent.session.snapshotEvents?.().findLast((event) => event.type === HOST.turnEnd)
      const bootstrap = agent.session.id + TEXT.keySeparator + (lastStop?.seq ?? 'initial')
      void refresh().then(() => scheduler.evaluate(bootstrap))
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
