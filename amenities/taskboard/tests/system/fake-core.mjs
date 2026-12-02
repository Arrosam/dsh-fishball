/**
 * A stand-in for fishball-core's `fishballInstance` (apiVersion 2), loaded as a DSH row of the booted
 * world (overlay insert; its name is this file). It provides exactly the members the lead listed
 * (2026-11-29), shaped by core's published contracts:
 * - manager.sessionId(), manager.registerSetup(pluginId, fn): fn runs as a fiber of the manager agent's
 *   own context (agent.ctx) with the live agent, once per agent object, when the manager agent is created
 *   (agent/created) or when the world names it (ext.mjs coreStart);
 * - manager.notify(input): recorded; a seen dedupeKey answers duplicate; wake: true answers queued and,
 *   while the case's turn budget lasts, starts one real manager turn (agent.followup of a
 *   fishball-notice message); wake: false answers held;
 * - events.observeTurnFinished / isCurrentWorkTurn / intercept: recorded; ext.mjs coreTurnFinished
 *   dispatches one event (observers, then the highest-priority matching registration, else "delivered
 *   to Fishball");
 * - bridge(pluginId, operations, {targetId, endpointEpoch}): sessions_list from the case's table; a
 *   removed target or another epoch answers unknown-target, a target not connected disconnected;
 *   session_stop / session_release {sessionId, reason} (the owner's Drop, C §4) are recorded with their
 *   args and answer from the case's table per session and operation (`sessionOps`, ext.mjs
 *   coreSessionOps): ok (the default) → {ok: true}, refuse → {ok: false, code}, throw → a thrown error,
 *   hold → kept in flight until coreSessionOpsRelease, then ok.
 *   An accepted stop makes the listed session idle; an accepted release removes it from the listing
 *   (it is no longer managed), as the connector's own operations do;
 * - ui.targets.list()/onChange, ui.managerSessionId(), page.register; no ui.asks, as the real core since the
 *   user's 2026-11-30 decision, unless a case offers one (coreCards with `offered: true`).
 * Its state is one global object ext.mjs reads and sets.
 */
import { importRuntime } from 'fishball-test-helpers/runtime'
import { FAKE_CORE, SUMMARY, V2 } from './constants.mjs'

const { createUserMessage } = await importRuntime('dsh-llm')

export const state = (globalThis[FAKE_CORE.stateKey] ??= {
  manager: process.env[FAKE_CORE.managerEnv] || undefined,
  setups: [], applied: new WeakMap(), notices: [], keys: new Set(), turnBudget: 0,
  observers: new Set(), intercepts: [], dispatched: [], currentWork: true, bridgeCalls: [],
  targets: [], sessions: {}, sessionOps: {}, lifecycle: {}, heldOps: [], targetListeners: new Set(), cards: [], asksOffered: false, cardListeners: new Set(), topics: new Map(), waiting: new Map(),
})
export const name = FAKE_CORE.row

/** Runs every registered setup not yet run on this manager agent. */
export async function runSetups(agent) {
  if (!agent || agent.id !== state.manager) return
  let done = state.applied.get(agent)
  if (!done) state.applied.set(agent, done = new Set())
  for (const setup of state.setups) {
    if (done.has(setup)) continue
    done.add(setup)
    const fiber = agent.ctx.plugin({ name: 'fbtest-setup-' + setup.pluginId, apply: (scope) => setup.fn(scope, agent) })
    setup.fibers.add(fiber)
    await fiber
  }
}

/**
 * CORE contracts/targets.d.ts `runningSessions`: the managed sessions in progress, "`running` or
 * `runningSubagents` > 0, as DSH's sidebar spinner" (RUN in constants.mjs). Restated here from the
 * contract, not imported from fishball-shared, so the fake does not share the subject's rule.
 */
