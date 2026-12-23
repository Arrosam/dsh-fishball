/**
 * A stand-in for fishball-core's `fishballInstance` (apiVersion 2), loaded as a DSH row of the booted world, with the
 * members the lead listed (2026-11-29) shaped by core's published contracts. enqueueWake records every occurrence and, for a
 * wake while the case's turn budget lasts, starts one real manager turn; the bridge answers sessions_list and
 * session_stop / session_release from the case's tables (ok, refuse, throw or hold), an accepted stop making the session
 * idle and an accepted release unlisting it, as the connector does. Its state is one global object ext.mjs reads and sets.
 */
import { importRuntime } from 'fishball-test-helpers/runtime'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { decodeWakeSource, turnOutcomeOf, WAKE_ORIGIN, wakeClassOf, wakeSource } from 'fishball-shared/wake-source'
import { DSH, FAKE_CORE, PROJECT, SUMMARY } from './constants.mjs'
import { callOrigin } from './call-origin.mjs'
import { guardTaskTool } from './task-tools.mjs'
import { projectSessionsDouble, projectSessionsState } from '../ps1/fake-project-sessions.mjs'

const { createUserMessage } = await importRuntime('dsh-llm')
const { isAppendSurfaceEvent } = await importRuntime('dsh-session')

export const state = (globalThis[FAKE_CORE.stateKey] ??= {
  manager: process.env[FAKE_CORE.managerEnv] || undefined,
  setups: [], applied: new WeakMap(), notices: [], keys: new Set(), journal: new Set(), turnBudget: 0,
  observers: new Set(), intercepts: [], dispatched: [], currentWork: true, currentWorkHold: false, heldChecks: [], bridgeCalls: [],
  targets: [], sessions: {}, sessionOps: {}, heldOps: [], listHold: false, heldLists: [], targetListeners: new Set(), cards: [], asksOffered: false, cardListeners: new Set(), topics: new Map(), waitingProviders: new Map(),
  ownerInput: { mode: FAKE_CORE.ownerInput.contract, blocks: [] }, ownerInputCalls: [], ownerInputAnswers: [],
  taskSetups: [], projectSetups: [], taskToolCalls: [], taskPort: null,
  taskQueue: [], taskRefuse: false, projectQueue: [], projectWithdrawals: [],
  ps1: undefined,
})
export const name = FAKE_CORE.row

/** CORE SessionIdentity (S03): the frozen third argument of every setup, main or (with a taskId) task. */
const identityOf = (agent, taskId) => Object.freeze(taskId === undefined
  ? { role: FAKE_CORE.role.main, sessionId: agent.id }
  : { role: FAKE_CORE.role.task, sessionId: agent.id, taskId })

/** Runs each of `setups` not yet run on `agent`, in its own child scope, with `identity` as its third argument. */
async function applySetups(agent, setups, identity) {
  let done = state.applied.get(agent)
  if (!done) state.applied.set(agent, done = new Set())
  for (const setup of setups) {
    if (done.has(setup)) continue
    done.add(setup)
    const fiber = agent.ctx.plugin({ name: 'fbtest-setup-' + setup.pluginId, apply: (scope) => setup.fn(scope, agent, identity) })
    setup.fibers.add(fiber)
    await fiber
  }
}
/** Runs every registered setup not yet run on this manager agent, with the main identity (as core since S03). */
export async function runSetups(agent) {
  if (!agent || agent.id !== state.manager) return
  await applySetups(agent, state.setups, identityOf(agent))
}
/** CORE taskSessions (S03): every registerTaskSetup setup once on a task Session's Agent, with its task identity. */
export const runTaskSetups = (agent, taskId) => applySetups(agent, state.taskSetups, identityOf(agent, taskId))
/** PS1/TB2a: every registerProjectSetup setup once on a Project Session's Agent, with its trusted Project identity. */
export const runProjectSetups = (agent, projectId) => applySetups(agent, state.projectSetups, Object.freeze({ role: FAKE_CORE.role.project, sessionId: agent.id, projectId }))
/** Not core's: the main setups on any Agent with any identity (undefined: none), to show what a wrong role registers. */
export const runSetupsAs = (agent, identity) => applySetups(agent, state.setups, identity)

/** One setup registration in `state[key]`; the disposer withdraws it and disposes the scopes it composed. */
function registerIn(key, pluginId, fn) {
  const setup = { pluginId, fn, fibers: new Set() }
  state[key].push(setup)
  return () => { state[key] = state[key].filter((s) => s !== setup); for (const fiber of setup.fibers) fiber.dispose(); setup.fibers.clear() }
}

