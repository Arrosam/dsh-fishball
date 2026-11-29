/**
 * fishball-taskboard's row (docs/plugins/fishball-taskboard.md): a task board and memo pad for every
 * DSH session, and the turn-end judge that keeps one session working through its own board
 * (docs/proposals/general-taskboard/). It works in any DSH and needs no Fishball:
 * - one board per session (store.js), with the tools, guide, compaction memo restore and the
 *   /goal stand-in in every agent's own scope;
 * - the UI's routes, per session (routes.js);
 * - the turn-end judge and continuation (automation.js), only while both launch gates hold
 *   (takeover.js); otherwise the board is manual only;
 * - Fishball, when present, is looked up (never injected): its manager's board is on core's page
 *   stream, and its open question cards count as waiting on the human.
 * Its browser half is client.js.
 */
import { defineDomain } from '@deepseek-ai/dsh-storage-domain'
import { FENCE_CONTEXT, HOST, NAMESPACE } from './src/constants.js'
import { openStore } from './src/store.js'
import { createTools } from './src/tools.js'
import { boardView, registerRoutes } from './src/routes.js'
import { registerReminder } from './src/reminder.js'
import { registerGuide } from './src/guide.js'
import { createJudgeModel } from './src/judge-model.js'
import { createAutomation } from './src/automation.js'
import { MISSING, loopVersion, nativeRows, shadowGoal } from './src/takeover.js'
import { awaitPendingReviews, importGoal, importLegacy } from './src/migration.js'

export const name = NAMESPACE
// `storage` + `storageDomain` for the boards, `connection` for the routes, `agents` for the
// per-session scopes. Everything else (llm, loader, sessionQuery, goals, fishballInstance) is
// looked up, so the board itself runs in any composition.
export const inject = ['storage', 'storageDomain', 'connection', 'agents']

export async function apply(ctx) {
  const now = Date.now
  const store = await openStore(ctx, { defineDomain })
  ctx.effect(() => () => store.close())
  // Before anything reads a row: no stored task keeps its old status beside a pending review.
  await awaitPendingReviews(store, now)
  const model = createJudgeModel(ctx)
  const version = loopVersion(ctx)
  /** Agents whose scope failed to shadow a native Goal entry, with what is still missing. */
  const unshadowed = new Map()
  const gates = () => {
    const goal = [...nativeRows(ctx).missing, ...new Set([...unshadowed.values()].flat())]
    const humanFirst = HOST.verifiedLoop.includes(version) ? [] : [MISSING.loop(version)]
    return { goal: { ok: goal.length === 0, missing: goal }, humanFirst: { ok: humanFirst.length === 0, missing: humanFirst } }
  }
  const fishball = () => {
    const instance = ctx.get(HOST.fishball.service)
    return instance?.apiVersion === HOST.fishball.apiVersion ? instance : undefined
  }
  // Fishball's open question cards are its manager's pending asks to the human.
  const waitsElsewhere = (sessionId) => {
    const instance = fishball()
    if (instance?.manager?.sessionId?.() !== sessionId) return false
    try { return (instance.ui?.asks?.list?.() ?? []).some((card) => card.state === HOST.fishball.openCard) } catch { return true }
  }
  const automation = createAutomation({ ctx, store, model, gates, waitsElsewhere, now })
  ctx.effect(() => () => automation.dispose())
  ctx.effect(() => registerRoutes(ctx, { store, automation, model, gates, now }))
  void importLegacy(ctx, store, { defineDomain, now })

  const tools = createTools({
    store, now,
    ownerOf: (agent) => agent !== undefined && ctx.agents.get(agent.id) === agent ? agent.session.id : undefined,
    onWrite: automation.toolWrote,
  })
  const scopes = new Map()
  /** Everything one agent's scope carries; removed with the agent (its scope is disposed). */
  function attach(agent) {
    if (scopes.has(agent)) return scopes.get(agent)
    const fiber = agent.ctx.inject(['systemPrompt', 'tools', 'commands'], (scope) => {
      for (const tool of tools) scope.tools.register(tool)
      registerGuide(scope)
      registerReminder(scope, agent, store)
      const missing = shadowGoal(scope, agent)
      if (missing.length > 0) unshadowed.set(agent, missing)
      scope.systemPrompt.context({
        name: FENCE_CONTEXT.name, order: FENCE_CONTEXT.order, required: true, interpolate: false,
        text: (context) => automation.fence(agent, context),
      })
      scope.on(HOST.preStep, (payload, next) => automation.preStep(payload, next))
      scope.effect(() => () => unshadowed.delete(agent))
      void automation.reconcile(agent).then(() => importGoal(ctx, store, agent, now)).then(() => automation.changed(agent.session.id))
    })
    scopes.set(agent, fiber)
    return fiber
  }
  for (const agent of ctx.agents.list()) attach(agent)
  ctx.on(HOST.agentCreated, async ({ agent }) => { await attach(agent) })
  ctx.on(HOST.agentDisposed, ({ agent }) => { scopes.delete(agent); unshadowed.delete(agent) })
  ctx.on(HOST.sessionEvent, (session, event) => automation.onSessionEvent(session, event))
  ctx.on(HOST.inboxInserted, (payload) => automation.onInserted(payload))
  ctx.on(HOST.agentStatus, (payload) => automation.onStatus(payload))
  // A native goal written later (an owner RPC still reaches the goal service; its driver is off)
  // becomes a paused board task, so no native goal ever runs or stays out of sight.
  ctx.on(HOST.goalChanged, ({ agent }) => { void importGoal(ctx, store, agent, now).then(() => automation.changed(agent.session.id)) })

  // Fishball's manager board on core's one page stream, while a compatible core is bound.
  let disposeTopic
  const follow = () => {
    disposeTopic?.()
    disposeTopic = undefined
    const instance = fishball()
    const register = instance?.[HOST.fishball.pageMember]?.register
    if (typeof register !== 'function') return
    const managerId = () => instance.manager?.sessionId?.()
    disposeTopic = register(HOST.fishball.pageTopic, {
      frame: () => {
        const sessionId = managerId()
        return sessionId === undefined ? undefined : { sessionId, board: boardView(store, sessionId, automation.version()), judgeVersion: automation.version() }
      },
      onChange: (fn) => {
        const offBoard = store.onChange((sessionId) => { if (sessionId === managerId()) fn() })
        const offJudge = automation.onChange((sessionId) => { if (sessionId === managerId() || sessionId === undefined) fn() })
        return () => { offBoard(); offJudge() }
      },
    })
  }
  follow()
  ctx.on(HOST.fishball.serviceEvent, (serviceName) => { if (serviceName === HOST.fishball.service) follow() })
  ctx.effect(() => () => disposeTopic?.())
}