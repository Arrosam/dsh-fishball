/**
 * The pending-request reminder's unit world (registration-free; no case here), shared by
 * pending-requests.mjs (PEND, R3 2026-11-30) and pending-notice.mjs (PEND-WN, the wake prompt
 * optimization 2026-12-08): src/manager/pending-requests.js `watchPendingRequests` over a fake agent
 * scope (its 'session/event' listeners), a fake target port answering K1-shaped results, recording
 * notify / logger and, for PEND-WN, the optional ports `cards()`, `targets.toolName(view, rawName)`
 * and `now()` on a fake clock that also stamps every session event's `time`.
 *
 * Wake-unified (the owner's rule of 2026-12-09) and the wake idle trigger (the owner, 2026-12-10:
 * "不应该是回合结束 30s 后这种固定的机制…只要会话是 idle 状态就发出"), relayed by the lead: the reminder is fired
 * through the queue, with core deciding when the manager agent is idle after its latest turn: the
 * agent reads `status === 'idle'`, and the agentCtx event 'agent/status' {agent, status: 'idle'} of that
 * same agent is its idle edge. The fake agent therefore has a `status`: begin() makes it 'running',
 * end() 'idle' with an 'agent/status' event (unless end(…, {status: 'running'}) keeps it running, as DSH
 * may right after turn/end; `w.status(s)` then moves it, `w.statusOf(other, s)` emits another agent's).
 * The idle wake fires on a zero-delay timer, so each row still runs under node:test MockTimers
 * ('setTimeout' and 'Date', started at R.clockStart): `w.clock.now` reads the mocked Date, `w.tick(ms)`
 * moves it and fires due timers (tick(0) fires the zero-delay one), and the harness waits spin on
 * setImmediate (never mocked). `w.settle()` first runs that next tick (R.nextTickMs); the PEND-IDLE rows
 * pass {idle: false} and move the clock themselves. The real X2 agentCtx has `effect`: the module
 * registers its disposer there, so the fake records it and `w.dispose()` runs it (teardown).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { caseName } from 'fishball-test-helpers/cases'
import { deferred, settle as drain, settleFor, spin } from 'fishball-test-helpers/wait'
import { queuePorts } from '../support/queue-ports.mjs'
import { fakeAgent } from '../events/unit-fakes.mjs'
import { decodeWakeSource, turnOutcomeOf } from 'fishball-shared/wake-source'
import { SEAM_TARGETS } from 'fishball-shared/ui-seam'
import { TOOL } from 'fishball-test-helpers/connector-contract/mcp-schema'

/** The requirements' words; the rest is fixture data. */
export const R = Object.freeze({
  entry: path.join(import.meta.dirname, '..', '..', 'src', 'manager', 'pending-requests.js'),
  pluginId: 'fishball-core-pending-requests',
  sessionEvent: 'session/event',
  /** The agent's status event (payload {agent, status}) and the two statuses the reminder reads. */
  agentStatus: 'agent/status',
  status: Object.freeze({ idle: 'idle', running: 'running' }),
  type: Object.freeze({ turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message' }),
  workSources: Object.freeze(['user', 'fishball-event', 'schedule']),
  nonWorkSources: Object.freeze(['time-context', 'runtime-context', 'compact-checkpoint']),
  notice: 'fishball-notice',
  otherNoticePlugin: 'fishball-heartbeat',
  listLimit: 100,
  kind: Object.freeze({ permission: 'permission request', question: 'question', planReview: 'plan review' }),
  answerTools: Object.freeze(['question_answer', 'approval_answer']),
  askTool: 'ask_user',
  planIntent: 'plan-review',
  reason: Object.freeze({
    completed: { kind: 'completed' },
    stopped: { kind: 'aborted', reason: { kind: 'user' } },
    disposed: { kind: 'aborted', reason: { kind: 'disposed' } },
    hook: { kind: 'aborted', reason: { kind: 'hook', reason: 'fbtest-hook' } },
    parent: { kind: 'aborted', reason: { kind: 'parent' } },
    error: { kind: 'error', error: { message: 'fbtest', code: 'UNKNOWN' } },
    maxTokens: { kind: 'max-tokens' },
  }),
  refused: Object.freeze({ ok: false, code: 'operation-failed' }),
  fault: 'fbtest: injected callTool fault',
  managerSession: 'fbtest-fishball-manager',
  otherSession: 'fbtest-other-session',
  /** The fake clock's first reading (ms); a fixed instant keeps ages exact. */
  clockStart: Date.UTC(2026, 11, 8, 0, 0, 0),
  /** Wake idle trigger: no wait after the turn — the reminder goes on the next timer tick once idle. */
  nextTickMs: 0,
  /** MockTimers: the APIs the fake clock replaces. */
  mockedApis: Object.freeze(['setTimeout', 'Date']),
  waitMs: 5000, quietMs: 150,
})
export const T = Object.freeze({ timeout: 30000 })

/** The running row's MockTimers (set by pendRow): the fake clock every world of that row moves. */
let timers = null
/**
 * One PEND / PEND-WN / PEND-IDLE row: a node:test case under MockTimers started at R.clockStart (the
 * mocks end with the case, node:test restores them).
 */
export function pendRow(id, part, title, fn) {
  return test(caseName(id, part, title), T, (t) => {
    t.mock.timers.enable({ apis: [...R.mockedApis], now: R.clockStart })
    timers = t.mock.timers
    return fn(t)
  })
}

/** Harness wait (real time, spinning: setTimeout is mocked): until `predicate()` or R.waitMs. */
async function until(predicate) {
  const start = performance.now()
  while (!predicate() && performance.now() - start < R.waitMs) await spin()
  return predicate()
}

export const target = (letter, { state = SEAM_TARGETS.state.connected, name = 'FBTEST-DSH-' + letter.toUpperCase() } = {}) => Object.freeze({
  targetId: 't-' + letter.repeat(16), endpointEpoch: 'e-' + letter.repeat(16), name, serverName: name, kind: SEAM_TARGETS.kind.remote, state,
})
export const A = target('a')
export const B = target('b')

let made = 0
/**
 * A live request descriptor (K1 `descriptor`) of `kind`: 'permission', 'question' or 'plan'.
 * `fields` override descriptor members (at, toolName, delegate, questions, …).
 */
export function request(kind, fields = {}) {
  made += 1
  const approvalId = (kind === 'permission' ? 'apr_' : 'qst_') + String(made).padStart(32, '0')
  const base = { approvalId, offerId: approvalId + '.r1', prompt: 'FBTEST prompt ' + made, choices: [], title: 'x', at: 0, toolName: 'bash', callId: null, reason: '', quotes: [] }
  if (kind === 'permission') return { ...base, kind: 'approval', ...fields }
  const intent = kind === 'plan' ? { intent: { kind: R.planIntent, approve: 'Approve' } } : {}
  return { ...base, kind: 'question', questions: [{ id: 'q' + made, question: 'FBTEST question?', ...intent }], ...fields }
}
export const session = (id, title) => ({ sessionId: id, title, workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: true })
/** One target A with one session 'fbtest-s1' holding `approvals`. */
export const onePlan = (approvals = [request('permission')], title = 'FBTEST session one') => ({ [A.targetId]: { sessions: [{ session: session('fbtest-s1', title), approvals }] } })

/**
 * The fake world: `plan` maps targetId → {sessions: [{session, approvals | refused | throws}], refused?, throws?}.
 * Returns the module's inputs and the recordings. `w.clock.now` is the fake clock (ms); `w.cards` the
 * open cards the `cards()` port answers (questions.list() shape).
 */
export function worldOf(views, plan = {}) {
  const calls = []
  const notified = []
  const warnings = []
  const listeners = new Set()
  const statusListeners = new Set()
  const managerSession = { id: R.managerSession }
  const notifyState = { failures: 0 }
  const clock = { get now() { return Date.now() } }
  const disposers = []
  /** While set, every target read waits for it (reads in flight). */
  const reads = { gate: null }
  const targets = {
    list: () => ({ version: SEAM_TARGETS.snapshotVersion, targets: views.map((v) => ({ ...v })) }),
    async callTool(source, name, args) {
      calls.push({ targetId: source?.targetId, endpointEpoch: source?.endpointEpoch, name, args: structuredClone(args) })
      if (reads.gate) await reads.gate.promise
      const p = plan[source?.targetId] ?? { sessions: [] }
      if (name === TOOL.sessionsList) {
        if (p.throws) throw new Error(R.fault)
        if (p.refused) return R.refused
        return { ok: true, sessions: p.sessions.map((s) => s.session) }
      }
      if (name === TOOL.approvalsList) {
        const s = p.sessions.find((x) => x.session.sessionId === args?.sessionId)
        if (s?.throws) throw new Error(R.fault)
        if (s?.refused) return R.refused
        return { ok: true, approvals: structuredClone(s?.approvals ?? []) }
      }
      return { ok: true }
    },
  }
  const agentCtx = {
    on(name, fn) {
      assert.ok(name === R.sessionEvent || name === R.agentStatus, 'subscribed to ' + name)
      const set = name === R.sessionEvent ? listeners : statusListeners
      set.add(fn)
      return () => set.delete(fn)
    },
    /** X2's effect: runs `execute` now, keeps the disposer it returns for teardown. */
    effect(execute) {
      const out = execute()
      const dispose = typeof out === 'function' ? out : () => out?.dispose?.()
      disposers.push(dispose)
      return dispose
    },
  }
  let seq = 0
  const emit = (subject, type, data) => { seq += 1; for (const fn of [...listeners]) fn(subject, { type, seq, time: clock.now, data }) }
  /** The live manager agent; its `status` is what DSH's agent reads. */
  const agent = { id: R.managerSession, session: managerSession, status: R.status.idle }
  const emitStatus = (subject, status) => { for (const fn of [...statusListeners]) fn({ agent: subject, status }) }
  const world = {
    calls, notified, warnings, notifyState, listeners, statusListeners, managerSession, clock, cards: [], disposers,
    agentCtx, agent, targets,
    onTurnEnd(listener) {
      let turn
      return agentCtx.on(R.sessionEvent, (subject, event) => {
        if (subject !== managerSession) return
        const { type, data, time, seq } = event
        if (type === R.type.turnStart) turn = { startedAtMs: time, admitted: [] }
        if (type === R.type.userMessage) turn.admitted.push(...decodeWakeSource(data))
        if (type === R.type.turnEnd) {
          const fact = { ...turn, sessionId: subject.id, seq, endedAtMs: time, outcome: turnOutcomeOf(data.reason), ...(data.reason.kind === R.reason.error.kind ? { error: true } : {}) }
          queueMicrotask(() => listener(fact))
        }
      })
    },
    async enqueueWake(input) {
      notified.push(structuredClone(input))
      if (notifyState.failures > 0) { notifyState.failures -= 1; throw new Error(R.fault) }
      return { ok: true }
    },
    logger: { warn: (...args) => warnings.push(args), info() {}, debug() {}, error: (...args) => warnings.push(args) },
    /**
     * One turn of `subject` (default the manager's session) admitting messages of `kinds` (a source kind
     * or a whole source), ended with `reason`. turn/start is stamped with the clock's current reading.
     * Answers the turn/end seq.
     */
    turn(kinds, reason = R.reason.completed, subject = managerSession, options = {}) {
      world.begin(kinds, subject)
      return world.end(reason, subject, options)
    },
    /** The first half of a turn: the manager agent reads running, turn/start, then one user/message per kind (see turn). */
    begin(kinds, subject = managerSession) {
      if (subject === managerSession) world.status(R.status.running)
      emit(subject, R.type.turnStart, { turn: seq })
      for (const kind of kinds) emit(subject, R.type.userMessage, { id: 'm' + seq, role: 'user', source: typeof kind === 'string' ? { kind } : kind, content: [] })
    },
    /**
     * The second half: turn/end with `reason`; answers its seq. For the manager's session the agent then
     * reads `status` (default idle, with its 'agent/status' event); {status: 'running'} keeps it running.
     */
    end(reason = R.reason.completed, subject = managerSession, { status = R.status.idle } = {}) {
      emit(subject, R.type.turnEnd, { turn: seq, reason })
      const ended = seq
      if (subject === managerSession && status !== agent.status) world.status(status)
      return ended
    },
    /** The manager agent's status changes to `status`; its 'agent/status' event unless {emit: false}. */
    status(status, { emit: send = true } = {}) {
      agent.status = status
      if (send) emitStatus(agent, status)
    },
    /** An 'agent/status' event of another agent (`other`), the manager agent unchanged. */
    statusOf(other, status) { emitStatus(other, status) },
    /** Moves the fake clock `ms` (firing due timers), then lets the async work it started run. */
    async tick(ms) {
      timers.tick(ms)
      await drain()
    },
    /** Holds every target read from now until `release()` (reads in flight). */
    holdReads() {
      reads.gate = deferred()
      return () => { const gate = reads.gate; reads.gate = null; gate?.resolve() }
    },
    /** Teardown: runs the disposers registered through agentCtx.effect. */
    dispose() { for (const dispose of disposers.splice(0)) dispose() },
    /**
     * Harness wait. Unless `idle: false`, the zero-delay timer first runs (R.nextTickMs on the fake clock:
     * the reminder needs no wait once idle); then until `count` notify calls, then a quiet spell in real
     * time (a negative oracle needs it too).
     */
    async settle(count = 0, { idle = true } = {}) {
      await drain()
      if (idle) await world.tick(R.nextTickMs)
      if (count > 0) await until(() => notified.length >= count)
      await settleFor(R.quietMs)
    },
  }
  return world
}

// Observe actual dispatch separately from the producer's earlier durable enqueue.
async function bindQueue(w, t) {
  const agent = fakeAgent()
  agent.id = w.managerSession.id
  agent.session = w.managerSession
  const open = ({ global }) => {
    let state = global.initial
    return { global: { get: () => state, set: (value) => { state = value } }, close() {} }
  }
  const ports = await queuePorts({ ctx: { storage: { domain: { open } } }, storage: { defineDomain: (s) => s }, delaySeconds: () => 0 })
  t.after(() => ports.close())
  // The host refuses exclusive maintenance during an open turn, even on a status hint.
  let inTurn = false
  const maintenance = agent.runMaintenance
  agent.runMaintenance = (job) => {
    if (inTurn) throw new Error(R.fault)
    return maintenance(job)
  }
  w.agentCtx.on(R.sessionEvent, (session, event) => {
    if (event.type === R.type.turnStart) inTurn = agent.busy = true
    if (event.type === R.type.turnEnd) {
      inTurn = false
      if (w.agent.status === R.status.idle) agent.becomeIdle()
    }
    agent.emit(R.sessionEvent, session, event)
  })
  w.agentCtx.on(R.agentStatus, (payload) => {
    if (payload.agent !== w.agent) return
    agent.busy = inTurn || payload.status !== R.status.idle
    if (!agent.busy) agent.becomeIdle()
    else agent.emit(R.agentStatus, { ...payload, agent })
  })
  ports.driver.prepare(agent)
  ports.driver.bind(agent)
  await ports.driver.start()
  w.onTurnEnd = ports.driver.onTurnEnd
  w.enqueueWake = ports.queue.enqueue
  w.sent = agent.followups
}

let mod
/**
 * The world with the module watching it. `ports` chooses the optional PEND-WN ports: `cards` (true:
 * answer `w.cards`), `now` (true: the fake clock), `toolName` (a function (view, rawName)); omitted
 * ports are not passed, as before the optimization.
 */
export async function watched(views, plan, ports = {}) {
  mod ??= await importBound(R.entry)
  const w = worldOf(views, plan)
  const targets = ports.toolName ? { ...w.targets, toolName: ports.toolName } : w.targets
  if (ports.test) await bindQueue(w, ports.test)
  mod.watchPendingRequests({
    agentCtx: w.agentCtx, agent: w.agent, targets, onTurnEnd: w.onTurnEnd, enqueueWake: w.enqueueWake, logger: w.logger,
    ...(ports.cards ? { cards: () => w.cards } : {}),
    ...(ports.now ? { now: () => w.clock.now } : {}),
  })
  return w
}