const inProgress = (s) => s[SUMMARY.running] === true || (Number.isInteger(s[SUMMARY.subagents]) && s[SUMMARY.subagents] > 0)
/** W-B (2026-11-30): waiting sessions (pendingInteraction true) are listed too, state 'waiting', which beats running. */
const waiting = (s) => s[SUMMARY.pending] === true
const listedState = (s) => (waiting(s) ? SUMMARY.state.waiting : SUMMARY.state.running)
function targetView(t) {
  const connected = t.state === FAKE_CORE.targetState.connected
  const running = (state.sessions[t.targetId] ?? []).filter((s) => waiting(s) || inProgress(s)).map((s) => ({ sessionId: s.sessionId, title: s.title, state: listedState(s) }))
  return { targetId: t.targetId, endpointEpoch: t.endpointEpoch, serverName: t.name, name: t.name, kind: 'remote', state: t.state, runningSessions: connected ? running : null }
}
export const targetsSnapshot = () => ({ version: FAKE_CORE.targetsVersion, targets: state.targets.map(targetView) })
export function targetsChanged() { const snap = targetsSnapshot(); for (const fn of [...state.targetListeners]) fn(snap) }
export function cardsChanged() { for (const fn of [...state.cardListeners]) fn(state.cards) }

/** One session_stop / session_release on connected target `t`, answered from the case's table. */
async function sessionOp(t, op, args) {
  let answer = state.sessionOps[args?.sessionId]?.[op] ?? FAKE_CORE.opAnswer.ok
  // hold: kept in flight until the case lets it go (ext.mjs coreSessionOpsRelease), then answered ok.
  if (answer === FAKE_CORE.opAnswer.hold) { await new Promise((resolve) => state.heldOps.push(resolve)); answer = FAKE_CORE.opAnswer.ok }
  if (answer === FAKE_CORE.opAnswer.throw) throw new Error(FAKE_CORE.opThrown + op)
  if (answer === FAKE_CORE.opAnswer.refuse) return { ok: false, code: FAKE_CORE.opRefused }
  const listed = state.sessions[t.targetId] ?? []
  state.sessions[t.targetId] = op === FAKE_CORE.sessionRelease
    ? listed.filter((s) => s.sessionId !== args?.sessionId)
    : listed.map((s) => (s.sessionId === args?.sessionId ? { ...s, [SUMMARY.running]: false, [SUMMARY.subagents]: 0 } : s))
  targetsChanged()
  return { ok: true }
}