/**
 * CORE's S02/S03 members (manager.registerTaskSetup, taskTools, taskPort), offered only when the case boots the world
 * with FAKE_CORE.taskRolesEnv; otherwise the fake stays a core without them (every other file's world).
 */
function taskRoles() {
  if (!process.env[FAKE_CORE.taskRolesEnv]) return { manager: {}, instance: {} }
  const boundTaskOf = (sessionId) => state.taskPort?.taskIdForSession(sessionId) ?? null
  return {
    manager: { registerTaskSetup: (pluginId, fn) => registerIn('taskSetups', pluginId, fn) },
    instance: {
      taskTools: Object.freeze({
        register(tools, definition) {
          state.taskToolCalls.push(definition?.name ?? null)
          return tools.register(guardTaskTool(definition, boundTaskOf))
        },
      }),
      // CORE taskPort: at most one port is held; a registration while one is held is a TypeError.
      taskPort: Object.freeze({
        register(port) {
          if (state.taskPort) throw new TypeError(FAKE_CORE.portHeld)
          state.taskPort = port
          return () => { if (state.taskPort === port) state.taskPort = null }
        },
      }),
    },
  }
}

/** CORE targets.d.ts `runningSessions` (RUN), restated from the contract so the fake does not share the subject's rule. */
const inProgress = (s) => s[SUMMARY.running] === true || (Number.isInteger(s[SUMMARY.subagents]) && s[SUMMARY.subagents] > 0)
/** W-B: waiting sessions (pendingInteraction true) are listed too, state 'waiting', which beats running. */
const waiting = (s) => s[SUMMARY.pending] === true
const listedState = (s) => (waiting(s) ? SUMMARY.state.waiting : SUMMARY.state.running)
function targetView(t) {
  const connected = t.state === FAKE_CORE.targetState.connected
  const running = (state.sessions[t.targetId] ?? []).filter((s) => waiting(s) || inProgress(s)).map((s) => ({ sessionId: s.sessionId, title: s.title, state: listedState(s) }))
  return { targetId: t.targetId, endpointEpoch: t.endpointEpoch, serverName: t.name, name: t.name, kind: 'remote', state: t.state, runningSessions: connected ? running : null }
}
const targetsSnapshot = () => ({ version: FAKE_CORE.targetsVersion, targets: state.targets.map(targetView) })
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

/** A provider registry (waiting, page): register answers its own unregister. */
const registry = (map) => Object.freeze({ register(key, provider) { map.set(key, provider); return () => { if (map.get(key) === provider) map.delete(key) } } })

/** CORE owner-source: a typed owner prompt is source kind user with no principal (a present principal is a non-owner caller). */
const isOwnerPrompt = (message) => message?.source?.kind === DSH.userKind && message.source.principal === undefined
/**
 * CORE manager.ownerInputBlocks(session, turn) (T04 manager/owner-input.js), restated from its contract: read the
 * session's events from its inherited cut, bound the scan to `turn` (its last turn/start up to the next start or its
 * end), and answer the content of the last appended owner prompt there, [] for none; a read error propagates. Card
 * answers inside wakes are not restated: a case scripts them (mode `answer`).
 */
async function lastOwnerInput(session, turn) {
  const events = await session.readEvents(session.inheritedEventCount)
  const start = events.findLastIndex((e) => e.type === DSH.turnStart && e.data.turn === turn)
  if (start < 0) return []
  let last = []
  for (const e of events.slice(start + 1)) {
    if (e.type === DSH.turnStart || (e.type === DSH.turnEnd && e.data.turn === turn)) break
    if (e.type === DSH.userMessage && isAppendSurfaceEvent(e) && isOwnerPrompt(e.data) && e.data.content.length) last = e.data.content
  }
  return last
}
/** The member as the case set it (FAKE_CORE.ownerInput); every call is recorded with the session and turn it was given. */
function ownerInputBlocks(session, turn) {
  const { mode, blocks } = state.ownerInput
  state.ownerInputCalls.push({ sessionId: session?.id ?? null, turn, mode, at: Date.now() })
  if (mode === FAKE_CORE.ownerInput.throw) throw new Error(FAKE_CORE.ownerInputThrown)
  if (mode === FAKE_CORE.ownerInput.reject) return Promise.reject(new Error(FAKE_CORE.ownerInputThrown))
  if (mode !== FAKE_CORE.ownerInput.answer) return lastOwnerInput(session, turn)
  // The very array handed out is kept, so a case can change it afterwards (ext.mjs coreOwnerInputMutate).
  const answer = structuredClone(blocks)
  state.ownerInputAnswers.push(answer)
  return Promise.resolve(answer)
}