export function apply(ctx) {
  // ext.mjs reaches these through the shared state (the row and the extension may be two module instances).
  state.api = { runSetups, targetsChanged, cardsChanged, agents: () => ctx.get('agents') }
  ctx.on('agent/created', ({ agent }) => runSetups(agent))
  const manager = Object.freeze({
    sessionId: () => state.manager,
    registerSetup(pluginId, fn) {
      const setup = { pluginId, fn, fibers: new Set() }
      state.setups.push(setup)
      const live = state.manager ? ctx.get('agents')?.get(state.manager) : undefined
      if (live) void runSetups(live)
      return () => {
        state.setups = state.setups.filter((s) => s !== setup)
        for (const fiber of setup.fibers) fiber.dispose()
        setup.fibers.clear()
      }
    },
    async notify(input) {
      const copy = JSON.parse(JSON.stringify(input))
      // A refusing core (the case's switch): recorded, not accepted, the key not remembered.
      if (state.refuse) { state.notices.push({ ...copy, at: Date.now(), receipt: FAKE_CORE.refused }); throw Object.assign(new Error(FAKE_CORE.refused), { code: FAKE_CORE.refused }) }
      if (state.keys.has(copy.dedupeKey)) { state.notices.push({ ...copy, at: Date.now(), receipt: FAKE_CORE.receipt.duplicate }); return { status: FAKE_CORE.receipt.duplicate } }
      state.keys.add(copy.dedupeKey)
      const receipt = copy.wake ? FAKE_CORE.receipt.queued : FAKE_CORE.receipt.held
      const agent = state.manager ? ctx.get('agents')?.get(state.manager) : undefined
      const started = Boolean(copy.wake && agent && state.turnBudget > 0)
      state.notices.push({ ...copy, at: Date.now(), receipt, startedTurn: started })
      if (started) {
        state.turnBudget -= 1
        await agent.followup(createUserMessage({ content: [{ type: FAKE_CORE.textBlock, text: copy.text }], source: { ...FAKE_CORE.noticeSource, pluginId: copy.pluginId } }))
      }
      return { status: receipt }
    },
  })
  const events = Object.freeze({
    observeTurnFinished(fn) { state.observers.add(fn); return () => state.observers.delete(fn) },
    async isCurrentWorkTurn() { return state.currentWork },
    intercept(registration, handler) {
      const entry = { ...registration, handler, order: state.intercepts.length, live: true }
      state.intercepts.push(entry)
      return () => { entry.live = false }
    },
  })
  function lifecycle(t, sessionId) {
    const session = (state.sessions[t.targetId] ?? []).find((item) => item.sessionId === sessionId)
    const override = state.lifecycle[sessionId]
    if (!session || override?.unavailable) return { ok: false }
    return {
      ok: true, assignment: { id: FAKE_CORE.assignment }, running: inProgress(session),
      watermark: { generation: V2.generation, sequence: 0, runSequence: 0 }, ...override,
    }
  }
  async function cleanup(t, args) {
    const proof = lifecycle(t, args.sessionId)
    if (!proof.ok || proof.assignment.id !== args.assignmentId || !args.operationId) return { ok: false, code: 'stale-assignment' }
    const stop = await sessionOp(t, FAKE_CORE.sessionStop, args)
    if (!stop.ok) return { ok: false }
    const release = await sessionOp(t, FAKE_CORE.sessionRelease, args)
    return { ok: release.ok, stopped: true, released: release.ok }
  }
  function bridge(pluginId, operations, target) {
    const find = () => state.targets.find((t) => t.targetId === target?.targetId && (target.endpointEpoch === undefined || t.endpointEpoch === target.endpointEpoch))
    return Object.freeze({
      supports: (op) => operations.includes(op) && find() !== undefined,
      async call(op, args) {
        state.bridgeCalls.push({ pluginId, op, target: target ? { targetId: target.targetId, endpointEpoch: target.endpointEpoch } : null, args: args === undefined ? null : JSON.parse(JSON.stringify(args)), at: Date.now() })
        const t = find()
        if (!t) return { ok: false, code: FAKE_CORE.unknownTarget }
        if (t.state !== FAKE_CORE.targetState.connected) return { ok: false, code: FAKE_CORE.disconnected }
        if (op === V2.lifecycle) return lifecycle(t, args.sessionId)
        if (op === V2.cleanup) return cleanup(t, args)
        if (op !== FAKE_CORE.sessionsList) return { ok: false, code: FAKE_CORE.unknownTarget }
        return { ok: true, sessions: (state.sessions[t.targetId] ?? []).map((s) => ({ ...s })) }
      },
    })
  }
  const waiting = Object.freeze({
    register(source, provider) {
      state.waiting.set(source, provider)
      return () => { if (state.waiting.get(source) === provider) state.waiting.delete(source) }
    },
  })
  const asksFace = Object.freeze({ list: () => state.cards, onChange(fn) { state.cardListeners.add(fn); return () => state.cardListeners.delete(fn) } })
  ctx.provide(FAKE_CORE.service, Object.freeze({
    apiVersion: FAKE_CORE.apiVersion,
    manager, events, bridge, waiting,
    page: Object.freeze({
      register(topic, provider) { state.topics.set(topic, provider); return () => { if (state.topics.get(topic) === provider) state.topics.delete(topic) } },
    }),
    ui: Object.freeze({
      managerSessionId: () => state.manager,
      targets: Object.freeze({ list: targetsSnapshot, onChange(fn) { state.targetListeners.add(fn); return () => state.targetListeners.delete(fn) } }),
      // R6 (the user, 2026-11-30): the real core has no ui.asks any more. A case may still offer one (an older core
      // with an open card, `coreCards`) to show that delivery does not depend on it.
      get asks() { return state.asksOffered ? asksFace : undefined },
    }),
  }))
}