/** In-memory board ports. Acceptance and admission are separate: only a real
 * user/message settles a budgeted wake. Never report a deferred fact as admitted. */
function boardPorts(ctx) {
  state.dispatchBoard = dispatch
  state.inputs = []
  const pending = new Map()
  const listeners = new Set()
  let batchSeq = 0
  let seq = 0
  let view
  let imported
  let turn
  const store = (event) => {
    const origin = WAKE_ORIGIN.board
    const record = { ...structuredClone(event), origin, seq: ++seq, class: wakeClassOf(origin, event.wake) }
    pending.set(record.key, record)
    state.keys.add(record.key)
    return record
  }
  const migration = Object.freeze({
    async importSource({ collect, cleanup }) {
      if (!imported) {
        const { events, quarantined } = await collect()
        const mapping = events.map(({ legacyId, event }) => {
          const { source, key, seq } = store(event)
          return { legacyId, source, key, seq }
        })
        imported = { mapping, quarantined }
      }
      await cleanup(imported)
      return imported
    },
  })
  const settle = (record, outcome) => {
    pending.delete(record.key)
    void view.settle(record, outcome)
  }
  function dispatch() {
    if (!view) return
    for (const record of pending.values()) if (!record.sent && view.isObsolete(record)) settle(record, FAKE_CORE.discarded)
    if (turn) return
    const ready = [...pending.values()].filter((record) => !record.sent && view.isCurrent(record))
    // Observe the first eligible presentation, not the queue's fallback caption.
    // Only user/message below admits a record, even when we preview a whole batch.
    for (const record of ready) {
      if (!record.notice || record.observed) continue
      record.observed = true
      record.notice.at = Date.now()
      record.notice.text = view.present(record).map(({ text }) => text).join(FAKE_CORE.separator)
      state.notices.push(record.notice)
    }
    if (!state.turnBudget) return
    const agent = state.manager && ctx.get('agents')?.get(state.manager)
    if (!agent || !ready.some(({ wake }) => wake)) return
    const content = []
    const items = ready.map((record) => {
      const start = content.length
      // As core's assembleWake: each member sees the message's board members (the mixed presentation, 2026-12-15).
      content.push(...view.present(record, ready))
      record.sent = true
      if (record.notice) record.notice.startedTurn = true
      const { seq, origin, source, key, class: wakeClass } = record
      return { seq, origin, source, key, class: wakeClass, blocks: [start, content.length] }
    })
    state.turnBudget -= 1
    agent.followup(createUserMessage({ content, source: wakeSource(items) }))
  }
  ctx.on(DSH.sessionEvent, (session, event) => {
    if (session.id !== state.manager) return
    if (event.type === DSH.turnStart) turn = { startedAtMs: event.time, admitted: [] }
    if (event.type === DSH.userMessage && turn) {
      const items = decodeWakeSource(event.data)
      if (items.length) state.inputs.push({ keys: items.map(({ key }) => key), text: event.data.content.map(({ text }) => text).join(FAKE_CORE.separator) })
      for (const item of items) {
        turn.admitted.push(item)
        const record = pending.get(item.key)
        if (view && record?.sent && record.seq === item.seq) settle(record, FAKE_CORE.admitted)
      }
    }
    if (event.type === DSH.turnEnd) {
      const fact = { ...turn, sessionId: session.id, seq: event.seq, turn: event.data.turn, endedAtMs: event.time, outcome: turnOutcomeOf(event.data.reason) }
      turn = undefined
      queueMicrotask(() => { for (const fn of listeners) fn(fact) })
    }
  })
  /**
   * CORE L02 boardQueue.enqueueForTask(taskId, events), restated from the requirement (never the board's code): every call
   * is recorded with its outcome; the destination is the held port's committed binding (taskSessionIdFor), each record
   * stamped with the port's taskStanding identity {taskId, generation}; an unbound or unknown task is wake-invalid and a
   * port without taskStanding wake-unavailable, all or none. Nothing is ever queued on main's lane by it. The fake does
   * not deliver to a task Session: its lane only keeps the records, which ext.mjs coreTaskLane reads through the board's
   * registered view (isCurrent, isObsolete, present). `state.taskRefuse` makes core refuse the call (a transient failure).
   */
  const taskLane = new Map()
  const refusal = (code) => Object.assign(new Error(code), { code })
  async function enqueueForTask(taskId, input) {
    const events = structuredClone([input].flat())
    const call = { taskId, events, at: Date.now(), receipt: FAKE_CORE.receipt.queued }
    state.taskQueue.push(call)
    const port = state.taskPort
    const sessionId = state.taskRefuse ? null : port?.taskSessionIdFor?.(taskId) ?? null
    const standing = sessionId ? port.taskStanding?.(taskId) ?? null : null
    call.receipt = state.taskRefuse ? FAKE_CORE.refused : !sessionId ? FAKE_CORE.wake.invalid : !standing ? FAKE_CORE.wake.unavailable : call.receipt
    if (call.receipt !== FAKE_CORE.receipt.queued) throw refusal(call.receipt)
    for (const event of events) {
      if (taskLane.has(event.key)) continue
      const origin = WAKE_ORIGIN.board
      taskLane.set(event.key, {
        ...event, origin, seq: ++seq, class: wakeClassOf(origin, event.wake),
        target: { kind: FAKE_CORE.wake.taskLane, sessionId }, delivery: { taskId, generation: standing.generation },
      })
    }
  }
  /** The records of `taskId`'s lane as the board's current view judges them (null: no view registered). */
  state.taskLaneOf = (taskId) => [...taskLane.values()].filter((record) => record.delivery.taskId === taskId).map((record) => ({
    key: record.key, summary: record.summary, wake: record.wake, target: record.target, delivery: record.delivery,
    current: view ? view.isCurrent(record) : null, obsolete: view ? view.isObsolete(record) : null,
    text: view ? view.present(record, [record]).map(({ text }) => text).join(FAKE_CORE.separator) : null,
  }))
  /**
   * CORE PS1 boardQueue.enqueueForProject(projectId, events, taskId): every call recorded with its projectId,
   * taskId stamp and events (state.projectQueue keeps call order/stamps). p_default resolves to main at call
   * time: its events join one pending main batch and are dispatched in the next microtask together with every
   * other p_default call of that evaluation/stop - real core's driver takes all deliverable pending records of
   * the lane into one merged wake/notice (one batch per flush, dedupe keys and turn budget unchanged).
   * A non-Default Project lane accepts the records without ever touching main's notices. Nothing here delivers
   * to a Project Session.
   */
  const projectEventBatch = []
  let projectFlushScheduled = false
  function flushProjectEvents() {
    projectFlushScheduled = false
    const events = projectEventBatch.splice(0)
    if (!events.length) return
    const batch = ++batchSeq
    try { queueEvents(events, { batch }) } catch { return /* refused: notices were recorded, nothing dispatched */ }
    dispatch()
  }
  async function enqueueForProject(projectId, input, taskId) {
    const events = structuredClone([input].flat())
    const call = { projectId, events, taskId: taskId ?? null, at: Date.now(), receipt: FAKE_CORE.receipt.queued }
    state.projectQueue.push(call)
    if (projectId === PROJECT.defaultId) {
      if (state.refuse) {
        const batch = ++batchSeq
        try { queueEvents(events, { batch }) } catch (error) { call.receipt = FAKE_CORE.refused; throw error }
        return
      }
      projectEventBatch.push(...events)
      if (!projectFlushScheduled) { projectFlushScheduled = true; queueMicrotask(flushProjectEvents) }
      return
    }
    if (state.refuse) { call.receipt = FAKE_CORE.refused; throw refusal(FAKE_CORE.refused) }
  }
  /** CORE PS1 boardQueue.withdrawProjectTask(projectId, taskId): retire the moved task's queued old-Project records. */
  async function withdrawProjectTask(projectId, taskId) {
    state.projectWithdrawals.push({ projectId, taskId, at: Date.now() })
  }
  const boardQueue = Object.freeze({
    async open() { return { migration, journal: (key) => state.journal.has(key), pendingOwned: (key) => pending.has(key) || taskLane.has(key) } },
    setSource(next) { view = next; dispatch() },
    enqueueForTask,
    enqueueForProject,
    withdrawProjectTask,
  })
  state.boardQueue = boardQueue
  /** Record one observation per event (a duplicate/refusal keeps its notice with its batch), then let the caller dispatch. */
  function queueEvents(input, { batch }) {
    for (const event of [input].flat()) {
      const { key, source: pluginId, summary, wake } = event
      const duplicate = state.keys.has(key)
      const receipt = state.refuse ? FAKE_CORE.refused : duplicate ? FAKE_CORE.receipt.duplicate : wake ? FAKE_CORE.receipt.queued : FAKE_CORE.receipt.held
      const notice = { pluginId, dedupeKey: key, text: summary, wake, at: Date.now(), receipt, startedTurn: false }
      if (Array.isArray(input)) notice.batch = batch
      if (duplicate || state.refuse) state.notices.push(notice)
      else store(event).notice = notice
    }
    if (state.refuse) throw Object.assign(new Error(FAKE_CORE.refused), { code: FAKE_CORE.refused })
  }
  async function enqueueWake(input) {
    const batch = ++batchSeq
    queueEvents(input, { batch })
    dispatch()
  }
  const onTurnEnd = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
  return { boardQueue, enqueueWake, onTurnEnd }
}

export function apply(ctx) {
  // ext.mjs reaches these through the shared state (the row and the extension may be two module instances).
  state.api = { runSetups, runTaskSetups, runProjectSetups, runSetupsAs, targetsChanged, cardsChanged, agents: () => ctx.get('agents') }
  ctx.on('agent/created', ({ agent }) => runSetups(agent))
  const { boardQueue, enqueueWake, onTurnEnd } = boardPorts(ctx)
  // A core without ownerInputBlocks (FAKE_CORE.ownerInputNoMemberEnv): the member is absent from the start.
  const owner = process.env[FAKE_CORE.ownerInputNoMemberEnv] ? {} : { ownerInputBlocks }
  const roles = taskRoles()
  // L07 test stand-ins: the default fake core still hands off nothing (no taskSessions.create/ensure), so every
  // pre-existing card stays unbound; it offers the optional close/reopen members a task with its own committed
  // taskSessionId calls (the card is bound through the board's real port by boardEnsureTaskSession in ext.mjs).
  const baseTaskPort = Object.freeze({
    register(port) {
      if (state.taskPort) throw new TypeError(FAKE_CORE.portHeld)
      state.taskPort = port
      return () => { if (state.taskPort === port) state.taskPort = null }
    },
  })
  const baseTaskSessions = Object.freeze({
    async reopen(request) { return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId } },
    async archive(request) { return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, archived: true } },
    withdrawInput: () => 0,
    restoreInput: () => 0,
  })
  const baseTaskCards = Object.freeze({ withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) })
  const manager = Object.freeze({
    ...owner, ...roles.manager,
    registerProjectSetup: (pluginId, fn) => registerIn('projectSetups', pluginId, fn),
    enqueueWake, onTurnEnd,
    sessionId: () => state.manager,
    registerSetup(pluginId, fn) {
      const dispose = registerIn('setups', pluginId, fn)
      const live = state.manager ? ctx.get('agents')?.get(state.manager) : undefined
      if (live) void runSetups(live)
      return dispose
    },
    async notify(input) {
      const copy = JSON.parse(JSON.stringify(input))
      // A refusing core (the case's switch): recorded, not accepted, the key not remembered.
      if (state.refuse) { state.notices.push({ ...copy, at: Date.now(), receipt: FAKE_CORE.refused }); throw Object.assign(new Error(FAKE_CORE.refused), { code: FAKE_CORE.refused }) }
      if (state.keys.has(copy.dedupeKey)) { state.notices.push({ ...copy, at: Date.now(), receipt: FAKE_CORE.receipt.duplicate }); return { status: FAKE_CORE.receipt.duplicate } }
      state.keys.add(copy.dedupeKey)
      state.journal.add(copy.dedupeKey)
      const receipt = copy.wake ? FAKE_CORE.receipt.queued : FAKE_CORE.receipt.held
      const agent = state.manager ? ctx.get('agents')?.get(state.manager) : undefined
      const started = Boolean(copy.wake && agent && state.turnBudget > 0)
      state.notices.push({ ...copy, at: Date.now(), receipt, startedTurn: started })
      if (started) state.turnBudget -= 1
      if (started) await agent.followup(createUserMessage({ content: [{ type: FAKE_CORE.textBlock, text: copy.text }], source: { ...FAKE_CORE.noticeSource, pluginId: copy.pluginId } }))
      return { status: receipt }
    },
  })
  const events = Object.freeze({
    observeTurnFinished(fn) { state.observers.add(fn); return () => state.observers.delete(fn) },
    /**
     * CORE events/interception.js: an aborted check answers false (core's probe rejects on the signal and the check
     * catches it). `currentWorkHold` keeps a check in flight until released (ext.mjs coreCurrentWorkRelease) or aborted.
     */
    async isCurrentWorkTurn(_event, { signal } = {}) {
      if (signal?.aborted) return false
      if (state.currentWorkHold) await new Promise((resolve) => { state.heldChecks.push(resolve); signal?.addEventListener?.('abort', resolve, { once: true }) })
      return signal?.aborted ? false : state.currentWork
    },
    intercept(registration, handler) {
      const entry = { ...registration, handler, order: state.intercepts.length, live: true }
      state.intercepts.push(entry)
      return () => { entry.live = false }
    },
  })
  function bridge(pluginId, operations, target) {
    const find = () => state.targets.find((t) => t.targetId === target?.targetId && (target.endpointEpoch === undefined || t.endpointEpoch === target.endpointEpoch))
    return Object.freeze({
      supports: (op) => operations.includes(op) && find() !== undefined,
      async call(op, args) {
        state.bridgeCalls.push({ pluginId, op, target: target ? { targetId: target.targetId, endpointEpoch: target.endpointEpoch } : null, args: args === undefined ? null : JSON.parse(JSON.stringify(args)), at: Date.now(), ...(callOrigin() ? { origin: { ...callOrigin() } } : {}) })
        const t = find()
        if (!t) return { ok: false, code: FAKE_CORE.unknownTarget }
        if (t.state !== FAKE_CORE.targetState.connected) return { ok: false, code: FAKE_CORE.disconnected }
        if (FAKE_CORE.sessionOps.includes(op)) return sessionOp(t, op, args)
        if (op !== FAKE_CORE.sessionsList) return { ok: false, code: FAKE_CORE.unknownTarget }
        if (state.listHold) await new Promise((resolve) => state.heldLists.push(resolve))
        if (state.listFail === FAKE_CORE.listFail.throw) throw new Error(FAKE_CORE.listThrown)
        if (state.listFail === FAKE_CORE.listFail.refuse) return { ok: false, code: FAKE_CORE.listRefused }
        return { ok: true, sessions: (state.sessions[t.targetId] ?? []).map((s) => ({ ...s })) }
      },
    })
  }
  const asksFace = Object.freeze({ list: () => state.cards, onChange(fn) { state.cardListeners.add(fn); return () => state.cardListeners.delete(fn) } })
  // PS1: the fake core's fishballInstance.projectSessions boundary double (ensure binds through the board's held port;
  // plans are scripted by ext.mjs corePs1Script; calls/archived/held live on state.ps1).
  state.ps1 = projectSessionsState()
  const projectDouble = projectSessionsDouble({ getPort: () => state.taskPort, plans: state.ps1, archived: state.ps1.archived, held: state.ps1.held })
  state.ps1.calls = projectDouble.calls
  state.ps1.release = projectDouble.release
  ctx.provide(FAKE_CORE.service, Object.freeze({
    // The core publishes the version the shared binding constant names (FISHBALL_HOST), never its own literal; a case may
    // override it through the environment to stand for a core of another version.
    apiVersion: process.env[FAKE_CORE.apiVersionEnv] === undefined ? FISHBALL_HOST.apiVersion : Number(process.env[FAKE_CORE.apiVersionEnv]),
    manager, boardQueue, events, bridge, ...roles.instance,
    taskPort: roles.instance.taskPort ?? baseTaskPort,
    taskSessions: baseTaskSessions,
    taskCards: baseTaskCards,
    projectSessions: projectDouble.projectSessions,
    waiting: registry(state.waitingProviders),
    page: registry(state.topics),
    ui: Object.freeze({
      managerSessionId: () => state.manager,
      targets: Object.freeze({ list: targetsSnapshot, onChange(fn) { state.targetListeners.add(fn); return () => state.targetListeners.delete(fn) } }),
      // R6: the real core has no ui.asks; a case may offer one (an older core) to show delivery does not depend on it.
      get asks() { return state.asksOffered ? asksFace : undefined },
    }),
  }))
}
